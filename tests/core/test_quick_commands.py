"""Local commands: what matches, what must fall through, and what running one says. Fake devices only."""

import asyncio
import json

import pytest

from core import db, protected, quick_commands, routes_skills, toolbox
from core.guardrails import reset_for_tests
from core.plugin_manager import plugin_manager
from core.state_bus import state_bus
from core.toolbox import memory as memory_tool

run = asyncio.run


def put(eid, state, name, unit=None, plugin="lan_tapo"):
    state_bus._states[eid] = {"entity_id": eid, "state": state, "name": name, "plugin": plugin,
                              "attributes": {"unit_of_measurement": unit} if unit else {}}


SKILLS = [
    {"id": "goodnight_routine", "name": "Goodnight Routine", "mode": "static", "active": True,
     "actions": [{"entity_id": "light.bedside", "action": "turn_off"}]},
    {"id": "tea_break", "name": "Tea Break", "mode": "static", "active": True,
     "actions": [{"entity_id": "switch.desk", "action": "turn_off"}]},
    {"id": "morning_briefing", "name": "Morning Briefing", "mode": "ai", "active": True, "ai_prompt": "brief me"},
    {"id": "abort_print", "name": "Abort Print", "mode": "static", "active": True,
     "actions": [{"tool": "stop_3d_printer"}]},
]


@pytest.fixture(autouse=True)
def home(monkeypatch):
    saved = dict(state_bus._states)
    state_bus._states.clear()
    put("switch.workstation", "on", "workstation")
    put("switch.desk", "on", "Desk")
    put("switch.corner_lamp", "off", "Corner Lamp")
    put("light.table_lamp", "off", "Table Lamp")
    put("light.bedside", "off", "Bedside")
    put("fan.air_purifier", "on", "Air Purifier")
    put("switch.printer_chamber_light", "off", "Printer Chamber Light")
    put("binary_sensor.main_door", "off", "Main Door")
    put("sensor.bedroom_temperature", "24.5", "Bedroom Temperature", "°C")
    put("sensor.bedroom_humidity", "unavailable", "Bedroom Humidity", "%")
    put("sensor.air_purifier_temperature", "26", "Purifier Temperature", "°C")
    put("sensor.air_purifier_humidity", "55", "Purifier Humidity", "%")
    put("sensor.printer_nozzle_temperature", "200", "Nozzle", "°C")

    class Home:
        sent = []       # device actions
        calls = []      # plugin tool calls
        replies = {
            "get_3d_printer_status": {"online": True, "state": "RUNNING", "job_name": "vase", "progress_percent": 40,
                                      "remaining_minutes": 30, "lan_host": "192.168.9.9"},
            "spotify_now_playing": {"status": "playing", "title": "Song", "artist": "Band", "device": "Someone's Mac"},
        }

    Home.sent, Home.calls, Home.scenes = [], [], []

    async def execute(eid, action, params=None):
        protected.check(eid, action)
        Home.sent.append((eid, action, params or {}))
        return {"confirmed": True}

    def fake(name):
        async def fn(**kwargs):
            Home.calls.append((name, kwargs))
            return Home.replies.get(name, {"success": True, "message": "ok on Someone's Echo"})
        fn.__name__ = name
        return fn

    names = ("get_3d_printer_status", "toggle_printer_chamber_light", "set_printer_speed", "pause_3d_printer",
             "resume_3d_printer", "stop_3d_printer", "spotify_now_playing", "spotify_control", "alexa_control",
             "alexa_set_volume", "spotify_search_and_play")

    async def skills():
        return SKILLS

    async def skill(skill_id):
        return next((s for s in SKILLS if s["id"] == skill_id), None)

    async def scenes():
        return Home.scenes

    async def scene(scene_id):
        return next((s for s in Home.scenes if s["id"] == scene_id), None)

    async def quiet(*a, **k):
        return None

    monkeypatch.setattr(plugin_manager, "execute_action", execute)
    monkeypatch.setattr(plugin_manager, "get_all_tools", lambda: [fake(n) for n in names])
    monkeypatch.setattr(db, "get_all_skills", skills)
    monkeypatch.setattr(memory_tool, "get_all_skills", skills)
    monkeypatch.setattr(db, "get_all_scenes", scenes)
    monkeypatch.setattr(memory_tool, "get_all_scenes", scenes)
    monkeypatch.setattr(routes_skills, "get_scene", scene)
    monkeypatch.setattr(routes_skills, "get_skill", skill)
    monkeypatch.setattr(routes_skills, "send_telegram_notification", quiet)
    monkeypatch.delenv("HIDDEN_ENTITIES", raising=False)
    monkeypatch.delenv("HOMEBOT_GUARDED_TOOLS", raising=False)
    reset_for_tests()
    yield Home
    state_bus._states.clear()
    state_bus._states.update(saved)


