import { useEffect } from "react";
import { onEvent } from "@/bridge";
import {
  extractAssistantMessage,
  extractSQLToolCallUpdate,
  extractThreadId,
  extractUserFacingError,
} from "@/lib/agent-session";
import { useWorkspaceStore } from "@/stores/workspace-store";

export function useAgentSessionBridge(): void {
  const appendChatMessage = useWorkspaceStore(
    (state) => state.appendChatMessage,
  );
  const attachApprovalToSQLToolCall = useWorkspaceStore(
    (state) => state.attachApprovalToSQLToolCall,
  );
  const finishAgentRun = useWorkspaceStore((state) => state.finishAgentRun);
  const resolveSQLToolCallApproval = useWorkspaceStore(
    (state) => state.resolveSQLToolCallApproval,
  );
  const setAgentThreadId = useWorkspaceStore((state) => state.setAgentThreadId);
  const upsertSQLToolCallCompleted = useWorkspaceStore(
    (state) => state.upsertSQLToolCallCompleted,
  );
  const upsertSQLToolCallStarted = useWorkspaceStore(
    (state) => state.upsertSQLToolCallStarted,
  );

  useEffect(() => {
    const cleanupEvent = onEvent("agent:run:event", (eventPayload) => {
      const threadId = extractThreadId(eventPayload.parsed);
      if (threadId) {
        setAgentThreadId(threadId);
      }

      const assistantMessage = extractAssistantMessage(eventPayload.parsed);
      if (assistantMessage) {
        appendChatMessage({
          id: `assistant:${eventPayload.runId}:${assistantMessage.itemId}`,
          kind: "assistant",
          content: assistantMessage.content,
          runId: eventPayload.runId,
        });
        return;
      }

      const sqlToolCall = extractSQLToolCallUpdate(eventPayload.parsed);
      if (sqlToolCall) {
        if (sqlToolCall.status === "running") {
          upsertSQLToolCallStarted({
            runId: eventPayload.runId,
            itemId: sqlToolCall.itemId,
            sql: sqlToolCall.sql,
            scope: sqlToolCall.scope,
            classification: sqlToolCall.classification,
          });
          return;
        }

        upsertSQLToolCallCompleted({
          runId: eventPayload.runId,
          itemId: sqlToolCall.itemId,
          sql: sqlToolCall.sql,
          scope: sqlToolCall.scope,
          classification: sqlToolCall.classification,
          status: sqlToolCall.status,
          result: sqlToolCall.result,
          error: sqlToolCall.error,
        });
        return;
      }

      if (eventPayload.source === "stderr") {
        const message = extractUserFacingError(
          eventPayload.raw,
          eventPayload.parsed,
        );
        if (!message) {
          return;
        }

        appendChatMessage({
          id: `stderr:${eventPayload.runId}:${eventPayload.raw}`,
          kind: "error",
          content: message,
          runId: eventPayload.runId,
        });
      }
    });

    const cleanupStatus = onEvent("agent:run:status", (statusPayload) => {
      if (statusPayload.status === "failed") {
        const error = statusPayload.error || "";
        if (
          /resume|session|thread/i.test(error) &&
          /not found|unknown|invalid|no such/i.test(error)
        ) {
          setAgentThreadId("");
        }

        appendChatMessage({
          id: `status:${statusPayload.runId}:failed`,
          kind: "error",
          content:
            error ||
            `Agent run failed (exit code ${statusPayload.exitCode ?? "unknown"})`,
          runId: statusPayload.runId,
        });
      }

      if (
        statusPayload.status === "completed" ||
        statusPayload.status === "failed" ||
        statusPayload.status === "cancelled"
      ) {
        finishAgentRun(statusPayload.runId);
      }
    });

    const cleanupApprovalRequested = onEvent(
      "agent:sql:approval:requested",
      (approvalPayload) => {
        attachApprovalToSQLToolCall(approvalPayload);
      },
    );

    const cleanupApprovalResolved = onEvent(
      "agent:sql:approval:resolved",
      (resolvedPayload) => {
        resolveSQLToolCallApproval(resolvedPayload);
      },
    );

    return () => {
      cleanupEvent();
      cleanupStatus();
      cleanupApprovalRequested();
      cleanupApprovalResolved();
    };
  }, [
    appendChatMessage,
    attachApprovalToSQLToolCall,
    finishAgentRun,
    resolveSQLToolCallApproval,
    setAgentThreadId,
    upsertSQLToolCallCompleted,
    upsertSQLToolCallStarted,
  ]);
}
