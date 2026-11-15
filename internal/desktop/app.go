package desktop

import (
	"context"
	"crypto/rand"
	"encoding/csv"
	"errors"
	"fmt"
	"os"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
	"github.com/zoubingwu/basedeck/internal/connectors"
	"github.com/zoubingwu/basedeck/internal/mcpserver"
	"github.com/zoubingwu/basedeck/internal/model"
	"github.com/zoubingwu/basedeck/internal/platform"
	"github.com/zoubingwu/basedeck/internal/storage"
)

type App struct {
	store                *storage.Store
	data                 *connectors.Service
	mcp                  *mcpserver.Server
	license              *platform.License
	win                  *mygo.Window
	version              string
	connections          []model.Connection
	connectionID         string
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
	form                 model.Connection
	fields               map[string]*string
	flags                map[string]*bool
	settingsOpen         bool
	settings             storage.Settings
	licenseKey           string
	licenseStatus        string
	mcpPort              string
	update               *mygo.Update
	detailOpen           bool
	detail               string
}

func Run(store *storage.Store, version string) error {
	list, err := store.Connections()
	if err != nil {
		return err
	}
	a := &App{store: store, data: connectors.New(), connections: list, version: version, sidebar: 260, nodes: map[string]model.Node{}, children: map[string][]string{}, loading: map[string]bool{}, outline: &ui.OutlineState[string]{}, treeRow: -1, selected: -1, pageSize: 100, settings: store.Settings()}
	a.license = platform.NewLicense(store, version)
	a.mcp = &mcpserver.Server{Store: store, Data: a.data, Version: version}
	a.refreshLicense()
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
		a.win = mygo.NewWindow(mygo.WindowOptions{Title: "BaseDeck", Width: 1180, Height: 780, MinWidth: 800, MinHeight: 540, StateKey: "main", Content: ui.View(a.viewRoot)})
		mygo.App.SetMenu(mygo.NewMenu([]*mygo.MenuItem{{Role: mygo.RoleAppMenu}, {Role: mygo.RoleEditMenu}, {Role: mygo.RoleViewMenu}, {Role: mygo.RoleWindowMenu}}))
		a.work(func() error { return a.mcp.Start() }, nil)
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
func (a *App) work(fn func() error, done func()) {
	a.pending++
	go func() {
		err := fn()
		a.win.Update(func() {
			a.pending--
			if err != nil {
				a.status = err.Error()
			} else {
				a.status = ""
				if done != nil {
					done()
				}
			}
		})
	}()
}
func (a *App) refreshLicense() {
	license := a.store.JSON("license")
	a.licenseStatus = fmt.Sprint(license["status"])
	if a.licenseStatus == "<nil>" {
		a.licenseStatus = "Not activated"
	}
}
func (a *App) newForm(p model.Connection) {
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
	if a.cancel != nil {
		a.cancel()
	}
	a.generation++
	a.connectionGeneration++
	generation := a.generation
	a.busy = true
	a.connectionID = p.ID
	a.connectionName = p.Label()
	a.roots = nil
	a.nodes = map[string]model.Node{}
	a.children = map[string][]string{}
	a.loading = map[string]bool{}
	a.outline = &ui.OutlineState[string]{}
	a.treeRow = -1
	a.entity = nil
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
			if err != nil {
				a.status = err.Error()
				return
			}
			a.profile = profile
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
				a.status = ""
			}
			a.rowState.ScrollTo(0, ui.Start)
		})
	}()
}
func (a *App) viewRoot(c *ui.Context) {
	if a.settings.Appearance == "Dark" {
		c.SetTheme(ui.DarkTheme())
	} else if a.settings.Appearance == "Light" {
		c.SetTheme(ui.LightTheme())
	}
	t := c.Theme()
	ui.Column(c).Fill().Background(t.Background).Children(func() {
		ui.Row(c).Height(48).Padding(8, 14).Gap(10).AlignItems(ui.Center).Background(t.Surface).Children(func() {
			ui.Text(c, "BaseDeck").Bold()
			ui.Box(c).Grow(1)
			if ui.Button(c, "New connection").Key("new-connection").Clicked() {
				a.newForm(model.Connection{})
			}
			if ui.Button(c, "Settings").Key("settings").Clicked() {
				a.settings = a.store.Settings()
				a.status = ""
				a.mcpPort = fmt.Sprint(a.settings.MCPPort)
				a.refreshLicense()
				a.settingsOpen = true
			}
		})
		ui.Split(c, &a.sidebar, func() { a.sidebarView(c) }, func() { a.contentView(c) }).Grow(1).FillWidth()
		ui.Row(c).Height(28).Padding(4, 12).Gap(8).Background(t.Surface).Children(func() {
			if a.pending > 0 {
				ui.Text(c, "Working…").TextColor(t.TextMuted)
			} else if a.busy {
				ui.Text(c, "Loading…").TextColor(t.TextMuted)
			}
			if a.status != "" {
				ui.Text(c, a.status).SingleLine().TextColor(t.Text).Grow(1)
			} else {
				ui.Text(c, a.connectionName).SingleLine().TextColor(t.TextMuted).Grow(1)
			}
			ui.Text(c, "v"+a.version).TextColor(t.TextMuted)
		})
	})
	a.connectionModal(c)
	a.settingsModal(c)
	ui.Modal(c, &a.detailOpen, func() {
		ui.Text(c, "Cell value").Bold()
		ui.Scroll(c).Width(620).Height(340).Children(func() { ui.Text(c, a.detail).Selectable() })
		if ui.Button(c, "Copy").Clicked() {
			mygo.Clipboard.WriteText(a.detail)
		}
		if ui.Button(c, "Close").Clicked() {
			a.detailOpen = false
		}
	})
}
func (a *App) sidebarView(c *ui.Context) {
	t := c.Theme()
	ui.Column(c).Fill().Padding(10).Gap(10).Children(func() {
		ui.Text(c, "Connections").TextColor(t.TextMuted)
		for _, p := range a.connections {
			row := ui.Row(c).Gap(6).AlignItems(ui.Center)
			if p.ID == a.connectionID {
				row.Background(t.Surface)
			}
			row.Children(func() {
				if ui.Button(c, p.Label()).Key("connection-" + p.ID).Grow(1).Clicked() {
					a.connect(p)
				}
				if ui.Button(c, "Edit").Key("edit-" + p.ID).Clicked() {
					a.newForm(p)
				}
			})
		}
		if a.connectionID == "" {
			ui.Box(c).Grow(1)
			return
		}
		ui.Row(c).Gap(6).Children(func() {
			if ui.TextInput(c, &a.search).Placeholder("Find loaded tables").Label("Find loaded tables").Grow(1).Changed() {
				a.outline.Generation++
			}
			if ui.Button(c, "Refresh").Clicked() {
				for _, p := range a.connections {
					if p.ID == a.connectionID {
						a.connect(p)
						break
					}
				}
			}
		})
		a.outline.List.Selected = &a.treeRow
		a.outline.List.Label = func(i int) string {
			if i >= 0 && i < a.outline.Rows() {
				return a.nodes[a.outline.Item(i)].Label
			}
			return ""
		}
		children := func(id string) []string {
			n := a.nodes[id]
			if !n.Branch {
				return nil
			}
			ids, loaded := a.children[id]
			if !loaded {
				if a.outline.Open.Has(id) {
					a.loadChildren(id)
				}
				placeholder := id + "/loading"
				a.nodes[placeholder] = model.Node{ID: placeholder, Label: "Loading…"}
				return []string{placeholder}
			}
			if a.search == "" {
				return ids
			}
			filtered := []string{}
			for _, child := range ids {
				if strings.Contains(strings.ToLower(a.nodes[child].Label), strings.ToLower(a.search)) {
					filtered = append(filtered, child)
				}
			}
			return filtered
		}
		c.Key("catalog-tree")
		if ui.Outline(c, a.outline, a.roots, children, func(id string) { ui.Text(c, a.nodes[id].Label).SingleLine() }).Grow(1).Changed() {
			if a.treeRow >= 0 && a.treeRow < a.outline.Rows() {
				n := a.nodes[a.outline.Item(a.treeRow)]
				if n.Entity != nil {
					a.loadEntity(*n.Entity, 0)
				}
			}
		}
	})
}
func (a *App) contentView(c *ui.Context) {
	t := c.Theme()
	ui.Column(c).Fill().Padding(14).Gap(12).Children(func() {
		if a.connectionID == "" {
			ui.Column(c).Fill().Center().Gap(12).Children(func() {
				ui.Text(c, "Your databases, at a glance").FontSize(22).Bold()
				if ui.PrimaryButton(c, "Add connection").Clicked() {
					a.newForm(model.Connection{})
				}
			})
			return
		}
		if a.entity == nil {
			ui.Column(c).Fill().Center().Children(func() { ui.Text(c, "Choose a table or view").TextColor(t.TextMuted) })
			return
		}
		e := *a.entity
		ui.Row(c).Gap(10).AlignItems(ui.Center).Children(func() {
			ui.Text(c, e.Namespace+" / "+e.Name).Bold().Grow(1)
			if ui.Button(c, "Refresh").Disabled(a.busy).Clicked() {
				a.loadEntity(e, a.page.Offset)
			}
			if ui.Button(c, "Export page").Disabled(len(a.page.Rows) == 0).Clicked() {
				a.exportPage()
			}
		})
		c.Key("entity-views")
		ui.Tabs(c, &a.view, "Data", "Structure")
		if a.view == 1 {
			a.structureView(c)
			return
		}
		a.dataView(c)
		ui.Row(c).Gap(8).AlignItems(ui.Center).Children(func() {
			if ui.Button(c, "Previous").Disabled(a.busy || a.page.Offset == 0).Clicked() {
				a.loadEntity(e, max(0, a.page.Offset-a.pageSize))
			}
			if ui.Button(c, "Next").Disabled(a.busy || !a.page.HasMore || len(a.page.Rows) == 0).Clicked() {
				a.loadEntity(e, a.page.Offset+len(a.page.Rows))
			}
			ui.Textf(c, "%d–%d", a.page.Offset+min(1, len(a.page.Rows)), a.page.Offset+len(a.page.Rows)).TextColor(t.TextMuted)
			ui.Box(c).Grow(1)
			if a.page.Truncated {
				ui.Text(c, "Preview size limit reached").TextColor(t.TextMuted)
			}
			size := fmt.Sprint(a.pageSize)
			if ui.Select(c, &size, []string{"50", "100", "250", "500"}).Label("Rows per page").Width(90).Changed() {
				fmt.Sscan(size, &a.pageSize)
				a.loadEntity(e, 0)
			}
		})
	})
}
func (a *App) dataView(c *ui.Context) {
	cols := make([]ui.TableColumn, len(a.page.Columns))
	for i, name := range a.page.Columns {
		cols[i] = ui.TableColumn{ID: fmt.Sprint(i), Title: name, Width: 180, MinWidth: 70, MaxWidth: 640}
	}
	a.rowState.Selected = &a.selected
	a.rowState.Selection = &a.selection
	a.rowState.RowHeight = 30
	a.rowState.CellSelect = true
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
		if ui.Text(c, value).SingleLine().DoubleClicked() {
			a.detail = model.Value(a.page.Rows[row][col])
			a.detailOpen = true
		}
	}).Grow(1).FillWidth()
	if table.Shortcut(ui.Cmd, ui.KeyC) {
		a.copySelection()
	}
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
	a.work(func() error {
		path, err := mygo.Dialog.Save(mygo.SaveDialogOptions{Parent: a.win, DefaultPath: name, Filters: []mygo.FileFilter{{Name: "CSV", Extensions: []string{"csv"}}}})
		if err != nil || path == "" {
			return err
		}
		f, err := os.Create(path)
		if err != nil {
			return err
		}
		defer f.Close()
		writer := csv.NewWriter(f)
		if err := writer.Write(page.Columns); err != nil {
			return err
		}
		for _, row := range page.Rows {
			values := make([]string, len(row))
			for i, v := range row {
				values[i] = model.Value(v)
			}
			if err := writer.Write(values); err != nil {
				return err
			}
		}
		writer.Flush()
		return writer.Error()
	}, nil)
}

