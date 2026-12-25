"""Automatic routines and timers with fake lamps and a fake clock: nothing here can reach a real device."""
import asyncio
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient

from core import fades, modes, quick_commands, routines, timers
from core.plugin_manager import plugin_manager
from core.state_bus import state_bus
from core.toolbox import home

run = asyncio.run
TZ = ZoneInfo("Asia/Kolkata")
TABLE, BED, CORNER, FAN = "light.table_lamp", "light.bedside", "switch.corner_lamp", "fan.air_purifier"
DUST = "sensor.air_purifier_pm25"


def at(hour, minute=0, day=25):
    return datetime(2026, 12, day, hour, minute, tzinfo=TZ)


class Devices:
    id = "fake"

    def __init__(self, bus):
        self.bus, self.calls, self.dead, self.deaf = bus, [], set(), set()

    def get_entities(self):
        return [{"entity_id": e} for e in self.bus]

    async def poll(self):
        return []

    async def handle_action(self, eid, action, params):
        if eid in self.dead:
            raise RuntimeError(f"{eid} did not answer")
        self.calls.append((eid, action, params))
        if eid in self.deaf:
            return {"confirmed": True}
        if action in ("turn_on", "turn_off"):
            self.bus[eid]["state"] = action[5:]
        if action == "set_mode":
            self.bus[eid]["attributes"]["mode"] = params["mode"].capitalize()
        return {"confirmed": True}


@pytest.fixture
def world(monkeypatch, tmp_path):
    def thing(eid, name, state, plugin, **attributes):
        return {"entity_id": eid, "name": name, "state": state, "plugin": plugin, "attributes": attributes}
    bus = {TABLE: thing(TABLE, "Table Lamp", "on", "lan_wiz", brightness=255), BED: thing(BED, "Bedside", "on", "lan_tapo", brightness=40),
           CORNER: thing(CORNER, "Corner Lamp", "off", "lan_wiz"), FAN: thing(FAN, "Air Purifier", "on", "lan_miio", mode="Auto"),
           "switch.workstation": thing("switch.workstation", "Workstation", "on", "lan_tapo"),
           DUST: thing(DUST, "Fine dust", "12", "lan_miio")}
    fake = Devices(bus)
    monkeypatch.setattr(state_bus, "_states", bus)
    monkeypatch.setattr(plugin_manager, "_plugins", {"fake": fake})
    monkeypatch.setattr(plugin_manager, "_entity_plugin_map", {})
    monkeypatch.setattr(home, "hidden", lambda: set())
    fake.now, fake.told, fake.spoken, fake.online = at(3), [], [], True
    monkeypatch.setattr(timers, "clock", lambda: fake.now)
    monkeypatch.setattr(timers, "FILE", str(tmp_path / "timers.json"))
    monkeypatch.setattr(routines, "FILE", str(tmp_path / "routines.json"))
    monkeypatch.setattr(fades, "FILE", str(tmp_path / "lamp_levels.json"))

    async def tell(text):
        if fake.online:
            fake.told.append(text)
        return fake.online

    async def speak(text):
        if fake.online:
            fake.spoken.append(text)
        return fake.online
    monkeypatch.setattr(timers, "tell", tell)
    monkeypatch.setattr(timers, "speak", speak)

    async def quick(eid, action, params, done, wait=0, real=routines._act):
        return await real(eid, action, params, done, wait)
    monkeypatch.setattr(routines, "_act", quick)

    def restart():
        timers._timers, timers._last, routines._book, fades._levels = None, None, None, None
        routines._seen.clear(), routines._ours.clear(), routines._dust_since.clear()
    restart()
    fake.restart = restart

    def go(when, ticks=routines.tick):
        fake.now = when
        if DUST in bus:
            bus[DUST]["last_updated"] = when.isoformat()
        run(ticks(when))
    fake.go = go
    yield fake
    restart()


def did(world):
    return [(e, a) for e, a, _ in world.calls]


# --- Forgotten lamps ---------------------------------------------------------

def test_lamps_left_on_go_off_at_half_past_five_once(world):
    world.go(at(3)), world.go(at(5, 29))
    assert did(world) == []
    world.go(at(5, 30))
    assert sorted(did(world)) == [(BED, "turn_off"), (TABLE, "turn_off")]
    world.bus[TABLE]["state"] = "on"        # up early
    world.go(at(5, 40)), world.go(at(7, 59))
    assert len(world.calls) == 2
    world.go(at(5, 30, day=26))             # the next night
    assert did(world)[-1] == (TABLE, "turn_off")
    assert routines.describe()["routines"][0]["last_result"] == "Turned off: Table Lamp"


