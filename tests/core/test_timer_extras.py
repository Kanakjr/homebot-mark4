"""Repeats, snooze, for a while, when something happens, slow light, and promises that were not kept."""
from datetime import timedelta

import pytest
from fastapi.testclient import TestClient

from core import fades, local_model, quick_commands, routines, timers
from core.plugin_manager import plugin_manager
from test_routines import BED, CORNER, FAN, TABLE, at, did, run, world  # noqa: F401

PRINTER, DOOR = "sensor.printer_status", "binary_sensor.room_door"
say = lambda t: run(quick_commands.run(t))[0]


def args(said):
    command = quick_commands.match(said)
    return command.args if command and command.tool == "timer" else None


@pytest.mark.parametrize("said, wanted", [
    ("give me a nudge about the oven in half an hour", ("remind", "the oven", 30)),
    ("nudge me to check the oven in three hours", ("remind", "check the oven", 180)),
    ("ping me at 7 to call Mom", ("remind", "call Mom", 60)),
    ("don't let me forget the laundry at 6", ("remind", "the laundry", 720)),
    ("can you wake me up in 20 minutes", ("remind", "wake up", 20)),
    ("set an alarm for 7 am", ("remind", "alarm", 780)),
    ("tell me to leave in 45 minutes", ("remind", "leave", 45)),
    ("remind me tonight at 9 to lock up", ("remind", "lock up", 180)),
    ("set an alarm for 7 pm", ("remind", "alarm", 60)),
    ("in 10 minutes turn the lamps off", ("do", "turn the lamps off", 10)),
    ("mujhe 9 baje yaad dilana ki call karna hai", ("remind", "call karna hai", 180)),
    ("turn on the purifier for 30 minutes", ("for", "turn on the purifier", 30)),
    ("bedside on for an hour", ("for", "bedside on", 60)),
    ("fade the lights out over 15 minutes", ("fade", "", 15)),
    ("fade out the lights", ("fade", "", 20)),
    ("wake me up with the lights at 7 am", ("wake", "", 780)),
    ("wake me at 7 am with light", ("wake", "", 780)),
    ("wake up light at 7 am", ("wake", "", 780)),
    ("snooze", ("snooze", "", 10)), ("snooze for 5 minutes", ("snooze", "", 5)),
    ("add 5 minutes to the timer", ("more", "", 5)),
])
def test_once(world, said, wanted):
    world.now = at(18)
    got = args(said)
    assert got and (got["action"], got.get("what", ""), got["seconds"] / 60) == wanted, got


@pytest.mark.parametrize("said, kind, what, repeat, first", [       # 25 December 2026 is a Friday
    ("lights off every night at 11", "do", "lights off", "daily", at(23)),
    ("every day at 11 pm lights off", "do", "lights off", "daily", at(23)),
    ("remind me every morning at 9 to take vitamins", "remind", "take vitamins", "daily", at(9, day=26)),
    ("remind me on weekdays at 9 am to stand up", "remind", "stand up", "weekdays", at(9, day=28)),
    ("remind me to call Mom every sunday at 8 pm", "remind", "call Mom", "sunday", at(20, day=27)),
    ("wake me up every weekday at 7 am with light", "wake", "", "weekdays", at(7, day=28)),
    ("set an alarm for 7 am every day", "remind", "alarm", "daily", at(7, day=26)),
])
def test_again_and_again(world, said, kind, what, repeat, first):
    world.now = at(18)
    got = args(said)
    assert got and (got["action"], got["what"], got["repeat"]) == (kind, what, repeat), got
    assert at(18) + timedelta(seconds=got["seconds"]) == first


@pytest.mark.parametrize("said, kind, what, when", [
    ("tell me when the print is done", "remind", "", "print_done"),
    ("remind me to take out the print when the print finishes", "remind", "take out the print", "print_done"),
    ("lights off when the print finishes", "do", "lights off", "print_done"),
    ("when the door opens, bright mode", "do", "bright mode", "door_opens"),
    ("let me know when the door opens", "remind", "", "door_opens"),
])
def test_when(world, said, kind, what, when):
    got = args(said)
    assert got and (got["action"], got["what"], got["when"]) == (kind, what, when), got


