package desktop

import (
	"context"
	"fmt"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
)

type updateState struct {
	available *mygo.Update
	status    string
	busy      bool
	installed bool
}

func (a *App) updateControls(c *ui.Context) {
	u := a.updates
	if u.busy {
		ui.Text(c, u.status)
		return
	}
	label, action := "Check for Updates", a.checkUpdates
	switch {
	case u.installed:
		label, action = "Relaunch", func() { mygo.App.Relaunch() }
	case u.available != nil:
		label, action = "Install Update", a.installUpdate
	}
	ui.Row(c).FillWidth().Gap(12).AlignItems(ui.Center).Children(func() {
		if u.status != "" {
			ui.Text(c, u.status).Grow(1)
		}
		if ui.Button(c.Key("about-update-"+label), label).Height(34).Clicked() {
			action()
		}
	})
}

func (a *App) setUpdateState(state updateState) {
	a.updates = state
	a.win.Invalidate()
	if w := a.preferences.win; w != nil {
		w.Invalidate()
	}
}

func (a *App) updateFailed(title string, err error) {
	a.setUpdateState(updateState{status: title})
	parent := a.preferences.win
	if parent == nil {
		parent = a.win
	}
	a.showError(parent, title, err)
}

func (a *App) checkUpdates() {
	if a.updates.busy {
		return
	}
	a.setUpdateState(updateState{busy: true, status: "Checking for updates…"})
	go func() {
		update, err := mygo.Updater.Check(context.Background())
		a.win.Update(func() {
			switch {
			case err != nil:
				a.updateFailed("Couldn’t check for updates", err)
			case update == nil:
				a.setUpdateState(updateState{status: "BaseDeck is up to date"})
			default:
				a.setUpdateState(updateState{available: update, status: "BaseDeck " + update.Version + " is available"})
			}
		})
	}()
}

func (a *App) installUpdate() {
	update := a.updates.available
	a.setUpdateState(updateState{busy: true, status: "Downloading update…"})
	go func() {
		last := int64(-1)
		err := update.Install(context.Background(), func(downloaded, total int64) {
			if total <= 0 {
				return
			}
			percent := min(100, downloaded*100/total)
			if percent == last {
				return
			}
			last = percent
			status := fmt.Sprintf("Downloading update… %d%%", percent)
			if percent == 100 {
				status = "Installing update…"
			}
			a.win.Update(func() {
				a.setUpdateState(updateState{busy: true, status: status})
			})
		})
		a.win.Update(func() {
			if err != nil {
				a.updateFailed("Couldn’t install the update", err)
				return
			}
			a.setUpdateState(updateState{
				available: update, installed: true, status: "Relaunch to finish updating to " + update.Version,
			})
		})
	}()
}
