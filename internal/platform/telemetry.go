package platform

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"runtime"
	"time"

	"github.com/google/uuid"
	"github.com/zoubingwu/basedeck/internal/model"
	"github.com/zoubingwu/basedeck/internal/storage"
)

func UsageEnabled(store *storage.Store) bool {
	value, present := store.JSON("telemetry")["enabled"].(bool)
	return !present || value
}
func SaveUsageEnabled(store *storage.Store, enabled bool) error {
	return store.UpdateJSON("telemetry", func(state map[string]any) bool { state["enabled"] = enabled; return true })
}
func ResetUsageID(store *storage.Store) error {
	return store.UpdateJSON("telemetry", func(state map[string]any) bool {
		state["installationId"] = uuid.NewString()
		delete(state, "lastReportAttemptAt")
		delete(state, "lastSuccessfulReportAt")
		return true
	})
}

// ReportUsage preserves the existing opt-out and at-most-daily report format.
func ReportUsage(store *storage.Store, version string) {
	var id string
	var scheduled bool
	now := time.Now().UTC().Format(time.RFC3339Nano)
	err := store.UpdateJSON("telemetry", func(state map[string]any) bool {
		if enabled, present := state["enabled"].(bool); present && !enabled {
			return false
		}
		for _, key := range []string{"lastReportAttemptAt", "lastSuccessfulReportAt"} {
			if value, ok := state[key].(string); ok {
				if stamp, err := time.Parse(time.RFC3339Nano, value); err == nil && time.Since(stamp) < 24*time.Hour {
					return false
				}
			}
		}
		id, _ = state["installationId"].(string)
		if _, err := uuid.Parse(id); err != nil {
			id = uuid.NewString()
		}
		state["installationId"], state["lastReportAttemptAt"] = id, now
		scheduled = true
		return true
	})
	if err != nil || !scheduled {
		return
	}
	platform, arch := runtime.GOOS, runtime.GOARCH
	if platform == "windows" {
		platform = "win32"
	}
	if arch == "amd64" {
		arch = "x64"
	}
	body, _ := json.Marshal(map[string]string{"installationId": id, "appVersion": version, "platform": platform, "arch": arch})
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, model.Website+"/api/telemetry/ping", bytes.NewReader(body))
	if err != nil {
		return
	}
	req.Header.Set("Content-Type", "application/json")
	response, err := http.DefaultClient.Do(req)
	if err != nil {
		return
	}
	response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return
	}
	_ = store.UpdateJSON("telemetry", func(latest map[string]any) bool {
		if enabled, present := latest["enabled"].(bool); present && !enabled {
			return false
		}
		if latest["installationId"] != id {
			return false
		}
		latest["lastSuccessfulReportAt"] = now
		return true
	})
}