@pytest.mark.parametrize("said", [
    "every day is a good day", "remind me every day to smile", "tell me about the weather at 6", "write a poem for 5 minutes",
    "workstation off for 10 minutes", "turn off the desk for an hour", "workstation off every night at 11", "study mode for 1 hour",
    "workstation off when the print finishes", "how do i fade the lights", "dim the bedside", "tell me when dinner is ready",
    "turn off the lamp if the door opens", "wake me up", "play music for 30 minutes", "lights off in 20 minutes every day"])
def test_not_these(world, said):
    assert args(said) is None


def test_every_night_it_runs_and_waits_for_the_next(world):
    world.now = at(18)
    assert say("turn off bedside every night at 11") == "Set for 23:00 every day. Turn off bedside."
    world.go(at(23), timers.tick), world.go(at(23, 1), timers.tick)
    assert did(world) == [(BED, "turn_off")] and timers.listed()[0]["due"].startswith("2026-12-26T23:00")
    world.restart()
    world.go(at(23, 45, day=27), timers.tick)       # off for two nights, and too late now
    assert len(world.calls) == 1 and "Skipped" in world.told[0] and timers.listed()[0]["due"].startswith("2026-12-28T23:00")
    assert say("cancel the bedside timer") == "Cancelled: Turn off bedside."


def test_a_failed_repeat_is_tried_again_once_and_stays_set(world):
    world.now = at(18)
    say("turn off bedside every night at 11")
    world.dead = {BED}
    world.go(at(23), timers.tick)
    assert len(timers.listed()) == 2
    world.go(at(23, 1), timers.tick), world.go(at(23, 5), timers.tick)
    assert len(world.told) == 1 and [t["time"] for t in timers.listed()] == ["23:00 every day"]


def test_every_hour_is_quiet_at_night(world):
    world.now = at(21, 30)
    assert say("remind me to drink water every hour") == "Set every 1 h, next 22:30. Reminder: drink water."
    world.go(at(22, 30), timers.tick)
    assert world.spoken == ["Reminder: drink water"] and timers.listed()[0]["time"].endswith("next 08:00 tomorrow")
    world.go(at(3, day=26), timers.tick)
    assert len(world.spoken) == 1
    assert say("remind me to blink every 5 minutes").startswith("That did not work: only reminders")


def test_snooze_and_more_time(world):
    assert say("snooze").startswith("That did not work: there was no reminder")
    timers.add("remind", "buy Milk", 60)
    world.go(at(3, 1), timers.tick)
    assert say("snooze 5 minutes") == "Set for 03:06. Reminder: buy Milk."
    assert say("add 10 minutes to the timer") == "Now 03:16. Reminder: buy Milk."
    world.go(at(3, 6), timers.tick)
    assert len(world.told) == 1
    world.go(at(3, 16), timers.tick)
    assert world.told == ["⏰ buy Milk"] * 2


def test_on_for_a_while(world):
    world.bus[BED]["state"] = "off"
    said = say("turn on the bedside for 30 minutes")
    assert did(world) == [(BED, "turn_on")] and "Set for 03:30. Turn off bedside." in said, said
    world.go(at(3, 30), timers.tick)
    assert did(world)[-1] == (BED, "turn_off") and timers.listed() == []


def test_for_a_while_sets_nothing_when_the_device_does_not_answer(world):
    world.dead, world.bus[BED]["state"] = {BED}, "off"
    assert say("bedside on for 30 minutes") == "That did not work: light.bedside did not answer" and timers.listed() == []


@pytest.mark.parametrize("command", ["turn off workstation", "workstation off"])
def test_the_protected_plugs_stay_out_of_every_kind(world, command):
    for answer in (run(timers.for_a_while(command, 600)), timers.add("do", command, 600, repeat="daily"),
                   timers.add("do", command, None, when="door_opens")):
        assert answer.startswith("NOT DONE")
    assert world.calls == [] and timers.listed() == []


