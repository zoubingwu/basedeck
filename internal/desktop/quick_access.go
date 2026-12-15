package desktop

import (
	"fmt"
	"slices"
	"strings"

	"github.com/egoist/mygo/ui"
	"github.com/zoubingwu/basedeck/internal/model"
)

type quickAccess struct {
	open     bool
	query    string
	selected int
	scroll   ui.ScrollState
	search   *catalogSearch
	profiles []model.Connection
}

type quickItem struct {
	group, title, detail, icon string
	run                        func() // nil continues the search in the current dialog
}

func (a *App) openQuickAccess() {
	if a.quick == nil && a.connectingID == "" {
		a.quick = &quickAccess{open: true}
		if a.connectionID == "" {
			a.quick.profiles = slices.Clone(a.connections)
			slices.SortStableFunc(a.quick.profiles, func(x, y model.Connection) int { return strings.Compare(y.LastUsed, x.LastUsed) })
		}
	}
}

func (a *App) closeQuickAccess() {
	if a.quick != nil && a.quick.search != nil {
		a.quick.search.stop()
	}
	a.quick = nil
}

func (a *App) quickButton(c *ui.Context, welcome bool) {
	c.Key("quick-access")
	b := toolbarButton(c, "Quick Access", "quick-access", false).Tooltip("Quick Access   " + ui.ShortcutText(ui.Cmd, ui.KeyP))
	if welcome {
		b.Size(36, 36).Border(1, c.Theme().Border).Radius(6).Background(c.Theme().Background)
	}
	b.Children(func() { ui.Icon(c, icons["search"]).Size(16, 16) })
	if b.Clicked() {
		a.openQuickAccess()
	}
}

func (a *App) quickItems(q *quickAccess) []quickItem {
	var items []quickItem
	var search *quickItem
	needle := strings.ToLower(q.query)
	matches := func(name string) bool { return needle == "" || strings.Contains(strings.ToLower(name), needle) }
	if a.connectionID == "" {
		for _, p := range q.profiles {
			kind := model.Database(p.Kind).Label
			if matches(p.Label()) || matches(kind) {
				items = append(items, quickItem{"Connections", p.Label(), kind, "database", func() { a.connect(p) }})
			}
		}
	} else if s := q.search; s != nil {
		// Reuse the backing array for the small command tail after the cached matches.
		items = s.matches
		if s.root < len(s.parents) {
			search = &quickItem{group: s.group, title: "Search in " + a.connectionName, icon: "search"}
			if s.cancel != nil {
				search.title = "Searching…"
				search.icon = "loader"
			} else if s.started {
				search.title = "Show more"
			}
			if len(items) > 0 || s.started || s.cancel != nil {
				items = append(items, *search)
				search = nil
			}
		}
	} else {
		for _, e := range a.recent {
			items = append(items, quickItem{"Recent", e.Name, e.Namespace, "clock", func() { a.activateEntity(e) }})
		}
	}

	command := func(title, icon, shortcut string, run func()) {
		if matches(title) {
			items = append(items, quickItem{"Commands", title, shortcut, icon, run})
		}
	}
	command("New Connection…", "plus", "", func() { a.newForm(model.Connection{}) })
	if a.entity != nil {
		if !a.busy {
			command("Refresh Current Page", "refresh", ui.ShortcutText(ui.Cmd, ui.KeyR), a.refreshPage)
		}
		if a.view == 0 {
			command("Show Table Structure", "table", ui.ShortcutText(ui.Cmd|ui.Shift, ui.KeyI), func() { a.setTableView(1) })
		} else {
			command("Show Table Data", "table", "", func() { a.setTableView(0) })
		}
		if len(a.page.Columns) > 0 {
			command("Export Current Page as CSV…", "file", "", func() { a.exportPage(a.entity.Name, a.page) })
		}
	}
	command("Preferences…", "settings", ui.ShortcutText(ui.Cmd, ui.KeyComma), a.openSettings)
	if a.connectionID != "" && !a.busy {
		command("Disconnect", "disconnect", "", a.disconnect)
	}
	// A matching command should take precedence over a remote search.
	if search != nil {
		if len(items) > 0 {
			search.group = "Commands"
		}
		items = append(items, *search)
	}
	return items
}

