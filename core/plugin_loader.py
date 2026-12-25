"""Finds the plugins and loads the ones that are switched on. The core never imports a plugin by name.

Every folder in plugins/ describes itself in a plugin.json:

    id, name, description
    configKey       its section in config/plugins.yaml
    entry           "module:Class", inside the folder
    defaultEnabled  on without a section (only for plugins that need nothing set up)
    platforms       sys.platform names; left out = any
    requirements    pip packages only this plugin needs
    settings        {name: {"required": true, "env": "NAME", "aliases": [...], "about": "..."}}
    capabilities    how its devices count: brightnessMax (255 when not percent), lowestPercent (dimmer than this does
                    not work), display (a screen: has an input, and its "off" may only be the computer sleeping),
                    part (what it adds to the apps: printer, wifi, monitor, music or downloads)
    routes          true when the folder has a routes.py with a `router`

A plugin is on when its section says `enabled: true`, or has settings and does not say `enabled: false`, or when all
its required settings come from the environment. One that is on but lacks a setting or a package is reported as
"needs setup", and one that breaks as "error": neither stops the server.

    python -m core.plugin_loader --requirements [--all]     packages for the plugins that are on (or for all)

Standard library only (and PyYAML to read the config), so the command works before any plugin's packages exist.
"""
from __future__ import annotations

import importlib
import json
import logging
import os
import sys
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional

logger = logging.getLogger("homebot.plugin_loader")

ROOT = Path(__file__).resolve().parent.parent
PLUGINS_DIR = ROOT / "plugins"

ON, OFF, NEEDS_SETUP, UNSUPPORTED, ERROR = "on", "off", "needs_setup", "unsupported", "error"


@dataclass(frozen=True)
class Manifest:
    id: str
    name: str
    config_key: str
    entry: str
    folder: str
    description: str = ""
    default_enabled: bool = False
    platforms: tuple = ()
    requirements: tuple = ()
    settings: Dict[str, Dict[str, Any]] = field(default_factory=dict)
    capabilities: Dict[str, Any] = field(default_factory=dict)
    routes: bool = False


@dataclass
class Status:
    manifest: Manifest
    state: str
    reason: str = ""
    asked_for: bool = True      # false for one that is on by itself, without a section in plugins.yaml


_statuses: List[Status] = []


def config_path() -> Path:
    return Path(os.getenv("HOMEBOT_ROOT") or ROOT) / "config" / "plugins.yaml"


def read_config(path: Optional[Path] = None) -> Dict[str, Any]:
    path = path or config_path()
    if not path.exists():
        return {}
    import yaml
    try:
        config = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
        if not isinstance(config, dict):
            raise ValueError("it must be a list of named sections")
        return config
    except Exception as e:
        logger.error("Could not read %s, so only plugins set up in the environment can load: %s", path, e)
        return {}


def read_manifest(path: Path) -> Manifest:
    raw = json.loads(path.read_text(encoding="utf-8"))
    entry = raw["entry"]
    if entry.count(":") != 1:
        raise ValueError(f"entry must be 'module:Class', not {entry!r}")
    return Manifest(
        id=raw["id"], name=raw["name"], config_key=raw["configKey"], entry=entry, folder=path.parent.name,
        description=raw.get("description", ""), default_enabled=bool(raw.get("defaultEnabled", False)),
        platforms=tuple(raw.get("platforms", ())), requirements=tuple(raw.get("requirements", ())),
        settings=dict(raw.get("settings", {})),
        capabilities=dict(raw.get("capabilities", {})), routes=bool(raw.get("routes", False)))


def manifests(folder: Optional[Path] = None) -> List[Manifest]:
    """Every plugin that describes itself, in folder order. One bad manifest leaves out only its own plugin."""
    found: Dict[str, Manifest] = {}
    for path in sorted((folder or PLUGINS_DIR).glob("*/plugin.json")):
        try:
            manifest = read_manifest(path)
            if manifest.id in found:
                raise ValueError(f"id {manifest.id!r} is already used by {found[manifest.id].folder}")
            found[manifest.id] = manifest
        except Exception as e:
            logger.error("Plugin folder %s left out, bad plugin.json: %r", path.parent.name, e)
    return list(found.values())


@lru_cache(maxsize=1)
def _capabilities() -> Dict[str, Dict[str, Any]]:
    return {m.id: m.capabilities for m in manifests()}


def capabilities(plugin_id: Optional[str]) -> Dict[str, Any]:
    """What a plugin says about its devices. The files do not change while the server runs, so they are read once."""
    return _capabilities().get(plugin_id or "", {})


def _empty(value: Any) -> bool:
    return value is None or value == [] or value == {} or (isinstance(value, str) and not value.strip())


def missing_settings(manifest: Manifest, section: Dict[str, Any]) -> List[str]:
    """Names of the required settings that neither the config nor the environment gives."""
    out = []
    for name, spec in manifest.settings.items():
        if not spec.get("required"):
            continue
        given = [section.get(key) for key in (name, *spec.get("aliases", ()))]
        if spec.get("env"):
            given.append(os.getenv(spec["env"]))
        if all(_empty(v) for v in given):
            out.append(name)
    return out


def _says_yes(value: Any) -> bool:
    if isinstance(value, str):      # enabled: "false"
        return value.strip().lower() in ("true", "yes", "on", "1")
    return bool(value)


