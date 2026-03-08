import type {
  AgentConversationHandle,
  AgentProvider,
  AgentRunEvent,
  AgentRunEventSource,
} from "../../shared/contracts";

export type RecordValue = Record<string, unknown>;

export function asRecord(input: unknown): RecordValue | null {
  if (!input || typeof input !== "object") {
    return null;
  }

  return input as RecordValue;
}

export function asString(input: unknown): string {
  return typeof input === "string" ? input.trim() : "";
}

export type AgentProviderRunInput = {
  prompt: string;
  conversation: AgentConversationHandle | null;
  configDir: string;
  mcpURL: string;
};

export type AgentProviderLaunchSpec = {
  executable: string;
  args: string[];
  cwd: string;
  env?: Record<string, string>;
};

export interface AgentProviderEventParser {
  parseLine(source: AgentRunEventSource, line: string): AgentRunEvent[];
  flush(): AgentRunEvent[];
}

export interface AgentProviderAdapter {
  readonly provider: AgentProvider;
  prepareRun(input: AgentProviderRunInput): AgentProviderLaunchSpec;
  createEventParser(): AgentProviderEventParser;
  formatExitError(exitCode: number, stderrSummary?: string): string;
  shouldClearConversation(errorText: string): boolean;
}