func (a *App) quickAccessView(c *ui.Context) {
	q := a.quick
	if q == nil {
		return
	}
	var choice *quickItem
	t := c.Theme()
	_, h := c.Size()
	ui.DialogBase(c, &q.open, func(back, panel ui.Element) {
		back.Background(ui.RGBA(0, 0, 0, .22)).Justify(ui.Start).Padding(h*.14, 16, 16, 16)
		panel.Width(540).MaxWidthPercent(100).MaxHeightPercent(100).Padding(8).Gap(6).Background(t.Background).Border(1, t.Border).Radius(12).Label("Quick Access")
		placeholder := "Search objects and commands…"
		if a.connectionID == "" {
			placeholder = "Search connections and commands…"
		} else if a.profile.Driver() == "redis" {
			placeholder = "Search keys and commands…"
		}
		old := q.query
		field := ui.TextInput(c.Key("quick-search"), &q.query).Label("Quick Access").Placeholder(placeholder).Role(ui.RoleComboBox).AutoComplete(ui.AutoCompleteList).HasPopup(ui.PopupListBox).Expanded(true)
		if old != q.query {
			if q.search != nil {
				q.search.stop()
			}
			q.selected, q.scroll.Y = 0, 0
			q.search = a.localSearch(q.query)
		}
		items := a.quickItems(q)
		if len(items) == 0 {
			ui.Text(c, "No results").Padding(10, 10).TextColor(t.TextMuted)
			return
		}
		choice = q.list(c, field, items)
	})
	if !q.open {
		a.closeQuickAccess()
		return
	}
	if choice != nil {
		if choice.run == nil {
			if q.search.cancel == nil {
				a.searchCatalog(q, q.search)
			}
			return
		}
		a.closeQuickAccess()
		choice.run()
	}
}

func (q *quickAccess) list(c *ui.Context, field ui.Element, items []quickItem) *quickItem {
	const rowHeight, header = float32(32), float32(24)
	q.selected = min(q.selected, len(items)-1)
	moved := true
	switch {
	case field.Shortcut(0, ui.KeyDown):
		q.selected = (q.selected + 1) % len(items)
	case field.Shortcut(0, ui.KeyUp):
		q.selected = (q.selected + len(items) - 1) % len(items)
	default:
		moved = false
	}
	// Commands are the only possible second group. Find their start from
	// the short end so rendering stays independent of the number of matches.
	split := len(items)
	for split > 0 && items[split-1].group == "Commands" {
		split--
	}
	startsGroup := func(i int) bool { return i == 0 || i == split }
	offset := func(i int) float32 {
		y := float32(i) * rowHeight
		if i > 0 {
			y += header
		}
		if split > 0 && i > split {
			y += header
		}
		return y
	}
	height := min(offset(len(items)), 368)
	top := offset(q.selected+1) - rowHeight
	if moved {
		view := height
		if h := q.scroll.Bounds(c).H; h > 0 {
			view = min(h, view)
		}
		q.scroll.Y = max(min(q.scroll.Y, top-header), top+rowHeight-view)
	}
	var choice *quickItem
	if field.Submitted() {
		choice = &items[q.selected]
	}
	list := ui.Scroll(c.Key("quick-list")).TrackScroll(&q.scroll).Height(height).MinHeight(0).Shrink(1).Role(ui.RoleListBox).Label("Quick Access")
	field.Controls(list)
	t := c.Theme()
	list.Children(func() {
		// Only build visible options, with space for the group headings.
		first := max(0, int(q.scroll.Y/rowHeight)-3)
		last := min(len(items), first+int(height/rowHeight)+6)
		first = min(first, last)
		if first > 0 {
			ui.Box(c).Height(offset(first)).Shrink(0)
		}
		for i := first; i < last; i++ {
			item := items[i]
			if startsGroup(i) {
				ui.Row(c).Height(header).Shrink(0).Padding(0, 10).AlignItems(ui.Center).Children(func() { ui.Text(c, item.group).FontSize(12).FontWeight(500).TextColor(t.TextMuted) })
			}
			chosen := q.selected == i
			row := ui.Row(c.Key(fmt.Sprintf("quick-item-%d", i))).Height(rowHeight).Shrink(0).Gap(10).Padding(0, 10).AlignItems(ui.Center).Role(ui.RoleOption).Label(item.title).Description(item.detail).AccessSelected(chosen).PositionInSet(i+1, len(items)).KeepFocus().Radius(6)
			if chosen {
				field.ActiveDescendant(row)
				row.Background(t.Selection)
			} else if row.Hovered() {
				row.Background(t.SurfaceHover)
			}
			row.Children(func() {
				ui.Icon(c, icons[item.icon]).Size(16, 16)
				ui.Text(c, item.title).Grow(1).MinWidth(0).SingleLine()
				if item.detail != "" {
					ui.Text(c, item.detail).FontSize(12).TextColor(t.TextMuted).SingleLine()
				}
			})
			if row.Clicked() {
				choice = &items[i]
			}
		}
		if last < len(items) {
			ui.Box(c).Height(offset(len(items)) - offset(last)).Shrink(0)
		}
	})
	return choice
}
