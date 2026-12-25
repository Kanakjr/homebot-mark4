"""What HomeBot knows about the person, and the routines it can run."""
import re
from typing import Literal, Optional

from core import modes, protected, roles
from core.db import get_all_memory_facts, get_all_scenes, get_all_skills
from core.toolbox import tool


def _private(fact: str) -> bool:
    """About a protected plug, so not for a model to act on."""
    names = [re.escape(roles.slug(eid)).replace("_", r"[\s_]*") for eid in protected.plugs() or ()]
    return bool(names and re.search(rf"({'|'.join(names)})\s*(plug|power)", fact, re.IGNORECASE))


async def facts() -> list:
    return [{"key": f["key"], "value": f["value"]} for f in await get_all_memory_facts()
            if not _private(f["value"])]


@tool()
async def memory(action: Literal["recall", "remember"], key: Optional[str] = None, value: Optional[str] = None) -> object:
    """Saved facts about the person. recall lists them; remember saves one when asked or clearly stated.

    Args:
        key: short_snake_case name; reusing one replaces it
        value: the fact
    """
    if action == "recall":
        return "\n".join(f"- {f['key']}: {f['value']}" for f in await facts()) or "Nothing saved yet."
    if not key or not value:
        return "Need a key and a value. Nothing saved."
    from core.agent import remember_user_preference
    return await remember_user_preference(key, value)


@tool(slow=True, chat_only=("create",))     # a misheard name could overwrite a routine
async def routine(action: Literal["list", "run", "create"], name: Optional[str] = None,
                  steps: Optional[str] = None) -> object:
    """Room modes (bright, study, relax, movie, goodnight), saved routines and scenes. Run one only when asked.

    Args:
        name: mode or routine id to run, or the new routine's name
        steps: what a new routine should do
    """
    from core import agent
    if action == "list":
        from core import routines
        alone = "; ".join(f"{r['name']} ({r['when']}): {r['detail']}{'' if r['on'] else ', switched off'}"
                          for r in routines.describe()["routines"])
        return (f"Room modes: {', '.join(m['name'] for m in modes.describe()['modes']) or 'none, no lamps are set up'}.\nThese start by themselves: {alone}.\n"
                "Saved routines. None of these runs by itself, only when asked. HomeBot's own alerts (print finished or "
                "paused, bad air) go to Telegram.\n" + await agent.list_available_skills())
    if not name:
        return "Which routine? Nothing was done."
    if action == "create":
        return await agent.create_smart_routine(name, steps) if steps else "What should it do? Nothing was saved."
    mode = modes.find(name)
    if mode:
        return await modes.say(mode)
    wanted = re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")
    ids = [s["id"] for s in await get_all_skills() if s.get("active", True)]
    if wanted not in ids:
        scene = next((s for s in await get_all_scenes() if s["id"] == wanted), None)
        if scene:
            return await _activate(scene)
        return f"NOTHING RAN: no routine '{name}'. There are: {', '.join(ids)}"
    return await agent.execute_skill(wanted)


async def _activate(scene: dict) -> str:
    """A scene saved on the dashboard. It skips what it cannot set, such as a protected plug, so count."""
    from core.routes_skills import activate_saved_scene
    done = await activate_saved_scene(scene["id"])
    total = len(scene.get("entities") or [])
    if done["restored"] < total:
        return f"FAILED: scene '{done['scene']}' set only {done['restored']} of {total} devices."
    return f"Scene '{done['scene']}' sent to {total} devices."
