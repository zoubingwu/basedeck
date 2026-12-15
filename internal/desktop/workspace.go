package desktop

import (
	"encoding/base64"
	"fmt"
	"math"
	"runtime"
	"slices"
	"strings"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
	"github.com/zoubingwu/basedeck/internal/mcpclient"
	"github.com/zoubingwu/basedeck/internal/model"
	"github.com/zoubingwu/basedeck/internal/platform"
)

type workspaceTab struct {
	ID             string
	Entity         model.Entity
	Page           model.Page
	Info           model.EntityInfo
	View, PageSize int
	History        []model.Position
	Ready          bool
}

func (a *App) rememberTab() {
	for _, tab := range a.tabs {
		if tab.ID != a.activeTab {
			continue
		}
		tab.Page, tab.Info, tab.View, tab.PageSize = a.page, a.info, a.view, a.pageSize
		tab.History = a.history
		tab.Ready = len(a.page.Columns) > 0 && a.info.HasMetadata()
		return
	}
}
func (a *App) activateEntity(entity model.Entity) {
	a.recent = slices.DeleteFunc(a.recent, func(e model.Entity) bool { return e == entity })
	a.recent = slices.Insert(a.recent, 0, entity)
	a.recent = a.recent[:min(5, len(a.recent))]
	a.rememberTab()
	if a.cancel != nil {
		a.cancel()
	}
	a.generation++
	id := entity.Namespace + "\x00" + entity.Name
	var chosen *workspaceTab
	for _, tab := range a.tabs {
		if tab.ID == id {
			chosen = tab
			break
		}
	}
	if chosen == nil {
		chosen = &workspaceTab{ID: id, Entity: entity, PageSize: 100}
		a.tabs = append(a.tabs, chosen)
	}
	a.activeTab, a.entity = id, &chosen.Entity
	a.outline.List.Choose(-1)
	if a.keyRows != nil {
		a.chooseKey(entity.Name)
	} else {
		for index := 0; index < a.outline.Rows(); index++ {
			node := a.nodes[a.outline.Item(index)]
			if node.Entity != nil && node.Entity.Namespace == entity.Namespace && node.Entity.Name == entity.Name {
				a.treeRow = index
				a.outline.List.Choose(index)
				break
			}
		}
	}
	a.page, a.info, a.pageSize = chosen.Page, chosen.Info, chosen.PageSize
	a.history = chosen.History
	a.setTableView(chosen.View)
	a.busy, a.selected = false, -1
	a.selection.Clear()
	a.rowState.ScrollTo(0, ui.Start)
	if !chosen.Ready {
		a.loadEntity(entity, chosen.Page.Position())
	}
}
func (a *App) closeTab(id string) {
	index := slices.IndexFunc(a.tabs, func(tab *workspaceTab) bool { return tab.ID == id })
	if index < 0 {
		return
	}
	a.tabs = slices.Delete(a.tabs, index, index+1)
	if a.activeTab != id {
		return
	}
	if a.cancel != nil {
		a.cancel()
	}
	a.generation++
	a.activeTab = ""
	a.entity = nil
	a.syncViewMenu()
	a.page = model.Page{}
	a.info = model.EntityInfo{}
	a.busy = false
	if len(a.tabs) > 0 {
		a.activateEntity(a.tabs[min(index, len(a.tabs)-1)].Entity)
	}
}
func (a *App) refreshPage() {
	a.data.ClearSchemas(a.connectionID)
	a.loadEntity(*a.entity, a.page.Position())
}

