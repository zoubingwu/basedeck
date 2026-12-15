package connectors

import (
	"context"
	"fmt"
	"strings"

	"github.com/zoubingwu/basedeck/internal/model"
)

func (s *Service) relations(ctx context.Context, p model.Connection, schema *model.EntityInfo) error {
	e := schema.Entity
	var indexes, foreign model.Page
	var err error
	switch p.Kind {
	case "mysql", "tidb", "mariadb", "singlestore":
		indexes, err = s.query(ctx, p, "SELECT INDEX_NAME,COLUMN_NAME,NON_UNIQUE FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=? AND TABLE_NAME=? ORDER BY INDEX_NAME,SEQ_IN_INDEX", e.Namespace, e.Name)
		if err != nil {
			return err
		}
		foreign, err = s.query(ctx, p, "SELECT CONSTRAINT_NAME,COLUMN_NAME,REFERENCED_TABLE_NAME,REFERENCED_COLUMN_NAME FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=? AND TABLE_NAME=? AND REFERENCED_TABLE_NAME IS NOT NULL ORDER BY CONSTRAINT_NAME,ORDINAL_POSITION", e.Namespace, e.Name)
	case "postgres", "yugabytedb":
		indexes, err = s.query(ctx, p, `SELECT idx.relname,pg_get_indexdef(i.indexrelid,k.pos::int,true),CASE WHEN i.indisunique THEN 0 ELSE 1 END FROM pg_index i JOIN pg_class tbl ON tbl.oid=i.indrelid JOIN pg_namespace n ON n.oid=tbl.relnamespace JOIN pg_class idx ON idx.oid=i.indexrelid CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum,pos) WHERE n.nspname=$1 AND tbl.relname=$2 ORDER BY idx.relname,k.pos`, e.Namespace, e.Name)
		if err != nil {
			return err
		}
		foreign, err = s.query(ctx, p, `SELECT con.conname,a.attname,con.confrelid::regclass::text,ra.attname FROM pg_constraint con JOIN pg_class tbl ON tbl.oid=con.conrelid JOIN pg_namespace n ON n.oid=tbl.relnamespace CROSS JOIN LATERAL unnest(con.conkey,con.confkey) WITH ORDINALITY AS k(local,remote,pos) JOIN pg_attribute a ON a.attrelid=con.conrelid AND a.attnum=k.local JOIN pg_attribute ra ON ra.attrelid=con.confrelid AND ra.attnum=k.remote WHERE con.contype='f' AND n.nspname=$1 AND tbl.relname=$2 ORDER BY con.conname,k.pos`, e.Namespace, e.Name)
	case "oracle":
		indexes, err = s.query(ctx, p, `SELECT i.index_name,c.column_name,CASE WHEN i.uniqueness='UNIQUE' THEN 0 ELSE 1 END
			FROM all_indexes i JOIN all_ind_columns c ON c.index_owner=i.owner AND c.index_name=i.index_name
			WHERE i.table_owner=:1 AND i.table_name=:2 ORDER BY i.index_name,c.column_position`, e.Namespace, e.Name)
		if err != nil {
			return err
		}
		foreign, err = s.query(ctx, p, `SELECT t.constraint_name,k.column_name,r.table_name,r.column_name
			FROM all_constraints t JOIN all_cons_columns k ON k.owner=t.owner AND k.constraint_name=t.constraint_name
			JOIN all_cons_columns r ON r.owner=t.r_owner AND r.constraint_name=t.r_constraint_name AND r.position=k.position
			WHERE t.constraint_type='R' AND t.owner=:1 AND t.table_name=:2 ORDER BY t.constraint_name,k.position`, e.Namespace, e.Name)
	case "sqlserver":
		indexes, err = s.query(ctx, p, `SELECT i.name,c.name,CASE WHEN i.is_unique=1 THEN 0 ELSE 1 END
			FROM sys.indexes i JOIN sys.index_columns k ON k.object_id=i.object_id AND k.index_id=i.index_id
			JOIN sys.columns c ON c.object_id=k.object_id AND c.column_id=k.column_id
			WHERE OBJECT_SCHEMA_NAME(i.object_id)=@p1 AND OBJECT_NAME(i.object_id)=@p2 AND k.key_ordinal>0 ORDER BY i.name,k.key_ordinal`, e.Namespace, e.Name)
		if err != nil {
			return err
		}
		foreign, err = s.query(ctx, p, `SELECT OBJECT_NAME(constraint_object_id),COL_NAME(parent_object_id,parent_column_id),
			OBJECT_NAME(referenced_object_id),COL_NAME(referenced_object_id,referenced_column_id)
			FROM sys.foreign_key_columns WHERE OBJECT_SCHEMA_NAME(parent_object_id)=@p1 AND OBJECT_NAME(parent_object_id)=@p2
			ORDER BY constraint_object_id,constraint_column_id`, e.Namespace, e.Name)
	case "duckdb":
		indexes, err = s.query(ctx, p, `SELECT constraint_name,unnest(constraint_column_names),0 FROM duckdb_constraints()
			WHERE database_name=current_database() AND schema_name=? AND table_name=? AND constraint_type IN ('PRIMARY KEY','UNIQUE')`, e.Namespace, e.Name)
		if err != nil {
			return err
		}
		foreign, err = s.query(ctx, p, `SELECT constraint_name,unnest(constraint_column_names),referenced_table,unnest(referenced_column_names)
			FROM duckdb_constraints() WHERE database_name=current_database() AND schema_name=? AND table_name=? AND constraint_type='FOREIGN KEY'`, e.Namespace, e.Name)
	case "sqlite", "d1", "libsql":
		if p.Kind == "d1" {
			p.Options = cloneOptions(p.Options)
			p.Options["_namespace"] = e.Namespace
		}
		list, err := s.query(ctx, p, "PRAGMA index_list("+quote("sqlite", e.Name)+")")
		if err != nil {
			return err
		}
		indexes = model.Page{}
		for _, r := range list.Rows {
			name := cell(r, 1)
			cols, err := s.query(ctx, p, "PRAGMA index_info("+quote("sqlite", name)+")")
			if err != nil {
				return err
			}
			for _, c := range cols.Rows {
				nonUnique := "1"
				if cell(r, 2) == "1" {
					nonUnique = "0"
				}
				indexes.Rows = append(indexes.Rows, []any{name, cell(c, 2), nonUnique})
			}
		}
		list, err = s.query(ctx, p, "PRAGMA foreign_key_list("+quote("sqlite", e.Name)+")")
		if err != nil {
			return err
		}
		for _, r := range list.Rows {
			foreign.Rows = append(foreign.Rows, []any{"fk_" + cell(r, 0), cell(r, 3), cell(r, 2), cell(r, 4)})
		}
	default:
		return nil
	}
	if err != nil {
		return err
	}
	if indexes.HasMore || indexes.Truncated || foreign.HasMore || foreign.Truncated {
		return fmt.Errorf("relationship metadata exceeds the safe response limit")
	}
	indexByName := map[string]int{}
	for _, r := range indexes.Rows {
		name := cell(r, 0)
		i, ok := indexByName[name]
		if !ok {
			i = len(schema.Indexes)
			indexByName[name] = i
			schema.Indexes = append(schema.Indexes, model.Index{Name: name, Unique: cell(r, 2) == "0"})
		}
		schema.Indexes[i].Columns = append(schema.Indexes[i].Columns, cell(r, 1))
	}
	foreignByName := map[string]int{}
	for _, r := range foreign.Rows {
		name := cell(r, 0)
		i, ok := foreignByName[name]
		if !ok {
			i = len(schema.ForeignKeys)
			foreignByName[name] = i
			schema.ForeignKeys = append(schema.ForeignKeys, model.ForeignKey{Name: name, Table: cell(r, 2)})
		}
		schema.ForeignKeys[i].Columns = append(schema.ForeignKeys[i].Columns, cell(r, 1))
		schema.ForeignKeys[i].RefColumns = append(schema.ForeignKeys[i].RefColumns, cell(r, 3))
	}
	return nil
}

func (s *Service) finishSchema(ctx context.Context, p model.Connection, result model.EntityInfo) (model.EntityInfo, error) {
	if err := s.relations(ctx, p, &result); err != nil {
		result.Warning = fmt.Sprintf("Index/relationship metadata unavailable: %s", err)
	}
	if p.Kind == "sqlite" || p.Kind == "d1" || p.Kind == "libsql" {
		primary := 0
		for _, f := range result.Fields {
			if f.PrimaryKey {
				primary++
			}
		}
		if primary == 1 {
			for i, f := range result.Fields {
				if f.PrimaryKey && strings.EqualFold(f.Type, "INTEGER") {
					result.Fields[i].Nullable = false
				}
			}
		}
	}
	return result, nil
}
