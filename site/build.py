"""Builds the website into _site/ (or the folder given): the front page, and the pages in docs/ as they are.

    pip install markdown-it-py && python site/build.py && python -m http.server -d _site 8088
"""
import html
import re
import shutil
import sys
from pathlib import Path

from markdown_it import MarkdownIt

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
REPO = "https://github.com/Kanakjr/homebot-mark4"
URL = "https://kanakjr.github.io/homebot-mark4/"
DOCS = [("setup", "Setup"), ("plugins", "Plugins"), ("architecture", "How it works")]
# The sidebar, in the app's order: id, title, what it shows at the side, icon
PAGES = [
    ("home", "Home", "", "m4 11 8-7 8 7v8a1.500 1.500 0 0 1-1.500 1.500h-13A1.500 1.500 0 0 1 4 19ZM10 20v-6h4v6"),
    ("today", "Today", "2 to do", "M4 6h16M4 12h16M4 18h10"),
    ("kitchen", "Kitchen", "", "M4 10h12v3a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5ZM16 11l5-3M7 7V4M10 7V4M13 7V4"),
    ("lights", "Lights", "2 on", "M9 18h6M10 21h4M12 3a6 6 0 0 0-3.600 10.800c.6.500 1 1.200 1 2.200h5.200c0-1 .4-1.700 1-2.200A6 6 0 0 0 12 3Z"),
    ("air", "Air", "26°", "M3 9h11a3 3 0 1 0-3-3M3 14h15a3 3 0 1 1-3 3M3 19h7"),
    ("power", "Power", "37 W", "M13 3 5 14h6l-1 7 8-11h-6Z"),
    ("music", "Music", "Playing", "M9 18V6l10-2v12M9 18a2.500 2.500 0 1 1-5 0 2.500 2.500 0 0 1 5 0ZM19 16a2.500 2.500 0 1 1-5 0 2.500 2.500 0 0 1 5 0Z"),
    ("cinema", "Cinema", "", "M4 5h16v14H4ZM8 5v14M16 5v14M4 9.500h4M4 14.500h4M16 9.500h4M16 14.500h4"),
    ("printer", "Printer", "Ready", "m12 3 8 4.500v9L12 21l-8-4.500v-9ZM4 7.500l8 4.500 8-4.500M12 12v9"),
    ("system", "System", "", "M4 5h16v6H4ZM4 13h16v6H4ZM8 8h.01M8 16h.01"),
    ("talk", "Talk", "", "M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4"),
]
DOC_ICONS = {"setup": "M12 4v11M7 11l5 5 5-5M5 20h14", "plugins": "M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0ZM12 17v4", "architecture": "M9 4h6v5H9ZM3 15h6v5H3ZM15 15h6v5h-6ZM12 9v3M6 15v-3h12v3"}
CODE = "m8 8-4 4 4 4M16 8l4 4-4 4"
# A page's own screen: headline, what it says, pictures (file, what it shows)
VIEWS = {
    "today": ("The whole day at a glance.", "Lamps, door, music and air on one line of time. Below it, what needs you.", [("today-light", "The Today page")]),
    "kitchen": ("Dinner, one step at a time.", "Tonight’s dish, the week, and what to buy. It shows how to load and set the cooker, then cooks along with you on every screen. This one shows a sample home.", [("kitchen-light", "The Kitchen page of a sample home")]),
    "lights": ("Every lamp, and ten colours.", "Modes and brightness in one place. The colours are tuned to look right on every lamp.", [("lights-light", "The Lights page")]),
    "air": ("Know what you breathe.", "Dust, temperature and humidity, with the hours that are usually the worst.", [("air-light", "The Air page")]),
    "power": ("See what it costs.", "What the plugs use, next to the same day a week before.", [("power-light", "The Power page")]),
    "music": ("Your music, as things you can hold.", "The record turning now, your playlists as tapes, and a box for the mood you are in.", [("music-light", "The Music page")]),
    "cinema": ("Carry on where you stopped.", "New episodes, and picks for tonight. Needs HomeBot Cinema.", [("cinema-light", "The Cinema page")]),
    "printer": ("Watch it grow.", "The model in 3D as it prints, both cameras, filament and recent prints.", [("printer-light", "The Printer page")]),
    "system": ("The server looks after itself. You can check.", "Containers, tunnel and backups, the network, and what the week was like. These three screens show a sample home.", [("server", "System, Server: containers, backups and tunnel of a sample home"), ("network", "System, Network: speed and connected devices of a sample home"), ("insights", "System, Insights: a week of a sample home")]),
}


def icon(path: str) -> str:
    return f'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="{path}"/></svg>'


def shot(name: str, alt: str) -> str:
    return f'<div class="shot"><img src="img/{name}.webp" alt="{html.escape(alt)}" width="1194" height="834" loading="lazy"></div>'


