"""What each AI call used and about what it cost.

One row per call or conversation: numbers only, never what was said. Google's answers carry the token counts; the
prices are the list prices below, so every amount is an estimate and free allowances are not taken off.
Local models are recorded with their tokens and cost nothing here (their electricity is not counted).
"""
from __future__ import annotations

import asyncio
import logging
import os
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Literal, Optional

from fastapi import APIRouter

from core.db import get_db_pool

logger = logging.getLogger("homebot.spend")
router = APIRouter(prefix="/api/costs", tags=["costs"])

# US dollars per million tokens, https://ai.google.dev/gemini-api/docs/pricing read on 25 Dec 2026. (from this day on, prices)
PRICES: Dict[str, List[tuple]] = {
    "gemini-4-live": [(date(2026, 1, 1), {"in_text": 0.75, "in_audio": 3.0, "out_text": 4.5, "out_audio": 12.0})],
    "gemini-live-1": [(date(2026, 1, 1), {"in_text": 0.75, "in_audio": 3.0, "out_text": 4.5, "out_audio": 12.0})],   # pictures ($1) count as text
    "gemini-3.5-flash-lite": [(date(2026, 1, 1), {"in_text": 0.30, "in_audio": 0.30, "out_text": 2.50})],
    "gemini-3.8-flash-tts": [(date(2026, 1, 1), {"in_text": 0.50, "out_audio": 9.0}), (date(2027, 1, 1), {"in_text": 1.0, "out_audio": 18.0})],
}
PER_SECOND: Dict[str, float] = {}      # models priced by length instead, dollars a second
KINDS = ("in_text", "in_audio", "out_text", "out_audio")
FEATURES = ("ipad_talk", "desk_talk", "chat", "voice_note", "music_mood", "other")
_ready = False
_tasks: set = set()


def price(model: str, tokens: Dict[str, int], day: Optional[date] = None) -> Optional[float]:
    """Dollars, or None when there is no price for this model (shown as unknown, not as free)."""
    day = day or date.today()
    rows = [p for start, p in PRICES.get(model.split("/")[-1], []) if start <= day]
    if not rows or any(tokens.get(k) and k not in rows[-1] for k in KINDS):
        return None
    return sum((tokens.get(k) or 0) * rows[-1].get(k, 0) for k in KINDS) / 1e6


def tokens_of(usage: Any) -> Dict[str, int]:
    """From a Gemini usage report. The parts it names by kind can add up to less than its total (instructions and
    tools are missing there); the rest is counted as text, so an estimate is rather too high than too low."""
    out = dict.fromkeys(KINDS, 0)
    for way, parts, total in (("in", getattr(usage, "prompt_tokens_details", None), getattr(usage, "prompt_token_count", None)),
                              ("out", getattr(usage, "response_tokens_details", None) or getattr(usage, "candidates_tokens_details", None),
                               getattr(usage, "response_token_count", None) or getattr(usage, "candidates_token_count", None))):
        named = 0
        for d in parts or []:
            n = d.token_count or 0
            named += n
            out[f"{way}_audio" if getattr(d.modality, "name", str(d.modality)) == "AUDIO" else f"{way}_text"] += n
        out[f"{way}_text"] += max(0, (total or 0) - named)
    return out


async def _table(conn: Any) -> None:
    global _ready
    if not _ready:
        await conn.execute("CREATE TABLE IF NOT EXISTS ai_usage (time timestamptz NOT NULL DEFAULT now(), feature text NOT NULL, model text NOT NULL, "
                           "local boolean NOT NULL, calls integer NOT NULL, seconds real, in_text bigint NOT NULL, in_audio bigint NOT NULL, "
                           "out_text bigint NOT NULL, out_audio bigint NOT NULL, usd double precision)")
        await conn.execute("CREATE INDEX IF NOT EXISTS ai_usage_time ON ai_usage (time)")
        _ready = True


async def save(feature: str, model: str, tokens: Dict[str, int], local: bool = False, calls: int = 1, seconds: Optional[float] = None) -> None:
    """Never raises: losing a row must not cost anyone their answer."""
    if "PYTEST_CURRENT_TEST" in os.environ:      # tests must never appear on the bill
        return
    t = {k: max(0, int(tokens.get(k) or 0)) for k in KINDS}
    if not any(t.values()) and not seconds:
        return
    usd = 0.0 if local else PER_SECOND[model] * (seconds or 0) if model in PER_SECOND else price(model, t)
    feature = feature if feature in FEATURES else "other"
    try:
        _trace(feature, model, t, usd, seconds)
        pool = await get_db_pool()
        async with pool.connection() as conn:
            await _table(conn)
            await conn.execute("INSERT INTO ai_usage (feature, model, local, calls, seconds, in_text, in_audio, out_text, out_audio, usd) "
                               "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)", (feature, model, local, calls, seconds, *(t[k] for k in KINDS), usd))
    except Exception as e:
        logger.warning("usage not saved: %s", type(e).__name__)


