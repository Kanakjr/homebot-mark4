"""What AI calls cost, and what the talk starts with."""
from datetime import date, datetime, timezone
from types import SimpleNamespace as N

import pytest

from core import live, spend, toolbox

DAY = date(2026, 12, 25)


def test_prices_change_on_their_day_and_unknown_is_not_free():
    talk = {"in_text": 1_000_000, "in_audio": 1_000_000, "out_audio": 1_000_000}
    assert spend.price("gemini-4-live", talk, DAY) == pytest.approx(15.75)
    assert spend.price("models/gemini-3.8-flash-tts", {"out_audio": 1_000_000}, DAY) == 9
    assert spend.price("gemini-3.8-flash-tts", {"out_audio": 1_000_000}, date(2027, 1, 1)) == 18
    assert spend.price("something-new", talk, DAY) is None
    assert spend.price("gemini-3.5-flash-lite", {"out_audio": 5}, DAY) is None


def test_the_unnamed_part_of_a_report_counts_as_text():
    part = lambda kind, n: N(modality=N(name=kind), token_count=n)
    used = spend.tokens_of(N(prompt_tokens_details=[part("TEXT", 100), part("AUDIO", 50)], prompt_token_count=400,
                             response_tokens_details=[part("AUDIO", 30)], response_token_count=30))
    assert used == {"in_text": 350, "in_audio": 50, "out_text": 0, "out_audio": 30}


def row(day, feature="ipad_talk", model="gemini-4-live", local=False, usd=1.0, **k):
    return {"day": day, "feature": feature, "model": model, "local": local, "calls": 1, "seconds": 60.0, "in_text": 0, "in_audio": 0, "out_text": 0,
            "out_audio": 0, "usd": usd, "unpriced": int(usd is None), **k}


def test_summary_keeps_local_apart_and_compares_only_recorded_time():
    first = date(2026, 12, 19)
    rows = [row(DAY, usd=2.0, out_audio=1_000_000), row(date(2026, 12, 20), "chat", "gemini-3.5-flash-lite", usd=0.5),
            row(DAY, "chat", "gemma", local=True, usd=0.0, in_text=900), row(date(2026, 12, 13), usd=4.0), row(DAY, "retired_feature", "unknown", usd=None)]
    r = spend.summary(rows, first, DAY, datetime(2026, 12, 13, tzinfo=timezone.utc))
    assert (r["total"], r["today"], r["previous"], r["unpriced"]) == (2.5, 2.0, None, 1)
    assert len(r["days"]) == 7 and r["days"][-1]["features"]["ipad_talk"] == 2.0
    assert [f["id"] for f in r["features"]][:2] == ["ipad_talk", "chat"] and r["features"][-1]["id"] == "other" and r["local"][0]["tokens"] == 900
    assert r["kinds"]["out_audio"] == 12
    assert spend.summary(rows, first, DAY, datetime(2026, 12, 1, tzinfo=timezone.utc))["previous"] == 4.0


def test_no_announcements_for_anyone():
    assert "announce" not in toolbox.specs()


def test_the_status_line(monkeypatch):
    from core.toolbox import home
    monkeypatch.setattr(home, "readings", lambda: [{"entity_id": "light.a"}, {"entity_id": "sensor.t"}])
    monkeypatch.setattr(home, "line", lambda s: s["entity_id"] + " = on")
    assert home.glance() == "light.a = on" and "light.a = on" in live._glance()
