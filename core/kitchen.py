"""The kitchen: recipes, seven days of dinners, the shopping list, and one cook session that every screen and voice shares.

Recipes, fish and cooker settings are in config/kitchen.json. What changes is in data/kitchen.json.
The Combi modes steam before their countdown starts, so steam and cook are two steps: only the second has a timer.
"""
from __future__ import annotations

import logging
import math
import os
from datetime import date, datetime, timedelta
from functools import lru_cache
from typing import Any, Dict, List, Optional

from core import timers

logger = logging.getLogger("homebot.kitchen")
BOOK = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "config", "kitchen.json")
FILE = os.path.join(timers.DATA_DIR, "kitchen.json")
STALE = 12 * 3600           # a cook session nobody touched for this long is over
NOW = "check the cooker"

# One kind of dinner for each weekday, Monday first, so any seven days hold two fish days and one without meat, and
# surmai comes once a week at most. The lists take turns by week.
DAYS = (("tandoori-chicken-turmeric-rice", "pahadi-chicken-tikka-rice", "lemon-pepper-chicken-bowl", "chicken-fajita-rice"),
        ("surmai-lemon-rice", "surmai-tikka", "green-chutney-steamed-fish"),
        ("moong-khichdi", "crispy-chickpea-salad"),
        ("kheema-matar", "hariyali-chicken-pulao", "home-chicken-curry"),
        ("rava-bangda", "pan-rohu-curry-leaf", "garlic-prawns-lighter", "kokum-fish-curry", "prawns-pepper-fry"),
        ("lighter-butter-chicken", "tandoori-drumsticks", "crispy-spicy-chicken"),
        ("sunday-roast-chicken", "healing-chicken-soup"))

_kept: Optional[Dict[str, Any]] = None


class No(ValueError):
    """It cannot be done; the words say why."""


@lru_cache(maxsize=1)
def book() -> Dict[str, Any]:
    data = timers.read_json(BOOK, {})
    if not data:
        raise No("the recipes are missing")
    return data


def recipe(rid: str) -> Dict[str, Any]:
    found = next((r for r in book()["recipes"] if r["id"] == rid), None)
    if not found:
        raise No("there is no such recipe")
    return found


def find(words: str) -> Optional[Dict[str, Any]]:
    """The recipe somebody means by "the surmai one"."""
    said = {w.rstrip("s") for w in words.lower().replace("-", " ").split() if len(w) > 2} - {"the", "one", "with", "and", "recipe"}
    scored = [(len(said & {w.rstrip("s") for w in (r["title"] + " " + r["id"].replace("-", " ")).lower().split()}), -i, r) for i, r in enumerate(book()["recipes"])]
    best = max(scored, key=lambda x: x[:2])
    return best[2] if best[0] else None


def _state() -> Dict[str, Any]:
    global _kept
    if _kept is None:
        _kept = {"days": {}, "have": [], "missing": [], "mine": {}, "cooked": [], "cook": None, **timers.read_json(FILE, {})}
    return _kept


def _save() -> None:
    timers.write_json(FILE, _state())


# --- The week ----------------------------------------------------------------

