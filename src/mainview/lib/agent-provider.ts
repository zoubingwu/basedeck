import type { AgentProvider } from "@shared/contracts";

export const AI_PANEL_AGENT_PROVIDER_OPTIONS: ReadonlyArray<{
  value: AgentProvider;
  label: string;
}> = [
  { value: "codex", label: "Codex" },
  { value: "claude", label: "Claude Code" },
];

export function getAgentProviderLabel(provider: AgentProvider): string {
  return (
    AI_PANEL_AGENT_PROVIDER_OPTIONS.find((option) => option.value === provider)
      ?.label || provider
  );
}

export function requiresNewSessionForProviderChange(input: {
  currentProvider: AgentProvider;
  nextProvider: AgentProvider;
  messageCount: number;
}): boolean {
  return input.currentProvider !== input.nextProvider && input.messageCount > 0;
}
