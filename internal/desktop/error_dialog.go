package desktop

import (
	"runtime"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
)

type messageDialog struct {
	win            *mygo.Window
	title, message string
	copiedUntil    time.Time
}

func (a *App) showError(parent *mygo.Window, title string, err error) {
	a.showDetails(parent, title, err.Error())
}

func (a *App) showDetails(parent *mygo.Window, title, message string) {
	if parent.IsDestroyed() {
		return
	}
	if d := a.messageDialogs[parent]; d != nil {
		d.title, d.message, d.copiedUntil = title, message, time.Time{}
		d.win.SetTitle(title)
		d.win.Invalidate()
		focusWindow(d.win)
		return
	}
	d := &messageDialog{title: title, message: message}
	d.win = a.childWindow(mygo.WindowOptions{Parent: parent, Title: title, Width: 480, Height: 196, MinWidth: 320, MinHeight: 160, DisableMinimize: true}, func(c *ui.Context) { a.messageView(c, d) })
	a.messageDialogs[parent] = d
	d.win.OnClosed(func() { delete(a.messageDialogs, parent) })
}
func (a *App) messageView(c *ui.Context, d *messageDialog) {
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
				a.copyText(d.win, "Couldn’t copy the message", func() (string, error) {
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
