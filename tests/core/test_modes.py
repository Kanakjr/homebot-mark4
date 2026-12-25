"""Room modes and the corner lamp rule, with fake lamps: nothing here can reach a real one."""
import asyncio

import pytest
from fastapi.testclient import TestClient

from core import modes, quick_commands, routes_skills
from core.plugin_manager import plugin_manager
from core.state_bus import state_bus
from core.toolbox import home, memory

run = asyncio.run
TABLE, BED, CORNER, FAN = "light.table_lamp", "light.bedside", "switch.corner_lamp", "fan.air_purifier"


class Lamps:
    id = "fake"

    def __init__(self, bus):
        self.bus, self.calls, self.dead, self.slow = bus, [], set(), {}

    def get_entities(self):
        return [{"entity_id": e} for e in self.bus]

    async def poll(self):
        return []

    async def handle_action(self, eid, action, params):
        await asyncio.sleep(self.slow.get(eid, 0))
        if eid in self.dead:
            raise RuntimeError(f"{eid} did not answer")
        self.calls.append((eid, action, params))
        if action in ("turn_on", "turn_off"):
            self.bus[eid]["state"] = action[5:]
        return {"confirmed": True}

    def did(self, eid):
        return [(a, p) for e, a, p in self.calls if e == eid]


@pytest.fixture
def lamps(monkeypatch):
    bus = {TABLE: {"entity_id": TABLE, "name": "Table Lamp", "state": "on", "plugin": "lan_wiz", "attributes": {}},
           BED: {"entity_id": BED, "name": "Bedside", "state": "on", "plugin": "lan_tapo", "attributes": {}},
           CORNER: {"entity_id": CORNER, "name": "Corner Lamp", "state": "on", "plugin": "lan_wiz", "attributes": {}},
           "switch.workstation": {"entity_id": "switch.workstation", "name": "workstation", "state": "on", "plugin": "lan_tapo", "attributes": {}},
           FAN: {"entity_id": FAN, "name": "Air purifier", "state": "on", "plugin": "lan_miio", "attributes": {}}}
    fake = Lamps(bus)
    monkeypatch.setattr(state_bus, "get_state", bus.get)
    monkeypatch.setattr(state_bus, "get_all_states", lambda: bus)
    monkeypatch.setattr(plugin_manager, "_plugins", {"fake": fake})
    monkeypatch.setattr(plugin_manager, "_entity_plugin_map", {e: "fake" for e in bus})
    monkeypatch.setattr(modes, "_active", None)
    monkeypatch.setattr(modes, "_lock", asyncio.Lock())
    return fake


async def act(eid, action, params=None):
    await plugin_manager.execute_action(eid, action, params)
    await asyncio.sleep(0.02)


def test_study_turns_the_corner_lamp_on_and_it_stays_on(lamps):
    lamps.bus[CORNER]["state"] = "off"

    async def go():
        done = await modes.apply("study")
        await asyncio.sleep(0.02)
        return done
    done = run(go())
    assert done == {"status": "ok", "mode": "study", "name": "Study", "failed": [], "active": "study"}
    assert lamps.did(CORNER) == [("turn_on", {})]
    assert lamps.did(TABLE) == [("turn_on", {"brightness": 255, "color_temp": 2700})]
    assert lamps.did(BED) == [("turn_on", {"brightness": 40, "color_temp": 2700})]
    assert lamps.did(FAN) == [("set_mode", {"mode": "silent"})]


def test_relax_uses_each_lamps_own_scale(lamps):
    run(modes.apply("relax"))
    assert lamps.did(TABLE)[0][1]["brightness"] == 102      # 40% of 255
    assert lamps.did(BED)[0][1]["brightness"] == 30         # Tapo counts to 100
    assert lamps.did(CORNER) == [("turn_off", {})]
    assert lamps.did(FAN) == []


@pytest.mark.parametrize("mode", modes.MODES)
def test_no_mode_touches_anything_but_the_lamps_and_the_purifier(lamps, mode):
    run(modes.apply(mode))
    assert {c[0] for c in lamps.calls} <= {TABLE, BED, CORNER, FAN}


