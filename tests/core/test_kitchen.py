"""The kitchen with a fake clock and its own files. No reminder here can reach a phone or a speaker."""
import asyncio
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from core import kitchen, timers, toolbox
from core.routes_kitchen import router

TANDOORI = "tandoori-chicken-turmeric-rice"


class World:
    now = datetime(2027, 1, 1, 18, 50, tzinfo=ZoneInfo("Asia/Kolkata"))      # a Friday

    def later(self, **t):
        self.now += timedelta(**t)


@pytest.fixture
def world(monkeypatch, tmp_path):
    w = World()
    monkeypatch.setattr(timers, "clock", lambda: w.now)
    monkeypatch.setattr(timers, "FILE", str(tmp_path / "timers.json"))
    monkeypatch.setattr(timers, "_timers", None)
    monkeypatch.setattr(kitchen, "FILE", str(tmp_path / "kitchen.json"))
    monkeypatch.setattr(kitchen, "_kept", None)
    return w


@pytest.fixture
def web(world):
    app = FastAPI()
    app.include_router(router)
    return TestClient(app)


def to(kind):
    """Next until the step of that kind."""
    for _ in range(20):
        c = kitchen.describe()["cook"]
        if c["steps"][c["step"]]["kind"] == kind:
            return c
        kitchen.cook("next")
    raise AssertionError(f"no {kind} step")


def bells():
    return [(t["text"], round(t["due"] - timers.clock().timestamp())) for t in timers._all()]


def test_the_book_holds_together():
    book = kitchen.book()
    items, ids = {i["id"] for i in book["items"]}, {r["id"] for r in book["recipes"]}
    assert len(ids) == len(book["recipes"]) == 28
    assert {x for day in kitchen.DAYS for x in day} <= ids
    for r in book["recipes"]:
        assert {i["item"] for i in r["ingredients"]} <= items
        kinds = [s["kind"] for s in r["steps"]]
        if r["cooker"]:
            assert "cook" in kinds and kinds[kinds.index("cook") - 1] == ("steam" if r["cooker"]["up"] else "set")
            assert r["cooker"]["temp"] is None or r["cooker"]["temp"] <= 240
        for s in r["steps"]:
            assert s["title"] and s["text"] and ("at" not in s or s["at"]["left"] < s["minutes"])


def test_any_seven_days_have_two_fish_days_one_without_meat_and_surmai_once(world):
    for start in range(60):
        got = [kitchen.recipe(d["recipe"]) for d in kitchen.week(world.now + timedelta(days=start))]
        assert [sum(r["kind"] == k for r in got) for k in ("fish", "veg", "chicken")] == [2, 1, 4]
        assert sum(any(i["item"] == "surmai" for i in r["ingredients"]) for r in got) <= 1
        assert len({r["id"] for r in got}) == 7


def test_steam_has_no_timer_and_the_cook_time_starts_after_it(world):
    kitchen.cook("start", TANDOORI)
    c = to("steam")
    world.later(minutes=8)
    assert c["left"] is None and kitchen.describe()["cook"]["left"] is None and bells() == []
    with pytest.raises(kitchen.No):
        kitchen.cook("more", minutes=3)
    kitchen.cook("next")
    assert kitchen.describe()["cook"]["left"] == 900 and bells() == [(kitchen.NOW, 900)]
    world.later(minutes=13)
    kitchen.cook("more", minutes=3)
    assert kitchen.describe()["cook"]["left"] == 300 and bells() == [(kitchen.NOW, 300)]
    kitchen.cook("next")
    assert bells() == [] and kitchen.describe()["cook"]["left"] is None


def test_a_call_when_the_beans_go_in_and_none_after_stop(world):
    kitchen.cook("start", "surmai-lemon-rice")
    to("cook")
    assert bells() == [("add the beans to the tray", 360), (kitchen.NOW, 720)]
    world.later(minutes=8)
    kitchen.cook("more", minutes=2)     # the beans are in already
    assert [b[0] for b in bells()][-1] == kitchen.NOW and all(b[1] > 0 for b in bells())
    kitchen.cook("stop")
    assert bells() == [] and kitchen.describe()["cook"] is None


def test_my_own_minutes(world):
    kitchen.keep_minutes(TANDOORI, 18)
    kitchen.cook("start", TANDOORI)
    c = to("set")
    assert "200 °C and 18 minutes" in c["steps"][c["step"]]["points"]
    assert to("steam") and "18 minutes" in kitchen.steps(TANDOORI)[4]["text"]
    to("cook")
    assert kitchen.describe()["cook"]["left"] == 18 * 60
    kitchen.keep_minutes(TANDOORI, None)
    assert "minutes" in kitchen.steps(TANDOORI)[5] and kitchen.steps(TANDOORI)[5]["minutes"] == 15


