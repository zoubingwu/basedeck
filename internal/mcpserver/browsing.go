package mcpserver

import (
	"fmt"

	"github.com/zoubingwu/basedeck/internal/model"
)

type connectionDetails struct {
	connectionInfo
	Guidance string `json:"guidance" jsonschema:"Connector-specific instructions for browsing, paging and interpreting results."`
}

func guidance(mode, driver string) string {
	switch mode {
	case "object":
		return "Browse the configured bucket and prefix. Expand folders by their branch id. Search matches case-sensitive key substrings recursively and may return empty pages. Inspect for size, type and ETag. Read fixed 256 KiB ranges using byte offsets regardless of limit. Each chunk specifies utf-8 or base64 encoding. Requests can incur charges."
	case "document":
		if driver == "firestore" {
			return "Browse top-level collections in the configured database. Use cursors. Documents preserve Firestore typed fields and their document IDs. Reads can incur charges."
		}
		return "Browse collections in the configured MongoDB database. Inspect for index names. Read documents in _id order with offsets. Values use MongoDB Extended JSON."
	case "keyValue":
		if driver == "dynamodb" {
			return "Browse tables in the configured AWS region. Inspect for partition and sort keys. Read scans items in no guaranteed order and can incur charges. Pass nextCursor unchanged. Each entry contains primary key values followed by the complete item in DynamoDB JSON."
		}
		return "Redis and Valkey are read-only. Use the database branch id as parent. Use exactName for a known key or case-sensitive search for a substring. Scans can repeat keys or return empty pages. Inspect for type, length and TTL. Entries follow the labels in fields. Strings use fixed 256 KiB ranges with byte offsets regardless of limit. Lists and sorted sets use offsets. Hashes, sets and streams use cursors. Binary values and names use base64: encoding, including literal names with that prefix."
	case "relational":
		text := "Browse namespaces for tables and views. Search is a case-insensitive literal substring. Inspect fields, indexes and foreign keys before writing SQL. Use offsets for catalog and row pages."
		switch driver {
		case "d1":
			text += " For query_sql pass the entity namespace (accountId:databaseId) unless the database is pinned."
		case "bigquery":
			text += " Qualify tables with the dataset or a backtick-quoted project.dataset.table path. Queries have a 1 GB billed-byte ceiling."
		case "athena", "snowflake":
			text += " Queries may incur warehouse charges even for small result sets."
		}
		return text
	default:
		return "Unsupported connection type."
	}
}

type inspection struct {
	BrowseMode string            `json:"browseMode"`
	Entity     model.Entity      `json:"entity"`
	Warning    string            `json:"warning,omitempty"`
	Object     map[string]string `json:"object,omitempty"`
	Document   map[string]string `json:"document,omitempty"`
	Relational *model.Schema     `json:"relational,omitempty"`
	KeyValue   map[string]string `json:"keyValue,omitempty" jsonschema:"Key properties such as type, size and expiry."`
}

func inspectResult(mode string, info model.EntityInfo) (inspection, error) {
	out := inspection{BrowseMode: mode, Entity: info.Entity, Warning: info.Warning}
	switch mode {
	case "relational":
		out.Relational = info.Schema
	case "document":
		out.Document = info.Properties
	case "object":
		out.Object = info.Properties
	case "keyValue":
		out.KeyValue = info.Properties
	default:
		return inspection{}, fmt.Errorf("unsupported inspection mode %q", mode)
	}
	return out, nil
}

type rowData struct {
	Columns []string `json:"columns"`
	Rows    [][]any  `json:"rows"`
}

type keyData struct {
	Fields  []string `json:"fields" jsonschema:"Labels for the values in each entry, in order."`
	Entries [][]any  `json:"entries"`
}

type document struct {
	ID     string `json:"id"`
	Fields any    `json:"fields"`
}

type objectChunk struct {
	Encoding string `json:"encoding"`
	Content  string `json:"content"`
}

type preview struct {
	Object     *objectChunk `json:"object,omitempty"`
	Document   []document   `json:"document,omitzero"`
	BrowseMode string       `json:"browseMode"`
	Relational *rowData     `json:"relational,omitempty"`
	KeyValue   *keyData     `json:"keyValue,omitempty"`
	HasMore    bool         `json:"hasMore"`
	NextCursor string       `json:"nextCursor,omitempty"`
	Offset     int          `json:"offset"`
	NextOffset int          `json:"nextOffset"`
	Truncated  bool         `json:"truncated,omitempty"`
}

func previewResult(mode string, page model.Page) (preview, error) {
	out := preview{
		BrowseMode: mode, HasMore: page.HasMore, Truncated: page.Truncated,
		Offset: page.Offset, NextOffset: page.NextOffset, NextCursor: page.NextCursor,
	}
	switch mode {
	case "relational":
		out.Relational = &rowData{page.Columns, page.Rows}
	case "object":
		out.Object = &objectChunk{Encoding: "utf-8"}
		if len(page.Rows) > 0 {
			out.Object.Encoding = page.Rows[0][0].(string)
			out.Object.Content = page.Rows[0][1].(string)
		}
	case "document":
		out.Document = make([]document, 0, len(page.Rows))
		for _, row := range page.Rows {
			out.Document = append(out.Document, document{ID: model.Value(row[0]), Fields: row[1]})
		}
	case "keyValue":
		out.KeyValue = &keyData{page.Columns, page.Rows}
	default:
		return preview{}, fmt.Errorf("unsupported preview mode %q", mode)
	}
	return out, nil
}