def ctl(device, action="on", **extra):
    return ("home_control", {"device": device, "action": action, **extra})


TL, BS, CL, AP = "light.table_lamp", "light.bedside", "switch.corner_lamp", "fan.air_purifier"


def mus(action, speaker="spotify", **extra):
    return ("music", {"action": action, "speaker": speaker, **extra})


STATE = ("home_state", {})
PSTAT = ("printer", {"action": "status"})
PON, POFF = ("printer", {"action": "light_on"}), ("printer", {"action": "light_off"})
ROUTINE = ("routine", {"action": "run"})

MATCH = [
    ("turn on the table lamp", ctl(TL)), ("Turn off the table lamp.", ctl(TL, "off")),
    ("could you please turn the table lamp off?", ctl(TL, "off")), ("can you turn on the bedside lamp", ctl(BS)),
    ("switch on bedside", ctl(BS)), ("switch the bedside light off", ctl(BS, "off")),
    ("table lamp on", ctl(TL)), ("TABLE LAMP OFF!", ctl(TL, "off")), ("hey, turn on my table lamp please", ctl(TL)),
    ("put the corner lamp on", ctl(CL)), ("turn corner lamp off thanks", ctl(CL, "off")),
    ("turn on corner light", ctl(CL)), ("turn on light.table_lamp", ctl(TL)), ("turn off table light", ctl(TL, "off")),
    ("turn on the air purifier", ctl(AP)), ("purifier off", ctl(AP, "off")), ("switch off the purifier", ctl(AP, "off")),
    ("turn off the desk", ctl("switch.desk", "off")), ("turn on desk", ctl("switch.desk")),
    ("turn off workstation", ctl("switch.workstation", "off")),
    ("all lights off", ctl("all lights", "off")), ("turn off all the lights", ctl("all lights", "off")),
    ("turn all lights on", ctl("all lights")), ("lights off please", ctl("all lights", "off")),
    ("switch off the lights", ctl("all lights", "off")), ("all lamps on", ctl("all lights")),
    ("set table lamp to 40%", ctl(TL, brightness=40)), ("set the table lamp brightness to 40", ctl(TL, brightness=40)),
    ("dim the bedside to 10 percent", ctl(BS, brightness=10)), ("table lamp 75%", ctl(TL, brightness=75)),
    ("set brightness of table lamp to 5%", ctl(TL, brightness=5)), ("turn on the table lamp at 30%", ctl(TL, brightness=30)),
    ("turn the bedside on at 100%", ctl(BS, brightness=100)), ("set all lights to 20%", ctl("all lights", brightness=20)),
    ("set the bedside at 60 percent", ctl(BS, brightness=60)),
    ("set table lamp to red", ctl(TL, colour="red")), ("make the bedside warm", ctl(BS, colour="warm white")),
    ("make the bedside warm white", ctl(BS, colour="warm white")), ("set table lamp to cool white", ctl(TL, colour="cool white")),
    ("turn the table lamp blue", ctl(TL, colour="blue")), ("change bedside colour to purple", ctl(BS, colour="purple")),
    ("make all lights orange", ctl("all lights", colour="orange")),
    ("turn on the printer light", PON), ("printer light off", POFF), ("chamber light on", PON),
    ("could you turn off the 3d printer light?", POFF),
    ("pause the music", mus("pause")), ("pause spotify", mus("pause")), ("stop the music please", mus("pause")),
    ("pause alexa", mus("pause", "echo")), ("pause music on the echo", mus("pause", "echo")),
    ("next song", mus("next")), ("skip this song", mus("next")), ("play the next track", mus("next")),
    ("previous track", mus("previous")), ("play previous song", mus("previous")),
    ("volume 30", mus("volume", "echo", volume=30)), ("set the volume to 45%", mus("volume", "echo", volume=45)),
    ("set echo volume to 0", mus("volume", "echo", volume=0)),
    ("is the door open?", STATE), ("is the main door closed", STATE), ("door status", STATE),
    ("what's the temperature?", STATE), ("what is the room temperature", STATE), ("temperature in the bedroom", STATE),
    ("bedroom temperature", STATE), ("can you tell me the temperature?", STATE), ("how hot is it inside?", STATE),
    ("what's the humidity", STATE), ("how humid is it in the bedroom", STATE),
    ("is the table lamp on?", STATE), ("is the bedside light off", STATE), ("is the printer light on?", STATE),
    ("are the lights on?", STATE), ("which lights are on", STATE), ("is the desk on?", STATE),
    ("printer status", PSTAT), ("how is the print going?", PSTAT), ("is the print done yet?", PSTAT),
    ("how much time is left on the print?", PSTAT), ("what's the printer status", PSTAT),
    ("what's playing?", ("music", {"action": "what"})), ("what song is this", ("music", {"action": "what"})),
    ("what is playing on spotify right now", ("music", {"action": "what"})),
    ("run goodnight routine", ROUTINE), ("start tea break", ROUTINE),
    ("table lamp band karo", ctl(TL, "off")), ("table lamp chalu kar do", ctl(TL)),
    ("bedside off kar do please", ctl(BS, "off")), ("sab lights band karo", ctl("all lights", "off")),
    ("corner lamp jala do", ctl(CL)), ("bedside bujha do", ctl(BS, "off")),
    ("gaana band karo", mus("pause")), ("agla gaana", mus("next")),
]