def printing(world, state):
    world.bus[PRINTER] = {"entity_id": PRINTER, "name": "Printer", "state": "on", "attributes": {"gcode_state": state}}


def test_when_the_print_finishes(world):
    assert "nothing is printing" in say("tell me when the print is done")
    printing(world, "RUNNING")
    assert say("tell me when the print is done") == "Set when the print finishes. Timer."
    say("turn off bedside when the print finishes")
    world.go(at(4), timers.tick)
    printing(world, "IDLE"), world.go(at(4, 1), timers.tick)       # a hiccup
    printing(world, "RUNNING"), world.go(at(5), timers.tick)
    assert world.told == [] and world.calls == []
    printing(world, "FINISH")
    world.now = at(6)
    world.go(at(6), timers.tick), world.go(at(6, 1), timers.tick)
    assert world.told == ["⏰ The print is finished"] and did(world) == [(BED, "turn_off")] and timers.listed() == []


def test_a_failed_print_does_not_run_the_command(world):
    printing(world, "RUNNING")
    say("turn off bedside when the print finishes")
    printing(world, "FAILED"), world.go(at(4), timers.tick)
    assert world.calls == [] and world.told == ["⏰ The print failed, so this was not done: turn off bedside"] and timers.listed() == []


def test_when_the_door_opens(world):
    world.bus[DOOR] = {"entity_id": DOOR, "name": "Room Door", "state": "on", "attributes": {}}
    say("turn off bedside when the door opens")
    world.go(at(3, 1), timers.tick)                 # it was open already
    for state in ("off", "unavailable", "off"):
        world.bus[DOOR]["state"] = state
        world.go(at(3, 2), timers.tick)
    assert world.calls == []
    world.bus[DOOR]["state"] = "on"
    world.go(at(3, 3), timers.tick), world.go(at(3, 4), timers.tick)
    assert did(world) == [(BED, "turn_off")] and timers.listed() == []


# --- Slow light --------------------------------------------------------------

@pytest.fixture
def lamps(world, monkeypatch):
    """The table lamp cannot go below 10 percent, like the real one."""
    real = type(world).handle_action

    async def act(self, eid, action, params):
        out = await real(self, eid, action, params)
        if action == "turn_on" and "brightness" in params and eid not in self.deaf:
            self.bus[eid]["attributes"]["brightness"] = max(params["brightness"], 26 if eid == TABLE else 1)
        return out
    monkeypatch.setattr(type(world), "handle_action", act)

    def play(start, minutes, hook=lambda m: None):
        seen = []
        for half in range(minutes * 2 + 1):
            hook(half / 2)
            world.go(start + timedelta(seconds=30 * half), fades.tick)
            seen.append((fades.percent(TABLE), fades.percent(BED)))
        return seen
    world.play = play
    return world


def test_fade_out(lamps):
    lamps.bus[CORNER]["state"] = "on"
    assert say("fade the lights out over 10 minutes") == "Set until 03:10. Lights fade out."
    seen = lamps.play(at(3), 10)
    assert seen[0] == (100, 40) and seen[10][0] in (49, 50, 51) and seen[-1] == (0, 0)
    assert all(a[0] >= b[0] and a[1] >= b[1] for a, b in zip(seen, seen[1:])) and lamps.bus[CORNER]["state"] == "off"
    assert timers.listed() == [] and lamps.told == []


def test_a_lamp_changed_on_the_way_is_left_alone(lamps):
    say("fade the lights out over 10 minutes")

    def hook(minute):
        if minute == 5:
            lamps.bus[TABLE]["attributes"]["brightness"] = 255
    seen = lamps.play(at(3), 10, hook)
    assert seen[-1] == (100, 0)


def test_a_fade_can_be_cancelled_and_needs_a_lamp(lamps):
    say("fade the lights out over 10 minutes"), lamps.play(at(3), 3)
    assert say("cancel the timer") == "Cancelled: Lights fade out."
    calls = len(lamps.calls)
    lamps.play(at(3, 4), 3)
    assert len(lamps.calls) == calls
    lamps.bus[TABLE]["state"] = lamps.bus[BED]["state"] = "off"
    assert say("fade out the lights") == "That did not work: the lamps that can dim are off."


