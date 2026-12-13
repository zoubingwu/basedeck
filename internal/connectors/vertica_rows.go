package connectors

import (
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5/pgproto3"
	"github.com/vertica/vertica-sql-go/common"
	"github.com/vertica/vertica-sql-go/msgs"
)

var errVerticaDescription = errors.New("invalid Vertica result description")

// The driver's description decoder allocates from the two leading counts
// and assumes complete strings and valid user-defined type indexes.
func verticaDescription(tag byte, body []byte) (msg msgs.BackEndMsg, err error) {
	if tag == 't' && len(body) == 2 && binary.BigEndian.Uint16(body) == 0 {
		return &msgs.BEParameterDescMsg{}, nil
	}
	if (tag != 'T' && tag != 't') || len(body) < 6 {
		return nil, errVerticaDescription
	}
	fields := int(binary.BigEndian.Uint16(body))
	types := int(binary.BigEndian.Uint32(body[2:]))
	if fields > 32767 || fields*11+types*5 > len(body)-6 {
		return nil, errVerticaDescription
	}
	defer func() {
		if recover() != nil {
			msg, err = nil, errVerticaDescription
		}
	}()
	return msgs.CreateBackEndMsg(tag, body)
}

func (s *verticaSession) readRows(desc *msgs.BERowDescMsg, page *pageBuffer) error {
	var data pgproto3.DataRow
	for {
		if page.Columns == nil {
			for _, col := range desc.Columns {
				page.Columns = append(page.Columns, col.FieldName)
			}
		}
		tag, body, err := s.receive()
		if errors.Is(err, errVerticaLargeRow) {
			page.markTruncated()
			return nil
		}
		if err != nil {
			return err
		}
		switch tag {
		case 'C', 's':
			return nil
		case 'T':
			// Some servers send an updated description at execute time.
			msg, err := verticaDescription(tag, body)
			if err != nil || len(page.Rows) != 0 {
				return errVerticaDescription
			}
			desc = msg.(*msgs.BERowDescMsg)
			page.Columns = nil
		case 'D':
			// Stop even if the server ignores the portal row limit.
			if len(page.Rows) == page.limit {
				page.HasMore = true
				return nil
			}
			row, err := verticaRow(&data, body, desc.Columns)
			if err != nil {
				return err
			}
			if !page.addRow(row) {
				return nil
			}
		default:
			return fmt.Errorf("unexpected Vertica result message %q", tag)
		}
	}
}

// Vertica shares the DataRow layout with PostgreSQL but uses different type IDs.
func verticaRow(data *pgproto3.DataRow, body []byte, cols []*msgs.BERowDescColumnDef) ([]any, error) {
	if err := data.Decode(body); err != nil || len(data.Values) != len(cols) {
		return nil, errors.New("invalid Vertica data row")
	}
	row := make([]any, len(cols))
	for i, raw := range data.Values {
		if raw == nil {
			continue
		}
		switch cols[i].DataTypeOID {
		case common.ColTypeBoolean:
			row[i] = string(raw) == "t"
		case common.ColTypeFloat64:
			f, err := strconv.ParseFloat(string(raw), 64)
			if err != nil {
				return nil, err
			}
			row[i] = sqlValue(f, "FLOAT")
		case common.ColTypeBinary, common.ColTypeVarBinary, common.ColTypeLongVarBinary:
			v, err := verticaBinary(string(raw))
			if err != nil {
				return nil, err
			}
			row[i] = v
		default:
			// Keep text-format INT and NUMERIC values exact.
			row[i] = string(raw)
		}
	}
	return row, nil
}

// Vertica's text protocol represents binary data with octal escapes.
func verticaBinary(value string) (string, error) {
	data := make([]byte, 0, len(value))
	for {
		i := strings.IndexByte(value, '\\')
		if i < 0 {
			data = append(data, value...)
			break
		}
		data = append(data, value[:i]...)
		ch, _, rest, err := strconv.UnquoteChar(value[i:], 0)
		if err != nil || ch > 255 {
			return "", errors.New("invalid Vertica binary value")
		}
		data = append(data, byte(ch))
		value = rest
	}
	return "base64:" + base64.StdEncoding.EncodeToString(data), nil
}
