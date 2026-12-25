"""
HomeBot Local Telegram Bot Integration
Runs alongside the FastAPI core server on Apple Silicon.
Directly invokes PydanticAI Agent and LAN plugins without external dependencies.

Features:
  - Voice-to-Voice: Local Whisper CLI STT (~180ms on M4 Metal) + a spoken reply.
  - Persona Switcher (/persona): Runtime switching between modular assistant personas.
  - Interactive Device Hub (/devices): 2-row live inline buttons for plugs, lights, and air purifier.
  - Next.js WebApp (/dashboard): Direct launcher for the cyber-yellow dashboard on port 3001.
  - Autonomous Routines (/plan): Contextual schedule generation with [▶️ Execute], [⏰ Postpone], [❌ Dismiss].
  - Turbo Boost (/boost): Hardware workstation max-out, low-latency LLM.
"""

from __future__ import annotations

import os
from pathlib import Path
import logging
import asyncio
import base64
import html
import re
import tempfile
from typing import Optional, List, Dict, Any
from dotenv import load_dotenv

# Load local environment configuration
_root = Path(__file__).resolve().parent.parent
_env_file = _root / ".env"
if _env_file.is_file():
    load_dotenv(_env_file, override=False)

from telegram import (
    Update,
    BotCommand,
    ReplyKeyboardRemove,
    InlineKeyboardMarkup,
    InlineKeyboardButton,
    WebAppInfo,
)
from telegram.constants import ParseMode, ChatAction
from telegram.ext import (
    Application,
    CommandHandler,
    MessageHandler,
    CallbackQueryHandler,
    ContextTypes,
    filters,
)

from core.agent import run_chat
from core import busy_backup, local_model, protected, roles
from core.heavy_state import chat_busy_message, local_model_retired
from core.state_bus import state_bus
from core.stt import SttError, transcribe_file, whisper_model
from core.db import get_db_pool
from core.personas import (
    get_home_config,
    get_active_persona,
    set_active_persona,
    list_personas,
)
from core.plugin_manager import plugin_manager
from core.turbo_boost import apply_turbo_boost, get_boost_state
from core.voice_engine import generate_and_send_voice_note

logger = logging.getLogger("homebot.telegram")

# Config Resolution
def get_telegram_config() -> tuple[Optional[str], List[int]]:
    """
    Resolve Telegram Bot Token and Allowed User IDs in priority:
    1. Environment variables: TELEGRAM_BOT_TOKEN, TELEGRAM_ALLOWED_USERS
    2. config/plugins.yaml: telegram.bot_token, telegram.allowed_users
    """
    token = os.getenv("TELEGRAM_BOT_TOKEN")
    allowed_raw = os.getenv("TELEGRAM_ALLOWED_USERS", "")
    allowed_ids = [
        int(uid.strip())
        for uid in allowed_raw.split(",")
        if uid.strip().isdigit()
    ]

    if not token or not allowed_ids:
        cfg_path = Path(__file__).resolve().parent.parent / "config" / "plugins.yaml"
        if cfg_path.is_file():
            try:
                import yaml
                with open(cfg_path, "r", encoding="utf-8") as f:
                    cfg = yaml.safe_load(f) or {}
                tg_cfg = cfg.get("telegram") or {}
                if not token and tg_cfg.get("bot_token"):
                    token = str(tg_cfg["bot_token"]).strip()
                if not allowed_ids and tg_cfg.get("allowed_users"):
                    users = tg_cfg["allowed_users"]
                    if isinstance(users, list):
                        allowed_ids = [int(u) for u in users if str(u).isdigit()]
                    elif isinstance(users, (int, str)):
                        allowed_ids = [int(u.strip()) for u in str(users).split(",") if u.strip().isdigit()]
            except Exception as e:
                logger.warning("Error reading config/plugins.yaml for telegram config: %s", e)

    return token, allowed_ids

TELEGRAM_BOT_TOKEN, ALLOWED_USER_IDS = get_telegram_config()

DASHBOARD_URL = os.getenv("DASHBOARD_URL", "http://localhost:3001")

_app: Optional[Application] = None
REPLY_KEYBOARD_REMOVE = ReplyKeyboardRemove()
MAIN_REPLY_KEYBOARD = REPLY_KEYBOARD_REMOVE


