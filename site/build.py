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
# page, title, has a dark picture, what it says, icon
PAGES = [
    ("home", "Home", True, "The room, its lamps, the air, power, camera and music on one screen.", "m4 11 8-7 8 7v8a1.500 1.500 0 0 1-1.500 1.500h-13A1.500 1.500 0 0 1 4 19ZM10 20v-6h4v6"),
    ("today", "Today", False, "The whole day at a glance: lamps, door, music and air, and what needs you.", "M4 6h16M4 12h16M4 18h10"),
    ("lights", "Lights", False, "Modes, brightness, and ten colours tuned to look right on every lamp.", "M9 18h6M10 21h4M12 3a6 6 0 0 0-3.600 10.800c.6.500 1 1.200 1 2.200h5.200c0-1 .4-1.700 1-2.200A6 6 0 0 0 12 3Z"),
    ("music", "Music", False, "The record turning now, your playlists as tapes, and a box for the mood you are in.", "M9 18V6l10-2v12M9 18a2.500 2.500 0 1 1-5 0 2.500 2.500 0 0 1 5 0ZM19 16a2.500 2.500 0 1 1-5 0 2.500 2.500 0 0 1 5 0Z"),
    ("cinema", "Cinema", False, "Carry on where you stopped, new episodes, and tonight’s picks. Needs HomeBot Cinema.", "M4 5h16v14H4ZM8 5v14M16 5v14M4 9.500h4M4 14.500h4M16 9.500h4M16 14.500h4"),
    ("printer", "Printer", False, "The model in 3D, as it grows. Then filament and recent prints.", "m12 3 8 4.500v9L12 21l-8-4.500v-9ZM4 7.500l8 4.500 8-4.500M12 12v9"),
    ("air", "Air", False, "Dust, temperature and humidity, with the hours that are usually the worst.", "M3 9h11a3 3 0 1 0-3-3M3 14h15a3 3 0 1 1-3 3M3 19h7"),
    ("power", "Power", False, "What the plugs use and cost, next to the same day a week before.", "M13 3 5 14h6l-1 7 8-11h-6Z"),
]


def icon(path: str) -> str:
    return f'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="{path}"/></svg>'


def shared(current: str = "") -> dict:
    links = "".join(f'<a href="{n}.html"{" aria-current=page" if n == current else ""}>{t}</a>' for n, t in DOCS)
    return {
        "url": URL, "repo": REPO,
        "head": '<meta name="theme-color" content="#eef2fb"><link rel="icon" href="img/icon.png"><link rel="apple-touch-icon" href="img/icon.png"><link rel="stylesheet" href="style.css">\n'
                '<script>{let t="auto";try{t=localStorage.theme||t}catch{}document.documentElement.dataset.theme=t==="auto"?(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"):t}</script>',
        "top": f'<header class="top wrap"><a class="brand" href="./"><img src="img/icon.png" alt="" width="36" height="36">HomeBot</a><nav aria-label="Main">{links}<a href="{REPO}">GitHub</a></nav>'
               '<div class="seg" role="group" aria-label="Theme"><button data-set="light">Light</button><button data-set="dark">Dark</button><button data-set="auto">Auto</button></div></header>',
        "footer": f'<footer class="wrap"><span>HomeBot is open source, under GPL-3.0.</span><span>Not affiliated with the brands its plugins talk to. <a href="{REPO}/issues">Report a problem</a></span></footer>',
        "tabs": "".join(f'<button role="tab" id="tab-{n}" aria-controls="panel" aria-selected="{str(i == 0).lower()}" data-shot="{n}" data-dark="{"yes" if dark else "no"}" data-say="{html.escape(say)}">{icon(path)}{title}</button>'
                        for i, (n, title, dark, say, path) in enumerate(PAGES)),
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