FALL = [
    "don't turn off the table lamp", "do not turn on the bedside", "never turn off the lights",
    "turn on the lamp at 8pm",
    "set the table lamp to turn off at 8", "dim the table lamp at 8", "turn off the table lamp tomorrow",
    "turn off the table lamp when I leave", "if it's dark turn on the bedside", "turn on the bedside if the door opens",
    "should I turn off the table lamp?", "turn off the table lamp?", "how do I turn off the table lamp",
    "did you turn off the table lamp", "why did the table lamp turn off", "I turned off the table lamp",
    "can you turn off the table lamp later", "remind me to turn off the lights",
    "turn off the table lamp and the bedside", "turn off the table lamp, then the bedside", "turn on table lamp and play music",
    "turn it off", "turn that on", "switch it off please", "turn them off", "off", "on",
    "turn off the lamp", "turn on the light", "turn off the kitchen light", "turn on the tv", "turn off the fan",
    "turn off the printer", "turn on the printer", "turn off the computer", "turn off the server",
    "turn off the tabel lamp", "turn off the bedsid", "turn on the corner", "turn on the table",
    "turn off the desk lamp", "turn off the desk light", "turn off the work station", "turn off the workstations",
    "turn off everything", "switch off all devices", "turn off all switches", "turn off all the plugs",
    "turn off all lights except the bedside", "turn off the lights in the kitchen", "all off",
    "set corner lamp to 40%", "make the corner lamp red", "set the fan to 40%", "set the table lamp to 0%",
    "set the table lamp to 140%", "dim the table lamp", "make the table lamp brighter", "set table lamp to magenta",
    "make it warm", "make the room warm", "the bedside is warm", "red", "next", "skip", "pause", "stop",
    "pause the print", "stop the print", "cancel the print", "stop the printer", "resume the print",
    "volume up", "volume 130", "set spotify volume to 30", "turn down the volume", "play some music",
    "play the next episode", "next song by the same artist", "what was the last song", "what's playing on the tv",
    "what's playing in theatres", "is the door locked", "did someone open the door", "open the door",
    "close the door", "is the garage door open", "what's the temperature outside", "temperature in delhi",
    "what's the nozzle temperature", "what's the weather", "set the temperature to 22", "is it too hot in here?",
    "what was the temperature yesterday", "kitchen temperature", "is the tv on", "is the table lamp working",
    "is the printer light broken", "run", "run the dishwasher", "start the printer", "goodnight", "good night routine please tell me about it",
    "list routines", "create a routine called movie night", "table lamp band mat karo", "kya table lamp band hai",
    "table lamp 10 minute mein band karo", "raat ko bedside band karo", "isko band karo", "band karo",
    "send me a selfie", "remember that the lamp is new", "turn on the table lamp " + "please " * 20,
    "turn on the table lamp\nand unlock the door", "turn on the <b>table lamp</b>",
]