def test_a_lamp_changed_by_hand_is_left_alone_for_two_hours(world):
    world.go(at(4))
    world.bus[BED]["attributes"]["brightness"] = 10       # by any app or switch
    world.go(at(4, 45)), world.go(at(5, 30)), world.go(at(6, 44))
    assert world.calls == []
    world.go(at(6, 45))
    assert sorted(did(world)) == [(BED, "turn_off"), (TABLE, "turn_off")]


def test_two_hours_survive_a_restart(world):
    world.go(at(4))
    world.bus[BED]["attributes"]["brightness"] = 10
    world.go(at(4, 45))
    world.restart()
    world.go(at(5, 30))
    assert world.calls == []


def test_lamps_switched_on_in_the_morning_stay_on(world):
    world.bus[TABLE]["state"] = world.bus[BED]["state"] = "off"
    world.go(at(5, 30))
    world.bus[TABLE]["state"] = "on"
    world.go(at(5, 50)), world.go(at(7, 55))
    assert world.calls == []


def test_back_from_a_power_cut_is_not_a_change_by_hand(world):
    world.bus[TABLE]["state"] = "off"
    world.go(at(4))
    world.bus[TABLE]["state"] = "unavailable"
    world.go(at(4, 30))
    world.bus[TABLE]["state"] = "on"
    world.go(at(4, 40)), world.go(at(5, 30))
    assert (TABLE, "turn_off") in did(world)


def test_a_dead_lamp_is_tried_three_times_and_reported(world):
    world.dead = {BED}
    for minute in range(30, 40):
        world.go(at(5, minute))
    shown = routines.describe()["routines"][0]
    assert shown["last_result"] == "Did not go off: Bedside"
    assert did(world) == [(TABLE, "turn_off")]
    assert routines._record("forgotten_lamps")["day"] == "2026-12-25"


def test_no_reading_at_all_waits(world):
    for e in (TABLE, BED, CORNER):
        world.bus[e]["state"] = "unavailable"
    world.go(at(5, 30))
    world.bus[TABLE]["state"] = "on"
    world.go(at(5, 45))
    assert did(world) == [(TABLE, "turn_off")]


# --- Air ---------------------------------------------------------------------

def dusty(world, value, start, minutes):
    world.bus[DUST]["state"] = str(value)
    for m in range(minutes + 1):
        world.go(start + timedelta(minutes=m))


def test_dust_speeds_the_purifier_up_and_clean_air_brings_auto_back(world):
    dusty(world, 60, at(15), 4)
    assert world.calls == []
    dusty(world, 60, at(15, 5), 1)
    assert world.calls == [(FAN, "set_mode", {"mode": "favorite"})]
    dusty(world, 30, at(15, 10), 30)            # better, not clean
    dusty(world, 20, at(15, 41), 9)
    assert len(world.calls) == 1
    dusty(world, 20, at(15, 51), 1)
    assert world.calls[1:] == [(FAN, "set_mode", {"mode": "auto"})]


def test_a_short_puff_does_nothing(world):
    dusty(world, 90, at(15), 3), dusty(world, 10, at(15, 4), 1), dusty(world, 90, at(15, 6), 4)
    assert world.calls == []


def test_silent_means_quiet(world):
    world.bus[FAN]["attributes"]["mode"] = "Silent"
    dusty(world, 200, at(15), 60)
    assert world.calls == []


def test_a_mode_chosen_during_the_boost_wins(world):
    dusty(world, 60, at(15), 5)
    world.bus[FAN]["attributes"]["mode"] = "Silent"
    dusty(world, 10, at(15, 10), 60)
    assert len(world.calls) == 1 and world.bus[FAN]["attributes"]["mode"] == "Silent"


def test_favorite_chosen_by_hand_is_never_changed_back(world):
    world.bus[FAN]["attributes"]["mode"] = "Favorite"
    dusty(world, 10, at(15), 60)
    assert world.calls == []


def test_a_boost_survives_a_restart(world):
    dusty(world, 60, at(15), 5)
    world.restart()
    dusty(world, 10, at(15, 10), 10)
    assert world.calls[-1] == (FAN, "set_mode", {"mode": "auto"})


def test_an_old_dust_reading_says_nothing(world):
    world.bus[DUST].update(state="300", last_updated=at(10).isoformat())
    for m in range(20):
        run(routines.tick(at(15, m)))
    assert world.calls == []


def test_a_purifier_that_is_off_stays_off(world):
    world.bus[FAN]["state"] = "off"
    dusty(world, 300, at(15), 30), world.go(at(10, day=26))
    assert world.calls == []


def test_a_purifier_that_does_not_listen_is_not_nagged(world):
    world.deaf = {FAN}
    dusty(world, 60, at(15), 9)
    assert len(world.calls) == 1


