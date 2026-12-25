#!/usr/bin/env python3
"""Add, list, rotate and revoke the limited per-device API keys (core/device_keys.py).

    .venv/bin/python scripts/device_keys.py add desk desk-screen
    .venv/bin/python scripts/device_keys.py list
    .venv/bin/python scripts/device_keys.py rotate desk
    .venv/bin/python scripts/device_keys.py revoke desk

A new key is shown once, on your terminal. The running server picks up changes without a restart.
"""

from __future__ import annotations

import argparse
import fcntl
import os
import sys
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from core import device_keys as dk  # noqa: E402


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Limited API keys for HomeBot devices.")
    ap.add_argument("--file", type=Path, default=dk.key_file(), help="key file (default: %(default)s)")
    sub = ap.add_subparsers(dest="command", required=True)
    add = sub.add_parser("add", help="make a key for a new device")
    add.add_argument("name")
    add.add_argument("role", choices=sorted(dk.ROLES))
    sub.add_parser("list", help="names, roles and the last day each key was used")
    sub.add_parser("rotate", help="replace a device's key; the old one stops at once").add_argument("name")
    sub.add_parser("revoke", help="delete a device's key").add_argument("name")
    args = ap.parse_args(argv)
    path: Path = args.file

    if args.command in ("add", "rotate") and not sys.stdout.isatty():
        print("Run this in your own terminal: a new key is only shown to a person, never piped or logged.",
              file=sys.stderr)
        return 2

    path.parent.mkdir(parents=True, exist_ok=True)
    with open(os.open(path.with_name(path.name + ".lock"), os.O_WRONLY | os.O_CREAT, 0o600), "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            keys = dk.read_keys(path)
        except (OSError, ValueError) as e:  # never overwrite a file we could not read
            print(f"Cannot use {path}: {e}. Fix or move it first.", file=sys.stderr)
            return 1

        if args.command == "list":
            seen = dk.read_seen(path)
            if not keys:
                print("No device keys.")
            for name, entry in sorted(keys.items()):
                last = seen.get(name) or {}
                used = last.get("day") if last.get("id") == entry["sha256"][:12] else None
                print(f"{name:<24} {entry['role']:<12} last used: {used or 'never'}")
            return 0

        if args.command == "add":
            if not dk.NAME.fullmatch(args.name):
                print("Use lowercase letters, digits and dashes for the name (40 at most).", file=sys.stderr)
                return 1
            if args.name in keys:
                print(f"'{args.name}' already exists. Use rotate for a new key.", file=sys.stderr)
                return 1
        elif args.name not in keys:
            print(f"There is no device called '{args.name}'.", file=sys.stderr)
            return 1

        if args.command == "revoke":
            del keys[args.name]
            dk.write_json(path, {"keys": keys})
            print(f"Revoked '{args.name}'.")
            return 0

        key = dk.new_key()
        role = args.role if args.command == "add" else keys[args.name]["role"]
        keys[args.name] = {"role": role, "sha256": dk.digest(key), "created": date.today().isoformat()}
        dk.write_json(path, {"keys": keys})
        print(f"Key for '{args.name}' ({role}). It is not stored and will not be shown again:\n\n{key}\n")
        return 0


if __name__ == "__main__":
    sys.exit(main())
