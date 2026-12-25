"""Tests for core.stt and the /api/transcribe route."""

from __future__ import annotations

import asyncio
import os
import shutil
import subprocess
import sys
import tempfile

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from core import stt
from core.routes_voice import MAX_AUDIO_BYTES, router


def run(coro):
    return asyncio.run(coro)


# ---------------------------------------------------------------------------
# core.stt
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("raw,expected", [
    ("[BLANK_AUDIO]", ""),
    (" turn on the lamp [BLANK_AUDIO] ", "turn on the lamp"),
    ("(music) hello   there (laughs)", "hello there"),
    ("what time is it?\n", "what time is it?"),
    ("", ""),
])
def test_clean_transcript(raw, expected):
    assert stt.clean_transcript(raw) == expected


def _patch_tools(monkeypatch, tmp_path, whisper=True, model=True, ffmpeg=True):
    m = tmp_path / "model.bin"
    m.write_bytes(b"x")
    monkeypatch.setattr(stt, "whisper_bin", lambda: "/bin/whisper" if whisper else None)
    monkeypatch.setattr(stt, "whisper_model", lambda: str(m) if model else None)
    monkeypatch.setattr(stt, "ffmpeg_bin", lambda: "/bin/ffmpeg" if ffmpeg else None)


def test_not_configured_lists_everything_missing(monkeypatch, tmp_path):
    _patch_tools(monkeypatch, tmp_path, whisper=False, model=False, ffmpeg=True)
    with pytest.raises(stt.SttNotConfigured) as e:
        run(stt.transcribe_file("/nonexistent.webm"))
    assert "whisper-cli" in str(e.value) and "whisper model" in str(e.value) and "ffmpeg" not in str(e.value)


def test_availability_reflects_env(monkeypatch, tmp_path):
    f = tmp_path / "m.bin"
    f.write_bytes(b"1")
    monkeypatch.setenv("WHISPER_MODEL", str(f))
    monkeypatch.setenv("WHISPER_BIN", str(tmp_path / "nope"))  # configured but missing -> unavailable, no PATH fallback
    a = stt.availability()
    assert a["model"] is True and a["whisper_cli"] is False


def test_pipeline_converts_then_transcribes_and_cleans_up(monkeypatch, tmp_path):
    _patch_tools(monkeypatch, tmp_path)
    calls = []
    wavs = []

    async def fake_run(cmd, timeout):
        calls.append(cmd)
        if cmd[0] == "/bin/ffmpeg":
            wav = cmd[-1]
            wavs.append(wav)
            with open(wav, "wb") as f:
                f.write(b"RIFFfakewav")
            return 0, b"", b""
        return 0, b" turn on the table lamp [BLANK_AUDIO]\n", b""

    monkeypatch.setattr(stt, "_run", fake_run)
    result = run(stt.transcribe_bytes(b"audio" * 100, suffix=".webm"))
    assert result.text == "turn on the table lamp"
    assert calls[0][:2] == ["/bin/ffmpeg", "-y"] and "16000" in calls[0]
    assert calls[1][0] == "/bin/whisper" and "-nt" in calls[1]
    assert not os.path.exists(wavs[0]), "temporary wav removed"


def test_unreadable_audio_is_a_failure_not_a_crash(monkeypatch, tmp_path):
    _patch_tools(monkeypatch, tmp_path)

    async def fake_run(cmd, timeout):
        return 1, b"", b"Invalid data found when processing input"

    monkeypatch.setattr(stt, "_run", fake_run)
    with pytest.raises(stt.SttFailed):
        run(stt.transcribe_bytes(b"garbage" * 100))


def test_whisper_error_is_reported(monkeypatch, tmp_path):
    _patch_tools(monkeypatch, tmp_path)

    async def fake_run(cmd, timeout):
        if cmd[0] == "/bin/ffmpeg":
            open(cmd[-1], "wb").write(b"RIFF")
            return 0, b"", b""
        return 2, b"", b"model load failed"

    monkeypatch.setattr(stt, "_run", fake_run)
    with pytest.raises(stt.SttFailed):
        run(stt.transcribe_bytes(b"audio" * 100))


def test_temp_files_removed_even_on_failure(monkeypatch, tmp_path):
    _patch_tools(monkeypatch, tmp_path)
    created = []
    real_mkstemp = tempfile.mkstemp

    def tracking(*a, **k):
        fd, path = real_mkstemp(*a, **k)
        created.append(path)
        return fd, path

    monkeypatch.setattr(stt.tempfile, "mkstemp", tracking)

    async def boom(cmd, timeout):
        raise stt.SttFailed("timed out")

    monkeypatch.setattr(stt, "_run", boom)
    with pytest.raises(stt.SttFailed):
        run(stt.transcribe_bytes(b"audio" * 100))
    assert created and not any(os.path.exists(p) for p in created)


