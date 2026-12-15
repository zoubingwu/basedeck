package desktop

import (
	"fmt"
	"net/url"
	"runtime"

	"github.com/egoist/mygo"
)

func (a *App) installMenu(version string) {
	quick := &mygo.MenuItem{Label: "Quick Access…", Accelerator: "CmdOrCtrl+P", Click: func(*mygo.MenuItem, *mygo.Window) {
		if mygo.FocusedWindow() == a.win {
			a.win.Update(a.openQuickAccess)
		}
	}}
	settings := &mygo.MenuItem{Label: "Settings…", Accelerator: "CmdOrCtrl+,", Click: func(*mygo.MenuItem, *mygo.Window) { a.openSettings() }}
	updates := &mygo.MenuItem{Label: "Check for Updates…", Click: func(*mygo.MenuItem, *mygo.Window) { a.win.Update(a.checkUpdates) }}
	appMenu := &mygo.MenuItem{Label: "BaseDeck", Submenu: []*mygo.MenuItem{settings, updates}}
	if runtime.GOOS == "darwin" {
		appMenu = &mygo.MenuItem{Role: mygo.RoleAppMenu, Submenu: []*mygo.MenuItem{
			{Role: mygo.RoleAbout}, mygo.Separator(), settings, updates, mygo.Separator(),
			{Role: mygo.RoleServices, Submenu: []*mygo.MenuItem{}}, mygo.Separator(),
			{Role: mygo.RoleHide}, {Role: mygo.RoleHideOthers}, {Role: mygo.RoleUnhide},
			mygo.Separator(), {Role: mygo.RoleQuit},
		}}
	}
	for view, label := range []string{"Show Table Data", "Show Table Structure"} {
		a.viewItems[view] = &mygo.MenuItem{Label: label, Type: mygo.MenuItemRadio, Disabled: true, Click: func(*mygo.MenuItem, *mygo.Window) {
			a.win.Update(func() {
				if a.entity != nil {
					a.setTableView(view)
				}
			})
		}}
	}
	a.viewItems[1].Accelerator = "CmdOrCtrl+Shift+I"
	feedback := &mygo.MenuItem{Label: "Send Feedback…", Click: func(*mygo.MenuItem, *mygo.Window) {
		const address = "feedback@basedeck.app"
		body := fmt.Sprintf("\r\n\r\n---\r\nBaseDeck diagnostics\r\nVersion: %s\r\nOS: %s %s", version, runtime.GOOS, runtime.GOARCH)
		if err := mygo.Shell.OpenExternal("mailto:" + address + "?subject=BaseDeck%20feedback&body=" + url.PathEscape(body)); err != nil {
			a.showDetails(a.win, "Couldn’t open your email app", "Send your feedback to "+address+".")
		}
	}}
	help := &mygo.MenuItem{Label: "Help", Submenu: []*mygo.MenuItem{feedback}}
	if runtime.GOOS == "darwin" {
		help.Role = mygo.RoleHelp
	} else {
		about := &mygo.MenuItem{Label: "About BaseDeck", Click: func(*mygo.MenuItem, *mygo.Window) {
			a.settingsTab = "About"
			a.openSettings()
			a.preferences.win.Invalidate()
		}}
		help.Submenu = append(help.Submenu, mygo.Separator(), about)
	}
	mygo.App.SetMenu(mygo.NewMenu([]*mygo.MenuItem{
		appMenu, {Role: mygo.RoleEditMenu},
		{Label: "View", Submenu: []*mygo.MenuItem{quick, mygo.Separator(), a.viewItems[0], a.viewItems[1], mygo.Separator(), {Role: mygo.RoleToggleFullScreen}}},
		{Role: mygo.RoleWindowMenu}, help,
	}))
	a.win.OnFocus(a.syncViewMenu)
	a.win.OnBlur(a.syncViewMenu)
}

func (a *App) setTableView(view int) {
	a.view = view
	a.syncViewMenu()
}

func (a *App) syncViewMenu() {
	enabled := a.entity != nil && mygo.FocusedWindow() == a.win
	for view, item := range a.viewItems {
		if item.IsEnabled() != enabled {
			item.SetEnabled(enabled)
		}
		if checked := enabled && a.view == view; item.IsChecked() != checked {
			item.SetChecked(checked)
		}
	}
}
