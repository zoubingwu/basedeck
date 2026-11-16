package connectors

import "fmt"

type bqRow struct {
	F []struct {
		V any `json:"v"`
	} `json:"f"`
}

func decodeBQRow(row bqRow, fields []bqField) ([]any, error) {
	if len(row.F) != len(fields) {
		return nil, fmt.Errorf("BigQuery row has %d cells for %d fields", len(row.F), len(fields))
	}
	values := make([]any, len(fields))
	for i, field := range fields {
		value, err := decodeBQValue(row.F[i].V, field)
		if err != nil {
			return nil, err
		}
		values[i] = value
	}
	return values, nil
}

func decodeBQValue(value any, field bqField) (any, error) {
	if value == nil {
		return nil, nil
	}
	if field.Mode == "REPEATED" {
		items, ok := value.([]any)
		if !ok {
			return nil, fmt.Errorf("invalid BigQuery array for field %q", field.Name)
		}
		field.Mode = "NULLABLE"
		values := make([]any, len(items))
		for i, item := range items {
			decoded, err := decodeBQCell(item, field)
			if err != nil {
				return nil, err
			}
			values[i] = decoded
		}
		return values, nil
	}
	if field.Type != "RECORD" && field.Type != "STRUCT" {
		// Keep scalar strings to preserve INT64/NUMERIC precision.
		return value, nil
	}
	record, ok := value.(map[string]any)
	if !ok {
		return nil, fmt.Errorf("invalid BigQuery record for field %q", field.Name)
	}
	cells, ok := record["f"].([]any)
	if !ok || len(cells) != len(field.Fields) {
		return nil, fmt.Errorf("BigQuery record does not match schema for field %q", field.Name)
	}
	values := map[string]any{}
	for i, child := range field.Fields {
		decoded, err := decodeBQCell(cells[i], child)
		if err != nil {
			return nil, err
		}
		values[child.Name] = decoded
	}
	return values, nil
}

func decodeBQCell(value any, field bqField) (any, error) {
	cell, ok := value.(map[string]any)
	if !ok {
		return nil, fmt.Errorf("invalid BigQuery cell for field %q", field.Name)
	}
	return decodeBQValue(cell["v"], field)
}
