"""Tests for core.log_redaction."""

from __future__ import annotations

import io
import logging

from core.log_redaction import RedactSecretsFilter, install_log_redaction, redact

TOKEN = "bot1234567890:AAEabcdefghijklmnopqrstuvwxyz0123456"


def test_redacts_bot_token_keeps_id_and_endpoint():
    out = redact(f"POST https://api.telegram.org/{TOKEN}/getMe")
    assert "AAEabcdef" not in out
    assert out == "POST https://api.telegram.org/bot1234567890:<redacted>/getMe"


def test_leaves_normal_text_alone():
    msg = "GET https://api.spotify.com/v1/me/player 204 robot:12 bot:short"
    assert redact(msg) == msg


def _logger_with_stream():
    stream = io.StringIO()
    handler = logging.StreamHandler(stream)
    handler.addFilter(RedactSecretsFilter())
    logger = logging.getLogger("test.redaction")
    logger.handlers = [handler]
    logger.propagate = False
    logger.setLevel(logging.INFO)
    return logger, stream


def test_filter_redacts_formatted_args():
    logger, stream = _logger_with_stream()
    logger.info('HTTP Request: POST https://api.telegram.org/%s/getMe "200 OK"', TOKEN)
    text = stream.getvalue()
    assert "AAEabcdef" not in text and "<redacted>" in text


def test_install_quiets_httpx_and_filters_root_handlers():
    root = logging.getLogger()
    handler = logging.StreamHandler(io.StringIO())
    root.addHandler(handler)
    try:
        install_log_redaction()
        install_log_redaction()  # idempotent: no duplicate filters
        assert logging.getLogger("httpx").level == logging.WARNING
        assert sum(isinstance(f, RedactSecretsFilter) for f in handler.filters) == 1
    finally:
        root.removeHandler(handler)
