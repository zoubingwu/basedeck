package desktop

import (
	"runtime"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
)

type errorDialog struct {
	win            *mygo.Window
	title, message string
	copiedUntil    time.Time
}

func (a *App) showError(parent *mygo.Window, title string, err error) {
	if parent.IsDestroyed() {
		return
	}
	if parent == a.win && a.connectionID != "" {
		a.status = title + ": " + err.Error()
		return
	}
	if d := a.errorDialogs[parent]; d != nil {
		d.title, d.message, d.copiedUntil = title, err.Error(), time.Time{}
		d.win.SetTitle(title)
		d.win.Invalidate()
		focusWindow(d.win)
		return
	}
	d := &errorDialog{title: title, message: err.Error()}
	d.win = a.childWindow(mygo.WindowOptions{Parent: parent, Title: title, Width: 480, Height: 196, MinWidth: 320, MinHeight: 160, DisableMinimize: true}, func(c *ui.Context) { a.errorView(c, d) })
	a.errorDialogs[parent] = d
	d.win.OnClosed(func() { delete(a.errorDialogs, parent) })
}
func (a *App) errorView(c *ui.Context, d *errorDialog) {
	ui.Column(c).Fill().Children(func() {
		ui.Scroll(c).FillWidth().Grow(1).Padding(12, 20).Children(func() {
			if runtime.GOOS == "darwin" {
				ui.Text(c, d.title).FillWidth().FontWeight(600).FontSize(16).Margin(0, 0, 6, 0)
			}
			ui.Text(c, d.message).Key("error-message").FillWidth().Selectable()
		})
		ui.Row(c).FillWidth().Padding(8, 20, 16, 20).Justify(ui.End).Gap(8).Children(func() {
			label := "Copy"
			if remaining := d.copiedUntil.Sub(c.Now()); remaining > 0 {
				label = "Copied"
				c.After(remaining)
			}
			c.Key("copy-error")
			if ui.Button(c, label).Key("copy-error").MinWidth(80).Clicked() {
				message := d.message
				a.copyText(d.win, "Couldn’t copy the error message", func() (string, error) {
					return message, nil
				}, func() {
					if d.message == message {
						d.copiedUntil = time.Now().Add(copyHold)
						d.win.Invalidate()
					}
				})
			}
			if ui.PrimaryButton(c, "OK").Key("dismiss-error").AutoFocus().Clicked() {
				d.win.Update(d.win.Close)
			}
		})
	})
}