@pytest.mark.parametrize("params,off", [
    ({"rgb": [255, 0, 0]}, True), ({"rgb_color": [0, 0, 255], "brightness": 100}, True), ({"color_temp": 2200}, True),
    ({"color_temp_kelvin": 2700}, True), ({"color_temp": 4000}, False), ({"color_temp": 6500}, False),
    ({"brightness": 40}, False), ({}, False), (None, False), ({"color_temp": 2200, "keep_corner": True}, False)])
def test_colour_and_warm_light_switch_the_corner_lamp_off(lamps, params, off):
    run(act(BED, "turn_on", params))
    assert (lamps.bus[CORNER]["state"] == "off") is off


def test_corner_lamp_switched_on_by_hand_stays_until_the_next_colour(lamps):
    async def go():
        await act(TABLE, "turn_on", {"rgb": [255, 0, 0]})
        await act(CORNER, "turn_on")
        await act(TABLE, "turn_on", {"brightness": 20})
        kept = lamps.bus[CORNER]["state"]
        await act(TABLE, "turn_on", {"rgb": [0, 0, 255]})
        return kept, lamps.bus[CORNER]["state"]
    assert run(go()) == ("on", "off")


def test_a_corner_lamp_that_is_off_or_dead_never_spoils_the_colour(lamps):
    lamps.dead = {CORNER}
    run(act(BED, "turn_on", {"rgb": [255, 0, 0]}))
    assert lamps.did(BED)
    lamps.dead, lamps.bus[CORNER]["state"] = set(), "off"
    run(act(BED, "turn_on", {"rgb": [255, 0, 0]}))
    assert lamps.did(CORNER) == []


def test_a_failed_colour_leaves_the_corner_lamp(lamps):
    lamps.dead = {BED}

    async def go():
        with pytest.raises(RuntimeError):
            await act(BED, "turn_on", {"rgb": [255, 0, 0]})
        await asyncio.sleep(0.02)
    run(go())
    assert lamps.bus[CORNER]["state"] == "on"


def test_one_dead_lamp_does_not_stop_the_mode(lamps):
    lamps.dead = {BED}
    done = run(modes.apply("goodnight"))
    assert (done["status"], done["failed"], done["active"]) == ("partial", ["Bedside"], None)
    assert lamps.bus[TABLE]["state"] == lamps.bus[CORNER]["state"] == "off"


def test_nothing_answered_is_a_failure(lamps):
    lamps.dead = {TABLE, BED, CORNER, FAN}
    assert run(modes.apply("movie"))["status"] == "failed"
    lamps.dead, lamps.bus[FAN]["state"] = {TABLE, BED, CORNER}, "off"       # nothing to do for the purifier is not a success
    assert run(modes.apply("movie"))["status"] == "failed"
    assert run(modes.say("movie")).startswith("FAILED")


def test_two_quick_taps_end_in_the_second_mode(lamps):
    lamps.slow = {TABLE: 0.03}

    async def go():
        await asyncio.gather(modes.apply("bright"), modes.apply("goodnight"))
    run(go())
    assert {lamps.bus[e]["state"] for e in (TABLE, BED, CORNER)} == {"off"} and modes.active() == "goodnight"


def test_a_colour_picked_just_before_bright_does_not_switch_its_corner_lamp_off(lamps):
    lamps.slow = {CORNER: 0.03}

    async def go():
        await plugin_manager.execute_action(BED, "turn_on", {"rgb": [255, 0, 0]})
        await modes.apply("bright")
        await asyncio.sleep(0.08)
    run(go())
    assert lamps.bus[CORNER]["state"] == "on"


def test_active_mode_ends_when_a_lamp_is_changed_by_hand(lamps):
    async def go():
        await modes.apply("study")
        first = modes.active()
        await act("switch.workstation", "turn_on")
        same = modes.active()
        await act(BED, "turn_on", {"brightness": 5})
        return first, same, modes.active()
    assert run(go()) == ("study", "study", None)


def test_purifier_that_is_off_stays_off(lamps):
    lamps.bus[FAN]["state"] = "off"
    assert run(modes.apply("movie"))["status"] == "ok" and lamps.did(FAN) == []


