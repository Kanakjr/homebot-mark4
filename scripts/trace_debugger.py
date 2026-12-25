#!/usr/bin/env python3
"""
Phoenix & OpenTelemetry Trace Debugger for HomeBot.
Quickly inspect, search, and visualize traces, spans, inputs/outputs, and generation parameters.
"""

import argparse
import json
import os
import sqlite3
import sys
from datetime import datetime
from pathlib import Path

PHOENIX_DB_PATH = Path(os.getenv("PHOENIX_DB_PATH", os.path.expanduser("~/.phoenix/phoenix.db")))


def get_db():
    if not PHOENIX_DB_PATH.is_file():
        print(f"Error: Phoenix database not found at {PHOENIX_DB_PATH}", file=sys.stderr)
        sys.exit(1)
    return sqlite3.connect(str(PHOENIX_DB_PATH))


def list_recent_traces(limit=10):
    conn = get_db()
    c = conn.cursor()
    c.execute("""
        SELECT t.id, t.trace_id, t.start_time, t.end_time, count(s.id) as span_count
        FROM traces t
        LEFT JOIN spans s ON s.trace_rowid = t.id
        GROUP BY t.id
        ORDER BY t.start_time DESC
        LIMIT ?;
    """, (limit,))
    rows = c.fetchall()
    conn.close()

    if not rows:
        print("No traces found in Phoenix database.")
        return

    print(f"\n{'#':<4} {'TRACE ID':<34} {'SPANS':<6} {'START TIME':<22} {'DURATION':<10}")
    print("-" * 80)
    for idx, (rowid, trace_id, start_str, end_str, count) in enumerate(rows, 1):
        dur_str = "?"
        try:
            s_dt = datetime.fromisoformat(start_str.replace("Z", ""))
            e_dt = datetime.fromisoformat(end_str.replace("Z", ""))
            dur_str = f"{(e_dt - s_dt).total_seconds():.2f}s"
        except Exception:
            pass
        print(f"{idx:<4} {trace_id:<34} {count:<6} {start_str[:19]:<22} {dur_str:<10}")


def show_trace_tree(trace_id_or_rowid=None):
    conn = get_db()
    c = conn.cursor()

    if not trace_id_or_rowid:
        c.execute("SELECT id, trace_id FROM traces ORDER BY start_time DESC LIMIT 1;")
        row = c.fetchone()
        if not row:
            print("No traces found.")
            return
        trace_rowid, trace_id = row
    elif str(trace_id_or_rowid).isdigit():
        trace_rowid = int(trace_id_or_rowid)
        c.execute("SELECT trace_id FROM traces WHERE id = ?;", (trace_rowid,))
        row = c.fetchone()
        trace_id = row[0] if row else str(trace_rowid)
    else:
        trace_id = str(trace_id_or_rowid).strip()
        c.execute("SELECT id FROM traces WHERE trace_id = ? OR trace_id LIKE ?;", (trace_id, f"{trace_id}%"))
        row = c.fetchone()
        if not row:
            print(f"Trace not found: {trace_id}")
            return
        trace_rowid = row[0]

    c.execute("""
        SELECT id, span_id, parent_id, name, span_kind, start_time, end_time, attributes, status_code
        FROM spans
        WHERE trace_rowid = ?
        ORDER BY start_time ASC;
    """, (trace_rowid,))
    spans = c.fetchall()
    conn.close()

    if not spans:
        print(f"No spans found for trace {trace_id}")
        return

    print(f"\n================================================================================")
    print(f"Trace: {trace_id} (Row ID: {trace_rowid}) | Total Spans: {len(spans)}")
    print(f"================================================================================\n")

    # Map by span_id
    by_id = {}
    children_map = {}
    roots = []

    for s in spans:
        s_id = s[1]
        p_id = s[2]
        by_id[s_id] = s
        children_map.setdefault(s_id, [])
        if not p_id or p_id not in [x[1] for x in spans]:
            roots.append(s_id)
        else:
            children_map.setdefault(p_id, []).append(s_id)

    def print_node(sid, depth=0):
        s = by_id[sid]
        name = s[3]
        kind = s[4]
        start_str = s[5]
        end_str = s[6]
        raw_attrs = s[7]
        status = s[8]
        attrs = json.loads(raw_attrs) if raw_attrs else {}

        dur_str = ""
        try:
            s_dt = datetime.fromisoformat(start_str.replace("Z", ""))
            e_dt = datetime.fromisoformat(end_str.replace("Z", ""))
            dur_str = f"({(e_dt - s_dt).total_seconds():.2f}s)"
        except Exception:
            pass

        indent = "  " * depth
        icon = "📦" if kind == "CHAIN" else ("🤖" if kind == "LLM" else ("🔧" if kind == "TOOL" else ("🔍" if kind == "RETRIEVER" else "🔹")))
        print(f"{indent}{icon} [{kind}] {name} {dur_str} (status: {status})")

        # Show input preview
        in_val = attrs.get("input", {}).get("value")
        if in_val:
            in_preview = str(in_val).replace("\n", " ")
            if len(in_preview) > 90:
                in_preview = in_preview[:90] + "..."
            print(f"{indent}   📥 Input:  {in_preview}")

        # Show output preview
        out_val = attrs.get("output", {}).get("value")
        if out_val:
            out_preview = str(out_val).replace("\n", " ")
            if len(out_preview) > 90:
                out_preview = out_preview[:90] + "..."
            print(f"{indent}   📤 Output: {out_preview}")

        for child_id in children_map.get(sid, []):
            print_node(child_id, depth + 1)

    for r_id in roots:
        print_node(r_id, 0)
    print()


