"""Voice routes: local speech-to-text for the dashboard assistant.

POST /api/transcribe takes the raw audio recorded in the browser (MediaRecorder:
webm/opus on Chrome and Firefox, mp4/aac on Safari) as the request body and returns
the transcript. Transcription runs locally via whisper.cpp (core/stt.py).
"""

from __future__ import annotations

import asyncio
import logging

from fastapi import APIRouter, HTTPException, Request

from core import stt

logger = logging.getLogger("homebot.routes_voice")

router = APIRouter(tags=["voice"])

MAX_AUDIO_BYTES = 10 * 1024 * 1024  # ~10 MB: minutes of speech even at high bitrates
MIN_AUDIO_BYTES = 400  # anything smaller cannot hold audible speech (an empty recording)

# content type -> file suffix ffmpeg uses to pick a demuxer
_SUFFIXES = {
    "audio/webm": ".webm",
    "video/webm": ".webm",
    "audio/ogg": ".ogg",
    "audio/mp4": ".m4a",
    "audio/x-m4a": ".m4a",
    "audio/aac": ".aac",
    "audio/mpeg": ".mp3",
    "audio/wav": ".wav",
    "audio/x-wav": ".wav",
    "audio/wave": ".wav",
}

# whisper runs on the same GPU as the LLM and image models: don't let requests stack up.
_slots = asyncio.Semaphore(2)


@router.get("/api/transcribe/status")
async def transcribe_status():
    """Whether speech-to-text is installed on this server."""
    avail = stt.availability()
    return {"available": all(avail.values()), **avail}


@router.post("/api/transcribe")
async def transcribe(request: Request):
    ctype = request.headers.get("content-type", "").split(";")[0].strip().lower()
    suffix = _SUFFIXES.get(ctype)
    if suffix is None:
        raise HTTPException(status_code=415, detail=f"Unsupported audio type '{ctype or 'none'}'")

    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > MAX_AUDIO_BYTES:
        raise HTTPException(status_code=413, detail="Recording is too large")

    chunks: list[bytes] = []
    size = 0
    async for chunk in request.stream():
        size += len(chunk)
        if size > MAX_AUDIO_BYTES:  # also covers a lying/absent Content-Length
            raise HTTPException(status_code=413, detail="Recording is too large")
        chunks.append(chunk)
    data = b"".join(chunks)
    if len(data) < MIN_AUDIO_BYTES:
        raise HTTPException(status_code=400, detail="The recording is empty")

    async with _slots:
        try:
            result = await stt.transcribe_bytes(data, suffix=suffix)
        except stt.SttNotConfigured as e:
            raise HTTPException(status_code=503, detail=str(e))
        except stt.SttFailed as e:
            raise HTTPException(status_code=422, detail=str(e))

    logger.info("Transcribed %d bytes of %s in %d ms (%d chars)", len(data), ctype, result.duration_ms, len(result.text))
    return {"text": result.text, "duration_ms": result.duration_ms}