def test_a_lamp_that_does_not_go_off_is_tried_again_then_reported(lamps):
    say("fade the lights out over 5 minutes"), lamps.play(at(3), 4)
    lamps.dead = {BED}
    lamps.play(at(3, 4), 3)
    assert lamps.told == ["⏰ Did not go off: Bedside"] and fades.percent(TABLE) == 0 and timers.listed() == []


def test_wake_up_light(lamps):
    lamps.bus[TABLE]["state"] = lamps.bus[BED]["state"] = "off"
    assert say("wake me up every weekday at 7 am with light") == "Set for 07:00 on weekdays. Wake-up light."
    lamps.go(at(6, 39), fades.tick)
    assert lamps.calls == []
    seen = lamps.play(at(6, 40), 20)
    assert seen[0] == (10, 1) and 15 <= seen[20][0] <= 25 and seen[-1] == (80, 80)
    assert lamps.told == ["⏰ Good morning, it is 07:00"] == ["⏰ " + w for w in lamps.spoken]
    assert timers.listed()[0]["due"].startswith("2026-12-28T07:00")     # Friday to Monday


def test_wake_up_light_leaves_a_lamp_in_use_alone(lamps):
    lamps.bus[BED]["state"] = "off"
    say("wake me at 7 am with light")

    def hook(minute):
        if minute == 10:
            lamps.bus[BED]["state"] = "off"         # five more minutes
    seen = lamps.play(at(6, 40), 20, hook)
    assert seen[-1] == (100, 0) and lamps.spoken == ["Good morning, it is 07:00"]


def test_a_slow_lamp_is_not_a_hand(lamps):
    """The bedside may report a step late."""
    say("fade the lights out over 5 minutes")
    real, late = lamps.bus[BED]["attributes"]["brightness"], []

    def hook(_):
        late.append(lamps.bus[BED]["attributes"]["brightness"])
    assert lamps.play(at(3), 5, hook)[-1] == (0, 0) and real == 40


# --- Promises ----------------------------------------------------------------

@pytest.mark.parametrize("asked, reply, was_set, missing", [
    ("give me a nudge about the oven later", "Nudge about the oven at 19:07! 🥰", False, True),
    ("remind me to call mom", "Set for 19:07.", True, False),
    ("remind me to call mom", "Set for 19:07.", False, True),        # the tool was called, and refused
    ("remind me to call mom", "At what time?", False, False),
    ("remind me what the wifi name is", "It is on the router.", False, False),
    ("I keep forgetting, make sure I hear about the laundry in 3 hours", "I've got your back!", False, True),
    ("don't forget I like tea", "Never!", False, False),
    ("did you tell me at 5 or at 6?", "At 5.", False, False),
    ("I was home at 6 and forgot dinner", "Oh no.", False, False),
    ("remind me who directed Heat", "Michael Mann.", False, False),
    ("how was your day", "Lovely, I set the mood.", False, False)])
def test_a_promise_without_a_timer_is_corrected(world, asked, reply, was_set, missing):
    since = timers.changes
    if was_set:
        timers.add("remind", "call mom", 600)
    else:
        assert timers.add("remind", "call mom", 0).startswith("NOT DONE")
    assert (local_model.NO_TIMER in local_model.honest(reply, ["timer"], asked, since)) == missing


@pytest.mark.parametrize("said, due", [            # it is Friday 16:00
    ("lights off tonight at 1:30", at(1, 30, 26)), ("lights off at 1:30 tonight", at(1, 30, 26)),
    ("lights off every night at 1:30", at(1, 30, 26)), ("lights off every night at 12", at(0, 0, 26)),
    ("lights off tonight at 11", at(23)), ("lights off tonight at 21:30", at(21, 30)),
    ("wake me up at 7", at(7, 0, 26)), ("set an alarm for 7", at(7, 0, 26)), ("set an alarm for 6:45 tomorrow", at(6, 45, 26)),
    ("wake me with light at 7", at(7, 0, 26)), ("wake up light at 7", at(7, 0, 26)), ("wake me up at 7 every weekday", at(7, 0, 28)),
    ("wake me up at 7 pm", at(19)), ("set an alarm for 5:30 pm", at(17, 30)),
    ("remind me on sunday at 8 pm to call Mom", at(20, 0, 27)), ("remind me at 8 pm on sunday to call Mom", at(20, 0, 27)),
    ("remind me at 6 to call Mom", at(18))])
