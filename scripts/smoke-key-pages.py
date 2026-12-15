#!/usr/bin/env python3
"""Check a fresh, expanded Redis or Valkey tree with at least three stable pages."""

import argparse
import json
import subprocess
import time


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--session", required=True)
    args = parser.parse_args()

    def run(*command):
        return subprocess.check_output([
            "go", "tool", "mygo-automation", *command, "--session", args.session,
        ], text=True)

    def press(key):
        run("press", "key=" + key, "--settle")

    def page(number, tab=None):
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            nodes = json.loads(run("snapshot", "--json"))["nodes"]
            if any(n.get("label") == f"Key page {number}" for n in nodes):
                tree = next(n for n in nodes if n.get("key") == "catalog-tree")
                assert tree["setSize"] <= 201, "Old keys accumulated in the sidebar"
                if tab:
                    assert any(n.get("key", "").startswith("tab-") and n.get("label") == tab
                               for n in nodes), "Paging closed the open key"
                return next(n for n in nodes if n.get("key", "").startswith("key/"))
            time.sleep(0.05)
        raise AssertionError(f"Key page {number} did not appear")

    first = page(1)
    press(first["key"])
    tab = first["label"]
    press("keys-next")
    second = page(2, tab)
    assert second["key"] != first["key"]
    press("keys-next")
    page(3, tab)
    press("keys-previous")
    assert page(2, tab)["key"] == second["key"]
    press("keys-first")
    assert page(1, tab)["key"] == first["key"]
    print("PASS: bounded key tree, next, previous, first and open tab retention")


if __name__ == "__main__":
    main()
