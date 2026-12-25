"""Tests for core.auth: API key checks, WebSocket tickets, CORS and startup guard."""

from __future__ import annotations

import pytest

from core import auth

KEY = "test-key-123"


def test_api_key_matches():
    assert auth.api_key_matches(KEY, KEY)
    assert not auth.api_key_matches("wrong", KEY)
    assert not auth.api_key_matches(None, KEY)
    assert not auth.api_key_matches("", KEY)
    # An unset server key must never authenticate anything, even an empty header.
    assert not auth.api_key_matches("", "")
    assert not auth.api_key_matches("anything", "")


def test_extract_api_key_header_and_bearer_only():
    assert auth.extract_api_key({"x-api-key": f" {KEY} "}) == KEY
    assert auth.extract_api_key({"authorization": f"Bearer {KEY}"}) == KEY
    assert auth.extract_api_key({"authorization": f"bearer {KEY}"}) == KEY
    assert auth.extract_api_key({"authorization": "Basic abc"}) is None
    assert auth.extract_api_key({}) is None


def test_ws_ticket_roundtrip():
    ticket = auth.make_ws_ticket(KEY, ttl_s=60, now=1000)
    assert auth.verify_ws_ticket(ticket, KEY, now=1010)


def test_ws_ticket_expired():
    ticket = auth.make_ws_ticket(KEY, ttl_s=60, now=1000)
    assert not auth.verify_ws_ticket(ticket, KEY, now=1061)


def test_ws_ticket_wrong_key_or_tampered():
    ticket = auth.make_ws_ticket(KEY, ttl_s=60, now=1000)
    assert not auth.verify_ws_ticket(ticket, "other-key", now=1010)
    exp, sig = ticket.split(".")
    assert not auth.verify_ws_ticket(f"{int(exp) + 30}.{sig}", KEY, now=1010)
    assert not auth.verify_ws_ticket(f"{exp}.{'0' * len(sig)}", KEY, now=1010)


def test_ws_ticket_rejects_overlong_lifetime():
    # Even a correctly signed ticket is refused if it claims a far-future expiry.
    ticket = auth.make_ws_ticket(KEY, ttl_s=auth.WS_TICKET_MAX_TTL_S + 10, now=1000)
    assert not auth.verify_ws_ticket(ticket, KEY, now=1000)


@pytest.mark.parametrize("bad", [None, "", "nodot", "abc.def", ".", "1000."])
def test_ws_ticket_garbage(bad):
    assert not auth.verify_ws_ticket(bad, KEY, now=1000)


def test_ws_ticket_empty_key():
    assert not auth.verify_ws_ticket(auth.make_ws_ticket("", now=1000), "", now=1000)


def test_cors_defaults_and_wildcard_rejected(monkeypatch):
    monkeypatch.delenv("CORS_ALLOWED_ORIGINS", raising=False)
    assert auth.cors_allowed_origins() == ["http://localhost:3000", "http://localhost:3001"]
    monkeypatch.setenv("CORS_ALLOWED_ORIGINS", "*")
    assert "*" not in auth.cors_allowed_origins()
    monkeypatch.setenv("CORS_ALLOWED_ORIGINS", "https://a.example/, https://b.example")
    assert auth.cors_allowed_origins() == ["https://a.example", "https://b.example"]


def test_startup_guard(monkeypatch):
    monkeypatch.delenv("HOMEBOT_ALLOW_NO_AUTH", raising=False)
    assert auth.auth_required_error(KEY) is None
    assert "HOMEBOT_API_KEY" in auth.auth_required_error("")
    monkeypatch.setenv("HOMEBOT_ALLOW_NO_AUTH", "1")
    assert auth.auth_required_error("") is None
