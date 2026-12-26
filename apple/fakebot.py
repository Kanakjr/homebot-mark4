"""A stand-in HomeBot for LiveTests. Holds pretend devices; controls nothing real."""
import asyncio, colorsys, json, sys, time, struct
import uvicorn
from fastapi import FastAPI, Query, Request, WebSocket
from fastapi.responses import JSONResponse, Response
app, socks, log = FastAPI(), set(), []
down = [0.0]
slow, mute, silent = [0.0], [False], [False]  # seconds every reply takes; no events; a socket that says nothing
asked = []  # every path asked for
old, obey, broken = [False], [False], []  # an older HomeBot without modes; whether the corner lamp works; lamps a mode cannot reach
L = lambda e, on, p=None, k=None: {"entity_id": e, "on": on, **({"percent": p, "kelvin": k} if p else {})}
T, B, C = "light.table_lamp", "light.bedside", "switch.corner_lamp"
MODES = [{"id": i, "name": n, "icon": "", "symbol": s, "detail": d, "lamps": [L(T, *t), L(B, *b), L(C, c)], "purifier": p} for i, n, s, d, t, b, c, p in (
    ("bright", "Bright", "sun.max", "From HomeBot", (True, 100, 2700), (True, 100, 2700), True, None),
    ("study", "Study", "book", "Table full, bedside 40%, corner on", (True, 100, 2700), (True, 40, 2700), True, "silent"),
    ("relax", "Relax", "flame", "Low candle light, corner off", (True, 40, 2200), (True, 30, 2200), False, None),
    ("movie", "Movie", "play.rectangle", "Bedside 10%, the rest off", (False,), (True, 10, 2200), False, "silent"),
    ("goodnight", "Goodnight", "moon", "All lamps off", (False,), (False,), False, "silent"))]
S = {"light.bedside": ["on", {"model": "L530", "brightness": 34, "color_temp": 2500}],
     "light.table_lamp": ["on", {"model": "WiZ RGBW Tunable", "brightness": 87, "color_temp_kelvin": 2700, "min_color_temp_kelvin": 2200, "max_color_temp_kelvin": 6500}],
     "switch.corner_lamp": ["on", {"model": "WiZ Smart Socket"}],
     "fan.air_purifier": ["on", {"mode": "Fan", "temperature": 26.0, "humidity": 55.0, "pm25": 3.0, "filter_life_remaining": 0}]}
S["media_player.spotify"] = ["playing", {"media_title": "Test song", "media_artist": "Someone", "media_duration": 200, "media_position": 20, "volume_level": 0.4, "device_name": "Echo", "shuffle": False, "repeat": "off"}]
S["sensor.printer_status"] = ["on", {"gcode_state": "running", "progress": 42.0, "current_layer": 50, "total_layers": 100, "remaining_minutes": 72, "speed_level": 2, "ams_trays": [{"id": 0, "type": "PLA", "color": "#2FBBA8", "remain": 64, "active": True, "empty": False}]}]
S["switch.monitor"] = ["on", {"brightness": 100, "contrast": 59, "volume": 68, "muted": False, "inputs": ["DisplayPort", "HDMI", "USB-C"], "mac_input": "USB-C", "input_note": None, "input": "USB-C"}]
# The homes it can be: GET /test/home?which=
lamp = lambda r, e, n, d: {"role": r, "entity_id": e, "name": n, "dims": d}
HOMES = {
    "yours": {"room": "Bedroom", "lamps": [lamp("bedside_light", B, "Bedside", True), lamp("main_light", T, "Table", True), lamp("accent_light", C, "Corner", False)], "purifier": "fan.air_purifier",
              "plugs": [{"entity_id": "switch.workstation", "name": "Workstation", "protected": True}, {"entity_id": "switch.desk", "name": "Desk", "protected": True}], "sensors": {"door": "binary_sensor.room_door"},
              "cameras": [{"kind": "room", "entity_id": "camera.bedroom_camera", "stream": "bedroom_camera_hd", "name": "Bedroom Cam"}, {"kind": "printer", "entity_id": "camera.printer", "stream": "camera.printer", "name": "3D Printer Cam"}],
              "parts": ["printer", "wifi", "monitor", "music", "downloads", "cinema"]},
    "other": {"room": "Studio", "lamps": [lamp("main_light", "light.reading_spot", "Reading spot", True), lamp("accent_light", "light.shelf", "Shelf", False)], "purifier": None,
              "plugs": [{"entity_id": "switch.kettle", "name": "Kettle", "protected": False}], "sensors": {"door": "binary_sensor.front_entrance"}, "cameras": [], "parts": []},
    "empty": {"room": "Room", "lamps": [], "purifier": None, "plugs": [], "sensors": {}, "cameras": [], "parts": []}}
