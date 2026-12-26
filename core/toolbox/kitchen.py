"""Recipes, the Combi cooker, the shopping list, and cooking along step by step."""
from typing import Literal, Optional

from core import kitchen as k
from core import timers
from core.toolbox import tool


@tool()
async def kitchen(action: Literal["tonight", "recipe", "setting", "start", "step", "next", "back", "timer", "more", "stop", "shopping", "have"],
                  what: str = "", minutes: Optional[float] = None) -> str:
    """Cooking: dinner ideas, recipes, Ninja Combi settings, shopping list, and cooking along.

    Args:
        action: start a recipe, then next/back; step = where they are and time left; timer = this step's timer; more = add minutes; have = they have or bought it
        what: dish, food or item in a few words
    """
    try:
        if action == "tonight":
            days = k.week()
            return "Tonight: " + k.say_recipe(k.recipe(days[0]["recipe"])) + " Next days: " + ", ".join(k.recipe(d["recipe"])["title"] for d in days[1:])
        if action == "recipe":
            r = k.find(what)
            return k.say_recipe(r) if r else "Not in the book. There are: " + ", ".join(x["title"] for x in k.book()["recipes"])
        if action == "setting":
            words = [w.rstrip("s") for w in what.lower().split() if len(w) > 2]
            rows = [s for s in k.book()["settings"] if any(w in s["name"].lower() for w in words)] or k.book()["settings"]
            return "\n".join(f"{s['name']}: {s['function']}, {s['temp'] or 'automatic'} °C, {s['minutes']} min, water {s['water']}{'' if s['source'] == 'ninja' else ' (other cooks, check early)'}" for s in rows)
        if action == "shopping":
            return "Still to buy for seven days: " + (", ".join(f"{g['name']} {g['amount']}" for g in k.groceries() if not g["have"]) or "nothing")
        if action == "have":
            item = next((g for g in k.groceries() if what and (what.lower().rstrip("s") in g["name"].lower() or g["name"].lower().rstrip("s") in what.lower())), None)
            if not item:
                return "NOT DONE: that is not on the list."
            k.set_have(item["item"], True)
            return f"Ticked off: {item['name']}."
        if action == "start":
            r = k.find(what) if what else k.recipe(k.planned(timers.clock().date()))
            if not r:
                return "NOT DONE: that is not in the book."
            k.cook("start", r["id"])
        elif action != "step":
            k.cook(action, minutes=minutes)
        return k.say_step()
    except k.No as e:
        return f"NOT DONE: {e}."