func (a *App) disconnect() {
	a.closeQuickAccess()
	a.recent = nil
	if a.detailWindow != nil {
		a.detailWindow.Close()
	}
	if a.cancel != nil {
		a.cancel()
	}
	a.generation++
	a.connectionGeneration++
	a.connectingID = ""
	a.connectionID, a.connectionName, a.activeTab = "", "", ""
	a.details = rowDetails{}
	a.keyRows = nil
	a.children = nil
	a.nodes = nil
	a.outline = &ui.OutlineState[string]{}
	a.tabs = nil
	a.entity = nil
	a.syncViewMenu()
	a.busy = false
	a.win.SetTitle("BaseDeck")
	a.connections, _ = a.store.Connections()
}
func (a *App) openSettings() {
	if a.preferences.win != nil {
		focusWindow(a.preferences.win)
		return
	}
	a.buildCopiedUntil = time.Time{}
	a.configCopiedUntil, a.promptCopiedUntil = time.Time{}, time.Time{}
	if a.preferences.pending == 0 {
		a.settings = a.store.Settings()
		a.usageEnabled = platform.UsageEnabled(a.store)
	}
	if a.settings.Appearance == "" {
		a.settings.Appearance = "System"
	}
	a.mcpClientName = manualMCPClient
	a.mcpClients = nil
	a.mcpRegistration = nil
	w := a.childWindow(mygo.WindowOptions{Parent: a.win, Title: "Preferences", Width: 720, Height: 570, MinWidth: 560, MinHeight: 380}, a.settingsView)
	a.preferences.win = w
	if a.settingsTab == "About" {
		a.checkUpdates()
	}
	w.OnClosed(func() { a.preferences.win = nil })
	go func() {
		clients := mcpclient.Discover()
		w.Update(func() {
			if a.preferences.win != w {
				return
			}
			a.mcpClients = clients
			if len(clients) > 0 {
				a.mcpClientName = clients[0].Name
			}
		})
	}()
}
func (a *App) viewRoot(c *ui.Context) {
	a.applyTheme(c)
	t := c.Theme()
	ui.Column(c).Fill().Background(t.Background).Children(func() {
		if runtime.GOOS == "darwin" {
			title := "BaseDeck"
			if a.connectionID != "" {
				title += " - " + a.connectionName
			}
			bar := ui.Row(c).Height(28).FillWidth().AlignItems(ui.Center).Justify(ui.Center).Background(t.Surface).BorderWidth(0, 0, 1, 0).BorderColor(t.Border.Alpha(.7)).DragWindow()
			bar.Children(func() { ui.Text(c, title).FontSize(12).FontWeight(500) })
			if bar.WindowDoubleClicked() {
				if a.win.IsMaximized() {
					a.win.Unmaximize()
				} else {
					a.win.Maximize()
				}
			}
		}
		if a.connectionID == "" {
			a.welcomeView(c)
		} else {
			split := ui.Split(c, &a.sidebar, func() { a.sidebarView(c) }, func() { a.contentView(c) }).Grow(1).FillWidth()
			if a.entity != nil && a.view == 0 && (a.details.mounted || a.hasDetailRow() && !a.details.hidden) {
				split.SplitLimits(ui.SplitLimits{SecondMin: gridMin + detailsMin + 10})
			}
			a.statusBar(c)
		}
	})
	c.OnWindowShortcut(ui.Cmd, ui.KeyP, a.openQuickAccess)
	a.quickAccessView(c)
}
func (a *App) chooseKey(name string) {
	if row, ok := a.keyRows[name]; ok && row < a.outline.Rows() {
		a.outline.List.Choose(row)
	}
}