def markdown_to_telegram_html(text: str) -> str:
    """
    Safely convert standard markdown from LLM output to Telegram-compatible HTML.
    Prevents errors caused by unescaped chars, markdown underscores in snake_case, etc.,
    while preserving any valid Telegram HTML tags already present in the input.
    """
    if not text:
        return ""

    # 1. Extract and protect code blocks: ```lang ... ```
    code_blocks = []

    def _save_code_block(match):
        idx = len(code_blocks)
        lang = match.group(1) or ""
        code = match.group(2)
        escaped_code = html.escape(code.strip("\n"), quote=False)
        if lang:
            tag = f'<pre><code class="language-{html.escape(lang)}">{escaped_code}</code></pre>'
        else:
            tag = f'<pre><code>{escaped_code}</code></pre>'
        code_blocks.append(tag)
        return f"\x00CB_{idx}\x00"

    text = re.sub(r'```([a-zA-Z0-9_\-+]*)\n?(.*?)```', _save_code_block, text, flags=re.DOTALL)

    # 2. Extract and protect inline code: `...`
    inline_codes = []

    def _save_inline_code(match):
        idx = len(inline_codes)
        code = match.group(1)
        escaped = html.escape(code, quote=False)
        inline_codes.append(f'<code>{escaped}</code>')
        return f"\x00IC_{idx}\x00"

    text = re.sub(r'`([^`\n]+)`', _save_inline_code, text)

    # 3. Extract and protect valid Telegram HTML tags already present in text
    html_tags = []

    def _save_html_tag(match):
        idx = len(html_tags)
        html_tags.append(match.group(0))
        return f"\x00HT_{idx}\x00"

    valid_tags_pattern = (
        r'</?(?:b|strong|i|em|u|ins|s|strike|del|tg-spoiler|code|pre)\b[^>]*>'
        r'|<a\s+href=[\"\'][^\"\']+[\"\'][^>]*>|</a>'
    )
    text = re.sub(valid_tags_pattern, _save_html_tag, text, flags=re.IGNORECASE)

    # 4. Escape remaining raw HTML (<, >, &)
    text = html.escape(text, quote=False)

    # 5. Convert markdown formatting to HTML tags
    text = re.sub(r'^(#{1,6})\s+(.+)$', r'<b>\2</b>', text, flags=re.MULTILINE)
    text = re.sub(r'\*\*(.+?)\*\*', r'<b>\1</b>', text, flags=re.DOTALL)
    text = re.sub(r'__(.+?)__', r'<b>\1</b>', text, flags=re.DOTALL)
    text = re.sub(r'~~(.+?)~~', r'<s>\1</s>', text, flags=re.DOTALL)
    text = re.sub(r'(?<!\*)\*([^*\n]+?)\*(?!\*)', r'<i>\1</i>', text)
    text = re.sub(r'(?<=\s)_(.+?)_(?=\s|[.,!?:;]|$)', r'<i>\1</i>', text)
    text = re.sub(r'\[([^\]]+)\]\((https?://[^\s)]+)\)', r'<a href="\2">\1</a>', text)
    text = re.sub(r'^[ \t]*[-*]\s+', '• ', text, flags=re.MULTILINE)

    # 6. Restore protected HTML tags, inline code, and code blocks
    for idx, tag in enumerate(html_tags):
        text = text.replace(f"\x00HT_{idx}\x00", tag)
    for idx, tag in enumerate(inline_codes):
        text = text.replace(f"\x00IC_{idx}\x00", tag)
    for idx, tag in enumerate(code_blocks):
        text = text.replace(f"\x00CB_{idx}\x00", tag)

    return text


def _is_authorized(user_id: Optional[int]) -> bool:
    global ALLOWED_USER_IDS
    if not user_id:
        return False
    if not ALLOWED_USER_IDS:
        return True
    if user_id in ALLOWED_USER_IDS:
        return True
    # Re-check config in case it was updated live in .env or plugins.yaml
    _, fresh_allowed = get_telegram_config()
    if fresh_allowed:
        ALLOWED_USER_IDS = fresh_allowed
        if user_id in ALLOWED_USER_IDS:
            return True
    logger.warning("Unauthorized access attempt by Telegram user_id=%s (allowed: %s)", user_id, ALLOWED_USER_IDS)
    return False


