#!/usr/bin/env python3
"""Check a fresh, expanded Redis or Valkey tree with three stable scan batches."""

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

    def snapshot():
        nodes = json.loads(run("snapshot", "--json"))["nodes"]
        assert not any(n.get("key") in ("keys-first", "keys-previous", "keys-next") for n in nodes)
        tree = next(n for n in nodes if n.get("key") == "catalog-tree")
        return nodes, tree["setSize"]

    def items(nodes):
        return [n for n in nodes if n.get("role") == "treeItem" and "offscreen" not in n.get("states", [])]

    nodes, count = snapshot()
    first = next(n for n in items(nodes) if n["key"].startswith("key/"))
    press(first["key"])
    for _ in range(2):
        run("wheel", "key=catalog-tree", "0", "10000", "--settle")
        before = items(snapshot()[0])
        more = before[-1]
        assert more["label"] == "Show more" and more["posInSet"] == count
        press(more["key"])
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            nodes, total = snapshot()
            if total > count:
                break
            time.sleep(0.05)
        assert count < total <= count + 200, "Expected one appended batch"
        assert items(nodes)[0]["key"] == before[0]["key"], "Scroll position changed"
        assert any(n.get("key", "").startswith("tab-") and n.get("label") == first["label"]
                   for n in nodes), "Loading more closed the open key"
        count = total
    run("wheel", "key=catalog-tree", "0", "10000", "--settle")
    assert items(snapshot()[0])[-1]["label"] != "Show more", "End of scan still shows an action"
    run("wheel", "key=catalog-tree", "0", "-20000", "--settle")
    assert first["key"] in [n["key"] for n in items(snapshot()[0])], "Earlier keys disappeared"
    print("PASS: incremental key loading, scroll and tab retention, end of scan")


if __name__ == "__main__":
    main()
