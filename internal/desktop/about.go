package desktop

import (
	"cmp"
	"runtime"
	"runtime/debug"
	"strings"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
)

type buildDetail struct {
	label, value string
}

func readBuildDetails(version string) []buildDetail {
	system := map[string]string{"darwin": "macOS", "windows": "Windows", "linux": "Linux"}[runtime.GOOS]
	details := []buildDetail{
		{label: "Version", value: cmp.Or(mygo.App.Version(), version)},
		{label: "Platform", value: cmp.Or(system, runtime.GOOS) + " (" + runtime.GOARCH + ")"},
		{label: "Go", value: strings.TrimPrefix(runtime.Version(), "go")},
	}
	info, ok := debug.ReadBuildInfo()
	if !ok {
		return details
	}
	for _, dep := range info.Deps {
		if dep.Path == "github.com/egoist/mygo" {
			if dep.Replace != nil {
				dep = dep.Replace
			}
			details = append(details, buildDetail{label: "MyGo", value: cmp.Or(dep.Version, "Local")})
			break
		}
	}
	var revision, committed string
	for _, setting := range info.Settings {
		switch setting.Key {
		case "vcs.revision":
			revision = setting.Value
		case "vcs.time":
			committed = setting.Value
		}
	}
	if revision != "" {
		details = append(details, buildDetail{label: "Commit", value: revision[:min(12, len(revision))]})
	}
	if date, err := time.Parse(time.RFC3339, committed); err == nil {
		details = append(details, buildDetail{label: "Commit date", value: date.UTC().Format("2006-01-02 15:04 UTC")})
	}
	return details
}

func (a *App) aboutSettings(c *ui.Context) {
	ui.Row(c).FillWidth().AlignItems(ui.Center).Children(func() {
		ui.Text(c, "About BaseDeck").FontSize(18).FontWeight(500).Grow(1)
		if copyButton(c, "Copy build information", "about-copy", false, a.buildCopiedUntil) {
			a.copyText(a.preferences.win, "Couldn’t copy build information", func() (string, error) {
				lines := []string{"BaseDeck"}
				for _, detail := range a.buildDetails {
					lines = append(lines, detail.label+": "+detail.value)
				}
				return strings.Join(lines, "\n"), nil
			}, func() {
				a.buildCopiedUntil = time.Now().Add(copyHold)
			})
		}
	})
	ui.Divider(c)
	for _, detail := range a.buildDetails {
		ui.Row(c).FillWidth().Children(func() {
			ui.Text(c, detail.label).Width(116).TextColor(c.Theme().TextMuted)
			ui.Text(c, detail.value).Grow(1)
		})
	}
}
