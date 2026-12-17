// Command package-release builds signed native updates and legacy-compatible feeds.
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
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/klauspost/compress/zstd"
)

func must(err error) {
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
func main() {
	platform := flag.String("platform", runtime.GOOS+"/"+runtime.GOARCH, "Build target")
	skipInstaller := flag.Bool("skip-installer", false, "Skip installer for cross-build verification")
	skipBuild := flag.Bool("skip-build", false, "Package a previous native build")
	stapled := flag.Bool("from-stapled", false, "Package a verified, stapled macOS app without rebuilding")
	flag.Parse()
	must(run(*platform, *skipInstaller, *skipBuild, *stapled))
}
func run(target string, skipInstaller, skipBuild, stapled bool) error {
	switch target {
	case "darwin/arm64", "darwin/amd64", "windows/amd64", "windows/arm64", "linux/amd64", "linux/arm64":
	default:
		return fmt.Errorf("unsupported release target: %s", target)
	}
	osName, arch, _ := strings.Cut(target, "/")
	var config struct {
		Version string `json:"version"`
		MacOS   struct {
			MinimumSystemVersion string `json:"minimumSystemVersion"`
		} `json:"macos"`
		Updates struct {
			PublicKey string `json:"publicKey"`
			GitHub    string `json:"github"`
			Deltas    int    `json:"deltas"`
		} `json:"updates"`
	}
	b, err := os.ReadFile("mygo.json")
	if err != nil {
		return err
	}
	if err := json.Unmarshal(b, &config); err != nil {
		return err
	}
	if tag := os.Getenv("RELEASE_TAG"); tag != "" && tag != "v"+config.Version {
		return errors.New("release tag does not match mygo.json")
	}
	var pkg struct{ Version string }
	b, err = os.ReadFile("package.json")
	if err != nil {
		return err
	}
	if err := json.Unmarshal(b, &pkg); err != nil {
		return err
	}
	if pkg.Version != config.Version {
		return errors.New("package.json and mygo.json versions differ")
	}
	key := strings.TrimSpace(os.Getenv("MYGO_UPDATER_PRIVATE_KEY"))
	if key == "" {
		keyFile := os.Getenv("BASEDECK_UPDATE_KEY_FILE")
		if keyFile == "" {
			home, _ := os.UserHomeDir()
			if runtime.GOOS == "darwin" {
				keyFile = filepath.Join(home, "Library", "Application Support", "BaseDeck", "release-keys", "mygo-update.key")
			} else {
				keyFile = filepath.Join(home, ".config", "basedeck", "release-keys", "mygo-update.key")
			}
		}
		b, err := os.ReadFile(keyFile)
		if err != nil {
			return fmt.Errorf("release requires a persistent update signing key: set MYGO_UPDATER_PRIVATE_KEY or BASEDECK_UPDATE_KEY_FILE: %w", err)
		}
		key = strings.TrimSpace(string(b))
	}
	private, err := base64.StdEncoding.DecodeString(key)
	if err != nil || len(private) != ed25519.PrivateKeySize {
		return errors.New("invalid update signing key")
	}
	public := ed25519.PrivateKey(private).Public().(ed25519.PublicKey)
	if base64.StdEncoding.EncodeToString(public) != config.Updates.PublicKey {
		return errors.New("update signing key does not match mygo.json; refusing to strand installed clients")
	}
	stage := filepath.Join("build", "native", osName+"-"+arch)
	if stapled {
		if skipBuild || osName != "darwin" || runtime.GOOS != "darwin" || config.Updates.Deltas != 0 {
			return errors.New("-from-stapled requires a macOS full update without -skip-build")
		}
		if err := packageStapled(stage, arch, config.Version, config.Updates.GitHub, private); err != nil {
			return err
		}
	} else if !skipBuild {
		if osName == "windows" {
			launcher, err := stageLauncher(arch)
			if err != nil {
				return err
			}
			defer os.Remove(launcher)
		}
		args := []string{"tool", "mygo", "build", "-platform", target, "-skip-dmg"}
		if skipInstaller {
			args = append(args, "-skip-installer")
		}
		command := exec.Command("go", args...)
		command.Env = append(os.Environ(), "CGO_ENABLED=1", "MYGO_UPDATER_PRIVATE_KEY="+key, "MYGO_LDFLAGS=-X main.version="+config.Version)
		if osName == "darwin" {
			command.Env = append(command.Env, "BASEDECK_MACOS_RELEASE=1", "MACOSX_DEPLOYMENT_TARGET="+config.MacOS.MinimumSystemVersion)
		}
		command.Stdout = os.Stdout
		command.Stderr = os.Stderr
		if err := command.Run(); err != nil {
			return err
		}
	}
	manifestPath := filepath.Join(stage, "update-"+osName+"-"+arch+".json")
	manifest, err := os.ReadFile(manifestPath)
	if err != nil {
		return fmt.Errorf("signed update manifest missing: %w", err)
	}
	var m struct {
		URL, Signature, Version string
		Size                    int64
	}
	if err := json.Unmarshal(manifest, &m); err != nil {
		return err
	}
	archive := filepath.Join(stage, "basedeck-"+config.Version+"-"+osName+"-"+arch+".tar.gz")
	archiveBytes, err := os.ReadFile(archive)
	if err != nil {
		return err
	}
	digest := sha256.Sum256(archiveBytes)
	sig, err := base64.StdEncoding.DecodeString(m.Signature)
	if err != nil || !ed25519.Verify(public, digest[:], sig) || m.Size != int64(len(archiveBytes)) || m.Version != config.Version {
		return errors.New("native update archive signature, size or version verification failed")
	}
	if err := prepareArtifacts(config.Version); err != nil {
		return err
	}
	if osName == "linux" {
		for _, path := range []string{manifestPath, archive, filepath.Join(stage, "install.sh")} {
			if err := copyFile(path, filepath.Join("artifacts", filepath.Base(path))); err != nil {
				return err
			}
		}
		return writeChecksums(target, config.Version)
	}
	entries, err := os.ReadDir(stage)
	if err != nil {
		return err
	}
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		name := entry.Name()
		if strings.HasSuffix(name, ".json") || strings.HasSuffix(name, ".tar.gz") || (strings.HasPrefix(name, "basedeck-setup-") && strings.HasSuffix(name, ".exe")) || strings.HasSuffix(name, ".dmg") {
			if err := copyFile(filepath.Join(stage, name), filepath.Join("artifacts", name)); err != nil {
				return err
			}
		}
	}
	legacyOS, legacyArch := "macos", arch
	if osName == "windows" {
		legacyOS = "win"
	}
	if arch == "amd64" {
		legacyArch = "x64"
	}
	prefix := "stable-" + legacyOS + "-" + legacyArch
	legacyName := prefix + "-BaseDeck.tar.zst"
	if osName == "darwin" {
		legacyName = prefix + "-BaseDeck.app.tar.zst"
		if err := copyFile(archive, filepath.Join("artifacts", fmt.Sprintf("BaseDeck-%s-macos-%s.tar.gz", config.Version, legacyArch))); err != nil {
			return err
		}
	}
	if osName == "windows" {
		installer := filepath.Join(stage, fmt.Sprintf("basedeck-setup-%s-%s.exe", config.Version, arch))
		if !skipInstaller {
			if err := copyFile(installer, filepath.Join("artifacts", fmt.Sprintf("BaseDeck-%s-windows-%s.exe", config.Version, legacyArch))); err != nil {
				return err
			}
		}
	}
	if err := legacyArchive(archive, filepath.Join("artifacts", legacyName), osName == "windows"); err != nil {
		return err
	}
	legacyManifest := map[string]any{"version": config.Version, "hash": hex.EncodeToString(digest[:]), "runtime": "mygo", "migration": "native-v1"}
	b, err = json.MarshalIndent(legacyManifest, "", "  ")
	if err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join("artifacts", prefix+"-update.json"), b, 0644); err != nil {
		return err
	}
	return writeChecksums(target, config.Version)
}

