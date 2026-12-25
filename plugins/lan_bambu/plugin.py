"""
HomeBot Bambu Lab 3D Printer Plugin
Supports dual-mode connectivity:
  - Local LAN MQTT (port 8883) if printer is set to LAN Only Mode.
  - Bambu Cloud MQTT (us.mqtt.bambulab.com:8883) fallback for cloud-bound printers.
  - High-speed TLS chamber camera feed on port 6000 (direct JPEG stream).
  - Dynamic printer IP discovery via MQTT telemetry reports.
Provides real-time telemetry (temperatures, print progress, remaining time),
live camera frames, and control (pause, resume, stop) directly to HomeBot without Home Assistant.
"""

import asyncio
import json
import logging
import os
import socket
import ssl
import struct
import threading
import time
from datetime import datetime, timedelta
from typing import Any, Callable, Dict, List, Optional
import paho.mqtt.client as mqtt
from core.plugin_base import BasePlugin
from plugins.lan_bambu.prints import PrintShelf

logger = logging.getLogger("homebot.plugin.bambu")

DEFAULT_SERIAL = os.getenv("BAMBU_SERIAL", "")
DEFAULT_ACCESS_CODE = os.getenv("BAMBU_ACCESS_CODE", "")
DEFAULT_LAN_HOST = os.getenv("BAMBU_LAN_HOST", "")
DEFAULT_CLOUD_HOST = os.getenv("BAMBU_CLOUD_HOST", "us.mqtt.bambulab.com")
DEFAULT_USERNAME = os.getenv("BAMBU_USERNAME", "")
DEFAULT_AUTH_TOKEN = os.getenv("BAMBU_AUTH_TOKEN", "")
DEFAULT_SNAPSHOT_PATH = os.getenv("BAMBU_SNAPSHOT_PATH", "/tmp/bambu_printer_latest.jpg")

STAGE_MAPPING = {
    0: "Printing",
    1: "Auto Bed Leveling",
    2: "Heatbed Preheating",
    3: "Vibration Compensation",
    4: "Changing Filament",
    5: "M400 Pause",
    6: "Paused (Filament Runout)",
    7: "Heating Hotend",
    8: "Calibrating Extrusion",
    9: "Scanning Bed Surface",
    10: "Inspecting First Layer",
    11: "Identifying Build Plate",
    12: "Calibrating Micro Lidar",
    13: "Homing Toolhead",
    14: "Cleaning Nozzle Tip",
    15: "Checking Extruder Temp",
    16: "Paused by User",
    17: "Paused (Front Cover)",
    18: "Calibrating Micro Lidar",
    19: "Calibrating Extrusion Flow",
    20: "Paused (Nozzle Temp Malfunction)",
    21: "Paused (Heatbed Malfunction)",
    22: "Filament Unloading",
    23: "Paused (Skipped Step)",
    24: "Filament Loading",
    25: "Calibrating Motor Noise",
    26: "Paused (AMS Lost)",
    27: "Paused (Low Fan Speed)",
    28: "Paused (Chamber Temp Error)",
    29: "Cooling Chamber",
    30: "Paused (User G-code)",
    -1: "Idle",
    255: "Idle",
}

SPEED_LEVEL_NAMES = {
    1: "Silent",
    2: "Standard",
    3: "Sport",
    4: "Ludicrous",
}


