package desktop

import "github.com/egoist/mygo"

func (a *App) installMenu() {
	withEntity := func(action func()) func(*mygo.MenuItem, *mygo.Window) {
		return func(*mygo.MenuItem, *mygo.Window) {
			if a.entity != nil {
				a.win.Update(action)
			}
		}
	}
	view := &mygo.MenuItem{Label: "View", Submenu: []*mygo.MenuItem{
		{Label: "Table Data", Click: withEntity(func() { a.view = 0 })},
		{Label: "Table Structure", Accelerator: "CmdOrCtrl+Shift+I", Click: withEntity(func() { a.view = 1 })},
		{Label: "Export Page…", Click: withEntity(a.exportPage)},
		{Label: "Refresh Table", Accelerator: "CmdOrCtrl+R", Click: withEntity(func() { a.loadEntity(*a.entity, a.page.Offset) })},
		{Label: "Check for Updates…", Click: func(*mygo.MenuItem, *mygo.Window) { a.win.Update(a.checkUpdates) }},
		{Type: mygo.MenuItemSeparator},
		{Role: mygo.RoleToggleFullScreen},
	}}
	mygo.App.SetMenu(mygo.NewMenu([]*mygo.MenuItem{
		{Role: mygo.RoleAppMenu}, {Role: mygo.RoleEditMenu}, view, {Role: mygo.RoleWindowMenu},
	}))
}
