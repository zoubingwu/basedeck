package connectors

import (
	"context"
	"encoding/base64"
	"errors"
	"path/filepath"
	"sync"
	"unsafe"

	"github.com/ebitengine/purego"
	"github.com/zoubingwu/basedeck/internal/model"
)

// Layouts from the DuckDB C API. Keep the result opaque and always release
// strings, blobs and results through the library that allocated them.
type duckResult [6]uintptr
type duckBytes struct {
	data unsafe.Pointer
	size uint64
}

type duckAPI struct {
	createConfig  func(*uintptr) int32
	setConfig     func(uintptr, string, string) int32
	destroyConfig func(*uintptr)
	open          func(string, *uintptr, uintptr, uintptr) int32
	close         func(*uintptr)
	connect       func(uintptr, *uintptr) int32
	disconnect    func(*uintptr)
	interrupt     func(uintptr)
	query         func(uintptr, string, *duckResult) int32
	resultError   func(*duckResult) string
	destroyResult func(*duckResult)
	columnName    func(*duckResult, uint64) string
	columnType    func(*duckResult, uint64) int32
	columnCount   func(*duckResult) uint64
	rowCount      func(*duckResult) uint64
	isNull        func(*duckResult, uint64, uint64) bool
	valueString   func(*duckResult, uint64, uint64) duckBytes
	valueBlob     func(*duckResult, uint64, uint64) duckBytes
	free          func(unsafe.Pointer)
}

var duckLibraries sync.Map

func loadDuckDB(path string) *duckAPI {
	if !localFile(path) {
		return nil
	}
	if cached, ok := duckLibraries.Load(path); ok {
		return cached.(*duckAPI)
	}
	a := new(duckAPI)
	funcs := map[string]any{
		"create_config": &a.createConfig, "set_config": &a.setConfig, "destroy_config": &a.destroyConfig,
		"open_ext": &a.open, "close": &a.close, "connect": &a.connect, "disconnect": &a.disconnect,
		"interrupt": &a.interrupt, "query": &a.query, "result_error": &a.resultError, "destroy_result": &a.destroyResult,
		"column_name": &a.columnName, "column_type": &a.columnType, "column_count": &a.columnCount,
		"row_count": &a.rowCount, "value_is_null": &a.isNull, "value_string": &a.valueString, "value_blob": &a.valueBlob, "free": &a.free,
	}
	symbols := make([]string, 0, len(funcs))
	for name := range funcs {
		symbols = append(symbols, "duckdb_"+name)
	}
	h := loadLibrary(path, symbols...)
	if h == 0 {
		return nil
	}
	for name, fn := range funcs {
		purego.RegisterLibFunc(fn, h, "duckdb_"+name)
	}
	duckLibraries.Store(path, a)
	return a
}

func duckQuery(ctx context.Context, p model.Connection, statement string, limit int) (model.Page, error) {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	api, cli, err := duckClient(ctx)
	if err != nil {
		return model.Page{}, err
	}
	path, err := filepath.Abs(expandHome(p.String("filePath")))
	if err != nil || !localFile(path) {
		return model.Page{}, errors.New("choose an existing DuckDB database file")
	}
	b := &pageBuffer{Page: model.Page{Rows: [][]any{}}, limit: limit}
	if api != nil {
		err = api.read(ctx, path, statement, b)
	} else {
		err = duckCLIRead(ctx, cli, path, statement, b)
	}
	if ctx.Err() != nil {
		return model.Page{}, ctx.Err()
	}
	return b.Page, err
}

func (a *duckAPI) read(ctx context.Context, path, statement string, b *pageBuffer) error {
	var cfg, db, conn uintptr
	defer a.destroyConfig(&cfg)
	if a.createConfig(&cfg) != 0 {
		return errors.New("could not initialize DuckDB")
	}
	for key, value := range map[string]string{
		"access_mode": "read_only", "enable_external_access": "false",
		"autoload_known_extensions": "false", "autoinstall_known_extensions": "false",
		"memory_limit": "256MB", "threads": "2",
	} {
		if a.setConfig(cfg, key, value) != 0 {
			return errors.New("unsupported DuckDB client setting: " + key)
		}
	}
	if a.open(path, &db, cfg, 0) != 0 {
		return errors.New("could not open the DuckDB file read-only. Check its format, version and locks")
	}
	defer a.close(&db)
	if a.connect(db, &conn) != 0 {
		return errors.New("could not connect to DuckDB")
	}
	defer a.disconnect(&conn)
	done := make(chan struct{})
	stop := context.AfterFunc(ctx, func() { a.interrupt(conn); close(done) })
	defer func() {
		if !stop() {
			<-done
		}
	}()
	if err := ctx.Err(); err != nil {
		return err
	}
	var res duckResult
	defer a.destroyResult(&res)
	if a.query(conn, statement, &res) != 0 {
		return errors.New(a.resultError(&res))
	}
	n := a.columnCount(&res)
	blobs := make([]bool, n)
	for col := range n {
		b.Columns = append(b.Columns, a.columnName(&res, col))
		blobs[col] = a.columnType(&res, col) == 18 // DUCKDB_TYPE_BLOB
	}
	for i := range a.rowCount(&res) {
		if err := ctx.Err(); err != nil {
			return err
		}
		if len(b.Rows) == b.limit {
			b.HasMore = true
			break
		}
		row := make([]any, n)
		for col, blob := range blobs {
			if a.isNull(&res, uint64(col), i) {
				continue
			}
			get := a.valueString
			if blob {
				get = a.valueBlob
			}
			v := get(&res, uint64(col), i)
			if v.size > MaxBytes {
				a.free(v.data)
				b.Truncated, b.HasMore, b.NextOffset = true, true, max(1, len(b.Rows))
				return nil
			}
			data := unsafe.Slice((*byte)(v.data), v.size)
			if blob {
				row[col] = "base64:" + base64.StdEncoding.EncodeToString(data)
			} else {
				row[col] = string(data)
			}
			a.free(v.data)
		}
		if !b.addRow(row) {
			break
		}
	}
	return nil
}
