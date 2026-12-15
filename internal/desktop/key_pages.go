package desktop

import (
	"fmt"

	"github.com/egoist/mygo/ui"
	"github.com/zoubingwu/basedeck/internal/connectors"
	"github.com/zoubingwu/basedeck/internal/model"
)

// A standalone connection has one logical database. Keep only the visible
// keys and a bounded trail of scan cursors, independent of open entity tabs.
type keyPage struct {
	parent, cursor, next string
	number               int
	back                 []string
}

func (p keyPage) forward() keyPage {
	const maxBack = 128
	if len(p.back) == maxBack {
		p.back = p.back[1:]
	}
	p.back = append(p.back, p.cursor)
	p.number++
	p.cursor = p.next
	return p
}

func (p keyPage) previous() keyPage {
	last := len(p.back) - 1
	p.cursor = p.back[last]
	p.back = p.back[:last]
	p.number--
	return p
}

func (a *App) loadKeys(p keyPage) {
	request := connectors.CatalogRequest{Parent: p.parent, Position: model.Position{Cursor: p.cursor}}
	a.loadCatalog(p.parent, request, func(page connectors.CatalogPage) {
		// Replace only after success so a failed request can be retried in place.
		for _, id := range a.children[p.parent] {
			delete(a.nodes, id)
		}
		ids := make([]string, 0, len(page.Items))
		for _, node := range page.Items {
			if _, seen := a.nodes[node.ID]; seen {
				continue
			}
			a.nodes[node.ID] = node
			ids = append(ids, node.ID)
		}
		a.children[p.parent] = ids
		p.next = page.NextCursor
		a.keys = p
		a.outline.List.Choose(-1)
		a.outline.List.ScrollTo(0, ui.Start)
	})
}

func (a *App) keyPager(c *ui.Context) {
	p := a.keys
	if p.parent == "" || !a.outline.Open.Has(p.parent) || (p.number == 1 && p.next == "") {
		return
	}
	pending := a.loading[p.parent]
	if iconButton(c, "first", "First key page", "keys-first", pending || p.number == 1) {
		a.loadKeys(keyPage{parent: p.parent, number: 1})
	}
	if iconButton(c, "previous", "Previous key page", "keys-previous", pending || len(p.back) == 0) {
		a.loadKeys(p.previous())
	}
	ui.Text(c, fmt.Sprintf("Key page %d", p.number)).FontSize(11).TextColor(c.Theme().TextMuted)
	if iconButton(c, "next", "Next key page", "keys-next", pending || p.next == "") {
		a.loadKeys(p.forward())
	}
	if pending {
		ui.Spinner(c).Label("Loading keys")
	}
}
