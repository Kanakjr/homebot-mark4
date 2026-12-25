"""
HomeBot Voice Engine
Voice notes for Telegram. A voice made with Gemini Voice Design ("voice_...") is spoken by Gemini 3.8 Flash TTS;
any other voice, or no Gemini key, by Microsoft Edge-TTS.
"""

from __future__ import annotations

import asyncio
import logging
import os
import re
import subprocess
import tempfile
from typing import Dict, List, Optional
import httpx
from google import genai

logger = logging.getLogger("homebot.voice_engine")

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

TELEGRAM_API_BASE = "https://api.telegram.org"
# Free voices that need no key. Your own: `voices:` in config/personas.yaml, or GEMINI_VOICE_ID for the one to start with.
EDGE_VOICES = {
    "ava": "en-US-AvaMultilingualNeural",
    "neerja": "en-IN-NeerjaExpressiveNeural",
    "jenny": "en-US-JennyNeural",
    "sonia": "en-GB-SoniaNeural",
}
ACTIVE_VOICE = os.getenv("GEMINI_VOICE_ID") or os.getenv("HOMEBOT_VOICE") or "ava"


def _named() -> Dict[str, str]:
    """Every voice that can be asked for by name: the built-in ones, each persona's own, and those in `voices:`."""
    from core import personas
    return {**EDGE_VOICES, **{p.name: p.voice for p in personas.PERSONAS.values()}, **personas.VOICES}


def voice_names() -> List[str]:
    return sorted(_named())


def voice_id(name: str) -> str:
    """A voice's name to its id. An id is returned as it is."""
    names, voice = _named(), name.strip()
    for _ in range(3):      # a persona may name an entry of `voices:`
        voice = names.get(voice.lower(), voice)
    return voice


def set_active_voice(name: str) -> str:
    """Set the voice of voice notes, by name or id."""
    global ACTIVE_VOICE
    ACTIVE_VOICE = voice_id(name)
    logger.info("Active voice set to: %s", ACTIVE_VOICE)
    return ACTIVE_VOICE


def clean_speech_text(text: str) -> str:
    """Clean text for natural, conversational TTS pronunciation."""
    # Strip HTML tags
    clean = re.sub(r'<[^>]+>', '', text)
    # Strip emojis
    clean = re.sub(r'[\U00010000-\U0010ffff]', '', clean)
    clean = re.sub(r'[\u2600-\u27bf\u2300-\u23ff\u2b50\u2b55]', '', clean)
    # Strip markdown formatting
    clean = re.sub(r'[*_~`#]', '', clean)
    # Normalize whitespace
    clean = re.sub(r'\s+', ' ', clean).strip()
    return clean or text


async def synthesize_gemini_voice(
    text: str,
    voice_id: str,
    api_key: Optional[str] = None,
) -> bytes:
    """Synthesize voice using Gemini 3.8 Flash Voice Design and return raw audio bytes."""
    key = api_key or os.getenv("GEMINI_API_KEY")
    if not key:
        raise ValueError("GEMINI_API_KEY is not configured")

    client = genai.Client(api_key=key)
    logger.info("Synthesizing speech via Gemini 3.8 Flash TTS (voice: %s)...", voice_id)

    response = await asyncio.to_thread(
        client.models.generate_content,
        model="gemini-3.8-flash-tts",
        contents=[{
            "role": "user",
            "parts": [{"text": text}],
        }],
        config={
            "response_modalities": ["AUDIO"],
            "speech_config": {
                "voice_config": {"voice": voice_id}
            },
        },
    )

    if response.usage_metadata:
        from core import spend
        used = spend.tokens_of(response.usage_metadata)
        # This model only ever answers with sound, also when the report does not say so.
        spend.note("voice_note", "gemini-3.8-flash-tts", {"in_text": used["in_text"], "out_audio": used["out_audio"] + used["out_text"]})

    if not response.candidates or not response.candidates[0].content.parts:
        raise RuntimeError("Gemini TTS returned no audio content")

    part = response.candidates[0].content.parts[0]
    if not part.inline_data or not part.inline_data.data:
        raise RuntimeError("Gemini TTS inline audio data is missing")

    return part.inline_data.data