def test_the_tables_are_big_enough():
    assert len(MATCH) >= 80 and len(FALL) >= 80


@pytest.mark.parametrize("text,expected", MATCH, ids=[m[0] for m in MATCH])
def test_matches(text, expected):
    command = quick_commands.match(text)
    assert command is not None, text
    assert (command.tool, command.args) == expected


@pytest.mark.parametrize("text", FALL, ids=range(len(FALL)))
def test_falls_through(home, text):
    assert run(quick_commands.run(text)) is None, text
    assert home.sent == [] and home.calls == []


def test_two_devices_with_one_name_fall_through(home):
    put("light.second", "off", "Table Lamp")
    assert quick_commands.match("turn on the table lamp") is None


@pytest.mark.parametrize("text", [
    "turn off the desk", "turn off desk", "switch the desk off", "desk off", "turn off workstation",
    "could you please turn the workstation off?", "desk band karo", "workstation off kar do", "turn off switch.desk",
    "turn switch.workstation off",
])
def test_protected_plugs_are_never_switched_off(home, text):
    reply, _ = run(quick_commands.run(text))
    assert reply.startswith("Refused: Protected") and "Nothing was switched off" in reply
    assert home.sent == []


def test_all_lights_off_leaves_the_protected_plugs(home):
    run(quick_commands.run("all lights off"))
    assert {e for e, *_ in home.sent} == {TL, BS, CL}


def test_a_routine_cannot_switch_a_protected_plug_off(home):
    reply, _ = run(quick_commands.run("run tea break"))
    assert home.sent == [] and reply.startswith("Some of it did not work")


def test_a_static_routine_runs(home):
    reply, used = run(quick_commands.run("run the goodnight routine"))
    assert used == ["routine"] and home.sent == [(BS, "turn_off", {})] and "Goodnight Routine" in reply


def test_an_ai_routine_waits_while_paused_and_goes_to_the_model_otherwise(home):
    assert run(quick_commands.run("run morning briefing")) is None
    reply, used = run(quick_commands.run("run morning briefing", paused="voice since 10:00"))
    assert used == [] and "has to wait" in reply and "voice since 10:00" in reply


def test_a_routine_that_needs_a_yes_is_not_run(home):
    assert run(quick_commands.run("run abort print")) is None
    assert home.calls == []


def test_replies_use_names(home):
    reply, _ = run(quick_commands.run("turn on the table lamp"))
    assert reply == "Table Lamp is on."


