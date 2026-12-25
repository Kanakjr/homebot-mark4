"""Turns a print's .3mf or .gcode into a small 3D shape: the outside lines of every layer, in their colours.

Runs as its own program (python shape.py IN PLATE OUT), so a large model never holds up HomeBot.

The file: b"HBS1", the header's length (u32), a JSON header {"layers": [[top, thickness], ...] in mm, "colours": ["#RRGGBB"],
"size": [x, y, z]}, then runs: layer u16, colour u8, kind u8 (0 wall, 1 flat top), points u16, width u16 (1/100 mm), then
x, y as i16 in 1/100 mm from the middle. Little endian.
"""

import json
import math
import re
import struct
import sys
import zipfile
from typing import Iterable, List, Tuple

MAX_POINTS = 170_000
KINDS = {"Outer wall": 0, "Overhang wall": 0, "Top surface": 1}
WORD = re.compile(r"([XYZEIJ])(-?\d*\.?\d+)")
Point = Tuple[float, float]


def arc(a: Point, b: Point, i: float, j: float, clockwise: bool) -> List[Point]:
    """Points along a G2/G3, ending on b."""
    cx, cy = a[0] + i, a[1] + j
    r = math.hypot(i, j)
    start, end = math.atan2(a[1] - cy, a[0] - cx), math.atan2(b[1] - cy, b[0] - cx)
    turn = (start - end if clockwise else end - start) % (2 * math.pi) or 2 * math.pi
    step = 2 * math.acos(max(0.5, 1 - 0.03 / r)) if r > 0.03 else math.pi / 2
    n = max(1, min(64, math.ceil(turn / step)))
    sign = -1 if clockwise else 1
    return [(cx + r * math.cos(start + sign * turn * k / n), cy + r * math.sin(start + sign * turn * k / n)) for k in range(1, n)] + [b]


def thin(points: List[Point], tolerance: float) -> List[Point]:
    """Leaves out points that change the line by less than the tolerance."""
    keep, stack = {0, len(points) - 1}, [(0, len(points) - 1)]
    while stack:
        lo, hi = stack.pop()
        (ax, ay), (bx, by) = points[lo], points[hi]
        dx, dy = bx - ax, by - ay
        length = math.hypot(dx, dy)
        far, at = tolerance, -1
        for k in range(lo + 1, hi):
            px, py = points[k][0] - ax, points[k][1] - ay
            d = abs(px * dy - py * dx) / length if length > 1e-6 else math.hypot(px, py)
            if d > far:
                far, at = d, k
        if at >= 0:
            keep.add(at)
            stack += [(lo, at), (at, hi)]
    return [points[k] for k in sorted(keep)]


def read(lines: Iterable[str]):
    """(layers, colours, runs), a run being [layer, colour, kind, width, points]."""
    layers, colours, runs = [], ["#C8CCD4"], []
    x = y = 0.0
    tool, kind, width, relative, run = 0, None, 0.42, False, None
    for line in lines:
        c = line[0] if line else ""
        if c == "G" and line[1:3] in ("0 ", "1 ", "2 ", "3 "):
            w = dict(WORD.findall(line.split(";", 1)[0]))
            nx, ny = float(w.get("X", 0 if relative else x)), float(w.get("Y", 0 if relative else y))
            if relative:
                nx, ny = x + nx, y + ny
            moved = "X" in w or "Y" in w
            if moved and kind is not None and layers and float(w.get("E", 0)) > 0:
                if run is None:
                    run = [len(layers) - 1, tool, kind, width, [(x, y)]]
                    runs.append(run)
                if line[1] in "23" and ("I" in w or "J" in w):
                    run[4] += arc((x, y), (nx, ny), float(w.get("I", 0)), float(w.get("J", 0)), line[1] == "2")
                else:
                    run[4].append((nx, ny))
            elif moved:
                run = None
            x, y = nx, ny
        elif c == ";":
            if line.startswith("; FEATURE: "):
                kind, run = KINDS.get(line[11:].strip()), None
            elif line.startswith("; CHANGE_LAYER"):
                kind, run = None, None
                layers.append([0.0, 0.2])
            elif line.startswith("; Z_HEIGHT: ") and layers:
                layers[-1][0] = float(line[12:])
            elif line.startswith("; LAYER_HEIGHT: ") and layers:
                layers[-1][1] = float(line[16:])
            elif line.startswith("; LINE_WIDTH: "):
                width, run = float(line[14:]), None
            elif line.startswith("; filament_colour = "):
                colours = [h[:7] if re.match(r"#[0-9A-Fa-f]{6}", h) else "#C8CCD4" for h in line[20:].strip().split(";")] or colours
        elif c in ("T", " ") and (m := re.match(r"\s*T(\d+)\s*(;|$)", line)) and int(m[1]) < 64:
            tool, run = int(m[1]), None  # 255 and 1000 are the printer's own; the first spool's line is indented
        elif line.startswith("G90"):
            relative = False
        elif line.startswith("G91"):
            relative = True
    return layers, colours, [r for r in runs if len(r[4]) > 1]


def pack(layers, colours, runs) -> bytes:
    if not runs:
        raise ValueError("no walls")
    tolerance, every = 0.03, 1
    while True:
        small = [[*r[:4], thin(r[4], tolerance)] for r in runs if r[0] % every == 0 or r[2] == 1]
        if sum(len(r[4]) for r in small) <= MAX_POINTS or every >= 8:
            break
        if tolerance < 0.06:
            tolerance = 0.06
        else:
            every *= 2  # thicker layers, as a slicer's own preview does with a big model
    if every > 1:
        layers = [[layers[min(i - i % every + every, len(layers)) - 1][0], sum(h for _, h in layers[i - i % every:i - i % every + every])]
                  if i % every == 0 else layer for i, layer in enumerate(layers)]
    xs = [p[0] for r in small for p in r[4]]
    ys = [p[1] for r in small for p in r[4]]
    mx, my = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
    top = max(layers[r[0]][0] for r in small)
    head = json.dumps({"layers": [[round(a, 3), round(b, 3)] for a, b in layers], "colours": colours,
                       "size": [round(max(xs) - min(xs), 2), round(max(ys) - min(ys), 2), round(top, 2)]}, separators=(",", ":")).encode()
    out = bytearray(b"HBS1" + struct.pack("<I", len(head)) + head)
    limit = lambda v: max(-32767, min(32767, round(v * 100)))
    for layer, tool, kind, width, points in small:
        for k in range(0, len(points) - 1, 65000):
            part = points[k:k + 65001]
            out += struct.pack("<HBBHH", layer, tool if tool < len(colours) else 0, kind, len(part), round(width * 100))
            for px, py in part:
                out += struct.pack("<hh", limit(px - mx), limit(py - my))
    return bytes(out)


def main(source: str, plate: str, target: str) -> None:
    if zipfile.is_zipfile(source):
        with zipfile.ZipFile(source) as z, z.open(f"Metadata/plate_{int(plate)}.gcode") as f:
            shape = pack(*read(line.decode("utf-8", "replace") for line in f))
    else:
        with open(source, encoding="utf-8", errors="replace") as f:
            shape = pack(*read(f))
    with open(target, "wb") as f:
        f.write(shape)


if __name__ == "__main__":
    main(*sys.argv[1:4])