func (a *App) sidebarView(c *ui.Context) {
	colors := a.palette(c)
	background := mix(ui.Hex(colors["sidebar"]), c.Theme().Background, .08)
	treeTheme := *c.Theme()
	treeTheme.Accent, treeTheme.InactiveAccent = ui.Hex(colors["muted"]), ui.Hex(colors["muted"])
	treeTheme.AccentText = treeTheme.Text
	ui.Themed(c, &treeTheme).Fill().Padding(8).Background(background).Children(func() {
		keys := a.profile.Driver() == "redis"
		a.outline.List.Selected = &a.treeRow
		a.outline.Prefix = func(row ui.OutlineRow) {
			ui.Box(c).Width(12 + float32(row.Depth)*20)
			if row.Branch {
				icon := "folder"
				if row.Open {
					icon = "folder-open"
				}
				row.Arrow().Size(16, 16).Children(func() { ui.Icon(c, icons[icon]).Size(16, 16) })
				ui.Box(c).Width(4)
			}
		}
		a.outline.List.Label = func(i int) string {
			if i >= 0 && i < a.outline.Rows() {
				return a.catalogLabel(a.outline.Item(i))
			}
			return ""
		}
		children := func(id string) []string {
			if keys && strings.HasPrefix(id, keyPrefix) {
				return nil
			}
			n := a.nodes[id]
			if !n.Branch {
				return nil
			}
			ids, loaded := a.children[id]
			if loaded {
				return ids
			}
			if a.outline.Open.Has(id) {
				a.loadChildren(id)
			}
			placeholder := id + "/loading"
			a.nodes[placeholder] = model.Node{ID: placeholder, Label: "Loading..."}
			return []string{placeholder}
		}
		c.Key("catalog-tree")
		tree := ui.Outline(c, a.outline, a.roots, children, func(id string) {
			ui.Row(c).Height(20).Gap(4).AlignItems(ui.Center).Children(func() {
				if !a.nodes[id].Branch {
					if _, more := a.more[id]; keys && more {
						ui.Box(c).Width(16)
					} else {
						icon := "table"
						if a.profile.Driver() == "s3" {
							icon = "file"
						}
						ui.Icon(c, icons[icon]).Size(16, 16)
					}
				}
				label := ui.Text(c, a.catalogLabel(id)).SingleLine().TextColor(c.Theme().TextMuted)
				if a.treeRow >= 0 && a.treeRow < a.outline.Rows() && a.outline.Item(a.treeRow) == id {
					label.TextColor(c.Theme().Text)
				}
			})
		}).Grow(1).FillWidth().Gap(4)
		if tree.Changed() && a.treeRow >= 0 && a.treeRow < a.outline.Rows() {
			id := a.outline.Item(a.treeRow)
			n := a.nodes[id]
			if keys && strings.HasPrefix(id, keyPrefix) {
				n.Entity = &model.Entity{Namespace: a.nodes[a.roots[0]].Label, Name: a.catalogLabel(id), Kind: "key"}
			}
			if _, more := a.more[id]; more {
				a.outline.List.Choose(-1)
				if keys && a.entity != nil {
					a.chooseKey(a.entity.Name)
				}
				a.loadChildren(id)
			} else if n.Entity != nil {
				if a.entity != nil && *n.Entity == *a.entity {
					a.history = nil
				}
				a.loadEntity(*n.Entity, model.Position{})
			} else if n.Branch {
				if a.outline.Open.Has(id) {
					a.outline.Open.Remove(id)
				} else {
					a.outline.Open.Add(id)
				}
			}
		}
		tree.ContextMenu(func(m *ui.Menu) {
			if m.Item("Refresh explorer").Chosen() {
				a.data.ClearMetadata(a.connectionID)
				a.connect(a.profile)
			}
			if a.entity != nil && m.Item("View structure").Chosen() {
				a.setTableView(1)
			}
		})
	})
}
func (a *App) contentView(c *ui.Context) {
	ui.Column(c).Fill().Children(func() {
		a.tabStrip(c)
		if a.entity == nil {
			ui.Column(c).Fill().Center().Gap(4).Children(func() {
				ui.Text(c, "Nothing selected").FontSize(14).FontWeight(500)
				hint := "Open a table from the workspace."
				if a.profile.Driver() == "s3" {
					hint = "Open an object from the workspace."
				}
				if a.profile.Kind == "mongodb" || a.profile.Kind == "firestore" {
					hint = "Open a collection from the workspace."
				}
				if a.profile.Driver() == "redis" {
					hint = "Open a key from the workspace."
				}
				ui.Text(c, hint).FontSize(12).TextColor(c.Theme().TextMuted)
			})
			return
		}
		if a.view == 1 {
			a.structureView(c)
			return
		}
		if a.profile.Driver() == "s3" {
			if len(a.page.Rows) > 0 {
				c.Key(fmt.Sprintf("object-%s-%d", a.activeTab, a.page.Offset))
				ui.Scroll(c).Fill().Padding(16).Children(func() {
					ui.Text(c, a.page.Rows[0][1].(string)).FillWidth().Selectable()
				})
			} else if !a.busy {
				ui.Column(c).Fill().Center().Children(func() { ui.Text(c, "Empty object").TextColor(c.Theme().TextMuted) })
			}
			return
		}
		a.tableWithDetails(c)
	})
}
func (a *App) tabStrip(c *ui.Context) {
	if len(a.tabs) == 0 {
		return
	}
	background := mix(ui.Hex(a.palette(c)["sidebar"]), c.Theme().Background, .12)
	ui.Row(c).Height(40).FillWidth().Background(background).Children(func() {
		ui.ScrollHorizontal(c).Grow(1).FillHeight().Children(func() {
			ui.Row(c).Height(39).Children(func() {
				for _, tab := range a.tabs {
					tab := tab
					key := base64.RawURLEncoding.EncodeToString([]byte(tab.ID))
					active := tab.ID == a.activeTab
					e := ui.Row(c).Key("workspace-tab-" + key).MinWidth(112).MaxWidth(220).Height(39).Padding(8).Gap(4).AlignItems(ui.Center)
					e.Transition(feedbackColors)
					if active {
						e.Background(c.Theme().Background)
					} else if c.Preferences().AnyHover() && e.Hovered() {
						e.Background(c.Theme().SurfaceHover)
					}
					e.ContextMenu(func(m *ui.Menu) {
						if m.Item("View data").Chosen() {
							a.activateEntity(tab.Entity)
							a.setTableView(0)
						}
						if m.Item("View structure").Chosen() {
							a.activateEntity(tab.Entity)
							a.setTableView(1)
						}
						page := tab.Page
						if active {
							page = a.page
						}
						if m.Item("Export Current Page as CSV…").Disabled(len(page.Columns) == 0).Chosen() {
							a.exportPage(tab.Entity.Name, page)
						}
						if m.Item("Refresh Current Page").Disabled(active && a.busy).Chosen() {
							if !active {
								a.activateEntity(tab.Entity)
							}
							if !a.busy {
								a.refreshPage()
							}
						}
						m.Separator()
						if m.Item("Close").Chosen() {
							a.closeTab(tab.ID)
						}
					})
					e.Children(func() {
						button := ui.ButtonBase(c.Key("tab-"+key)).Label(tab.Entity.Name).Grow(1).FillHeight().Padding(0, 4).Justify(ui.Start)
						button.Children(func() { ui.Text(c, tab.Entity.Name).FontSize(12).FontWeight(500).SingleLine() })
						if button.Clicked() {
							a.activateEntity(tab.Entity)
						}
						if tabCloseButton(c, e, key, tab.Entity.Name) {
							a.closeTab(tab.ID)
						}
					})
				}
			})
		})
		if a.hasDetailRow() && a.details.hidden {
			ui.Row(c.Key("details-toggle")).FillHeight().AlignItems(ui.Center).Padding(0, 6).Transition(ui.ElementTransition{
				Duration: 120 * time.Millisecond, Ease: feedbackEase, Colors: true,
				Enter: &ui.Motion{Scale: .94}, Exit: &ui.Motion{Scale: .94},
			}).Children(func() {
				if iconButton(c, "panel-right", "Show row details", "show-row-details", false) {
					a.details.hidden = false
				}
			})
		}
	})
}