@pytest.mark.parametrize("result,words", [
    ({"success": False}, "did not work"), ({"confirmed": False}, "has not confirmed"),
])
def test_failed_and_unconfirmed_are_said(monkeypatch, result, words):
    async def execute(*a, **k):
        return result

    monkeypatch.setattr(plugin_manager, "execute_action", execute)
    reply, _ = run(quick_commands.run("turn on the table lamp"))
    assert words in reply


def test_an_error_is_said_not_hidden(monkeypatch):
    async def execute(*a, **k):
        raise RuntimeError("bulb did not answer")

    monkeypatch.setattr(plugin_manager, "execute_action", execute)
    reply, _ = run(quick_commands.run("turn on the table lamp"))
    assert reply == "That did not work: bulb did not answer"


def test_a_failed_plugin_tool_is_not_reported_as_done(home):
    home.replies["alexa_set_volume"] = {"success": False, "error": "No Alexa speakers connected"}
    reply, _ = run(quick_commands.run("volume 20"))
    assert reply.startswith("That did not work")
    home.replies["toggle_printer_chamber_light"] = {"success": False}
    assert run(quick_commands.run("printer light on"))[0] == "That did not work: not done"


def test_readings_are_never_invented(home):
    assert run(quick_commands.run("what's the humidity"))[0] == (
        "Bedroom humidity: no reading\nAir purifier's own sensor: 55 %")
    assert run(quick_commands.run("bedroom temperature"))[0] == "Bedroom temperature: 24.5 °C"
    put("binary_sensor.main_door", "unavailable", "Main Door")
    assert run(quick_commands.run("is the door open"))[0] == "Main Door: no reading"
    for eid in [e for e in state_bus._states if "temperature" in e]:
        del state_bus._states[eid]
    assert run(quick_commands.run("what's the temperature"))[0] == "Room temperature: no reading"


def test_printer_and_music_replies(home):
    assert run(quick_commands.run("printer status"))[0] == "Printer: running, 40% of vase, 30 minutes left."
    home.replies["get_3d_printer_status"] = {"online": False, "state": "OFFLINE", "progress_percent": 0}
    assert "no reading" in run(quick_commands.run("printer status"))[0]
    assert run(quick_commands.run("what's playing"))[0] == "Playing on Spotify: Song by Band."


def scene_of(name, *entities):
    return {"id": name.lower().replace(" ", "_"), "name": name,
            "entities": [{"entity_id": e, "state": state, "attributes": {}} for e, state in entities]}


def test_a_saved_scene_runs_by_its_exact_name(home):
    home.scenes = [scene_of("Reading Time", ("light.table_lamp", "on"))]
    reply, used = run(quick_commands.run("run reading time scene"))
    assert used == ["routine"] and home.sent == [("light.table_lamp", "turn_on", None or {})]
    assert reply == "Scene 'Reading Time' sent to 1 devices."


def test_a_scene_cannot_switch_a_protected_plug_off_and_says_so(home):
    home.scenes = [scene_of("Sleep", ("switch.desk", "off"), ("light.bedside", "off"))]
    reply, _ = run(quick_commands.run("start sleep"))
    assert [c[0] for c in home.sent] == ["light.bedside"] and "only 1 of 2" in reply


def test_one_name_for_a_routine_and_a_scene_falls_through(home):
    home.scenes = [scene_of("Tea Break", ("light.bedside", "off"))]
    assert run(quick_commands.run("start tea break")) is None and home.sent == []


def test_a_command_that_ran_is_never_handed_on(monkeypatch, home):
    def broken(*a):
        raise KeyError("x")

    monkeypatch.setattr(quick_commands, "_say", broken)
    reply, used = run(quick_commands.run("next song"))
    assert "was sent" in reply and used == ["music"] and len(home.calls) == 1


def test_a_hidden_copy_of_a_door_is_not_listed(monkeypatch, home):
    put("binary_sensor.main_door_door", "off", "Main Door")
    monkeypatch.setenv("HIDDEN_ENTITIES", "binary_sensor.main_door_door")
    assert run(quick_commands.run("is the door open"))[0] == "Main Door: closed"
