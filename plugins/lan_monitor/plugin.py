"""
HomeBot Monitor Plugin
Controls the external monitor of an Apple silicon Mac over DDC/CI, through the small helper in ddc.m.
"""

import asyncio
import json
import logging
import os
import sys
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

from core.plugin_base import BasePlugin

logger = logging.getLogger("homebot.plugin.monitor")

SOURCE = Path(__file__).with_name("ddc.m")
BINARY = Path(__file__).with_name("build") / "ddc"
BUILD = ["/usr/bin/clang", "-fobjc-arc", "-O2", "-framework", "Foundation", "-framework", "IOKit",
         "-framework", "CoreGraphics", "-framework", "CoreDisplay", "-F/System/Library/PrivateFrameworks"]
PMSET, CAFFEINATE = "/usr/bin/pmset", "/usr/bin/caffeinate"

ENTITY = "switch.monitor"
INPUTS = {"DisplayPort": 15, "HDMI": 17, "USB-C": 19}
ALIASES = {"displayport": "DisplayPort", "dp": "DisplayPort", "hdmi": "HDMI", "usb-c": "USB-C", "usbc": "USB-C"}
BRIGHTNESS, CONTRAST, VOLUME, MUTE, INPUT, POWER = "10", "12", "62", "8d", "60", "d6"

SETTLE = 10.0        # seconds a change takes to show in the readings (waking, switching input)
MISSES = 3           # silent polls in a row, while awake, before it counts as unavailable
CHECKS, RECHECK = 4, 3.0    # tries, and seconds between them, to see where an input switch ended up


def input_name(text: Any) -> str:
    name = ALIASES.get(str(text).strip().lower())
    if not name:
        raise ValueError(f"The monitor has no input called '{text}'. Choose USB-C, HDMI or DisplayPort.")
    return name


def _percent(value: Any, what: str) -> int:
    try:
        number = None if isinstance(value, bool) else float(value)
    except (TypeError, ValueError):
        number = None
    if number is None or not number.is_integer() or not 0 <= number <= 100:
        raise ValueError(f"{what} must be a whole number from 0 to 100.")
    return int(number)


