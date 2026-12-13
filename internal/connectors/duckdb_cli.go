package connectors

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

var duckExecutables sync.Map

// Drain the pipe even after the diagnostic or probe output reaches its limit.
type duckOutput struct{ strings.Builder }

func (w *duckOutput) Write(p []byte) (int, error) {
	w.Builder.Write(p[:min(len(p), 4096-w.Len())])
	return len(p), nil
}

func duckCommand(ctx context.Context, bin, path, query string) *exec.Cmd {
	args := []string{"-batch", "-bail", "-init", os.DevNull, "-safe", "-json"}
	if path != ":memory:" {
		args = append(args, "-readonly")
	}
	cmd := exec.CommandContext(ctx, bin, append(args, path)...)
	hideDuckWindow(cmd)
	cmd.Stdin = strings.NewReader(query + "\n")
	cmd.WaitDelay = time.Second
	return cmd
}

func validDuckCLI(ctx context.Context, bin string) bool {
	if !filepath.IsAbs(bin) {
		return false
	}
	if _, err := exec.LookPath(bin); err != nil {
		return false
	}
	info, err := os.Stat(bin)
	if err != nil || !info.Mode().IsRegular() {
		return false
	}
	if cached, ok := duckExecutables.Load(bin); ok {
		prev := cached.(os.FileInfo)
		if os.SameFile(prev, info) && prev.ModTime().Equal(info.ModTime()) {
			return true
		}
	}
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	const probe = "SELECT current_setting('enable_external_access') AS external_access"
	cmd := duckCommand(ctx, bin, ":memory:", probe)
	var out duckOutput
	cmd.Stdout = &out
	var rows []struct {
		External *bool `json:"external_access"`
	}
	if cmd.Run() != nil || json.Unmarshal([]byte(out.String()), &rows) != nil ||
		len(rows) != 1 || rows[0].External == nil || *rows[0].External {
		return false
	}
	duckExecutables.Store(bin, info)
	return true
}

func duckCLIRead(ctx context.Context, bin, path, query string, b *pageBuffer) error {
	if err := duckCLIQuery(ctx, bin, path, query, b); err != nil || len(b.Columns) > 0 || b.HasMore {
		return err
	}
	// CLI JSON has no headers when a SELECT matches no rows.
	header := &pageBuffer{limit: 10000}
	if err := duckCLIQuery(ctx, bin, path, "DESCRIBE "+query, header); err != nil {
		return err
	}
	if header.HasMore {
		return errors.New("DuckDB column metadata exceeds the safe response limit")
	}
	for _, row := range header.Rows {
		b.Columns = append(b.Columns, cell(row, 0))
	}
	return nil
}

func duckCLIQuery(ctx context.Context, bin, path, query string, b *pageBuffer) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	cmd := duckCommand(ctx, bin, path, query)
	out, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	var diag duckOutput
	cmd.Stderr = &diag
	if err = cmd.Start(); err != nil {
		return err
	}
	reader := &io.LimitedReader{R: out, N: 8 << 20}
	err = decodeDuckRows(reader, b)
	if err != nil || b.HasMore {
		cancel()
	}
	waitErr := cmd.Wait()
	if reader.N == 0 && !b.HasMore {
		return errors.New("DuckDB CLI response exceeds 8 MiB. Narrow the projection or add a LIMIT")
	}
	if waitErr != nil && !b.HasMore {
		if msg := strings.TrimSpace(diag.String()); msg != "" {
			return fmt.Errorf("DuckDB: %s", msg)
		}
		return waitErr
	}
	return err
}

// Read object fields in order. JSON maps would collapse duplicate column names
// and converting values through float64 would round large integers.
func decodeDuckRows(r io.Reader, b *pageBuffer) error {
	dec := json.NewDecoder(r)
	dec.UseNumber()
	tok, err := dec.Token()
	if err == io.EOF {
		// Older DuckDB versions print nothing when there are no rows.
		return nil
	}
	if err != nil || tok != json.Delim('[') {
		return errors.New("invalid DuckDB CLI result")
	}
	for dec.More() {
		if len(b.Rows) >= b.limit {
			b.HasMore = true
			return nil
		}
		if tok, err := dec.Token(); err != nil || tok != json.Delim('{') {
			return errors.New("invalid DuckDB CLI row")
		}
		var row []any
		for dec.More() {
			tok, err := dec.Token()
			if err != nil {
				return err
			}
			label, ok := tok.(string)
			if !ok {
				return errors.New("invalid DuckDB CLI column")
			}
			if len(b.Rows) == 0 {
				b.Columns = append(b.Columns, label)
			} else if len(row) >= len(b.Columns) || label != b.Columns[len(row)] {
				return errors.New("inconsistent DuckDB CLI columns")
			}
			var v any
			if err = dec.Decode(&v); err != nil {
				return err
			}
			if num, ok := v.(json.Number); ok {
				v = num.String()
			}
			row = append(row, v)
		}
		if tok, err := dec.Token(); err != nil || tok != json.Delim('}') || len(row) != len(b.Columns) {
			return errors.New("incomplete DuckDB CLI row")
		}
		if !b.addRow(row) {
			return nil
		}
	}
	if tok, err := dec.Token(); err != nil || tok != json.Delim(']') || dec.Decode(new(any)) != io.EOF {
		return errors.New("incomplete DuckDB CLI response")
	}
	return nil
}