HOMES["dims"] = {**HOMES["other"], "lamps": [HOMES["other"]["lamps"][0], {**HOMES["other"]["lamps"][1], "dims": True}]}  # an accent lamp that dims and has colours
which = ["yours"]
OTHER = ("light.reading_spot", "light.shelf")
S["light.reading_spot"] = ["on", {"brightness": 60, "color_temp_kelvin": 4000}]; S["light.shelf"] = ["on", {}]
def here(): return [k for k in S if (k in OTHER) == (which[0] in ("other", "dims"))] if which[0] != "empty" else []
ent = lambda k: {"entity_id": k, "state": S[k][0], "friendly_name": k, "attributes": S[k][1]}

def W(i, k, s): return {"id": i, "name": i.capitalize(), "kind": "white", "lamps": [{"entity_id": e, "kelvin": k, "swatch": s} for e in (T, B)]}
def P(i, t, b, st, sb): return {"id": i, "name": i.capitalize(), "kind": "colour", "lamps": [{"entity_id": T, "rgb": t, "swatch": st}, {"entity_id": B, "rgb": b, "swatch": sb}]}
# Candle's swatch is a shade off the app's own copy, so a test can tell this list arrived.
COLOURS = [W("candle", 2200, "#FF9435"), W("warm", 2700, "#FFB760"), W("white", 4000, "#FFDCAE"), W("daylight", 6500, "#D3E2FF"),
           P("ember", [255, 25, 0], [255, 106, 16], "#FF2A12", "#FF6A10"), P("sunset", [255, 106, 0], [255, 46, 122], "#FF7A1A", "#FF2E7A"),
           P("rose", [255, 0, 92], [255, 122, 176], "#FF2E7A", "#FF7AB0"), P("violet", [122, 0, 255], [74, 92, 255], "#9A3CFF", "#4A5CFF"),
           P("ocean", [0, 87, 255], [24, 225, 255], "#1E6BFF", "#17D4F0"), P("forest", [0, 255, 100], [25, 255, 223], "#1FD968", "#14C9B0")]

def set_white(k, kelvin):  # whichever of white and colour a lamp is not using is null
    S[k][1]["color_temp" if k == B else "color_temp_kelvin"] = kelvin; S[k][1]["rgb_color"] = None
def set_rgb(k, rgb):
    if k == B:  # a Tapo lamp keeps a hue and a saturation in whole numbers
        h, s, _ = colorsys.rgb_to_hsv(*(v / 255 for v in rgb))
        rgb = [round(v * 255) for v in colorsys.hsv_to_rgb(round(h * 360) / 360, round(s * 100) / 100, 1)]
    S[k][1]["rgb_color"] = rgb; S[k][1]["color_temp" if k == B else "color_temp_kelvin"] = None

@app.middleware("http")
async def gate(r: Request, nxt):
    if r.url.path.startswith("/test"): return await nxt(r)
    if time.time() < down[0]: return JSONResponse({}, 503)
    if r.headers.get("x-api-key") != "test-key": return JSONResponse({}, 401)
    if not r.url.path.startswith("/test"): asked.append(r.url.path + ("?" + r.url.query if r.url.query else ""))
    await asyncio.sleep(slow[0])
    return await nxt(r)

@app.get("/api/entities")
async def entities(): return {"total": len(here()), "domains": {"all": {"count": len(here()), "entities": [ent(k) for k in here()]}}}
@app.get("/api/energy")
async def energy(): return {"history": [{"entity_id": "switch.desk", "value": 80.0, "ts": time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime())}]}

@app.get("/api/spotify/devices")
async def devices(): return {"devices": [{"id": "e", "name": "Echo", "type": "Speaker", "is_active": True, "is_restricted": False}, {"id": None, "name": "Ghost", "type": "Speaker"}]}
@app.get("/api/cameras/{k}/frame.jpeg")
async def frame(k: str): return Response(open("HomeBot/Resources/Assets.xcassets/sample-camera.imageset/cam.jpg", "rb").read(), media_type="image/jpeg")