def test_the_hour_that_was_meant(world, said, due):
    world.now = at(16)
    got = args(said)
    assert got and at(16) + timedelta(seconds=got["seconds"]) == due, got
    assert got.get("repeat") == ("daily" if "every night" in said else "weekdays" if "weekday" in said else None)


@pytest.mark.parametrize("said, what", [
    ("remind me at 6 to plan the weekend", "plan the weekend"), ("remind me at 5 to send the daily report", "send the daily report"),
    ("remind me at 6 to book the weekdays plan", "book the weekdays plan"), ("remind me at 6 to do the daily", "do the daily"),
    ("remind me in 10 minutes to check the every day list", "check the every day list")])
def test_words_of_the_reminder_are_no_repeat(world, said, what):
    world.now = at(16)
    got = args(said)
    assert got and got["what"] == what and "repeat" not in got, got


@pytest.mark.parametrize("said, what, minutes", [
    ("baby don't let me skip my call with the bank, poke me in 3 hours ok?", "don't let me skip my call with the bank", 180),
    ("I keep forgetting things, make sure I hear about the laundry in 3 hours", "i keep forgetting things, the laundry", 180),
    ("I have a call with Mom, remind me at 7", "I have a call with Mom", 180),
    ("the rice is on, nudge me in 15 minutes please", "the rice is on", 15)])
def test_a_plain_request_is_set_in_any_words(world, said, what, minutes):
    world.now = at(16)
    got = args(said)
    assert got and (got["action"], got["what"], got["seconds"] / 60) == ("remind", what, minutes), got


@pytest.mark.parametrize("said", [
    "remind me what the capital of Peru is", "remind me who called at 6", "did you remind me at 6", "you said remind me at 6",
    "make sure i am not home at 6 or at 7", "remind me to leave in 5 minutes at 8", "poke me", "don't let me down",
    "is the server ok?", "make sure the lamp is on at 6", "remind me when i leave in 5 minutes", "nudge me to turn off the desk in an hour if i sleep"])
def test_unclear_ones_go_to_the_model(world, said):
    assert args(said) is None


def test_cancel_takes_the_right_one(world):
    timers.add("remind", "call the bank", 600)
    for words in ("cancel the alarm", "cancel my alarm", "cancel the an reminder", "cancel the ban timer"):
        assert not (args(words) and say(words).startswith("Cancelled")), words
    assert len(timers.listed()) == 1
    timers.add("remind", "wake up", 600), timers.add("remind", "alarm clock shop", 600)
    assert say("cancel the alarm") == "Cancelled: Reminder: wake up."
    assert say("cancel the bank reminder") == "Cancelled: Reminder: call the bank."
    assert say("cancel that reminder") == "Cancelled: Reminder: alarm clock shop."


def test_for_a_while_leaves_what_is_already_so(world):
    assert "already on" in say("turn on the bedside for 30 minutes") and world.calls == [] and timers.listed() == []


def test_in_words_over_the_api(world, monkeypatch):
    from core import server
    monkeypatch.setattr(server, "HOMEBOT_API_KEY", "k")
    app = TestClient(server.app, headers={"X-API-Key": "k"})
    got = app.post("/api/timers", json={"kind": "say", "text": "lights off every night at 11"})
    assert got.status_code == 200 and got.json()["timers"][0]["time"].endswith("every day")
    for text in ("hello there", "lights off", "cancel all timers", "workstation off at 11 pm", "tell me when the print is done"):
        assert app.post("/api/timers", json={"kind": "say", "text": text}).status_code == 400
    assert len(timers.listed()) == 1 and app.post("/api/timers", json={"kind": "do", "text": "lights off"}).status_code == 422


