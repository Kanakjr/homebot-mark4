"""The print shelf against a pretend printer: nothing here reaches the real one."""

import asyncio
import io
import json
import time
import zipfile
from datetime import datetime

import pytest

from core.plugin_manager import plugin_manager
from plugins.lan_bambu import prints, shape
from plugins.lan_bambu.plugin import BambuPrinterPlugin

JOB = "Meshy_AI_vinyl_figure_boy_20261021_part-segmentation_split-4_plate_3"
GCODE = b"; HEADER_BLOCK_START\n; model printing time: 3h 30m 1s; total estimated time: 3h 37m 9s\n; total filament weight [g] : 60.44,7.50\n; HEADER_BLOCK_END\n"
MOVES = b"""; filament_colour = #EEAECD;#0000FF
G91
G2 I1 J0 X2 Y0 E5
G90
    T1
T1000
; CHANGE_LAYER
; Z_HEIGHT: 0.2
; LAYER_HEIGHT: 0.2
; LINE_WIDTH: 0.5
G1 X10 Y10 F9000
; FEATURE: Support
G1 X90 Y90 E1
G1 X10 Y10
; FEATURE: Outer wall
G1 X20 Y10 E.4
G1 X20.001 Y15 E.2
G1 X20 Y20 E.2
G1 E-.8
G1 X12 Y20
G3 X12 Y20 I-1 J0 E.3
; WIPE_START
G1 X13 Y20 E-.1
; CHANGE_LAYER
; Z_HEIGHT: 0.36
; LAYER_HEIGHT: 0.16
T0
; FEATURE: Inner wall
G1 X10 Y10 E1
; FEATURE: Top surface
G1 X20 Y10 E.4
T255
; FEATURE: Custom
G1 X200 Y200 E9
"""


def png(blank=False):
    from PIL import Image

    im = Image.new("RGBA", (64, 64), (0, 0, 0, 0))
    if not blank:
        im.paste((255, 0, 0, 255), (10, 20, 30, 60))
    out = io.BytesIO()
    im.save(out, "PNG")
    return out.getvalue()


class OneWay(io.BytesIO):
    """Cannot go back, so the zip has to put each size behind its file, as Bambu's do."""

    def seekable(self):
        return False

    def seek(self, *a):
        raise io.UnsupportedOperation

    def tell(self):
        raise io.UnsupportedOperation


def project(plates, geometry=b"x" * 400_000, blank=False, kind=OneWay):
    out = kind()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_STORED) as z:
        z.writestr("[Content_Types].xml", "<x/>")
        for i in plates:
            z.writestr(f"Metadata/plate_{i}.png", png(blank), zipfile.ZIP_DEFLATED)
        z.writestr("3D/3dmodel.model", geometry)
    return out.getvalue()


class Printer:
    def __init__(self):
        self.files, self.sent, self.logins, self.down = {}, {}, 0, False

    def add(self, name, data, when):
        self.files[name] = (data, when)

    def job(self, name=JOB, plate=3, when=None, data=None, gcode=GCODE):
        when = when or datetime(datetime.now().year - 1, 10, 22, 11, 55)
        self.add(f"{plate}_{name}.bbl", json.dumps({"file path": f"/sdcard/cache/{name}.3mf", "subtask_name": name}).encode(), when)
        if data is not None:
            self.add(f"{name}.3mf", data, when)
        if gcode:
            self.add(f"{name}_plate_{plate}.gcode", gcode, when)

    def __call__(self, host, code):
        if self.down:
            raise OSError("no route")
        self.logins += 1
        return Session(self)


class Session:
    def __init__(self, p):
        self.p = p

    def retrlines(self, cmd, add):
        for name, (data, when) in self.p.files.items():
            add(f"-rw-rw-rw-   1 root  root  {len(data):>9} {when:%b %d  %Y} {name}")

    def retrbinary(self, cmd, write):
        write(self.p.files[cmd.split("/cache/")[1]][0])

    def voidcmd(self, cmd):
        assert cmd == "TYPE I"

    def ntransfercmd(self, cmd):
        assert cmd.startswith("RETR /cache/")
        name = cmd.split("/cache/")[1]
        printer, body = self.p, io.BytesIO(self.p.files[name][0])

        class Conn:
            def recv(self, n):
                d = body.read(min(n, 8192))
                printer.sent[name] = printer.sent.get(name, 0) + len(d)
                return d

            def close(self):
                pass

        return Conn(), None

    def close(self):
        pass


@pytest.fixture
def printer():
    return Printer()


@pytest.fixture
def shelf(tmp_path, printer):
    return prints.PrintShelf(str(tmp_path / "prints"), lambda: "printer", "code", printer)


