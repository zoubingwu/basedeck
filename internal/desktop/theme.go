package desktop

import (
	"time"

	"github.com/egoist/mygo/ui"
)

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

/*
Lucide v0.487.0 (https://lucide.dev)

# ISC License

Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2022 as part of Feather (MIT). All other copyright (c) for Lucide are held by Lucide Contributors 2022.

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
*/
var icons = map[string]*ui.SVG{
	"panel-right": svgIcon(`<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/>`),
	"up":          svgIcon(`<path d="m6 15 6-6 6 6"/>`),
	"down":        svgIcon(`<path d="m6 9 6 6 6-6"/>`),
	"search":      svgIcon(`<circle cx="10.5" cy="10.5" r="7.5"/><path d="m16 16 5 5"/>`),
	"warning":     svgIcon(`<path d="M10.3 3.9 2.1 18a2 2 0 0 0 1.7 3h16.4a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4m0 4h.01"/>`),
	"check":       svgIcon(`<path d="M20 6 9 17l-5-5" />`),
	"loader":      svgIcon(`<path d="M12 2v4" /><path d="m16.2 7.8 2.9-2.9" /><path d="M18 12h4" /><path d="m16.2 16.2 2.9 2.9" /><path d="M12 18v4" /><path d="m4.9 19.1 2.9-2.9" /><path d="M2 12h4" /><path d="m4.9 4.9 2.9 2.9" />`),
	"folder":      svgIcon(`<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />`),
	"folder-open": svgIcon(`<path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2" />`),
	"table":       svgIcon(`<path d="M9 3H5a2 2 0 0 0-2 2v4m6-6h10a2 2 0 0 1 2 2v4M9 3v18m0 0h10a2 2 0 0 0 2-2V9M9 21H5a2 2 0 0 1-2-2V9m0 0h18" />`),
	"settings":    svgIcon(`<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" /><circle cx="12" cy="12" r="3" />`),
	"disconnect":  svgIcon(`<path d="m19 5 3-3" /><path d="m2 22 3-3" /><path d="M6.3 20.3a2.4 2.4 0 0 0 3.4 0L12 18l-6-6-2.3 2.3a2.4 2.4 0 0 0 0 3.4Z" /><path d="M7.5 13.5 10 11" /><path d="M10.5 16.5 13 14" /><path d="m12 6 6 6 2.3-2.3a2.4 2.4 0 0 0 0-3.4l-2.6-2.6a2.4 2.4 0 0 0-3.4 0Z" />`),
	"copy":        svgIcon(`<rect width="14" height="14" x="8" y="8" rx="2" ry="2" /><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />`),
	"refresh":     svgIcon(`<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" /><path d="M21 3v5h-5" /><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" /><path d="M8 16H3v5" />`),
	"first":       svgIcon(`<path d="m11 17-5-5 5-5" /><path d="m18 17-5-5 5-5" />`),
	"previous":    svgIcon(`<path d="m15 18-6-6 6-6" />`),
	"next":        svgIcon(`<path d="m9 18 6-6-6-6" />`),
	"last":        svgIcon(`<path d="m6 17 5-5-5-5" /><path d="m13 17 5-5-5-5" />`),
	"close":       svgIcon(`<path d="M18 6 6 18" /><path d="m6 6 12 12" />`),
	"plus":        svgIcon(`<circle cx="12" cy="12" r="10" /><path d="M8 12h8" /><path d="M12 8v8" />`),
	"more":        svgIcon(`<circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /><circle cx="5" cy="12" r="1" />`),
	"clock":       svgIcon(`<circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" />`),
	"database":    svgIcon(`<ellipse cx="12" cy="5" rx="9" ry="3" /><path d="M3 5V19A9 3 0 0 0 21 19V5" /><path d="M3 12A9 3 0 0 0 21 12" />`),
	"server":      svgIcon(`<rect width="20" height="8" x="2" y="2" rx="2" ry="2" /><rect width="20" height="8" x="2" y="14" rx="2" ry="2" /><line x1="6" x2="6.01" y1="6" y2="6" /><line x1="6" x2="6.01" y1="18" y2="18" />`),
	"file":        svgIcon(`<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" /><path d="M14 2v4a2 2 0 0 0 2 2h4" />`),
	"cloud":       svgIcon(`<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />`),
}

func iconButton(c *ui.Context, icon, label, key string, disabled bool) bool {
	e := toolbarButton(c, label, key, disabled)
	e.Children(func() { ui.Icon(c, icons[icon]).Size(14, 14) })
	return e.Clicked()
}

var (
	feedbackEase   = ui.CubicBezier(.23, 1, .32, 1)
	feedbackColors = ui.ElementTransition{Duration: 110 * time.Millisecond, Ease: feedbackEase, Colors: true}
)

func toolbarButton(c *ui.Context, label, key string, disabled bool) ui.Element {
	e := ui.ButtonBase(c.Key(key)).Label(label).Tooltip(label).Size(28, 28).Radius(3).Disabled(disabled)
	iconFeedback(c, e)
	return e
}

func welcomeButton(c *ui.Context, label, key string) ui.Element {
	e := ui.ButtonBase(c.Key(key)).Label(label).Size(36, 36).Border(1, c.Theme().Border).Radius(6).Background(c.Theme().Background)
	iconFeedback(c, e)
	return e
}

func iconFeedback(c *ui.Context, e ui.Element) {
	e.Transition(feedbackColors)
	if e.IsDisabled() {
		return
	}
	scale := float32(1)
	if e.Pressed() {
		e.Background(c.Theme().SurfacePressed)
		scale = .96
	} else if c.Preferences().AnyHover() && e.Hovered() {
		e.Background(c.Theme().SurfaceHover)
	}
	if !c.Preferences().ReduceMotion {
		scale = e.AnimateTo("press", scale, ui.Animation{Duration: 110 * time.Millisecond, Ease: feedbackEase})
		e.Scale(scale, scale)
	}
}

const copyHold = 1200 * time.Millisecond

func copyButton(c *ui.Context, label, key string, disabled bool, until time.Time) bool {
	button := toolbarButton(c, label, key, disabled)
	var check float32
	if remaining := until.Sub(c.Now()); remaining > 0 {
		check = 1
		c.After(remaining)
	}
	if !c.Preferences().ReduceMotion {
		check = button.AnimateTo("copied", check, ui.Animation{Duration: 100 * time.Millisecond, Ease: feedbackEase})
	}
	button.Children(func() {
		ui.Box(c).Size(14, 14).Children(func() {
			if check < 1 {
				ui.Icon(c, icons["copy"]).Absolute().Size(14, 14).Opacity(1 - check)
			}
			if check > 0 {
				ui.Icon(c, icons["check"]).Absolute().Size(14, 14).Opacity(check)
			}
		})
	})
	return button.Clicked()
}
