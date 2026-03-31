import type { ConnectorKind, SQLResult } from "@shared/contracts";
import { getSQLFormatterLanguage } from "@shared/contracts";
import {
  type ColumnDef,
  getCoreRowModel,
  useReactTable,
} from "@tanstack/react-table";
import { type ReactNode, useMemo } from "react";
import { format as formatSQL } from "sql-formatter";
import DataTable from "@/components/DataTable";
import { sqlToolCallStatusTextClasses } from "@/components/sql-tool-call-status";
import { ScrollArea } from "@/components/ui/scroll-area";
import { renderDataTableCellValue } from "@/lib/data-table-cell";
import {
  DEFAULT_DATA_TABLE_COLUMN_WIDTH,
  getDataTableColumnSizing,
} from "@/lib/data-table-column-width";
import { formatSQLToolCallError } from "@/lib/sql-tool-call-error";
import { cn } from "@/lib/utils";

type ResultRow = Record<string, unknown>;

type SQLResultViewProps = {
  connectionKind?: ConnectorKind | null;
  emptySummary: string;
  error?: string;
  headerActions?: ReactNode;
  result?: SQLResult;
  sql: string;
  title: string;
};

function formatDisplaySQL(
  sql: string,
  connectionKind?: ConnectorKind | null,
): string {
  if (!sql.trim()) {
    return sql;
  }

  try {
    return formatSQL(sql, {
      language: getSQLFormatterLanguage(connectionKind),
    });
  } catch {
    return sql;
  }
}

function buildResultColumns(result?: SQLResult): ColumnDef<ResultRow>[] {
  const rows = result?.rows ?? [];
  const columns = result?.columns?.length
    ? result.columns
    : rows.length
      ? Object.keys(rows[0] || {})
      : [];

  return columns.map(
    (column): ColumnDef<ResultRow> => ({
      accessorKey: column,
      header: column,
      cell: (info) => renderDataTableCellValue(info.getValue()),
      ...getDataTableColumnSizing({
        header: column,
        sampleValue: getSampleColumnValue(rows, column),
      }),
    }),
  );
}

export function formatSQLResultSummary(result?: SQLResult): string {
  if (!result) {
    return "No structured result";
  }

  if (Array.isArray(result.rows)) {
    return `${result.rows.length} rows`;
  }

  if (typeof result.rowsAffected === "number") {
    return `${result.rowsAffected} rows affected`;
  }

  if (typeof result.lastInsertId === "number") {
    return `Last insert id ${result.lastInsertId}`;
  }

  return result.message || "Completed";
}

export function SQLResultView({
  connectionKind,
  emptySummary,
  error,
  headerActions,
  result,
  sql,
  title,
}: SQLResultViewProps) {
  const columns = useMemo(() => buildResultColumns(result), [result]);
  const formattedSQL = useMemo(
    () => formatDisplaySQL(sql, connectionKind),
    [connectionKind, sql],
  );
  const formattedError = useMemo(() => formatSQLToolCallError(error), [error]);
  const rows = useMemo<ResultRow[]>(() => result?.rows ?? [], [result?.rows]);
  const table = useReactTable({
    data: rows,
    columns,
    getCoreRowModel: getCoreRowModel(),
    defaultColumn: {
      minSize: DEFAULT_DATA_TABLE_COLUMN_WIDTH,
      size: DEFAULT_DATA_TABLE_COLUMN_WIDTH,
      maxSize: DEFAULT_DATA_TABLE_COLUMN_WIDTH,
    },
  });

  return (
    <div
      data-testid="sql-result-view"
      className="flex h-full min-h-0 flex-col bg-background"
    >
      <div
        data-testid="sql-result-view-header"
        className="flex max-h-[50%] shrink-0 flex-col overflow-hidden border-b border-border/60"
      >
        <div className="flex items-center justify-between gap-3 border-b border-border/60 px-3 py-2 text-xs font-medium text-muted-foreground">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate">{title}</span>
          </div>
          {headerActions ? (
            <div
              data-testid="sql-result-view-actions"
              className="flex shrink-0 items-center gap-2"
            >
              {headerActions}
            </div>
          ) : null}
        </div>
        <ScrollArea
          data-testid="sql-result-view-sql"
          className="min-h-0 flex-1 bg-muted/[0.2]"
        >
          <pre className="force-select-text min-w-full px-3 py-3 font-mono text-[12px] leading-5 whitespace-pre-wrap break-words text-foreground">
            {formattedSQL}
          </pre>
        </ScrollArea>
      </div>

      <div
        data-testid="sql-result-view-result"
        className="flex-1 min-h-0 overflow-hidden"
      >
        {formattedError ? (
          <div
            data-testid="sql-result-view-error"
            className="rounded-md border border-rose-500/25 bg-rose-500/[0.05] px-4 py-3"
          >
            <div
              className={cn(
                "mb-2 text-xs font-medium uppercase tracking-[0.12em]",
                sqlToolCallStatusTextClasses("failed"),
              )}
            >
              Execution Error
            </div>
            <div className="force-select-text text-sm text-foreground">
              {formattedError}
            </div>
          </div>
        ) : columns.length > 0 && rows.length > 0 ? (
          <DataTable table={table} />
        ) : (
          <div
            data-testid="sql-result-view-summary"
            className="rounded-md bg-muted/[0.16] px-4 py-3 text-sm text-muted-foreground"
          >
            {result ? formatSQLResultSummary(result) : emptySummary}
          </div>
        )}
      </div>
    </div>
  );
}

function getSampleColumnValue(rows: ResultRow[], column: string): unknown {
  for (const row of rows) {
    const value = row[column];

    if (value !== null && value !== undefined) {
      return value;
    }
  }

  return undefined;
}
