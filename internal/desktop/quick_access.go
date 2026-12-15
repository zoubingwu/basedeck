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
	} else {
		group, entities := "Recent", a.recent
		if q.search != nil {
			group, entities = "Objects", q.search.entities
			if a.profile.Driver() == "redis" {
				group = "Keys"
			}
		}
		for _, e := range entities {
			icon := "table"
			if group == "Recent" {
				icon = "clock"
			}
			items = append(items, quickItem{group, e.Name, e.Namespace, icon, func() { a.activateEntity(e) }})
		}
		if s := q.search; s != nil && s.root < len(s.parents) {
			search = &quickItem{group: group, title: "Search in " + a.connectionName, icon: "search"}
			if s.started {
				search.title = "Search more"
			}
			if len(entities) > 0 {
				items = append(items, *search)
				search = nil
			}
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
		if q.search != nil && q.search.cancel != nil {
			ui.Text(c, "Searching…").Padding(6, 10).TextColor(t.TextMuted)
			return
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
			a.searchCatalog(q, q.search)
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
	startsGroup := func(i int) bool { return i == 0 || items[i-1].group != items[i].group }
	var height, top float32
	for i := range items {
		if startsGroup(i) {
			height += header
		}
		if i == q.selected {
			top = height
		}
		height += rowHeight
	}
	height = min(height, 368)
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
		var skipped float32
		for i, item := range items {
			if i < first || i >= last {
				skipped += rowHeight
				if startsGroup(i) {
					skipped += header
				}
				continue
			}
			if skipped > 0 {
				ui.Box(c).Height(skipped).Shrink(0)
				skipped = 0
			}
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
		if skipped > 0 {
			ui.Box(c).Height(skipped).Shrink(0)
		}
	})
	return choice
}
