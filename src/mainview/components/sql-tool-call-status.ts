import { cn } from "@/lib/utils";
import type { AgentSQLToolCall } from "@/stores/workspace-store";

export function sqlToolCallStatusBadgeClasses(
  status: AgentSQLToolCall["status"],
): string {
  switch (status) {
    case "completed":
      return "border-emerald-500/25 bg-emerald-500/8 text-emerald-600 dark:text-emerald-400";
    case "awaiting_approval":
      return "border-amber-500/25 bg-amber-500/8 text-amber-600 dark:text-amber-400";
    case "approved":
    case "running":
      return "border-sky-500/25 bg-sky-500/8 text-sky-600 dark:text-sky-400";
    case "rejected":
    case "failed":
      return "border-rose-500/25 bg-rose-500/8 text-rose-600 dark:text-rose-400";
    default:
      return "border-border bg-muted/50 text-muted-foreground";
  }
}

export function sqlToolCallStatusTextClasses(
  status: AgentSQLToolCall["status"],
): string {
  switch (status) {
    case "completed":
      return "text-emerald-600 dark:text-emerald-400";
    case "awaiting_approval":
      return "text-amber-600 dark:text-amber-400";
    case "approved":
    case "running":
      return "text-sky-600 dark:text-sky-400";
    case "rejected":
    case "failed":
      return "text-rose-600 dark:text-rose-400";
    default:
      return "text-muted-foreground";
  }
}

export function sqlToolCallStatusDotClasses(
  status: AgentSQLToolCall["status"],
): string {
  switch (status) {
    case "completed":
      return "bg-emerald-500";
    case "awaiting_approval":
      return "bg-amber-500";
    case "approved":
    case "running":
      return "bg-sky-500";
    case "rejected":
    case "failed":
      return "bg-rose-500";
    default:
      return "bg-muted-foreground";
  }
}

export function sqlToolCallStatusToneClasses(
  status: AgentSQLToolCall["status"],
): string {
  return cn("border", sqlToolCallStatusBadgeClasses(status));
}
