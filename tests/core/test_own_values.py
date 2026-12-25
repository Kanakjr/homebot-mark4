"""What belongs to one home (names, voices, prices, paths, the database) comes from its settings, and a home that has
not set something gets a working HomeBot without it."""
import asyncio
import importlib

import pytest
import yaml

from core import agent, db, home_check, personas, routes_history, routes_server, voice_engine

run = asyncio.run


@pytest.fixture
def own(home_config):
    """personas.yaml with this content."""
    def use(data):
        (personas.CONFIG_DIR / "personas.yaml").write_text(yaml.safe_dump(data), encoding="utf-8")
        personas.reload_personas()
    yield use
    (personas.CONFIG_DIR / "personas.yaml").unlink(missing_ok=True)
    personas.reload_personas()


@pytest.fixture
def price(monkeypatch):
    def use(rate, currency):
        monkeypatch.setenv("ELECTRICITY_RATE", rate)
        monkeypatch.setenv("ELECTRICITY_CURRENCY", currency)
        value = routes_history._price()
        monkeypatch.setattr(routes_history, "RATE", value[0])
        monkeypatch.setattr(routes_history, "CURRENCY", value[1])
        return value
    return use


def test_a_new_home_has_no_owner_and_runs_on_utc(home_config, monkeypatch):
    for name in ("TZ", "OWNER_NAME"):
        monkeypatch.delenv(name, raising=False)
    home = home_config(None)
    assert (home.owner_name, home.timezone) == ("", "UTC") and personas.home_tz().key == "UTC"


def test_the_environment_can_name_them(home_config, monkeypatch):
    monkeypatch.setenv("TZ", "Europe/Oslo")
    monkeypatch.setenv("OWNER_NAME", "Sam")
    home = home_config(None)
    assert (home.owner_name, personas.home_tz().key) == ("Sam", "Europe/Oslo")


def test_a_misspelt_time_zone_is_utc_and_not_an_error(home_config):
    home_config("timezone: Mars/Base\n")
    assert personas.home_tz().key == "UTC" and "UTC" in agent.get_current_time_context()


@pytest.mark.parametrize("rate, currency, expected", [
    ("7.5", "inr", (7.5, "INR")), ("", "", (None, None)), ("0.30", "", (None, None)), ("", "EUR", (None, None)),
    ("cheap", "EUR", (None, None)), ("0.30", "€", (None, None)), ("-1", "EUR", (None, None)), ("nan", "EUR", (None, None))])
def test_a_price_needs_a_number_and_a_currency(price, rate, currency, expected):
    assert price(rate, currency) == expected


def test_costs_are_left_out_without_a_price(price):
    price("", "")
    assert routes_history.cost_of(12.0) is None
    price("0.30", "EUR")
    assert routes_history.cost_of(12.0) == 3.6


def test_voices_come_from_the_settings(own):
    own({"voices": {"Storyteller": "voice_made_up_1"}, "personas": {
        "nova": {"voice": "storyteller"}, "sam": {"voice": "voice_made_up_2"}}})
    assert voice_engine.voice_id("STORYTELLER") == voice_engine.voice_id("nova") == "voice_made_up_1"
    assert voice_engine.voice_id("sam") == "voice_made_up_2"
    assert voice_engine.voice_id("voice_any_other") == "voice_any_other"
    assert {"ava", "nova", "sam", "storyteller"} <= set(voice_engine.voice_names())


def test_an_unknown_voice_changes_nothing(own, monkeypatch):
    own({"personas": {"nova": {"voice": "voice_made_up_1"}}})
    monkeypatch.setattr(voice_engine, "ACTIVE_VOICE", "voice_made_up_1")
    said = run(agent.set_persona_voice("bella"))
    assert said.startswith("FAILED") and "nova" in said and voice_engine.ACTIVE_VOICE == "voice_made_up_1"
    run(agent.set_persona_voice("ava"))
    assert voice_engine.ACTIVE_VOICE == voice_engine.EDGE_VOICES["ava"]


def test_voices_that_name_each_other_do_not_hang(own):
    own({"voices": {"a": "b", "b": "a"}, "personas": {"nova": {}}})
    assert voice_engine.voice_id("a") in ("a", "b")


def test_only_a_designed_voice_goes_to_gemini(own, monkeypatch):
    own({"personas": {"nova": {}}})
    monkeypatch.setenv("GEMINI_API_KEY", "x")
    asked = []

    async def gemini(text, voice_id, api_key):
        asked.append(voice_id)
        raise RuntimeError("no sound in this test")

    class Edge:
        def __init__(self, text, voice, **k):
            asked.append(voice)
            raise RuntimeError("no network in this test")

    import edge_tts
    monkeypatch.setattr(voice_engine, "synthesize_gemini_voice", gemini)
    monkeypatch.setattr(edge_tts, "Communicate", Edge)
    for voice in ("af_bella", "voice_made_up_1"):
        with pytest.raises(RuntimeError, match="no network"):
            run(voice_engine.synthesize_speech_ogg("hi", voice=voice))
    assert asked == [voice_engine.EDGE_VOICES["ava"], "voice_made_up_1", voice_engine.EDGE_VOICES["ava"]]


def test_no_database_address_stops_the_start_and_says_why(monkeypatch):
    monkeypatch.setattr(db, "DATABASE_URL", "")
    monkeypatch.setattr(db, "_pool", None)
    with pytest.raises(RuntimeError, match="DATABASE_URL is not set"):
        run(db.get_db_pool())


def test_the_home_check_is_off_until_a_script_is_named(monkeypatch):
    monkeypatch.setenv("HOME_CHECK_SCRIPT", "")
    answer = run(home_check.report())
    assert answer["state"] == "not_set_up" and answer["wanted"] is False and "HOME_CHECK_SCRIPT" in answer["message"]


def test_the_backup_card_reads_one_file(monkeypatch, tmp_path):
    monkeypatch.setattr(routes_server, "BACKUP_STATUS", tmp_path / "status.json")
    assert run(routes_server.server_backups()) == {"status": "no_data"}
    (tmp_path / "status.json").write_text('{"status": "ok"}')
    assert run(routes_server.server_backups()) == {"status": "ok"}


def test_alexa_uses_the_named_speaker():
    pytest.importorskip("alexapy")
    plugin = importlib.import_module("plugins.media_alexa.plugin").AlexaMediaPlugin
    device = lambda name: type("D", (), {"account_name": name})()
    for speaker, serial in (("desk echo", "2"), ("", "1"), ("gone", "1")):
        p = plugin({"speaker": speaker})
        p._devices, p._apis = {"1": device("Hall Echo"), "2": device("The Desk Echo")}, {"1": "api1", "2": "api2"}
        assert p._resolve_device(None)[1] == "api" + serial
