import type { ConnectorKind, SQLResult } from "@shared/contracts";
import { getSQLFormatterLanguage } from "@shared/contracts";
import {
  type ColumnDef,
  getCoreRowModel,
  useReactTable,
} from "@tanstack/react-table";
import { DatabaseZapIcon } from "lucide-react";
import { useMemo } from "react";
import { format as formatSQL } from "sql-formatter";
import DataTable from "@/components/DataTable";
import { sqlToolCallStatusTextClasses } from "@/components/sql-tool-call-status";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import type { AgentSQLToolCall } from "@/stores/workspace-store";

type SnapshotRow = Record<string, unknown>;

type SQLSnapshotTabPanelProps = {
  toolCall: AgentSQLToolCall | null;
  connectionKind?: ConnectorKind | null;
};

function formatSnapshotSQL(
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

function resultColumns(result?: SQLResult): ColumnDef<SnapshotRow>[] {
  const columns = result?.columns?.length
    ? result.columns
    : result?.rows?.length
      ? Object.keys(result.rows[0] || {})
      : [];

  return columns.map(
    (column): ColumnDef<SnapshotRow> => ({
      accessorKey: column,
      header: column,
      cell: (info) => {
        const value = info.getValue();
        if (value === null || value === undefined) {
          return <span className="italic text-muted-foreground">NULL</span>;
        }

        if (value === "") {
          return <span className="italic text-muted-foreground">EMPTY</span>;
        }

        return String(value).slice(0, 10000);
      },
    }),
  );
}

function resultSummary(result?: SQLResult): string {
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

export function SQLSnapshotTabPanel({
  toolCall,
  connectionKind,
}: SQLSnapshotTabPanelProps) {
  const columns = useMemo(
    () => resultColumns(toolCall?.result),
    [toolCall?.result],
  );
  const formattedSQL = useMemo(
    () => (toolCall ? formatSnapshotSQL(toolCall.sql, connectionKind) : ""),
    [connectionKind, toolCall?.sql],
  );
  const rows = useMemo<SnapshotRow[]>(
    () => toolCall?.result?.rows ?? [],
    [toolCall?.result?.rows],
  );
  const table = useReactTable({
    data: rows,
    columns,
    getCoreRowModel: getCoreRowModel(),
    defaultColumn: {
      minSize: 0,
      size: Number.MAX_SAFE_INTEGER,
      maxSize: Number.MAX_SAFE_INTEGER,
    },
  });

  if (!toolCall) {
    return (
      <div
        data-testid="sql-snapshot-tab-panel-empty-state"
        className="flex h-full items-center justify-center text-sm text-muted-foreground"
      >
        The selected SQL snapshot is no longer available in this session.
      </div>
    );
  }

  return (
    <div
      data-testid="sql-snapshot-tab-panel"
      className="flex h-full min-h-0 flex-col bg-background"
    >
      <div
        data-testid="sql-snapshot-tab-panel-header"
        className="flex max-h-[50%] shrink-0 flex-col overflow-hidden border-b border-border/60"
      >
        <div className="flex items-center gap-2 border-b border-border/60 px-3 py-2 text-xs font-medium text-muted-foreground">
          <DatabaseZapIcon className="size-3.5" />
          {toolCall.description || "Executed SQL"}
        </div>
        <ScrollArea
          data-testid="sql-snapshot-tab-panel-sql"
          className="min-h-0 flex-1 bg-muted/[0.2]"
        >
          <pre className="force-select-text min-w-full px-3 py-3 font-mono text-[12px] leading-5 whitespace-pre-wrap break-words text-foreground">
            {formattedSQL}
          </pre>
        </ScrollArea>
      </div>

      <div
        data-testid="sql-snapshot-tab-panel-result"
        className="flex-1 min-h-0 overflow-hidden"
      >
        {toolCall.error ? (
          <div
            data-testid="sql-snapshot-tab-panel-error"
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
            <pre className="force-select-text font-mono text-[12px] leading-5 whitespace-pre-wrap break-words text-foreground">
              {toolCall.error}
            </pre>
          </div>
        ) : columns.length > 0 && rows.length > 0 ? (
          <DataTable table={table} />
        ) : (
          <div
            data-testid="sql-snapshot-tab-panel-summary"
            className="rounded-md bg-muted/[0.16] px-4 py-3 text-sm text-muted-foreground"
          >
            {resultSummary(toolCall.result)}
          </div>
        )}
      </div>
    </div>
  );
}
