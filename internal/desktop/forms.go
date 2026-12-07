package desktop

import (
	"context"
	"errors"
	"net/url"
	"os"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
	"github.com/zoubingwu/basedeck/internal/mcpclient"
	"github.com/zoubingwu/basedeck/internal/model"
	"github.com/zoubingwu/basedeck/internal/platform"
	"github.com/zoubingwu/basedeck/internal/storage"
)

func (a *App) connectionModal(c *ui.Context) {
	_, windowHeight := c.Size()
	contentHeight := float32(372)
	switch a.form.Kind {
	case "sqlite":
		contentHeight = 176
	case "d1":
		contentHeight = 256
	case "bigquery":
		contentHeight = 504
	default:
		if a.flags != nil && a.flags["sshEnabled"] != nil && *a.flags["sshEnabled"] {
			contentHeight += 196
			if *a.flags["sshUseKey"] {
				contentHeight += 80
			}
		}
	}
	ui.Modal(c, &a.editing, func() {
		close := ui.ButtonBase(c).Key("connection-close").Label("Close").Absolute().Top(16).Right(16).Size(16, 16)
		close.Children(func() { ui.Icon(c, icons["close"]).Size(16, 16) })
		if close.Clicked() {
			a.editing = false
		}
		title := "Add Connection"
		if slices.ContainsFunc(a.connections, func(p model.Connection) bool { return p.ID == a.form.ID }) {
			title = "Edit Connection"
		}
		ui.Text(c, title).FontSize(18).FontWeight(600)
		ui.Text(c, "Configure and save your connection profile.").TextColor(c.Theme().TextMuted)
		c.Key("connection-fields")
		ui.Scroll(c).FillWidth().Height(min(contentHeight, windowHeight*.62)).Padding(16, 1).Children(func() {
			ui.Column(c).FillWidth().Gap(16).Children(func() {
				a.formRow(c, func() { a.input(c, "name", "Name", false) }, func() {
					ui.Text(c, "Type")
					kind := connectorLabel(a.form.Kind)
					labels := []string{}
					for _, k := range model.Kinds {
						labels = append(labels, connectorLabel(k))
					}
					c.Key("connection-type")
					if ui.Select(c, &kind, labels).Label("Type").FillWidth().Height(36).Changed() {
						for _, k := range model.Kinds {
							if connectorLabel(k) == kind {
								a.form.Kind = k
							}
						}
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
				})
				switch a.form.Kind {
				case "sqlite":
					ui.Column(c).FillWidth().Gap(8).Children(func() {
						ui.Text(c, "Database File")
						ui.Row(c).FillWidth().Gap(8).Children(func() {
							c.Key("connection-field-filePath")
							ui.TextInput(c, a.fields["filePath"]).Label("Database file").Grow(1).Height(36)
							if ui.Button(c, "Choose File").Height(36).Clicked() {
								a.chooseFile(false)
							}
						})
					})
				case "bigquery":
					a.formRow(c, func() { a.input(c, "projectId", "Project ID", false) }, func() { a.input(c, "defaultDataset", "Default Dataset", false) })
					ui.Text(c, "Service Account JSON")
					c.Key("connection-field-serviceAccountJson")
					ui.TextArea(c, a.fields["serviceAccountJson"]).Label("Service account JSON").FillWidth().Height(130)
					if ui.Button(c, "Import JSON…").Clicked() {
						a.chooseFile(true)
					}
				case "d1":
					a.input(c, "apiToken", "API Token", true)
					a.formRow(c, func() { a.input(c, "accountId", "Account ID", false) }, func() { a.input(c, "databaseId", "Database ID", false) })
				default:
					a.formRow(c, func() { a.input(c, "host", "Host", false) }, func() { a.input(c, "port", "Port", false) })
					a.formRow(c, func() { a.input(c, "user", "User", false) }, func() { a.input(c, "password", "Password", true) })
					a.formRow(c, func() { a.input(c, "dbName", "Database", false) }, func() { a.formCheckbox(c, "useTLS", "TLS") })
					a.formCheckbox(c, "sshEnabled", "SSH Tunnel")
					if *a.flags["sshEnabled"] {
						a.formRow(c, func() { a.input(c, "sshHost", "SSH Host / Alias", false) }, func() { a.input(c, "sshPort", "SSH Port", false) })
						a.formRow(c, func() { a.input(c, "sshUser", "SSH User", false) }, func() { a.input(c, "sshPassword", "SSH Password", true) })
						a.formCheckbox(c, "sshUseKey", "Private Key")
						if *a.flags["sshUseKey"] {
							a.formRow(c, func() { a.input(c, "sshPrivateKeyPath", "Private Key Path", false) }, func() { a.input(c, "sshPassphrase", "Key Passphrase", true) })
						}
					}
				}
			})
		})
		ui.Row(c).FillWidth().Gap(8).AlignItems(ui.Center).Children(func() {
			if a.form.Kind == "mysql" || a.form.Kind == "tidb" || a.form.Kind == "postgres" {
				anchor := ui.Button(c, "Import from URL").Height(36)
				if anchor.Clicked() {
					a.importOpen = !a.importOpen
				}
				ui.Popover(c, anchor, &a.importOpen, func() {
					c.Key("connection-import-url")
					ui.TextInput(c, &a.importURL).Label("Connection URL").Placeholder("mysql://user:password@host:3306/dbname").Width(380).Height(36)
					if ui.Button(c, "Import").FillWidth().Height(36).Clicked() {
						a.importConnectionURL()
					}
				})
			}
			ui.Box(c).Grow(1)
			if ui.Button(c, "Cancel").Height(36).Disabled(a.pending > 0).Clicked() {
				a.editing = false
				a.importURL = ""
			}
			if ui.Button(c, "Test Connection").Key("test-connection").Height(36).Disabled(a.pending > 0).Clicked() {
				a.testConnection()
			}
			if ui.PrimaryButton(c, "Save").Key("save-connection").Height(36).Disabled(a.pending > 0).Clicked() {
				a.saveConnection()
			}
		})
		if a.status != "" {
			ui.Text(c, a.status).SingleLine().TextColor(c.Theme().TextMuted)
		}
	}).Width(760).Padding(24).Gap(8).Radius(8)
}
func (a *App) formRow(c *ui.Context, left, right func()) {
	ui.Row(c).FillWidth().Gap(16).AlignItems(ui.End).Children(func() {
		ui.Column(c).Grow(1).Basis(0).Gap(8).Children(left)
		ui.Column(c).Grow(1).Basis(0).Gap(8).Children(right)
	})
}
func (a *App) input(c *ui.Context, key, label string, password bool) {
	ui.Text(c, label)
	c.Key("connection-field-" + key)
	in := ui.TextInput(c, a.fields[key]).Label(label).FillWidth().Height(36)
	if password {
		in.Password().Placeholder("Leave blank to keep saved secret")
	}
}
func (a *App) formCheckbox(c *ui.Context, key, label string) {
	c.Key("connection-flag-" + key)
	ui.Checkbox(c, a.flags[key], label)
}
func (a *App) chooseFile(jsonFile bool) {
	a.work("Couldn’t open the file", func() error {
		files, err := mygo.Dialog.Open(mygo.OpenDialogOptions{Parent: a.win})
		if err != nil || len(files) == 0 {
			return err
		}
		value := files[0]
		key := "filePath"
		if jsonFile {
			b, err := os.ReadFile(files[0])
			if err != nil {
				return err
			}
			value = string(b)
			key = "serviceAccountJson"
		}
		a.win.Update(func() { *a.fields[key] = value })
		return nil
	}, nil)
}
func (a *App) testConnection() {
	p := a.formValue()
	a.work("Couldn’t connect to "+p.Label(), func() error {
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		if len(p.EncryptedOptions) > 0 {
			stored, err := a.store.Connection(p.ID)
			if err != nil {
				return err
			}
			for _, key := range model.SecretFields {
				if p.String(key) == "" {
					p.Options[key] = stored.String(key)
				}
			}
		}
		return a.data.Test(ctx, p)
	}, func() { a.status = "Connection successful" })
}
func (a *App) saveConnection() {
	p := a.formValue()
	a.work("Couldn’t save the connection", func() error {
		if p.Name == "" {
			return errors.New("connection name is required")
		}
		return a.store.SaveConnection(p)
	}, func() { a.connections, _ = a.store.Connections(); a.editing = false; a.importURL = "" })
}
func (a *App) deleteConnection(p model.Connection) {
	a.work("Couldn’t delete the connection", func() error {
		result, err := mygo.Dialog.Message(mygo.MessageOptions{Parent: a.win, Type: mygo.MessageWarning, Message: "Delete connection '" + p.Label() + "'?", Buttons: []string{"Cancel", "Delete"}, CancelButton: 0, DestructiveButtons: []int{1}})
		if err != nil || result.Button != 1 {
			return err
		}
		return a.store.DeleteConnection(p.ID)
	}, func() { a.connections, _ = a.store.Connections() })
}
func (a *App) importConnectionURL() {
	u, err := url.Parse(strings.TrimSpace(a.importURL))
	if err != nil || u.Hostname() == "" {
		a.status = "Enter a valid database connection URL"
		return
	}
	kind := u.Scheme
	if kind == "postgresql" {
		kind = "postgres"
	}
	if !slices.Contains([]string{"mysql", "tidb", "postgres"}, kind) {
		a.status = "Use a MySQL, TiDB or PostgreSQL URL"
		return
	}
	a.form.Kind = kind
	*a.fields["host"] = u.Hostname()
	port := u.Port()
	if port == "" {
		port = "3306"
		if kind == "tidb" {
			port = "4000"
		}
		if kind == "postgres" {
			port = "5432"
		}
	}
	*a.fields["port"] = port
	*a.fields["dbName"] = strings.TrimPrefix(u.Path, "/")
	if u.User != nil {
		*a.fields["user"] = u.User.Username()
		*a.fields["password"], _ = u.User.Password()
	}
	query := u.Query()
	*a.flags["useTLS"] = kind == "tidb" || query.Get("sslmode") == "require" || query.Get("sslmode") == "verify-full" || query.Get("tls") == "true"
	a.importOpen = false
	a.importURL = ""
	a.status = ""
}
func (a *App) settingsModal(c *ui.Context) {
	ui.Modal(c, &a.settingsOpen, func() {
		close := ui.ButtonBase(c).Key("preferences-close").Label("Close").Absolute().Top(16).Right(16).Size(16, 16)
		close.Children(func() { ui.Icon(c, icons["close"]).Size(16, 16) })
		if close.Clicked() {
			a.settingsOpen = false
		}
		ui.Row(c).FillWidth().Height(60).Padding(16, 24).BorderWidth(0, 0, 1, 0).BorderColor(c.Theme().Border).Children(func() { ui.Text(c, "Preferences").FontSize(18).FontWeight(600) })
		ui.Row(c).FillWidth().Grow(1).Children(func() {
			ui.Column(c).Width(224).FillHeight().Padding(16).Gap(4).Background(mix(c.Theme().Background, c.Theme().SurfaceHover, .2)).BorderWidth(0, 1, 0, 0).BorderColor(c.Theme().Border).Children(func() {
				for _, name := range []string{"Appearance", "Privacy", "MCP"} {
					button := ui.ButtonBase(c).Key("preferences-"+strings.ToLower(name)).Label(name).Height(36).FillWidth().Padding(8, 12).Radius(4).Justify(ui.Start)
					if a.settingsTab == name {
						button.Background(c.Theme().SurfaceHover)
					}
					button.Children(func() { ui.Text(c, name) })
					if button.Clicked() {
						a.settingsTab = name
					}
				}
			})
			c.Key("preferences-content-" + a.settingsTab)
			ui.Scroll(c).Grow(1).FillHeight().Padding(24).Children(func() {
				ui.Column(c).FillWidth().Gap(16).Children(func() {
					ui.Text(c, a.settingsTab).FontSize(18).FontWeight(500)
					switch a.settingsTab {
					case "Appearance":
						a.appearanceSettings(c)
					case "Privacy":
						a.privacySettings(c)
					case "MCP":
						a.mcpSettings(c)
					}
				})
			})
		})
		ui.Row(c).FillWidth().Height(68).Padding(16, 24).Gap(8).AlignItems(ui.Center).Justify(ui.End).BorderWidth(1, 0, 0, 0).BorderColor(c.Theme().Border).Children(func() {
			if a.status != "" {
				ui.Text(c, a.status).SingleLine().FontSize(12).Grow(1)
			} else {
				ui.Box(c).Grow(1)
			}
			if ui.PrimaryButton(c, "Done").Key("preferences-done").Height(36).Clicked() {
				a.settingsOpen = false
			}
		})
	}).Width(720).Height(600).Padding(0).Gap(0).Radius(8)
}
func (a *App) appearanceSettings(c *ui.Context) {
	ui.Row(c).Gap(16).Children(func() {
		for _, mode := range []string{"Light", "Dark", "System"} {
			c.Key("appearance-" + strings.ToLower(mode))
			if ui.Radio(c, &a.settings.Appearance, mode, mode).Disabled(a.pending > 0).Changed() {
				appearance := a.settings.Appearance
				a.work("Couldn’t save the appearance", func() error {
					settings := a.store.Settings()
					settings.Appearance = appearance
					return a.store.SaveSettings(settings)
				}, nil)
			}
		}
	})
}
func (a *App) privacySettings(c *ui.Context) {
	c.Key("usage-statistics")
	if ui.Checkbox(c, &a.usageEnabled, "Share optional usage statistics").Disabled(a.pending > 0).Changed() {
		enabled := a.usageEnabled
		a.work("Couldn’t save privacy settings", func() error { return platform.SaveUsageEnabled(a.store, enabled) }, nil)
	}
	ui.Text(c, "BaseDeck attempts to send a random installation ID, app version, operating system, and CPU architecture at most once every 24 hours. This pseudonymous ID is not derived from your hardware. The server adds a coarse country and region and does not store your raw IP address.").TextColor(c.Theme().TextMuted)
	ui.Divider(c)
	if ui.Button(c, "Reset random ID").Height(36).Disabled(a.pending > 0).Clicked() {
		a.work("Couldn’t reset the installation ID", func() error { return platform.ResetUsageID(a.store) }, nil)
	}
	ui.Text(c, "A new random ID will be used for the next usage report.").FontSize(12).TextColor(c.Theme().TextMuted)
}
func (a *App) checkUpdates() {
	var next *mygo.Update
	a.work("Couldn’t check for updates", func() error { value, err := mygo.Updater.Check(context.Background()); next = value; return err }, func() {
		a.update = next
		if next == nil {
			a.status = "You're up to date"
		} else {
			a.status = "Click to restart and update"
		}
	})
}
func (a *App) installUpdate() {
	update := a.update
	if update == nil {
		return
	}
	a.work("Couldn’t install the update", func() error {
		if err := update.Install(context.Background(), nil); err != nil {
			return err
		}
		mygo.App.Relaunch()
		return nil
	}, nil)
}
func (a *App) mcpSettings(c *ui.Context) {
	busy := a.pending > 0
	ui.Row(c).FillWidth().AlignItems(ui.Center).Gap(12).Children(func() {
		ui.Text(c, "Local MCP server").Grow(1)
		c.Key("mcp-enabled")
		if ui.Switch(c, &a.settings.MCPEnabled).Label("Local MCP server").Disabled(busy).Changed() {
			// Disabling must also work when the port editor contains an unfinished value.
			a.mcpPort = strconv.Itoa(a.appliedMCP.MCPPort)
			a.settings.MCPConnections = slices.Clone(a.appliedMCP.MCPConnections)
			a.saveMCP()
		}
	})
	if !a.settings.MCPEnabled {
		return
	}

	ui.Divider(c)
	dirty := a.mcpPort != strconv.Itoa(a.appliedMCP.MCPPort) || !slices.Equal(a.settings.MCPConnections, a.appliedMCP.MCPConnections)
	a.mcpClientSetup(c, busy || dirty)

	ui.Divider(c)
	ui.Text(c, "Shared connections").FontWeight(500)
	if len(a.connections) == 0 {
		ui.Text(c, "Add a database connection to share it here.").TextColor(c.Theme().TextMuted)
	}
	for _, p := range a.connections {
		enabled := slices.Contains(a.settings.MCPConnections, p.ID)
		c.Key("mcp-connection-" + p.ID)
		if ui.Checkbox(c, &enabled, p.Label()).Disabled(busy).Changed() {
			if enabled {
				a.settings.MCPConnections = append(a.settings.MCPConnections, p.ID)
			} else {
				a.settings.MCPConnections = slices.DeleteFunc(a.settings.MCPConnections, func(id string) bool { return id == p.ID })
			}
		}
	}
	ui.Text(c, "Port").FontWeight(500)
	c.Key("mcp-port")
	ui.TextInput(c, &a.mcpPort).Label("MCP port").Height(36).Width(120).Disabled(busy)
	if dirty && ui.Button(c, "Save changes").Disabled(busy).Clicked() {
		a.saveMCP()
	}
}

const manualMCPClient = "Manual (JSON)"

func (a *App) mcpClientSetup(c *ui.Context, actionsDisabled bool) {
	options := []string{manualMCPClient}
	for _, client := range a.mcpClients {
		options = append(options, client.Name)
	}

	ui.Column(c).FillWidth().Gap(8).Children(func() {
		ui.Text(c, "MCP client").FontWeight(500)
		ui.Row(c).FillWidth().Gap(8).AlignItems(ui.Center).Children(func() {
			c.Key("mcp-client-select")
			if ui.Select(c, &a.mcpClientName, options).Label("MCP client").Grow(1).Height(32).Disabled(a.pending > 0).Changed() {
				a.status = ""
			}
			selected := a.mcpClientName
			index := slices.IndexFunc(a.mcpClients, func(client mcpclient.Client) bool { return client.Name == selected })
			c.Key("mcp-client-confirm")
			canAdd := index >= 0 && a.mcpClients[index].Detected
			label := "Add server"
			if index >= 0 && !canAdd {
				label = "Not detected"
			}
			if ui.PrimaryButton(c, label).Height(32).Disabled(actionsDisabled || !canAdd).Clicked() && canAdd {
				client := a.mcpClients[index]
				a.work("Couldn’t add BaseDeck to "+client.Name, func() error {
					config, err := a.mcp.ClientConfig()
					if err != nil {
						return err
					}
					return client.Install(config)
				}, func() { a.status = "BaseDeck added to " + client.Name })
			}
		})
		a.mcpConfigBlock(c, actionsDisabled)
	})
}

func (a *App) mcpConfigBlock(c *ui.Context, disabled bool) {
	selected := a.mcpClientName
	format := "JSON"
	if selected == "Codex" {
		format = "TOML"
	}
	// Render only the applied endpoint and a placeholder; the token never enters the UI tree.
	config := mcpclient.HTTPConnection("127.0.0.1:"+strconv.Itoa(a.appliedMCP.MCPPort), "••••••••")
	preview, _ := config.ConfigText(selected)
	ui.Column(c).FillWidth().Padding(8, 12, 12, 12).Gap(4).Radius(6).Border(1, c.Theme().Border).Background(mix(c.Theme().Surface, c.Theme().SurfaceHover, 0.5)).Children(func() {
		ui.Row(c).FillWidth().AlignItems(ui.Center).Children(func() {
			ui.Text(c, format).FontSize(11).TextColor(c.Theme().TextMuted).Grow(1)
			if iconButton(c, "copy", "Copy configuration with token", "mcp-config-copy", disabled) {
				a.work("Couldn’t copy the MCP configuration", func() error {
					live, err := a.mcp.ClientConfig()
					if err != nil {
						return err
					}
					text, err := live.ConfigText(selected)
					if err == nil {
						mygo.Clipboard.WriteText(text)
					}
					return err
				}, func() { a.status = "Configuration copied with token" })
			}
		})
		ui.Text(c, preview).Key("mcp-config-preview").Font("monospace").FontSize(12).FillWidth().Selectable()
	})
}

func (a *App) saveMCP() {
	next := a.settings
	port, err := strconv.Atoi(a.mcpPort)
	if err != nil || port < 1024 || port > 65535 {
		a.status = "MCP port must be 1024–65535"
		return
	}
	next.MCPPort = port
	next.MCPConnections = slices.Clone(next.MCPConnections)
	a.pending++
	go func() {
		err := a.applyMCP(next)
		saved := a.store.Settings()
		a.win.Update(func() {
			a.pending--
			a.settings, a.appliedMCP = saved, saved
			a.settings.MCPConnections = slices.Clone(saved.MCPConnections)
			a.mcpPort = strconv.Itoa(saved.MCPPort)
			a.status = ""
			if err != nil {
				a.status = err.Error()
			}
		})
	}()
}

func (a *App) applyMCP(next storage.Settings) error {
	if next.MCPEnabled {
		if _, err := a.store.Token(true); err != nil {
			return err
		}
	}
	previous := a.store.Settings()
	next.MCPToken = previous.MCPToken
	if err := a.store.SaveSettings(next); err != nil {
		return err
	}
	if !next.MCPEnabled || previous.MCPPort != next.MCPPort {
		a.mcp.Stop()
	}
	if err := a.mcp.Start(); err != nil {
		restoreErr := a.store.SaveSettings(previous)
		return errors.Join(err, restoreErr, a.mcp.Start())
	}
	return nil
}