def test_subprocess_timeout_kills_the_process():
    async def go():
        with pytest.raises(stt.SttFailed):
            await stt._run([sys.executable, "-c", "import time; time.sleep(30)"], timeout=0.3)

    run(go())


# ---------------------------------------------------------------------------
# /api/transcribe
# ---------------------------------------------------------------------------


@pytest.fixture
def client():
    app = FastAPI()
    app.include_router(router)
    return TestClient(app)


AUDIO = b"x" * 5000


def test_route_returns_transcript(client, monkeypatch):
    seen = {}

    async def fake(data, suffix=".webm"):
        seen["suffix"], seen["n"] = suffix, len(data)
        return stt.Transcription(text="what time is it", duration_ms=120)

    monkeypatch.setattr(stt, "transcribe_bytes", fake)
    r = client.post("/api/transcribe", content=AUDIO, headers={"content-type": "audio/webm;codecs=opus"})
    assert r.status_code == 200
    assert r.json() == {"text": "what time is it", "duration_ms": 120}
    assert seen == {"suffix": ".webm", "n": 5000}


@pytest.mark.parametrize("ctype,suffix", [("audio/mp4", ".m4a"), ("audio/ogg", ".ogg"), ("audio/wav", ".wav")])
def test_route_picks_suffix_from_content_type(client, monkeypatch, ctype, suffix):
    got = {}

    async def fake(data, suffix=".webm"):
        got["s"] = suffix
        return stt.Transcription("ok", 1)

    monkeypatch.setattr(stt, "transcribe_bytes", fake)
    assert client.post("/api/transcribe", content=AUDIO, headers={"content-type": ctype}).status_code == 200
    assert got["s"] == suffix


def test_route_rejects_non_audio(client):
    r = client.post("/api/transcribe", content=AUDIO, headers={"content-type": "application/json"})
    assert r.status_code == 415
    assert client.post("/api/transcribe", content=AUDIO).status_code == 415


def test_route_rejects_empty_and_tiny(client):
    assert client.post("/api/transcribe", content=b"", headers={"content-type": "audio/webm"}).status_code == 400
    assert client.post("/api/transcribe", content=b"x" * 50, headers={"content-type": "audio/webm"}).status_code == 400


def test_route_enforces_size_cap(client, monkeypatch):
    async def never(*a, **k):
        raise AssertionError("must not transcribe oversized audio")

    monkeypatch.setattr(stt, "transcribe_bytes", never)
    big = b"x" * (MAX_AUDIO_BYTES + 1)
    assert client.post("/api/transcribe", content=big, headers={"content-type": "audio/webm"}).status_code == 413


def test_route_maps_errors(client, monkeypatch):
    async def not_configured(*a, **k):
        raise stt.SttNotConfigured("missing whisper-cli")

    async def failed(*a, **k):
        raise stt.SttFailed("Could not read the audio")

    monkeypatch.setattr(stt, "transcribe_bytes", not_configured)
    r = client.post("/api/transcribe", content=AUDIO, headers={"content-type": "audio/webm"})
    assert r.status_code == 503 and "whisper-cli" in r.json()["detail"]
    monkeypatch.setattr(stt, "transcribe_bytes", failed)
    assert client.post("/api/transcribe", content=AUDIO, headers={"content-type": "audio/webm"}).status_code == 422


def test_status_endpoint(client, monkeypatch):
    monkeypatch.setattr(stt, "availability", lambda: {"whisper_cli": True, "model": True, "ffmpeg": False})
    body = client.get("/api/transcribe/status").json()
    assert body == {"available": False, "whisper_cli": True, "model": True, "ffmpeg": False}


# ---------------------------------------------------------------------------
# Real end-to-end: macOS `say` speech -> real ffmpeg + whisper (skipped elsewhere)
# ---------------------------------------------------------------------------

_real = bool(shutil.which("say")) and all(stt.availability().values())


@pytest.mark.skipif(not _real, reason="needs macOS `say`, ffmpeg, whisper-cli and the model")
def test_real_speech_roundtrip(client):
    phrase = "what time is it"
    with tempfile.TemporaryDirectory() as d:
        aiff, webm = os.path.join(d, "s.aiff"), os.path.join(d, "s.webm")
        subprocess.run(["say", "-o", aiff, phrase], check=True)
        # the container/codec a Chrome MediaRecorder produces
        subprocess.run([stt.ffmpeg_bin(), "-y", "-v", "error", "-i", aiff, "-c:a", "libopus", webm], check=True)
        data = open(webm, "rb").read()
    r = client.post("/api/transcribe", content=data, headers={"content-type": "audio/webm;codecs=opus"})
    assert r.status_code == 200, r.text
    assert "time" in r.json()["text"].lower(), r.json()
