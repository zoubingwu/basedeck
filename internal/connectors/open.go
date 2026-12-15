package connectors

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"fmt"
	"net/http"
	"slices"

	"github.com/zoubingwu/basedeck/internal/model"
)

// OpenCatalog checks a new login without borrowing a previous session or
// disturbing concurrent reads. Test Connection and the workspace both use it.
func (c sqlBackend) OpenCatalog(ctx context.Context) (CatalogPage, error) {
	roots, err := c.service.openSQLCatalog(ctx, c.profile)
	if err != nil {
		return CatalogPage{}, err
	}
	// Cloud login probes can include a pinned dataset outside the listing.
	if c.profile.Kind == "bigquery" || c.profile.Kind == "d1" {
		return CatalogPage{Items: roots}, nil
	}
	return offsetPage(roots, 0), nil
}

func (s *Service) openSQLCatalog(ctx context.Context, p model.Connection) ([]model.Node, error) {
	if model.Database(p.Kind).SupportsSSH() {
		h, err := s.database(ctx, p)
		if err != nil {
			return nil, err
		}
		// Reuse the transport (including an SSH tunnel), but authenticate a new SQL session.
		// Only the long-lived pool owns the connector and may close it.
		db := sql.OpenDB(struct{ driver.Connector }{h.connector})
		defer db.Close()
		page, err := queryDB(ctx, db, catalogSQL(p.Kind, rootSQL(p.Kind), 0))
		roots, err := rootNodes(p.Kind, page, err)
		if err == nil && len(roots) == 0 {
			return nil, errors.New("No databases or schemas are visible to this connection. Check the database name and catalog permissions.")
		}
		return roots, err
	}
	probe := NewWithClient(s.client)
	defer probe.Close()
	roots, err := probe.catalogWindow(ctx, p, CatalogRequest{})
	if err != nil {
		return nil, err
	}
	switch p.Kind {
	case "bigquery":
		if dataset := p.String("defaultDataset"); dataset != "" {
			if err := probe.checkDataset(ctx, p, dataset); err != nil {
				return nil, err
			}
			id := nodeID(dataset)
			if !slices.ContainsFunc(roots, func(n model.Node) bool { return n.ID == id }) {
				roots = append(roots, model.Node{ID: id, Label: dataset, Branch: true})
			}
			return roots, nil
		}
		if len(roots) == 0 {
			return nil, fmt.Errorf("No BigQuery datasets are visible in project %q. Check the project ID and the service account’s dataset access, or specify a default dataset.", p.String("projectId"))
		}
		err = checkBrowsableRoot(roots, func(root model.Node) error { return probe.checkDataset(ctx, p, root.Label) })
	case "d1":
		if len(roots) == 0 {
			return nil, errors.New("No D1 databases are visible. Check the account, database ID, and API token permissions.")
		}
		err = checkBrowsableRoot(roots, func(root model.Node) error {
			namespace, err := decodeNode(root.ID)
			if err != nil {
				return err
			}
			scoped := p
			scoped.Options = cloneOptions(p.Options)
			scoped.Options["_namespace"] = namespace
			if _, err := probe.d1Query(ctx, scoped, "SELECT name FROM sqlite_master LIMIT 1"); err != nil {
				return fmt.Errorf("Cannot browse D1 database %q: %w", root.Label, err)
			}
			return nil
		})
	}
	if err != nil {
		return nil, err
	}
	return roots, nil
}

func (s *Service) checkDataset(ctx context.Context, p model.Connection, dataset string) error {
	var result struct{}
	if err := s.request(ctx, p, http.MethodGet, bqBase(p)+"/datasets/"+esc(dataset)+"/tables?maxResults=1", nil, &result); err != nil {
		return fmt.Errorf("Cannot list tables in BigQuery dataset %q: %w", dataset, err)
	}
	return nil
}

// A listed resource may be inaccessible while another one can be browsed.
func checkBrowsableRoot(roots []model.Node, check func(model.Node) error) error {
	var first error
	for _, root := range roots {
		err := check(root)
		if err == nil {
			return nil
		}
		var api *cloudAPIError
		if !errors.As(err, &api) || (api.status != http.StatusForbidden && api.status != http.StatusNotFound) {
			return err
		}
		if first == nil {
			first = err
		}
	}
	return first
}
