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
	"github.com/egoist/mygo/transfer"
	"github.com/egoist/mygo/ui"
	"github.com/zoubingwu/basedeck/internal/connectors"
	"github.com/zoubingwu/basedeck/internal/mcpclient"
	"github.com/zoubingwu/basedeck/internal/model"
	"github.com/zoubingwu/basedeck/internal/platform"
)

type connectionEditor struct {
	*App
	windowState
	importWindow   *mygo.Window
	form           model.Connection
	drafts         map[string]model.Connection
	types          []model.DatabaseType
	fields         map[string]*string
	flags          map[string]*bool
	connectionTest context.Context
	cancelTest     context.CancelFunc
	testLoaderAt   time.Time
	importURL      string
}

func (e *connectionEditor) loadForm(p model.Connection) {
	e.form = p
	e.fields = map[string]*string{"name": new(p.Name)}
	e.flags = map[string]*bool{}
	keys := []string{"bucket", "prefix", "host", "port", "user", "dbName", "filePath", "projectId", "defaultDataset", "accountId", "databaseId", "sshHost", "sshPort", "sshUser", "sshPrivateKeyPath", "schema", "warehouse", "role", "serverCertDN", "region", "workgroup", "outputLocation"}
	for _, key := range append(keys, model.SecretFields...) {
		e.fields[key] = new(p.String(key))
	}
	for _, key := range []string{"useTLS", "sshEnabled", "sshUseKey"} {
		e.flags[key] = new(p.Bool(key))
	}
}

// Keep unsaved edits per provider. A token or password must never migrate
// into another type when the user switches the selector and clicks Test.
func (e *connectionEditor) selectType(kind string) {
	if kind == e.form.Kind {
		return
	}
	name := ""
	if e.form.Kind != "" {
		name = *e.fields["name"]
		e.drafts[e.form.Kind] = e.formValue()
	}
	p, ok := e.drafts[kind]
	if !ok {
		db := model.Database(kind)
		p = model.Connection{ID: e.form.ID, Kind: kind, Options: map[string]any{}}
		if db.Port > 0 {
			p.Options["port"] = strconv.Itoa(db.Port)
			if !db.TLS || kind == "sqlserver" || kind == "tidb" {
				p.Options["host"] = "localhost"
			}
		}
		switch kind {
		case "redis", "valkey":
			p.Options["dbName"] = "0"
		case "firestore":
			p.Options["databaseId"] = "(default)"
		case "s3", "dynamodb":
			p.Options["region"] = "us-east-1"
		case "athena":
			p.Options["region"] = "us-east-1"
			p.Options["workgroup"] = "primary"
		case "clickhouse":
			p.Options["user"] = "default"
		}
	}
	p.Name = name
	e.loadForm(p)
}

func (e *connectionEditor) typeSelector(c *ui.Context) {
	ui.Text(c, "Type")
	kind := model.Database(e.form.Kind).Label
	labels := make([]string, len(e.types))
	for i, db := range e.types {
		labels[i] = db.Label
	}
	if e.types == nil {
		labels = []string{kind}
	}
	c.Key("connection-type")
	if ui.Select(c, &kind, labels).Label("Type").FillWidth().Height(36).Disabled(e.pending > 0 || e.types == nil).Changed() {
		for _, db := range e.types {
			if db.Label == kind {
				e.selectType(db.Kind)
				break
			}
		}
	}
}

