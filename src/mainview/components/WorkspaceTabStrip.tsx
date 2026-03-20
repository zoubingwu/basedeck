import { XIcon } from "lucide-react";
import { useEffect, useRef } from "react";
import { sqlToolCallStatusDotClasses } from "@/components/sql-tool-call-status";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { AgentSQLToolCall, WorkspaceTab } from "@/stores/workspace-store";
import {
  formatEntityTabTitle,
  formatSQLToolCallTitle,
} from "@/stores/workspace-store";

type WorkspaceTabStripProps = {
  tabs: WorkspaceTab[];
  activeTabId: string | null;
  toolCallsById: Record<string, AgentSQLToolCall>;
  onActivateTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
};

function tabLabel(
  tab: WorkspaceTab,
  toolCallsById: Record<string, AgentSQLToolCall>,
): string {
  if (tab.kind === "entity") {
    return formatEntityTabTitle(tab.entity);
  }

  if (tab.kind === "saved-query") {
    return tab.title;
  }

  const toolCall = toolCallsById[tab.toolCallId];
  if (!toolCall) {
    return "SQL";
  }

  return formatSQLToolCallTitle(toolCall);
}

function statusDotClasses(status: AgentSQLToolCall["status"]): string {
  return sqlToolCallStatusDotClasses(status);
}

export function WorkspaceTabStrip({
  tabs,
  activeTabId,
  toolCallsById,
  onActivateTab,
  onCloseTab,
}: WorkspaceTabStripProps) {
  const tabRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  useEffect(() => {
    if (!activeTabId) return;
    const el = tabRefs.current.get(activeTabId);
    el?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeTabId]);

  return (
    <div
      data-testid="workspace-tab-strip"
      className="flex shrink-0 items-end gap-1 bg-[color-mix(in_srgb,var(--sidebar)_88%,var(--background))]"
    >
      <div
        data-testid="workspace-tab-strip-scroll"
        className="flex min-w-0 flex-1 items-end gap-0 overflow-x-auto pb-px"
      >
        {tabs.map((tab) => {
          const active = tab.id === activeTabId;
          const label = tabLabel(tab, toolCallsById);

          return (
            <div
              key={tab.id}
              ref={(el) => {
                if (el) tabRefs.current.set(tab.id, el);
                else tabRefs.current.delete(tab.id);
              }}
              data-testid="workspace-tab-strip-tab"
              data-tab-id={tab.id}
              data-tab-kind={tab.kind}
              data-active={active ? "true" : "false"}
              className={cn(
                "group flex min-w-[112px] max-w-[220px] items-center gap-1 px-2 py-2 transition-colors",
                active
                  ? "bg-background text-foreground shadow-[0_1px_0_var(--background)]"
                  : "bg-transparent text-muted-foreground hover:bg-background/55 hover:text-foreground",
              )}
            >
              <button
                type="button"
                data-testid="workspace-tab-strip-tab-activate"
                data-tab-id={tab.id}
                onClick={() => onActivateTab(tab.id)}
                className="flex min-w-0 flex-1 items-center gap-1.5 px-1 text-left"
              >
                {tab.kind === "sql-snapshot" ? (
                  <div
                    data-testid="workspace-tab-strip-tab-status"
                    data-tab-id={tab.id}
                    className={cn(
                      "size-1.5 shrink-0 rounded-full",
                      statusDotClasses(
                        toolCallsById[tab.toolCallId]?.status || "running",
                      ),
                    )}
                  />
                ) : null}

                <div className="min-w-0 flex-1 truncate text-[12px] font-medium">
                  {label}
                </div>
              </button>

              <Button
                variant="ghost"
                size="icon"
                className="size-5 shrink-0 rounded-sm text-muted-foreground opacity-0 transition-opacity hover:text-foreground group-hover:opacity-100 focus-visible:opacity-100"
                onClick={(event) => {
                  event.stopPropagation();
                  onCloseTab(tab.id);
                }}
                data-testid="workspace-tab-strip-tab-close"
                data-tab-id={tab.id}
                aria-label={`Close ${label}`}
              >
                <XIcon className="size-3.5" />
              </Button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
