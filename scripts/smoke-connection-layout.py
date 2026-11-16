#!/usr/bin/env python3
"""Check connection-card alignment in a running native E2E build."""

import argparse
import json
import subprocess


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--session", required=True)
    parser.add_argument("--columns", required=True, type=int)
    parser.add_argument("--count", required=True, type=int)
    args = parser.parse_args()
    if args.columns < 1 or args.count < 1:
        parser.error("--columns and --count must be positive")
    snapshot = json.loads(subprocess.check_output([
        "go", "tool", "mygo-automation", "snapshot", "--full", "--json",
        "--session", args.session,
    ], text=True))
    cards = [node["bounds"] for node in snapshot["nodes"]
             if str(node.get("key", "")).startswith("connection-")]
    assert len(cards) == args.count, f"Expected {args.count} connection buttons, got {len(cards)}"
    widths = [card["width"] for card in cards]
    assert max(widths) - min(widths) <= 0.5, f"Card widths differ: {widths}"
    for start in range(0, len(cards), args.columns):
        row = cards[start:start + args.columns]
        assert max(card["y"] for card in row) - min(card["y"] for card in row) <= 0.5, \
            f"Row {start // args.columns + 1} buttons are misaligned: {[card['y'] for card in row]}"
        for column, card in enumerate(row):
            assert abs(card["x"] - cards[column]["x"]) <= 0.5, \
                f"Column {column + 1} shifts on row {start // args.columns + 1}"
    print(f"PASS: {len(cards)} connection cards align across {args.columns} columns, including the final row")


if __name__ == "__main__":
    main()