func (e *connectionEditor) view(c *ui.Context, title string) {
	ui.Column(c).Fill().Padding(12, 24, 20, 24).Gap(10).Children(func() {
		ui.Text(c, title).FontSize(18).FontWeight(600)
		c.Key("connection-fields")
		ui.Scroll(c).FillWidth().Grow(1).Padding(16, 1).Children(func() {
			ui.Column(c).FillWidth().Gap(16).Children(func() {
				e.formRow(c, func() { e.input(c, "name", "Name", false) }, func() { e.typeSelector(c) })
				switch e.form.Kind {
				case "sqlite", "duckdb":
					ui.Column(c).FillWidth().Gap(8).Children(func() {
						ui.Text(c, "Database File")
						ui.Row(c).FillWidth().Gap(8).Children(func() {
							c.Key("connection-field-filePath")
							ui.TextInput(c, e.fields["filePath"]).Label("Database file").Grow(1).Height(36)
							if ui.Button(c, "Choose File").Height(36).Clicked() {
								e.chooseFile(false)
							}
						})
					})
				case "mongodb":
					e.input(c, "mongoUri", "Connection URI", true)
					e.input(c, "dbName", "Database", false)
				case "bigquery", "firestore":
					e.formRow(c, func() { e.input(c, "projectId", "Project ID", false) }, func() {
						if e.form.Kind == "firestore" {
							e.input(c, "databaseId", "Database ID", false)
						} else {
							e.input(c, "defaultDataset", "Default Dataset", false)
						}
					})
					ui.Text(c, "Service Account JSON")
					c.Key("connection-field-serviceAccountJson")
					ui.TextArea(c, e.fields["serviceAccountJson"]).Label("Service account JSON").FillWidth().Height(130)
					if ui.Button(c, "Import JSON…").Clicked() {
						e.chooseFile(true)
					}
				case "d1":
					e.input(c, "apiToken", "API Token", true)
					e.formRow(c, func() { e.input(c, "accountId", "Account ID", false) }, func() { e.input(c, "databaseId", "Database ID", false) })
				case "s3", "r2":
					e.formRow(c, func() {
						if e.form.Kind == "s3" {
							e.input(c, "region", "AWS Region", false)
						} else {
							e.input(c, "accountId", "Cloudflare Account ID", false)
						}
					}, func() { e.input(c, "bucket", "Bucket", false) })
					e.accessKeys(c)
					e.formRow(c, func() { e.input(c, "prefix", "Key Prefix (optional)", false) }, func() { e.input(c, "sessionToken", "Session Token", true) })
				case "dynamodb":
					e.formRow(c, func() { e.input(c, "region", "AWS Region", false) }, func() { e.input(c, "dbName", "Table (optional)", false) })
					e.accessKeys(c)
					e.input(c, "sessionToken", "Session Token", true)
				case "athena":
					e.formRow(c, func() { e.input(c, "region", "AWS Region", false) }, func() { e.input(c, "workgroup", "Workgroup", false) })
					e.accessKeys(c)
					e.formRow(c, func() { e.input(c, "sessionToken", "Session Token", true) }, func() { e.input(c, "dbName", "Database", false) })
					e.input(c, "outputLocation", "S3 Output Location", false)
				case "snowflake":
					e.formRow(c, func() { e.input(c, "host", "Account Host", false) }, func() { e.input(c, "apiToken", "Programmatic Access Token", true) })
					e.formRow(c, func() { e.input(c, "dbName", "Database", false) }, func() { e.input(c, "schema", "Schema", false) })
					e.formRow(c, func() { e.input(c, "warehouse", "Warehouse", false) }, func() { e.input(c, "role", "Role", false) })
				default:
					e.serverFields(c)
				}
			})
		})
		ui.Row(c).FillWidth().Gap(8).AlignItems(ui.Center).Children(func() {
			if canImport(e.form.Kind) {
				if ui.Button(c, "Import from URL").Key("open-import-url").Height(36).Disabled(e.types == nil).Clicked() {
					e.openImport()
				}
			}
			ui.Box(c).Grow(1)
			if ui.Button(c, "Cancel").Key("connection-close").Height(36).Disabled(e.pending > 0).Clicked() {
				e.win.Update(e.win.Close)
			}
			e.testConnectionButton(c)
			if ui.PrimaryButton(c, "Save").Key("save-connection").Height(36).Disabled(e.pending > 0).Clicked() {
				e.saveConnection()
			}
		})
	})
}
func (e *connectionEditor) accessKeys(c *ui.Context) {
	e.formRow(c, func() { e.input(c, "accessKeyId", "Access Key ID", true) }, func() { e.input(c, "secretAccessKey", "Secret Access Key", true) })
}

