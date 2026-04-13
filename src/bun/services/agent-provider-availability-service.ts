import type { AgentProviderAvailability } from "../../shared/contracts";
import { resolveClaudeExecutablePath } from "./agent-providers/claude-provider-adapter";
import { resolveCodexExecutablePath } from "./agent-providers/codex-provider-adapter";

export function getAgentProviderAvailability(): AgentProviderAvailability {
  return {
    codex: Boolean(resolveCodexExecutablePath()),
    claude: Boolean(resolveClaudeExecutablePath()),
  };
}
