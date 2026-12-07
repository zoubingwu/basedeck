package desktop

import (
	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
)

type errorDialog struct {
	open           bool
	title, message string
}

func (d *errorDialog) show(title string, err error) {
	d.open = true
	d.title = title
	d.message = err.Error()
}

func (d *errorDialog) view(c *ui.Context) {
	_, height := c.Size()
	c.Key("operation-error")
	ui.Modal(c, &d.open, func() {
		ui.Text(c, d.title).FontSize(18).FontWeight(600).FillWidth()
		ui.Scroll(c).FillWidth().MaxHeight(height * .45).Children(func() {
			ui.Text(c, d.message).Key("error-message").FillWidth().Selectable()
		})
		ui.Row(c).FillWidth().Justify(ui.End).Gap(8).Children(func() {
			if ui.Button(c, "Copy error").Key("copy-error").Clicked() {
				mygo.Clipboard.WriteText(d.message)
			}
			if ui.PrimaryButton(c, "OK").Key("dismiss-error").AutoFocus().Clicked() {
				d.open = false
			}
		})
	}).Label(d.title).Width(480).Padding(20).Gap(16)
}
