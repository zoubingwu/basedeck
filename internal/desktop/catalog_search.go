package desktop

import (
	"context"
	"strings"
	"time"

	"github.com/zoubingwu/basedeck/internal/connectors"
	"github.com/zoubingwu/basedeck/internal/model"
)

// Each query owns its cursor and accumulated matches.
// Browsing the tree never advances the search cursor or vice versa.
type catalogSearch struct {
	parents  []string
	matches  []quickItem
	seen     map[model.Entity]bool
	group    string
	root     int
	position model.Position
	started  bool
	cancel   context.CancelFunc
}

func (a *App) addMatch(s *catalogSearch, e model.Entity) {
	if s.seen[e] {
		return
	}
	s.seen[e] = true
	s.matches = append(s.matches, quickItem{s.group, e.Name, e.Namespace, "table", func() { a.activateEntity(e) }})
}

func (s *catalogSearch) stop() {
	if s.cancel != nil {
		s.cancel()
		s.cancel = nil
	}
}

func (a *App) localSearch(query string) *catalogSearch {
	if query == "" || a.connectionID == "" {
		return nil
	}
	s := &catalogSearch{seen: make(map[model.Entity]bool), group: "Objects"}
	if a.profile.Driver() == "redis" {
		s.group = "Keys"
	}
	for _, id := range a.roots {
		if a.nodes[id].Branch {
			s.parents = append(s.parents, id)
		}
	}
	redis := a.profile.Driver() == "redis"
	if _, ok := a.keyRows[query]; ok && len(s.parents) > 0 {
		a.addMatch(s, model.Entity{Namespace: a.nodes[s.parents[0]].Label, Name: query, Kind: "key"})
	}
	// Keep keystroke work bounded even after many Show more requests.
	budget := 2000
	needle := strings.ToLower(query)
	for _, id := range s.parents {
		for _, child := range a.children[id] {
			if budget == 0 || len(s.matches) >= 10 {
				return s
			}
			budget--
			if redis {
				name, ok := strings.CutPrefix(child, keyPrefix)
				if ok && name != query && strings.Contains(name, query) {
					a.addMatch(s, model.Entity{Namespace: a.nodes[id].Label, Name: name, Kind: "key"})
				}
			} else if e := a.nodes[child].Entity; e != nil && strings.Contains(strings.ToLower(e.Name), needle) {
				a.addMatch(s, *e)
			}
		}
	}
	return s
}

func (a *App) searchCatalog(q *quickAccess, s *catalogSearch) {
	ctx, cancel := context.WithTimeout(context.Background(), 12*time.Second)
	s.cancel = cancel
	profile, query := a.profile, q.query
	root, pos := s.root, s.position
	_, loaded := a.keyRows[query]
	exact := !loaded && !s.started && profile.Driver() == "redis"
	go func() {
		defer cancel()
		var found bool
		var key model.Entity
		var err error
		if exact {
			key, found, err = a.data.LookupRedisKey(ctx, profile, query)
		}
		var entities []model.Entity
		// A filtered SCAN can return zero hits and still have a continuation.
		for i := 0; i < 4 && !found && err == nil && root < len(s.parents) && len(entities) == 0; i++ {
			var page connectors.CatalogPage
			page, err = a.data.Browse(ctx, profile, connectors.CatalogRequest{Parent: s.parents[root], Search: query, Position: pos})
			for _, n := range page.Items {
				if n.Entity != nil && !s.seen[*n.Entity] {
					entities = append(entities, *n.Entity)
				}
			}
			pos = model.Position{Offset: page.NextOffset, Cursor: page.NextCursor}
			if !page.HasMore {
				root++
				pos = model.Position{}
			}
		}
		a.win.Update(func() {
			if a.quick != q || q.search != s {
				return
			}
			s.stop()
			if err != nil {
				a.showError(a.win, "Couldn’t search catalog", err)
				return
			}
			if found {
				a.closeQuickAccess()
				a.activateEntity(key)
				return
			}
			s.started, s.root, s.position = true, root, pos
			// Keep the former continuation row selected as it becomes the first new match.
			if len(entities) > 0 {
				q.selected = len(s.matches)
			}
			for _, e := range entities {
				a.addMatch(s, e)
			}
		})
	}()
}
