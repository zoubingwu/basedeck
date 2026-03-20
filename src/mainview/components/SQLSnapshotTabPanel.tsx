import type { ConnectorKind } from "@shared/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { useMemoizedFn } from "ahooks";
import { SaveIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { api } from "@/bridge";
import {
  formatSQLResultSummary,
  SQLResultView,
} from "@/components/SQLResultView";
import { Button } from "@/components/ui/button";
import { queryKeys } from "@/lib/query-keys";
import type { AgentSQLToolCall } from "@/stores/workspace-store";

type SQLSnapshotTabPanelProps = {
  connectionId?: string | null;
  toolCall: AgentSQLToolCall | null;
  connectionKind?: ConnectorKind | null;
};

export function SQLSnapshotTabPanel({
  connectionId,
  toolCall,
  connectionKind,
}: SQLSnapshotTabPanelProps) {
  const queryClient = useQueryClient();
  const [isSaving, setIsSaving] = useState(false);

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

  const handleSave = useMemoizedFn(async () => {
    setIsSaving(true);
    try {
      const savedQuery = await api.query.saveSavedQuery({
        sql: toolCall.sql,
        title: toolCall.description,
      });
      await queryClient.invalidateQueries({
        queryKey: queryKeys.savedQueries.list(connectionId),
      });
      toast.success("SQL saved", {
        description: savedQuery.title,
      });
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : String(error ?? "Failed to save SQL"),
      );
    } finally {
      setIsSaving(false);
    }
  });

  return (
    <div data-testid="sql-snapshot-tab-panel" className="h-full">
      <SQLResultView
        connectionKind={connectionKind}
        emptySummary={formatSQLResultSummary(toolCall.result)}
        error={toolCall.error}
        headerActions={
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={isSaving}
            onClick={() => {
              void handleSave();
            }}
            className="h-7 px-2.5 text-xs text-muted-foreground hover:text-foreground"
            data-testid="sql-snapshot-tab-panel-save-button"
          >
            <SaveIcon className="size-3.5" />
            Save
          </Button>
        }
        result={toolCall.result}
        sql={toolCall.sql}
        title={toolCall.description || "Executed SQL"}
      />
    </div>
  );
}
