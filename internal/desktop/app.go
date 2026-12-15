package desktop

import (
	"context"
	"crypto/rand"
	"encoding/csv"
	"errors"
	"fmt"
	"maps"
	"os"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
	"github.com/zoubingwu/basedeck/internal/connectors"
	"github.com/zoubingwu/basedeck/internal/mcpclient"
	"github.com/zoubingwu/basedeck/internal/model"
	"github.com/zoubingwu/basedeck/internal/platform"
	"github.com/zoubingwu/basedeck/internal/storage"
)

type App struct {
	windowState
	store *storage.Store
	data  *connectors.Service
	mcp   mcpclient.Connection

	quick                *quickAccess
	recent               []model.Entity
	connections          []model.Connection
	connectionID         string
	connectingID         string
	profile              model.Connection
	connectionName       string
	sidebar              float32
	history              []model.Position
	keyRows              map[string]int
	more                 map[string]connectors.CatalogRequest
	roots                []string
	nodes                map[string]model.Node
	children             map[string][]string
	loading              map[string]bool
	outline              *ui.OutlineState[string]
	treeRow              int
	entity               *model.Entity
	info                 model.EntityInfo
	page                 model.Page
	view                 int
	viewItems            [2]*mygo.MenuItem
	details              rowDetails
	rowState             ui.ListState
	fieldState           ui.ListState
	selected             int
	selection            ui.Selection[int]
	pageSize             int
	busy                 bool
	cancel               context.CancelFunc
	generation           uint64
	connectionGeneration uint64
	editors              map[string]*connectionEditor

	preferences        windowState
	detailWindow       *mygo.Window
	settings           storage.Settings
	mcpRegistration    *registrationStatus
	mcpClientName      string
	copiedConfigClient string
	configCopiedUntil  time.Time
	promptCopiedUntil  time.Time
	mcpClients         []mcpclient.Client
	updates            updateState
	updateContext      context.Context
	messageDialogs     map[*mygo.Window]*messageDialog
	detail             string
	tabs               []*workspaceTab
	activeTab          string
	settingsTab        string
	buildDetails       []buildDetail
	buildCopiedUntil   time.Time
	usageEnabled       bool
}

func Run(store *storage.Store, version string) error {
	list, err := store.Connections()
	if err != nil {
		return err
	}
	a := &App{messageDialogs: make(map[*mygo.Window]*messageDialog), editors: make(map[string]*connectionEditor), store: store, data: connectors.New(), connections: list, sidebar: 240, nodes: map[string]model.Node{}, children: map[string][]string{}, loading: map[string]bool{}, outline: &ui.OutlineState[string]{}, treeRow: -1, selected: -1, pageSize: 100, settings: store.Settings(), settingsTab: "Appearance"}
	a.mcp, err = mcpclient.LocalConnection(store.Dir)
	if err != nil {
		return err
	}
	mygo.App.SetName("BaseDeck")
	if !mygo.App.RequestSingleInstanceLock() {
		return nil
	}
	mygo.App.OnSecondInstance(func([]string, string) {
		if a.win != nil {
			a.win.Restore()
			a.win.Focus()
		}
	})
	mygo.App.WhenReady(func() {
		options := mygo.WindowOptions{Title: "BaseDeck", Width: 1024, Height: 768, MinWidth: 800, MinHeight: 540, StateKey: "workspace", Content: ui.View(a.viewRoot)}
		window := store.JSON("window")
		if width, ok := window["width"].(float64); ok && width >= 800 {
			options.Width = int(width)
		}
		if height, ok := window["height"].(float64); ok && height >= 540 {
			options.Height = int(height)
		}
		if runtime.GOOS == "darwin" {
			options.TitleBarStyle = mygo.TitleBarHidden
			options.TrafficLightPosition = &mygo.Point{X: 10, Y: 7}
		}
		options.AutoHideMenuBar = runtime.GOOS == "windows"
		a.win = mygo.NewWindow(options)
		a.buildDetails = readBuildDetails(version)
		a.installMenu(version)
		a.startUpdateChecks()
		if a.settings.MCPToken != nil && mygo.App.IsPackaged() {
			a.work("Couldn’t update MCP client configurations", a.migrateMCPClients, nil)
		}
		if mygo.App.Version() != "" && os.Getenv("MYGO_AUTOMATION") == "" {
			go platform.ReportUsage(store, version)
		}
	})
	mygo.App.OnQuit(func() {
		if a.cancel != nil {
			a.cancel()
		}
		a.data.Close()
	})
	return mygo.App.Run()
}