def test_saved_scene_keeps_the_corner_lamp_it_was_saved_with(lamps, monkeypatch):
    async def scene(_):
        return {"id": "x", "name": "X", "entities": [
            {"entity_id": CORNER, "state": "on", "attributes": {}},
            {"entity_id": BED, "state": "on", "attributes": {"brightness": 30, "color_temp": 2500}}]}
    monkeypatch.setattr(routes_skills, "get_scene", scene)

    async def go():
        await modes.apply("study")
        await routes_skills.activate_saved_scene("x")
        await asyncio.sleep(0.02)
    run(go())
    assert lamps.bus[CORNER]["state"] == "on" and modes.active() is None


def test_putting_lamps_back_keeps_the_corner_lamp_and_the_lamp_never_sees_the_flag(lamps):
    run(act(BED, "turn_on", {"color_temp": 2500, "keep_corner": True}))
    assert lamps.bus[CORNER]["state"] == "on" and lamps.did(BED) == [("turn_on", {"color_temp": 2500})]


def test_routes(lamps, monkeypatch):
    from fastapi import FastAPI

    from core.routes_modes import router
    app = FastAPI()
    app.include_router(router)
    client = TestClient(app)
    listed = client.get("/api/modes").json()
    assert [m["id"] for m in listed["modes"]] == ["bright", "study", "relax", "movie", "goodnight"] and listed["active"] is None
    assert client.post("/api/modes/study", json={}).json()["active"] == "study"
    assert client.get("/api/modes").json()["active"] == "study"
    assert client.post("/api/modes/party").status_code == 404


def test_all_lights_red_says_what_happens_to_the_corner_lamp(lamps):
    async def go():
        said = await home.home_control("all lights", "on", colour="red")
        await asyncio.sleep(0.02)
        return said
    said = run(go())
    assert "corner lamp goes off" in said and "switch.corner_lamp" not in said
    assert lamps.bus[CORNER]["state"] == "off"


@pytest.mark.parametrize("text,mode", [
    ("study mode", "study"), ("Start movie mode", "movie"), ("movie night", "movie"), ("run movie night", "movie"),
    ("turn on bright mode please", "bright"), ("goodnight mode", "goodnight"), ("good night mode", "goodnight"),
    ("switch to relax mode", "relax"), ("turn study mode on", None)])
def test_said_modes(lamps, text, mode):
    command = quick_commands.match(text)
    assert (command.args.get("name") if command and command.say == "mode" else None) == mode


@pytest.mark.parametrize("text", ["goodnight", "good night", "relax", "study", "movie", "turn off study mode", "study mode off",
                                  "is study mode on?", "goodnight zara", "movie night?", "bright", "what is movie mode"])
def test_talk_is_not_an_order(lamps, text):
    command = quick_commands.match(text)
    assert command is None or command.say != "mode"


def test_movie_night_runs_the_mode_and_not_the_old_routine(lamps):
    reply, used = run(quick_commands.run("movie night"))
    assert reply == "Movie mode is on: bedside 10%, the rest off." and used == ["routine"]
    assert "switch.workstation" not in {c[0] for c in lamps.calls}
    assert run(memory.routine("run", "Movie Night")).startswith("Movie mode is on")


def test_the_corner_lamp_switched_on_right_after_a_colour_stays_on(lamps):
    lamps.slow = {CORNER: 0.03}

    async def go():
        await plugin_manager.execute_action(BED, "turn_on", {"rgb": [255, 0, 0]})
        await asyncio.sleep(0.01)       # the rule's own switch-off is on its way
        await plugin_manager.execute_action(CORNER, "turn_on", {})
        await asyncio.sleep(0.08)
    run(go())
    assert [a for a, _ in lamps.did(CORNER)] == ["turn_off", "turn_on"] and lamps.bus[CORNER]["state"] == "on"


def test_creating_a_routine_named_like_a_mode_does_not_start_the_mode(lamps, monkeypatch):
    from core import agent

    async def create(name, steps):
        return "saved"
    monkeypatch.setattr(agent, "create_smart_routine", create)
    assert run(memory.routine("create", "movie night", "dim")) == "saved" and lamps.calls == []