@app.get("/api/printer/prints")
async def prints():
    p = lambda i, t, m, g, pic: {"id": i, "title": t, "plate": 1, "started": int(time.time()) - 900, "minutes": m, "grams": g, "picture": pic, "model": pic}
    return {"current": "boat", "prints": [p("boat", "Test boat", 65, 4.5, True), p("old", "Old print", None, None, False)]}
@app.get("/api/printer/prints/{i}/picture.png")
async def print_picture(i: str): return Response(open("HomeBot/Resources/Assets.xcassets/sample-pawn.imageset/art.png", "rb").read(), media_type="image/png")

def cube():  # ten layers of a 10 mm square, as plugins/lan_bambu/shape.py packs them
    h = json.dumps({"layers": [[i + 1, 1] for i in range(10)], "colours": ["#0085D5"], "size": [10, 10, 10]}).encode()
    ring = struct.pack("<10h", -500, -500, 500, -500, 500, 500, -500, 500, -500, -500)
    return b"HBS1" + struct.pack("<I", len(h)) + h + b"".join(struct.pack("<HBBHH", i, 0, 0, 5, 42) + ring for i in range(10))
@app.get("/api/printer/prints/{i}/model")
async def print_model(i: str): return Response(cube(), media_type="application/octet-stream")

@app.get("/api/history/{what}")
async def history(what: str, range: str = "week", metric: str = "dust", date: str = ""):
    t = int(time.time()) // 86400 * 86400
    return {"energy": {"range": range, "buckets": [{"start": t - 86400, "units": None, "watts": None, "previous": None}, {"start": t, "units": 1.5, "watts": 62.5, "previous": 2.0}], "units": 1.5, "previous_units": 2.0,
                       "plugs": {"switch.desk": 1.4, "switch.workstation": 0.1}, "cost": 11.25, "rate": 7.5, "currency": "INR"},
            "air": {"metric": metric, "range": range, "end": t + 86400, "points": [{"at": t, "value": 12.0}, {"at": t + 3600, "value": None}], "average": 12.0, "highest": {"value": 12.0, "at": t}, "lowest": None, "typical": [None] * 24, "peak_hour": 11},
            "day": {"date": date or "today", "start": t, "end": t + 86400, "until": t + 40000, "lamps": [[t, t + 600]], "door": [[t + 900, t + 933]], "music": [], "dust": [3.0, None], "totals": {"units": 1.2, "dust": 3.0, "door": 1, "lamp_hours": 0.17, "music_hours": 0.0},
                    "usual": {"days": 1, "units": None, "dust": None, "door": None, "lamp_hours": None}},
            "attention": {"items": [{"id": "backup", "title": "Check the backup", "detail": "Late."}]}}[what]

RT = {"paused": False, "routines": [{"id": "clean_air", "name": "Clean air", "symbol": "wind", "icon": "", "when": "Dusty", "detail": "From HomeBot", "on": True, "next_run": None, "last_run": "2026-12-25T10:00:00.123456+05:30", "last_result": "Done"}], "timers": []}
def song(i): return {"uri": f"spotify:track:{i}", "title": f'Song {i} - From "A Film"', "artist": "Someone", "album": "An album", "art": None, "seconds": 200}
@app.get("/api/music")
def music():
    if old[0]: return JSONResponse({"detail": "Not Found"}, 404)
    tape = {"uri": "spotify:playlist:p", "name": "A tape", "by": "Someone", "count": 9, "art": "https://127.0.0.1/none.jpg"}
    return {"crates": [{"id": "repeat", "name": "On repeat", "note": "Last 4 weeks", "songs": [song(i) for i in range(1, 6)]}], "albums": [tape], "tapes": [tape], "hours": {"minutes": [1.5] * 24, "since": 1790000000}}
refuse_music = [""]
@app.get("/test/music")
def test_music(refuse: str = ""): refuse_music[0] = refuse; return {}
@app.get("/api/music/next")
def music_next(): return {"songs": [song(8), song(9)]}
@app.post("/api/music/mood")
async def music_mood(r: Request):
    t = (await r.json())["text"]; log.append(["mood", t])
    return JSONResponse({"detail": "Spotify is not open anywhere"}, 409) if t == "nothing" else {"line": "Songs for " + t, "songs": [song(1), song(2)]}

