"""Every test runs in the same made-up home (home_devices.sample.yaml), never in the one this computer is set up for."""
import shutil
from pathlib import Path

import pytest

from core import personas

SAMPLE = Path(__file__).with_name("home_devices.sample.yaml")
SHIPPED = Path(__file__).resolve().parents[2] / "config"


@pytest.fixture(autouse=True)
def home_config(monkeypatch, tmp_path_factory):
    """Call it with the text of another home_devices.yaml, or with None for a home without one."""
    folder = tmp_path_factory.mktemp("config")
    for name in ("home_devices.default.yaml", "personas.default.yaml"):
        shutil.copy(SHIPPED / name, folder)
    monkeypatch.setattr(personas, "CONFIG_DIR", folder)
    monkeypatch.setattr(personas, "PERSONAS", personas.PERSONAS)
    monkeypatch.setattr(personas, "_HOME_CONFIG", None)

    def use(text):
        file = folder / "home_devices.yaml"
        file.unlink(missing_ok=True)
        if text is not None:
            file.write_text(text, encoding="utf-8")
        monkeypatch.setattr(personas, "_HOME_CONFIG", None)
        return personas.get_home_config()

    use(SAMPLE.read_text(encoding="utf-8"))
    return use
