package desktop

import (
	"context"
	"crypto/rand"
	"encoding/csv"
	"fmt"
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
	"github.com/zoubingwu/basedeck/internal/mcpserver"
	"github.com/zoubingwu/basedeck/internal/model"
	"github.com/zoubingwu/basedeck/internal/platform"
	"github.com/zoubingwu/basedeck/internal/storage"
)

type App struct {
	store                *storage.Store
	data                 *connectors.Service
	mcp                  *mcpserver.Server
	win                  *mygo.Window
	connections          []model.Connection
	connectionID         string
	connectingID         string
	profile              model.Connection
	connectionName       string
	status               string
	sidebar              float32
	search               string
	roots                []string
	nodes                map[string]model.Node
	children             map[string][]string
	loading              map[string]bool
	outline              *ui.OutlineState[string]
	treeRow              int
	entity               *model.Entity
	schema               model.Schema
	page                 model.Page
	view                 int
	rowState             ui.ListState
	fieldState           ui.ListState
	selected             int
	selection            ui.Selection[int]
	pageSize             int
	busy                 bool
	pending              int
	cancel               context.CancelFunc
	generation           uint64
	connectionGeneration uint64
	editing              bool
	connectionTest       context.Context
	testLoaderAt         time.Time
	form                 model.Connection
	fields               map[string]*string
	flags                map[string]*bool
	settingsOpen         bool
	settings             storage.Settings
	mcpRegistration      *registrationStatus
	mcpClientName        string
	copiedConfigClient   string
	configCopiedUntil    time.Time
	promptCopiedUntil    time.Time
	mcpClients           []mcpclient.Client
	update               *mygo.Update
	errorWindow          *mygo.Window
	errorTitle           string
	errorMessage         string
	errorCopiedUntil     time.Time
	detailOpen           bool
	detail               string
	tabs                 []*workspaceTab
	activeTab            string
	settingsTab          string
	importOpen           bool
	importURL            string
	usageEnabled         bool
}

func Run(store *storage.Store, version string) error {
	list, err := store.Connections()
	if err != nil {
		return err
	}
	a := &App{store: store, data: connectors.New(), connections: list, sidebar: 240, nodes: map[string]model.Node{}, children: map[string][]string{}, loading: map[string]bool{}, outline: &ui.OutlineState[string]{}, treeRow: -1, selected: -1, pageSize: 100, settings: store.Settings(), settingsTab: "Appearance"}
	a.mcp = &mcpserver.Server{Store: store, Data: a.data, Version: version}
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
		a.win = mygo.NewWindow(options)
		a.installMenu()
		a.work("Couldn’t start the MCP server", func() error { return a.mcp.Start() }, nil)
		if mygo.App.Version() != "" && os.Getenv("MYGO_AUTOMATION") == "" {
			go platform.ReportUsage(store, version)
		}
	})
	mygo.App.OnQuit(func() {
		if a.cancel != nil {
			a.cancel()
		}
		a.mcp.Stop()
		a.data.Close()
	})
	return mygo.App.Run()
}
func (a *App) work(failureTitle string, fn func() error, done func()) {
	a.pending++
	go func() {
		err := fn()
		a.win.Update(func() {
			a.pending--
			if err != nil {
				a.status = ""
				a.showError(failureTitle, err)
			} else {
				a.status = ""
				if done != nil {
					done()
				}
			}
		})
	}()
}
func (a *App) newForm(p model.Connection) {
	a.connectionTest = nil
	a.status = ""
	a.form = p
	if a.form.Kind == "" {
		a.form = model.Connection{ID: rand.Text(), Kind: "mysql", Options: map[string]any{"host": "localhost", "port": "3306"}}
	}
	a.fields = map[string]*string{}
	a.flags = map[string]*bool{}
	name := p.Name
	a.fields["name"] = &name
	for _, key := range []string{"host", "port", "user", "password", "dbName", "filePath", "projectId", "defaultDataset", "serviceAccountJson", "apiToken", "accountId", "databaseId", "sshHost", "sshPort", "sshUser", "sshPassword", "sshPrivateKeyPath", "sshPassphrase"} {
		v := a.form.String(key)
		a.fields[key] = &v
	}
	for _, key := range []string{"useTLS", "sshEnabled", "sshUseKey"} {
		v := a.form.Bool(key)
		a.flags[key] = &v
	}
	a.editing = true
}
func (a *App) formValue() model.Connection {
	p := a.form
	p.Name = strings.TrimSpace(*a.fields["name"])
	p.Options = map[string]any{}
	for key, value := range a.form.Options {
		p.Options[key] = value
	}
	for key, value := range a.fields {
		if key != "name" {
			p.Options[key] = *value
		}
	}
	for key, value := range a.flags {
		p.Options[key] = *value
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
	a.status = ""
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
	a.nodes = map[string]model.Node{}
	a.children = map[string][]string{}
	a.loading = map[string]bool{}
	a.outline = &ui.OutlineState[string]{}
	a.treeRow = -1
	a.entity = nil
	a.tabs = nil
	a.activeTab = ""
	a.page = model.Page{}
	a.schema = model.Schema{}
	a.search = ""
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	a.cancel = cancel
	go func() {
		profile, err := a.store.Connection(p.ID)
		var nodes []model.Node
		if err == nil {
			nodes, err = a.data.Catalog(ctx, profile, "")
		}
		a.win.Update(func() {
			if generation != a.generation {
				return
			}
			a.busy = false
			a.connectingID = ""
			if err != nil {
				a.showError("Couldn’t connect to "+p.Label(), err)
				return
			}
			a.profile = profile
			a.connectionID = p.ID
			a.win.SetTitle("BaseDeck - " + p.Label())
			p.LastUsed = time.Now().UTC().Format(time.RFC3339)
			go a.store.SaveConnection(p)
			for _, n := range nodes {
				a.roots = append(a.roots, n.ID)
				a.nodes[n.ID] = n
			}
			a.outline.Generation++
			a.status = ""
		})
	}()
}
func (a *App) loadChildren(id string) {
	if a.loading[id] {
		return
	}
	a.loading[id] = true
	generation := a.connectionGeneration
	p := a.profile
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		nodes, err := a.data.Catalog(ctx, p, id)
		a.win.Update(func() {
			if generation != a.connectionGeneration {
				return
			}
			delete(a.loading, id)
			if err != nil {
				a.status = err.Error()
				return
			}
			ids := []string{}
			for _, n := range nodes {
				ids = append(ids, n.ID)
				a.nodes[n.ID] = n
			}
			a.children[id] = ids
			a.outline.Generation++
		})
	}()
}
func (a *App) loadEntity(e model.Entity, offset int) {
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
	a.schema = model.Schema{}
	a.page = model.Page{Offset: offset}
	p := a.profile
	limit := a.pageSize
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	a.cancel = cancel
	go func() {
		schema, err := a.data.Schema(ctx, p, e)
		a.win.Update(func() {
			if generation != a.generation {
				return
			}
			if err != nil {
				a.status = err.Error()
			} else {
				a.schema = schema
			}
			a.rememberTab()
		})
	}()
	go func() {
		page, err := a.data.Read(ctx, p, e, limit, offset)
		a.win.Update(func() {
			if generation != a.generation {
				return
			}
			a.busy = false
			if err != nil {
				a.status = err.Error()
			} else {
				a.page = page
				a.status = previewStatus(page)
			}
			a.rowState.ScrollTo(0, ui.Start)
			a.rememberTab()
		})
	}()
}

