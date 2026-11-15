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
	flag.Parse()
	if err := run(*file, *namespace, *name); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
func run(file, namespace, name string) error {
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
	roots, err := service.Catalog(ctx, p, "")
	if err != nil {
		return err
	}
	found := false
	for _, root := range roots {
		if root.Label == namespace {
			nodes, err := service.Catalog(ctx, p, root.ID)
			if err != nil {
				return err
			}
			for _, node := range nodes {
				if node.Entity != nil && node.Entity.Name == name {
					schema, err := service.Schema(ctx, p, *node.Entity)
					if err != nil {
						return err
					}
					if len(schema.Fields) == 0 {
						return fmt.Errorf("empty schema")
					}
					if schema.Warning != "" {
						return fmt.Errorf("%s", schema.Warning)
					}
					page, err := service.Read(ctx, p, *node.Entity, 2, 0)
					if err != nil {
						return err
					}
					if len(page.Rows) != 2 || !page.HasMore {
						return fmt.Errorf("pagination fixture must have at least 3 rows")
					}
					fmt.Printf("PASS: %s catalog/schema/keys/preview (%d fields, %d indexes, %d relations)\n", p.Kind, len(schema.Fields), len(schema.Indexes), len(schema.ForeignKeys))
					found = true
				}
			}
		}
	}
	if !found {
		return fmt.Errorf("fixture table not discovered")
	}
	return nil
}
