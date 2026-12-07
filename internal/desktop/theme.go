package desktop

import "github.com/egoist/mygo/ui"

var lightPalette = map[string]string{
	"background": "#FFFFFF", "card": "#FFFFFF", "sidebar": "#F7F8FA",
	"foreground": "#24262D", "muted-foreground": "#696D78", "border": "#E5E7EB",
	"muted": "#F0F1F4", "accent": "#E6E8ED", "selection": "#E9ECF3",
	"primary": "#2E3038", "primary-foreground": "#FFFFFF", "focus": "#6B72CF",
}

var darkPalette = map[string]string{
	"background": "#141518", "card": "#1B1C20", "sidebar": "#101113",
	"foreground": "#E8E9ED", "muted-foreground": "#9699A4", "border": "#2A2C32",
	"muted": "#24262C", "accent": "#30323A", "selection": "#2B2F3B",
	"primary": "#DADCE3", "primary-foreground": "#17181C", "focus": "#9298F0",
}

func (a *App) darkMode(c *ui.Context) bool {
	return a.settings.Appearance == "Dark" || a.settings.Appearance != "Light" && c.Theme().Dark
}

func (a *App) palette(c *ui.Context) map[string]string {
	if a.darkMode(c) {
		return darkPalette
	}
	return lightPalette
}
func (a *App) applyTheme(c *ui.Context) {
	colors := a.palette(c)
	t := *ui.LightTheme()
	if a.darkMode(c) {
		t = *ui.DarkTheme()
	}
	t.Background = ui.Hex(colors["background"])
	t.Surface = ui.Hex(colors["card"])
	t.SurfaceHover = ui.Hex(colors["muted"])
	t.SurfacePressed = ui.Hex(colors["accent"])
	t.Text = ui.Hex(colors["foreground"])
	t.TextMuted = ui.Hex(colors["muted-foreground"])
	t.Border = ui.Hex(colors["border"])
	t.Accent = ui.Hex(colors["primary"])
	t.AccentHover = mix(t.Accent, t.Background, .12)
	t.AccentPressed = mix(t.Accent, t.Background, .22)
	t.AccentText = ui.Hex(colors["primary-foreground"])
	t.Focus = ui.Hex(colors["focus"])
	t.Selection = ui.Hex(colors["selection"])
	t.InactiveAccent = t.Accent
	t.FontSize, t.Spacing, t.Radius = 14, 4, 6
	c.SetTheme(&t)
}
func mix(a, b ui.Color, fraction float32) ui.Color {
	channel := func(x, y uint8) uint8 { return uint8(float32(x)*(1-fraction) + float32(y)*fraction) }
	return ui.RGB(channel(a.R, b.R), channel(a.G, b.G), channel(a.B, b.B))
}

func svgIcon(paths string) *ui.SVG {
	return ui.MustParseSVG([]byte(`<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">` + paths + `</svg>`))
}

var icons = map[string]*ui.SVG{
	"folder":      svgIcon(`<path d="M20 20H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2Z"/>`),
	"folder-open": svgIcon(`<path d="m3 9 1-4h6l2 3h8v3M3 10h18l-3 10H2Z"/>`),
	"table":       svgIcon(`<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 3v18"/>`),
	"settings":    svgIcon(`<path d="m9.5 3-.5 3-2 1-3-.5-2 3 2.5 2v2L2 16l2 3 3-.5 2 1 .5 3h5l.5-3 2-1 3 .5 2-3-2.5-2v-2L22 10l-2-3-3 .5-2-1-.5-3Z"/><circle cx="12" cy="13" r="3"/>`),
	"disconnect":  svgIcon(`<path d="m19 5 3-3M2 22l3-3m1-7 6 6m-3-9 6 6m-8 2-2 2m12-12 2-2M7 17a5 5 0 0 1 0-7l2-2m7 0a5 5 0 0 1 0 7l-2 2"/>`),
	"copy":        svgIcon(`<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M15 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>`),
	"refresh":     svgIcon(`<path d="M20 11a8 8 0 0 0-14-5L3 9m0-6v6h6m-5 4a8 8 0 0 0 14 5l3-3m0 6v-6h-6"/>`),
	"first":       svgIcon(`<path d="m11 6-6 6 6 6m8-12-6 6 6 6"/>`),
	"previous":    svgIcon(`<path d="m15 6-6 6 6 6"/>`),
	"next":        svgIcon(`<path d="m9 6 6 6-6 6"/>`),
	"last":        svgIcon(`<path d="m5 6 6 6-6 6m8-12 6 6-6 6"/>`),
	"close":       svgIcon(`<path d="m6 6 12 12M6 18 18 6"/>`),
	"plus":        svgIcon(`<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>`),
	"more":        svgIcon(`<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>`),
	"clock":       svgIcon(`<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>`),
	"database":    svgIcon(`<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14c0 4 18 4 18 0V5M3 12c0 4 18 4 18 0"/>`),
	"server":      svgIcon(`<rect x="3" y="3" width="18" height="7" rx="2"/><rect x="3" y="14" width="18" height="7" rx="2"/><path d="M7 6.5h.01M7 17.5h.01"/>`),
}

func iconButton(c *ui.Context, icon, label, key string, disabled bool) bool {
	e := ui.ButtonBase(c).Key(key).Label(label).Tooltip(label).Size(28, 28).Radius(3).Disabled(disabled)
	if e.Hovered() {
		e.Background(c.Theme().SurfaceHover)
	}
	e.Children(func() { ui.Icon(c, icons[icon]).Size(14, 14) })
	return e.Clicked()
}