func writeChecksums(target, version string) error {
	files, err := os.ReadDir("artifacts")
	if err != nil {
		return err
	}
	var sums strings.Builder
	for _, file := range files {
		if file.IsDir() || file.Name() == "SHA256SUMS" || strings.HasPrefix(file.Name(), ".") {
			continue
		}
		b, err := os.ReadFile(filepath.Join("artifacts", file.Name()))
		if err != nil {
			return err
		}
		sum := sha256.Sum256(b)
		fmt.Fprintf(&sums, "%x  %s\n", sum, file.Name())
	}
	if err := os.WriteFile(filepath.Join("artifacts", "SHA256SUMS"), []byte(sums.String()), 0644); err != nil {
		return err
	}
	fmt.Printf("Verified signed native update for %s v%s\n", target, version)
	return nil
}
func prepareArtifacts(version string) error {
	marker := filepath.Join("artifacts", ".native-release-version")
	if b, err := os.ReadFile(marker); err == nil && strings.TrimSpace(string(b)) == version {
		return nil
	}
	if _, err := os.Stat("artifacts"); err == nil {
		backup := filepath.Join("build", "previous-artifacts-"+time.Now().UTC().Format("20060102T150405.000000000"))
		if err := os.Rename("artifacts", backup); err != nil {
			return err
		}
	}
	if err := os.MkdirAll("artifacts", 0755); err != nil {
		return err
	}
	return os.WriteFile(marker, []byte(version+"\n"), 0644)
}
func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.Create(dst)
	if err != nil {
		return err
	}
	_, copyErr := io.Copy(out, in)
	closeErr := out.Close()
	if copyErr != nil {
		return copyErr
	}
	return closeErr
}

// Include the shim before signing so native updates also replace the launcher
// left beside BaseDeck.exe by earlier Electrobun migrations.
func stageLauncher(arch string) (string, error) {
	out, err := filepath.Abs("build/launcher")
	if err != nil {
		return "", err
	}
	command := exec.Command("go", "tool", "mygo", "build",
		"-platform", "windows/"+arch, "-skip-installer", "-o", out, "./cmd/legacy-launcher")
	command.Stdout = os.Stdout
	command.Stderr = os.Stderr
	if err := command.Run(); err != nil {
		return "", err
	}
	platform := "windows-" + arch
	dir := filepath.Join("resources", platform)
	if err := os.MkdirAll(dir, 0755); err != nil {
		return "", err
	}
	dst := filepath.Join(dir, "launcher.exe")
	return dst, os.Link(filepath.Join(out, platform, "launcher.exe"), dst)
}

func legacyArchive(src, dst string, windows bool) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	gz, err := gzip.NewReader(in)
	if err != nil {
		return err
	}
	defer gz.Close()
	out, err := os.Create(dst)
	if err != nil {
		return err
	}
	defer out.Close()
	zw, err := zstd.NewWriter(out)
	if err != nil {
		return err
	}
	tw := tar.NewWriter(zw)
	tr := tar.NewReader(gz)
	for {
		header, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			return err
		}
		if windows {
			header.Name = "BaseDeck/bin/" + strings.TrimPrefix(header.Name, "./")
		}
		if err := tw.WriteHeader(header); err != nil {
			return err
		}
		if _, err := io.Copy(tw, tr); err != nil {
			return err
		}
	}
	if err := tw.Close(); err != nil {
		return err
	}
	return zw.Close()
}