func (e *connectionEditor) serverFields(c *ui.Context) {
	e.formRow(c, func() { e.input(c, "host", "Host", false) }, func() { e.input(c, "port", "Port", false) })
	switch e.form.Kind {
	case "libsql", "influxdb":
		e.input(c, "apiToken", "API Token", true)
	default:
		e.formRow(c, func() { e.input(c, "user", "User", false) }, func() { e.input(c, "password", "Password", true) })
	}
	if e.form.Kind == "libsql" {
		e.tls(c)
		return
	}
	label := "Database"
	switch e.form.Kind {
	case "redis", "valkey":
		label = "Database index"
	case "oracle":
		label = "Service Name"
	case "trino":
		label = "Catalog"
	}
	e.formRow(c, func() { e.input(c, "dbName", label, false) }, func() { e.tls(c) })
	if e.form.Kind == "trino" {
		e.input(c, "schema", "Schema", false)
	}
	if !model.Database(e.form.Kind).SupportsSSH() {
		return
	}
	e.formCheckbox(c, "sshEnabled", "SSH Tunnel")
	if *e.flags["sshEnabled"] {
		if e.form.Kind == "oracle" && *e.flags["useTLS"] {
			e.input(c, "serverCertDN", "Server Certificate DN", false)
		}
		sshFields(c, "ssh-fields", func() {
			e.formRow(c, func() { e.input(c, "sshHost", "SSH Host / Alias", false) }, func() { e.input(c, "sshPort", "SSH Port", false) })
			e.formRow(c, func() { e.input(c, "sshUser", "SSH User", false) }, func() { e.input(c, "sshPassword", "SSH Password", true) })
			e.formCheckbox(c, "sshUseKey", "Private Key")
			if *e.flags["sshUseKey"] {
				sshFields(c, "ssh-key-fields", func() {
					e.formRow(c, func() { e.input(c, "sshPrivateKeyPath", "Private Key Path", false) }, func() { e.input(c, "sshPassphrase", "Key Passphrase", true) })
				})
			}
		})
	}
}

func (e *connectionEditor) tls(c *ui.Context) {
	enabled := *e.flags["useTLS"]
	e.formCheckbox(c, "useTLS", "TLS")
	if enabled == *e.flags["useTLS"] {
		return
	}
	switch e.form.Kind {
	case "clickhouse":
		if !enabled && *e.fields["port"] == "8123" {
			*e.fields["port"] = "8443"
		}
		if enabled && *e.fields["port"] == "8443" {
			*e.fields["port"] = "8123"
		}
	case "libsql":
		if !enabled && *e.fields["port"] == "8080" {
			*e.fields["port"] = "443"
		}
		if enabled && *e.fields["port"] == "443" {
			*e.fields["port"] = "8080"
		}
	}
}

func (e *connectionEditor) formRow(c *ui.Context, left, right func()) {
	ui.Row(c).FillWidth().Gap(16).AlignItems(ui.End).Children(func() {
		ui.Column(c).Grow(1).Basis(0).Gap(8).Children(left)
		ui.Column(c).Grow(1).Basis(0).Gap(8).Children(right)
	})
}
func (e *connectionEditor) input(c *ui.Context, key, label string, password bool) {
	ui.Text(c, label)
	c.Key("connection-field-" + key)
	in := ui.TextInput(c, e.fields[key]).Label(label).FillWidth().Height(36)
	if password {
		in.Password()
		if _, saved := e.form.EncryptedOptions[key]; saved {
			in.Placeholder("Leave blank to keep saved secret")
		}
	}
}
func (e *connectionEditor) formCheckbox(c *ui.Context, key, label string) {
	c.Key("connection-flag-" + key)
	ui.Checkbox(c, e.flags[key], label)
}
func (e *connectionEditor) chooseFile(jsonFile bool) {
	e.workIn(&e.windowState, "Couldn’t open the file", func() error {
		files, err := mygo.Dialog.Open(mygo.OpenDialogOptions{Parent: e.win})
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
		e.win.Update(func() { *e.fields[key] = value })
		return nil
	}, nil)
}
func sshFields(c *ui.Context, key string, fields func()) {
	c.Key(key)
	group := ui.Column(c).FillWidth().Gap(16)
	if !c.Preferences().ReduceMotion {
		group.Transition(ui.ElementTransition{
			Duration: 140 * time.Millisecond, Ease: feedbackEase,
			Enter: &ui.Motion{Y: 4}, Colors: true,
		})
	}
	group.Children(fields)
}