# A pretend Cinema with one screen. It takes a moment to start a film, and to say what a button did.
FILM = {"id": "tt0000001", "type": "movie", "title": "A film", "year": 2020, "rating": 7.1, "minutes": 100, "genres": ["Drama"], "reason": None}
SHOW = {"id": "tt0000002", "type": "series", "title": "A series", "year": None, "rating": None, "minutes": None, "genres": [], "reason": None}
on = [None]
cinema_down = [""]
def part(e, watched, out=True): return {"season": 1, "episode": e, "name": None, "airs": "2026-12-01T00:00:00.000Z", "out": out, "watched": watched}
def cinema(ok): return JSONResponse({"detail": cinema_down[0]}, 503) if cinema_down[0] else ok
@app.get("/api/cinema/home")
def cinema_home():
    return cinema({"continue": [{**{k: FILM[k] for k in ("id", "type", "title")}, "resume": True, "season": None, "episode": None, "progress": 0.4, "minutesLeft": 60}],
                   "episodes": [{"id": SHOW["id"], "title": "A series", "season": 1, "episode": 3, "name": None, "airs": "2026-12-01T00:00:00.000Z", "out": True}]})
@app.get("/api/cinema/titles")
def cinema_titles(mood: str = "all", type: str = "", q: str = ""):
    log.append(["titles", mood, type, q]); return cinema({"titles": [t for t in (FILM, SHOW) if type in ("", t["type"])]})
@app.get("/api/cinema/title/{type}/{i}")
def cinema_title(type: str, i: str):
    return cinema({**(FILM if type == "movie" else SHOW), "overview": "A story.", "saved": False, "onServer": True, "resume": False, "minutesLeft": None, "season": None, "episode": None,
                   "episodes": [part(1, True), part(2, True), part(3, False), part(4, False, False)] if type == "series" else []})
@app.get("/api/cinema/screens")
def cinema_screens(): return cinema({"screens": [{"id": "s1", "name": "Mac mini", "desktop": True, "playing": on[0]}]})
@app.post("/api/cinema/{what}")
async def cinema_do(what: str, r: Request):
    b = await r.json(); log.append(["cinema", what, b])
    if b.get("screen") not in (None, "s1"): return JSONResponse({"detail": "Cinema is not open on that screen."}, 409)
    async def later():
        await asyncio.sleep(1.2)
        if what == "play": on[0] = {"id": b["id"], "type": b["type"], "title": "A title", "season": b.get("season"), "episode": b.get("episode"), "seconds": 0, "duration": 3000, "paused": False, "volume": 50, "age": 0, "segments": [{"type": "intro", "start": 0, "end": 60}]}
        elif b["action"] == "stop": on[0] = None
        elif on[0]: on[0].update({"pause": {"paused": True}, "resume": {"paused": False}, "seek": {"seconds": b.get("seconds")}, "volume": {"volume": b.get("volume")}}.get(b["action"], {}))
    if what in ("play", "control"): asyncio.create_task(later())
    return {"ok": True}
@app.get("/test/cinema")
def test_cinema(down: str = ""): cinema_down[0] = down; on[0] = None; return {}

refuse = [False]
def rt(): return JSONResponse({"detail": "no"}, 500) if refuse[0] else RT
@app.get("/api/routines")
def routines(): return rt()
@app.post("/api/routines/{i}")
async def routine(i: str, r: Request):
    b = await r.json()
    if not refuse[0]:
        if i == "pause": RT["paused"] = b["paused"]
        else: RT["routines"][0]["on"] = b["on"]
    return rt()
@app.post("/api/timers")
async def add_timer(r: Request):
    b = await r.json()
    if b["kind"] == "say":
        if "print" in b["text"]: return JSONResponse({"detail": "nothing is printing right now."}, 400)
        b["minutes"] = 0
    if not refuse[0]: RT["timers"].append({"id": "t1", "kind": b["kind"], "name": f"{b['text']} {b['minutes']:g}", "due": "", "time": "23:10"})
    return rt()
@app.delete("/api/timers/{i}")
def drop_timer(i: str):
    if not refuse[0]: RT["timers"].clear()
    return rt()
@app.get("/test/refuse/{n}")
def refusing(n: int): refuse[0] = bool(n); return {}
@app.get("/api/home-layout")
def home_layout():
    if old[0] or which[0] == "none": return JSONResponse({"detail": "Not Found"}, 404)
    if which[0] == "locked": return JSONResponse({"detail": "This key may not"}, 403)
    if which[0] == "broken": return JSONResponse({"detail": "boom"}, 500)
    return HOMES[which[0]]