def note(*a: Any, **k: Any) -> None:
    """save() in the background."""
    try:
        task = asyncio.get_running_loop().create_task(save(*a, **k))
    except RuntimeError:
        return
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)


def _trace(feature: str, model: str, t: Dict[str, int], usd: Optional[float], seconds: Optional[float]) -> None:
    """Voice in the trace viewer too. Chat already traces itself there."""
    if feature == "chat":
        return
    from core.telemetry import get_tracer
    span = get_tracer().start_span(f"homebot.{feature}")
    for k, v in (("openinference.span.kind", "LLM"), ("llm.model_name", model), ("llm.token_count.prompt", t["in_text"] + t["in_audio"]),
                 ("llm.token_count.completion", t["out_text"] + t["out_audio"]), ("cost.usd_estimate", usd or 0.0), ("duration.seconds", seconds or 0.0)):
        span.set_attribute(k, v)
    span.end()


# --- The cost page ---

@router.get("")
async def costs(range: Literal["week", "month"] = "month") -> Dict[str, Any]:
    from core.routes_history import _tz
    tz, days = _tz(), {"week": 7, "month": 30}[range]
    today = datetime.now(tz).date()
    first = today - timedelta(days=days - 1)
    start = datetime(first.year, first.month, first.day, tzinfo=tz)
    pool = await get_db_pool()
    async with pool.connection() as conn:
        await _table(conn)
        cur = await conn.execute(
            "SELECT (time AT TIME ZONE %s)::date AS day, feature, model, local, sum(calls)::int AS calls, sum(seconds)::float AS seconds, sum(in_text)::bigint AS in_text, "
            "sum(in_audio)::bigint AS in_audio, sum(out_text)::bigint AS out_text, sum(out_audio)::bigint AS out_audio, sum(usd) AS usd, "
            "(count(*) FILTER (WHERE usd IS NULL))::int AS unpriced FROM ai_usage WHERE time >= %s GROUP BY 1,2,3,4", (str(tz), start - timedelta(days=days)))
        rows = await cur.fetchall()
        since = (await (await conn.execute("SELECT min(time) AS t FROM ai_usage")).fetchone())["t"]
    return summary(rows, first, today, since)


def summary(rows: List[Dict[str, Any]], first: date, today: date, since: Optional[datetime]) -> Dict[str, Any]:
    rows = [r if r["feature"] in FEATURES else {**r, "feature": "other"} for r in rows]     # from an older version
    now = [r for r in rows if r["day"] >= first]
    paid = [r for r in now if not r["local"]]
    length = (today - first).days + 1

    def by(key: str, of: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        groups: Dict[str, Dict[str, Any]] = {}
        for r in of:
            g = groups.setdefault(r[key], {"id": r[key], "usd": 0.0, "calls": 0, "seconds": 0.0, "tokens": 0, "unpriced": 0})
            g["usd"] += r["usd"] or 0
            g["calls"] += r["calls"]
            g["seconds"] += r["seconds"] or 0
            g["unpriced"] += r["unpriced"]
            g["tokens"] += sum(r[k] for k in KINDS)
        return sorted(groups.values(), key=lambda g: (-g["usd"], -g["tokens"]))

    kinds = dict.fromkeys(KINDS, 0.0)      # what the money went on: her voice, your sound, words read and written
    for r in paid:
        for k in KINDS:
            kinds[k] += price(r["model"], {k: r[k]}, r["day"]) or 0
    before = [r for r in rows if r["day"] < first and not r["local"]]
    whole = since is not None and since.date() <= first - timedelta(days=length)       # compare only with a period that was recorded
    return {
        "currency": "USD", "estimate": True, "since": since.timestamp() if since else None,
        "total": sum(r["usd"] or 0 for r in paid), "previous": sum(r["usd"] or 0 for r in before) if whole else None,
        "today": sum(r["usd"] or 0 for r in paid if r["day"] == today), "unpriced": sum(r["unpriced"] for r in paid),
        "days": [{"day": d.isoformat(), "usd": sum(r["usd"] or 0 for r in paid if r["day"] == d),
                  "features": {r["id"]: r["usd"] for r in by("feature", [x for x in paid if x["day"] == d])}}
                 for d in (first + timedelta(days=i) for i in range(length))],
        "features": by("feature", paid), "models": by("model", paid), "local": by("model", [r for r in now if r["local"]]), "kinds": kinds,
    }

