package connectors

import (
	"encoding/json"
	"errors"

	"github.com/go-sql-driver/mysql"
	"github.com/jackc/pgx/v5/pgconn"
	mssql "github.com/microsoft/go-mssqldb"
	"github.com/sijms/go-ora/v2/network"
	"modernc.org/sqlite"
)

// QueryDiagnostic keeps the original database message separate from native
// diagnostics. Local validation and transport errors use the ordinary MCP path.
func QueryDiagnostic(err error) (message string, details any) {
	var pg *pgconn.PgError
	var my *mysql.MySQLError
	var sq *sqlite.Error
	var ms mssql.Error
	var ora *network.OracleError
	var cloud *providerError
	switch {
	case errors.As(err, &pg):
		return pg.Message, struct {
			SQLState string `json:"sqlstate"`
			Detail   string `json:"detail,omitempty"`
			Hint     string `json:"hint,omitempty"`
			Position int32  `json:"position,omitempty"`
			Where    string `json:"where,omitempty"`
		}{pg.Code, pg.Detail, pg.Hint, pg.Position, pg.Where}
	case errors.As(err, &my):
		fields := map[string]any{"number": my.Number}
		if my.SQLState != [5]byte{} {
			fields["sqlstate"] = string(my.SQLState[:])
		}
		return my.Message, fields
	case errors.As(err, &ms):
		return ms.Message, map[string]any{"number": ms.Number, "state": ms.State, "class": ms.Class, "line": ms.LineNo}
	case errors.As(err, &ora):
		return ora.Error(), map[string]int{"code": ora.ErrCode}
	case errors.As(err, &sq):
		return sq.Error(), map[string]int{"code": sq.Code()}
	case errors.As(err, &cloud):
		return cloud.message, cloud.diagnostics
	default:
		return "", nil
	}
}

type providerError struct {
	message     string
	diagnostics json.RawMessage
}

func (e *providerError) Error() string { return e.message }

// Only keep the provider's error object or list. The rest of the HTTP response
// may contain result rows or unrelated fields.
func decodeProviderError(raw json.RawMessage) *providerError {
	type diagnostic struct {
		Message string `json:"message"`
	}
	var primary diagnostic
	if json.Unmarshal(raw, &primary) != nil {
		var list []diagnostic
		if json.Unmarshal(raw, &list) != nil || len(list) == 0 {
			return nil
		}
		primary = list[0]
	}
	if primary.Message == "" {
		return nil
	}
	return &providerError{message: primary.Message, diagnostics: raw}
}