sick = [False]  # a server where nothing of the System page answers
def ago(hours): return time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(time.time() - hours * 3600))
def system(reply): return JSONResponse({"detail": "Not Found"}, 404) if sick[0] else reply
@app.get("/api/server/containers")
def containers():
    c = lambda n, s, h, u: {"name": n, "image": n, "status": s, "health": h, "ports": "", "started_at": "", "uptime": u}
    return system({"containers": [c("home-cinema", "running", "healthy", "19h 22m"), c("tunnel", "running", None, "3d 1h"), c("notes", "running", "unhealthy", "2h 5m"), c("old-test", "exited", "unhealthy", None)]})
@app.get("/api/server/tunnel")
def tunnel(): return system({"routes": [{"hostname": "home.example.com", "service": "http://host.docker.internal:3001"}], "domain": "example.com"})
@app.get("/api/server/backups")
def backups(): return system({"last_updated": ago(9), "gdrive_mirror": {"last_sync": ago(9), "size": "12.4G"}, "gdrive_snapshots": {"snapshots": [{"name": "a", "size": "9.8G", "date": ago(24 * 20)}]}})
@app.get("/api/home-check")
def home_check(): return system({"state": "ok", "checked": "now", "status": "warn", "findings": [{"id": "a", "level": 1, "title": "Small", "meaning": "m", "step": "s"}, {"id": "b", "level": 2, "title": "Big", "meaning": "m", "step": "s"}]})
@app.get("/api/network")
def network(hours: int = 24):
    at = time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(time.time() - 600))
    c = lambda n, k, d, u: {"entity_id": "device_tracker." + n, "friendly_name": n, "state": "home", "ip": "192.0.2.7", "mac": "", "connection_type": k, "deco_device": "", "down_kbps": d, "up_kbps": u}
    return system({"mesh_nodes": [{"entity_id": "n", "friendly_name": "Hallway", "state": "home"}], "clients": [c("lamp", "band2_4", 0, 0), c("computer", "wired", 2048, 100)],
                   "bandwidth_history": [{"entity_id": "sensor.computer_download_speed", "value": 300.0, "ts": at}], "stale": False})
@app.get("/api/analytics")
def analytics(metric: str, hours: int = 24):
    day = time.strftime("%Y-%m-%d")
    return system({"data": {"activity": [{"day": day, "domain": "light", "events": 12}, {"day": day, "domain": "sensor", "events": 900}],
                            "presence": [{"day": day, "entity_id": "binary_sensor.room_door", "state": "on", "transitions": 6}],
                            "network": [{"day": day, "entity_id": "sensor.computer_download_speed", "avg": 300.0, "max": 500.0, "samples": 9}]}[metric]})
@app.get("/test/sick/{n}")
def be_sick(n: int): sick[0] = bool(n); return {}
@app.get("/test/home")
def test_home(which_: str = Query("yours", alias="which")): which[0] = which_; return {}

@app.get("/api/colours")
async def colours():
    if which[0] == "dims": return {"colours": [{**c, "lamps": [{**l, "entity_id": e} for l, e in zip(c["lamps"], OTHER)]} for c in COLOURS]}
    if which[0] in ("other", "empty"): return {"colours": [{**c, "lamps": [{**c["lamps"][0], "entity_id": OTHER[0]}]} for c in COLOURS] if which[0] == "other" else []}
    return JSONResponse({"detail": "Not Found"}, 404) if old[0] else {"colours": COLOURS}

@app.get("/api/modes")
async def modes():
    if which[0] in ("other", "empty"): return {"active": None, "modes": [{**MODES[0], "lamps": [L(OTHER[0], True, 100, 2700), L(OTHER[1], True)]}] if which[0] == "other" else []}
    return JSONResponse({"detail": "Not Found"}, 404) if old[0] else {"active": None, "modes": MODES}

