"""
HomeBot Local Agent Harness
Type-safe PydanticAI Agent running on a host-native local model (see core/local_model.py) and Gemini.
Uses a two-tier prompting strategy:
  Tier 1: Static pinned prefix for maximum Radix KV-cache reuse.
  Tier 2: Dynamic intent routing for bounded tool sets + pgvector long-term memory retrieval.
"""

import os
import time
import asyncio
import logging
import re
from datetime import datetime
from typing import Any, AsyncGenerator, Callable, Dict, List, Optional
import httpx
from pydantic_ai import Agent
from pydantic_ai.models.openai import OpenAIChatModel
from pydantic_ai.providers.openai import OpenAIProvider
from pydantic_ai.messages import ModelMessage, ModelRequest, ModelResponse, UserPromptPart, TextPart

from core.plugin_manager import plugin_manager
from core.db import (
    save_chat_turn,
    get_chat_turns,
    get_all_skills,
    get_skill,
    search_memory_by_vector,
    upsert_memory_fact,
)
from core.embeddings import embedding_client
from core import busy_backup, quick_commands, spend, timers, toolbox
from core.guardrails import NON_INTERACTIVE_PREFIXES, begin_turn, guard_tools
from core.personas import get_persona_prompt, get_active_persona, set_active_persona, home_tz
from core.turbo_boost import is_low_latency_inference_active
from opentelemetry import trace, context as otel_context
from opentelemetry.trace import StatusCode
from core.heavy_state import busy_job, chat_busy_message, local_model_retired
from core import local_model
from core.telemetry import init_telemetry, get_tracer, trace_span

# Initialize OpenTelemetry and Phoenix tracing
init_telemetry()

logger = logging.getLogger("homebot.agent")

# Rapid-MLX OpenAI-compatible endpoint
RAPID_MLX_URL = os.getenv("RAPID_MLX_URL", "http://127.0.0.1:8000/v1")
MODEL_NAME = os.getenv("MODEL_NAME", "").strip() or "local"      # a server with one model ignores the name

# Tier 1: Dynamic System Prompt Prefix (Retrieved from active persona configuration)
def get_static_system_prefix() -> str:
    return get_persona_prompt()

# Retain for backward compatibility with imports
STATIC_SYSTEM_PREFIX = get_persona_prompt()


_headers = {"Host": "localhost:8000"} if "host.docker.internal" in RAPID_MLX_URL else None
_http_client = httpx.AsyncClient(headers=_headers) if _headers else None
_provider = OpenAIProvider(base_url=RAPID_MLX_URL, api_key="not-needed", http_client=_http_client)
_model = OpenAIChatModel(MODEL_NAME, provider=_provider)


# --- Procedural Skills & Semantic Memory Tools ---

async def execute_skill(skill_id: str) -> str:
    """Execute a saved skill, automation routine, or scene by its ID (e.g. 'goodnight_routine', 'morning_briefing', 'daily_digest')."""
    from core.routes_skills import execute_skill_by_id
    try:
        res = await execute_skill_by_id(skill_id)
        if res.get("skipped"):
            return f"Routine '{res.get('skill_name')}' did not run: {res.get('result')}"
        return f"Routine '{res.get('skill_name')}' executed in {res.get('duration_ms')}ms:\n{res.get('result')}"
    except Exception as e:
        return f"Failed to execute routine '{skill_id}': {e}"


async def list_available_skills() -> str:
    """List the saved routines, skills and scenes that already exist (e.g. "what routines do you have",
    "what can you run"). Use it to look one up before running it; it does not create a routine."""
    skills = await get_all_skills()
    active = [s for s in skills if s.get("active", True)]
    if not active:
        return "No active skills defined."
    return "\n".join(f"- {s['id']}: {s['name']} ({s.get('description', '')})" for s in active)


async def remember_user_preference(key: str, value: str) -> str:
    """Remember a user preference, habit, or fact in long-term semantic memory (e.g. key='coffee_preference', value='Loves espresso with oat milk')."""
    try:
        fact_text = f"{key.replace('_', ' ').capitalize()}: {value}"
        emb = await embedding_client.get_embedding(fact_text)
        await upsert_memory_fact(key=key, value=value, category="preference", embedding=emb)
        return f"Remembered: {key} -> {value}"
    except Exception as e:
        return f"Failed to store memory: {e}"