func tabCloseButton(c *ui.Context, tab ui.Element, key, name string) bool {
	button := ui.ButtonBase(c.Key("close-tab-"+key)).Label("Close "+name).Size(20, 20).Radius(4)
	iconFeedback(c, button)
	var opacity float32
	if tab.Hovered() || button.Focused() || !c.Preferences().AnyHover() {
		opacity = 1
	}
	opacity = button.AnimateTo("reveal", opacity, ui.Animation{Duration: 100 * time.Millisecond, Ease: feedbackEase, NonMotion: true})
	button.Children(func() { ui.Icon(c, icons["close"]).Size(14, 14).Opacity(opacity) })
	return button.Clicked()
}

func (a *App) statusBar(c *ui.Context) {
	background := mix(ui.Hex(a.palette(c)["sidebar"]), c.Theme().Background, .14)
	ui.Row(c).Height(28).FillWidth().Padding(0, 8).Gap(6).AlignItems(ui.Center).Background(background).BorderWidth(1, 0, 0, 0).BorderColor(c.Theme().Border.Alpha(.7)).Children(func() {
		if a.updates.installed {
			const message = "Click to restart and update"
			label := ui.Text(c.Key("relaunch-update"), message).FontSize(11).SingleLine()
			if label.Focusable().Role(ui.RoleButton).Label(message).Cursor(ui.CursorPointer).Clicked() {
				mygo.App.Relaunch()
			}
		}
		if a.busy || a.pending > 0 {
			ui.Spinner(c).Label("Working").Size(14, 14)
		}
		if props := a.info.Properties; a.profile.Driver() == "redis" && len(props) > 0 && a.entity != nil {
			length := props["Length"] + " entries"
			if n := props["Bytes"]; n != "" {
				length = n + " bytes"
			}
			expiry := props["TTL"]
			if expiry != "No expiry" {
				expiry = "TTL " + expiry
			}
			ui.Text(c, props["Type"]+"  ·  "+length+"  ·  "+expiry).FontSize(11).TextColor(c.Theme().TextMuted)
		}
		if a.profile.Driver() == "s3" && a.entity != nil && len(a.page.Rows) > 0 {
			ui.Text(c, fmt.Sprintf("%s  ·  %s", a.page.Rows[0][0], a.info.Properties["Content type"])).FontSize(11).TextColor(c.Theme().TextMuted)
		}
		ui.Spacer(c)
		if a.entity != nil {
			warning, title := previewStatus(a.page), "Preview limit"
			if a.view == 1 {
				warning, title = a.info.Warning, "Schema warning"
			}
			if warning != "" && iconButton(c, "warning", title, "table-warning", false) {
				a.showDetails(a.win, title, warning)
			}
			label := fmt.Sprintf("%d rows", len(a.page.Rows))
			if a.profile.Driver() == "s3" || a.info.Properties["Type"] == "string" {
				label = fmt.Sprintf("%d bytes", max(0, a.page.NextOffset-a.page.Offset))
			} else if a.page.Offset > 0 && len(a.page.Rows) > 0 {
				label = fmt.Sprintf("%d - %d", a.page.Offset+1, a.page.Offset+len(a.page.Rows))
			}
			ui.Text(c, label).FontSize(11).TextColor(c.Theme().TextMuted).ContextMenu(func(m *ui.Menu) {
				if m.Item("View data").Chosen() {
					a.setTableView(0)
				}
				if m.Item("View structure").Chosen() {
					a.setTableView(1)
				}
				if m.Item("Export Current Page as CSV…").Disabled(len(a.page.Columns) == 0).Chosen() {
					a.exportPage(a.entity.Name, a.page)
				}
			})
			if iconButton(c, "first", "Go to first page", "first-page", a.busy || a.page.Position().First()) {
				a.history = nil
				a.navigatePage(model.Position{})
			}
			if iconButton(c, "previous", "Go to previous page", "previous-page", a.busy || (a.page.Offset == 0 && len(a.history) == 0)) {
				previous := model.Position{Offset: max(0, a.page.Offset-a.pageSize)}
				if n := len(a.history); n > 0 {
					previous = a.history[n-1]
					a.history = a.history[:n-1]
				}
				a.navigatePage(previous)
			}
			if iconButton(c, "next", "Go to next page", "next-page", a.busy || !a.page.HasMore) {
				if a.page.NextCursor != "" || a.profile.Driver() == "redis" || a.profile.Driver() == "s3" {
					a.history = append(a.history, a.page.Position())
				}
				a.navigatePage(model.Position{Offset: a.page.NextOffset, Cursor: a.page.NextCursor})
			}
			iconButton(c, "last", "Go to last page", "last-page", true)
			if !a.busy {
				c.OnWindowShortcut(ui.Cmd, ui.KeyR, func() { a.refreshPage() })
			}
			if iconButton(c, "refresh", "Refresh current page", "refresh-page", a.busy) {
				a.refreshPage()
			}
		}
		a.quickButton(c, false)
		if iconButton(c, "settings", "Preferences", "settings", false) {
			a.openSettings()
		}
		if iconButton(c, "disconnect", "Disconnect", "disconnect", a.busy) {
			a.disconnect()
		}
	})
}
func (a *App) welcomeView(c *ui.Context) {
	background := mix(c.Theme().Background, ui.Hex(a.palette(c)["muted"]), .5)
	ui.Scroll(c).Fill().Background(background).Padding(40).Children(func() {
		ui.Column(c).FillWidth().Gap(32).Children(func() {
			ui.Row(c).FillWidth().AlignItems(ui.Center).Gap(8).Children(func() {
				ui.Column(c).Grow(1).Gap(6).Children(func() {
					ui.Text(c, "Welcome to BaseDeck").FontSize(30).Bold()
					ui.Text(c, "Connect and browse data across connectors.").FontSize(16).TextColor(c.Theme().TextMuted)
				})
				add := ui.PrimaryButton(c, "").Key("new-connection").Label("Add New Connection").Height(36).Gap(8)
				add.Children(func() { ui.Icon(c, icons["plus"]).Size(16, 16); ui.Text(c, "Add New Connection") })
				if add.Clicked() {
					a.newForm(model.Connection{})
				}
				a.quickButton(c, true)
				preferences := welcomeButton(c, "Preferences", "settings")
				preferences.Children(func() { ui.Icon(c, icons["settings"]).Size(16, 16) })
				if preferences.Clicked() {
					a.openSettings()
				}
			})
			if len(a.connections) == 0 {
				ui.Column(c).FillWidth().Padding(40).Gap(12).AlignItems(ui.Center).Border(1, c.Theme().Border).Radius(8).Children(func() {
					ui.Text(c, "No connections yet").FontSize(18).Bold()
					ui.Text(c, "Add a connection to get started.").TextColor(c.Theme().TextMuted)
					if ui.PrimaryButton(c, "Add New Connection").Clicked() {
						a.newForm(model.Connection{})
					}
				})
			} else {
				width, _ := c.Size()
				columns := 1
				if width >= 1536 {
					columns = 5
				} else if width >= 1280 {
					columns = 4
				} else if width >= 1024 {
					columns = 3
				} else if width >= 640 {
					columns = 2
				}
				items := slices.Clone(a.connections)
				slices.SortStableFunc(items, func(x, y model.Connection) int { return strings.Compare(y.LastUsed, x.LastUsed) })
				ui.Grid(c).Columns(columns).FillWidth().Gap(24).Children(func() {
					for _, item := range items {
						a.connectionCard(c, item)
					}
				})
			}
		})
	})
}
func (a *App) connectionCard(c *ui.Context, p model.Connection) {
	ui.Column(c).Key("connection-card-"+p.ID).MinWidth(0).Padding(24).Gap(16).Background(c.Theme().Surface).Border(1, c.Theme().Border).Radius(12).Children(func() {
		ui.Text(c, p.Label()).FontSize(18).FontWeight(600).SingleLine().Tooltip(p.Label())
		metaIcon := "server"
		meta := p.String("host")
		if meta != "" {
			if port := p.String("port"); port != "" {
				meta += ":" + port
			}
			if user := p.String("user"); user != "" {
				meta += " (" + user + ")"
			}
		}
		if p.Kind == "sqlite" || p.Kind == "duckdb" {
			metaIcon = "file"
			meta = p.String("filePath")
		}
		if p.Kind == "athena" || p.Kind == "dynamodb" {
			metaIcon = "cloud"
			meta = p.String("region")
			if group := p.String("workgroup"); group != "" {
				meta += " / " + group
			}
		}
		if p.Driver() == "s3" {
			metaIcon = "cloud"
			meta = p.String("bucket")
		}
		if p.Kind == "mongodb" {
			meta = p.String("dbName")
		}
		if p.Kind == "bigquery" || p.Kind == "firestore" {
			metaIcon = "cloud"
			meta = p.String("projectId")
		}
		if p.Kind == "d1" {
			metaIcon = "cloud"
			meta = p.String("databaseId")
			if meta == "" {
				meta = p.String("accountId")
			}
		}
		ui.Column(c).FillWidth().Gap(8).Children(func() {
			for _, line := range []struct{ icon, text string }{{metaIcon, meta}, {"database", model.Database(p.Kind).Label}, {"clock", "Last used: " + lastUsed(p.LastUsed)}} {
				ui.Row(c).Gap(8).AlignItems(ui.Center).TextColor(c.Theme().TextMuted).Children(func() { ui.Icon(c, icons[line.icon]).Size(16, 16); ui.Text(c, line.text).SingleLine().Grow(1) })
			}
		})
		ui.Row(c).Gap(8).FillWidth().Children(func() {
			c.Key("connection-" + p.ID)
			loading := a.connectingID == p.ID
			buttonLabel := "Connect"
			if loading {
				buttonLabel = ""
			}
			connect := ui.PrimaryButton(c, buttonLabel).Grow(1).Height(36)
			if loading {
				connect.Label("Connecting to " + p.Label()).Busy(true).Children(func() {
					c.Key("loader-" + p.ID)
					loader := ui.Icon(c, icons["loader"]).Size(16, 16).TextColor(c.Theme().AccentText)
					if !c.Preferences().ReduceMotion {
						loader.Rotate(360 * loader.Loop("spin", time.Second, ui.Linear))
					}
				})
			}
			if connect.Clicked() {
				a.connect(p)
			}
			button := ui.ButtonBase(c.Key("edit-"+p.ID)).Label("More options for "+p.Label()).Size(32, 36).Radius(6)
			iconFeedback(c, button)
			button.Children(func() { ui.Icon(c, icons["more"]).Size(16, 16) })
			button.PopoverMenuButton(func(m *ui.Menu) {
				if m.Item("Edit").Chosen() {
					a.newForm(p)
				}
				if m.Item("Delete").Danger().Chosen() {
					a.deleteConnection(p)
				}
			})
		})
	})
}
func lastUsed(value string) string {
	stamp, err := time.Parse(time.RFC3339, value)
	if err != nil {
		return "Never"
	}
	minutes := int(math.Max(0, time.Since(stamp).Minutes()))
	if minutes < 1 {
		return "less than a minute ago"
	}
	if minutes < 60 {
		return fmt.Sprintf("%d minutes ago", minutes)
	}
	if minutes < 1440 {
		return fmt.Sprintf("%d hours ago", minutes/60)
	}
	return fmt.Sprintf("%d days ago", minutes/1440)
}
