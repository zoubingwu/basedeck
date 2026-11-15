package platform

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path"
	"runtime"
	"strings"
	"time"

	"github.com/egoist/mygo"
	"github.com/zoubingwu/basedeck/internal/model"
	"github.com/zoubingwu/basedeck/internal/storage"
)

type License struct {
	Store   *storage.Store
	Version string
	Client  *http.Client
}

func NewLicense(store *storage.Store, version string) *License {
	return &License{Store: store, Version: version, Client: &http.Client{Timeout: 25 * time.Second}}
}
func (l *License) request(ctx context.Context, endpoint string, input any) (map[string]any, error) {
	b, err := json.Marshal(input)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, "POST", model.Website+endpoint, bytes.NewReader(b))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := l.Client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	result := map[string]any{}
	decoder := json.NewDecoder(io.LimitReader(resp.Body, 1<<20))
	if err := decoder.Decode(&result); err != nil {
		return nil, err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		message := readString(result, "message")
		if detail, ok := result["error"].(map[string]any); ok {
			message = readString(detail, "message")
			if code := readString(detail, "code"); code == "license_invalid" || code == "license_blocked" {
				current := l.Store.JSON("license")
				current["status"] = "invalid"
				_ = l.Store.SaveJSON("license", current)
			}
		}
		return nil, fmt.Errorf("license service %d: %s", resp.StatusCode, message)
	}
	return result, nil
}
func readString(m map[string]any, key string) string { v, _ := m[key].(string); return v }
func (l *License) persist(current, result map[string]any) error {
	if summary, ok := result["license"].(map[string]any); ok {
		for _, key := range []string{"updatesUntil", "isLifetime"} {
			if v, ok := summary[key]; ok {
				current[key] = v
			}
		}
		if v, ok := summary["source"]; ok {
			current["licenseSource"] = v
		}
	}
	if allowed, ok := result["currentVersionAllowed"]; ok {
		current["currentVersionAllowed"] = allowed
	}
	current["status"] = "active"
	current["lastValidatedAt"] = time.Now().UTC().Format(time.RFC3339)
	return l.Store.SaveJSON("license", current)
}
func (l *License) Activate(ctx context.Context, key string) error {
	id, err := l.Store.DeviceID()
	if err != nil {
		return err
	}
	host, _ := os.Hostname()
	result, err := l.request(ctx, "/api/licenses/activate", map[string]any{"licenseKey": strings.TrimSpace(key), "deviceFingerprint": id, "deviceName": host, "platform": platformName(), "currentVersion": l.Version})
	if err != nil {
		return err
	}
	current := l.Store.JSON("license")
	current["licenseKey"] = strings.TrimSpace(key)
	current["instanceId"] = ""
	if instance, ok := result["instance"].(map[string]any); ok {
		if id := instance["id"]; id != nil {
			current["instanceId"] = fmt.Sprint(id)
		}
	}
	if current["instanceId"] == "" {
		return errors.New("license service did not return a device activation")
	}
	return l.persist(current, result)
}
func (l *License) Validate(ctx context.Context) error {
	current := l.Store.JSON("license")
	if readString(current, "licenseKey") == "" {
		return errors.New("activate a license first")
	}
	result, err := l.request(ctx, "/api/licenses/validate", map[string]any{"licenseKey": current["licenseKey"], "instanceId": current["instanceId"], "currentVersion": l.Version})
	if err != nil {
		return err
	}
	return l.persist(current, result)
}
func (l *License) Deactivate(ctx context.Context) error {
	current := l.Store.JSON("license")
	if _, err := l.request(ctx, "/api/licenses/deactivate", map[string]any{"licenseKey": current["licenseKey"], "instanceId": current["instanceId"]}); err != nil {
		return err
	}
	delete(current, "licenseKey")
	delete(current, "instanceId")
	current["status"] = "none"
	return l.Store.SaveJSON("license", current)
}

func platformName() string {
	if runtime.GOOS == "darwin" {
		return "macos"
	}
	if runtime.GOOS == "windows" {
		return "windows"
	}
	return "linux"
}

type updateSource struct {
	url    string
	client *http.Client
}

func (s updateSource) Open(ctx context.Context, address string) (io.ReadCloser, error) {
	u, err := url.Parse(address)
	if err != nil || u.Scheme != "https" {
		return nil, errors.New("updates require HTTPS")
	}
	req, err := http.NewRequestWithContext(ctx, "GET", address, nil)
	if err != nil {
		return nil, err
	}
	resp, err := s.client.Do(req)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode != 200 {
		resp.Body.Close()
		return nil, fmt.Errorf("update download: HTTP %d", resp.StatusCode)
	}
	return resp.Body, nil
}
func (s updateSource) Manifest(ctx context.Context, pre bool) (io.ReadCloser, error) {
	return s.Open(ctx, s.url)
}
func (l *License) Check(ctx context.Context) (*mygo.Update, error) {
	current := l.Store.JSON("license")
	if readString(current, "licenseKey") == "" {
		return nil, errors.New("activate a license to receive updates")
	}
	arch := runtime.GOARCH
	if arch == "amd64" {
		arch = "x64"
	}
	result, err := l.request(ctx, "/api/updates/check", map[string]any{"licenseKey": current["licenseKey"], "instanceId": current["instanceId"], "currentVersion": l.Version, "platform": platformName(), "arch": arch, "channel": "stable"})
	if err != nil {
		return nil, err
	}
	if err := l.persist(current, result); err != nil {
		return nil, err
	}
	manifest := readString(result, "latestManifestUrl")
	if manifest == "" {
		return nil, nil
	}
	u, err := url.Parse(manifest)
	if err != nil || u.Scheme != "https" || u.Host != "github.com" || !strings.HasPrefix(u.Path, "/zoubingwu/basedeck-releases/releases/download/") {
		return nil, errors.New("unexpected update manifest location")
	}
	u.Path = path.Join(path.Dir(u.Path), fmt.Sprintf("update-%s-%s.json", runtime.GOOS, runtime.GOARCH))
	u.RawQuery = ""
	u.Fragment = ""
	downloadClient := *l.Client
	downloadClient.Timeout = 10 * time.Minute
	mygo.Updater.SetSource(updateSource{url: u.String(), client: &downloadClient})
	return mygo.Updater.Check(ctx)
}
