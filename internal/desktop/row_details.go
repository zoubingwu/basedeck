package desktop

import (
	"bytes"
	"encoding/json"
	"fmt"
	"time"
	"unicode/utf8"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
	"github.com/zoubingwu/basedeck/internal/model"
)

const detailsWidth = 352

type rowDetails struct {
	width       float32
	hidden      bool
	visible     bool
	row         int
	generation  uint64
	copied      int
	copiedUntil time.Time
	fields      []detailField
}

type detailField struct {
	value   string
	display string
	more    bool
}

func (a *App) hasDetailRow() bool {
	return a.entity != nil && a.view == 0 && a.profile.Driver() != "s3" &&
		a.selected >= 0 && a.selected < len(a.page.Rows) &&
		a.selection.Len() == 1 && a.selection.Has(a.selected)
}

func (a *App) tableWithDetails(c *ui.Context) {
	d := &a.details
	show := !d.hidden && a.hasDetailRow()
	changed := show != d.visible
	d.visible = show
	if !show {
		d.fields = nil
		a.dataView(c)
	} else {
		if d.width == 0 {
			d.width = detailsWidth
		}
		c.Key("row-details-split")
		ui.Split(c, &d.width, func() { a.dataView(c) }, func() { a.detailsView(c) }).
			SplitSecond().SplitReset(detailsWidth).SplitLimits(ui.SplitLimits{FirstMin: 240, SecondMin: 260, SecondMax: 640}).Fill()
		if a.quick == nil && c.Shortcut(0, ui.KeyEscape) {
			d.hidden = true
		}
	}
	if changed && a.quick == nil && a.selection.Len() != 0 {
		a.rowState.Focus(c)
	}
}

func (a *App) moveDetailRow(c *ui.Context, delta int) {
	row := a.selected + delta
	if row < 0 || row >= len(a.page.Rows) {
		return
	}
	a.selection.Clear()
	a.selection.Add(row)
	a.rowState.Choose(row)
	a.rowState.ScrollIntoView(row)
	a.rowState.Focus(c)
}

func (a *App) detailsView(c *ui.Context) {
	if !a.hasDetailRow() {
		return
	}
	d := &a.details
	row := a.selected
	if d.fields == nil || d.row != row || d.generation != a.generation {
		d.row, d.generation = row, a.generation
		d.copiedUntil = time.Time{}
		d.fields = make([]detailField, len(a.page.Columns))
	}
	ui.Column(c).Fill().Background(c.Theme().Background).Children(func() {
		ui.Row(c).Height(36).FillWidth().AlignItems(ui.Center).Padding(0, 6, 0, 14).BorderWidth(0, 0, 1, 0).BorderColor(c.Theme().Border).Children(func() {
			ui.Text(c, "Row details").FontWeight(600).FontSize(13)
			ui.Spacer(c)
			ui.Text(c, fmt.Sprintf("%d / %d", row+1, len(a.page.Rows))).FontSize(12).TextColor(c.Theme().TextMuted)
			if iconButton(c, "up", "Previous row", "previous-row", row == 0) {
				a.moveDetailRow(c, -1)
			}
			if iconButton(c, "down", "Next row", "next-row", row+1 == len(a.page.Rows)) {
				a.moveDetailRow(c, 1)
			}
			if iconButton(c, "close", "Close row details", "close-row-details", false) {
				d.hidden = true
			}
		})
		c.Key(fmt.Sprintf("row-details-%d-%d", a.generation, row))
		ui.List(c, nil, len(a.page.Columns), func(i int) {
			if d.fields[i].display == "" {
				var v any
				if i < len(a.page.Rows[row]) {
					v = a.page.Rows[row][i]
				}
				d.fields[i] = formatDetailField(v)
			}
			a.detailFieldView(c, i, a.page.Columns[i], d.fields[i])
		}).FillWidth().Grow(1).Padding(0, 14, 14, 14)
	})
}

func formatDetailField(v any) detailField {
	text := model.Value(v)
	value := text
	if s, ok := v.(string); ok {
		value = s
	}
	if len(text) > 0 && len(text) <= 64<<10 && (text[0] == '{' || text[0] == '[') {
		var pretty bytes.Buffer
		if json.Indent(&pretty, []byte(text), "", "  ") == nil {
			text = pretty.String()
		}
	}
	const limit = 4096
	more := len(text) > limit
	if more {
		end := limit
		for !utf8.RuneStart(text[end]) {
			end--
		}
		text = text[:end] + "…"
	}
	return detailField{value: value, display: text, more: more}
}

func (a *App) detailFieldView(c *ui.Context, i int, name string, f detailField) {
	d := &a.details
	c.Key(i)
	field := ui.Column(c).FillWidth().Padding(8, 0, 12, 0).BorderWidth(0, 0, 1, 0).BorderColor(c.Theme().Border)
	field.Children(func() {
		ui.Row(c).FillWidth().MinHeight(28).AlignItems(ui.Center).Gap(6).Children(func() {
			ui.Text(c, name).Grow(1).FontSize(12).FontWeight(600).TextColor(c.Theme().TextMuted)
			if a.info.Schema != nil && i < len(a.info.Fields) && a.info.Fields[i].Name == name {
				ui.Text(c, a.info.Fields[i].Type).MaxWidth(112).SingleLine().FontSize(11).TextColor(c.Theme().TextMuted)
			}
			var until time.Time
			if d.copied == i {
				until = d.copiedUntil
			}
			if copyButton(c, "Copy "+name, fmt.Sprintf("copy-field-%d", i), false, until) {
				mygo.Clipboard.WriteText(f.value)
				d.copied, d.copiedUntil = i, c.Now().Add(copyHold)
			}
		})
		value := ui.Text(c, f.display).FillWidth().FontSize(14).Selectable()
		if i >= len(a.page.Rows[d.row]) || a.page.Rows[d.row][i] == nil {
			value.TextColor(c.Theme().TextMuted)
		}
		if f.more {
			c.Key("full-value")
			if ui.Button(c, "View full value").Clicked() {
				a.inspectValue(f.value)
			}
		}
	})
}