// Track detected clients individually so an unavailable CLI can migrate on a later launch.
func (a *App) migrateMCPClients() error {
	done := a.store.JSON("mcpStdioMigration")
	clients := slices.DeleteFunc(mcpclient.Discover(), func(c mcpclient.Client) bool { return done[c.Name] == true })
	if len(clients) == 0 {
		return nil
	}
	token, err := a.store.LegacyMCPToken()
	if err != nil || token == "" {
		return err
	}
	url := fmt.Sprintf("http://127.0.0.1:%d/mcp", a.store.Settings().MCPPort)
	var failures []error
	for _, client := range clients {
		if err := client.Migrate(a.mcp, url, token); err != nil {
			failures = append(failures, fmt.Errorf("%s: %w", client.Name, err))
			continue
		}
		done[client.Name] = true
	}
	if err := a.store.SaveJSON("mcpStdioMigration", done); err != nil {
		failures = append(failures, err)
	}
	return errors.Join(failures...)
}

func (a *App) work(failureTitle string, fn func() error, done func()) {
	a.workIn(&a.windowState, failureTitle, fn, done)
}
func (a *App) newForm(p model.Connection) {
	if editor := a.editors[p.ID]; editor != nil {
		focusWindow(editor.win)
		return
	}
	e := &connectionEditor{App: a}
	title := "Edit Connection"
	if p.ID == "" {
		title = "Add Connection"
	}
	e.drafts = make(map[string]model.Connection)
	if p.Kind == "" {
		e.form.ID = rand.Text()
		e.selectType("mysql")
	} else {
		e.loadForm(p)
	}
	a.editors[p.ID] = e
	e.win = a.childWindow(mygo.WindowOptions{Parent: a.win, Title: title, Width: 720, Height: 582, MinWidth: 540, MinHeight: 340}, func(c *ui.Context) { e.view(c, title) })
	ctx, cancel := context.WithCancel(context.Background())
	go func() {
		types := connectors.ConnectionTypes(ctx, p.Kind)
		e.win.Update(func() {
			if !e.win.IsDestroyed() {
				e.types = types
			}
		})
	}()
	e.win.OnClosed(func() {
		cancel()
		delete(a.editors, p.ID)
		if e.cancelTest != nil {
			e.cancelTest()
		}
	})
}
func (e *connectionEditor) formValue() model.Connection {
	p := e.form
	p.Name = strings.TrimSpace(*e.fields["name"])
	p.Options = map[string]any{}
	for key, value := range e.form.Options {
		p.Options[key] = value
	}
	for key, value := range e.fields {
		if key != "name" && (*value != "" || p.Options[key] != nil) {
			p.Options[key] = *value
		}
	}
	for key, value := range e.flags {
		if key == "useTLS" || *value || p.Options[key] != nil {
			p.Options[key] = *value
		}
	}
	return p
}
func (a *App) connect(p model.Connection) {
	fromWelcome := a.connectionID == ""
	if a.connectingID != "" {
		return
	}
	if fromWelcome {
		a.connectingID = p.ID
	}
	if a.cancel != nil {
		a.cancel()
	}
	a.generation++
	a.connectionGeneration++
	generation := a.generation
	a.busy = true
	if !fromWelcome {
		a.connectionID = p.ID
	}
	a.connectionName = p.Label()
	a.roots = nil
	a.more = make(map[string]connectors.CatalogRequest)
	a.nodes = map[string]model.Node{}
	a.children = map[string][]string{}
	a.loading = map[string]bool{}
	a.outline = &ui.OutlineState[string]{}
	a.treeRow = -1
	a.entity = nil
	a.syncViewMenu()
	a.tabs = nil
	a.activeTab = ""
	a.page = model.Page{}
	a.info = model.EntityInfo{}
	a.history = nil
	a.keyRows = nil
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	a.cancel = cancel
	go func() {
		var profile model.Connection
		err := connectors.ClientError(ctx, p.Kind)
		if err == nil {
			profile, err = a.store.Connection(p.ID)
		}
		var nodes connectors.CatalogPage
		if err == nil {
			nodes, err = a.data.OpenCatalog(ctx, profile)
		}
		a.win.Update(func() {
			if generation != a.generation {
				return
			}
			a.busy = false
			a.connectingID = ""
			if err != nil {
				if !fromWelcome {
					a.disconnect()
				}
				a.showError(a.win, "Couldn’t connect to "+p.Label(), err)
				return
			}
			a.closeQuickAccess()
			a.profile = profile
			a.connectionID = p.ID
			a.win.SetTitle("BaseDeck - " + p.Label())
			p.LastUsed = time.Now().UTC().Format(time.RFC3339)
			go a.store.SaveConnection(p)
			a.appendCatalog(connectors.CatalogRequest{}, nodes)
			a.outline.Generation++
		})
	}()
}