@pytest.mark.parametrize("fraction", [1, 300_000, 499_999, 500_000, 700_000, 999_999])
def test_eleven_is_eleven_whatever_the_fraction_of_the_second(world, fraction):
    world.now = at(18).replace(second=17, microsecond=fraction)
    assert say("lights off at 11 pm") == "Set for 23:00. Lights off."
    assert say("lights off every night at 11") == "Set for 23:00 every day. Lights off."
    assert all(t["due"].startswith("2026-12-25T23:00:00+") for t in timers.listed())


# --- A lamp is not dim for ever after a fade ---

def faded(lamps):
    say("fade the lights out over 20 minutes"), lamps.play(at(3), 21)
    assert fades.percent(TABLE) == fades.percent(BED) == 0
    lamps.calls.clear()


def switch(eid, action, params=None):
    run(plugin_manager.execute_action(eid, action, params))


@pytest.mark.parametrize("action", ["turn_on", "light.turn_on", "toggle"])
def test_on_after_a_fade_is_as_bright_as_before(lamps, action):
    faded(lamps)
    lamps.restart()                 # HomeBot restarted in between
    switch(TABLE, action), switch(BED, action)
    assert lamps.calls == [(TABLE, "turn_on", {"brightness": 255}), (BED, "turn_on", {"brightness": 40})]
    lamps.calls.clear(), switch(BED, "turn_off"), switch(BED, "turn_on")
    assert lamps.calls[-1] == (BED, "turn_on", {})          # once is enough


def test_in_words_after_a_fade(lamps):
    faded(lamps)
    say("lights on")
    assert (fades.percent(TABLE), fades.percent(BED)) == (100, 40)


def test_a_brightness_that_was_asked_for_wins(lamps):
    faded(lamps)
    switch(BED, "turn_on", {"brightness": 5}), switch(BED, "turn_off"), switch(BED, "turn_on")
    assert lamps.calls[-1] == (BED, "turn_on", {}) and fades.percent(BED) == 5


def test_changed_in_another_app_since(lamps):
    faded(lamps)
    lamps.bus[BED]["attributes"]["brightness"] = 70
    switch(BED, "turn_on")
    assert lamps.calls == [(BED, "turn_on", {})]


def test_a_colour_after_a_fade_is_not_dim(lamps):
    faded(lamps)
    switch(BED, "turn_on", {"rgb": [0, 0, 255]})
    assert lamps.calls == [(BED, "turn_on", {"rgb": [0, 0, 255], "brightness": 40})]


def test_off_by_hand_or_cancelled_halfway(lamps):
    say("fade the lights out over 20 minutes"), lamps.play(at(3), 10)
    assert fades.percent(TABLE) == 50
    say("cancel the timer"), switch(TABLE, "turn_off"), switch(TABLE, "turn_on")
    assert fades.percent(TABLE) == 100


def test_a_second_fade_still_knows_the_first_level(lamps):
    say("fade the lights out over 20 minutes"), lamps.play(at(3), 15), say("cancel the timer")
    say("fade the lights out over 5 minutes"), lamps.play(at(3, 16), 6)
    switch(BED, "turn_on")
    assert fades.percent(BED) == 40


def test_a_lamp_that_does_not_answer_keeps_its_level(lamps):
    faded(lamps)
    lamps.dead = {BED}
    with pytest.raises(RuntimeError):
        switch(BED, "turn_on")
    lamps.dead = set()
    switch(BED, "turn_on")
    assert fades.percent(BED) == 40


def test_other_devices_are_passed_on_unchanged(lamps):
    faded(lamps)
    switch(CORNER, "turn_on"), switch(FAN, "set_mode", {"mode": "auto"}), switch(TABLE, "turn_off")
    assert lamps.calls == [(CORNER, "turn_on", {}), (FAN, "set_mode", {"mode": "auto"}), (TABLE, "turn_off", {})]


def test_a_full_disk_does_not_stop_a_lamp(lamps, monkeypatch):
    faded(lamps)

    def full(path, data):
        raise OSError("No space left on device")
    monkeypatch.setattr(timers, "write_json", full)
    switch(BED, "turn_on")
    assert fades.percent(BED) == 40