def inspect_span(span_id_prefix):
    conn = get_db()
    c = conn.cursor()
    c.execute("""
        SELECT s.id, s.span_id, s.parent_id, s.name, s.span_kind, s.start_time, s.end_time, s.attributes, s.status_code, t.trace_id
        FROM spans s
        JOIN traces t ON s.trace_rowid = t.id
        WHERE s.span_id LIKE ? OR s.id = ?;
    """, (f"{span_id_prefix}%", int(span_id_prefix) if span_id_prefix.isdigit() else -1))
    row = c.fetchone()
    conn.close()

    if not row:
        print(f"Span not found matching {span_id_prefix}")
        return

    id_, span_id, parent_id, name, kind, start, end, raw_attrs, status, trace_id = row
    attrs = json.loads(raw_attrs) if raw_attrs else {}

    print(f"\n================ Span Detail: {name} ================")
    print(f"Span ID:     {span_id} (rowid: {id_})")
    print(f"Parent ID:   {parent_id or 'None (Root)'}")
    print(f"Trace ID:    {trace_id}")
    print(f"Kind:        {kind}")
    print(f"Status:      {status}")
    print(f"Time:        {start} -> {end}")
    print("\n--- Attributes ---")
    print(json.dumps(attrs, indent=2))
    print("====================================================\n")


def main():
    parser = argparse.ArgumentParser(description="HomeBot Phoenix Trace Debugger")
    subparsers = parser.add_subparsers(dest="command")

    # list
    list_p = subparsers.add_parser("list", help="List recent traces")
    list_p.add_argument("-n", "--limit", type=int, default=10, help="Number of traces to list")

    # tree
    tree_p = subparsers.add_parser("tree", help="Display trace tree hierarchy")
    tree_p.add_argument("trace_id", nargs="?", default=None, help="Trace ID or row ID (defaults to latest)")

    # inspect
    inspect_p = subparsers.add_parser("inspect", help="Inspect detailed span attributes")
    inspect_p.add_argument("span_id", help="Span ID (or row ID / prefix)")

    args = parser.parse_args()

    if args.command == "list":
        list_recent_traces(args.limit)
    elif args.command == "inspect":
        inspect_span(args.span_id)
    else:
        # Default action: show tree of latest trace or specified trace
        show_trace_tree(getattr(args, "trace_id", None))


if __name__ == "__main__":
    main()