const keyPrefix = "key/"

func (a *App) appendCatalog(r connectors.CatalogRequest, page connectors.CatalogPage) {
	ids := a.children[r.Parent]
	if r.Parent == "" {
		ids = a.roots
	}
	moreID := r.Parent + "/+"
	if !r.First() {
		ids = ids[:len(ids)-1]
		delete(a.more, moreID)
	}
	keys := r.Parent != "" && a.profile.Driver() == "redis"
	if keys && a.keyRows == nil {
		a.keyRows = make(map[string]int)
	}
	for _, n := range page.Items {
		if keys {
			// Key names already round-trip binary data. Keep one copy and an index
			// for duplicate scans and tab selection, without retaining whole nodes.
			if _, exists := a.keyRows[n.Label]; exists {
				continue
			}
			id := keyPrefix + n.Label
			ids = append(ids, id)
			a.keyRows[id[len(keyPrefix):]] = len(ids)
			continue
		}
		if _, exists := a.nodes[n.ID]; exists && (r.Cursor != "" || page.NextCursor != "") {
			continue
		}
		ids = append(ids, n.ID)
		a.nodes[n.ID] = n
	}
	if page.HasMore {
		r.Position = model.Position{Offset: page.NextOffset, Cursor: page.NextCursor}
		a.more[moreID] = r
		label := "Load more…"
		if keys {
			label = "Show more"
		}
		a.nodes[moreID] = model.Node{ID: moreID, Label: label}
		ids = append(ids, moreID)
	}
	if r.Parent == "" {
		a.roots = ids
	} else {
		a.children[r.Parent] = ids
	}
}

func (a *App) catalogLabel(id string) string {
	if a.keyRows != nil && strings.HasPrefix(id, keyPrefix) {
		return id[len(keyPrefix):]
	}
	return a.nodes[id].Label
}

func (a *App) loadChildren(id string) {
	r, more := a.more[id]
	if !more {
		r.Parent = id
	}

	if a.loading[id] {
		return
	}
	a.loading[id] = true
	generation := a.connectionGeneration
	p := a.profile
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		nodes, err := a.data.Browse(ctx, p, r)
		a.win.Update(func() {
			if generation != a.connectionGeneration {
				return
			}
			delete(a.loading, id)
			if err != nil {
				if _, loaded := a.children[id]; !loaded {
					a.outline.Open.Remove(id)
				}
				a.outline.Generation++
				a.showError(a.win, "Couldn’t browse "+a.nodes[id].Label, err)
				return
			}
			a.appendCatalog(r, nodes)
			a.outline.Generation++
		})
	}()
}
func (a *App) loadEntity(e model.Entity, position model.Position) {
	a.loadPage(e, position, false)
}

func (a *App) navigatePage(position model.Position) {
	e := *a.entity
	reuse := a.info.Schema != nil && a.info.Entity == e && a.info.HasMetadata() && a.info.Warning == ""
	a.loadPage(e, position, reuse)
}

func (a *App) loadPage(e model.Entity, position model.Position, reuse bool) {
	a.rememberTab()
	id := e.Namespace + "\x00" + e.Name
	if a.activeTab != id {
		a.activateEntity(e)
		return
	}
	if a.cancel != nil {
		a.cancel()
	}
	a.generation++
	generation := a.generation
	a.entity = &e
	a.busy = true
	a.selected = -1
	a.selection.Clear()
	if !reuse {
		a.info = model.EntityInfo{}
	}
	a.page = model.Page{Offset: position.Offset, Cursor: position.Cursor}
	p := a.profile
	limit := a.pageSize
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	a.cancel = cancel
	reported := false
	report := func(err error) {
		if !reported {
			a.showError(a.win, "Couldn’t open "+e.Name, err)
			reported = true
		}
	}
	if !reuse {
		go func() {
			info, err := a.data.Inspect(ctx, p, e)
			a.win.Update(func() {
				if generation != a.generation {
					return
				}
				if err != nil {
					report(err)
				} else {
					a.info = info
				}
				a.rememberTab()
			})
		}()
	}
	go func() {
		page, err := a.data.Read(ctx, p, connectors.ReadRequest{Entity: e, Limit: limit, Position: position})
		a.win.Update(func() {
			if generation != a.generation {
				return
			}
			a.busy = false
			if err != nil {
				report(err)
			} else {
				a.page = page
			}
			a.rowState.ScrollTo(0, ui.Start)
			a.rememberTab()
		})
	}()
}