async def send_voice_note(message: str) -> str:
    """Send a real spoken voice note to the user on Telegram in the active persona's voice.
    Call this whenever the user asks for a voice note, voice message, whisper, audio, or when you want to speak directly to them.
    """
    from core.voice_engine import generate_and_send_voice_note
    bot_token = os.getenv("TELEGRAM_BOT_TOKEN")
    raw_chats = os.getenv("TELEGRAM_ALLOWED_USERS", "")
    if not bot_token:
        logger.warning("TELEGRAM_BOT_TOKEN not configured; skipping Telegram voice note delivery.")
        return f"Voice note simulated: '{message}' (Telegram delivery disabled: TELEGRAM_BOT_TOKEN not configured)"

    chat_ids = [int(x.strip()) for x in raw_chats.split(",") if x.strip().isdigit()]
    asyncio.create_task(generate_and_send_voice_note(bot_token, chat_ids, message))
    return f"Voice note recorded and sent: '{message}'"


async def create_smart_routine(name: str, actions_description: str) -> str:
    """Create and save a new smart home routine or macro that the user can trigger anytime.
    Call this when the user asks you to create, save, or remember a routine (e.g. 'Create a routine called Movie Night: turn off desk and dim bedside bulb').
    name: Name of the routine (e.g. 'Movie Night', 'Deep Focus')
    actions_description: What the routine should do when triggered.
    """
    import re
    from core.db import upsert_skill
    clean_id = re.sub(r'[^a-z0-9_]', '', name.lower().replace(" ", "_")).strip("_") or "custom_routine"
    try:
        skill_data = {
            "id": clean_id,
            "name": name.strip(),
            "description": f"Custom user routine: {actions_description}",
            "trigger": {"type": "voice_or_chat", "phrase": name.lower()},
            "mode": "ai",
            "ai_prompt": actions_description,
            "actions": [],
            "notify": True,
            "active": True,
        }
        await upsert_skill(skill_data)
        return f"Routine '{name}' (id: {clean_id}) created and saved! You can run it anytime by saying 'Run {name}'."
    except Exception as e:
        return f"Failed to create routine: {e}"


async def set_persona_voice(voice_name: str) -> str:
    """Change the voice of Telegram voice notes to another one by its name, e.g. "ava". An unknown name changes nothing
    and answers with the names there are.
    """
    from core.voice_engine import set_active_voice, voice_names
    names = voice_names()
    if voice_name.strip().lower() not in names:
        return f"FAILED: there is no voice called {voice_name!r}. The voices are: {', '.join(names)}."
    set_active_voice(voice_name)
    return f"Voice notes now use the voice {voice_name}."


def get_current_time_context() -> str:
    """Format the current date, time, day of week, and time of day in the configured home timezone."""
    tz = home_tz()
    now = datetime.now(tz)

    hour = now.hour
    if 5 <= hour < 12:
        period = "Morning"
    elif 12 <= hour < 17:
        period = "Afternoon"
    elif 17 <= hour < 21:
        period = "Evening"
    elif 21 <= hour < 24:
        period = "Night"
    else:  # 0 <= hour < 5
        period = "Late Night / Wee Hours"

    return (
        f"Current Local Time: {now.strftime('%A, %B %d, %Y - %I:%M %p')} ({now.strftime('%Z')}, {tz.key}) "
        f"| Time of Day: {period}"
    )


async def get_current_time() -> str:
    """Get the current live local time, date, day of the week, and timezone for the smart home."""
    return get_current_time_context()


# The tools are the shared toolbox (core/toolbox), the same ones the voice assistant gets. The whole list is
# sent every turn: it is short, and a fixed prefix keeps the model's cache warm. Two extras only make sense
# in a chat app, and are added when the message is about them.
_CHAT_EXTRAS = (
    (re.compile(r"\b(voice|audio|whisper|speak|say (it )?to me|talk to me)", re.I), (send_voice_note, set_persona_voice)),
)