class TypingContext:
    """Repeatedly sends typing action every 4 seconds while awaiting model inference."""

    def __init__(self, bot, chat_id: int):
        self.bot = bot
        self.chat_id = chat_id
        self._running = False
        self._task: Optional[asyncio.Task] = None

    async def _loop(self):
        while self._running:
            try:
                await self.bot.send_chat_action(chat_id=self.chat_id, action=ChatAction.TYPING)
            except Exception:
                pass
            await asyncio.sleep(4.0)

    async def __aenter__(self):
        self._running = True
        self._task = asyncio.create_task(self._loop())
        return self

    async def __aexit__(self, exc_type, exc_val, exc_tb):
        self._running = False
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass


def _locked_button(eid: str) -> str:
    return f"tg_toggle_{roles.slug(eid)}"[:60]      # Telegram allows 64 bytes


def _hub_light() -> str:
    return roles.get("bedside_light") or roles.get("main_light")


def _build_devices_keyboard() -> InlineKeyboardMarkup:
    """Build dynamic 2-row interactive inline keyboard with live status badges."""
    states = state_bus.get_all_states()
    badge = lambda eid: "🟢 ON" if str((states.get(eid) or {}).get("state", "off")).lower() == "on" else "⚪ OFF"

    locked = [InlineKeyboardButton(f"🔒 {roles.title(eid)}: {badge(eid)}", callback_data=_locked_button(eid)) for eid in protected.plugs() or ()]
    light, purifier = _hub_light(), roles.get("air_purifier")
    toggles = []
    if light:
        toggles.append(InlineKeyboardButton(f"💡 {roles.short(light).title()}: {badge(light)}", callback_data="tg_toggle_bedside"))
    if purifier:
        toggles.append(InlineKeyboardButton(f"💨 Purifier: {badge(purifier)}", callback_data="tg_toggle_purifier"))

    keyboard = [
        *(locked[i:i + 2] for i in range(0, len(locked), 2)),
        *([toggles] if toggles else []),
        [
            InlineKeyboardButton("🔄 Refresh Status", callback_data="tg_devices_refresh"),
            InlineKeyboardButton("🚀 Turbo Boost", callback_data="tg_quick_boost"),
        ],
    ]
    return InlineKeyboardMarkup(keyboard)


# --- Command Handlers ---

async def cmd_start(update: Update, context: ContextTypes.DEFAULT_TYPE):
    if not update.effective_user or not _is_authorized(update.effective_user.id):
        return

    persona = get_active_persona()
    msg = (
        f"✨ <b>HomeBot</b> — {persona.display_name}\n\n"
        f"{persona.description}\n"
        f"Model: <code>{busy_backup.label() if local_model_retired() else local_model.label()}</code>\n"
        f"Voice: <code>{persona.voice}</code>\n\n"
        "<b>Available Commands:</b>\n"
        "• <code>/status</code> — Live home metrics & sensors\n"
        "• <code>/devices</code> — Interactive device control hub\n"
        "• <code>/persona [name]</code> — Persona switcher\n"
        "• <code>/boost</code> — Turbo accelerator\n"
        "• <code>/clear</code> — Reset chat history\n\n"
        "You can send me text, a voice note or a picture to look at."
    )
    if update.message:
        await update.message.reply_text(msg, parse_mode=ParseMode.HTML, reply_markup=REPLY_KEYBOARD_REMOVE)


async def cmd_help(update: Update, context: ContextTypes.DEFAULT_TYPE):
    if not update.effective_user or not _is_authorized(update.effective_user.id):
        return
    await cmd_start(update, context)


