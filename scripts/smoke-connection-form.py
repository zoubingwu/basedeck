#!/usr/bin/env python3
"""Verify native form identities while switching connectors and Preferences tabs."""

import argparse
import json
import subprocess
import time


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--session", required=True)
    parser.add_argument("--duckdb", action="store_true")
    parser.add_argument("--oracle", action="store_true")
    args = parser.parse_args()

    def run(*command):
        return subprocess.check_output([
            "go", "tool", "mygo-automation", *command, "--session", args.session,
        ], text=True)

    def window(title):
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            for item in json.loads(run("windows", "--json"))["windows"]:
                if item["title"] == title:
                    run("window", f"w{item['id']}")
                    return
            time.sleep(0.05)
        raise AssertionError(f"Window did not open: {title}")

    def node(role, label):
        nodes = json.loads(run("snapshot", "--full", "--json"))["nodes"]
        matches = [n for n in nodes if n.get("role") == role and n.get("label") == label]
        assert len(matches) == 1, f"Expected one {role} {label}, got {len(matches)}"
        return matches[0]

    def press(role, label):
        run("press", "id=" + node(role, label)["id"], "--settle")

    def fill(label, value):
        run("fill", "id=" + node("textField", label)["id"], value, "--settle")

    def kind(label):
        press("popUpButton", "Type")
        press("listItem", label)
        assert node("popUpButton", "Type")["value"] == label

    window("BaseDeck")
    run("press", "key=new-connection", "--settle")
    window("Add Connection")
    fill("Host", "mysql-only")
    host = node("textField", "Host")
    assert host["key"] == "connection-field-host"
    press("popUpButton", "Type")
    nodes = json.loads(run("snapshot", "--full", "--json"))["nodes"]
    labels = [n["label"] for n in nodes if n.get("role") == "listItem"]
    assert ("DuckDB" in labels) == args.duckdb, labels
    assert ("Oracle" in labels) == args.oracle, labels
    assert len(labels) == 29 + args.duckdb + args.oracle, labels
    press("listItem", "BigQuery")
    project = node("textField", "Project ID")
    assert project["id"] != host["id"], "Unrelated fields reuse the same editor"
    assert not project.get("value"), "Host leaked into Project ID"
    fill("Project ID", "project-fixture")
    fill("Default Dataset", "dataset-fixture")
    assert node("textField", "Service account JSON")["key"] == "connection-field-serviceAccountJson"
    kind("SQLite")
    assert node("textField", "Database file")["key"] == "connection-field-filePath"
    fill("Database file", "/tmp/basedeck-form-fixture.sqlite")
    kind("Cloudflare D1")
    fill("Account ID", "account-fixture")
    assert node("textField", "API Token")["key"] == "connection-field-apiToken"
    fill("API Token", "d1-fixture-token")
    kind("libSQL / Turso")
    assert not node("textField", "API Token").get("value"), "D1 token crossed providers"
    assert node("textField", "Port")["value"] == "443"
    if args.duckdb:
        kind("DuckDB")
        assert not node("textField", "Database file").get("value"), "SQLite path crossed providers"
    kind("Amazon Athena")
    assert node("textField", "AWS Region")["value"] == "us-east-1"
    assert node("textField", "Workgroup")["value"] == "primary"
    node("textField", "Secret Access Key")
    kind("Snowflake")
    node("textField", "Programmatic Access Token")
    node("textField", "Warehouse")
    for database, port in [
        ("Amazon Redshift", 5439), ("Apache Doris", 9030), ("ClickHouse", 8123),
        ("CockroachDB", 26257), ("Greenplum", 5432), ("InfluxDB 3", 8181),
        ("MariaDB", 3306), ("Microsoft SQL Server", 1433), ("Oracle", 1521),
        ("Redis", 6379), ("Valkey", 6379),
        ("SingleStore", 3306), ("StarRocks", 9030), ("Trino", 8080),
        ("Vertica", 5433), ("YugabyteDB", 5433),
    ]:
        if database == "Oracle" and not args.oracle:
            continue
        kind(database)
        assert node("textField", "Port")["value"] == str(port), database
        if database in ("Redis", "Valkey"):
            assert node("textField", "Database index")["value"] == "0"
        if database == "ClickHouse":
            press("checkBox", "TLS")
            assert node("textField", "Port")["value"] == "8443"
        if database == "Oracle":
            node("textField", "Service Name")
        if database == "Trino":
            node("textField", "Catalog")
    kind("PostgreSQL")
    assert node("textField", "Port")["value"] == "5432"
    kind("TiDB")
    assert node("textField", "Port")["value"] == "4000"
    assert "checked" in node("checkBox", "TLS").get("states", [])
    kind("MySQL")
    assert node("textField", "Host")["value"] == "mysql-only"
    assert node("textField", "Port")["value"] == "3306"
    assert "checked" not in node("checkBox", "TLS").get("states", [])
    press("checkBox", "SSH Tunnel")
    fill("SSH Host / Alias", "ssh-fixture")
    press("checkBox", "Private Key")
    fill("Private Key Path", "/tmp/fixture-key")
    assert node("textField", "Key Passphrase")["key"] == "connection-field-sshPassphrase"
    kind("BigQuery")
    assert node("textField", "Project ID")["value"] == "project-fixture"
    kind("MySQL")
    assert node("textField", "SSH Host / Alias")["value"] == "ssh-fixture"
    assert node("textField", "Private Key Path")["value"] == "/tmp/fixture-key"
    run("press", "key=connection-close")
    window("BaseDeck")
    run("press", "key=settings", "--settle")
    window("Preferences")
    run("press", "key=preferences-mcp", "--settle")
    nodes = json.loads(run("snapshot", "--full", "--json"))["nodes"]
    assert any(n.get("key") == "mcp-enabled" for n in nodes)
    assert not any(n.get("key") == "mcp-port" for n in nodes)
    assert not any(n.get("key") == "preferences-privacy" for n in nodes)
    run("press", "key=preferences-about", "--settle")
    node("button", "Copy build information")
    run("press", "key=preferences-done")
    window("BaseDeck")
    print(f"PASS: {len(labels)} connector types, distinct field identities, preserved values, TLS/SSH controls and Preferences tabs")


if __name__ == "__main__":
    main()