async def synthesize_speech_ogg(
    text: str,
    voice: Optional[str] = None,
    rate: Optional[str] = None,
    pitch: Optional[str] = None,
) -> bytes:
    """
    Synthesize text into OGG Opus audio bytes suitable for Telegram voice notes.
    Primary Engine: Google Gemini 3.8 Flash Voice Design.
    Fallback Engine: Microsoft Edge-TTS.
    """
    resolved_voice = voice_id(voice or ACTIVE_VOICE)
    clean_text = clean_speech_text(text)

    # 1. Primary Engine: Gemini 3.8 Flash Voice Design
    api_key = os.getenv("GEMINI_API_KEY")
    if api_key and resolved_voice.startswith("voice_"):
        try:
            wav_bytes = await synthesize_gemini_voice(clean_text, voice_id=resolved_voice, api_key=api_key)
            with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as wav_f, \
                 tempfile.NamedTemporaryFile(suffix=".ogg", delete=False) as ogg_f:
                wav_path = wav_f.name
                ogg_path = ogg_f.name

            try:
                with open(wav_path, "wb") as f:
                    f.write(wav_bytes)
                proc = await asyncio.create_subprocess_exec(
                    "ffmpeg", "-y", "-i", wav_path,
                    "-c:a", "libopus", "-b:a", "32k", "-vbr", "on",
                    ogg_path,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
                await proc.wait()
                with open(ogg_path, "rb") as f:
                    ogg_data = f.read()
                logger.info("Successfully synthesized Gemini voice note (%d bytes OGG)", len(ogg_data))
                return ogg_data
            finally:
                for p in (wav_path, ogg_path):
                    if os.path.exists(p):
                        try:
                            os.remove(p)
                        except Exception:
                            pass
        except Exception as exc:
            logger.warning("Gemini 3.8 Flash TTS synthesis failed (%s); attempting edge-tts fallback...", exc)

    # 2. Fallback Engine: Microsoft Edge-TTS
    import edge_tts
    edge_voice = resolved_voice if "Neural" in resolved_voice else EDGE_VOICES["ava"]
    with tempfile.NamedTemporaryFile(suffix=".mp3", delete=False) as mp3_f, \
         tempfile.NamedTemporaryFile(suffix=".ogg", delete=False) as ogg_f:
        mp3_path = mp3_f.name
        ogg_path = ogg_f.name

    try:
        communicate = edge_tts.Communicate(
            clean_text,
            voice=edge_voice,
            rate=rate or "-3%",
            pitch=pitch or "-1Hz",
        )
        await communicate.save(mp3_path)
        proc = await asyncio.create_subprocess_exec(
            "ffmpeg", "-y", "-i", mp3_path,
            "-c:a", "libopus", "-b:a", "32k", "-vbr", "on",
            ogg_path,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        await proc.wait()
        with open(ogg_path, "rb") as f:
            return f.read()
    finally:
        for p in (mp3_path, ogg_path):
            if os.path.exists(p):
                try:
                    os.remove(p)
                except Exception:
                    pass


async def send_voice_async(
    bot_token: str,
    chat_ids: List[int],
    ogg_bytes: bytes,
    caption: Optional[str] = None,
) -> List[int]:
    """Send voice note to Telegram chats via sendVoice."""
    url = f"{TELEGRAM_API_BASE}/bot{bot_token}/sendVoice"
    delivered = []
    async with httpx.AsyncClient(timeout=30.0) as client:
        for cid in chat_ids:
            try:
                data = {"chat_id": str(cid)}
                if caption:
                    data["caption"] = caption[:1024]
                files = {"voice": ("voice.ogg", ogg_bytes, "audio/ogg")}
                resp = await client.post(url, data=data, files=files)
                if resp.status_code == 200 and resp.json().get("ok"):
                    delivered.append(cid)
                    logger.info("Voice note successfully delivered to Telegram chat %s", cid)
                else:
                    logger.warning("Telegram sendVoice failed for chat %s: %s", cid, resp.text)
            except Exception as e:
                logger.error("Error sending voice note to chat %s: %s", cid, e)
    return delivered


async def generate_and_send_voice_note(
    bot_token: str,
    chat_ids: List[int],
    text: str,
    caption: Optional[str] = None,
) -> bool:
    """End-to-end coroutine: synthesize voice and deliver to Telegram."""
    try:
        logger.info("Generating voice note for text: '%s'", text[:80])
        ogg_bytes = await synthesize_speech_ogg(text)
        delivered = await send_voice_async(bot_token, chat_ids, ogg_bytes, caption=caption)
        return len(delivered) > 0
    except Exception as exc:
        logger.exception("Failed to generate or deliver voice note: %s", exc)
        return False