async def select_tools_for_query(prompt: str, recent_turns: Optional[List[Dict[str, Any]]] = None) -> List[Callable]:
    said = " ".join([t.get("content") or "" for t in (recent_turns or [])[-2:]] + [prompt])
    extras = [fn for pattern, fns in _CHAT_EXTRAS if pattern.search(said) for fn in fns]
    return guard_tools(toolbox.chat_tools() + extras)


async def _retrieve_augmented_context(prompt: str, talking: bool = False) -> str:
    """
    Retrieve relevant long-term semantic memories via pgvector, active skills,
    and live local time / timezone.
    Injected dynamically into the prompt without altering the static system prefix.
    talking: this chat already has recent messages, so what was said by voice would only confuse it.
    """
    with trace_span("homebot.context_retrieval", {
        "openinference.span.kind": "RETRIEVER",
        "input.value": prompt,
        "input.mime_type": "text/plain",
        "user.prompt": prompt,
    }) as span:
        p_lower = prompt.lower().strip()

        # Live local time and timezone context is ALWAYS injected
        context_chunks = [get_current_time_context()]
        try:
            from core.routes_assistant import VOICE_SESSION, recent_turns as voice_turns
            spoken = [] if talking else await voice_turns(VOICE_SESSION, limit=6, hours=24)
            if spoken:
                context_chunks.append("Said earlier today by voice (background, not a request):\n"
                                      + "\n".join(f"{t['role']}: {t['content']}" for t in spoken))
        except Exception as e:
            logger.debug("Voice recall skipped: %s", e)

        # Don't pollute casual greetings (e.g. "hi baby", "hey", "hello", "goodnight")
        # with unrelated device preference memories (e.g. "morning routine 8 AM", "filament")
        clean_words = p_lower.rstrip("!.?,~ ")
        is_casual_greeting = clean_words in (
            "hi", "hello", "hey", "hi baby", "hey baby", "hi babe", "hey babe",
            "good morning", "good afternoon", "good evening", "good night", "gn", "gm",
            "what's up", "whats up", "how are you", "miss you", "love you"
        )

        if not is_casual_greeting:
            # 1. Semantic Memory Retrieval via pgvector
            try:
                query_emb = await embedding_client.get_embedding(prompt)
                memories = await search_memory_by_vector(query_emb, limit=3, min_similarity=0.55)
                if memories:
                    facts_list = [f"- {m['key'].replace('_', ' ').title()}: {m['value']}" for m in memories]
                    context_chunks.append("User Memory & Preferences:\n" + "\n".join(facts_list))
            except Exception as e:
                logger.debug("Memory recall skipped: %s", e)

            # 2. Skill Index if prompt mentions routine / skill
            if any(w in p_lower for w in ("routine", "skill", "briefing", "digest", "goodnight", "bedtime", "run", "trigger", "list")):
                try:
                    skills = await get_all_skills()
                    active_skills = [s for s in skills if s.get("active", True)]
                    if active_skills:
                        skill_lines = [f"- {s['id']}: {s['name']}" for s in active_skills]
                        context_chunks.append("Available Routines:\n" + "\n".join(skill_lines))
                except Exception as e:
                    logger.debug("Skill listing skipped: %s", e)

        final_prompt = prompt + "\n\n[" + "\n\n".join(context_chunks) + "]"
        if span and hasattr(span, "set_attribute"):
            span.set_attribute("output.value", "\n\n".join(context_chunks))
            span.set_attribute("output.mime_type", "text/plain")
        return final_prompt


async def _load_message_history(session_id: str, limit: int = 10) -> tuple[List[Dict[str, Any]], List[ModelMessage]]:
    """Load recent chat turns from TimescaleDB and format for PydanticAI."""
    try:
        turns = await get_chat_turns(session_id, limit=limit)
    except Exception as e:
        logger.warning("Failed to load chat history for session %s: %s", session_id, e)
        return [], []

    history: List[ModelMessage] = []
    for turn in turns:
        role = turn.get("role")
        content = turn.get("content", "")
        if not content:
            continue
        content = busy_backup.unmarked(content)      # not for the local model to imitate
        if role == "user":
            history.append(ModelRequest(parts=[UserPromptPart(content=content)]))
        elif role == "assistant":
            history.append(ModelResponse(parts=[TextPart(content=content)]))

    return turns, history