func (e *connectionEditor) testConnectionButton(c *ui.Context) {
	testing := e.connectionTest != nil && e.connectionTest.Err() == nil
	label := "Test Connection"
	if testing {
		label = "Testing…"
	}
	c.Key("test-connection")
	button := ui.Button(c, "").Label(label).MinWidth(128).Height(36).Disabled(e.pending > 0).Busy(testing)
	button.Children(func() {
		if testing && !c.Preferences().ReduceMotion {
			if delay := e.testLoaderAt.Sub(c.Now()); delay > 0 {
				c.After(delay)
			} else {
				c.Key("test-loader")
				loader := ui.Icon(c, icons["loader"]).Size(16, 16)
				loader.Rotate(360 * loader.Loop("spin", time.Second, ui.Linear))
			}
		}
		ui.Text(c, label).SingleLine()
	})
	if button.Clicked() {
		e.testConnection(c.Now())
	}
}

func (e *connectionEditor) testConnection(now time.Time) {
	p := e.formValue()
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	e.connectionTest, e.cancelTest = ctx, cancel
	e.testLoaderAt = now.Add(200 * time.Millisecond)
	e.workIn(&e.windowState, "Couldn’t connect to "+p.Label(), func() error {
		defer cancel()
		if err := connectors.ClientError(ctx, p.Kind); err != nil {
			return err
		}
		if len(p.EncryptedOptions) > 0 {
			stored, err := e.store.Connection(p.ID)
			if err != nil {
				return err
			}
			for _, key := range model.SecretFields {
				if p.String(key) == "" {
					p.Options[key] = stored.String(key)
				}
			}
		}
		return e.data.Test(ctx, p)
	}, func() { e.showInfo(e.win, "Test Connection", "Connection successful") })
}
func (e *connectionEditor) saveConnection() {
	p := e.formValue()
	e.workIn(&e.windowState, "Couldn’t save the connection", func() error {
		if p.Name == "" {
			return errors.New("connection name is required")
		}
		return e.store.SaveConnection(p)
	}, func() {
		e.connections, _ = e.store.Connections()
		e.win.Close()
		e.App.win.Invalidate()
	})
}
func (a *App) deleteConnection(p model.Connection) {
	deleted := false
	a.work("Couldn’t delete the connection", func() error {
		result, err := mygo.Dialog.Message(mygo.MessageOptions{Parent: a.win, Type: mygo.MessageWarning, Message: "Delete connection '" + p.Label() + "'?", Buttons: []string{"Cancel", "Delete"}, CancelButton: 0, DestructiveButtons: []int{1}})
		if err != nil || result.Button != 1 {
			return err
		}
		err = a.store.DeleteConnection(p.ID)
		deleted = err == nil
		return err
	}, func() {
		if deleted {
			if e := a.editors[p.ID]; e != nil {
				e.win.Close()
			}
			a.connections, _ = a.store.Connections()
		}
	})
}
func canImport(kind string) bool {
	db := model.Database(kind)
	return db.Port != 0 && kind != "snowflake"
}

func (e *connectionEditor) importConnectionURL() {
	u, err := url.Parse(strings.TrimSpace(e.importURL))
	if err != nil || u.Hostname() == "" {
		e.showError(e.importWindow, "Couldn’t import the connection", errors.New("Enter a valid database connection URL"))
		return
	}
	kind := u.Scheme
	switch kind {
	case "rediss":
		kind = "redis"
	case "valkeys":
		kind = "valkey"
	case "postgresql":
		kind = "postgres"
	case "mssql":
		kind = "sqlserver"
	case "cockroach":
		kind = "cockroachdb"
	case "turso":
		kind = "libsql"
	case "http", "https":
		switch e.form.Kind {
		case "libsql", "clickhouse", "influxdb", "trino":
			kind = e.form.Kind
		}
	}
	if !canImport(kind) {
		e.showError(e.importWindow, "Couldn’t import the connection", errors.New("Use a supported database URL scheme"))
		return
	}
	if (kind == "mysql" || kind == "postgres" || kind == "redis") && e.form.Driver() == kind {
		kind = e.form.Kind
	}
	if !slices.ContainsFunc(e.types, func(db model.DatabaseType) bool { return db.Kind == kind }) {
		e.showError(e.importWindow, "Couldn’t import the connection", errors.New("Install the local client for "+model.Database(kind).Label+" and reopen the connection editor"))
		return
	}
	e.selectType(kind)
	*e.fields["host"] = u.Hostname()
	query := u.Query()
	db := model.Database(kind)
	tls := db.TLS || u.Scheme == "https" || query.Get("tls") == "true" || query.Get("sslmode") == "require" || query.Get("sslmode") == "verify-full" || query.Get("encrypt") == "true"
	if u.Scheme == "http" || query.Get("sslmode") == "disable" || query.Get("tls") == "false" || query.Get("encrypt") == "disable" {
		tls = false
	}
	*e.flags["useTLS"] = tls || u.Scheme == "rediss" || u.Scheme == "valkeys"
	port := u.Port()
	if port == "" {
		port = strconv.Itoa(db.Port)
		switch {
		case u.Scheme == "https":
			port = "443"
		case u.Scheme == "http":
			port = "80"
		case kind == "clickhouse" && tls:
			port = "8443"
		}
	}
	*e.fields["port"] = port
	*e.fields["dbName"] = strings.TrimPrefix(u.Path, "/")
	if kind == "trino" {
		*e.fields["dbName"], *e.fields["schema"], _ = strings.Cut(*e.fields["dbName"], "/")
	}
	if kind == "sqlserver" && query.Has("database") {
		*e.fields["dbName"] = query.Get("database")
	}
	if kind == "libsql" || kind == "influxdb" {
		if token := query.Get("authToken"); token != "" {
			*e.fields["apiToken"] = token
		}
	} else if u.User != nil {
		*e.fields["user"] = u.User.Username()
		*e.fields["password"], _ = u.User.Password()
	}
	e.importWindow.Update(e.importWindow.Close)
	e.win.Invalidate()
}