async def cmd_status(update: Update, context: ContextTypes.DEFAULT_TYPE):
    if not update.effective_user or not _is_authorized(update.effective_user.id):
        return

    states = state_bus.get_all_states()
    def said(eid: str, missing: str = "--") -> str:
        return html.escape(str((states.get(eid) or {}).get("state", missing)))

    home = get_home_config()
    lines = []
    temp, hum = home.get_entity("room_temperature"), home.get_entity("room_humidity")
    if temp or hum:
        lines.append(f"🌡️ <b>{html.escape(home.room)}:</b> " + " | ".join(filter(None, (temp and f"{said(temp)}°C", hum and f"{said(hum)}% RH"))))
    purifier = roles.get("air_purifier")
    if purifier:
        lines.append(f"💨 <b>Air Quality:</b> {said(home.get_entity('air_purifier_pm25'))} PM2.5 (Purifier: <code>{said(purifier, 'off')}</code>)")
    plugs = [f"<b>{html.escape(roles.title(eid))}:</b> <code>{said(eid, 'off')}</code>"
             + (f" ({said(home.get_entity('workstation_power'), '0')}W)" if eid == home.get_entity("workstation_switch") else "")
             for eid in dict.fromkeys((*(protected.plugs() or ()), *roles.energy_plugs()))]
    if plugs:
        lines.append("⚡ " + " | ".join(plugs))
    printer_state_obj = states.get(home.get_entity("printer_status"), {})
    printer_state = str(printer_state_obj.get("attributes", {}).get("gcode_state", printer_state_obj.get("state", "offline")))
    printer_prog = states.get(home.get_entity("printer_progress"), {}).get("state")
    printer_job = printer_state_obj.get("attributes", {}).get("subtask_name")
    if printer_state.lower() in ("running", "pause", "prepare") and printer_prog is not None:
        printer_str = f"<code>{html.escape(printer_state.upper())}</code> ({printer_prog}%)"
        if printer_job:
            printer_str += f" — <i>{html.escape(printer_job)}</i>"
    else:
        printer_str = f"<code>{html.escape(printer_state)}</code>"
    if printer_state_obj:
        lines.append(f"🖨️ <b>3D Printer:</b> {printer_str}")
    if "sensor.deco_connected_clients" in states:
        lines.append(f"📶 <b>Network Mesh:</b> {said('sensor.deco_connected_clients')} active clients")

    msg = "🏠 <b>Home Telemetry</b>\n\n" + ("\n".join(lines) or "No devices are set up yet.")
    if update.message:
        await update.message.reply_text(msg, parse_mode=ParseMode.HTML, reply_markup=REPLY_KEYBOARD_REMOVE)


async def cmd_devices(update: Update, context: ContextTypes.DEFAULT_TYPE):
    """Interactive inline device control hub."""
    if not update.effective_user or not _is_authorized(update.effective_user.id):
        return

    kb = _build_devices_keyboard()
    msg = (
        "🎛️ <b>Interactive Device Hub</b>\n\n"
        "Tap any button below to toggle appliances directly over LAN:"
    )
    if update.message:
        await update.message.reply_text(msg, parse_mode=ParseMode.HTML, reply_markup=kb)


async def cmd_boost(update: Update, context: ContextTypes.DEFAULT_TYPE):
    """Turbo boost for workstation hardware and low-latency inference."""
    if not update.effective_user or not _is_authorized(update.effective_user.id):
        return

    args = context.args or []
    mode = args[0] if args else "status"
    res = await apply_turbo_boost(mode)

    kb = InlineKeyboardMarkup([
        [
            InlineKeyboardButton("🚀 Workstation", callback_data="tg_boost_workstation"),
        ],
        [
            InlineKeyboardButton("⚡ Fast LLM", callback_data="tg_boost_inference"),
            InlineKeyboardButton("🌿 Eco / Normal", callback_data="tg_boost_off"),
        ],
    ])
    if update.message:
        await update.message.reply_text(res["summary"], parse_mode=ParseMode.HTML, reply_markup=kb)


async def cmd_clear(update: Update, context: ContextTypes.DEFAULT_TYPE):
    if not update.effective_user or not _is_authorized(update.effective_user.id):
        return

    chat_id = update.effective_chat.id if update.effective_chat else 0
    session_id = f"telegram-{chat_id}"

    try:
        pool = await get_db_pool()
        async with pool.connection() as conn:
            await conn.execute("DELETE FROM chat_messages WHERE session_id = %s", (session_id,))
    except Exception as e:
        logger.warning("Failed to clear chat messages for %s: %s", session_id, e)
    busy_backup.forget(session_id)

    persona = get_active_persona()
    if update.message:
        await update.message.reply_text(
            f"✨ Conversation history cleared. {persona.greeting}",
            parse_mode=ParseMode.HTML,
            reply_markup=REPLY_KEYBOARD_REMOVE,
        )