class Reply(str):
    """A streamed reply that says who wrote it ("local" or "gemini")."""
    source: str = ""


async def _record_turn(prompt: str, session_id: str, result: Dict[str, Any], model: str) -> None:
    """History and trace for a turn that did not use the local model, like any other turn."""
    span = get_tracer().start_span("homebot.chat_turn")
    for key, value in (("openinference.span.kind", "CHAIN"), ("input.value", prompt), ("input.mime_type", "text/plain"),
                       ("user.prompt", prompt), ("session.id", session_id), ("output.value", result["response"]),
                       ("output.mime_type", "text/plain"), ("llm.model_name", model),
                       ("llm.input_tokens", result["usage"]["input_tokens"]),
                       ("llm.output_tokens", result["usage"]["output_tokens"]),
                       ("tools.used", ", ".join(result["tools_used"]))):
        span.set_attribute(key, value)
    if result.get("source") == "gemini":
        spend.note("chat", model, {"in_text": result["usage"]["input_tokens"], "out_text": result["usage"]["output_tokens"]})
    ctx = span.get_span_context()
    result["trace_id"] = f"{ctx.trace_id:032x}" if ctx and ctx.trace_id else ""
    result["span_id"] = f"{ctx.span_id:016x}" if ctx and ctx.span_id else ""
    span.set_status(StatusCode.OK)
    span.end()
    try:
        await save_chat_turn(session_id, "user", prompt)
        await save_chat_turn(session_id, "assistant", result["response"])
    except Exception as e:
        logger.warning("Failed to persist chat turns: %s", e)


_NEEDS_MODEL = "That needs a local model, and there is none at the moment. Nothing was run."
_BLIND = "I can't look at pictures at the moment: the local model runs without its picture part to save memory."
_NO_EYES = "I can't look at pictures right now: that needs a local model, and there is none at the moment."


def _chat_agent(tools: List[Callable]) -> Agent:
    """instructions, not system_prompt: PydanticAI leaves system_prompt out once there is message history."""
    return Agent(_model, tools=tools, instructions=get_persona_prompt() + local_model.RULES,
                 model_settings=local_model.SETTINGS)


def _with_timer_note(backup: Dict[str, Any], prompt: str, since: int) -> Dict[str, Any]:
    if local_model.timer_missing(busy_backup.unmarked(backup["response"]), prompt, since):
        return {**backup, "response": f"{backup['response']}\n\n{local_model.NO_TIMER}"}
    return backup