func (a *App) connectionModal(c *ui.Context) {
	ui.Modal(c, &a.editing, func() {
		ui.Text(c, "Connection").Bold()
		oldKind := a.form.Kind
		if ui.Select(c, &a.form.Kind, model.Kinds).Label("Database type").Width(540).Changed() {
			if oldKind != a.form.Kind {
				port := "3306"
				if a.form.Kind == "postgres" {
					port = "5432"
				}
				if a.form.Kind == "tidb" {
					port = "4000"
				}
				*a.fields["port"] = port
				*a.flags["useTLS"] = a.form.Kind == "tidb"
			}
		}
		ui.Scroll(c).Width(540).Height(380).Gap(10).Children(func() {
			a.input(c, "name", "Name", false)
			switch a.form.Kind {
			case "sqlite":
				a.input(c, "filePath", "Database file", false)
				if ui.Button(c, "Choose file…").Clicked() {
					a.work(func() error {
						files, err := mygo.Dialog.Open(mygo.OpenDialogOptions{Parent: a.win})
						if err == nil && len(files) > 0 {
							a.win.Update(func() { *a.fields["filePath"] = files[0] })
						}
						return err
					}, nil)
				}
			case "bigquery":
				a.input(c, "projectId", "Project ID", false)
				a.input(c, "defaultDataset", "Default dataset", false)
				ui.Text(c, "Service account JSON")
				ui.TextArea(c, a.fields["serviceAccountJson"]).Label("Service account JSON").Height(110)
				if ui.Button(c, "Import JSON…").Clicked() {
					a.work(func() error {
						files, err := mygo.Dialog.Open(mygo.OpenDialogOptions{Parent: a.win, Filters: []mygo.FileFilter{{Name: "JSON", Extensions: []string{"json"}}}})
						if err != nil || len(files) == 0 {
							return err
						}
						b, err := os.ReadFile(files[0])
						if err == nil {
							a.win.Update(func() { *a.fields["serviceAccountJson"] = string(b) })
						}
						return err
					}, nil)
				}
			case "d1":
				a.input(c, "apiToken", "API token", true)
				a.input(c, "accountId", "Account ID (optional)", false)
				a.input(c, "databaseId", "Database ID (optional)", false)
			default:
				a.input(c, "host", "Host", false)
				a.input(c, "port", "Port", false)
				a.input(c, "user", "User", false)
				a.input(c, "password", "Password", true)
				a.input(c, "dbName", "Database (optional)", false)
				ui.Checkbox(c, a.flags["useTLS"], "TLS")
				ui.Checkbox(c, a.flags["sshEnabled"], "SSH tunnel")
				if *a.flags["sshEnabled"] {
					a.input(c, "sshHost", "SSH host / alias", false)
					a.input(c, "sshPort", "SSH port (optional)", false)
					a.input(c, "sshUser", "SSH user (optional)", false)
					a.input(c, "sshPassword", "SSH password", true)
					ui.Checkbox(c, a.flags["sshUseKey"], "Private key")
					if *a.flags["sshUseKey"] {
						a.input(c, "sshPrivateKeyPath", "Private key path", false)
						a.input(c, "sshPassphrase", "Key passphrase", true)
					}
				}
			}
		})
		ui.Row(c).Gap(8).Justify(ui.End).Children(func() {
			if ui.Button(c, "Delete").Clicked() {
				id := a.form.ID
				a.work(func() error {
					result, err := mygo.Dialog.Message(mygo.MessageOptions{Parent: a.win, Type: mygo.MessageWarning, Message: "Delete this saved connection?", Buttons: []string{"Cancel", "Delete"}, CancelButton: 0, DestructiveButtons: []int{1}})
					if err != nil || result.Button != 1 {
						return err
					}
					return a.store.DeleteConnection(id)
				}, func() { a.connections, _ = a.store.Connections(); a.editing = false })
			}
			if ui.Button(c, "Test").Clicked() {
				p := a.formValue()
				a.work(func() error {
					ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
					defer cancel()
					if p.ID != "" {
						stored, err := a.store.Connection(p.ID)
						if err == nil {
							for _, key := range model.SecretFields {
								if p.String(key) == "" {
									p.Options[key] = stored.String(key)
								}
							}
						}
					}
					return a.data.Test(ctx, p)
				}, func() { a.status = "Connection successful" })
			}
			if ui.Button(c, "Cancel").Clicked() {
				a.editing = false
			}
			if ui.PrimaryButton(c, "Save").Clicked() {
				p := a.formValue()
				a.work(func() error {
					if p.Name == "" {
						return errors.New("connection name is required")
					}
					return a.store.SaveConnection(p)
				}, func() { a.connections, _ = a.store.Connections(); a.editing = false })
			}
		})
		if a.status != "" {
			ui.Text(c, a.status).TextColor(c.Theme().Danger)
		}
	})
}
func (a *App) input(c *ui.Context, key, label string, password bool) {
	ui.Text(c, label)
	in := ui.TextInput(c, a.fields[key]).Label(label).FillWidth()
	if password {
		in.Password().Placeholder("Leave blank to keep saved secret")
	}
}
func (a *App) settingsModal(c *ui.Context) {
	ui.Modal(c, &a.settingsOpen, func() {
		ui.Text(c, "Settings").Bold()
		ui.Scroll(c).Width(570).Height(410).Gap(12).Children(func() {
			appearance := a.settings.Appearance
			if appearance == "" {
				appearance = "System"
			}
			if ui.Select(c, &appearance, []string{"System", "Light", "Dark"}).Label("Appearance").Changed() {
				a.settings.Appearance = appearance
			}
			ui.Text(c, "MCP access").Bold()
			ui.Checkbox(c, &a.settings.MCPEnabled, "Enable local MCP server")
			ui.TextInput(c, &a.mcpPort).Label("MCP port").Placeholder("MCP port").Width(120)
			for _, p := range a.connections {
				enabled := slices.Contains(a.settings.MCPConnections, p.ID)
				if ui.Checkbox(c, &enabled, p.Label()).Changed() {
					if enabled {
						a.settings.MCPConnections = append(a.settings.MCPConnections, p.ID)
					} else {
						a.settings.MCPConnections = slices.DeleteFunc(a.settings.MCPConnections, func(id string) bool { return id == p.ID })
					}
				}
			}
			if ui.Button(c, "Copy MCP configuration").Clicked() {
				a.work(func() error {
					config, err := a.mcp.ClientConfig()
					if err == nil {
						mygo.Clipboard.WriteText(config)
					}
					return err
				}, nil)
			}
			ui.Text(c, "License · "+a.licenseStatus).Bold()
			ui.TextInput(c, &a.licenseKey).Label("License key").Placeholder("License key").Password().FillWidth()
			ui.Row(c).Gap(8).Children(func() {
				if ui.Button(c, "Activate").Clicked() {
					key := a.licenseKey
					a.work(func() error { return a.license.Activate(context.Background(), key) }, func() { a.licenseKey = ""; a.refreshLicense() })
				}
				if ui.Button(c, "Validate").Clicked() {
					a.work(func() error { return a.license.Validate(context.Background()) }, func() { a.refreshLicense() })
				}
				if ui.Button(c, "Deactivate").Clicked() {
					a.work(func() error { return a.license.Deactivate(context.Background()) }, func() { a.refreshLicense() })
				}
			})
			if ui.Button(c, "Check for updates").Clicked() {
				var next *mygo.Update
				a.work(func() error {
					update, err := a.license.Check(context.Background())
					next = update
					return err
				}, func() {
					a.update = next
					if next == nil {
						a.status = "You're up to date"
					}
				})
			}
			if a.update != nil {
				if ui.PrimaryButton(c, "Install "+a.update.Version+" and restart").Disabled(a.pending > 0).Clicked() {
					update := a.update
					a.work(func() error {
						if err := update.Install(context.Background(), nil); err != nil {
							return err
						}
						mygo.App.Relaunch()
						return nil
					}, nil)
				}
			}
		})
		ui.Row(c).Gap(8).Justify(ui.End).Children(func() {
			if ui.Button(c, "Close").Clicked() {
				a.settingsOpen = false
			}
			if ui.PrimaryButton(c, "Save settings").Clicked() {
				settings := a.settings
				port, err := strconv.Atoi(a.mcpPort)
				if err != nil || port < 1024 || port > 65535 {
					a.status = "MCP port must be 1024–65535"
					return
				}
				settings.MCPPort = port
				a.work(func() error {
					if settings.MCPEnabled {
						if _, err := a.store.Token(true); err != nil {
							return err
						}
						settings.MCPToken = a.store.Settings().MCPToken
					}
					if err := a.store.SaveSettings(settings); err != nil {
						return err
					}
					a.mcp.Stop()
					return a.mcp.Start()
				}, func() { a.settings = settings; a.settingsOpen = false })
			}
		})
		if a.pending > 0 {
			ui.Text(c, "Working…").TextColor(c.Theme().TextMuted)
		} else if a.status != "" {
			ui.Text(c, a.status).TextColor(c.Theme().Text)
		}
	})
}