def test_finishing_uses_up_what_was_fresh_but_not_what_is_needed_later(world):
    world.now = datetime(2027, 1, 4, 19, tzinfo=world.now.tzinfo)
    kitchen.set_day("2027-01-04", TANDOORI)
    for i in ("capsicum", "onion"):
        kitchen.set_have(i, True)
    later = {i["item"] for d in kitchen.week()[1:] for i in kitchen.recipe(d["recipe"])["ingredients"]}
    kitchen.cook("start", TANDOORI)
    kitchen.cook("finish")
    assert kitchen._state()["have"] == [i for i in ("capsicum", "onion") if i in later] and "onion" in later
    assert kitchen.describe()["cooked"] == [TANDOORI]


def test_the_list_adds_up_and_the_cupboard_counts_as_there(world):
    got = {g["item"]: g for g in kitchen.groceries()}
    onions = sum(i["grams"] for d in kitchen.week() for i in kitchen.recipe(d["recipe"])["ingredients"] if i["item"] == "onion")
    assert int(got["onion"]["amount"]) * 80 >= onions - 12 and not got["onion"]["have"]
    assert got["oil"]["have"]
    kitchen.set_have("oil", False)
    assert not next(g for g in kitchen.groceries() if g["item"] == "oil")["have"]


def test_the_list_buys_the_whole_bird_and_checking_can_add_time(world):
    kitchen.set_day("2027-01-03", "sunday-roast-chicken")
    assert next(g for g in kitchen.groceries() if g["item"] == "whole-chicken")["amount"] == "2 kg"
    kitchen.cook("start", TANDOORI)
    to("cook")
    kitchen.cook("next")
    kitchen.cook("more", minutes=3)
    c = kitchen.describe()["cook"]
    assert c["left"] == 180 and c["added"] == 3 and bells() == [("check it: time is up", 180)]


def test_it_survives_a_restart_and_an_old_session_ends(world, monkeypatch):
    kitchen.cook("start", TANDOORI)
    kitchen.cook("next")
    monkeypatch.setattr(kitchen, "_kept", None)
    assert kitchen.describe()["cook"]["step"] == 1
    world.later(hours=13)
    assert kitchen.describe()["cook"] is None


def test_over_the_web(web):
    assert len(web.get("/api/kitchen/book").json()["recipes"]) == 28
    first = web.get("/api/kitchen").json()["week"][0]
    got = web.post("/api/kitchen/day", json={"date": first["date"]}).json()["week"][0]
    assert got["recipe"] != first["recipe"] and kitchen.recipe(got["recipe"])["kind"] == kitchen.recipe(first["recipe"])["kind"]
    assert web.post("/api/kitchen/day", json={"date": "2020-01-01"}).status_code == 400
    assert web.post("/api/kitchen/cook", json={"action": "next"}).json()["detail"] == "Nothing is being cooked."
    assert web.post("/api/kitchen/cook", json={"action": "start", "recipe": "rava-bangda", "pan": True}).status_code == 400
    assert web.post("/api/kitchen/cook", json={"action": "start", "recipe": TANDOORI, "pan": True}).json()["cook"]["steps"][0]["title"] == "Rice in its own pot"


def test_by_voice(world):
    say = lambda **a: asyncio.run(toolbox.call("kitchen", a))
    assert "175 °C" in say(action="recipe", what="the surmai lemon rice one")
    assert "check early" in say(action="setting", what="bangda") and "Broccoli" not in say(action="setting", what="bangda")
    assert "step 1 of" in say(action="start", what="tandoori chicken")
    to("steam")
    assert "has not started" in say(action="step") and say(action="more", minutes=3).startswith("NOT DONE")
    assert "15 min 0 s left" in say(action="next")
    assert say(action="have", what="saffron").startswith("NOT DONE")
    assert say(action="stop") == "Nothing is being cooked."


def test_the_week_moves_on_at_midnight_and_keeps_the_plan(world):
    kitchen.set_day("2027-01-02", "rava-bangda")
    world.later(hours=5, minutes=9)
    assert kitchen.describe()["week"][0]["date"] == "2027-01-01"
    world.later(minutes=2)
    assert kitchen.describe()["week"][0] == {"date": "2027-01-02", "recipe": "rava-bangda"}
