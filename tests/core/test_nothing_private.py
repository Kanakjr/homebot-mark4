"""Nothing that belongs to one home gets into the files that are released, and none of them needs a file that is not."""
import re
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
# Kept in the private repository only
NOT_RELEASED = (
    "imggen/", "tests/imggen/", "tests/llm/", "tests/fetch_", ".agents/", "transcoder/",
    "dashboard/app/transcoder/", "dashboard/app/api/transcoder/", "config/imggen_models", "data/", "core/migrate_legacy.py",
    "scripts/generate_and_send_perspectives.py", "scripts/export_training_dataset.py",
)
MAC = r"(?<![0-9A-Za-z])[0-9A-Fa-f]{2}(?:([:_-])[0-9A-Fa-f]{2})(?:\1[0-9A-Fa-f]{2}){4}(?![0-9A-Za-z])"
RULES = {
    "a home folder": r"/(?:Users|home)/(?!(?:me|you|user|someone|runner|node|app|postgres)\b)[A-Za-z0-9_.-]+/",
    "a hardware address": MAC,
    "a designed voice": r"\bvoice_(?=[A-Za-z0-9]*\d)[A-Za-z0-9]{12,}\b",
    "a personal email address": r"[\w.+-]+@(?:gmail|googlemail|icloud|me|yahoo|outlook|hotmail|live|proton|protonmail)\.\w+",
    "a password in a database address": r"postgres(?:ql)?://\w+:(?!CHOOSE_A_PASSWORD@)[^\s@{$<\"']+@",
    "a bot token": r"\b\d{8,10}:[A-Za-z0-9_-]{35}\b",
}
PRIVATE_IMPORT = re.compile(r"^\s*(?:from|import)\s+(?:imggen|transcoder)\b", re.M)


def made_up(address: str) -> bool:
    """aa:bb:cc:dd:ee:01, 02:00:00:00:00:01 and the like: few different bytes, or a run of pairs."""
    pairs = re.split("[:_-]", address.lower())
    return len(set(pairs)) <= 3 or sum(len(set(p)) == 1 for p in pairs) >= 4 or pairs[:3] in (["00", "11", "22"], ["12", "34", "56"])


def private(text: str):
    for what, rule in RULES.items():
        for m in re.finditer(rule, text):
            if not (rule is MAC and made_up(m[0])):
                yield what, text.count("\n", 0, m.start()) + 1


def released():
    names = subprocess.run(["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"], cwd=ROOT, capture_output=True, text=True).stdout.split("\0")
    if not any(names):
        pytest.skip("not a git checkout")
    for name in filter(None, names):
        path = ROOT / name
        if not name.startswith(NOT_RELEASED) and path.is_file() and path != Path(__file__).resolve():
            data = path.read_bytes()
            if b"\0" not in data[:4096]:
                yield name, data.decode("utf-8", errors="ignore")


def test_no_private_value_in_a_released_file():
    # the place only: a failing test must not print the value into a log
    found = [f"{name}:{line} {what}" for name, text in released() for what, line in private(text)]
    assert not found, "\n".join(found)


def test_no_released_file_imports_a_private_one():
    assert [n for n, text in released() if n.endswith(".py") and PRIVATE_IMPORT.search(text)] == []


@pytest.mark.parametrize("text", [
    "/Users/" + "alex/thing", "/home/" + "alex/thing", "9c:53:22" + ":1f:a0:7e", "router_9c_53_22" + "_1f_a0_7e", "9C-53-22" + "-1F-A0-7E",
    "voice_" + "k3Jd92mQpX71", "alex.b@" + "gmail.com", "postgresql://bot:" + "hunter2@localhost/bot", "123456789:" + "A" * 35])
def test_the_rules_find_them(text):
    assert list(private(f"x\ny = '{text}'\n")) and next(private(f"x\ny = '{text}'\n"))[1] == 2


@pytest.mark.parametrize("text", [
    "aa:bb:cc:dd:ee:01", "02:00:00:00:00:01", "someone@example.com", "voice_your_id_here", "~/HomeBot/data", "2026-12-25-10-11-12",
    "postgresql://homebot:CHOOSE_A_PASSWORD@localhost:5432/homebot"])
def test_the_rules_let_made_up_ones_through(text):
    assert not list(private(text))
