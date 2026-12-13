package connectors

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"math"
	"math/big"
	"strings"
	"time"

	"github.com/godror/godror"
	"github.com/google/uuid"
	mssql "github.com/microsoft/go-mssqldb"
	"github.com/zoubingwu/basedeck/internal/model"
)

// A single output budget applies to streamed rows and multipart results.
type pageBuffer struct {
	model.Page
	limit, size int
}

func (b *pageBuffer) add(rows [][]any) bool {
	for _, row := range rows {
		if !b.addRow(row) {
			return false
		}
	}
	return true
}

func (b *pageBuffer) addRow(row []any) bool {
	if len(b.Rows) >= b.limit {
		b.HasMore = true
		return false
	}
	encoded, err := json.Marshal(row)
	b.size += len(encoded)
	if err != nil || b.size > MaxBytes {
		b.markTruncated()
		return false
	}
	b.Rows = append(b.Rows, row)
	b.NextOffset = len(b.Rows)
	return true
}

func (b *pageBuffer) markTruncated() {
	b.Truncated = true
	b.HasMore = true
	b.NextOffset = max(1, len(b.Rows))
}

func sqlValue(v any, typ string) any {
	switch x := v.(type) {
	case []byte:
		kind := strings.ToUpper(typ)
		switch {
		case kind == "UNIQUEIDENTIFIER":
			var id mssql.UniqueIdentifier
			if err := id.Scan(x); err == nil {
				return id.String()
			}
		case kind == "UUID" && len(x) == 16:
			return uuid.UUID(x).String()
		case strings.Contains(kind, "BLOB"), kind == "BINARY", kind == "VARBINARY", kind == "IMAGE", kind == "RAW", kind == "GEOMETRY":
			return "base64:" + base64.StdEncoding.EncodeToString(x)
		}
		return string(x)
	case int64, uint64, *big.Int, godror.Number:
		return fmt.Sprint(x)
	case float32:
		if math.IsNaN(float64(x)) || math.IsInf(float64(x), 0) {
			return fmt.Sprint(x)
		}
	case float64:
		if math.IsNaN(x) || math.IsInf(x, 0) {
			return fmt.Sprint(x)
		}
	case time.Time:
		return x.Format(time.RFC3339Nano)
	case []any:
		for i, value := range x {
			x[i] = sqlValue(value, "")
		}
	case map[string]any:
		for key, value := range x {
			x[key] = sqlValue(value, "")
		}
	}
	return v
}
