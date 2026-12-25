"""One tool list for everything that talks to HomeBot: the voice assistant, Telegram and the dashboard.

To add a feature, add a module to this folder and mark its functions with @tool. It appears everywhere.
The function's name, docstring and type hints are what the model sees, so keep them short.

    @tool()
    async def printer(action: Literal["status", "pause"]) -> str:
        \"\"\"The 3D printer.\"\"\"

Marks: voice/chat say who may use it, chat_only names actions a voice may not use, confirm names actions that
need a clear yes from the person first, slow tells the voice model to keep talking while it runs.
A module may define enabled() -> bool to leave itself out when it is not configured.
"""
from __future__ import annotations

import functools
import importlib
import json
import logging
import pkgutil
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, List, Optional

from pydantic import ValidationError
from pydantic_ai import Tool

logger = logging.getLogger("homebot.toolbox")
LIMIT = 6000        # characters of a result handed to a model


@dataclass(frozen=True)
class Spec:
    fn: Callable
    voice: bool = True
    chat: bool = True
    chat_only: tuple = ()
    confirm: Dict[str, str] = field(default_factory=dict)     # action -> what it does, in words
    slow: bool = False

    @property
    def name(self) -> str:
        return self.fn.__name__


class Offline(RuntimeError):
    """The plugin behind a tool is not connected."""


def tool(**marks: Any) -> Callable[[Callable], Callable]:
    def mark(fn: Callable) -> Callable:
        fn.__toolbox__ = Spec(fn, **marks)
        return fn
    return mark


_specs: Optional[Dict[str, Spec]] = None


def specs() -> Dict[str, Spec]:
    global _specs
    if _specs is None:
        found: Dict[str, Spec] = {}
        for info in pkgutil.iter_modules(__path__):
            module = importlib.import_module(f"{__name__}.{info.name}")
            if not getattr(module, "enabled", lambda: True)():
                continue
            for value in vars(module).values():
                spec = getattr(value, "__toolbox__", None)
                if spec and value.__module__ == module.__name__:
                    if spec.name in found:
                        raise ValueError(f"Two tools are called {spec.name}")
                    found[spec.name] = spec
        _specs = found
    return _specs


def plugin_fn(name: str) -> Callable:
    """One of a plugin's own functions, if that plugin is connected."""
    from core.plugin_manager import plugin_manager
    for fn in plugin_manager.get_all_tools():
        if fn.__name__ == name:
            return fn
    raise Offline("that device or service is offline")


def _text(result: Any) -> str:
    if isinstance(result, dict) and result.get("success") is False:
        return f"FAILED: {result.get('error') or result.get('message') or 'not done'}"
    text = result if isinstance(result, str) else json.dumps(result, default=str, separators=(",", ":"))
    return text[:LIMIT]


async def call(name: str, args: Dict[str, Any], channel: str = "voice", confirmed: bool = False) -> str:
    """Run one tool. Always answers in words a model can act on; never raises."""
    spec = specs().get(name)
    if spec is None or not getattr(spec, channel):
        return f"FAILED: there is no tool called {name} here."
    validator = Tool(spec.fn).function_schema.validator
    try:
        kwargs = validator.validate_python(args or {})
    except ValidationError as e:
        problems = "; ".join(f"{'.'.join(map(str, x['loc']))}: {x['msg']}" for x in e.errors()[:4])
        return f"FAILED: bad arguments ({problems}). Nothing was done."
    action = kwargs.get("action")
    if channel == "voice" and action in spec.chat_only:
        return f"REFUSED: '{action}' is not available by voice. Nothing was done."
    if action in spec.confirm and not confirmed:
        return f"NOT DONE: this would {spec.confirm[action]}. Ask the person, and only continue after a clear yes."
    try:
        return _text(await spec.fn(**kwargs))
    except Offline as e:
        return f"FAILED: {e}. Nothing was done."
    except Exception as e:
        logger.warning("tool %s failed: %s", name, e)
        return f"FAILED: {str(e)[:200]}"


def _slim(node: Any) -> Any:
    """The schema without what a model does not need and pays for on every turn. Arguments are still validated
    against the full signature when the call comes in."""
    if isinstance(node, list):
        return [_slim(x) for x in node]
    if not isinstance(node, dict):
        return node
    options = [o for o in node.get("anyOf", []) if o.get("type") != "null"]
    if len(options) == 1:
        node = {**{k: v for k, v in node.items() if k != "anyOf"}, **options[0]}
    return {k: _slim(v) for k, v in node.items() if k not in ("default", "additionalProperties", "title", "maxItems")}


def describe(channel: str = "voice") -> List[Dict[str, Any]]:
    """What a client needs to declare these tools to its model."""
    out = []
    for spec in specs().values():
        if not getattr(spec, channel):
            continue
        definition = Tool(spec.fn).tool_def
        schema = _slim(definition.parameters_json_schema)
        if channel == "voice" and spec.chat_only:
            actions = schema["properties"]["action"]
            actions["enum"] = [a for a in actions["enum"] if a not in spec.chat_only]
        out.append({"name": spec.name, "description": definition.description or "", "schema": schema,
                    "slow": spec.slow, "confirm": [a for a in spec.confirm if a not in spec.chat_only or channel == "chat"]})
    return out


def chat_tools() -> List[Callable]:
    """The same tools as plain functions for the chat agent. A confirm action goes through the guardrails:
    it runs only when the person's own next message says yes to exactly the same call."""
    from core.guardrails import _make_guard

    def wrap(spec: Spec) -> Callable:
        @functools.wraps(spec.fn)
        async def run(*args: Any, **kwargs: Any) -> str:
            action = kwargs.get("action", args[0] if args else None)
            if action not in spec.confirm:
                return await call(spec.name, kwargs, "chat")

            async def confirmed_call() -> str:
                return await call(spec.name, kwargs, "chat", confirmed=True)

            key = f"{spec.name}:{json.dumps(kwargs, sort_keys=True, default=str)}"
            return await _make_guard(confirmed_call, key, spec.confirm[action])()
        return run

    return [wrap(s) for s in specs().values() if s.chat]