def test_silent_goes_back_to_auto_at_ten(world):
    world.bus[FAN]["attributes"]["mode"] = "Silent"
    world.go(at(9, 59))
    assert world.calls == []
    world.go(at(10))
    assert world.calls == [(FAN, "set_mode", {"mode": "auto"})]
    world.bus[FAN]["attributes"]["mode"] = "Silent"     # wants quiet again today
    world.go(at(13, 30))
    assert len(world.calls) == 1


def test_silent_chosen_at_nine_waits_until_eleven(world):
    world.go(at(8, 59))
    world.bus[FAN]["attributes"]["mode"] = "Silent"
    world.go(at(9)), world.go(at(10)), world.go(at(10, 59))
    assert world.calls == []
    world.go(at(11))
    assert len(world.calls) == 1


# --- Switches ----------------------------------------------------------------

def test_paused_and_switched_off_do_nothing(world):
    routines.pause(True)
    world.go(at(5, 30))
    routines.pause(False), routines.switch("forgotten_lamps", False)
    world.restart()
    world.go(at(5, 31))
    assert world.calls == []
    shown = routines.describe(at(5, 31))["routines"]
    assert [r["on"] for r in shown] == [False, True, True] and shown[0]["next_run"] is None
    routines.switch("forgotten_lamps", True)
    world.go(at(5, 32))
    assert len(world.calls) == 2


def test_one_broken_routine_does_not_stop_the_others(world, monkeypatch):
    async def broken(now, rec):
        raise ValueError("no")
    first = routines.ROUTINES["forgotten_lamps"]
    monkeypatch.setitem(routines.ROUTINES, "forgotten_lamps", routines.Routine(**{**first.__dict__, "check": broken}))
    world.bus[FAN]["attributes"]["mode"] = "Silent"
    world.go(at(10))
    assert len(world.calls) == 1


# --- Words -------------------------------------------------------------------

@pytest.mark.parametrize("said, kind, what, minutes", [
    ("Lights off in 20 minutes", "do", "lights off", 20),
    ("please turn off the bedside in half an hour", "do", "turn off the bedside", 30),
    ("in 1 hour 30 minutes goodnight mode", "do", "goodnight mode", 90),
    ("20 minute mein lights band karo", "do", "lights band karo", 20),
    ("dim bedside to 30 in an hour", "do", "dim bedside to 30", 60),
    ("lights off at 11 pm", "do", "lights off", 300),
    ("lights off at 6:30", "do", "lights off", 30),
    ("Remind me in 10 minutes to check the Rice", "remind", "check the Rice", 10),
    ("remind me to call Mom, then Dad at 7", "remind", "call Mom, then Dad", 60),
    ("can you remind me at 9 tomorrow to pay rent?", "remind", "pay rent", 15 * 60),
    ("set a timer for 12 mins", "remind", "", 12),
    ("5 minute timer", "remind", "", 5),
    ("remind me at noon", "remind", "", 18 * 60),
])
def test_what_people_say(world, said, kind, what, minutes):
    world.now = at(18)
    command = quick_commands.match(said)
    assert command and command.tool == "timer", said
    assert (command.args["action"], command.args["what"], command.args["seconds"]) == (kind, what, minutes * 60)


@pytest.mark.parametrize("said", [
    "workstation off in 10 minutes", "write a poem in 5 minutes", "what's the weather at 6", "remind me to call mom",
    "how long is the movie in minutes", "lights off at 25", "lights off in 0 minutes", "is it light at 6?",
    "i was home at 6", "meet me at 7", "lights off in 9 days", "remind me to leave in 5 minutes at 8"])
def test_what_is_not_a_timer(world, said):
    command = quick_commands.match(said)
    assert command is None or command.tool != "timer", said


def test_set_show_and_cancel_in_chat(world):
    world.now = at(23, 50)
    say = lambda t: run(quick_commands.run(t))[0]
    assert say("lights off in 20 minutes") == "Set for 00:10 tomorrow. Lights off."
    assert say("remind me at 8 to buy Milk") == "Set for 08:00 tomorrow. Reminder: buy Milk."
    assert say("what timers are set?") == say("timers")
    assert "Lights off at 00:10 tomorrow" in say("show my timers")
    assert "more than one" in say("cancel the timer")
    assert say("cancel all timers") == "Cancelled: Lights off; Reminder: buy Milk."
    assert say("timers") == "There are no timers."


def test_a_timer_refuses_the_protected_plugs(world):
    said = timers.add("do", "turn off workstation", 60)
    assert said.startswith("NOT DONE") and "Protected" in said and timers.listed() == []


# --- Running timers ----------------------------------------------------------

def test_a_command_runs_once_and_after_a_restart(world):
    timers.add("do", "turn off bedside", 600)
    world.restart()
    world.go(at(3, 9), timers.tick)
    assert world.calls == []
    world.go(at(3, 10), timers.tick), world.go(at(3, 11), timers.tick)
    assert did(world) == [(BED, "turn_off")] and world.told == [] and timers.listed() == []