func previewStatus(page model.Page) string {
	if page.Truncated && page.NextOffset > page.Offset+len(page.Rows) {
		return "Row exceeds 2 MiB preview limit; skipped. Use Next to continue."
	}
	if page.Truncated {
		return "Preview limited to 2 MiB. Use Next to continue."
	}
	return ""
}
func (a *App) dataView(c *ui.Context) {
	cols := make([]ui.TableColumn, len(a.page.Columns))
	for i, name := range a.page.Columns {
		width := a.columnWidth(i, name)
		cols[i] = ui.TableColumn{ID: fmt.Sprint(i), Width: width, MinWidth: width, MaxWidth: width, Fixed: true}
	}
	a.rowState.Selected = &a.selected
	a.rowState.Selection = &a.selection
	a.rowState.RowHeight = 36
	a.rowState.CellSelect = true
	a.rowState.CellsStyle = ui.CellsStyle{Row: mix(c.Theme().Selection, c.Theme().Background, .45), Stripe: ui.Hex(a.palette(c)["muted"]).Alpha(.18), Cell: c.Theme().Selection, CellText: c.Theme().Text}
	a.rowState.HeaderCell = func(cell ui.Element, index int) {
		name := a.page.Columns[index]
		cell.Label(name).Padding(0, 8).Background(mix(c.Theme().Background, ui.Hex(a.palette(c)["muted"]), .06))
		ui.Text(c, name).SingleLine().TextColor(c.Theme().Text).FontWeight(500)
	}
	a.rowState.CellMenu = func(m *ui.Menu, row, col int) {
		if row < 0 || row >= len(a.page.Rows) || col < 0 || col >= len(a.page.Rows[row]) {
			return
		}
		value := model.Value(a.page.Rows[row][col])
		if m.Item("Copy value").Chosen() {
			mygo.Clipboard.WriteText(value)
		}
		if m.Item("Inspect value").Chosen() {
			a.inspectValue(value)
		}
	}
	theme := *c.Theme()
	theme.Spacing = 4.5
	theme.Border = ui.Transparent
	ui.Themed(c, &theme).Fill().Children(func() {
		c.Key("data-grid")
		table := ui.Table(c, &a.rowState, cols, len(a.page.Rows), func(row, col int) {
			value := ""
			if col < len(a.page.Rows[row]) {
				value = model.Value(a.page.Rows[row][col])
			}
			display := []rune(value)
			if len(display) > 160 {
				value = string(display[:160]) + "…"
			}
			if ui.Text(c, value).Margin(0, -3.25).SingleLine().RowDoubleClicked() && col < len(a.page.Rows[row]) {
				a.inspectValue(model.Value(a.page.Rows[row][col]))
			}
		}).Grow(1).FillWidth()
		if table.Shortcut(ui.Cmd, ui.KeyC) {
			a.copySelection()
		}
	})
}