@pytest.mark.parametrize("kind", [OneWay, io.BytesIO])
def test_a_print_gets_its_picture_time_and_weight_from_the_start_of_the_files(shelf, printer, kind):
    data = project([1, 2, 3], kind=kind)
    assert bool(data[6] & 8) == (kind is OneWay)
    printer.job(data=data)
    assert shelf.refresh()
    [p] = shelf.prints
    assert (p["title"], p["plate"], p["minutes"], p["grams"], p["picture"]) == ("Vinyl figure boy", 3, 217, 67.9, True)
    assert printer.sent[JOB + ".3mf"] < len(data) / 4
    from PIL import Image
    assert Image.open(shelf.picture_path(p["id"])).size == (20, 40)
    assert shelf.find(JOB) == p and shelf.find("") is None and shelf.find("else") is None


def test_nothing_is_read_twice_and_everything_survives_a_restart(shelf, printer):
    printer.job(data=project([3]), gcode=GCODE + MOVES)
    shelf.refresh()
    sent = dict(printer.sent)
    shelf.refresh()
    assert printer.sent == sent
    printer.files.clear()  # the printer cleans up
    again = prints.PrintShelf(shelf.folder, lambda: "printer", "code", printer)
    assert again.refresh() and again.prints == shelf.prints and again.picture_path(again.prints[0]["id"])


def test_a_picture_that_arrives_late_is_picked_up_and_a_missing_one_is_given_up_on(shelf, printer):
    printer.job(data=None)
    shelf.refresh()
    assert not shelf.prints[0]["picture"] and shelf.picture_path(shelf.prints[0]["id"]) is None
    printer.job(data=project([3]))
    shelf.refresh()
    assert shelf.prints[0]["picture"] and len(shelf.prints) == 1
    printer.job("gone", 1)
    for _ in range(6):
        shelf.refresh()
    assert shelf.find("gone")["tries"] == 3


@pytest.mark.parametrize("data", [b"", b"not a zip at all, just words" * 9, project([1]), project([3], blank=True), project([3])[:90]])
def test_a_broken_blank_or_wrong_project_leaves_no_picture_and_no_error(shelf, printer, data):
    printer.job(data=data)
    assert shelf.refresh()
    assert shelf.prints[0]["picture"] is False and shelf.prints[0]["minutes"] == 217


def test_an_unreachable_printer_keeps_what_is_there(shelf, printer):
    printer.job(data=project([3]))
    shelf.refresh()
    before = list(shelf.prints)
    printer.down = True
    assert shelf.refresh() is False and shelf.prints == before


def test_only_the_newest_are_kept(shelf, printer, monkeypatch):
    monkeypatch.setattr(prints, "KEEP", 3)
    year = datetime.now().year - 1
    for i in range(5):
        printer.job(f"thing {i}", 1, datetime(year, 5, 1 + i), project([1]))
        shelf.refresh()
    assert [p["title"] for p in shelf.prints] == ["Thing 4", "Thing 3", "Thing 2"]
    import os
    assert len([f for f in os.listdir(shelf.folder) if f.endswith(".png")]) == 3


@pytest.mark.parametrize("name, title", [
    (JOB, "Vinyl figure boy"),
    ("Meshy_AI_vinyl_figure_boy_20261021_part-segmentation_split-4.stl_1", "Vinyl figure boy"),
    ("Meshy_AI_Toy_Boat_Collector_20261018_part-segmentation_split_plate_2", "Toy Boat Collector"),
    ("canon%20hot%20shoe_plate_1", "Canon hot shoe"), ("Latest version", "Latest version"),
    ("dji-filter-adapter-v2", "Dji-filter-adapter-v2"), ("", "Unnamed print"),
])
def test_names_are_tidied(name, title):
    assert prints.tidy(name) == title


def test_dates_without_a_year():
    now = datetime(2026, 12, 25, 12)
    line = "-rw-rw-rw-   1 root  root        1 {} a b.bbl"
    assert prints.listed(line.format("Oct 24 10:30"), now) == ("a b.bbl", datetime(2026, 10, 24, 10, 30).timestamp(), 1)
    assert prints.listed(line.format("Dec 30 10:30"), now)[1] == datetime(2025, 12, 30, 10, 30).timestamp()
    assert prints.listed(line.format("Aug 15  2025"), now)[1] == datetime(2025, 8, 15).timestamp()
    assert prints.listed("total 3", now) is None


def test_the_plugin_reads_at_the_start_and_end_of_a_job(tmp_path, monkeypatch):
    async def go():
        b = BambuPrinterPlugin({"serial": "x", "access_code": "x"})
        calls = []
        monkeypatch.setattr(b.shelf, "refresh", lambda job: calls.append(1) or True)

        async def tick(job, now):
            b._keep_shelf(job, bool(job), now)
            await b._shelf_task

        await tick("", 1000); assert len(calls) == 1      # once after a start
        await tick("", 1015); assert len(calls) == 1
        await tick("a", 1030); assert len(calls) == 2     # a job begins
        await tick("a", 1045); assert len(calls) == 2
        await tick("a", 1080); assert len(calls) == 3     # still no picture
        b.shelf.prints = [{"name": "a", "picture": True, "tries": 1, "model": True}]
        await tick("a", 1130); assert len(calls) == 4
        await tick("a", 1180); assert len(calls) == 4     # it has one now
        await tick("", 1200); assert len(calls) == 5      # it ended
        await tick("a", 1300); assert len(calls) == 6     # the same job again
    asyncio.run(go())