async def cmd_persona(update: Update, context: ContextTypes.DEFAULT_TYPE):
    """Switch active persona or show interactive persona picker."""
    if not update.effective_user or not _is_authorized(update.effective_user.id):
        return

    args = context.args or []
    if args:
        target_name = args[0].strip().lower()
        try:
            p = set_active_persona(target_name)
            msg = (
                f"✨ <b>{p.display_name} is now active!</b>\n\n"
                f"{p.greeting}\n\n"
                f"<i>Voice: <code>{p.voice}</code></i>"
            )
            if update.message:
                await update.message.reply_text(msg, parse_mode=ParseMode.HTML, reply_markup=REPLY_KEYBOARD_REMOVE)
            return
        except Exception as e:
            if update.message:
                await update.message.reply_text(f"❌ Could not switch to persona '{target_name}': {e}")
            return

    # No argument provided: display interactive picker
    active = get_active_persona()
    personas = list_personas()
    buttons = []
    row = []
    for p in personas:
        badge = " ✅" if p.name == active.name else ""
        row.append(InlineKeyboardButton(f"{p.display_name}{badge}", callback_data=f"switch_persona_{p.name}"))
        if len(row) == 2:
            buttons.append(row)
            row = []
    if row:
        buttons.append(row)

    kb = InlineKeyboardMarkup(buttons)
    msg = (
        "🎭 <b>Persona Switcher</b>\n\n"
        f"<b>Currently Active:</b> {active.display_name}\n"
        f"<b>Voice:</b> <code>{active.voice}</code>\n\n"
        "Tap a persona below to switch seamlessly:"
    )
    if update.message:
        await update.message.reply_text(msg, parse_mode=ParseMode.HTML, reply_markup=kb)


async def cmd_traces(update: Update, context: ContextTypes.DEFAULT_TYPE):
    """View Arize Phoenix observability traces."""
    if not update.effective_user or not _is_authorized(update.effective_user.id):
        return

    phoenix_url = os.getenv("TRACES_URL", "").strip()
    lines = [
        "🧠 <b>HomeBot Observability & Telemetry Hub</b>\n",
        "• <b>Engine:</b> Arize Phoenix (OTLP native on Apple Silicon)",
    ]
    if phoenix_url:
        lines.append(f"• <b>Dashboard:</b> <code>{html.escape(phoenix_url)}</code>")
    lines += [
        "• <b>Tracing:</b> PydanticAI LLM, Tool Executions, Context Retrieval",
    ]
    kb = None
    if phoenix_url:
        lines.append(f'\n🔗 <a href="{html.escape(phoenix_url, quote=True)}">Open Phoenix Traces UI</a>')
        kb = InlineKeyboardMarkup([[InlineKeyboardButton("🌐 Open Phoenix Traces UI", url=phoenix_url)]])
    else:
        lines.append("\nSet <code>TRACES_URL</code> in .env to add a link to the Phoenix UI.")
    if update.message:
        await update.message.reply_text("\n".join(lines), parse_mode=ParseMode.HTML, reply_markup=kb)


# --- Inbound Message Handlers ---

async def handle_text(update: Update, context: ContextTypes.DEFAULT_TYPE):
    if not update.effective_user or not _is_authorized(update.effective_user.id):
        return
    if not update.message or not update.message.text:
        return

    user_text = update.message.text.strip()
    chat_id = update.effective_chat.id if update.effective_chat else 0
    session_id = f"telegram-{chat_id}"

    logger.info("Telegram message from %s (%s): %s", update.effective_user.first_name, chat_id, user_text)

    # Text shortcuts
    if user_text in ("🏠 Home Status", "Home Status"):
        await cmd_status(update, context)
        return

    async with TypingContext(context.bot, chat_id):
        try:
            result = await run_chat(user_text, session_id=session_id, person=True)
            reply = result.get("response", "No response generated.")
        except Exception as e:
            logger.error("Error running chat for Telegram: %s", e, exc_info=True)
            reply = f"⚠️ An error occurred: {e}"

    chunks = [reply[i : i + 3900] for i in range(0, len(reply), 3900)] or [reply]
    for chunk in chunks:
        formatted = markdown_to_telegram_html(chunk)
        try:
            await update.message.reply_text(formatted, parse_mode=ParseMode.HTML, reply_markup=REPLY_KEYBOARD_REMOVE)
        except Exception as e:
            logger.warning("Telegram HTML parse failed (%s); falling back to plain text", e)
            await update.message.reply_text(chunk, parse_mode=None, reply_markup=REPLY_KEYBOARD_REMOVE)