def shared(current: str = "") -> dict:
    to = "./" if current else ""
    links = "".join(f'<a href="{to}#{i}" data-page="{i}"{" class=apart" if i == "talk" else ""}>{icon(p)}{t}<small>{side}</small></a>' for i, t, side, p in PAGES)
    docs = "".join(f'<a href="{n}.html"{" aria-current=page" if n == current else ""}{" class=apart" if n == "setup" else ""}>{icon(DOC_ICONS[n])}{t}</a>' for n, t in DOCS)
    titles = {i: t for i, t, _, _ in PAGES}
    return {
        "url": URL, "repo": REPO,
        "head": '<meta name="theme-color" content="#eef2fb"><link rel="icon" href="img/icon.png"><link rel="apple-touch-icon" href="img/icon.png"><link rel="stylesheet" href="style.css">',
        "side": f'<header class="side"><div class="now"><a class="brand" href="./"><img src="img/icon.png" alt="" width="34" height="34"><b id="clock">HomeBot</b></a><p id="date"></p><p class="muted" id="status">HomeBot</p></div>'
                f'<button class="menu" id="menu" aria-expanded="false" aria-controls="nav">Menu</button><nav id="nav" aria-label="Main">{links}{docs}<a href="{REPO}">{icon(CODE)}GitHub</a></nav></header>',
        "footer": f'<footer><span>HomeBot is open source, under GPL-3.0.</span><span>Not affiliated with the brands its plugins talk to. <a href="{REPO}/issues">Report a problem</a></span></footer>',
        "views": "".join(f'<section class="view" id="{i}"><h1>{head}</h1><p class="lead">{say}</p>{"".join(shot(*p) for p in pics)}</section>' for i, (head, say, pics) in VIEWS.items()),
        "tiles": "".join(f'<a class="card tile" href="#{i}">{shot(pics[0][0], "")}<b>{titles[i]}</b><span>{head}</span></a>' for i, (head, _, pics) in VIEWS.items()),
    }


def fill(template: str, values: dict) -> str:
    out = re.sub(r"\{\{(\w+)\}\}", lambda m: values[m[1]], (HERE / template).read_text())
    return out


def slug(text: str) -> str:
    return re.sub(r"[^a-z0-9 -]", "", text.lower()).strip().replace(" ", "-")     # as GitHub does it


def page(name: str) -> tuple:
    """docs/<name>.md as (title, contents, body)."""
    body = MarkdownIt("commonmark").enable("table").render((ROOT / f"docs/{name}.md").read_text())
    heads = []

    def head(m):
        text = re.sub("<[^>]+>", "", m[2])
        if m[1] == "2":
            heads.append((slug(html.unescape(text)), text))
        return f'<h{m[1]} id="{slug(html.unescape(text))}">{m[2]}</h{m[1]}>'

    def link(m):
        to = m[1]
        if re.match(r"[a-z]+:|#", to):
            return m[0]
        if to.startswith("../"):
            return f'href="{REPO}/blob/main/{to[3:]}"'
        return f'href="{re.sub(r"[.]md(?=#|$)", ".html", to)}"'

    body = re.sub(r"<h([1-3])>(.*?)</h\1>", head, body)
    body = re.sub(r'href="([^"]+)"', link, body).replace('src="images/', 'src="img/')
    body = re.sub(r"<blockquote>\s*<p>\[!\w+\]\s*", '<blockquote class="note"><p>', body)
    body = body.replace("<table>", '<div class="scroll"><table>').replace("</table>", "</table></div>")
    title = html.unescape(re.sub("<[^>]+>", "", re.search(r"<h1[^>]*>(.*?)</h1>", body)[1]))
    return title, "".join(f'<a href="#{i}">{t}</a>' for i, t in heads), body


def build(out: Path) -> None:
    if out.exists():
        if not (out / ".nojekyll").exists() and any(out.iterdir()):
            sys.exit(f"{out} is not a website made by this script, so it is left alone.")
        shutil.rmtree(out)
    (out / "img").mkdir(parents=True)
    (out / ".nojekyll").touch()
    for name in ("style.css", "app.js"):
        shutil.copy(HERE / name, out)
    for folder in (HERE / "img", ROOT / "docs/images"):
        for f in folder.iterdir():
            shutil.copy(f, out / "img")
    (out / "index.html").write_text(fill("index.html", shared()))
    for name, _ in DOCS:
        title, toc, body = page(name)
        (out / f"{name}.html").write_text(fill("doc.html", {**shared(name), "title": title, "toc": toc, "body": body, "file": f"{name}.html"}))
    print(f"website -> {out}")


if __name__ == "__main__":
    build(Path(sys.argv[1] if len(sys.argv) > 1 else ROOT / "_site").resolve())