def is_enabled(manifest: Manifest, config: Dict[str, Any]) -> bool:
    section = config.get(manifest.config_key)
    if isinstance(section, dict) and "enabled" in section:
        return _says_yes(section["enabled"])
    if section:
        return True
    needed = any(spec.get("required") for spec in manifest.settings.values())
    return manifest.default_enabled or (needed and not missing_settings(manifest, {}))


def _build(manifest: Manifest, section: Dict[str, Any], package: str) -> Any:
    module_name, class_name = manifest.entry.split(":")
    module = importlib.import_module(f"{package}.{manifest.folder}.{module_name}")
    plugin = getattr(module, class_name)(section)
    if plugin.id != manifest.id:
        raise ValueError(f"the class calls itself {plugin.id!r}, plugin.json says {manifest.id!r}")
    return plugin


def _load_one(manifest: Manifest, config: Dict[str, Any], package: str) -> tuple:
    if not is_enabled(manifest, config):
        return Status(manifest, OFF), None
    if manifest.platforms and sys.platform not in manifest.platforms:
        return Status(manifest, UNSUPPORTED, f"works only on {', '.join(manifest.platforms)}"), None
    section = config.get(manifest.config_key) or {}
    if not isinstance(section, dict):
        return Status(manifest, NEEDS_SETUP, f"'{manifest.config_key}' in plugins.yaml must hold named settings"), None
    missing = missing_settings(manifest, section)
    if missing:
        return Status(manifest, NEEDS_SETUP, f"missing settings: {', '.join(missing)}"), None
    try:
        return Status(manifest, ON), _build(manifest, section, package)
    except ModuleNotFoundError as e:
        wanted = (e.name or "").split(".")[0]
        if wanted not in ("core", package.split(".")[0]):
            return Status(manifest, NEEDS_SETUP, f"missing package: {wanted}"), None
        logger.exception("Plugin %s could not be loaded", manifest.id)
        return Status(manifest, ERROR, f"could not be loaded ({type(e).__name__}); see the log"), None
    except Exception as e:
        logger.exception("Plugin %s could not be loaded", manifest.id)
        return Status(manifest, ERROR, f"could not be loaded ({type(e).__name__}); see the log"), None


def load(manager: Any, config: Optional[Dict[str, Any]] = None, folder: Optional[Path] = None,
         package: str = "plugins") -> List[Status]:
    """Register every plugin that is on with the manager, and remember what became of each."""
    config = read_config() if config is None else config
    statuses = []
    for manifest in manifests(folder):
        status, plugin = _load_one(manifest, config, package)
        if plugin is not None:
            manager.register(plugin)
        elif status.state != OFF:
            logger.warning("Plugin %s is not running (%s): %s", manifest.id, status.state, status.reason)
        status.asked_for = not manifest.default_enabled or bool(config.get(manifest.config_key))
        statuses.append(status)
    _statuses[:] = statuses
    logger.info("Plugins on: %s", ", ".join(s.manifest.id for s in statuses if s.state == ON) or "none")
    return statuses


def describe(manager: Any) -> List[Dict[str, Any]]:
    """For /api/plugins: what each plugin is and whether it runs. Names of settings only, never their values."""
    out = []
    for s in _statuses:
        plugin = manager.get_plugin(s.manifest.id) if s.state == ON else None
        out.append({"id": s.manifest.id, "name": s.manifest.name, "description": s.manifest.description,
                    "state": s.state, "reason": s.reason, "ready": bool(plugin and plugin.is_ready),
                    "entities": len(plugin.get_entities()) if plugin else 0,
                    "config_key": s.manifest.config_key,
                    "settings": [{"name": n, "required": bool(spec.get("required")), "about": spec.get("about", "")}
                                 for n, spec in s.manifest.settings.items()]})
    return out


def parts(manager: Any) -> List[str]:
    """What the plugins add to the apps. One that is switched on counts even while its device is away, so that it shows as
    not answering. One that is only on by itself counts once it has found something."""
    def there(s: Status) -> bool:
        plugin = manager.get_plugin(s.manifest.id)
        return s.state not in (OFF, UNSUPPORTED) and (s.asked_for or bool(plugin and plugin.is_ready))
    return [s.manifest.capabilities["part"] for s in _statuses if s.manifest.capabilities.get("part") and there(s)]


def routers(folder: Optional[Path] = None, package: str = "plugins") -> Iterable[Any]:
    """The web routes of every plugin, on or off: the API keeps its shape, and a route whose plugin is off says so.

    A routes.py may import the core and FastAPI, but no package that only its plugin needs.
    """
    for manifest in manifests(folder):
        if not manifest.routes:
            continue
        try:
            yield importlib.import_module(f"{package}.{manifest.folder}.routes").router
        except Exception:
            logger.exception("Routes of plugin %s left out", manifest.id)


def requirements(everything: bool = False) -> List[str]:
    config = {} if everything else read_config()
    wanted = [m for m in manifests() if everything or is_enabled(m, config)]
    return sorted({r for m in wanted for r in m.requirements})


if __name__ == "__main__":
    if "--requirements" not in sys.argv:
        sys.exit(__doc__)
    try:        # as the server does, so a plugin set up in .env counts as on
        from dotenv import load_dotenv
        load_dotenv(Path(os.getenv("HOMEBOT_ROOT") or ROOT) / ".env", override=False)
    except ImportError:
        pass
    print("\n".join(requirements("--all" in sys.argv)))