class ChamberImageThread(threading.Thread):
    """
    Background worker that connects to Bambu Lab camera TLS socket on port 6000
    and streams continuous chamber JPEG images.
    """
    def __init__(self, plugin: "BambuPrinterPlugin"):
        super().__init__(name="BambuChamberCamera", daemon=True)
        self.plugin = plugin
        self._stop_event = threading.Event()

    def stop(self) -> None:
        self._stop_event.set()

    def run(self) -> None:
        logger.info("Bambu chamber image thread started.")

        auth_data = bytearray()
        auth_data += struct.pack("<I", 0x40)
        auth_data += struct.pack("<I", 0x3000)
        auth_data += struct.pack("<I", 0)
        auth_data += struct.pack("<I", 0)
        username = "bblp"
        for c in username:
            auth_data += struct.pack("<c", c.encode("ascii"))
        for _ in range(32 - len(username)):
            auth_data += struct.pack("<x")
        access_code = self.plugin.access_code or ""
        for c in access_code:
            auth_data += struct.pack("<c", c.encode("ascii"))
        for _ in range(32 - len(access_code)):
            auth_data += struct.pack("<x")

        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE

        read_chunk_size = 4096
        jpeg_start = b"\xff\xd8"
        jpeg_end = b"\xff\xd9"

        while not self._stop_event.is_set():
            host = self.plugin.lan_host
            if not host or host == "0.0.0.0" or not access_code:
                if self._stop_event.wait(3.0):
                    break
                continue

            try:
                with socket.create_connection((host, 6000), timeout=5.0) as sock:
                    with ctx.wrap_socket(sock, server_hostname=host) as ssock:
                        ssock.write(auth_data)
                        ssock.settimeout(5.0)

                        while not self._stop_event.is_set():
                            header = ssock.recv(16)
                            if len(header) == 0:
                                logger.debug("Bambu chamber socket closed by printer.")
                                break
                            if len(header) != 16:
                                logger.debug("Unexpected header length %d from chamber camera", len(header))
                                break

                            payload_size = int.from_bytes(header[0:3], byteorder="little")
                            if payload_size <= 0 or payload_size > 2000000:
                                logger.debug("Invalid chamber camera payload size: %d", payload_size)
                                break

                            img = bytearray()
                            while len(img) < payload_size and not self._stop_event.is_set():
                                to_read = min(read_chunk_size, payload_size - len(img))
                                chunk = ssock.recv(to_read)
                                if not chunk:
                                    break
                                img.extend(chunk)

                            if len(img) == payload_size:
                                if img.startswith(jpeg_start) and img.endswith(jpeg_end):
                                    self.plugin._on_jpeg_received(bytes(img))
                                else:
                                    logger.debug("Corrupted JPEG frame received from chamber camera.")
            except (socket.timeout, ssl.SSLError, OSError) as e:
                logger.debug("Bambu chamber camera connection error: %s (retrying in 3s)", e)
                if self._stop_event.wait(3.0):
                    break
            except Exception as e:
                logger.warning("Unexpected Bambu chamber camera exception: %s", e)
                if self._stop_event.wait(3.0):
                    break

        logger.info("Bambu chamber image thread terminated.")