def planned(day: date) -> str:
    chosen = _state()["days"].get(day.isoformat())
    if chosen and any(r["id"] == chosen for r in book()["recipes"]):
        return chosen
    options = DAYS[day.weekday()]
    return options[(day - timedelta(days=day.weekday())).toordinal() // 7 % len(options)]


def set_day(day: str, rid: Optional[str]) -> None:
    """Puts a recipe on a day, or without one the next dinner of the same kind."""
    try:
        when = date.fromisoformat(day)
    except ValueError:
        raise No("that is not a date")
    today = timers.clock().date()
    if not today <= when < today + timedelta(days=14):
        raise No("only the next two weeks can be planned")
    if rid:
        recipe(rid)
    else:
        kind, now = recipe(planned(when))["kind"], planned(when)
        same = [r["id"] for r in book()["recipes"] if r["kind"] == kind and r["meal"] == "dinner"]
        rid = same[(same.index(now) + 1) % len(same)] if now in same else same[0]
    days = _state()["days"]
    days[day] = rid
    for old in [d for d in days if d < today.isoformat()]:
        del days[old]
    _save()


def week(now: Optional[datetime] = None) -> List[Dict[str, str]]:
    today = (now or timers.clock()).date()
    return [{"date": d.isoformat(), "recipe": planned(d)} for d in (today + timedelta(days=i) for i in range(7))]


# --- Shopping ----------------------------------------------------------------

def _has(item: Dict[str, Any]) -> bool:
    s = _state()
    return item["id"] not in s["missing"] if item["staple"] else item["id"] in s["have"]


def _amount(item: Dict[str, Any], grams: float) -> str:
    if item["piece"]:
        return str(math.ceil(grams / item["piece"] - .15) or 1)
    if grams >= 1000:
        return f"{grams / 1000:.2f}".rstrip("0").rstrip(".") + " kg"
    return f"{math.ceil(grams / 10) * 10:g} g"


def groceries(now: Optional[datetime] = None) -> List[Dict[str, Any]]:
    need: Dict[str, Dict[str, Any]] = {}
    for d in week(now):
        for i in recipe(d["recipe"])["ingredients"]:
            n = need.setdefault(i["item"], {"grams": 0, "days": []})
            n["grams"] += i.get("buy", i["grams"])
            if d["date"] not in n["days"]:
                n["days"].append(d["date"])
    return [{"item": i["id"], "name": i["name"], "shop": i["shop"], "amount": _amount(i, need[i["id"]]["grams"]), "days": need[i["id"]]["days"],
             "staple": i["staple"], "have": _has(i)} for i in book()["items"] if i["id"] in need]


def set_have(item_id: str, have: bool) -> None:
    item = next((i for i in book()["items"] if i["id"] == item_id), None)
    if not item:
        raise No("that is not on the list")
    s = _state()
    s["have"] = [x for x in s["have"] if x != item_id] + ([item_id] if have and not item["staple"] else [])
    s["missing"] = [x for x in s["missing"] if x != item_id] + ([item_id] if not have and item["staple"] else [])
    _save()


# --- Cooking -----------------------------------------------------------------

def steps(rid: str, pan: bool = False) -> List[Dict[str, Any]]:
    r = recipe(rid)
    mine = _state()["mine"].get(rid)
    if pan:
        if not r["pan"]:
            raise No("there is no pan version of that one")
        return r["pan"]
    if not mine:
        return r["steps"]
    was = r["cooker"]["minutes"]
    swap = lambda t: t.replace(f"{was} minutes", f"{mine} minutes")
    return [{**s, "minutes": mine} if s["kind"] == "cook" else {**s, "text": swap(s["text"]), "points": [swap(p) for p in s["points"]]} if s["kind"] in ("set", "steam") else s for s in r["steps"]]


def _bells_off(c: Dict[str, Any]) -> None:
    listed = {t["id"] for t in timers.listed()}
    for b in c.pop("bells", []):
        if b in listed:
            timers.cancel(b)


def _bell(c: Dict[str, Any], text: str, seconds: float) -> None:
    if seconds <= 0:
        return
    before = {t["id"] for t in timers.listed()}
    said = timers.add("remind", text, seconds)
    if said.startswith("NOT DONE"):
        logger.warning("no kitchen reminder: %s", said)
    c.setdefault("bells", []).extend(t["id"] for t in timers.listed() if t["id"] not in before)


def _ring(c: Dict[str, Any], step: Dict[str, Any], left: float) -> None:
    """The timer of a step, with a call at the moment something has to go in."""
    _bells_off(c)
    c["ends"] = timers.clock().timestamp() + left
    at = step.get("at")
    if at:
        _bell(c, at["text"][0].lower() + at["text"][1:], left - at["left"] * 60)
    _bell(c, NOW if step["kind"] == "cook" else f"{step['title'].lower()}: time is up", left)


def _go(c: Dict[str, Any], to: int) -> None:
    _bells_off(c)
    todo = steps(c["recipe"], c["pan"])
    c["step"], c["ends"], c["touched"] = max(0, min(to, len(todo) - 1)), None, timers.clock().timestamp()
    step = todo[c["step"]]
    if step["kind"] == "cook" and step.get("minutes"):
        _ring(c, step, step["minutes"] * 60)


def session() -> Optional[Dict[str, Any]]:
    c = _state()["cook"]
    if c and timers.clock().timestamp() - max(c["touched"], c["ends"] or 0) > STALE:
        _bells_off(c)
        _state()["cook"] = c = None
        _save()
    return c


def cook(action: str, rid: Optional[str] = None, pan: bool = False, minutes: Optional[float] = None, step: Optional[int] = None) -> None:
    """start, next, back, go, timer (start this step's own timer), more (minutes), finish, stop."""
    s, c, now = _state(), session(), timers.clock().timestamp()
    if action == "start":
        steps(rid or "", pan)
        if c:
            _bells_off(c)
        c = s["cook"] = {"recipe": rid, "pan": pan, "step": 0, "ends": None, "started": now, "touched": now, "added": 0}
        _go(c, 0)
    elif not c:
        raise No("nothing is being cooked")
    elif action in ("next", "back", "go"):
        todo = steps(c["recipe"], c["pan"])
        to = step if action == "go" else c["step"] + (1 if action == "next" else -1)
        if to is None:
            raise No("say which step")
        if action == "next" and to >= len(todo):
            return cook("finish")
        if to != c["step"]:
            _go(c, to)
    elif action in ("timer", "more"):
        here = steps(c["recipe"], c["pan"])[c["step"]]
        left = max(0, (c["ends"] or now) - now)
        if action == "more":
            if not minutes or not 0 < minutes <= 120:
                raise No("say how many minutes")
            if here["kind"] == "steam":
                raise No("the cooker is still steaming, so its countdown has not started")
            if here["kind"] == "cook" or here["title"].startswith("Check"):     # what the food really needed
                c["added"] += minutes
            _ring(c, {**here, "at": here.get("at") if left > (here.get("at") or {"left": 0})["left"] * 60 else None}, left + minutes * 60)
        elif here.get("minutes") and here["kind"] != "steam":
            _ring(c, here, here["minutes"] * 60)
        else:
            raise No("this step has no timer")
        c["touched"] = now
    elif action in ("finish", "stop"):
        _bells_off(c)
        s["cook"] = None
        if action == "finish":
            r = recipe(c["recipe"])
            s["cooked"] = (s["cooked"] + [{"recipe": r["id"], "at": now}])[-200:]
            # What was fresh is used up now, unless another dinner this week still needs it.
            used = {i["item"] for i in r["ingredients"]}
            later = {i["item"] for d in week()[1:] for i in recipe(d["recipe"])["ingredients"]}
            s["have"] = [x for x in s["have"] if x not in used - later]
    else:
        raise No("the kitchen cannot do that")
    _save()


def keep_minutes(rid: str, minutes: Optional[int]) -> None:
    """The cook time that worked here, used from now on. Without minutes the recipe's own comes back."""
    r = recipe(rid)
    if not (r["cooker"] and r["cooker"]["minutes"]):
        raise No("that one has no set time")
    if minutes is None:
        _state()["mine"].pop(rid, None)
    elif not 1 <= minutes <= 120:
        raise No("that time cannot be right")
    else:
        _state()["mine"][rid] = int(minutes)
    _save()


def describe() -> Dict[str, Any]:
    c, now = session(), timers.clock()
    return {"now": now.timestamp(), "week": week(now), "groceries": groceries(now), "mine": _state()["mine"],
            "cooked": [x["recipe"] for x in _state()["cooked"][-20:]][::-1],
            "cook": {"recipe": c["recipe"], "pan": c["pan"], "step": c["step"], "left": None if c["ends"] is None else round(c["ends"] - now.timestamp(), 1),
                     "added": c["added"], "steps": steps(c["recipe"], c["pan"])} if c else None}


# --- Words, for a voice ------------------------------------------------------

def _clock(seconds: float) -> str:
    m, s = divmod(int(max(0, seconds)), 60)
    return f"{m} min {s} s" if m else f"{s} s"


def say_step() -> str:
    c = session()
    if not c:
        return "Nothing is being cooked."
    todo = steps(c["recipe"], c["pan"])
    s = todo[c["step"]]
    left = "" if c["ends"] is None else f" {_clock(c['ends'] - timers.clock().timestamp())} left."
    wait = " Its countdown has not started: ask them to say when the panel counts, then use next." if s["kind"] == "steam" else ""
    own = f" This step can have a {s['minutes']} minute timer." if s.get("minutes") and c["ends"] is None and s["kind"] == "do" else ""
    return f"{recipe(c['recipe'])['title']}, step {c['step'] + 1} of {len(todo)}, {s['title']}: {s['text']} {'. '.join(s['points'])}{left}{wait}{own}"


def say_recipe(r: Dict[str, Any]) -> str:
    k, mine = r["cooker"], _state()["mine"].get(r["id"])
    how = (f"Combi switch {'up' if k['up'] else 'down'}, {k['function']}" + (f", {k['temp']} °C" if k["temp"] else "") + (f", {mine or k['range']} min" if k["minutes"] else "") + (f", {k['water']} ml water" if k["water"] else "")
           + (f", steams {k['steam']} min first" if k["steam"] else "") + {"Ninja chart": "", "community": " (other cooks' timing, check early)"}.get(k["source"], " (adapted)")) if k else f"Pan, {r['heat'] or 'medium'} heat"
    return f"{r['title']} (id {r['id']}), {r['minutes']} min, serves {r['serves']}, about {r['protein']} g protein each. {how}. Needs: {', '.join(i['text'] for i in r['ingredients'])}. Done: {r['done']}."
