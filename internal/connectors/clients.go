package connectors

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"sync"

	"github.com/zoubingwu/basedeck/internal/model"
)

var (
	errDuckDB = errors.New("Install the DuckDB CLI or shared library, then reopen this connection.")
	errOracle = errors.New("Install Oracle Instant Client Basic or Basic Light, then reopen this connection.")
)

// A saved profile stays editable even if its local client was removed.
func ConnectionTypes(ctx context.Context, saved string) []model.DatabaseType {
	types := make([]model.DatabaseType, 0, len(model.Databases))
	for _, db := range model.Databases {
		if db.Kind == saved || ClientError(ctx, db.Kind) == nil {
			types = append(types, db)
		}
	}
	return types
}

func ClientError(ctx context.Context, kind string) error {
	switch kind {
	case "duckdb":
		_, _, err := duckClient(ctx)
		return err
	case "oracle":
		if oracleDirectory() == "" {
			return errOracle
		}
	}
	return nil
}

func localFile(path string) bool {
	if !filepath.IsAbs(path) {
		return false
	}
	info, err := os.Stat(path)
	return err == nil && info.Mode().IsRegular()
}

func clientDirs() []string {
	switch runtime.GOOS {
	case "windows":
		return filepath.SplitList(os.Getenv("PATH"))
	case "darwin":
		return append(filepath.SplitList(os.Getenv("DYLD_LIBRARY_PATH")), "/opt/homebrew/lib", "/usr/local/lib")
	default:
		return append(filepath.SplitList(os.Getenv("LD_LIBRARY_PATH")), "/usr/local/lib", "/usr/lib", "/usr/lib64", "/usr/lib/aarch64-linux-gnu", "/usr/lib/x86_64-linux-gnu")
	}
}

func matchingDirs(pattern string) []string {
	dirs, _ := filepath.Glob(pattern)
	slices.Reverse(dirs)
	return dirs
}

// Keep successful loads alive while any driver may still use native symbols.
var libraries = struct {
	sync.Mutex
	handles map[string]uintptr
}{handles: make(map[string]uintptr)}

func loadLibrary(path string, symbols ...string) uintptr {
	if !localFile(path) {
		return 0
	}
	libraries.Lock()
	defer libraries.Unlock()
	h := libraries.handles[path]
	if h == 0 {
		var err error
		h, err = openLibrary(path)
		if err != nil {
			return 0
		}
	}
	for _, name := range symbols {
		if _, err := librarySymbol(h, name); err != nil {
			if libraries.handles[path] == 0 {
				closeLibrary(h)
			}
			return 0
		}
	}
	libraries.handles[path] = h
	return h
}

func oracleDirectory() string {
	file := "libclntsh.so"
	switch runtime.GOOS {
	case "darwin":
		file = "libclntsh.dylib"
	case "windows":
		file = "oci.dll"
	}
	dirs := clientDirs()
	if dir := os.Getenv("BASEDECK_ORACLE_LIB_DIR"); dir != "" {
		dirs = []string{dir}
	} else {
		if home := os.Getenv("ORACLE_HOME"); filepath.IsAbs(home) {
			dirs = append(dirs, filepath.Join(home, "lib"), filepath.Join(home, "bin"))
		}
		for _, glob := range []string{"/opt/oracle/instantclient*", "/usr/local/instantclient*", "/usr/lib/oracle/*/client64/lib"} {
			dirs = append(dirs, matchingDirs(glob)...)
		}
	}
	for _, dir := range dirs {
		if loadLibrary(filepath.Join(dir, file), "OCIClientVersion", "OCIEnvNlsCreate", "OCIServerAttach") != 0 {
			return dir
		}
	}
	return ""
}

func duckClient(ctx context.Context) (*duckAPI, string, error) {
	lib, cli := os.Getenv("BASEDECK_DUCKDB_LIBRARY"), os.Getenv("BASEDECK_DUCKDB_CLI")
	if lib != "" || cli != "" {
		if api := loadDuckDB(lib); api != nil {
			return api, "", nil
		}
		if validDuckCLI(ctx, cli) {
			return nil, cli, nil
		}
		return nil, "", errDuckDB
	}
	file, bin := "libduckdb.so", "duckdb"
	switch runtime.GOOS {
	case "darwin":
		file = "libduckdb.dylib"
	case "windows":
		file, bin = "duckdb.dll", "duckdb.exe"
	}
	home, _ := os.UserHomeDir()
	dirs := clientDirs()
	if home != "" {
		dirs = append(dirs, matchingDirs(filepath.Join(home, ".duckdb", "lib", "*", "release_*"))...)
		dirs = append(dirs, filepath.Join(home, ".local", "lib"))
	}
	for _, dir := range dirs {
		if api := loadDuckDB(filepath.Join(dir, file)); api != nil {
			return api, "", nil
		}
	}
	path, _ := exec.LookPath(bin)
	candidates := []string{
		path, filepath.Join(home, ".duckdb", "cli", "latest", bin), filepath.Join(home, ".local", "bin", bin),
		"/opt/homebrew/bin/duckdb", "/usr/local/bin/duckdb", "/usr/bin/duckdb",
	}
	for _, path := range candidates {
		if validDuckCLI(ctx, path) {
			return nil, path, nil
		}
	}
	return nil, "", errDuckDB
}
