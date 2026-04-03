import type { ConnectorKind } from "@shared/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { useMemoizedFn } from "ahooks";
import { LoaderIcon, PlayIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { api } from "@/bridge";
import { SQLResultView } from "@/components/SQLResultView";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useSavedQueryDetailQuery } from "@/hooks/queries";
import { queryKeys } from "@/lib/query-keys";
import { useWorkspaceStore } from "@/stores/workspace-store";

type SavedQueryTabPanelProps = {
  connectionId?: string | null;
  connectionKind?: ConnectorKind | null;
  savedQueryId: string;
  tabId: string;
  onExecutedSQL?: (sql: string) => Promise<void> | void;
};

export function SavedQueryTabPanel({
  connectionId,
  connectionKind,
  savedQueryId,
  tabId,
  onExecutedSQL,
}: SavedQueryTabPanelProps) {
  const queryClient = useQueryClient();
  const [confirmWriteOpen, setConfirmWriteOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const execution = useWorkspaceStore(
    (state) => state.savedQueryExecutionsById[savedQueryId],
  );
  const closeTab = useWorkspaceStore((state) => state.closeTab);
  const clearSavedQueryExecution = useWorkspaceStore(
    (state) => state.clearSavedQueryExecution,
  );
  const setSavedQueryExecutionCompleted = useWorkspaceStore(
    (state) => state.setSavedQueryExecutionCompleted,
  );
  const setSavedQueryExecutionRunning = useWorkspaceStore(
    (state) => state.setSavedQueryExecutionRunning,
  );
  const { data, error, isLoading } = useSavedQueryDetailQuery(
    connectionId,
    savedQueryId,
  );

  const handleRun = useMemoizedFn(async () => {
    if (!data) {
      return;
    }

    setSavedQueryExecutionRunning(savedQueryId);
    try {
      const result = await api.query.executeSQL({
        query: data.sql,
      });
      setSavedQueryExecutionCompleted({
        savedQueryId,
        result,
        status: "completed",
      });
      void Promise.resolve()
        .then(() => onExecutedSQL?.(data.sql))
        .catch(() => null);
    } catch (runError) {
      setSavedQueryExecutionCompleted({
        savedQueryId,
        error:
          runError instanceof Error
            ? runError.message
            : String(runError ?? "Failed to execute SQL"),
        status: "failed",
      });
    } finally {
      setConfirmWriteOpen(false);
    }
  });

  const handleDelete = useMemoizedFn(async () => {
    setIsDeleting(true);
    try {
      await api.query.deleteSavedQuery({
        savedQueryId,
      });
      clearSavedQueryExecution(savedQueryId);
      await queryClient.invalidateQueries({
        queryKey: queryKeys.savedQueries.list(connectionId),
      });
      queryClient.removeQueries({
        queryKey: queryKeys.savedQueries.detail(connectionId, savedQueryId),
      });
      closeTab(tabId);
      toast.success("Saved SQL deleted");
    } catch (deleteError) {
      toast.error(
        deleteError instanceof Error
          ? deleteError.message
          : String(deleteError ?? "Failed to delete saved SQL"),
      );
    } finally {
      setConfirmDeleteOpen(false);
      setIsDeleting(false);
    }
  });

  if (isLoading && !data) {
    return (
      <div
        data-testid="saved-query-tab-panel-loading"
        className="flex h-full items-center justify-center text-sm text-muted-foreground"
      >
        Loading saved SQL...
      </div>
    );
  }

  if (error || !data) {
    return (
      <div
        data-testid="saved-query-tab-panel-error"
        className="flex h-full items-center justify-center px-6 text-center text-sm text-destructive"
      >
        {error?.message || "Saved SQL was not found."}
      </div>
    );
  }

  const isRunning = execution?.status === "running";
  const emptySummary = isRunning
    ? "Execution in progress."
    : "Click Run to execute this saved SQL.";

  return (
    <>
      <div data-testid="saved-query-tab-panel" className="h-full">
        <SQLResultView
          connectionKind={connectionKind}
          emptySummary={emptySummary}
          error={execution?.status === "failed" ? execution.error : undefined}
          headerActions={
            <>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={isRunning || isDeleting}
                onClick={() => {
                  if (data.classification === "write") {
                    setConfirmWriteOpen(true);
                    return;
                  }

                  void handleRun();
                }}
                className="h-7 px-2.5 text-xs"
                data-testid="saved-query-tab-panel-run-button"
              >
                {isRunning ? (
                  <LoaderIcon className="size-3.5 animate-spin" />
                ) : (
                  <PlayIcon className="size-3.5" />
                )}
                Run
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={isRunning || isDeleting}
                onClick={() => {
                  setConfirmDeleteOpen(true);
                }}
                className="h-7 px-2.5 text-xs text-muted-foreground hover:text-destructive"
                data-testid="saved-query-tab-panel-delete-button"
              >
                <Trash2Icon className="size-3.5" />
                Delete
              </Button>
            </>
          }
          result={
            execution?.status === "completed" ? execution.result : undefined
          }
          sql={data.sql}
          title={data.title}
        />
      </div>

      <AlertDialog open={confirmWriteOpen} onOpenChange={setConfirmWriteOpen}>
        <AlertDialogContent data-testid="saved-query-tab-panel-run-confirm-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>Run write SQL?</AlertDialogTitle>
            <AlertDialogDescription>
              This saved SQL contains write operations and will execute against
              the active database immediately.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isRunning}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={isRunning}
              onClick={(event) => {
                event.preventDefault();
                void handleRun();
              }}
            >
              {isRunning ? "Running..." : "Run SQL"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmDeleteOpen} onOpenChange={setConfirmDeleteOpen}>
        <AlertDialogContent data-testid="saved-query-tab-panel-delete-confirm-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete saved SQL?</AlertDialogTitle>
            <AlertDialogDescription>
              This deletes the local `.sql` file for this saved query.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={isDeleting}
              onClick={(event) => {
                event.preventDefault();
                void handleDelete();
              }}
            >
              {isDeleting ? "Deleting..." : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
