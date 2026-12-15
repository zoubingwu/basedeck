package model

// DatabaseType groups wire-compatible connections by driver while preserving
// each backend's kind for storage, catalog queries and MCP validation.
type DatabaseType struct {
	Kind, Label, Driver string
	Port                int
	TLS                 bool
}

var Databases = []DatabaseType{
	{"athena", "Amazon Athena", "athena", 0, true},
	{"redshift", "Amazon Redshift", "postgres", 5439, true},
	{"dynamodb", "Amazon DynamoDB", "dynamodb", 0, true},
	{"s3", "Amazon S3", "s3", 0, true},
	{"doris", "Apache Doris", "mysql", 9030, false},
	{"bigquery", "BigQuery", "bigquery", 0, true},
	{"clickhouse", "ClickHouse", "clickhouse", 8123, false},
	{"d1", "Cloudflare D1", "d1", 0, true},
	{"r2", "Cloudflare R2", "s3", 0, true},
	{"cockroachdb", "CockroachDB", "postgres", 26257, true},
	{"duckdb", "DuckDB", "duckdb", 0, false},
	{"firestore", "Firestore", "firestore", 0, true},
	{"greenplum", "Greenplum", "postgres", 5432, false},
	{"influxdb", "InfluxDB 3", "influxdb", 8181, false},
	{"libsql", "libSQL / Turso", "libsql", 443, true},
	{"mariadb", "MariaDB", "mysql", 3306, false},
	{"sqlserver", "Microsoft SQL Server", "sqlserver", 1433, true},
	{"mongodb", "MongoDB", "mongodb", 0, true},
	{"mysql", "MySQL", "mysql", 3306, false},
	{"oracle", "Oracle", "oracle", 1521, false},
	{"postgres", "PostgreSQL", "postgres", 5432, false},
	{"redis", "Redis", "redis", 6379, false},
	{"singlestore", "SingleStore", "mysql", 3306, true},
	{"snowflake", "Snowflake", "snowflake", 443, true},
	{"sqlite", "SQLite", "sqlite", 0, false},
	{"starrocks", "StarRocks", "mysql", 9030, false},
	{"tidb", "TiDB", "mysql", 4000, true},
	{"trino", "Trino", "trino", 8080, false},
	{"valkey", "Valkey", "redis", 6379, false},
	{"vertica", "Vertica", "vertica", 5433, false},
	{"yugabytedb", "YugabyteDB", "postgres", 5433, false},
}

func Database(kind string) DatabaseType {
	for _, db := range Databases {
		if db.Kind == kind {
			return db
		}
	}
	return DatabaseType{}
}

func (db DatabaseType) SupportsSSH() bool {
	switch db.Driver {
	case "redis", "mysql", "postgres", "sqlserver", "oracle":
		return true
	}
	return false
}

func (p Connection) Driver() string { return Database(p.Kind).Driver }