func (a *App) settingsView(c *ui.Context) {
	ui.Column(c).Fill().Children(func() {
		ui.Row(c).FillWidth().Grow(1).Children(func() {
			ui.Column(c).Width(168).FillHeight().Padding(16).Gap(4).Background(mix(c.Theme().Background, c.Theme().SurfaceHover, .2)).BorderWidth(0, 1, 0, 0).BorderColor(c.Theme().Border).Children(func() {
				ui.Text(c, "Preferences").FontSize(18).FontWeight(600).Margin(8, 8, 14, 8)
				for _, name := range []string{"Appearance", "Privacy", "MCP", "About"} {
					button := ui.ButtonBase(c.Key("preferences-"+strings.ToLower(name))).Label(name).Height(36).FillWidth().Padding(8, 12).Radius(4).Justify(ui.Start)
					button.Transition(feedbackColors)
					if a.settingsTab == name || button.Pressed() {
						button.Background(c.Theme().SurfaceHover)
					} else if c.Preferences().AnyHover() && button.Hovered() {
						button.Background(c.Theme().SurfaceHover.Alpha(.55))
					}
					button.Children(func() { ui.Text(c, name) })
					if button.Clicked() {
						a.settingsTab = name
					}
				}
			})
			c.Key("preferences-content-" + a.settingsTab)
			ui.Scroll(c).Grow(1).FillHeight().Padding(24).Transition(ui.ElementTransition{
				Duration: 140 * time.Millisecond, Ease: feedbackEase, Enter: &ui.Motion{Y: 4}, Colors: true,
			}).Children(func() {
				ui.Column(c).FillWidth().Gap(16).Children(func() {
					if a.settingsTab == "About" {
						a.aboutSettings(c)
						return
					}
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
			if ui.PrimaryButton(c, "Done").Key("preferences-done").Height(36).Clicked() {
				w := a.preferences.win
				w.Update(w.Close)
			}
		})
	})
}
func (a *App) appearanceSettings(c *ui.Context) {
	ui.Row(c).Gap(16).Children(func() {
		for _, mode := range []string{"Light", "Dark", "System"} {
			c.Key("appearance-" + strings.ToLower(mode))
			if ui.Radio(c, &a.settings.Appearance, mode, mode).Disabled(a.preferences.pending > 0).Changed() {
				appearance := a.settings.Appearance
				for _, w := range mygo.Windows() {
					w.Invalidate()
				}
				a.workIn(&a.preferences, "Couldn’t save the appearance", func() error {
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
	if ui.Checkbox(c, &a.usageEnabled, "Share optional usage statistics").Disabled(a.preferences.pending > 0).Changed() {
		enabled := a.usageEnabled
		a.workIn(&a.preferences, "Couldn’t save privacy settings", func() error { return platform.SaveUsageEnabled(a.store, enabled) }, nil)
	}
	ui.Text(c, "BaseDeck attempts to send a random installation ID, app version, operating system, and CPU architecture at most once every 24 hours. This pseudonymous ID is not derived from your hardware. The server adds a coarse country and region and does not store your raw IP address.").TextColor(c.Theme().TextMuted)
	ui.Divider(c)
	if ui.Button(c, "Reset random ID").Height(36).Disabled(a.preferences.pending > 0).Clicked() {
		a.workIn(&a.preferences, "Couldn’t reset the installation ID", func() error { return platform.ResetUsageID(a.store) }, nil)
	}
	ui.Text(c, "A new random ID will be used for the next usage report.").FontSize(12).TextColor(c.Theme().TextMuted)
}
func (a *App) checkUpdates() {
	if a.updateActivity.pending > 0 {
		return
	}
	var update *mygo.Update
	a.workIn(&a.updateActivity, "Couldn’t check for updates", func() error {
		var err error
		update, err = mygo.Updater.Check(context.Background())
		return err
	}, func() {
		options := mygo.MessageOptions{Parent: a.win, Type: mygo.MessageInfo, Title: "Software Update", Message: "You’re up to date"}
		if update != nil {
			options.Message = "BaseDeck " + update.Version + " is available"
			options.Detail = "Install the update and restart BaseDeck?"
			options.Buttons = []string{"Update and Restart", "Later"}
			options.CancelButton = 1
		}
		var result mygo.MessageResult
		a.workIn(&a.updateActivity, "Couldn’t show update information", func() error {
			var err error
			result, err = mygo.Dialog.Message(options)
			return err
		}, func() {
			if update != nil && result.Button == 0 {
				a.installUpdate(update)
			}
		})
	})
}

func (a *App) installUpdate(update *mygo.Update) {
	a.workIn(&a.updateActivity, "Couldn’t install the update", func() error {
		return update.Install(context.Background(), nil)
	}, func() { mygo.App.Relaunch() })
}

func (a *App) mcpSettings(c *ui.Context) {
	busy := a.preferences.pending > 0
	ui.Row(c).FillWidth().AlignItems(ui.Center).Gap(12).Children(func() {
		const label = "Enable MCP server"
		ui.Text(c, label).Grow(1)
		enabled := a.settings.MCPEnabled
		c.Key("mcp-enabled")
		if ui.Switch(c, &enabled).Label(label).Disabled(busy).Changed() {
			a.workIn(&a.preferences, "Couldn’t change MCP settings", func() error { return a.setMCPEnabled(enabled) }, func() {
				a.settings.MCPEnabled = enabled
				a.mcpRegistration = nil
			})
		}
	})
	if a.settings.MCPEnabled {
		ui.Divider(c)
		if len(a.mcpClients) > 0 {
			a.mcpClientPicker(c, busy)
		}
		a.mcpConfigBlock(c, busy)
		ui.Column(c).FillWidth().Gap(4).Children(func() {
			ui.Text(c, "Try this prompt in your MCP client.").TextColor(c.Theme().TextMuted)
			const prompt = "Use BaseDeck to list my database connections and ask me which one to explore."
			mcpSnippet(c, "", prompt, "mcp-example-prompt", func() {
				if copyButton(c, "Copy example prompt", "mcp-prompt-copy", false, a.promptCopiedUntil) {
					a.copyText(a.preferences.win, "Couldn’t copy the example prompt", func() (string, error) {
						return prompt, nil
					}, func() {
						a.promptCopiedUntil = time.Now().Add(copyHold)
					})
				}
			})
		})
	}
}

const manualMCPClient = "Manual (JSON)"

func (a *App) mcpClientPicker(c *ui.Context, busy bool) {
	options := make([]string, 0, len(a.mcpClients)+1)
	for _, client := range a.mcpClients {
		options = append(options, client.Name)
	}
	options = append(options, manualMCPClient)
	ui.Text(c, "MCP client").FontWeight(500)
	ui.Row(c).FillWidth().Gap(8).AlignItems(ui.Center).Children(func() {
		c.Key("mcp-client-select")
		if ui.Select(c, &a.mcpClientName, options).Label("MCP client").Grow(1).Height(32).Disabled(busy).Changed() {
			a.mcpRegistration = nil
		}
		index := slices.IndexFunc(a.mcpClients, func(client mcpclient.Client) bool { return client.Name == a.mcpClientName })
		if index < 0 {
			return
		}
		a.mcpRegistrationButton(c, a.mcpClients[index], busy)
	})
}

type registrationStatus struct {
	client       string
	ready, added bool
	err          error
}

func (a *App) mcpRegistrationButton(c *ui.Context, client mcpclient.Client, busy bool) {
	status := a.mcpRegistration
	if !busy && (status == nil || status.client != client.Name) {
		status = &registrationStatus{client: client.Name}
		a.mcpRegistration = status
		w := a.preferences.win
		go func() {
			added, err := client.Registered(a.mcp)
			w.Update(func() { status.added, status.err, status.ready = added, err, true })
		}()
	}
	label := "Checking…"
	ready := status != nil && status.client == client.Name && status.ready
	if ready {
		switch {
		case status.err != nil:
			label = "View error…"
		case status.added:
			label = "Remove server"
		default:
			label = "Add server"
		}
	}
	c.Key("mcp-client-confirm")
	if !ui.PrimaryButton(c, label).Height(32).Disabled(busy || !ready).Clicked() {
		return
	}
	w := a.preferences.win
	if status.err != nil {
		a.showError(w, "Couldn’t check BaseDeck registration in "+client.Name, status.err)
		return
	}
	a.mcpRegistration = nil
	if status.added {
		a.workIn(&a.preferences, "Couldn’t remove BaseDeck from "+client.Name, func() error {
			return client.Remove(a.mcp)
		}, func() { a.showInfo(w, "MCP", "BaseDeck removed from "+client.Name) })
		return
	}
	a.workIn(&a.preferences, "Couldn’t add BaseDeck to "+client.Name, func() error {
		return client.Install(a.mcp)
	}, func() { a.showInfo(w, "MCP", "BaseDeck added to "+client.Name) })
}

func (a *App) mcpConfigBlock(c *ui.Context, disabled bool) {
	selected := a.mcpClientName
	format := "JSON"
	if selected == "Codex" {
		format = "TOML"
	}
	preview, _ := a.mcp.ConfigText(selected)
	mcpSnippet(c, format, preview, "mcp-config-preview", func() {
		var until time.Time
		if selected == a.copiedConfigClient {
			until = a.configCopiedUntil
		}
		if copyButton(c, "Copy MCP configuration", "mcp-config-copy", disabled, until) {
			a.copyText(a.preferences.win, "Couldn’t copy the MCP configuration", func() (string, error) {
				return a.mcp.ConfigText(selected)
			}, func() {
				a.copiedConfigClient = selected
				a.configCopiedUntil = time.Now().Add(copyHold)
			})
		}
	})
}

func (a *App) copyText(w *mygo.Window, failureTitle string, content func() (string, error), copied func()) {
	go func() {
		text, err := content()
		if err == nil {
			err = mygo.Clipboard.Write(transfer.TextData(text))
		}
		w.Update(func() {
			if w.IsDestroyed() {
				return
			}
			if err != nil {
				a.showError(w, failureTitle, err)
				return
			}
			if copied != nil {
				copied()
			}
		})
	}()
}

func mcpSnippet(c *ui.Context, title, text, key string, copyButton func()) {
	ui.Column(c).FillWidth().Padding(8, 12, 12, 12).Gap(4).Radius(6).Border(1, c.Theme().Border).Background(mix(c.Theme().Surface, c.Theme().SurfaceHover, 0.5)).Children(func() {
		if title == "" {
			ui.Row(c).FillWidth().AlignItems(ui.Start).Gap(8).Children(func() {
				ui.Text(c, text).Key(key).Font("monospace").FontSize(12).Grow(1).Selectable()
				copyButton()
			})
			return
		}
		ui.Row(c).FillWidth().AlignItems(ui.Center).Children(func() {
			ui.Text(c, title).FontSize(11).TextColor(c.Theme().TextMuted).Grow(1)
			copyButton()
		})
		ui.Text(c, text).Key(key).Font("monospace").FontSize(12).FillWidth().Selectable()
	})
}

func (a *App) setMCPEnabled(enabled bool) error {
	settings := a.store.Settings()
	settings.MCPEnabled = enabled
	return a.store.SaveSettings(settings)
}