def test_the_addresses_say_what_is_printing_and_give_only_known_pictures(shelf, printer, monkeypatch):
    from fastapi import HTTPException

    from plugins.lan_bambu import routes

    printer.job(data=project([3]), gcode=GCODE + MOVES)
    shelf.refresh()
    b = BambuPrinterPlugin({"serial": "x", "access_code": "x"})
    b.shelf = shelf
    monkeypatch.setattr(plugin_manager, "get_plugin", lambda name: b)
    pid = shelf.prints[0]["id"]
    ask = lambda: asyncio.run(routes.printer_prints())
    assert ask()["current"] is None and "name" not in ask()["prints"][0]
    b._latest_telemetry.update(gcode_state="RUNNING", subtask_name=JOB, last_seen=time.time())
    assert ask()["current"] == pid
    b._latest_telemetry["last_seen"] = 0
    assert ask()["current"] is None
    assert asyncio.run(routes.printer_print_picture(pid)).path.endswith(pid + ".png")
    assert ask()["prints"][0]["model"] is True
    assert asyncio.run(routes.printer_print_model(pid)).path.endswith(pid + ".shape")
    for bad in ("nope", "../prints", "prints.json"):
        with pytest.raises(HTTPException):
            asyncio.run(routes.printer_print_picture(bad))
        with pytest.raises(HTTPException):
            asyncio.run(routes.printer_print_model(bad))


def unpack(d):
    import struct
    assert d[:4] == b"HBS1"
    n = struct.unpack("<I", d[4:8])[0]
    at, runs = 8 + n, []
    while at < len(d):
        layer, colour, kind, count, width = struct.unpack("<HBBHH", d[at:at + 8])
        runs.append((layer, colour, kind, width, [struct.unpack("<hh", d[k:k + 4]) for k in range(at + 8, at + 8 + 4 * count, 4)]))
        at += 8 + 4 * count
    assert at == len(d)
    return json.loads(d[8:8 + n]), runs


def test_a_shape_is_the_outside_of_every_layer_in_its_colour():
    head, runs = unpack(shape.pack(*shape.read(MOVES.decode().splitlines(True))))
    assert head["layers"] == [[0.2, 0.2], [0.36, 0.16]] and head["colours"] == ["#EEAECD", "#0000FF"] and head["size"] == pytest.approx([10, 11, 0.36], abs=0.05)
    assert [r[:4] for r in runs] == [(0, 1, 0, 50), (0, 1, 0, 50), (1, 0, 1, 50)]  # no supports, inner walls or purging
    assert len(runs[0][4]) == 3, "a point on a straight line is left out"
    ring = runs[1][4]
    assert len(ring) > 10 and ring[0] == ring[-1] and max(x for x, _ in ring) - min(x for x, _ in ring) == pytest.approx(200, abs=8)


def test_a_huge_model_is_thinned_and_an_empty_one_refused(monkeypatch):
    lines = ["; CHANGE_LAYER\n; Z_HEIGHT: %.1f\n; LAYER_HEIGHT: 0.2\n; FEATURE: Outer wall\nG1 X0 Y0\nG1 X9 Y0 E1\nG1 X9 Y9 E1\nG1 X0 Y0 E1\n" % (0.2 * i + 0.2) for i in range(40)]
    monkeypatch.setattr(shape, "MAX_POINTS", 90)
    head, runs = unpack(shape.pack(*shape.read("".join(lines).splitlines(True))))
    assert [r[0] for r in runs] == list(range(0, 40, 2)) and head["layers"][0] == [0.4, 0.4] and head["layers"][38] == [8.0, 0.4]
    with pytest.raises(ValueError):
        shape.pack(*shape.read(["G1 X1 Y1 E1\n"]))


def test_only_the_print_being_shown_gets_a_shape(shelf, printer):
    year = datetime.now().year - 1
    printer.job("old", 1, datetime(year, 5, 1), project([1]), GCODE + MOVES)
    printer.job("new", 1, datetime(year, 5, 9), project([1]), GCODE + MOVES)
    assert shelf.refresh()
    new, old = shelf.prints
    assert new["model"] and not old.get("model") and unpack(open(shelf.model_path(new["id"]), "rb").read())[1]
    assert shelf.model_path(old["id"]) is None
    shelf.refresh("old")
    assert shelf.model_path(old["id"])
    import os
    assert not [f for f in os.listdir(shelf.folder) if f.endswith((".part", ".made", ".new"))]


def test_a_print_without_walls_is_tried_twice_and_left_with_its_picture(shelf, printer):
    printer.job(data=project([3]))
    for _ in range(4):
        shelf.refresh()
    [p] = shelf.prints
    assert p["picture"] and not p["model"] and p["model_tries"] == 2 and not shelf.wants_model(p)
