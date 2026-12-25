"""Local speech-to-text (whisper.cpp, Metal-accelerated on Apple Silicon).

Shared by the Telegram voice-note handler and the dashboard's ``/api/transcribe``
endpoint. Audio in any format ffmpeg understands (Telegram's .oga, the browser's
webm/opus or mp4/aac) is converted to 16 kHz mono WAV, then transcribed locally.
Nothing leaves the machine.

Configuration (all optional):
  WHISPER_BIN    path to whisper-cli          (default: found on PATH / Homebrew)
  WHISPER_MODEL  path to a ggml model file    (default: ~/.cache/whisper/ggml-base.en.bin)
  FFMPEG_BIN     path to ffmpeg               (default: found on PATH)
"""

from __future__ import annotations

import asyncio
import logging
import os
import re
import shutil
import tempfile
import time
from dataclasses import dataclass
from typing import Optional

logger = logging.getLogger("homebot.stt")

DEFAULT_MODEL = "~/.cache/whisper/ggml-base.en.bin"
CONVERT_TIMEOUT_S = 30.0
TRANSCRIBE_TIMEOUT_S = 60.0


class SttError(Exception):
    """Base class for speech-to-text failures."""


class SttNotConfigured(SttError):
    """whisper-cli, its model, or ffmpeg is missing."""


class SttFailed(SttError):
    """The audio could not be converted or transcribed."""


@dataclass
class Transcription:
    text: str
    duration_ms: int


def _find(env_name: str, default_name: str, fallback_paths: tuple[str, ...] = ()) -> Optional[str]:
    configured = os.getenv(env_name, "").strip()
    if configured:
        return configured if os.path.exists(configured) else None
    found = shutil.which(default_name)
    if found:
        return found
    for p in fallback_paths:
        if os.path.exists(p):
            return p
    return None


def whisper_bin() -> Optional[str]:
    return _find("WHISPER_BIN", "whisper-cli", ("/opt/homebrew/bin/whisper-cli", "/usr/local/bin/whisper-cli"))


def ffmpeg_bin() -> Optional[str]:
    return _find("FFMPEG_BIN", "ffmpeg", ("/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg"))


def whisper_model() -> Optional[str]:
    path = os.path.expanduser(os.getenv("WHISPER_MODEL", "").strip() or DEFAULT_MODEL)
    return path if os.path.exists(path) else None


def availability() -> dict:
    """What is installed; used by the API to report a clear 'not configured' error."""
    return {"whisper_cli": whisper_bin() is not None, "model": whisper_model() is not None, "ffmpeg": ffmpeg_bin() is not None}


def clean_transcript(raw: str) -> str:
    """Strip whisper's non-speech annotations like [BLANK_AUDIO] or (music) and tidy spaces."""
    text = re.sub(r"\[[^\]]*\]|\([^)]*\)", " ", raw)
    return re.sub(r"\s+", " ", text).strip()


async def _run(cmd: list[str], timeout: float) -> tuple[int, bytes, bytes]:
    proc = await asyncio.create_subprocess_exec(
        *cmd, stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE
    )
    try:
        out, err = await asyncio.wait_for(proc.communicate(), timeout)
    except asyncio.TimeoutError:
        try:
            proc.kill()
        except ProcessLookupError:
            pass
        await proc.wait()
        raise SttFailed(f"{os.path.basename(cmd[0])} timed out after {timeout:.0f}s")
    return proc.returncode or 0, out, err


async def transcribe_file(audio_path: str) -> Transcription:
    """Transcribe an audio file of any ffmpeg-readable format."""
    wbin, ffbin, model = whisper_bin(), ffmpeg_bin(), whisper_model()
    missing = [n for n, v in (("whisper-cli", wbin), ("whisper model", model), ("ffmpeg", ffbin)) if not v]
    if missing:
        raise SttNotConfigured("Speech-to-text is not set up on the server: missing " + ", ".join(missing))

    started = time.monotonic()
    fd, wav_path = tempfile.mkstemp(suffix=".wav", prefix="homebot-stt-")
    os.close(fd)
    try:
        code, _, err = await _run(
            [ffbin, "-y", "-v", "error", "-i", audio_path, "-ar", "16000", "-ac", "1", "-f", "wav", wav_path],
            CONVERT_TIMEOUT_S,
        )
        if code != 0 or not os.path.getsize(wav_path):
            logger.warning("ffmpeg could not read audio: %s", err.decode(errors="replace")[:200])
            raise SttFailed("Could not read the audio (unsupported or corrupt recording)")

        code, out, err = await _run([wbin, "-m", model, "-f", wav_path, "-nt", "-np"], TRANSCRIBE_TIMEOUT_S)
        if code != 0:
            logger.warning("whisper-cli failed (%s): %s", code, err.decode(errors="replace")[:200])
            raise SttFailed("Transcription failed")
        text = clean_transcript(out.decode(errors="replace"))
        return Transcription(text=text, duration_ms=int((time.monotonic() - started) * 1000))
    finally:
        try:
            os.remove(wav_path)
        except OSError:
            pass


async def transcribe_bytes(data: bytes, suffix: str = ".webm") -> Transcription:
    """Transcribe audio held in memory (written to a private temp file, always removed)."""
    fd, path = tempfile.mkstemp(suffix=suffix, prefix="homebot-stt-in-")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        return await transcribe_file(path)
    finally:
        try:
            os.remove(path)
        except OSError:
            pass
