import { classifySingleSQL } from "@shared/sql-analysis";

type CompletedToolCallLike = {
  id: string;
  status:
    | "running"
    | "awaiting_approval"
    | "approved"
    | "rejected"
    | "completed"
    | "failed";
  sql: string;
};

type RefreshVisibleSchemaInput = {
  refreshExplorer: () => Promise<void> | void;
  refetchCurrentPage: () => Promise<unknown> | unknown;
  hasActiveEntity: boolean;
};

export function shouldAutoRefreshSchema(sql: string): boolean {
  try {
    return classifySingleSQL(sql).statementKind === "write_ddl";
  } catch {
    return false;
  }
}

export function shouldHandleCompletedSQLToolCall(
  handledToolCallIds: Set<string>,
  toolCall: CompletedToolCallLike,
): boolean {
  if (toolCall.status !== "completed") {
    return false;
  }

  if (!shouldAutoRefreshSchema(toolCall.sql)) {
    return false;
  }

  if (handledToolCallIds.has(toolCall.id)) {
    return false;
  }

  handledToolCallIds.add(toolCall.id);
  return true;
}

export async function refreshVisibleSchema(
  input: RefreshVisibleSchemaInput,
): Promise<void> {
  const tasks: Array<Promise<unknown>> = [
    Promise.resolve(input.refreshExplorer()),
  ];

  if (input.hasActiveEntity) {
    tasks.push(Promise.resolve(input.refetchCurrentPage()));
  }

  await Promise.allSettled(tasks);
}
