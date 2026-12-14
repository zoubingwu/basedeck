package main

import (
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

// MyGo normally archives the bundle as part of compilation. A deferred
// notarization must package the exact submitted app after stapling instead.
func packageStapled(stage, arch, version, repo string, key ed25519.PrivateKey) error {
	app := filepath.Join(stage, "BaseDeck.app")
	validate := exec.Command("xcrun", "stapler", "validate", app)
	validate.Stdout, validate.Stderr = os.Stdout, os.Stderr
	if err := validate.Run(); err != nil {
		return err
	}
	changelog, err := os.ReadFile("CHANGELOG.md")
	if err != nil {
		return err
	}
	_, section, ok := strings.Cut(string(changelog), "\n## "+version+"\n")
	notes, _, _ := strings.Cut(section, "\n## ")
	if !ok || strings.TrimSpace(notes) == "" || repo == "" {
		return errors.New("missing release notes or GitHub repository")
	}
	target := "darwin-" + arch
	name := "basedeck-" + version + "-" + target + ".tar.gz"
	archive := exec.Command("tar", "--no-mac-metadata", "--no-xattrs", "-czf", name, "BaseDeck.app")
	archive.Dir, archive.Stderr = stage, os.Stderr
	if err := archive.Run(); err != nil {
		return err
	}
	data, err := os.ReadFile(filepath.Join(stage, name))
	if err != nil {
		return err
	}
	digest := sha256.Sum256(data)
	manifest, err := json.MarshalIndent(map[string]any{
		"version": version, "notes": strings.TrimSpace(notes),
		"date": time.Now().UTC().Format(time.RFC3339),
		"url":  "https://github.com/" + repo + "/releases/download/v" + version + "/" + name,
		"size": len(data), "signature": base64.StdEncoding.EncodeToString(ed25519.Sign(key, digest[:])),
	}, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(stage, "update-"+target+".json"), manifest, 0644)
}
