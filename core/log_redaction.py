"""Keep secrets out of log files.

Libraries such as httpx log full request URLs at INFO, and Telegram's Bot API
embeds the bot token in the URL path (``/bot<id>:<secret>/getMe``). This module
quiets those loggers and adds a last-line-of-defence filter that redacts token
patterns from every record, whichever library emitted it.
"""

from __future__ import annotations

import logging
import re

# Telegram bot tokens: "bot" + numeric id + ":" + 30-50 url-safe chars.
_BOT_TOKEN = re.compile(r"(bot\d{6,}):[A-Za-z0-9_-]{30,}")
_REPLACEMENT = r"\1:<redacted>"


def redact(text: str) -> str:
    return _BOT_TOKEN.sub(_REPLACEMENT, text)


class RedactSecretsFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        try:
            message = record.getMessage()
        except Exception:
            return True
        redacted = redact(message)
        if redacted != message:
            record.msg = redacted
            record.args = ()
        return True


_FRAME = re.compile(r"/api/cameras/[^/?]+/frame\.jpeg(\?|$)")


class QuietFramesFilter(logging.Filter):
    """An open camera asks for several frames a second: one access line each buries everything else
    (54,000 lines in 8 hours). Only the ones that worked are left out."""

    def filter(self, record: logging.LogRecord) -> bool:
        try:
            _client, method, path, _http, status = record.args      # as uvicorn.access logs a request
        except (TypeError, ValueError):
            return True
        return not (method == "GET" and status == 200 and _FRAME.match(str(path)))


def install_log_redaction() -> None:
    """Quiet chatty HTTP loggers and the camera frames, and redact secrets on every root handler."""
    access = logging.getLogger("uvicorn.access")
    if not any(isinstance(f, QuietFramesFilter) for f in access.filters):
        access.addFilter(QuietFramesFilter())
    for noisy in ("httpx", "httpcore"):
        logging.getLogger(noisy).setLevel(logging.WARNING)
    for handler in logging.getLogger().handlers:
        if not any(isinstance(f, RedactSecretsFilter) for f in handler.filters):
            handler.addFilter(RedactSecretsFilter())
