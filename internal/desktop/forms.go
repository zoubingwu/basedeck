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
	"github.com/zoubingwu/basedeck/internal/model"
	"github.com/zoubingwu/basedeck/internal/platform"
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
		ui.Scroll(c).FillWidth().Height(min(contentHeight, windowHeight*.62)).Padding(16, 1).Children(func() {
			ui.Column(c).FillWidth().Gap(16).Children(func() {
				a.formRow(c, func() { a.input(c, "name", "Name", false) }, func() {
					ui.Text(c, "Type")
					kind := connectorLabel(a.form.Kind)
					labels := []string{}
					for _, k := range model.Kinds {
						labels = append(labels, connectorLabel(k))
					}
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
							ui.TextInput(c, a.fields["filePath"]).Label("Database file").Grow(1).Height(36)
							if ui.Button(c, "Choose File").Height(36).Clicked() {
								a.chooseFile(false)
							}
						})
					})
				case "bigquery":
					a.formRow(c, func() { a.input(c, "projectId", "Project ID", false) }, func() { a.input(c, "defaultDataset", "Default Dataset", false) })
					ui.Text(c, "Service Account JSON")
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
					a.formRow(c, func() { a.input(c, "dbName", "Database", false) }, func() { ui.Checkbox(c, a.flags["useTLS"], "TLS") })
					ui.Checkbox(c, a.flags["sshEnabled"], "SSH Tunnel")
					if *a.flags["sshEnabled"] {
						a.formRow(c, func() { a.input(c, "sshHost", "SSH Host / Alias", false) }, func() { a.input(c, "sshPort", "SSH Port", false) })
						a.formRow(c, func() { a.input(c, "sshUser", "SSH User", false) }, func() { a.input(c, "sshPassword", "SSH Password", true) })
						ui.Checkbox(c, a.flags["sshUseKey"], "Private Key")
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
	in := ui.TextInput(c, a.fields[key]).Label(label).FillWidth().Height(36)
	if password {
		in.Password().Placeholder("Leave blank to keep saved secret")
	}
}
func (a *App) chooseFile(jsonFile bool) {
	a.work(func() error {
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
	a.work(func() error {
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
	a.work(func() error {
		if p.Name == "" {
			return errors.New("connection name is required")
		}
		return a.store.SaveConnection(p)
	}, func() { a.connections, _ = a.store.Connections(); a.editing = false; a.importURL = "" })
}
func (a *App) deleteConnection(p model.Connection) {
	a.work(func() error {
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
				for _, name := range []string{"Appearance", "License", "Privacy", "MCP"} {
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
			ui.Scroll(c).Grow(1).FillHeight().Padding(24).Children(func() {
				ui.Column(c).FillWidth().Gap(16).Children(func() {
					ui.Text(c, a.settingsTab).FontSize(18).FontWeight(500)
					switch a.settingsTab {
					case "Appearance":
						a.appearanceSettings(c)
					case "License":
						a.licenseSettings(c)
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
	ui.Text(c, "Mode")
	ui.Row(c).Gap(16).Children(func() {
		for _, mode := range []string{"Light", "Dark", "System"} {
			if ui.Radio(c, &a.settings.Appearance, mode, mode).Disabled(a.pending > 0).Changed() {
				a.saveSettings(false)
			}
		}
	})
	ui.Text(c, "Theme Color")
	name := themeLabel(a.settings.BaseTheme)
	labels := make([]string, len(themeNames))
	for index, theme := range themeNames {
		labels[index] = themeLabel(theme)
	}
	if ui.Select(c, &name, labels).Label("Theme Color").Height(36).FillWidth().Disabled(a.pending > 0).Changed() {
		for _, theme := range themeNames {
			if themeLabel(theme) == name {
				a.settings.BaseTheme = theme
			}
		}
		a.saveSettings(false)
	}
}
func themeLabel(name string) string {
	parts := strings.Split(name, "-")
	for index, part := range parts {
		if part != "" {
			parts[index] = strings.ToUpper(part[:1]) + part[1:]
		}
	}
	return strings.Join(parts, " ")
}
func (a *App) licenseSettings(c *ui.Context) {
	license := a.store.JSON("license")
	status := a.licenseStatus
	title := "You are using the free beta."
	detail := "Use the full app for free, or activate a supporter key if you want to back BaseDeck."
	if status == "active" {
		title = "Supporter status is active on this device."
		detail = "This device is activated with a supporter key."
		if license["licenseSource"] == "founder" {
			title = "Early supporter status is active on this device."
			detail = "Thanks for backing BaseDeck early."
		}
	} else if status == "invalid" {
		title = "Enter a valid supporter key to activate this device."
		detail = "The free beta is still available without a key."
	}
	ui.Column(c).FillWidth().Gap(4).Padding(12, 16).Radius(6).Border(1, c.Theme().Border.Alpha(.7)).Background(mix(c.Theme().Background, c.Theme().SurfaceHover, .4)).Children(func() {
		ui.Text(c, title).FontWeight(500)
		ui.Text(c, "Full beta access.").FontSize(12).TextColor(c.Theme().TextMuted)
		ui.Text(c, detail).FontSize(12).TextColor(c.Theme().TextMuted)
		if status == "active" {
			ui.Text(c, "Supporter").FontSize(11).Padding(2, 8).Border(1, c.Theme().Border).Radius(12)
		}
	})
	ui.Column(c).FillWidth().Gap(4).Children(func() {
		ui.Text(c, "SUPPORTER KEY").FontSize(12).TextColor(c.Theme().TextMuted)
		ui.TextInput(c, &a.licenseKey).Label("Supporter key").Placeholder("XXXX-XXXX-XXXX-XXXX").FillWidth().Height(36)
	})
	ui.Row(c).FillWidth().Wrap().Gap(8).Children(func() {
		if ui.PrimaryButton(c, "Activate Supporter Key").Height(36).Disabled(a.pending > 0).Clicked() {
			key := a.licenseKey
			a.work(func() error { return a.license.Activate(context.Background(), key) }, func() { a.licenseKey = ""; a.refreshLicense() })
		}
		if license["instanceId"] != nil && license["instanceId"] != "" && ui.Button(c, "Deactivate This Device").Height(36).Disabled(a.pending > 0).Clicked() {
			a.work(func() error { return a.license.Deactivate(context.Background()) }, a.refreshLicense)
		}
		if license["licenseSource"] != "founder" && ui.Button(c, "Lost key?").Height(36).Clicked() {
			_ = mygo.Shell.OpenExternal("https://app.lemonsqueezy.com/my-orders")
		}
	})
	link := ui.ButtonBase(c).Label("Buy a supporter key at basedeck.app/pricing.").Children(func() {
		ui.Text(c, "Buy a supporter key at basedeck.app/pricing.").FontSize(12).TextColor(c.Theme().TextMuted)
	})
	if link.Clicked() {
		_ = mygo.Shell.OpenExternal(model.Website + "/pricing")
	}
}
func (a *App) privacySettings(c *ui.Context) {
	if ui.Checkbox(c, &a.usageEnabled, "Share optional usage statistics").Disabled(a.pending > 0).Changed() {
		enabled := a.usageEnabled
		a.work(func() error { return platform.SaveUsageEnabled(a.store, enabled) }, nil)
	}
	ui.Text(c, "BaseDeck attempts to send a random installation ID, app version, operating system, and CPU architecture at most once every 24 hours. This pseudonymous ID is not derived from your hardware. The server adds a coarse country and region and does not store your raw IP address.").TextColor(c.Theme().TextMuted)
	ui.Divider(c)
	if ui.Button(c, "Reset random ID").Height(36).Disabled(a.pending > 0).Clicked() {
		a.work(func() error { return platform.ResetUsageID(a.store) }, nil)
	}
	ui.Text(c, "A new random ID will be used for the next usage report.").FontSize(12).TextColor(c.Theme().TextMuted)
}
func (a *App) checkUpdates() {
	var next *mygo.Update
	a.work(func() error { value, err := a.license.Check(context.Background()); next = value; return err }, func() {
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
	a.work(func() error {
		if err := update.Install(context.Background(), nil); err != nil {
			return err
		}
		mygo.App.Relaunch()
		return nil
	}, nil)
}
func (a *App) mcpSettings(c *ui.Context) {
	ui.Text(c, "MCP access").FontWeight(500)
	ui.Checkbox(c, &a.settings.MCPEnabled, "Enable local MCP server")
	ui.Text(c, "Port")
	ui.TextInput(c, &a.mcpPort).Label("MCP port").Height(36).Width(120)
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
	ui.Row(c).Gap(8).Children(func() {
		if ui.Button(c, "Save MCP access").Disabled(a.pending > 0).Clicked() {
			a.saveSettings(true)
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
	})
}
func (a *App) saveSettings(restartMCP bool) {
	settings := a.settings
	if restartMCP {
		port, err := strconv.Atoi(a.mcpPort)
		if err != nil || port < 1024 || port > 65535 {
			a.status = "MCP port must be 1024–65535"
			return
		}
		settings.MCPPort = port
	}
	a.work(func() error {
		if restartMCP && settings.MCPEnabled {
			if _, err := a.store.Token(true); err != nil {
				return err
			}
			settings.MCPToken = a.store.Settings().MCPToken
		}
		if err := a.store.SaveSettings(settings); err != nil {
			return err
		}
		if restartMCP {
			a.mcp.Stop()
			return a.mcp.Start()
		}
		return nil
	}, func() {
		a.settings.MCPToken = settings.MCPToken
		if restartMCP {
			a.settings.MCPPort = settings.MCPPort
			a.status = "MCP access saved"
		}
	})
}
