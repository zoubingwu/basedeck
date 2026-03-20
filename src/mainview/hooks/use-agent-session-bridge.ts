import { useEffect } from "react";
import { onEvent } from "@/bridge";
import {
  extractAssistantMessage,
  extractConversationHandle,
  extractMCPToolCallUpdate,
  extractSQLToolCallUpdate,
  extractUserFacingLog,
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
  const setAgentConversation = useWorkspaceStore(
    (state) => state.setAgentConversation,
  );
  const upsertSQLToolCallCompleted = useWorkspaceStore(
    (state) => state.upsertSQLToolCallCompleted,
  );
  const upsertMCPToolCallCompleted = useWorkspaceStore(
    (state) => state.upsertMCPToolCallCompleted,
  );
  const upsertMCPToolCallStarted = useWorkspaceStore(
    (state) => state.upsertMCPToolCallStarted,
  );
  const upsertSQLToolCallStarted = useWorkspaceStore(
    (state) => state.upsertSQLToolCallStarted,
  );

  useEffect(() => {
    const cleanupEvent = onEvent("agent:run:event", (eventPayload) => {
      const conversation = extractConversationHandle(eventPayload.event);
      if (conversation) {
        setAgentConversation(conversation);
      }

      const assistantMessage = extractAssistantMessage(eventPayload.event);
      if (assistantMessage) {
        appendChatMessage({
          id: `assistant:${eventPayload.runId}:${assistantMessage.itemId}`,
          kind: "assistant",
          content: assistantMessage.content,
          runId: eventPayload.runId,
        });
        return;
      }

      const sqlToolCall = extractSQLToolCallUpdate(eventPayload.event);
      if (sqlToolCall) {
        if (sqlToolCall.status === "running") {
          upsertSQLToolCallStarted({
            runId: eventPayload.runId,
            itemId: sqlToolCall.itemId,
            sql: sqlToolCall.sql,
            description: sqlToolCall.description,
            scope: sqlToolCall.scope,
            classification: sqlToolCall.classification,
          });
          return;
        }

        upsertSQLToolCallCompleted({
          runId: eventPayload.runId,
          itemId: sqlToolCall.itemId,
          sql: sqlToolCall.sql,
          description: sqlToolCall.description,
          scope: sqlToolCall.scope,
          classification: sqlToolCall.classification,
          status: sqlToolCall.status,
          result: sqlToolCall.result,
          error: sqlToolCall.error,
        });
        return;
      }

      const mcpToolCall = extractMCPToolCallUpdate(eventPayload.event);
      if (mcpToolCall) {
        if (mcpToolCall.status === "running") {
          upsertMCPToolCallStarted({
            runId: eventPayload.runId,
            itemId: mcpToolCall.itemId,
            toolName: mcpToolCall.toolName,
            input: mcpToolCall.input,
          });
          return;
        }

        upsertMCPToolCallCompleted({
          runId: eventPayload.runId,
          itemId: mcpToolCall.itemId,
          toolName: mcpToolCall.toolName,
          input: mcpToolCall.input,
          status: mcpToolCall.status,
          outputText: mcpToolCall.outputText,
          error: mcpToolCall.error,
        });
        return;
      }

      const message = extractUserFacingLog(eventPayload.event);
      if (message) {
        appendChatMessage({
          id: `log:${eventPayload.runId}:${message}`,
          kind: "error",
          content: message,
          runId: eventPayload.runId,
        });
      }
    });

    const cleanupStatus = onEvent("agent:run:status", (statusPayload) => {
      if (statusPayload.status === "failed") {
        const error = statusPayload.error || "";
        if (statusPayload.clearConversation) {
          setAgentConversation(null);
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
    setAgentConversation,
    upsertMCPToolCallCompleted,
    upsertMCPToolCallStarted,
    upsertSQLToolCallCompleted,
    upsertSQLToolCallStarted,
  ]);
}
