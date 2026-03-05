import type { Table as ReactTable } from "@tanstack/react-table";
import { Loader, SettingsIcon, SparkleIcon, UnplugIcon } from "lucide-react";
import { memo } from "react";
import { Button } from "@/components/ui/button";
import {
  DataTableFilter,
  type ServerSideFilter as FilterControlValue,
} from "@/components/ui/data-table-filter";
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
  table: ReactTable<TableRowData>;
  totalRowCount: number | undefined;
  filterEnabled: boolean;
  onApplyUpdate: () => void;
  onFilterChange: (filters: FilterControlValue[]) => void;
  onToggleAIPanel: () => void;
  onDisconnect: () => void;
};

function MainDataStatusBar({
  showUpdateInstalling,
  hasUpdatePriority,
  showUpdateReady,
  statusBarMessage,
  activityLog,
  tableViewState,
  table,
  totalRowCount,
  filterEnabled,
  onApplyUpdate,
  onFilterChange,
  onToggleAIPanel,
  onDisconnect,
}: MainDataStatusBarProps) {
  return (
    <TooltipProvider delayDuration={0}>
      <div
        data-testid="bottom-status-bar"
        className="flex shrink-0 items-center justify-between px-2 py-0 bg-[var(--card)] gap-2 border-t border-[var(--muted)]/10"
      >
        <div className="flex text-xs gap-1 items-center flex-1 min-w-0">
          {showUpdateInstalling && (
            <Loader className="size-3 animate-spin mr-1" />
          )}
          {!hasUpdatePriority && tableViewState === "loading" && (
            <Loader className="size-3 animate-spin mr-1" />
          )}
          {hasUpdatePriority ? (
            <button
              type="button"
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
                  className="relative top-[1px] truncate block"
                  style={{ maxWidth: "100%" }}
                >
                  {statusBarMessage}
                </span>
              </TooltipTrigger>
              <TooltipContent>
                <div className="max-h-60 w-auto max-w-lg overflow-y-auto rounded-md text-xs force-select-text">
                  {activityLog.length > 0 ? (
                    activityLog.map((log, index) => (
                      <p key={index} className="whitespace-pre-wrap">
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

        <div className="flex flex-nowrap items-center gap-2">
          <DataTablePagination
            table={table}
            totalRowCount={totalRowCount}
            disabled={tableViewState !== "data"}
            loading={tableViewState === "loading"}
          />

          <div className="flex gap-2">
            {filterEnabled && (
              <Tooltip>
                <DataTableFilter
                  table={table}
                  onChange={onFilterChange}
                  disabled={tableViewState !== "data"}
                />
                <TooltipContent>
                  <p>Filter</p>
                </TooltipContent>
              </Tooltip>
            )}

            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="ghost" size="icon" onClick={onToggleAIPanel}>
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
                <Button title="Preferences" variant="ghost" size="icon">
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
                  onClick={onDisconnect}
                  title="Disconnect"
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