@app.post("/api/modes/{i}")
async def run_mode(i: str, r: Request):
    b = await r.json(); log.append(["mode", i, b])
    m = next((m for m in MODES if m["id"] == i), None)
    if old[0] or not m: return JSONResponse({"detail": "Not Found"}, 404)
    await asyncio.sleep(0.4)
    failed = []
    for w in m["lamps"]:
        k = w["entity_id"]; name = k.split(".")[1].replace("_", " ").capitalize()
        if name in broken: failed.append(name); continue
        S[k][0] = "on" if w["on"] else "off"
        if "percent" in w:
            S[k][1]["brightness"] = round(w["percent"] * 2.55) if k == T else w["percent"]
            set_white(k, max(w["kelvin"], 2500 if k == B else 2200))
        asyncio.create_task(tell(k))
    if m["purifier"]: S["fan.air_purifier"][1]["mode"] = m["purifier"]; asyncio.create_task(tell("fan.air_purifier"))
    return {"status": "partial" if failed else "ok", "mode": i, "name": m["name"], "failed": failed, "active": None if failed else i}

async def tell(k):
    await asyncio.sleep(0.3)
    for w in [] if mute[0] else list(socks):
        try: await w.send_json({"type": "state_changed", "entity": ent(k)})
        except Exception: socks.discard(w)

@app.post("/api/entities/{k}/{kind}")
async def act(k: str, kind: str, r: Request):
    b = await r.json(); log.append([k, kind, b]); await asyncio.sleep(0.12)
    if k == "switch.corner_lamp" and not obey[0]: return JSONResponse({}, 500)  # a lamp that never obeys
    s, q = S[k], b.get("params") or {}
    if k == "sensor.printer_status":
        if b["action"] == "stop": return {"success": True, "result": {"success": False}}  # as HomeBot does when the printer is unreachable
        s[1]["gcode_state"] = {"pause": "pause", "resume": "running"}[b["action"]]
        asyncio.create_task(tell(k)); return {"success": True, "result": {"success": True}}
    if k == "switch.monitor":  # as slow as the real one, and with no Xbox playing
        a = b["action"]
        if a == "set_volume": return JSONResponse({}, 500)
        await asyncio.sleep(0.5)
        if a in ("turn_on", "turn_off"): s[0] = a[5:]
        else: s[1].update(q)
        async def later():
            await asyncio.sleep(1); await tell(k)
            if q.get("input") == "HDMI":
                await asyncio.sleep(6); s[1].update(input="USB-C", input_note="HDMI has no signal, so the monitor went back to USB-C"); await tell(k)
        asyncio.create_task(later()); return {"success": True}
    if k == "media_player.spotify":
        a = b["action"]
        if a in ("play", "pause"): s[0] = "playing" if a == "play" else "paused"
        if a == "volume_set": s[1]["volume_level"] = int(float(q.get("volume_level") or 0.5) * 100) / 100
        if a == "seek": s[1]["media_position"] = int(q["position"])
        if a in ("shuffle", "repeat"): s[1][a] = q["state"]
        if a == "play" and refuse_music[0]:
            if refuse_music[0] == "inside": return {"success": True, "result": {"success": False, "error": "No speaker is awake"}}
            return JSONResponse({"detail": "boom"}, 500)
        if a == "play" and q.get("uris"): s[1].update(media_title=q["uris"][0], media_position=0)
        asyncio.create_task(tell(k)); return {"success": True}
    if "state" in b: s[0] = b["state"]
    if b.get("action"): s[0] = "on" if b["action"] == "turn_on" else "off"
    # HomeBot's corner lamp rule: a colour or warm light switches it off.
    if obey[0] and k.startswith("light.") and b.get("state") != "off" and not b.get("keep_corner") and (b.get("rgb_color") or 0 < b.get("color_temp_kelvin", 0) <= 2700) and S[C][0] == "on":
        S[C][0] = "off"; asyncio.create_task(tell(C))
    for f, t in (("brightness", "brightness"), ("mode", "mode")):
        if f in b: s[1][t] = b[f]
    if "rgb_color" in b: set_rgb(k, b["rgb_color"])
    if "color_temp_kelvin" in b: set_white(k, b["color_temp_kelvin"])
    asyncio.create_task(tell(k)); return {"success": True}

@app.websocket("/ws/events")
async def ws(w: WebSocket):
    if w.headers.get("x-api-key") != "test-key": return await w.close(1008)
    if time.time() < down[0]: return await w.close(1011)
    await w.accept(); socks.add(w)
    if not silent[0]:
        await asyncio.sleep(slow[0])
        await w.send_json({"type": "init", "states": {}, "entities": [ent(k) for k in here()]})
    try:
        while True:
            await w.receive_json(); await w.send_json({"type": "pong"})
    except Exception: socks.discard(w)

