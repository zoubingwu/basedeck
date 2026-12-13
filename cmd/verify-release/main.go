// Command verify-release checks signatures and exact legacy/native payload parity.
package main

import (
	"archive/tar"
	"compress/gzip"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"github.com/klauspost/compress/zstd"
)

type file struct {
	Sum  [32]byte
	Mode int64
	Type byte
	Link string
}

func main() {
	target := flag.String("platform", "darwin/arm64", "Release target")
	flag.Parse()
	if err := verify(*target); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	fmt.Println("PASS: signed native archive and platform payload", *target)
}
func verify(target string) error {
	parts := strings.Split(target, "/")
	if len(parts) != 2 {
		return errors.New("invalid platform")
	}
	nativeOS, arch := parts[0], parts[1]
	var config struct {
		Version string
		Updates struct{ PublicKey, GitHub string }
	}
	b, err := os.ReadFile("mygo.json")
	if err != nil {
		return err
	}
	if err := json.Unmarshal(b, &config); err != nil {
		return err
	}
	var manifest struct {
		Version, URL, Signature string
		Size                    int64
	}
	b, err = os.ReadFile(filepath.Join("artifacts", "update-"+nativeOS+"-"+arch+".json"))
	if err != nil {
		return err
	}
	if err := json.Unmarshal(b, &manifest); err != nil {
		return err
	}
	archivePath := filepath.Join("artifacts", "basedeck-"+config.Version+"-"+nativeOS+"-"+arch+".tar.gz")
	b, err = os.ReadFile(archivePath)
	if err != nil {
		return err
	}
	sum := sha256.Sum256(b)
	key, err := base64.StdEncoding.DecodeString(config.Updates.PublicKey)
	if err != nil {
		return err
	}
	sig, err := base64.StdEncoding.DecodeString(manifest.Signature)
	if err != nil {
		return err
	}
	if !ed25519.Verify(key, sum[:], sig) || manifest.Size != int64(len(b)) || manifest.Version != config.Version {
		return errors.New("invalid native signature, size or version")
	}
	native, err := os.Open(archivePath)
	if err != nil {
		return err
	}
	defer native.Close()
	gz, err := gzip.NewReader(native)
	if err != nil {
		return err
	}
	defer gz.Close()
	files, err := inventory(gz, "")
	if err != nil {
		return err
	}
	if nativeOS == "linux" {
		url := fmt.Sprintf("https://github.com/%s/releases/download/v%s/%s", config.Updates.GitHub, config.Version, filepath.Base(archivePath))
		if manifest.URL != url {
			return errors.New("unexpected Linux update URL")
		}
		if exe := files["basedeck"]; exe.Type != tar.TypeReg || exe.Mode&0111 == 0 {
			return errors.New("Linux executable missing or not executable")
		}
		for _, name := range []string{"basedeck.desktop", "basedeck.png", ".mygo-files"} {
			if files[name].Type != tar.TypeReg {
				return fmt.Errorf("missing Linux file: %s", name)
			}
		}
		_, err := os.Stat(filepath.Join("artifacts", "install.sh"))
		return err
	}
	legacyOS, legacyArch := "macos", arch
	if nativeOS == "windows" {
		legacyOS = "win"
	}
	if arch == "amd64" {
		legacyArch = "x64"
	}
	prefix := "stable-" + legacyOS + "-" + legacyArch
	var legacyManifest struct{ Version, Hash string }
	b, err = os.ReadFile(filepath.Join("artifacts", prefix+"-update.json"))
	if err != nil {
		return err
	}
	if err := json.Unmarshal(b, &legacyManifest); err != nil {
		return err
	}
	if legacyManifest.Version != config.Version || legacyManifest.Hash != hex.EncodeToString(sum[:]) {
		return errors.New("legacy manifest does not name the native release")
	}
	archive := prefix + "-BaseDeck.app.tar.zst"
	strip := ""
	if nativeOS == "windows" {
		archive = prefix + "-BaseDeck.tar.zst"
		strip = "BaseDeck/bin/"
	}
	legacy, err := os.Open(filepath.Join("artifacts", archive))
	if err != nil {
		return err
	}
	defer legacy.Close()
	zr, err := zstd.NewReader(legacy)
	if err != nil {
		return err
	}
	defer zr.Close()
	other, err := inventory(zr, strip)
	if err != nil {
		return err
	}
	if nativeOS == "windows" {
		if _, ok := other["launcher.exe"]; !ok {
			return errors.New("legacy Windows launcher missing")
		}
		delete(other, "launcher.exe")
		if _, ok := other["BaseDeck.exe"]; !ok {
			return errors.New("native Windows executable missing")
		}
	} else {
		if _, ok := other["BaseDeck.app/Contents/MacOS/BaseDeck"]; !ok {
			return errors.New("native macOS executable missing")
		}
	}
	if len(files) != len(other) {
		return fmt.Errorf("payload file count mismatch: native=%d legacy=%d", len(files), len(other))
	}
	for name, f := range files {
		if actual, ok := other[name]; !ok || actual != f {
			return fmt.Errorf("legacy payload differs from signed native payload: %s", name)
		}
	}
	return nil
}
func inventory(reader io.Reader, strip string) (map[string]file, error) {
	files := map[string]file{}
	tr := tar.NewReader(reader)
	for {
		h, err := tr.Next()
		if err == io.EOF {
			return files, nil
		}
		if err != nil {
			return nil, err
		}
		name := strings.TrimPrefix(h.Name, "./")
		if strip != "" {
			if !strings.HasPrefix(name, strip) {
				return nil, fmt.Errorf("legacy entry outside install folder: %s", name)
			}
			name = strings.TrimPrefix(name, strip)
		}
		if strings.HasPrefix(name, "/") || strings.Contains(name, "../") {
			return nil, errors.New("unsafe archive path")
		}
		hash := sha256.New()
		if _, err := io.Copy(hash, tr); err != nil {
			return nil, err
		}
		var sum [32]byte
		copy(sum[:], hash.Sum(nil))
		files[name] = file{Sum: sum, Mode: h.Mode, Type: h.Typeflag, Link: h.Linkname}
	}
}
