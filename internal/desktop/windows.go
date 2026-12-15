package desktop

import (
	"bytes"
	"encoding/json"
	"runtime"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
)

type windowState struct {
	win     *mygo.Window
	pending int
}

func (a *App) workIn(activity *windowState, title string, operation func() error, done func()) {
	w := activity.win
	activity.pending++
	go func() {
		err := operation()
		w.Update(func() {
			activity.pending--
			if err != nil {
				if !w.IsDestroyed() {
					a.showError(w, title, err)
				}
			} else if done != nil {
				done()
			}
			if activity.win != nil && activity.win != w {
				activity.win.Invalidate()
			}
		})
	}()
}

func (a *App) showInfo(parent *mygo.Window, title, message string) {
	if parent.IsDestroyed() {
		return
	}
	go func() {
		_, err := mygo.Dialog.Message(mygo.MessageOptions{
			Parent: parent, Type: mygo.MessageInfo, Title: title, Message: message,
		})
		if err != nil {
			parent.Update(func() { a.showError(parent, title, err) })
		}
	}()
}

func focusWindow(w *mygo.Window) {
	if w.IsMinimized() {
		w.Restore()
	}
	w.Focus()
}

func (a *App) childWindow(options mygo.WindowOptions, content func(*ui.Context)) *mygo.Window {
	var w *mygo.Window
	if runtime.GOOS == "darwin" {
		options.TitleBarStyle = mygo.TitleBarHidden
	}
	options.Content = ui.View(func(c *ui.Context) {
		a.applyTheme(c)
		ui.Column(c).Fill().Background(c.Theme().Background).Children(func() {
			if bar := c.TitleBar(); bar.Height > 0 {
				ui.Box(c).FillWidth().Height(max(bar.Height, bar.Bottom)).DragWindow()
			}
			content(c)
		})
		if c.Shortcut(0, ui.KeyEscape) {
			w.Update(w.Close)
		}
	})
	options.AutoHideMenuBar = runtime.GOOS == "windows"
	w = mygo.NewWindow(options)
	return w
}

func (e *connectionEditor) openImport() {
	if e.importWindow != nil {
		focusWindow(e.importWindow)
		return
	}
	e.importURL = ""
	w := e.childWindow(mygo.WindowOptions{Parent: e.win, Title: "Import from URL", Width: 470, Height: 202, MinWidth: 360, MinHeight: 190}, e.importView)
	e.importWindow = w
	w.OnClosed(func() { e.importWindow = nil; e.importURL = "" })
}

func (e *connectionEditor) importView(c *ui.Context) {
	ui.Column(c).Fill().Padding(12, 20, 16, 20).Gap(8).Children(func() {
		ui.Text(c, "Connection URL").FontSize(16).FontWeight(600)
		c.Key("connection-import-url")
		ui.TextInput(c, &e.importURL).Label("Connection URL").AutoFocus().FillWidth().Height(36)
		ui.Box(c).Grow(1)
		ui.Row(c).FillWidth().Justify(ui.End).Gap(8).Children(func() {
			if ui.Button(c, "Cancel").Clicked() {
				w := e.importWindow
				w.Update(w.Close)
			}
			if ui.PrimaryButton(c, "Import").Key("apply-import-url").Clicked() {
				e.importConnectionURL()
			}
		})
	})
}

func (a *App) inspectValue(value string) {
	if a.entity != nil && (a.entity.Kind == "collection" || a.profile.Kind == "dynamodb") && len(value) > 0 && value[0] == '{' {
		var pretty bytes.Buffer
		if json.Indent(&pretty, []byte(value), "", "  ") == nil {
			value = pretty.String()
		}
	}
	a.detail = value
	if w := a.detailWindow; w != nil {
		w.Invalidate()
		focusWindow(w)
		return
	}
	a.detailWindow = a.childWindow(mygo.WindowOptions{Parent: a.win, Title: "Cell value", Width: 620, Height: 360, MinWidth: 300, MinHeight: 170}, a.detailView)
	a.detailWindow.OnClosed(func() { a.detailWindow = nil; a.detail = "" })
}

func (a *App) detailView(c *ui.Context) {
	ui.Column(c).Fill().Padding(12, 20, 16, 20).Gap(10).Children(func() {
		ui.Text(c, "Cell value").FontSize(16).FontWeight(600)
		c.Key("cell-value-scroll")
		ui.Scroll(c).FillWidth().Grow(1).Children(func() { ui.Text(c, a.detail).Key("cell-value").FillWidth().Selectable() })
		ui.Row(c).FillWidth().Justify(ui.End).Gap(8).Children(func() {
			if ui.Button(c, "Copy").Key("copy-cell").Clicked() {
				mygo.Clipboard.WriteText(a.detail)
			}
			if ui.PrimaryButton(c, "Close").Key("close-cell").Clicked() {
				w := a.detailWindow
				w.Update(w.Close)
			}
		})
	})
}
