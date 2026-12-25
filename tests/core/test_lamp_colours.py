"""The ten lamp colours, and what each lamp makes of them. Uses the lamps' own libraries, no real lamp."""
import colorsys
from types import SimpleNamespace

import pytest
from kasa import Module
from kasa.interfaces.light import HSV
from pywizlight import PilotBuilder, PilotParser

from core import colours, modes, routes_modes
from plugins.lan_tapo.plugin import _colour_shown

TABLE, BEDSIDE = "light.table_lamp", "light.bedside"
PAIRS = [c for c in colours.CHOICES if c["kind"] == "colour"]


def off_by(a, b):
    return max(abs(x - y) for x, y in zip(a, b))


def tapo(rgb):
    h, s, _ = colorsys.rgb_to_hsv(*(c / 255 for c in rgb))
    lamp = SimpleNamespace(hsv=HSV(round(h * 360), round(s * 100), 60))
    return _colour_shown(SimpleNamespace(modules={Module.Light: lamp}, color_temp=0))


def test_ten_choices_for_both_lamps():
    reply = colours.describe()["colours"]
    assert [c["id"] for c in reply] == ["candle", "warm", "white", "daylight", "ember", "sunset", "rose", "violet", "ocean", "forest"]
    for c in reply:
        assert [x["entity_id"] for x in c["lamps"]] == [TABLE, BEDSIDE]
        assert all(("kelvin" in x) == (c["kind"] == "white") and ("rgb" in x) == (c["kind"] == "colour") for x in c["lamps"])


def test_only_white_and_daylight_leave_the_corner_lamp_alone():
    def off(c):
        look = c["lamps"]["main_light"]
        return modes.switches_corner_off(TABLE, "turn_on", {"rgb": look.get("rgb"), "color_temp": look.get("kelvin")})
    assert [c["id"] for c in colours.CHOICES if not off(c)] == ["white", "daylight"]


@pytest.mark.parametrize("c", PAIRS, ids=lambda c: c["id"])
def test_each_lamp_reports_the_colour_it_was_given(c):
    table, bedside = c["lamps"]["main_light"]["rgb"], c["lamps"]["bedside_light"]["rgb"]
    assert off_by(PilotParser({**PilotBuilder(rgb=tuple(table)).pilot_params, "state": True}).get_rgb(), table) <= 2
    assert off_by(tapo(bedside), bedside) <= 6


@pytest.mark.parametrize("lamp", ["main_light", "bedside_light"])
def test_no_two_colours_of_a_lamp_look_alike(lamp):
    seen = [c["lamps"][lamp]["rgb"] for c in PAIRS]
    assert min(off_by(a, b) for i, a in enumerate(seen) for b in seen[:i]) >= 28


def test_a_white_bedside_lamp_reports_no_colour():
    assert _colour_shown(SimpleNamespace(modules={Module.Light: SimpleNamespace(hsv=HSV(9, 100, 50))}, color_temp=2500)) is None
    assert _colour_shown(SimpleNamespace(modules={}, color_temp=None)) is None


def test_the_route_serves_the_list():
    import asyncio
    assert asyncio.run(routes_modes.list_colours()) == colours.describe()
