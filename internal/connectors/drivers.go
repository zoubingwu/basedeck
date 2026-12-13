package connectors

import (
	"crypto/tls"
	"database/sql"
	"database/sql/driver"
	"errors"
	"net"
	"net/url"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/go-sql-driver/mysql"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/stdlib"
	mssql "github.com/microsoft/go-mssqldb"
	oracle "github.com/sijms/go-ora/v2"
	_ "github.com/vertica/vertica-sql-go"
	"github.com/vertica/vertica-sql-go/logger"
	"github.com/zoubingwu/basedeck/internal/model"
)

func init() {
	// Vertica's default logger writes to the MCP stdio transport.
	logger.SetLogLevel(logger.NONE)
}

func databasePort(p model.Connection) int {
	return p.Int("port", model.Database(p.Kind).Port)
}

func databaseAddress(p model.Connection) string {
	return net.JoinHostPort(p.String("host"), strconv.Itoa(databasePort(p)))
}

func sqlConnector(p model.Connection, server string) (driver.Connector, error) {
	address := databaseAddress(p)
	user, password, name := p.String("user"), p.String("password"), p.String("dbName")
	u := url.URL{Scheme: p.Driver(), Host: address, User: url.UserPassword(user, password)}
	params := url.Values{}
	switch p.Driver() {
	case "mysql":
		cfg := mysql.NewConfig()
		cfg.Net = "tcp"
		cfg.Addr = address
		cfg.User = user
		cfg.Passwd = password
		cfg.DBName = name
		cfg.Timeout = 15 * time.Second
		cfg.ReadTimeout = 30 * time.Second
		cfg.WriteTimeout = 15 * time.Second
		cfg.MultiStatements = false
		// Some MySQL wire implementations do not implement COM_STMT_PREPARE.
		cfg.InterpolateParams = p.Kind == "doris" || p.Kind == "starrocks" || p.Kind == "singlestore"
		if p.Bool("useTLS") {
			cfg.TLS = &tls.Config{ServerName: server, MinVersion: tls.VersionTLS12}
		}
		return mysql.NewConnector(cfg)
	case "postgres":
		if name == "" {
			switch p.Kind {
			case "cockroachdb":
				name = "defaultdb"
			case "redshift":
				name = "dev"
			case "yugabytedb":
				name = "yugabyte"
			default:
				name = "postgres"
			}
		}
		u.Path = "/" + name
		params.Set("sslmode", "disable")
		if p.Bool("useTLS") {
			params.Set("sslmode", "verify-full")
		}
		params.Set("connect_timeout", "15")
		u.RawQuery = params.Encode()
		cfg, err := pgx.ParseConfig(u.String())
		if err != nil {
			return nil, errors.New("invalid PostgreSQL connection settings")
		}
		if cfg.TLSConfig != nil {
			cfg.TLSConfig.ServerName = server
		}
		if p.Kind == "redshift" || p.Kind == "greenplum" {
			cfg.DefaultQueryExecMode = pgx.QueryExecModeExec
		}
		return stdlib.GetConnector(*cfg), nil
	case "sqlserver":
		params.Set("database", name)
		params.Set("dial timeout", "15")
		params.Set("encrypt", "disable")
		if p.Bool("useTLS") {
			params.Set("encrypt", "true")
			params.Set("hostNameInCertificate", server)
		}
		u.RawQuery = params.Encode()
		connector, err := mssql.NewConnector(u.String())
		if err != nil {
			return nil, errors.New("invalid SQL Server connection settings")
		}
		return connector, nil
	case "oracle":
		if name == "" {
			return nil, errors.New("Oracle service name is required")
		}
		u.Path = "/" + name
		params.Set("CONNECTION TIMEOUT", "15")
		if p.Bool("useTLS") {
			params.Set("SSL", "true")
			params.Set("SSL VERIFY", "true")
		}
		u.RawQuery = params.Encode()
		connector := oracle.NewConnector(u.String()).(*oracle.OracleConnector)
		if p.Bool("useTLS") {
			connector.WithTLSConfig(&tls.Config{ServerName: server, MinVersion: tls.VersionTLS12})
		}
		return connector, nil
	default:
		return nil, errors.New("unsupported SQL driver")
	}
}

func openVertica(p model.Connection) (*sql.DB, error) {
	mode := "none"
	if p.Bool("useTLS") {
		mode = "server-strict"
	}
	u := url.URL{Scheme: "vertica", Host: databaseAddress(p), User: url.UserPassword(p.String("user"), p.String("password")), Path: "/" + p.String("dbName"), RawQuery: "tlsmode=" + mode + "&use_prepared_statements=1"}
	return sql.Open("vertica", u.String())
}

func openDuckDB(p model.Connection) (*sql.DB, error) {
	path := p.String("filePath")
	if path == "" || strings.ContainsAny(path, "?#\x00") {
		return nil, errors.New("choose a DuckDB file without ? or # in its path")
	}
	path, err := filepath.Abs(expandHome(path))
	if err != nil {
		return nil, err
	}
	// DuckDB interprets strings as paths in FROM. Disable external files,
	// network access and extension autoloading even in stored views.
	return sql.Open("duckdb", filepath.ToSlash(path)+"?access_mode=read_only&enable_external_access=false&autoinstall_known_extensions=false&autoload_known_extensions=false")
}