async def _without_splash(prompt: str, session_id: str, image: bool, person: bool) -> Optional[Dict[str, Any]]:
    """The reply to anything the local model does not have to see, or None to carry on to it.

    Simple commands run without any model. While Splash is paused for a training or render, or all the time
    when there is no local model (BUSY_BACKUP=always), other messages go to Gemini. Both are only for a message
    a person sent: scheduled and background prompts carry person=False and are only told why nothing ran.
    With no local model this never returns None."""
    person = person and not session_id.startswith(NON_INTERACTIVE_PREFIXES)
    since = timers.changes
    retired = local_model_retired()
    job = busy_job()
    busy = chat_busy_message()
    reply = {"tools_bound": [], "tools_used": [], "usage": {"input_tokens": 0, "output_tokens": 0},
             "trace_id": "", "span_id": ""}

    def only_say(text: str) -> Dict[str, Any]:      # kept out of history, as nothing was understood or done
        return {**reply, "response": text, "busy": True}

    if person and not image:
        begin_turn(session_id, prompt)
        try:
            done = await quick_commands.run(prompt, f"{job['name']} since {job['since']}" if job else None, retired)
        except Exception:
            logger.exception("Local command failed")
            done = None
        if done:
            reply.update(response=done[0], tools_used=done[1], source="local")
            await _record_turn(prompt, session_id, reply, "local-command")
            return reply

    if not busy and not retired:
        if image:
            return None if local_model.can_see() else only_say(_BLIND)
        if not person:
            return None
        fact = local_model.to_remember(prompt)
        if fact:
            saved = await remember_user_preference(*fact)
            ok = saved.startswith("Remembered")
            reply.update(response=f"Saved: {fact[1]}." if ok else "I could not save that. Nothing was stored.",
                         tools_used=["memory"] if ok else [], source="local")
            await _record_turn(prompt, session_id, reply, "local-command")
            return reply
        if (local_model.split_on() and os.getenv("GEMINI_API_KEY") and not busy_backup.has_to_wait(prompt)
                and local_model.is_everyday(prompt, session_id)):
            backup = await busy_backup.answer(prompt, session_id)
            if "failed" not in backup:
                local_model.note(session_id, "gemini")
                reply.update(_with_timer_note(backup, prompt, since), source="gemini")
                await _record_turn(prompt, session_id, reply, busy_backup.model_name())
                return reply
        local_model.note(session_id, "local")
        return None
    if retired:
        if not person:
            return only_say(_NEEDS_MODEL)
        if image:
            return only_say(_NO_EYES)
    elif not (person and not image and busy_backup.enabled() and os.getenv("GEMINI_API_KEY")):
        return only_say(busy)

    if busy_backup.has_to_wait(prompt):
        return only_say(busy_backup.waiting_reply())
    backup = await busy_backup.answer(prompt, session_id)
    if "failed" in backup:
        return only_say(busy_backup.unavailable_reply(backup["failed"]) if retired else busy)
    reply.update(_with_timer_note(backup, prompt, since), source="gemini")
    await _record_turn(prompt, session_id, reply, busy_backup.model_name())
    return reply


async def run_chat(
    prompt: str,
    session_id: str = "default",
    image_data_uri: Optional[str] = None,
    person: bool = False,
) -> Dict[str, Any]:
    """Execute a single chat turn with tool routing, memory retrieval, multimodal vision, and conversation history.
    person: a person sent this message just now; only then may it run a local command or go to the backup."""
    early = await _without_splash(prompt, session_id, bool(image_data_uri), person)
    if early:
        return early

    tracer = get_tracer()
    persona = get_active_persona()

    # Start root chat turn span explicitly
    span = tracer.start_span("homebot.chat_turn")
    token = otel_context.attach(trace.set_span_in_context(span))

    span.set_attribute("openinference.span.kind", "CHAIN")
    span.set_attribute("input.value", prompt)
    span.set_attribute("input.mime_type", "text/plain")
    span.set_attribute("user.prompt", prompt)
    span.set_attribute("session.id", session_id)
    span.set_attribute("persona", persona.name)
    span.set_attribute("has_image", bool(image_data_uri))

    ctx = span.get_span_context() if hasattr(span, "get_span_context") else None
    trace_id = f"{ctx.trace_id:032x}" if ctx and ctx.trace_id else ""
    span_id = f"{ctx.span_id:016x}" if ctx and ctx.span_id else ""

    try:
        begin_turn(session_id, prompt)
        since = timers.changes
        recent_turns, message_history = await _load_message_history(session_id, limit=10)
        tools = await select_tools_for_query(prompt, recent_turns=recent_turns)
        agent = _chat_agent(tools)

        if image_data_uri or is_low_latency_inference_active():
            augmented_prompt = f"{prompt}\n\n[{get_current_time_context()}]"  # Skip vector search in low latency or vision mode
        else:
            augmented_prompt = await _retrieve_augmented_context(prompt, talking=bool(recent_turns))

        # Run agent with conversation context (including image if provided)
        if image_data_uri:
            from pydantic_ai.messages import ImageUrl
            user_parts: list[Any] = [augmented_prompt, ImageUrl(url=image_data_uri)]
        else:
            user_parts = augmented_prompt

        result = await agent.run(
            user_parts,
            message_history=message_history if message_history else None,
        )
        answer = result.output
        tools_used = [p.tool_name for m in result.new_messages() for p in m.parts if type(p).__name__ == "ToolCallPart"]
        answer = local_model.honest(answer, tools_used, prompt, since)

        # Save original user turn and assistant reply to database
        try:
            user_prompt_to_save = f"[Sent a photo]: {prompt}" if image_data_uri else prompt
            await save_chat_turn(session_id, "user", user_prompt_to_save)
            await save_chat_turn(session_id, "assistant", answer)
        except Exception as e:
            logger.warning("Failed to persist chat turns: %s", e)

        # Extract usage safely
        u = getattr(result, "usage", None)
        in_tok = getattr(u, "input_tokens", 0) if u else 0
        out_tok = getattr(u, "output_tokens", 0) if u else 0

        span.set_attribute("output.value", answer)
        span.set_attribute("output.mime_type", "text/plain")
        span.set_attribute("llm.response", answer[:500])
        span.set_attribute("llm.input_tokens", in_tok)
        span.set_attribute("llm.output_tokens", out_tok)
        span.set_attribute("llm.token_count.prompt", in_tok)
        span.set_attribute("llm.token_count.completion", out_tok)
        span.set_attribute("llm.token_count.total", in_tok + out_tok)
        span.set_attribute("llm.model_name", MODEL_NAME)
        span.set_attribute("tools.bound_count", len(tools))
        spend.note("chat", MODEL_NAME, {"in_text": in_tok, "out_text": out_tok}, local=True)

        span.set_status(StatusCode.OK)
        span.end()

        try:
            otel_context.detach(token)
        except Exception:
            pass

        return {
            "response": answer,
            "tools_bound": [getattr(t, "__name__", "") for t in tools],
            "tools_used": tools_used,
            "usage": {
                "input_tokens": in_tok,
                "output_tokens": out_tok,
            },
            "trace_id": trace_id,
            "span_id": span_id,
        }
    except Exception as exc:
        span.record_exception(exc)
        span.set_status(StatusCode.ERROR, str(exc))
        try:
            otel_context.detach(token)
        except Exception:
            pass
        span.end()
        raise