class MonitorPlugin(BasePlugin):
    id = "lan_monitor"
    name = "Monitor"
    description = "Power, input, brightness and volume of the Mac's external monitor over DDC/CI"
    version = "2.0.0"
    icon = "monitor"
    poll_interval = 20

    def __init__(self, config: Optional[Dict[str, Any]] = None):
        super().__init__(config)
        self.enabled = self.config.get("enabled", True)
        self.label = str(self.config.get("name") or "Monitor")
        self.mac_input, self.off_value = "USB-C", 4    # read from the config in setup()
        self._bad_config = False
        self._clock = time.monotonic
        self._lock = asyncio.Lock()
        self._values: Dict[str, Any] = {}       # last known attribute values
        self._input: Optional[str] = None       # last input read while awake, or just asked for
        self._note: Optional[str] = None
        self._state = "unavailable"
        self._misses = 0
        self._was_asleep = False
        self._wanted: Optional[tuple] = None    # (state, until)
        self._input_held_until = 0.0
        self._check: Optional[asyncio.Task] = None
        self._waits: set = set()
        self._failed_build: Optional[float] = None

    def _configure(self) -> bool:
        try:
            self.mac_input = input_name(self.config.get("mac_input") or "USB-C")
            self.off_value = int(self.config.get("off_value", 4))
            if self.off_value not in (4, 5):
                raise ValueError("off_value must be 4 or 5.")
        except (TypeError, ValueError) as e:
            if not self._bad_config:    # setup is retried every poll
                logger.error("Bad monitor config, so the monitor is left out: %s", e)
            self._bad_config = True
            return False
        return True

    # --- the helper ----------------------------------------------------------

    async def _exec(self, *args: str, timeout: float = 5.0) -> tuple:
        proc = await asyncio.create_subprocess_exec(*args, stdout=asyncio.subprocess.PIPE,
                                                    stderr=asyncio.subprocess.PIPE)
        try:
            out, err = await asyncio.wait_for(proc.communicate(), timeout)
        finally:
            if proc.returncode is None:     # timed out or cancelled
                proc.kill()
                await proc.wait()
        return proc.returncode, out.decode(errors="replace"), err.decode(errors="replace")

    async def _build(self) -> bool:
        changed = SOURCE.stat().st_mtime
        if BINARY.exists() and BINARY.stat().st_mtime >= changed:
            return True
        if changed == self._failed_build:   # already logged; setup is retried every poll
            return False
        BINARY.parent.mkdir(exist_ok=True)
        fresh = BINARY.with_name("ddc.new")
        try:
            code, _, err = await self._exec(*BUILD, str(SOURCE), "-o", str(fresh), timeout=120)
        except (OSError, asyncio.TimeoutError) as e:
            code, err = 1, type(e).__name__
        if code:
            logger.error("Could not compile the monitor helper %s: %s", SOURCE.name, err.strip()[:500])
            self._failed_build = changed
            return False
        os.replace(fresh, BINARY)
        return True

    async def _read(self) -> Optional[Dict[str, Any]]:
        try:
            code, out, _ = await self._exec(str(BINARY), "status")
            data = json.loads(out) if code == 0 else None
        except (OSError, ValueError, asyncio.TimeoutError) as e:
            logger.debug("Monitor status failed: %s", type(e).__name__)
            return None
        return data if isinstance(data, dict) else None

    async def _set(self, code: str, value: int) -> None:
        try:
            status, _, _ = await self._exec(str(BINARY), "set", code, str(value))
        except asyncio.TimeoutError:
            status = 1
        if status:
            raise RuntimeError("The monitor did not accept the command.")

    # --- state ---------------------------------------------------------------

    async def _refresh(self) -> Optional[Dict[str, Any]]:
        data = await self._read()
        now = self._clock()
        asleep = bool(data and data.get("asleep"))
        silent = data is None or all(data.get(k) is None for k in
                                     ("power", "input", "brightness", "contrast", "volume", "mute"))
        if asleep:
            self._state, self._misses, self._was_asleep = "off", 0, True
        elif silent:
            self._misses += 1
            if self._misses >= MISSES:
                self._state = "unavailable"
        else:
            if self._was_asleep:            # the monitor hunts for a signal for a while after waking
                self._was_asleep = False
                self._input_held_until = max(self._input_held_until, now + SETTLE)
            self._misses = 0
            self._state = "off" if data.get("power") not in (None, 1) else "on"
        if data:
            for key, name in (("brightness", "brightness"), ("contrast", "contrast"), ("volume", "volume")):
                if data.get(key) is not None:
                    self._values[name] = data[key]
            if data.get("mute") is not None:
                self._values["muted"] = data["mute"] == 1
            if not asleep and data.get("input") is not None and now >= self._input_held_until:
                self._see_input(data["input"])
        self._publish()
        return data

    def _see_input(self, raw: int) -> None:
        name = next((n for n, v in INPUTS.items() if v == raw), f"input {raw}")
        if name != self._input:
            self._input, self._note = name, None

    def _shown(self) -> str:
        if self._wanted and self._clock() < self._wanted[1]:
            return self._wanted[0]
        return self._state

    def _attributes(self) -> Dict[str, Any]:
        attrs = {"friendly_name": self.label, **self._values, "inputs": list(INPUTS),
                 "mac_input": self.mac_input, "input_note": self._note}
        if self._input:
            attrs["input"] = self._input
        return attrs

    def _publish(self) -> None:
        self.register_entity(ENTITY, self.label, "switch", self._shown(), self._attributes())

    def _row(self) -> Dict[str, Any]:
        state = self._shown()
        return {"entity_id": ENTITY, "metric_name": "state", "unit": None, "state": state,
                "value": {"on": 1.0, "off": 0.0}.get(state), "attributes": self._attributes()}

    # --- plugin --------------------------------------------------------------

    async def setup(self) -> bool:
        if not self.enabled or sys.platform != "darwin" or not self._configure():
            return False
        async with self._lock:
            if not await self._build():
                return False
            await self._refresh()
        return True

    async def teardown(self) -> None:
        for task in [self._check, *self._waits]:
            if task and not task.done():
                task.cancel()

    async def poll(self) -> List[Dict[str, Any]]:
        async with self._lock:
            await self._refresh()
            return [self._row()]

    async def handle_action(self, entity_id: str, action: str, params: Optional[Dict[str, Any]] = None) -> Any:
        if entity_id != ENTITY:
            raise ValueError(f"The monitor plugin does not manage {entity_id}.")
        params = params or {}
        action = action.removeprefix("switch.")
        async with self._lock:
            if action in ("turn_on", "turn_off", "toggle"):
                await self._refresh()
                if action == "toggle":
                    action = "turn_off" if self._shown() == "on" else "turn_on"
                await (self._turn_on() if action == "turn_on" else self._turn_off())
                self._wanted = ("on" if action == "turn_on" else "off", self._clock() + SETTLE)
                self._publish()
                return {"success": True}
            if action in ("set_brightness", "set_contrast", "set_volume"):
                name = action.removeprefix("set_")
                value = _percent(params.get(name), name.capitalize())
                await self._set({"brightness": BRIGHTNESS, "contrast": CONTRAST, "volume": VOLUME}[name], value)
                data = await self._refresh()
                return {"success": True, "confirmed": bool(data) and data.get(name) == value}
            if action == "set_mute":
                muted = {"true": True, "false": False, "on": True, "off": False}.get(str(params.get("muted")).lower())
                if muted is None:
                    raise ValueError("Muted must be true or false.")
                await self._set(MUTE, 1 if muted else 2)
                data = await self._refresh()
                return {"success": True, "confirmed": bool(data) and data.get("mute") == (1 if muted else 2)}
            if action == "set_input":
                await self._set_input(input_name(params.get("input")))
                return {"success": True}
        raise ValueError(f"The monitor does not support the action '{action}'.")

    async def _turn_on(self) -> None:
        # Always wake the Mac's display: what the monitor reports about its input cannot be trusted while asleep.
        proc = await asyncio.create_subprocess_exec(CAFFEINATE, "-u", "-t", "3")
        wait = asyncio.create_task(proc.wait())
        self._waits.add(wait)
        wait.add_done_callback(self._waits.discard)
        self._input_held_until = max(self._input_held_until, self._clock() + SETTLE)
        data = await self._read()
        power = data.get("power") if data else None
        if power != 1:
            try:
                await self._set(POWER, 1)
            except RuntimeError:
                if power is not None:       # it said it was off and would not come on
                    raise
                logger.info("The monitor did not answer the power-on command")

    async def _turn_off(self) -> None:
        # the next readings can catch the monitor hunting while macOS has not yet said the display is asleep
        self._input_held_until = max(self._input_held_until, self._clock() + SETTLE)
        if (self._input or self.mac_input) == self.mac_input:
            code, _, _ = await self._exec(PMSET, "displaysleepnow")
            if code:
                raise RuntimeError("macOS did not put the display to sleep.")
        else:
            await self._set(POWER, self.off_value)

    async def _set_input(self, name: str) -> None:
        await self._set(INPUT, INPUTS[name])
        if self._check and not self._check.done():
            self._check.cancel()
        self._input, self._note = name, None
        self._input_held_until = self._clock() + SETTLE
        self._publish()
        self._check = asyncio.create_task(self._check_input(name))

    async def _check_input(self, asked: str) -> None:
        """A monitor asked for an input without a signal goes looking and comes back by itself."""
        await asyncio.sleep(SETTLE)
        for attempt in range(CHECKS):
            if attempt:
                await asyncio.sleep(RECHECK)
            async with self._lock:
                if self._clock() < self._input_held_until:
                    continue        # switched off or on meanwhile: not to be trusted yet
                data = await self._read()
                if data and data.get("asleep"):
                    break
                raw = data.get("input") if data else None
                if raw is None:
                    continue        # it gives no answer while it is looking for a signal
                self._see_input(raw)
                if self._input != asked:
                    self._note = f"{asked} has no signal, so the monitor went back to {self._input}"
                    logger.warning(self._note)
                else:
                    logger.info("The monitor answers and shows %s", asked)
                self._publish()
                return
        logger.info("Could not check the switch to %s: the monitor did not answer or is asleep", asked)
