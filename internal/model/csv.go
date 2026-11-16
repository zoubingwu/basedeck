package model

import (
	"encoding/csv"
	"io"
)

// WriteCSV exports headers and verbatim strings; non-strings use Value's representation.
func (p Page) WriteCSV(out io.Writer) error {
	writer := csv.NewWriter(out)
	if err := writer.Write(p.Columns); err != nil {
		return err
	}
	for _, row := range p.Rows {
		values := make([]string, len(row))
		for i, value := range row {
			if text, ok := value.(string); ok {
				values[i] = text
			} else {
				values[i] = Value(value)
			}
		}
		if err := writer.Write(values); err != nil {
			return err
		}
	}
	writer.Flush()
	return writer.Error()
}