class BambuPrinterPlugin(BasePlugin):
    id = "lan_bambu"
    name = "Bambu Lab 3D Printer"
    description = "Direct telemetry & controls for Bambu Lab 3D Printer"
    version = "2.1.0"
    icon = "box"
    poll_interval = 15
    camera = "printer"

    def __init__(self, config: Optional[Dict[str, Any]] = None):
        super().__init__(config)
        self.lan_host = self.config.get("lan_host") or self.config.get("host") or DEFAULT_LAN_HOST
        self.port = int(self.config.get("port", 8883))
        self.access_code = self.config.get("access_code", DEFAULT_ACCESS_CODE)
        self.serial = self.config.get("serial", DEFAULT_SERIAL)
        self.cloud_host = self.config.get("cloud_host", DEFAULT_CLOUD_HOST)
        self.username = self.config.get("username", DEFAULT_USERNAME)
        self.auth_token = self.config.get("auth_token", DEFAULT_AUTH_TOKEN)
        self.printer_name = self.config.get("name", "3D Printer")
        self.printer_model = self.config.get("model", "Bambu Lab 3D Printer")

        self.report_topic = f"device/{self.serial}/report"
        self.request_topic = f"device/{self.serial}/request"

        self._mqtt_client: Optional[mqtt.Client] = None
        self._connected = False
        self._connection_mode = "unknown"
        self._seq = 1

        self._chamber_thread: Optional[ChamberImageThread] = None
        self._latest_jpeg: Optional[bytes] = None
        self._latest_jpeg_time: float = 0.0

        data_dir = os.getenv("DATA_DIR", os.path.join(os.path.dirname(__file__), "..", "..", "data"))
        self.shelf = PrintShelf(os.path.join(data_dir, "prints"), lambda: self.lan_host, self.access_code)
        self._shelf_due = 0.0
        self._shelf_job = ""
        self._shelf_task: Optional[asyncio.Task] = None

        self._latest_telemetry: Dict[str, Any] = {
            "gcode_state": "OFFLINE",
            "stage_id": -1,
            "stage_name": "Idle",
            "mc_percent": 0,
            "mc_remaining_time": 0,
            "bed_temper": 0.0,
            "bed_target_temper": 0.0,
            "nozzle_temper": 0.0,
            "nozzle_target_temper": 0.0,
            "chamber_temper": 0.0,
            "cooling_fan_speed": 0,
            "big_fan1_speed": 0,
            "big_fan2_speed": 0,
            "subtask_name": "",
            "layer_num": 0,
            "total_layer_num": 0,
            "spd_lvl": 2,
            "chamber_light": "off",
            "ams_trays": [],
            "active_tray": -1,
            "wifi_signal": "",
            "last_seen": 0,
        }

    async def setup(self) -> bool:
        if not self.serial:
            logger.info("Bambu printer serial not configured; skipping Bambu Plugin.")
            return False

        logger.info("Initializing Bambu Lab 3D Printer plugin (%s)...", self.serial)
        self.register_entity(
            entity_id="sensor.printer_status",
            name=f"{self.printer_name} Status",
            domain="sensor",
            state="offline",
            attributes={"serial": self.serial, "model": self.printer_model},
        )
        self.register_entity(
            entity_id="sensor.printer_progress",
            name="Print Progress",
            domain="sensor",
            state="0",
            attributes={"unit_of_measurement": "%"},
        )
        self.register_entity(
            entity_id="sensor.printer_nozzle_temperature",
            name="Nozzle Temperature",
            domain="sensor",
            state="0.0",
            attributes={"unit_of_measurement": "°C"},
        )
        self.register_entity(
            entity_id="sensor.printer_nozzle_temp",
            name="Nozzle Temp",
            domain="sensor",
            state="0.0",
            attributes={"unit_of_measurement": "°C"},
        )
        self.register_entity(
            entity_id="sensor.printer_bed_temperature",
            name="Bed Temperature",
            domain="sensor",
            state="0.0",
            attributes={"unit_of_measurement": "°C"},
        )
        self.register_entity(
            entity_id="sensor.printer_bed_temp",
            name="Bed Temp",
            domain="sensor",
            state="0.0",
            attributes={"unit_of_measurement": "°C"},
        )
        self.register_entity(
            entity_id="sensor.printer_chamber_temperature",
            name="Chamber Temperature",
            domain="sensor",
            state="0.0",
            attributes={"unit_of_measurement": "°C"},
        )
        self.register_entity(
            entity_id="sensor.printer_current_layer",
            name="Current Layer",
            domain="sensor",
            state="0",
            attributes={},
        )
        self.register_entity(
            entity_id="sensor.printer_total_layers",
            name="Total Layers",
            domain="sensor",
            state="0",
            attributes={},
        )
        self.register_entity(
            entity_id="sensor.printer_remaining_time",
            name="Remaining Time",
            domain="sensor",
            state="0",
            attributes={"unit_of_measurement": "min"},
        )
        self.register_entity(
            entity_id="switch.printer_chamber_light",
            name="Printer Chamber Light",
            domain="switch",
            state="off",
            attributes={"friendly_name": "Chamber Light"},
        )
        self.register_entity(
            entity_id="camera.printer",
            name=f"{self.printer_name} Camera",
            domain="camera",
            state="streaming",
            attributes={
                "friendly_name": f"{self.printer_name} Camera",
                "brand": "Bambu Lab",
                "model": self.printer_model,
                "serial": self.serial,
            },
        )

        self._connect_mqtt()
        self._start_chamber_thread()
        return True

    def _is_lan_port_open(self, timeout: float = 1.0) -> bool:
        if not self.lan_host or self.lan_host == "0.0.0.0":
            return False
        try:
            s = socket.create_connection((self.lan_host, self.port), timeout=timeout)
            s.close()
            return True
        except Exception:
            return False

    def _connect_mqtt(self) -> None:
        try:
            if self._mqtt_client:
                try:
                    self._mqtt_client.loop_stop()
                    self._mqtt_client.disconnect()
                except Exception:
                    pass

            is_lan = self._is_lan_port_open(timeout=1.0)
            if is_lan:
                target_host = self.lan_host
                target_user = "bblp"
                target_pass = self.access_code
                self._connection_mode = "LAN"
                logger.info("Connecting to Bambu printer locally via LAN (%s:%s)...", target_host, self.port)
            else:
                target_host = self.cloud_host
                target_user = self.username
                target_pass = self.auth_token
                self._connection_mode = "Cloud"
                logger.info("LAN port 8883 closed; connecting to Bambu printer via Cloud MQTT (%s)...", target_host)

            client = mqtt.Client(
                mqtt.CallbackAPIVersion.VERSION2,
                client_id=f"homebot_bambu_{int(time.time())}"
            )
            ctx = ssl.create_default_context()
            if is_lan:
                ctx.check_hostname = False
                ctx.verify_mode = ssl.CERT_NONE
            client.tls_set_context(ctx)
            client.username_pw_set(target_user, target_pass)
            client.on_connect = self._on_connect
            client.on_disconnect = self._on_disconnect
            client.on_message = self._on_message
            self._mqtt_client = client

            client.connect_async(target_host, self.port, 15)
            client.loop_start()
        except Exception as e:
            logger.warning("Failed to start Bambu MQTT client: %s", e)

    def _start_chamber_thread(self) -> None:
        if self._chamber_thread and self._chamber_thread.is_alive():
            return
        if self.lan_host and self.access_code:
            self._chamber_thread = ChamberImageThread(self)
            self._chamber_thread.start()

    def _stop_chamber_thread(self) -> None:
        if self._chamber_thread:
            self._chamber_thread.stop()
            self._chamber_thread.join(timeout=2.0)
            self._chamber_thread = None

    def _restart_chamber_thread(self) -> None:
        self._stop_chamber_thread()
        self._start_chamber_thread()

    def _on_jpeg_received(self, data: bytes) -> None:
        self._latest_jpeg = data
        self._latest_jpeg_time = time.time()
        try:
            with open(DEFAULT_SNAPSHOT_PATH, "wb") as f:
                f.write(data)
        except Exception:
            pass

    async def camera_jpeg(self) -> Optional[bytes]:
        return self.get_latest_jpeg()

    def get_latest_jpeg(self) -> Optional[bytes]:
        """Return the most recent JPEG frame in memory, or read from disk if available."""
        if self._latest_jpeg:
            return self._latest_jpeg
        if os.path.exists(DEFAULT_SNAPSHOT_PATH):
            try:
                with open(DEFAULT_SNAPSHOT_PATH, "rb") as f:
                    return f.read()
            except Exception:
                pass
        return None

    def _on_connect(self, client, userdata, flags, rc, properties=None):
        if rc == 0:
            logger.info("Successfully connected to Bambu MQTT broker (%s mode)!", self._connection_mode)
            self._connected = True
            client.subscribe(self.report_topic)
            self._request_pushall()
        else:
            logger.warning("Bambu MQTT connection failed with rc=%s", rc)
            self._connected = False

    def _on_disconnect(self, client, userdata, disconnect_flags, rc, properties=None):
        self._connected = False
        logger.info("Disconnected from Bambu MQTT broker (flags=%s, rc=%s)", disconnect_flags, rc)

    def _request_pushall(self) -> None:
        if self._mqtt_client and self._connected:
            self._seq += 1
            payload = json.dumps({"pushing": {"sequence_id": str(self._seq), "command": "pushall"}})
            try:
                self._mqtt_client.publish(self.request_topic, payload)
            except Exception as e:
                logger.debug("Error sending pushall to Bambu: %s", e)

    def _on_message(self, client, userdata, msg):
        try:
            payload = json.loads(msg.payload.decode("utf-8"))
            print_data = payload.get("print", {})
            if not print_data:
                return

            # Dynamic IP Auto-Discovery from printer's network report
            info_list = print_data.get("net", {}).get("info", [])
            for net in info_list:
                ip_int = net.get("ip", 0)
                if ip_int != 0:
                    try:
                        discovered_ip = socket.inet_ntoa(ip_int.to_bytes(4, "little"))
                        if discovered_ip and discovered_ip != "0.0.0.0" and discovered_ip != self.lan_host:
                            logger.info("Bambu printer IP changed dynamically: %s -> %s", self.lan_host, discovered_ip)
                            self.lan_host = discovered_ip
                            self._restart_chamber_thread()
                    except Exception as e:
                        logger.debug("Failed to decode Bambu printer IP: %s", e)
                    break

            self._latest_telemetry["last_seen"] = time.time()

            if "gcode_state" in print_data and print_data["gcode_state"]:
                self._latest_telemetry["gcode_state"] = str(print_data["gcode_state"]).upper()
            if "mc_percent" in print_data and print_data["mc_percent"] is not None:
                self._latest_telemetry["mc_percent"] = int(print_data["mc_percent"])
            if "mc_remaining_time" in print_data and print_data["mc_remaining_time"] is not None:
                self._latest_telemetry["mc_remaining_time"] = int(print_data["mc_remaining_time"])

            # Stage resolution
            stg = print_data.get("mc_print_stage")
            if stg is None:
                stg = print_data.get("stg_cur")
            if stg is not None:
                try:
                    stg_int = int(stg)
                    self._latest_telemetry["stage_id"] = stg_int
                    self._latest_telemetry["stage_name"] = STAGE_MAPPING.get(stg_int, f"Stage {stg_int}")
                except Exception:
                    pass

            # Temperatures
            if "bed_temper" in print_data and print_data["bed_temper"] is not None:
                self._latest_telemetry["bed_temper"] = round(float(print_data["bed_temper"]), 1)
            if "bed_target_temper" in print_data and print_data["bed_target_temper"] is not None:
                self._latest_telemetry["bed_target_temper"] = round(float(print_data["bed_target_temper"]), 1)
            if "nozzle_temper" in print_data and print_data["nozzle_temper"] is not None:
                self._latest_telemetry["nozzle_temper"] = round(float(print_data["nozzle_temper"]), 1)
            if "nozzle_target_temper" in print_data and print_data["nozzle_target_temper"] is not None:
                self._latest_telemetry["nozzle_target_temper"] = round(float(print_data["nozzle_target_temper"]), 1)
            if "chamber_temper" in print_data and print_data["chamber_temper"] is not None:
                self._latest_telemetry["chamber_temper"] = round(float(print_data["chamber_temper"]), 1)

            # Layers
            if "layer_num" in print_data and print_data["layer_num"] is not None:
                self._latest_telemetry["layer_num"] = int(print_data["layer_num"])
            if "total_layer_num" in print_data and print_data["total_layer_num"] is not None:
                self._latest_telemetry["total_layer_num"] = int(print_data["total_layer_num"])

            # Fans (0-15 scale)
            if "cooling_fan_speed" in print_data and print_data["cooling_fan_speed"] is not None:
                self._latest_telemetry["cooling_fan_speed"] = int(print_data["cooling_fan_speed"])
            if "big_fan1_speed" in print_data and print_data["big_fan1_speed"] is not None:
                self._latest_telemetry["big_fan1_speed"] = int(print_data["big_fan1_speed"])
            if "big_fan2_speed" in print_data and print_data["big_fan2_speed"] is not None:
                self._latest_telemetry["big_fan2_speed"] = int(print_data["big_fan2_speed"])

            # Job name & Speed profile
            if "subtask_name" in print_data and print_data["subtask_name"]:
                self._latest_telemetry["subtask_name"] = str(print_data["subtask_name"])
            if "spd_lvl" in print_data and print_data["spd_lvl"] is not None:
                self._latest_telemetry["spd_lvl"] = int(print_data["spd_lvl"])
            if "wifi_signal" in print_data and print_data["wifi_signal"]:
                self._latest_telemetry["wifi_signal"] = str(print_data["wifi_signal"])

            # Chamber Light
            if "lights_report" in print_data:
                reports = print_data["lights_report"]
                if isinstance(reports, list):
                    for lr in reports:
                        if lr.get("node") == "chamber_light":
                            self._latest_telemetry["chamber_light"] = lr.get("mode", "off")

            # AMS 4-Tray Filament Spool Parsing
            if "ams" in print_data and isinstance(print_data["ams"], dict):
                ams_data = print_data["ams"]
                active_tray_now = None
                if "tray_now" in ams_data:
                    try:
                        active_tray_now = int(ams_data["tray_now"])
                        self._latest_telemetry["active_tray"] = active_tray_now
                    except Exception:
                        pass

                ams_units = ams_data.get("ams", [])
                if isinstance(ams_units, list) and len(ams_units) > 0:
                    unit0 = ams_units[0]
                    raw_trays = unit0.get("tray", [])
                    parsed_trays = []
                    for t in raw_trays:
                        tid_str = t.get("id", "0")
                        try:
                            tid = int(tid_str)
                        except Exception:
                            tid = len(parsed_trays)

                        raw_color = t.get("tray_color", "000000FF")
                        hex_color = f"#{raw_color[:6]}" if len(raw_color) >= 6 else "#888888"
                        tray_type = t.get("tray_type", "PLA")
                        sub_brands = t.get("tray_sub_brands", "")
                        remain = t.get("remain", -1)
                        is_active = (active_tray_now == tid)
                        is_empty = (not tray_type or tray_type == "Empty" or
                                    (t.get("tray_info_idx") is None and not sub_brands and remain <= 0))

                        parsed_trays.append({
                            "id": tid,
                            "name": sub_brands or tray_type or f"Spool {tid + 1}",
                            "type": tray_type or "Empty",
                            "color": hex_color,
                            "raw_color": raw_color,
                            "remain": remain,
                            "active": is_active,
                            "empty": is_empty,
                        })
                    if parsed_trays:
                        self._latest_telemetry["ams_trays"] = parsed_trays

        except Exception as e:
            logger.debug("Error parsing Bambu MQTT payload: %s", e)

    async def teardown(self) -> None:
        self._stop_chamber_thread()
        if self._mqtt_client:
            try:
                self._mqtt_client.loop_stop()
                self._mqtt_client.disconnect()
            except Exception:
                pass
            self._mqtt_client = None

    def _keep_shelf(self, job: str, printing: bool, now: float) -> None:
        """Reads the printer's list of prints when a job starts or ends, and every six hours otherwise."""
        if job != self._shelf_job:
            self._shelf_job, self._shelf_due = job, now
        if now < self._shelf_due or (self._shelf_task and not self._shelf_task.done()):
            return
        # The files arrive as the job starts, so look again soon until this one has its picture.
        found = self.shelf.find(job)
        waiting = printing and (not found or not found["picture"] and found["tries"] < 3 or self.shelf.wants_model(found))
        self._shelf_due = now + (45 if waiting else 6 * 3600)

        async def read() -> None:
            if not await asyncio.to_thread(self.shelf.refresh, job):
                self._shelf_due = min(self._shelf_due, time.time() + 600)

        self._shelf_task = asyncio.create_task(read())

    async def poll(self) -> List[Dict[str, Any]]:
        # Auto-reconnect if dropped
        if not self._connected or not self._mqtt_client:
            self._connect_mqtt()

        # Check chamber camera thread
        if not self._chamber_thread or not self._chamber_thread.is_alive():
            self._start_chamber_thread()

        # Request fresh telemetry if stale
        now = time.time()
        if now - self._latest_telemetry["last_seen"] > 25:
            self._request_pushall()

        is_online = (now - self._latest_telemetry["last_seen"]) < 60
        t = self._latest_telemetry
        status_state = t["gcode_state"].lower() if is_online else "offline"
        printing = status_state in ("running", "pause", "prepare")
        if is_online and self._connection_mode == "LAN" and self.access_code:
            self._keep_shelf(t.get("subtask_name", "") if printing else "", printing, now)
        progress = float(t["mc_percent"]) if is_online else 0.0
        nozzle = float(t["nozzle_temper"]) if is_online else 0.0
        nozzle_target = float(t["nozzle_target_temper"]) if is_online else 0.0
        bed = float(t["bed_temper"]) if is_online else 0.0
        bed_target = float(t["bed_target_temper"]) if is_online else 0.0
        chamber = float(t["chamber_temper"]) if is_online else 0.0
        current_layer = int(t.get("layer_num", 0)) if is_online else 0
        total_layers = int(t.get("total_layer_num", 0)) if is_online else 0
        remaining_mins = int(t.get("mc_remaining_time", 0)) if is_online else 0
        spd_lvl = int(t.get("spd_lvl", 2))
        speed_name = SPEED_LEVEL_NAMES.get(spd_lvl, "Standard")
        stage_name = t.get("stage_name", "Printing" if status_state == "running" else "Idle")
        chamber_light = t.get("chamber_light", "off")
        has_recent_frame = (now - self._latest_jpeg_time) < 15.0

        part_fan_pct = round((t.get("cooling_fan_speed", 0) / 15.0) * 100)
        aux_fan_pct = round((t.get("big_fan1_speed", 0) / 15.0) * 100)
        chamber_fan_pct = round((t.get("big_fan2_speed", 0) / 15.0) * 100)

        end_time_str = ""
        if is_online and remaining_mins > 0:
            end_time = datetime.now() + timedelta(minutes=remaining_mins)
            end_time_str = end_time.strftime("%H:%M")
        active_tray_idx = t.get("active_tray", -1)
        raw_trays = t.get("ams_trays", [])
        synced_trays = []
        for tray in raw_trays:
            tray_copy = dict(tray)
            tray_copy["active"] = (tray_copy.get("id") == active_tray_idx)
            synced_trays.append(tray_copy)

        status_attrs = {
            "serial": self.serial,
            "model": self.printer_model,
            "friendly_name": self.printer_name,
            "gcode_state": status_state,
            "stage": stage_name,
            "subtask_name": t.get("subtask_name", ""),
            "progress": progress,
            "current_layer": current_layer,
            "total_layers": total_layers,
            "nozzle_temp": nozzle,
            "nozzle_target": nozzle_target,
            "bed_temp": bed,
            "bed_target": bed_target,
            "chamber_temp": chamber,
            "speed_level": spd_lvl,
            "speed_name": speed_name,
            "part_cooling_fan": part_fan_pct,
            "aux_fan": aux_fan_pct,
            "chamber_fan": chamber_fan_pct,
            "chamber_light": chamber_light,
            "ams_trays": synced_trays,
            "active_tray": active_tray_idx,
            "remaining_minutes": remaining_mins,
            "end_time": end_time_str,
            "wifi_signal": t.get("wifi_signal", ""),
            "connection_mode": self._connection_mode,
            "lan_host": self.lan_host,
            "is_online": is_online,
        }

        return [
            {
                "entity_id": "sensor.printer_status",
                "metric_name": "state",
                "value": 1.0 if is_online and status_state in ("running", "pause", "prepare") else 0.0,
                "unit": None,
                "attributes": status_attrs,
            },
            {
                "entity_id": "sensor.printer_progress",
                "metric_name": "progress",
                "value": progress,
                "unit": "%",
                "attributes": {"progress": progress, "remaining_minutes": remaining_mins, "end_time": end_time_str},
            },
            {
                "entity_id": "sensor.printer_nozzle_temperature",
                "metric_name": "nozzle_temperature",
                "value": nozzle,
                "unit": "°C",
                "attributes": {"nozzle_temperature": nozzle, "target": nozzle_target},
            },
            {
                "entity_id": "sensor.printer_nozzle_temp",
                "metric_name": "nozzle_temp",
                "value": nozzle,
                "unit": "°C",
                "attributes": {"nozzle_temp": nozzle, "target": nozzle_target},
            },
            {
                "entity_id": "sensor.printer_bed_temperature",
                "metric_name": "bed_temperature",
                "value": bed,
                "unit": "°C",
                "attributes": {"bed_temperature": bed, "target": bed_target},
            },
            {
                "entity_id": "sensor.printer_bed_temp",
                "metric_name": "bed_temp",
                "value": bed,
                "unit": "°C",
                "attributes": {"bed_temp": bed, "target": bed_target},
            },
            {
                "entity_id": "sensor.printer_chamber_temperature",
                "metric_name": "chamber_temperature",
                "value": chamber,
                "unit": "°C",
                "attributes": {"chamber_temperature": chamber},
            },
            {
                "entity_id": "sensor.printer_current_layer",
                "metric_name": "current_layer",
                "value": current_layer,
                "unit": None,
                "attributes": {"current_layer": current_layer, "total_layers": total_layers},
            },
            {
                "entity_id": "sensor.printer_total_layers",
                "metric_name": "total_layers",
                "value": total_layers,
                "unit": None,
                "attributes": {"total_layers": total_layers},
            },
            {
                "entity_id": "sensor.printer_remaining_time",
                "metric_name": "remaining_time",
                "value": remaining_mins,
                "unit": "min",
                "attributes": {"remaining_minutes": remaining_mins, "end_time": end_time_str},
            },
            {
                "entity_id": "switch.printer_chamber_light",
                "metric_name": "state",
                "value": 1.0 if chamber_light == "on" else 0.0,
                "unit": None,
                "attributes": {"friendly_name": "Printer Chamber Light", "state": chamber_light},
            },
            {
                "entity_id": "camera.printer",
                "metric_name": "state",
                "value": 1.0 if has_recent_frame or is_online else 0.0,
                "unit": None,
                "attributes": {
                    "friendly_name": f"{self.printer_name} Camera",
                    "state": "streaming" if (has_recent_frame or is_online) else "idle",
                    "is_online": is_online,
                    "has_frame": has_recent_frame,
                    "lan_host": self.lan_host,
                },
            },
        ]

    def _publish_command(self, cmd_dict: Dict[str, Any]) -> bool:
        if not self._mqtt_client or not self._connected:
            return False
        self._seq += 1
        if "print" in cmd_dict:
            cmd_dict["print"]["sequence_id"] = str(self._seq)
        elif "system" in cmd_dict:
            cmd_dict["system"]["sequence_id"] = str(self._seq)
        try:
            self._mqtt_client.publish(self.request_topic, json.dumps(cmd_dict))
            return True
        except Exception as e:
            logger.error("Failed to publish command to Bambu printer: %s", e)
            return False

    def set_chamber_light(self, on: bool) -> bool:
        mode = "on" if on else "off"
        cmd = {
            "system": {
                "sequence_id": "0",
                "command": "ledctrl",
                "led_node": "chamber_light",
                "led_mode": mode,
                "led_on_time": 500,
                "led_off_time": 500,
                "loop_times": 0,
                "interval_time": 0,
            }
        }
        ok = self._publish_command(cmd)
        if ok:
            self._latest_telemetry["chamber_light"] = mode
        return ok

    def set_speed(self, level: Any) -> bool:
        level_map = {"silent": 1, "standard": 2, "sport": 3, "ludicrous": 4}
        if isinstance(level, str) and level.lower() in level_map:
            spd_num = level_map[level.lower()]
        else:
            try:
                spd_num = int(level)
            except Exception:
                spd_num = 2
        spd_num = max(1, min(4, spd_num))
        cmd = {"print": {"sequence_id": "0", "command": "print_speed", "param": str(spd_num)}}
        ok = self._publish_command(cmd)
        if ok:
            self._latest_telemetry["spd_lvl"] = spd_num
        return ok

    def pause_print(self) -> bool:
        return self._publish_command({"print": {"sequence_id": "0", "command": "pause"}})

    def resume_print(self) -> bool:
        return self._publish_command({"print": {"sequence_id": "0", "command": "resume"}})

    def stop_print(self) -> bool:
        return self._publish_command({"print": {"sequence_id": "0", "command": "stop"}})

    async def handle_action(
        self,
        entity_id: str,
        action: str,
        params: Optional[Dict[str, Any]] = None,
    ) -> Any:
        params = params or {}
        logger.info("Bambu action received: %s on %s (params=%s)", action, entity_id, params)

        if entity_id == "switch.printer_chamber_light":
            current_mode = self._latest_telemetry.get("chamber_light", "off")
            if action == "turn_on" or (action == "toggle" and current_mode != "on"):
                self.set_chamber_light(True)
                return {"state": "on"}
            else:
                self.set_chamber_light(False)
                return {"state": "off"}

        if action in ("pause", "pause_print"):
            ok = self.pause_print()
            return {"success": ok, "action": "pause"}
        elif action in ("resume", "resume_print"):
            ok = self.resume_print()
            return {"success": ok, "action": "resume"}
        elif action in ("stop", "stop_print"):
            ok = self.stop_print()
            return {"success": ok, "action": "stop"}
        elif action in ("set_speed", "speed"):
            spd = params.get("speed_level") or params.get("level") or 2
            ok = self.set_speed(spd)
            return {"success": ok, "speed_level": spd}
        elif action in ("toggle_light", "toggle"):
            current_mode = self._latest_telemetry.get("chamber_light", "off")
            new_state = (current_mode != "on")
            ok = self.set_chamber_light(new_state)
            return {"success": ok, "chamber_light": "on" if new_state else "off"}

        raise ValueError(f"Unknown action {action} for entity {entity_id}")

    def get_tools(self) -> List[Callable]:
        plugin = self

        async def get_3d_printer_status() -> Dict[str, Any]:
            """Check live telemetry: print job name, progress, remaining time, stage, temperatures, fan speeds, chamber light, and AMS spools."""
            now = time.time()
            is_online = (now - plugin._latest_telemetry["last_seen"]) < 60
            t = plugin._latest_telemetry
            spd = t.get("spd_lvl", 2)
            return {
                "online": is_online,
                "state": t["gcode_state"] if is_online else "OFFLINE",
                "stage": t.get("stage_name", "Idle"),
                "job_name": t.get("subtask_name", "None") if is_online else "None",
                "progress_percent": t["mc_percent"] if is_online else 0,
                "remaining_minutes": t["mc_remaining_time"] if is_online else 0,
                "current_layer": t.get("layer_num", 0),
                "total_layers": t.get("total_layer_num", 0),
                "nozzle_temperature": f"{t['nozzle_temper']} °C (target: {t['nozzle_target_temper']} °C)" if is_online else "0 °C",
                "bed_temperature": f"{t['bed_temper']} °C (target: {t['bed_target_temper']} °C)" if is_online else "0 °C",
                "chamber_temperature": f"{t.get('chamber_temper', 0)} °C",
                "speed_profile": f"{SPEED_LEVEL_NAMES.get(spd, 'Standard')} (Level {spd})",
                "part_cooling_fan": f"{round((t.get('cooling_fan_speed', 0) / 15.0) * 100)}%",
                "aux_fan": f"{round((t.get('big_fan1_speed', 0) / 15.0) * 100)}%",
                "chamber_light": t.get("chamber_light", "off"),
                "ams_trays": t.get("ams_trays", []),
                "active_tray": t.get("active_tray", -1),
                "connection": plugin._connection_mode,
                "lan_host": plugin.lan_host,
                "camera_active": (now - plugin._latest_jpeg_time) < 15.0,
            }

        async def pause_3d_printer() -> Dict[str, Any]:
            """Pause the current print job on the Bambu 3D printer."""
            ok = plugin.pause_print()
            return {"success": ok, "message": "Pause print command dispatched to printer" if ok else "Failed to send command (printer offline)"}

        async def resume_3d_printer() -> Dict[str, Any]:
            """Resume a paused print job on the Bambu 3D printer."""
            ok = plugin.resume_print()
            return {"success": ok, "message": "Resume print command dispatched to printer" if ok else "Failed to send command (printer offline)"}

        async def stop_3d_printer() -> Dict[str, Any]:
            """Stop or cancel the current print job on the Bambu 3D printer."""
            ok = plugin.stop_print()
            return {"success": ok, "message": "Stop print command dispatched to printer" if ok else "Failed to send command (printer offline)"}

        async def toggle_printer_chamber_light(state: Optional[bool] = None) -> Dict[str, Any]:
            """Toggle or set the Bambu 3D printer chamber LED light (state: True for ON, False for OFF, None to toggle)."""
            current_mode = plugin._latest_telemetry.get("chamber_light", "off")
            target_on = not (current_mode == "on") if state is None else state
            ok = plugin.set_chamber_light(target_on)
            return {"success": ok, "chamber_light": "on" if target_on else "off"}

        async def set_printer_speed(speed: str) -> Dict[str, Any]:
            """Set 3D printer print speed profile: 'silent' (50%), 'standard' (100%), 'sport' (124%), or 'ludicrous' (166%)."""
            ok = plugin.set_speed(speed)
            return {"success": ok, "speed": speed}

        return [
            get_3d_printer_status,
            pause_3d_printer,
            resume_3d_printer,
            stop_3d_printer,
            toggle_printer_chamber_light,
            set_printer_speed,
        ]