func previewStatus(page model.Page) string {
	if page.NextOffset > page.Offset+len(page.Rows) {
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
	a.rowState.CellsStyle = ui.CellsStyle{Stripe: ui.Hex(a.palette(c)["muted"]).Alpha(.18), Cell: c.Theme().Selection, CellText: c.Theme().Text}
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
			a.detail = value
			a.detailOpen = true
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
			if ui.Text(c, value).Margin(0, -3.25).SingleLine().DoubleClicked() {
				a.detail = model.Value(a.page.Rows[row][col])
				a.detailOpen = true
			}
		}).Grow(1).FillWidth()
		if table.Shortcut(ui.Cmd, ui.KeyC) {
			a.copySelection()
		}
	})
}

func (a *App) columnWidth(index int, name string) float32 {
	base := 220
	if index < len(a.schema.Fields) {
		kind := strings.ToLower(a.schema.Fields[index].Type)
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
	cols := []ui.TableColumn{{Title: "Field", Width: 200}, {Title: "Type", Width: 180}, {Title: "Nullable", Width: 85}, {Title: "Key", Width: 80}, {Title: "Default", Width: 180}, {Title: "Description", Width: 280}}
	a.fieldState.RowHeight = 30
	c.Key("structure-grid")
	ui.Table(c, &a.fieldState, cols, len(a.schema.Fields), func(row, col int) {
		f := a.schema.Fields[row]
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
	if a.schema.Warning != "" {
		ui.Text(c, a.schema.Warning).TextColor(c.Theme().Warning)
	}
	if len(a.schema.Indexes) > 0 {
		ui.Scroll(c).Height(min(140, float32(len(a.schema.Indexes))*26+28)).Gap(6).Children(func() {
			ui.Text(c, "Indexes").Bold()
			for _, index := range a.schema.Indexes {
				suffix := ""
				if index.Unique {
					suffix = " · unique"
				}
				ui.Text(c, index.Name+" ("+strings.Join(index.Columns, ", ")+")"+suffix).Selectable()
			}
		})
	}
	if len(a.schema.ForeignKeys) > 0 {
		ui.Scroll(c).Height(min(120, float32(len(a.schema.ForeignKeys))*26+28)).Gap(6).Children(func() {
			ui.Text(c, "Relationships").Bold()
			for _, key := range a.schema.ForeignKeys {
				ui.Text(c, strings.Join(key.Columns, ", ")+" → "+key.Table+" ("+strings.Join(key.RefColumns, ", ")+")").Selectable()
			}
		})
	}
}
func (a *App) exportPage() {
	page := a.page
	name := "preview.csv"
	if a.entity != nil {
		name = a.entity.Name + ".csv"
	}
	a.work("Couldn’t export the data", func() error {
		path, err := mygo.Dialog.Save(mygo.SaveDialogOptions{Parent: a.win, DefaultPath: name, Filters: []mygo.FileFilter{{Name: "CSV", Extensions: []string{"csv"}}}})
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
