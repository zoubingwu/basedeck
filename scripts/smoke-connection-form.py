#!/usr/bin/env python3
"""Verify native form identities while switching connectors and Preferences tabs."""

import argparse
import json
import subprocess


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--session", required=True)
    args = parser.parse_args()

    def run(*command):
        return subprocess.check_output([
            "go", "tool", "mygo-automation", *command, "--session", args.session,
        ], text=True)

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

    run("press", "key=new-connection", "--settle")
    fill("Host", "mysql-only")
    host = node("textField", "Host")
    assert host["key"] == "connection-field-host"
    kind("BigQuery")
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
    run("press", "key=connection-close", "--settle")
    run("press", "key=settings", "--settle")
    run("press", "key=preferences-license", "--settle")
    fill("Supporter key", "fixture-supporter-key")
    supporter = node("textField", "Supporter key")
    run("press", "key=preferences-mcp", "--settle")
    port = node("textField", "MCP port")
    assert port["id"] != supporter["id"]
    fill("MCP port", "48000")
    run("press", "key=preferences-license", "--settle")
    assert node("textField", "Supporter key")["value"] == "fixture-supporter-key"
    run("press", "key=preferences-done", "--settle")
    print("PASS: six connector types, distinct field identities, preserved values, TLS/SSH controls and Preferences tabs")


if __name__ == "__main__":
    main()
