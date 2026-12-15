package connectors

import (
	"errors"
	"strings"

	"github.com/zoubingwu/basedeck/internal/model"
)

func requireRoot(r CatalogRequest) error {
	if !r.First() || r.Search != "" {
		return errors.New("select a catalog branch before searching or paging")
	}
	return nil
}

func catalogRoot(name string) CatalogPage {
	return CatalogPage{Items: []model.Node{{ID: nodeID(name), Label: name, Branch: true}}}
}

func leaf(namespace, name, kind string) model.Node {
	e := &model.Entity{Namespace: namespace, Name: name, Kind: kind}
	return model.Node{ID: nodeID(namespace) + "/" + nodeID(name), Label: name, Entity: e}
}

func validSegment(s string) bool {
	return s != "" && s != "." && s != ".." && !strings.ContainsAny(s, "/\x00")
}

func documentPage(limit int) pageBuffer {
	return pageBuffer{Page: model.Page{Columns: []string{"ID", "Document"}, Rows: [][]any{}}, limit: limit}
}
