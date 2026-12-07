package desktop

import (
	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
)

func (a *App) showError(title string, err error) {
	if a.win.IsDestroyed() {
		return
	}
	a.errorMessage = err.Error()
	if w := a.errorWindow; w != nil {
		w.SetTitle(title)
		w.Invalidate()
		w.Focus()
		return
	}

	w := mygo.NewWindow(mygo.WindowOptions{
		Parent: a.win, Title: title, Width: 480, Height: 196,
		MinWidth: 320, MinHeight: 160, DisableMinimize: true,
		Content: ui.View(a.errorView),
	})
	a.errorWindow = w
	w.OnClosed(func() {
		a.errorWindow = nil
		a.errorMessage = ""
	})
}

func (a *App) errorView(c *ui.Context) {
	a.applyTheme(c)
	closeWindow := c.Shortcut(0, ui.KeyEscape)
	ui.Column(c).Fill().Padding(16).Gap(12).Background(c.Theme().Background).Children(func() {
		ui.Scroll(c).FillWidth().Grow(1).Children(func() {
			ui.Text(c, a.errorMessage).Key("error-message").FillWidth().Selectable()
		})
		ui.Row(c).FillWidth().Justify(ui.End).Gap(8).Children(func() {
			if ui.Button(c, "Copy error").Key("copy-error").Clicked() {
				mygo.Clipboard.WriteText(a.errorMessage)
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
