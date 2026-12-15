#!/usr/bin/env python3
"""Exercise the built BaseDeck MCP server against disposable standalone stores."""

import json
from pathlib import Path
import subprocess
import sys
import tempfile
import time


def docker(*args, data=None):
    return subprocess.check_output(["docker", *args], input=data).decode().strip()


def seed(container, cli):
    def run(*args, data=None):
        return docker("exec", "-i", container, cli, "-n", "2", *args, data=data)

    for _ in range(50):
        try:
            if run("PING") == "PONG":
                break
        except subprocess.CalledProcessError:
            pass
        time.sleep(0.1)
    else:
        raise RuntimeError("Fixture did not start")
    run("SET", "store:currency", "USD")
    run("HSET", "customer", *(str(i) for i in range(450)))
    run("SADD", "categories", "tea", "coffee", "gifts")
    run("RPUSH", "orders", "one", "two", "three")
    run("ZADD", "popular", "12", "coffee", "15", "tea", "18", "gifts")
    for i in range(3):
        run("XADD", "events", "*", "step", str(i))
    run("-x", "SET", "binary", data=b"\xff\x00")
    run("-x", "SET", "large", data=b"a" * 300000)
    run("MSET", *(f"fixture:{i}" for i in range(500)))
    run("ACL", "SETUSER", "viewer", "on", "nopass", "~*", "+@read", "+ping", "+select")


def check(process, kind):
    def rpc(method, params, notify=False):
        request = {"jsonrpc": "2.0", "method": method, "params": params}
        if not notify:
            request["id"] = 1
        print(json.dumps(request), file=process.stdin, flush=True)
        if not notify:
            return json.loads(process.stdout.readline())["result"]

    rpc("initialize", {"protocolVersion": "2025-06-18", "capabilities": {},
                       "clientInfo": {"name": "smoke", "version": "1"}})
    rpc("notifications/initialized", {}, notify=True)

    def call(name, reject=False, **args):
        result = rpc("tools/call", {"name": name, "arguments": {"connectionId": kind, **args}})
        assert bool(result.get("isError")) == reject, result.get("content", [])[:1]
        return result.get("structuredContent")

    def collect(name, **args):
        rows = []
        for _ in range(200):
            page = call(name, **args)
            rows.extend(page.get("items", page.get("rows")))
            if not page["hasMore"]:
                return rows
            if page.get("nextCursor"):
                args["cursor"] = page["nextCursor"]
            else:
                args["offset"] = page["nextOffset"]
        raise AssertionError("Pagination did not terminate")

    caps = call("get_connection_info")["capabilities"]
    assert not caps["sqlQuery"] and not caps["sqlWrite"]
    call("query", reject=True, sql="SELECT 1")
    call("execute", reject=True, sql="DELETE FROM orders")
    parent = call("browse_catalog")["items"][0]["id"]
    nodes = collect("browse_catalog", parent=parent)
    keys = {node["label"]: node["entity"] for node in nodes}
    assert len(keys) == 258
    assert len(collect("browse_catalog", parent=parent, search="store:")) == 1
    for key in ("orders", "categories", "events", "popular"):
        assert len(collect("read_entity", entity=keys[key], limit=2)) == 3
    info = call("get_entity_schema", entity=keys["customer"])
    assert info["properties"] == {"Type": "hash", "Length": "225", "TTL": "No expiry"}
    rows = collect("read_entity", entity=keys["customer"], limit=17)
    assert {int(field) for field, _ in rows} == set(range(0, 450, 2))
    assert collect("read_entity", entity=keys["binary"]) == [["base64:/wA="]]
    chunks = collect("read_entity", entity=keys["large"])
    assert "".join(row[0] for row in chunks) == "a" * 300000
    call("read_entity", reject=True, entity={**keys["orders"], "namespace": "db0"})
    print(f"PASS: {kind} read-only MCP, database scope, key scans and six value types")


def main(binary):
    for kind, image in [("redis", "redis:7-alpine"), ("valkey", "valkey/valkey:8-alpine")]:
        container = docker("run", "--rm", "-d", "-p", "127.0.0.1::6379", image)
        try:
            seed(container, kind + "-cli")
            port = docker("port", container, "6379/tcp").split(":")[-1]
            options = {"host": "127.0.0.1", "port": port, "dbName": "2", "user": "viewer"}
            profile = {"name": kind, "kind": kind, "options": options}
            config = {"native": {"version": 1, "mcpEnabled": True}, "connections": {kind: profile}}
            with tempfile.TemporaryDirectory() as root:
                Path(root, "config.json").write_text(json.dumps(config))
                with subprocess.Popen([binary, "--config-dir", root, "--mcp-stdio"],
                                      stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as process:
                    check(process, kind)
        finally:
            docker("stop", container)


if __name__ == "__main__":
    main(sys.argv[1])