async def handle_photo(update: Update, context: ContextTypes.DEFAULT_TYPE):
    """Multimodal vision: Inbound photos inspected via host Qwen3.5-9B Vision."""
    if not update.effective_user or not _is_authorized(update.effective_user.id):
        return
    if not update.message or not update.message.photo:
        return

    chat_id = update.effective_chat.id if update.effective_chat else 0
    session_id = f"telegram-{chat_id}"

    photo = update.message.photo[-1]
    caption = update.message.caption or "What is in this picture?"

    logger.info("Telegram photo received from %s (%s): caption='%s'", update.effective_user.first_name, chat_id, caption)

    async with TypingContext(context.bot, chat_id):
        try:
            tg_file = await photo.get_file()
            photo_bytes = await tg_file.download_as_bytearray()
            b64_img = base64.b64encode(photo_bytes).decode("utf-8")
            image_data_uri = f"data:image/jpeg;base64,{b64_img}"

            result = await run_chat(caption, session_id=session_id, image_data_uri=image_data_uri, person=True)
            reply = result.get("response", "No response generated.")
        except Exception as e:
            logger.error("Error processing photo for Telegram: %s", e, exc_info=True)
            reply = f"⚠️ I had trouble opening that picture: {e}"

    chunks = [reply[i : i + 3900] for i in range(0, len(reply), 3900)] or [reply]
    for chunk in chunks:
        formatted = markdown_to_telegram_html(chunk)
        try:
            await update.message.reply_text(formatted, parse_mode=ParseMode.HTML, reply_markup=REPLY_KEYBOARD_REMOVE)
        except Exception as e:
            logger.warning("Telegram HTML parse failed (%s); falling back to plain text", e)
            await update.message.reply_text(chunk, parse_mode=None, reply_markup=REPLY_KEYBOARD_REMOVE)


def _small_stt_model() -> bool:
    """Whether transcribing is cheap enough to do during a training or render (base.en is about 150 MB)."""
    path = whisper_model()
    try:
        return bool(path) and os.path.getsize(path) < 1_000_000_000
    except OSError:
        return False


async def handle_voice(update: Update, context: ContextTypes.DEFAULT_TYPE):
    """
    Local Voice-to-Voice in Telegram:
    1. Downloads .oga voice note.
    2. Converts to 16kHz WAV via ffmpeg.
    3. Transcribes using /opt/homebrew/bin/whisper-cli with Metal GPU acceleration (~180ms on M4).
    4. Runs LLM chat reasoning.
    5. Sends text reply and a spoken reply to user.
    """
    if not update.effective_user or not _is_authorized(update.effective_user.id):
        return
    if not update.message or not update.message.voice:
        return

    chat_id = update.effective_chat.id if update.effective_chat else 0
    session_id = f"telegram-{chat_id}"

    logger.info("Telegram voice note received from %s (%s)", update.effective_user.first_name, chat_id)

    busy = chat_busy_message()
    if busy and not _small_stt_model():  # a big speech model would fight the training or render for memory
        await update.message.reply_text(busy, parse_mode=None, reply_markup=REPLY_KEYBOARD_REMOVE)
        return

    with tempfile.NamedTemporaryFile(suffix=".oga", delete=False) as oga_f:
        oga_path = oga_f.name

    transcribed_text = ""
    try:
        tg_voice = update.message.voice
        voice_file = await tg_voice.get_file()
        await voice_file.download_to_drive(custom_path=oga_path)

        # Local Metal-accelerated Whisper STT (shared with the dashboard assistant)
        result = await transcribe_file(oga_path)
        transcribed_text = result.text
        logger.info("Local Whisper transcription (%d ms): '%s'", result.duration_ms, transcribed_text)
    except SttError as e:
        logger.warning("Voice transcription unavailable: %s", e)
    except Exception as e:
        logger.warning("Voice transcription error: %s", e)
    finally:
        if os.path.exists(oga_path):
            try:
                os.remove(oga_path)
            except Exception:
                pass

    if not transcribed_text and (busy or local_model_retired()):    # nothing to run or send on
        await update.message.reply_text("I could not make out that voice note." if local_model_retired() else busy,
                                        parse_mode=None, reply_markup=REPLY_KEYBOARD_REMOVE)
        return
    user_query = transcribed_text if transcribed_text else "I sent you a voice note, but it could not be transcribed."

    async with TypingContext(context.bot, chat_id):
        try:
            result = await run_chat(user_query, session_id=session_id, person=True)
            reply = result.get("response", "No response generated.")
        except Exception as e:
            logger.error("Error running voice chat: %s", e)
            reply = "⚠️ I could not answer that voice note. Please try again."

    formatted = markdown_to_telegram_html(reply)
    transcript_hint = f"🎤 <i>\"{html.escape(transcribed_text)}\"</i>\n\n" if transcribed_text else ""
    full_text = transcript_hint + formatted

    try:
        await update.message.reply_text(full_text, parse_mode=ParseMode.HTML, reply_markup=REPLY_KEYBOARD_REMOVE)
    except Exception:
        await update.message.reply_text(reply, parse_mode=None, reply_markup=REPLY_KEYBOARD_REMOVE)

    if chat_busy_message():  # the spoken reply would load a voice model
        return

    # Answer with a voice note too
    try:
        asyncio.create_task(
            generate_and_send_voice_note(
                bot_token=TELEGRAM_BOT_TOKEN,
                chat_ids=[chat_id],
                text=busy_backup.unmarked(reply),
            )
        )
    except Exception as e:
        logger.warning("Failed to queue voice reply note: %s", e)