@app.websocket("/api/live")
async def live(w: WebSocket):  # a pretend Gemini: typed words choose what happens
    if w.headers.get("x-api-key") != "test-key": return await w.close(1008)
    await w.accept(); await w.send_json({"type": "ready", "name": "Nova"}); heard = 0
    speech = bytes(4800)  # a tenth of a second
    try:
        while True:
            m = await w.receive()
            if m["type"] == "websocket.disconnect": return
            if m.get("bytes"):
                heard += len(m["bytes"]); log.append(["mic" if any(m["bytes"]) else "silence", heard]); continue
            d = json.loads(m["text"]); log.append(["talk", d])
            if d["type"] == "confirm":
                await w.send_json({"type": "confirmed", "id": d["id"]}); await w.send_json({"type": "said", "text": "Okay." if d["yes"] else "Left alone."}); await w.send_json({"type": "turn"}); continue
            t = d["text"]; await w.send_json({"type": "heard", "text": t, "whole": True}); await asyncio.sleep(0.3)
            if t == "bye": await w.send_json({"type": "closed", "why": "goodbye"}); return await w.close()
            if t == "quiet": await w.send_json({"type": "closed", "why": "quiet"}); return await w.close()
            if t == "lamp":
                await w.send_json({"type": "tool", "id": "1", "name": "home_control", "args": {"device": "table lamp"}, "state": "running"}); await asyncio.sleep(0.4)
                S["light.table_lamp"][1]["brightness"] = 102; await tell("light.table_lamp")
                await w.send_json({"type": "tool", "id": "1", "name": "home_control", "state": "done"}); await w.send_json({"type": "card", "id": "devices", "card": {"kind": "devices", "entities": ["light.table_lamp"]}})
            if t == "tea": await w.send_json({"type": "card", "id": "show:tea", "card": {"kind": "shown", "title": "Tea", "layout": "steps", "items": [{"label": "Boil", "symbol": "flame"}], "colour": "orange", "note": ""}})
            if t == "film": await w.send_json({"type": "confirm", "id": "a1", "text": "download it"})
            await w.send_json({"type": "said", "text": "First. "}); await w.send_bytes(speech * 6); await w.send_json({"type": "said", "text": "Second."}); await w.send_bytes(speech * 6); await w.send_json({"type": "turn"})
    except Exception: pass

@app.get("/test/white")
async def white():  # someone else sets the bedside lamp to a white
    set_white("light.bedside", 4000); await tell("light.bedside"); return {}
@app.get("/test/modes")
async def test_modes(older: int = 0, corner: int = 0, fail: str = ""):
    old[0], obey[0] = bool(older), bool(corner); broken[:] = [fail] if fail else []; return {}
@app.get("/test/set/{k}")
async def test_set(k: str, state: str = "on", brightness: int = 0, kelvin: int = 0, rgb: str = ""):
    S[k][0] = state
    if brightness: S[k][1]["brightness"] = brightness
    if kelvin: set_white(k, kelvin)
    if rgb: set_rgb(k, [int(v) for v in rgb.split("-")])
    await tell(k); return {}
@app.get("/test/paths")
async def paths(): return asked
@app.get("/test/delay/{s}")
async def delay(s: float): slow[0] = s; return {}
@app.get("/test/mute/{n}")
async def be_mute(n: int): mute[0] = bool(n); return {}
@app.get("/test/socket/{n}")
async def silent_socket(n: int): silent[0] = bool(n); return {}
@app.get("/api/costs")
def costs(range: str = "month"): return {"total": 1.5, "today": 0.1, "previous": None, "since": None, "unpriced": 0, "days": [], "features": [], "models": [], "local": [], "kinds": {}}
@app.get("/test/log")
async def get_log(): return log
@app.get("/test/down/{s}")
async def go_down(s: float):
    down[0] = time.time() + s
    for w in list(socks): await w.close()
    return {}
# The kitchen is HomeBot's own code with its own empty files. KITCHEN names a checkout that has it.
import os, pathlib, tempfile
os.environ["DATA_DIR"] = tempfile.mkdtemp()
sys.path.insert(0, os.environ.get("KITCHEN") or str(pathlib.Path(__file__).resolve().parent.parent))
try:
    from core.routes_kitchen import router as kitchen
    app.include_router(kitchen)
except ImportError as e: print("no kitchen:", e)
uvicorn.run(app, host="127.0.0.1", port=int(sys.argv[1]), log_level="warning")