func (a *App) columnWidth(index int, name string) float32 {
	if a.profile.Kind == "dynamodb" && index == len(a.page.Columns)-1 {
		return 760
	}
	if a.entity != nil && a.entity.Kind == "collection" && index == 1 {
		return 800
	}
	base := 220
	if a.info.Schema != nil && index < len(a.info.Fields) {
		kind := strings.ToLower(a.info.Fields[index].Type)
		switch {
		case strings.Contains(kind, "int"), strings.Contains(kind, "decimal"), strings.Contains(kind, "numeric"), strings.Contains(kind, "float"), strings.Contains(kind, "double"), strings.Contains(kind, "real"):
			base = 140
		case strings.Contains(kind, "date"), strings.Contains(kind, "time"), strings.Contains(kind, "year"):
			base = 170
		case strings.Contains(kind, "bool"), kind == "bit":
			base = 110
		case strings.Contains(kind, "json"), strings.Contains(kind, "array"), strings.Contains(kind, "object"), strings.Contains(kind, "map"):
			base = 280
		}
	}
	return float32(max(base, min(360, max(96, len(strings.TrimSpace(name))*8+48))))
}
func (a *App) copySelection() {
	rows := []int{}
	for row := range a.selection.All() {
		if row >= 0 && row < len(a.page.Rows) {
			rows = append(rows, row)
		}
	}
	slices.Sort(rows)
	columns := a.rowState.SelectedColumns()
	var out strings.Builder
	writer := csv.NewWriter(&out)
	writer.Comma = '\t'
	for _, row := range rows {
		values := []string{}
		for _, id := range columns {
			col, err := strconv.Atoi(id)
			if err == nil && col >= 0 && col < len(a.page.Rows[row]) {
				values = append(values, model.Value(a.page.Rows[row][col]))
			}
		}
		_ = writer.Write(values)
	}
	writer.Flush()
	if out.Len() > 0 {
		mygo.Clipboard.WriteText(strings.TrimSuffix(out.String(), "\n"))
	}
}
func (a *App) structureView(c *ui.Context) {
	if a.info.Schema == nil {
		if len(a.info.Properties) == 0 {
			return
		}
		keys := slices.Sorted(maps.Keys(a.info.Properties))
		cols := []ui.TableColumn{{Title: "Property", Width: 180}, {Title: "Value", Width: 340}}
		a.fieldState.RowHeight = 32
		c.Key("properties-grid")
		ui.Table(c, &a.fieldState, cols, len(keys), func(row, col int) {
			value := keys[row]
			if col == 1 {
				value = a.info.Properties[value]
			}
			ui.Text(c, value).SingleLine()
		}).Fill()
		return
	}
	cols := []ui.TableColumn{{Title: "Field", Width: 200}, {Title: "Type", Width: 180}, {Title: "Nullable", Width: 85}, {Title: "Key", Width: 80}, {Title: "Default", Width: 180}, {Title: "Description", Width: 280}}
	a.fieldState.RowHeight = 30
	c.Key("structure-grid")
	ui.Table(c, &a.fieldState, cols, len(a.info.Fields), func(row, col int) {
		f := a.info.Fields[row]
		value := ""
		switch col {
		case 0:
			value = f.Name
		case 1:
			value = f.Type
		case 2:
			if f.Nullable {
				value = "Yes"
			} else {
				value = "No"
			}
		case 3:
			if f.PrimaryKey {
				value = "Primary"
			}
		case 4:
			if f.Default != nil {
				value = *f.Default
			}
		case 5:
			value = f.Description
		}
		ui.Text(c, value).SingleLine()
	}).Grow(1).FillWidth()
	if len(a.info.Indexes) > 0 {
		ui.Scroll(c).Height(min(140, float32(len(a.info.Indexes))*26+28)).Gap(6).Children(func() {
			ui.Text(c, "Indexes").Bold()
			for _, index := range a.info.Indexes {
				suffix := ""
				if index.Unique {
					suffix = " · unique"
				}
				ui.Text(c, index.Name+" ("+strings.Join(index.Columns, ", ")+")"+suffix).Selectable()
			}
		})
	}
	if len(a.info.ForeignKeys) > 0 {
		ui.Scroll(c).Height(min(120, float32(len(a.info.ForeignKeys))*26+28)).Gap(6).Children(func() {
			ui.Text(c, "Relationships").Bold()
			for _, key := range a.info.ForeignKeys {
				ui.Text(c, strings.Join(key.Columns, ", ")+" → "+key.Table+" ("+strings.Join(key.RefColumns, ", ")+")").Selectable()
			}
		})
	}
}
func (a *App) exportPage(table string, page model.Page) {
	a.work("Couldn’t export the data", func() error {
		path, err := mygo.Dialog.Save(mygo.SaveDialogOptions{Parent: a.win, DefaultPath: table + ".csv", Filters: []mygo.FileFilter{{Name: "CSV", Extensions: []string{"csv"}}}})
		if err != nil || path == "" {
			return err
		}
		f, err := os.Create(path)
		if err != nil {
			return err
		}
		defer f.Close()
		return page.WriteCSV(f)
	}, nil)
}