# --- Callback Query Handler ---

async def handle_callback_query(update: Update, context: ContextTypes.DEFAULT_TYPE):
    """Handle interactive inline button taps for devices, personas and boosts."""
    query = update.callback_query
    if not query or not update.effective_user or not _is_authorized(update.effective_user.id):
        return

    data = query.data or ""
    chat_id = update.effective_chat.id if update.effective_chat else 0
    session_id = f"telegram-{chat_id}"

    logger.info("Callback query received: data='%s'", data)

    # 1. Device toggles
    locked = next((eid for eid in protected.plugs() or () if data == _locked_button(eid)), None)
    if locked:
        await query.answer(f"🔒 Protected: {roles.title(locked)[:60]} powers the Home Server and must remain permanently ON!", show_alert=True)

    elif data == "tg_toggle_bedside" and _hub_light():
        await plugin_manager.execute_action(_hub_light(), "toggle")
        await query.answer(f"Toggled {roles.short(_hub_light()).title()} light!")
        await query.edit_message_reply_markup(reply_markup=_build_devices_keyboard())

    elif data == "tg_toggle_purifier" and roles.get("air_purifier"):
        await plugin_manager.execute_action(roles.get("air_purifier"), "toggle")
        await query.answer("Toggled Air Purifier!")
        await query.edit_message_reply_markup(reply_markup=_build_devices_keyboard())

    elif data == "tg_devices_refresh":
        await query.answer("Refreshed device status!")
        await query.edit_message_reply_markup(reply_markup=_build_devices_keyboard())

    # 2. Persona Switcher
    elif data.startswith("switch_persona_"):
        target_name = data.replace("switch_persona_", "").strip().lower()
        try:
            p = set_active_persona(target_name)
            await query.answer(f"Switched to {p.display_name}!", show_alert=False)
            await query.message.reply_text(
                f"✨ <b>{p.display_name} is now active!</b>\n\n{p.greeting}\n\n<i>Voice: <code>{p.voice}</code></i>",
                parse_mode=ParseMode.HTML,
                reply_markup=REPLY_KEYBOARD_REMOVE,
            )
        except Exception as e:
            logger.error("Failed to switch persona via callback: %s", e)
            await query.answer("Failed to switch persona", show_alert=True)

    # 3. Turbo Boost Controls
    elif data.startswith("tg_boost_"):
        mode = data.replace("tg_boost_", "")
        res = await apply_turbo_boost(mode)
        await query.answer(f"Boost: {mode.upper()}")
        await query.message.reply_text(res["summary"], parse_mode=ParseMode.HTML, reply_markup=REPLY_KEYBOARD_REMOVE)

    elif data == "tg_quick_boost":
        res = await apply_turbo_boost("workstation")
        await query.answer("Workstation Turbo Boost Activated!")
        await query.message.reply_text(res["summary"], parse_mode=ParseMode.HTML, reply_markup=REPLY_KEYBOARD_REMOVE)
        await query.edit_message_reply_markup(reply_markup=_build_devices_keyboard())

    else:
        await query.answer()


# --- Startup & Shutdown ---

def is_telegram_bot_running() -> bool:
    """Return True if Telegram bot application is currently running."""
    return _app is not None and getattr(_app, "running", False)