def test_a_command_that_is_much_too_late_is_skipped(world):
    timers.add("do", "lights off", 600)
    world.go(at(3, 41), timers.tick)
    assert world.calls == [] and "Skipped" in world.told[0] and timers.listed() == []


def test_a_command_that_fails_is_tried_twice_then_reported(world):
    world.dead = {BED}
    timers.add("do", "turn off bedside", 60)
    world.go(at(3, 1), timers.tick)
    assert world.told == [] and len(timers.listed()) == 1
    world.go(at(3, 2), timers.tick)
    assert "did not go as planned" in world.told[0] and timers.listed() == []


def test_a_reminder_is_sent_and_spoken_once(world):
    timers.add("remind", "buy Milk", 60)
    world.go(at(3, 1), timers.tick), world.go(at(3, 2), timers.tick)
    assert world.told == ["⏰ buy Milk"] and world.spoken == ["Reminder: buy Milk"]


def test_a_reminder_waits_for_the_internet(world):
    world.online = False
    timers.add("remind", "buy Milk", 60)
    world.go(at(3, 1), timers.tick), world.go(at(3, 2), timers.tick)
    world.online = True
    world.go(at(3, 45), timers.tick)
    assert world.told == ["⏰ buy Milk (was due at 03:01)"] and world.spoken == [] and timers.listed() == []


def test_timers_run_while_routines_are_paused(world):
    routines.pause(True)
    timers.add("do", "turn off bedside", 60)
    world.go(at(3, 1), timers.tick)
    assert did(world) == [(BED, "turn_off")]


def test_a_broken_file_starts_empty(world):
    open(timers.FILE, "w").write("{oops")
    open(routines.FILE, "w").write("[1]")
    world.restart()
    assert routines.describe()["timers"] == [] and routines.describe()["paused"] is False


# --- The apps ----------------------------------------------------------------

def test_the_api(world, monkeypatch):
    from core import server
    monkeypatch.setattr(server, "HOMEBOT_API_KEY", "k")
    api, key = TestClient(server.app), {"X-API-Key": "k"}
    assert api.get("/api/routines").status_code in (401, 403)
    shown = api.get("/api/routines", headers=key).json()
    assert [r["id"] for r in shown["routines"]] == list(routines.ROUTINES) and shown["paused"] is False
    assert api.post("/api/routines/pause", headers=key, json={"paused": True}).json()["paused"] is True
    assert api.post("/api/routines/clean_air", headers=key, json={"on": False}).json()["routines"][1]["on"] is False
    assert api.post("/api/routines/nope", headers=key, json={"on": False}).status_code == 404
    made = api.post("/api/timers", headers=key, json={"kind": "do", "text": "lights off", "minutes": 20}).json()["timers"]
    assert made[0]["name"] == "Lights off" and made[0]["time"] == "03:20"
    refused = api.post("/api/timers", headers=key, json={"kind": "do", "text": "turn off workstation", "minutes": 5})
    assert refused.status_code == 400 and "Protected" in refused.json()["detail"]
    assert api.post("/api/timers", headers=key, json={"kind": "do", "text": "lights off", "minutes": 0}).status_code == 422
    assert api.delete("/api/timers/nope", headers=key).status_code == 404
    assert api.delete(f"/api/timers/{made[0]['id']}", headers=key).json()["timers"] == []


def test_no_dust_readings_do_not_leave_the_purifier_loud(world):
    dusty(world, 60, at(15), 5)
    assert world.bus[FAN]["attributes"]["mode"] == "Favorite"
    dusty(world, "None", at(15, 6), 29)
    assert world.bus[FAN]["attributes"]["mode"] == "Favorite"
    dusty(world, "None", at(15, 36), 1)
    assert world.bus[FAN]["attributes"]["mode"] == "Auto"


def test_no_dust_reading_starts_nothing(world):
    dusty(world, "None", at(15), 60)
    assert world.calls == []


def test_gemini_chat_can_set_a_timer_but_not_read_the_others(world):
    from core import busy_backup
    timers.add("remind", "a private thing", 3600)
    tool = next(t for t in busy_backup._tools([]) if t.__name__ == "timer")
    answer = asyncio.run(tool("remind", "the oven", seconds=1800))
    assert [t["name"] for t in timers.listed()][0] == "Reminder: the oven" and "03:30" in answer, answer
    assert "private" not in asyncio.run(tool("list", "")) and len(timers.listed()) == 2
    assert "private" not in asyncio.run(tool("cancel", "")) and len(timers.listed()) == 2
    asyncio.run(tool("do", "turn off the workstation", seconds=60))
    assert len(timers.listed()) == 2        # the protected plugs stay protected


def test_a_reminder_the_local_model_set_is_not_denied():
    from core import local_model
    assert "timer" in local_model.ACTING
