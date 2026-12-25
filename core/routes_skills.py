"""
HomeBot Skills and Scenes Router
Provides full CRUD, execution, and state snapshot/restore for user-defined routines and scenes.
"""

import time
import json
import html
import logging
from typing import Any, Dict, List, Optional
from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel

from core.db import (
    get_all_skills,
    get_skill,
    upsert_skill,
    delete_skill,
    toggle_skill,
    get_all_scenes,
    get_scene,
    upsert_scene,
    delete_scene,
)
from core import modes, roles
from core.state_bus import state_bus
from core.plugin_manager import plugin_manager
from core.telegram_bot import send_telegram_notification

logger = logging.getLogger("homebot.routes_skills")

# An AI routine that ends up on the phone
_SHORT = ("\n\nThis is sent as a phone notification: at most 5 short lines, only the facts, what needs attention first. "
          "No greeting, no closing line, no emoji, no advice. Leave out what is normal; if everything is, say so in one line.")

router = APIRouter(tags=["skills"])


# --- Pydantic Models matching Dashboard types ---

class SkillCreate(BaseModel):
    id: str
    name: str
    description: str = ""
    trigger: Optional[Dict[str, Any]] = {"type": "manual"}
    mode: str = "static"
    ai_prompt: Optional[str] = ""
    actions: Optional[List[Dict[str, Any]]] = []
    notify: bool = False
    model: Optional[str] = None