async def start_telegram_bot() -> Optional[Application]:
    """Start Telegram bot in background without blocking."""
    global _app, TELEGRAM_BOT_TOKEN, ALLOWED_USER_IDS

    # Refresh configuration in case of late environment or config file injection
    token, allowed = get_telegram_config()
    if token:
        TELEGRAM_BOT_TOKEN = token
    if allowed:
        ALLOWED_USER_IDS = allowed

    if not TELEGRAM_BOT_TOKEN:
        logger.info("No TELEGRAM_BOT_TOKEN provided; skipping Telegram bot startup.")
        return None

    try:
        logger.info("Initializing HomeBot Telegram Bot...")
        app = Application.builder().token(TELEGRAM_BOT_TOKEN).build()

        app.add_handler(CommandHandler("start", cmd_start))
        app.add_handler(CommandHandler("help", cmd_help))
        app.add_handler(CommandHandler("status", cmd_status))
        app.add_handler(CommandHandler("devices", cmd_devices))
        app.add_handler(CommandHandler("persona", cmd_persona))
        app.add_handler(CommandHandler("boost", cmd_boost))
        app.add_handler(CommandHandler("clear", cmd_clear))
        app.add_handler(CommandHandler("traces", cmd_traces))

        app.add_handler(CallbackQueryHandler(handle_callback_query))
        app.add_handler(MessageHandler(filters.PHOTO, handle_photo))
        app.add_handler(MessageHandler(filters.VOICE, handle_voice))
        app.add_handler(MessageHandler(filters.TEXT & ~filters.COMMAND, handle_text))

        for attempt in range(1, 4):
            try:
                await app.initialize()
                await app.start()
                break
            except Exception as net_err:
                if attempt == 3:
                    raise
                logger.warning("Telegram initialize attempt %d failed (%s), retrying in 2s...", attempt, net_err)
                await asyncio.sleep(2.0)

        # Register Bot Commands for Telegram autocomplete
        commands = [
            BotCommand("status", "View live home telemetry & sensor stats"),
            BotCommand("devices", "Interactive inline device control hub"),
            BotCommand("persona", "Switch active persona & voice profile"),
            BotCommand("boost", "Turbo boost hardware & inference"),
            BotCommand("traces", "Arize Phoenix live traces UI"),
            BotCommand("clear", "Reset conversation history"),
            BotCommand("help", "HomeBot instructions"),
        ]
        try:
            await app.bot.set_my_commands(commands)
        except Exception as e:
            logger.warning("Could not set bot commands in Telegram: %s", e)

        if app.updater:
            await app.updater.start_polling(drop_pending_updates=True)

        _app = app
        logger.info("HomeBot Telegram Bot is polling and active with all acceleration features.")
        return app
    except Exception as e:
        logger.error("Failed to start Telegram Bot: %s", e, exc_info=True)
        return None


async def stop_telegram_bot():
    """Gracefully stop Telegram bot."""
    global _app
    if _app:
        logger.info("Stopping HomeBot Telegram Bot...")
        try:
            if _app.updater and _app.updater.running:
                await _app.updater.stop()
            if _app.running:
                await _app.stop()
            await _app.shutdown()
        except Exception as e:
            logger.warning("Error stopping Telegram bot: %s", e)
        _app = None
        logger.info("HomeBot Telegram Bot stopped.")


async def send_telegram_notification(text: str) -> bool:
    """Send an outbound notification message to the primary authorized chat."""
    global _app
    if not _app or not _app.bot or not ALLOWED_USER_IDS:
        return False
    chat_id = ALLOWED_USER_IDS[0]
    try:
        formatted = markdown_to_telegram_html(text)
        await _app.bot.send_message(
            chat_id=chat_id,
            text=formatted,
            parse_mode=ParseMode.HTML,
            reply_markup=REPLY_KEYBOARD_REMOVE,
        )
        return True
    except Exception as e:
        logger.warning("Failed to send telegram notification (%s); trying plain text", e)
        try:
            clean_plain = re.sub(r"<[^>]+>", "", text)
            await _app.bot.send_message(
                chat_id=chat_id,
                text=clean_plain,
                parse_mode=None,
                reply_markup=REPLY_KEYBOARD_REMOVE,
            )
            return True
        except Exception as e2:
            logger.error("Failed plain text fallback: %s", e2)
            return False
