package desktop

import (
	"runtime"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
)

func (a *App) showError(title string, err error) {
	if a.win.IsDestroyed() {
		return
	}
	a.errorTitle, a.errorMessage = title, err.Error()
	a.errorCopiedUntil = time.Time{}
	if w := a.errorWindow; w != nil {
		w.SetTitle(title)
		w.Invalidate()
		w.Focus()
		return
	}

	options := mygo.WindowOptions{
		Parent: a.win, Title: title, Width: 480, Height: 196,
		MinWidth: 320, MinHeight: 160, DisableMinimize: true,
		Content: ui.View(a.errorView),
	}
	if runtime.GOOS == "darwin" {
		options.TitleBarStyle = mygo.TitleBarHidden
	}
	w := mygo.NewWindow(options)
	a.errorWindow = w
	w.OnClosed(func() {
		a.errorWindow = nil
		a.errorTitle, a.errorMessage = "", ""
	})
}

func (a *App) errorView(c *ui.Context) {
	a.applyTheme(c)
	closeWindow := c.Shortcut(0, ui.KeyEscape)
	ui.Column(c).Fill().Background(c.Theme().Background).Children(func() {
		if bar := c.TitleBar(); bar.Height > 0 {
			ui.Box(c).FillWidth().Height(max(bar.Height, bar.Bottom)).DragWindow()
		}
		ui.Scroll(c).FillWidth().Grow(1).Padding(12, 20).Children(func() {
			if runtime.GOOS == "darwin" {
				ui.Text(c, a.errorTitle).FillWidth().FontWeight(600).FontSize(16).Margin(0, 0, 6, 0)
			}
			ui.Text(c, a.errorMessage).Key("error-message").FillWidth().Selectable()
		})
		ui.Row(c).FillWidth().Padding(8, 20, 16, 20).Justify(ui.End).Gap(8).Children(func() {
			label := "Copy"
			if remaining := a.errorCopiedUntil.Sub(c.Now()); remaining > 0 {
				label = "Copied"
				c.After(remaining)
			}
			c.Key("copy-error")
			if ui.Button(c, label).Key("copy-error").MinWidth(80).Clicked() {
				w, message := a.errorWindow, a.errorMessage
				a.copyText("Couldn’t copy the error message", func() (string, error) {
					return message, nil
				}, func() {
					if a.errorWindow == w && a.errorMessage == message {
						a.errorCopiedUntil = time.Now().Add(copyHold)
						w.Invalidate()
					}
				})
			}
			if ui.PrimaryButton(c, "OK").Key("dismiss-error").AutoFocus().Clicked() {
				closeWindow = true
			}
		})
	})
	if closeWindow {
		w := a.errorWindow
		w.Update(w.Close)
	}
}