class SkillUpdate(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    trigger: Optional[Dict[str, Any]] = None
    mode: Optional[str] = None
    ai_prompt: Optional[str] = None
    actions: Optional[List[Dict[str, Any]]] = None
    notify: Optional[bool] = None
    model: Optional[str] = None


class SceneCreate(BaseModel):
    name: str
    icon: Optional[str] = "sparkles"
    entity_ids: List[str]


# --- Skills Endpoints ---

@router.get("/api/skills")
async def list_skills():
    """List all defined skills with full detail."""
    skills = await get_all_skills()
    return skills


@router.post("/api/skills")
async def create_new_skill(req: SkillCreate):
    """Create a new skill."""
    existing = await get_skill(req.id)
    if existing:
        raise HTTPException(status_code=409, detail=f"Skill with id '{req.id}' already exists")
    data = req.model_dump()
    created = await upsert_skill(data)
    return created


@router.get("/api/skills/{skill_id}")
async def get_single_skill(skill_id: str):
    """Get a single skill by ID."""
    skill = await get_skill(skill_id)
    if not skill:
        raise HTTPException(status_code=404, detail="Skill not found")
    return skill


@router.put("/api/skills/{skill_id}")
async def update_existing_skill(skill_id: str, req: SkillUpdate):
    """Update a skill's properties."""
    existing = await get_skill(skill_id)
    if not existing:
        raise HTTPException(status_code=404, detail="Skill not found")

    updates = req.model_dump(exclude_unset=True)
    if not updates:
        raise HTTPException(status_code=400, detail="No fields provided to update")

    merged = {**existing, **updates}
    updated = await upsert_skill(merged)
    return updated


@router.delete("/api/skills/{skill_id}")
async def remove_skill(skill_id: str):
    """Delete a skill."""
    deleted = await delete_skill(skill_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Skill not found")
    return {"status": "ok", "id": skill_id}


@router.post("/api/skills/{skill_id}/toggle")
async def toggle_skill_active(skill_id: str, active: bool = Query(True)):
    """Toggle a skill's active status."""
    skill = await toggle_skill(skill_id, active)
    if not skill:
        raise HTTPException(status_code=404, detail="Skill not found")
    return skill


@router.post("/api/skills/{skill_id}/execute")
async def execute_skill_by_id(skill_id: str):
    """Execute a skill on-demand."""
    skill = await get_skill(skill_id)
    if not skill:
        raise HTTPException(status_code=404, detail="Skill not found")
    if not skill.get("active", True):
        raise HTTPException(status_code=400, detail=f"Skill '{skill['name']}' is disabled")

    t0 = time.monotonic()
    result_text = ""
    skipped = False
    results, bad = [], []
    mode = skill.get("mode", "static")

    try:
        if mode == "static":
            actions = skill.get("actions", [])
            for action in actions:
                # If direct entity action
                if "entity_id" in action:
                    eid = action["entity_id"]
                    act = action.get("action", "toggle")
                    params = action.get("params", {})
                    try:
                        res = await plugin_manager.execute_action(eid, act, params)
                        results.append(f"{eid} -> {act}: {res}")
                        if isinstance(res, dict) and res.get("success") is False:
                            bad.append(eid)
                    except Exception as exc:
                        results.append(f"{eid} -> {act} error: {exc}")
                        bad.append(eid)
                # If tool action
                elif "tool" in action:
                    tool_name = action["tool"]
                    params = action.get("params", {})
                    executed = False
                    for fn in plugin_manager.get_all_tools():
                        if getattr(fn, "__name__", "") == tool_name:
                            import inspect
                            if inspect.iscoroutinefunction(fn):
                                res = await fn(**params)
                            else:
                                res = fn(**params)
                            results.append(f"{tool_name}: {str(res)[:200]}")
                            if isinstance(res, dict) and res.get("success") is False:
                                bad.append(tool_name)
                            executed = True
                            break
                    if not executed:
                        results.append(f"{tool_name}: unknown tool")
                        bad.append(tool_name)

            result_text = f"Skill '{skill['name']}' executed:\n" + ("\n".join(results) if results else "No actions defined.")

        elif mode == "ai":
            from core.agent import run_chat
            ai_prompt = skill.get("ai_prompt") or f"Execute routine: {skill['name']}"
            if skill.get("notify"):
                ai_prompt += _SHORT
            chat_res = await run_chat(ai_prompt, session_id=f"skill_{skill_id}")
            result_text = chat_res.get("response", "AI routine completed.")
            if chat_res.get("busy"):  # skip quietly: no Telegram notification for a routine that did not run
                skill = dict(skill, notify=False)
                skipped = True

        else:
            result_text = f"Unsupported mode '{mode}' for skill '{skill['name']}'"

        # Telegram notification if enabled
        if skill.get("notify"):
            try:
                name = html.escape(skill["name"])
                if mode == "static":        # what each device answered stays in the reply to the caller
                    text = f"⚠️ {name}: {len(bad)} of {len(results)} steps did not work" if bad else f"✅ {name} done"
                else:
                    text = f"<b>{name}</b>\n{result_text}"
                await send_telegram_notification(text)
            except Exception as notify_err:
                logger.warning("Failed to send skill notification: %s", notify_err)

    except Exception as e:
        logger.error("Skill '%s' execution failed: %s", skill_id, e)
        raise HTTPException(status_code=500, detail=f"Skill execution failed: {e}")

    elapsed = int((time.monotonic() - t0) * 1000)
    return {
        "status": "ok",
        "skipped": skipped,
        "skill_name": skill["name"],
        "result": result_text,
        "duration_ms": elapsed,
    }


# --- Scenes Endpoints ---

@router.get("/api/scenes")
async def list_scenes():
    """List all saved multi-entity scenes."""
    scenes = await get_all_scenes()
    return {"scenes": scenes}


@router.post("/api/scenes")
async def create_scene_snapshot(req: SceneCreate):
    """Snapshot current state & attributes of entities and save as a scene."""
    all_states = state_bus.get_all_states()
    entities = []

    for eid in req.entity_ids:
        state_entry = all_states.get(eid)
        if not state_entry:
            continue
        attrs = state_entry.get("attributes", {})
        domain = eid.split(".")[0] if "." in eid else ""
        saved_attrs: Dict[str, Any] = {}

        if domain == "light":
            for key in ("brightness", "color_temp_kelvin", "color_temp", "rgb_color"):
                if attrs.get(key) is not None:
                    saved_attrs[key] = attrs[key]
        elif domain in ("fan", "climate"):
            for key in ("preset_mode", "mode", "percentage", "speed"):
                if attrs.get(key) is not None:
                    saved_attrs[key] = attrs[key]

        entities.append({
            "entity_id": eid,
            "state": state_entry.get("state", "off"),
            "attributes": saved_attrs,
        })

    if not entities:
        raise HTTPException(status_code=400, detail="No valid entities found in state cache to snapshot")

    scene_id = req.name.lower().replace(" ", "_").replace("-", "_")
    scene_id = "".join(c for c in scene_id if c.isalnum() or c == "_")
    if not scene_id:
        scene_id = f"scene_{int(time.time())}"

    scene = await upsert_scene(
        scene_id=scene_id,
        name=req.name,
        icon=req.icon or "sparkles",
        entities=entities,
    )
    return scene


@router.post("/api/scenes/{scene_id}/activate")
async def activate_saved_scene(scene_id: str):
    """Restore all entity states saved in a scene."""
    scene = await get_scene(scene_id)
    if not scene:
        raise HTTPException(status_code=404, detail="Scene not found")

    restored = 0
    for entry in scene.get("entities", []):
        eid = entry.get("entity_id")
        target_state = entry.get("state", "off")
        attrs = entry.get("attributes", {})
        domain = eid.split(".")[0] if eid and "." in eid else ""
        if str(target_state).lower() in ("unavailable", "unknown"):
            continue    # it was not answering when the scene was saved, which is not "off"
        if roles.can(state_bus.get_state(eid), "display"):
            continue    # its "off" may only mean the computer's screen was idle, and a scene should not blank the screen

        try:
            if domain in ("light", "switch"):
                act = "turn_on" if target_state in ("on", "1", "1.0", "true") else "turn_off"
                with modes.exactly():       # the scene says what every lamp does
                    await plugin_manager.execute_action(eid, act, attrs if act == "turn_on" else None)
                restored += 1
            elif domain == "fan":
                if "mode" in attrs or "preset_mode" in attrs:
                    mode = attrs.get("mode") or attrs.get("preset_mode")
                    await plugin_manager.execute_action(eid, "set_mode", {"mode": mode})
                else:
                    act = "turn_on" if target_state in ("on", "1") else "turn_off"
                    await plugin_manager.execute_action(eid, act)
                restored += 1
            else:
                act = "turn_on" if target_state in ("on", "1") else "turn_off"
                await plugin_manager.execute_action(eid, act, attrs)
                restored += 1
        except Exception as e:
            logger.warning("Failed to restore entity %s in scene %s: %s", eid, scene_id, e)

    return {"status": "ok", "scene": scene["name"], "restored": restored}


@router.delete("/api/scenes/{scene_id}")
async def remove_scene(scene_id: str):
    """Delete a scene."""
    deleted = await delete_scene(scene_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Scene not found")
    return {"status": "ok", "scene_id": scene_id}