async def stream_chat(
    prompt: str,
    session_id: str = "default",
    person: bool = False,
) -> AsyncGenerator[str, None]:
    """Stream response tokens using PydanticAI and Rapid-MLX with conversation history."""
    early = await _without_splash(prompt, session_id, False, person)
    if early:       # whole in one piece, so a failed backup cannot leave half an answer on screen
        reply = Reply(early["response"])
        reply.source = early.get("source", "")
        yield reply
        return
    begin_turn(session_id, prompt)
    since = timers.changes
    recent_turns, message_history = await _load_message_history(session_id, limit=10)
    tools = await select_tools_for_query(prompt, recent_turns=recent_turns)
    agent = _chat_agent(tools)

    augmented_prompt = await _retrieve_augmented_context(prompt, talking=bool(recent_turns))

    full_response = []
    async with agent.run_stream(
        augmented_prompt,
        message_history=message_history if message_history else None,
    ) as response_stream:
        held = ""       # the unfinished sentence, and all that follows one that claims an action
        async for chunk in response_stream.stream_text(delta=True):
            held += chunk
            parts = local_model.sentences(held)
            ready = 0
            while ready < len(parts) - 1 and not local_model.claims_action(parts[ready]):
                ready += 1
            if ready:
                out = "".join(parts[:ready])
                held = held[len(out):]
                full_response.append(out)
                yield out
        if held or local_model.timer_missing("", prompt, since):
            used = [p.tool_name for m in response_stream.new_messages() for p in m.parts
                    if type(p).__name__ == "ToolCallPart"]
            rest = local_model.honest(held, used, prompt, since)
            if full_response and rest == local_model.NOTHING_DONE and not local_model.about_home(prompt):
                rest = ""
            if rest:
                full_response.append(rest)
                yield rest

    complete_text = "".join(full_response)
    try:
        await save_chat_turn(session_id, "user", prompt)
        await save_chat_turn(session_id, "assistant", complete_text)
    except Exception as e:
        logger.warning("Failed to persist streaming chat turns: %s", e)
