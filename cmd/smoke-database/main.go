// Command smoke-database verifies a real connector without modifying its database.
package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"time"

	"github.com/zoubingwu/basedeck/internal/connectors"
	"github.com/zoubingwu/basedeck/internal/model"
)

func main() {
	file := flag.String("connection", "", "Path to a disposable connection profile JSON")
	namespace := flag.String("namespace", "", "Namespace to inspect")
	name := flag.String("table", "", "Existing fixture table")
	query := flag.String("query", "", "Optional fixture SELECT returning at least three rows")
	flag.Parse()
	if err := run(*file, *namespace, *name, *query); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
func run(file, namespace, name, query string) error {
	b, err := os.ReadFile(file)
	if err != nil {
		return err
	}
	var p model.Connection
	if err := json.Unmarshal(b, &p); err != nil {
		return err
	}
	service := connectors.New()
	defer service.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if p.Kind == "postgres" {
		// Distinct bind parameters in these two expressions break PostgreSQL GROUP BY.
		const grouped = "WITH sample(region) AS (SELECT NULL) SELECT COALESCE(region, 'unknown'), COUNT(*) FROM sample GROUP BY COALESCE(region, 'unknown')"
		result, err := service.Query(ctx, p, grouped, "", 1)
		if err != nil {
			return fmt.Errorf("grouped expression: %w", err)
		}
		if len(result.Rows) != 1 || result.Rows[0][0] != "unknown" || result.Truncated {
			return fmt.Errorf("unexpected grouped expression result")
		}
	}
	roots, err := service.OpenCatalog(ctx, p)
	if err != nil {
		return err
	}
	for _, root := range roots.Items {
		if root.Label != namespace {
			continue
		}
		nodesPage, err := service.Browse(ctx, p, connectors.CatalogRequest{Parent: root.ID})
		nodes := nodesPage.Items
		if err != nil {
			return err
		}
		for _, node := range nodes {
			if node.Entity != nil && node.Entity.Name == name {
				return verifyTable(ctx, service, p, *node.Entity, query)
			}
		}
	}
	return fmt.Errorf("fixture table not discovered")
}

func verifyTable(ctx context.Context, service *connectors.Service, p model.Connection, entity model.Entity, query string) error {
	schema, err := service.Inspect(ctx, p, entity)
	if err != nil {
		return err
	}
	if len(schema.Fields) == 0 {
		return fmt.Errorf("empty schema")
	}
	if schema.Warning != "" {
		return fmt.Errorf("%s", schema.Warning)
	}
	page, err := service.Read(ctx, p, connectors.ReadRequest{Entity: entity, Limit: 2})
	if err != nil {
		return err
	}
	if len(page.Rows) != 2 || !page.HasMore {
		return fmt.Errorf("pagination fixture must have at least 3 rows")
	}
	if page.NextOffset != 2 || page.Truncated {
		return fmt.Errorf("unexpected first page boundary")
	}
	next, err := service.Read(ctx, p, connectors.ReadRequest{Entity: entity, Limit: 2, Position: model.Position{Offset: page.NextOffset}})
	if err != nil {
		return err
	}
	if next.Offset != 2 || len(next.Rows) == 0 || next.NextOffset != 2+len(next.Rows) {
		return fmt.Errorf("invalid second page")
	}
	if query != "" {
		scope := ""
		if p.Kind == "d1" {
			scope = entity.Namespace
		}
		result, err := service.Query(ctx, p, query, scope, 2)
		if err != nil {
			return fmt.Errorf("analytical SELECT: %w", err)
		}
		if len(result.Columns) == 0 || len(result.Rows) != 2 || !result.Truncated {
			return fmt.Errorf("expected two query rows and truncation")
		}
		fmt.Printf("PASS: %s bounded analytical SELECT\n", p.Kind)
	}
	fmt.Printf("PASS: %s catalog/schema/keys/preview (%d fields, %d indexes, %d relations)\n", p.Kind, len(schema.Fields), len(schema.Indexes), len(schema.ForeignKeys))
	return nil
}
