import type { Table as ReactTable } from "@tanstack/react-table";
import { Loader, SettingsIcon, SparkleIcon, UnplugIcon } from "lucide-react";
import { memo } from "react";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { DataTablePagination } from "./DataTablePagination";
import SettingsModal from "./SettingModal";

type TableRowData = Record<string, any>;

type MainDataStatusBarProps = {
  showUpdateInstalling: boolean;
  hasUpdatePriority: boolean;
  showUpdateReady: boolean;
  statusBarMessage: string;
  activityLog: string[];
  tableViewState: "init" | "loading" | "data" | "empty";
  table?: ReactTable<TableRowData> | null;
  totalRowCount: number | undefined;
  showPagination?: boolean;
  isRefreshingCurrentPage?: boolean;
  onApplyUpdate: () => void;
  onRefreshCurrentPage?: () => void;
  onToggleAIPanel: () => void;
  onDisconnect: () => void;
};

export const STATUS_BAR_HEIGHT = 28;

function MainDataStatusBar({
  showUpdateInstalling,
  hasUpdatePriority,
  showUpdateReady,
  statusBarMessage,
  activityLog,
  tableViewState,
  table,
  totalRowCount,
  showPagination,
  isRefreshingCurrentPage,
  onApplyUpdate,
  onRefreshCurrentPage,
  onToggleAIPanel,
  onDisconnect,
}: MainDataStatusBarProps) {
  return (
    <TooltipProvider delayDuration={0}>
      <div
        data-testid="main-data-status-bar"
        style={{ height: STATUS_BAR_HEIGHT }}
        className="flex shrink-0 items-center justify-between gap-2 border-t border-border/70 bg-[color-mix(in_srgb,var(--sidebar)_86%,var(--background))] px-2 py-0"
      >
        <div className="flex min-w-0 flex-1 items-center gap-1 text-[11px]">
          {showUpdateInstalling && (
            <Loader className="size-3 animate-spin mr-1" />
          )}
          {!hasUpdatePriority &&
            (tableViewState === "loading" || isRefreshingCurrentPage) && (
              <Loader className="size-3 animate-spin mr-1" />
            )}
          {hasUpdatePriority ? (
            <button
              type="button"
              data-testid="main-data-status-bar-message"
              className={cn(
                "relative top-[1px] truncate block text-left",
                showUpdateReady && "cursor-pointer",
              )}
              style={{ maxWidth: "100%" }}
              onClick={() => {
                if (showUpdateReady) {
                  onApplyUpdate();
                }
              }}
            >
              {statusBarMessage}
            </button>
          ) : (
            <Tooltip>
              <TooltipTrigger asChild>
                <span
                  data-testid="main-data-status-bar-message"
                  className="relative top-[1px] truncate block"
                  style={{ maxWidth: "100%" }}
                >
                  {statusBarMessage}
                </span>
              </TooltipTrigger>
              <TooltipContent>
                <div
                  data-testid="main-data-status-bar-activity-log"
                  className="max-h-60 w-auto max-w-lg overflow-y-auto rounded-md text-xs force-select-text"
                >
                  {activityLog.length > 0 ? (
                    activityLog.map((log, index) => (
                      <p
                        key={index}
                        data-testid="main-data-status-bar-activity-log-entry"
                        className="whitespace-pre-wrap"
                      >
                        {log}
                      </p>
                    ))
                  ) : (
                    <p>No activity yet.</p>
                  )}
                </div>
              </TooltipContent>
            </Tooltip>
          )}
        </div>

        <div className="flex flex-nowrap items-center gap-1.5">
          {showPagination && table ? (
            <DataTablePagination
              table={table}
              totalRowCount={totalRowCount}
              disabled={tableViewState !== "data"}
              loading={tableViewState === "loading"}
              onRefresh={onRefreshCurrentPage}
              refreshing={isRefreshingCurrentPage}
            />
          ) : null}

          <div className="flex gap-1">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7 rounded-sm text-muted-foreground hover:text-foreground"
                  onClick={onToggleAIPanel}
                  data-testid="main-data-status-bar-ai-button"
                >
                  <SparkleIcon className="size-3.5" />
                  <span className="sr-only">Ask AI</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                <p>Ask AI</p>
              </TooltipContent>
            </Tooltip>

            <Tooltip>
              <SettingsModal>
                <Button
                  title="Preferences"
                  variant="ghost"
                  size="icon"
                  className="size-7 rounded-sm text-muted-foreground hover:text-foreground"
                  data-testid="main-data-status-bar-preferences-button"
                >
                  <SettingsIcon className="size-3.5" />
                  <span className="sr-only">Preferences</span>
                </Button>
              </SettingsModal>
              <TooltipContent>
                <p>Preferences</p>
              </TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7 rounded-sm text-muted-foreground hover:text-foreground"
                  onClick={onDisconnect}
                  title="Disconnect"
                  data-testid="main-data-status-bar-disconnect-button"
                >
                  <UnplugIcon className="size-3.5" />
                  <span className="sr-only">Disconnect</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                <p>Disconnect</p>
              </TooltipContent>
            </Tooltip>
          </div>
        </div>
      </div>
    </TooltipProvider>
  );
}

export default memo(MainDataStatusBar);
