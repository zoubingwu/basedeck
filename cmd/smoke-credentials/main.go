// Command smoke-credentials checks legacy credentials in a disposable OS service.
package main

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"time"

	"github.com/egoist/mygo"
	"github.com/zoubingwu/basedeck/internal/model"
	"github.com/zoubingwu/basedeck/internal/storage"
)

func main() {
	if len(os.Args) == 3 && os.Args[1] == "--native-read" {
		if err := nativeRead(os.Args[2]); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		return
	}
	if runtime.GOOS == "darwin" && os.Getenv("BASEDECK_VERIFY_SYSTEM_KEYCHAIN") != "1" {
		fmt.Println("SKIP: macOS Keychain requires an interactive unlocked session; set BASEDECK_VERIFY_SYSTEM_KEYCHAIN=1 to verify")
		return
	}
	if runtime.GOOS != "darwin" && runtime.GOOS != "windows" {
		fmt.Println("SKIP: OS credential migration needs macOS or Windows")
		return
	}
	results := make(chan error, 1)
	mygo.App.SetName("BaseDeck credential verification")
	mygo.App.WhenReady(func() { go func() { results <- verify(); mygo.App.Quit() }() })
	if err := mygo.App.Run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	if result := <-results; result != nil {
		fmt.Fprintln(os.Stderr, result)
		os.Exit(1)
	}
	fmt.Println("PASS: original OS credentials, native decryption, device identity and native access after relaunch (isolated service)")
}
func legacy(action, service, account, value string) error {
	var cmd *exec.Cmd
	if runtime.GOOS == "darwin" {
		if action == "set" {
			cmd = exec.Command("/usr/bin/security", "add-generic-password", "-A", "-U", "-s", service, "-a", account, "-w", value)
		} else {
			cmd = exec.Command("/usr/bin/security", "delete-generic-password", "-s", service, "-a", account)
		}
	} else {
		cmd = exec.Command("powershell.exe", "-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", "fixture/legacy/windows-credential.ps1", "-Action", action, "-Service", service, "-Account", account, "-Value", value)
	}
	b, err := cmd.CombinedOutput()
	if err != nil {
		return fmt.Errorf("legacy credential setup/cleanup: %w (%s)", err, b)
	}
	return nil
}
func verify() error {
	service := "com.zoubingwu.basedeck.migration-check." + rand.Text()
	if runtime.GOOS == "darwin" {
		defer func() {
			for _, account := range []string{"BaseDeck", "BaseDeck Device ID", "Native roundtrip"} {
				_ = mygo.Secrets.Service(service + ".native").Delete(account)
			}
		}()
	}
	done := make(chan struct{})
	defer close(done)
	go func() {
		select {
		case <-done:
			return
		case <-time.After(25 * time.Second):
			_ = legacy("delete", service, "BaseDeck", "")
			_ = legacy("delete", service, "BaseDeck Device ID", "")
			if runtime.GOOS == "darwin" {
				for _, account := range []string{"BaseDeck", "BaseDeck Device ID", "Native roundtrip"} {
					_ = legacy("delete", service+".native", account, "")
				}
			}
			fmt.Fprintln(os.Stderr, "OS credential verification timed out waiting for system authorization")
			os.Exit(1)
		}
	}()
	key := "BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc="
	if err := legacy("set", service, "BaseDeck", key); err != nil {
		return err
	}
	defer legacy("delete", service, "BaseDeck", "")
	if err := legacy("set", service, "BaseDeck Device ID", "legacy-device-fixture"); err != nil {
		return err
	}
	defer legacy("delete", service, "BaseDeck Device ID", "")
	dir, err := os.MkdirTemp("", "basedeck-credential-check-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)
	b, _ := json.Marshal(map[string]any{"connections": map[string]any{"legacy": model.Connection{Kind: "mysql", Options: map[string]any{}, EncryptedOptions: map[string]model.Envelope{"password": {Version: 1, IV: "AwMDAwMDAwMDAwMD", Tag: "/e3334eOUsviMZz045NK3g==", Ciphertext: "SJfEcTtcNy0UbSwyhy7Sf4hfkorA"}}}}})
	if err := os.WriteFile(filepath.Join(dir, "config.json"), b, 0600); err != nil {
		return err
	}
	store, err := storage.OpenWithSecrets(dir, storage.SystemSecrets(service))
	if err != nil {
		return err
	}
	fmt.Println("Checking legacy credential read")
	p, err := store.Connection("legacy")
	if err != nil {
		return err
	}
	if p.String("password") != "migration-only-secret" {
		return fmt.Errorf("decrypted credential mismatch")
	}
	fmt.Println("Checking original device identity")
	device, err := store.DeviceID()
	if err != nil {
		return err
	}
	if device != "legacy-device-fixture" {
		return fmt.Errorf("device identity changed")
	}
	secrets := storage.SystemSecrets(service)
	defer func() {
		if runtime.GOOS == "windows" {
			_ = mygo.Secrets.Service(service).Delete("Native roundtrip")
		}
	}()
	fmt.Println("Checking native credential write")
	if err := secrets.Set("Native roundtrip", []byte(key)); err != nil {
		return err
	}
	fmt.Println("Checking native credential read")
	roundtrip, err := secrets.Get("Native roundtrip")
	if err != nil {
		return err
	}
	if string(roundtrip) != key {
		return fmt.Errorf("native system credential round trip failed")
	}
	if runtime.GOOS == "darwin" {
		// Prove a new process can use native items without the legacy fallback.
		if err := legacy("delete", service, "BaseDeck", ""); err != nil {
			return err
		}
		if err := legacy("delete", service, "BaseDeck Device ID", ""); err != nil {
			return err
		}
		executable, err := os.Executable()
		if err != nil {
			return err
		}
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := exec.CommandContext(ctx, executable, "--native-read", service).Run(); err != nil {
			return fmt.Errorf("native credential access after relaunch: %w", err)
		}
	}
	return nil
}

func nativeRead(service string) error {
	secrets := storage.SystemSecrets(service)
	for account, want := range map[string]string{
		"BaseDeck":           "BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=",
		"BaseDeck Device ID": "legacy-device-fixture",
		"Native roundtrip":   "BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=",
	} {
		got, err := secrets.Get(account)
		if err != nil {
			return err
		}
		if string(got) != want {
			return errors.New("native credential mismatch after relaunch")
		}
	}
	return nil
}
