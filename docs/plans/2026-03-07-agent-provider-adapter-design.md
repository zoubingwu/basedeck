# Agent Provider Adapter Design

Date: 2026-03-07
Status: Approved

## Goal

Add Claude Code support alongside Codex CLI without teaching the renderer about provider-specific JSON streams. The app keeps one global active provider at a time, configured in Preferences. Changing the provider starts a new conversation instead of attempting cross-provider resume.

## Problem

The current agent pipeline is split at the wrong boundary.

- Bun-side process launch is hard-coded to `codex exec --json`
- Renderer-side parsing is hard-coded to Codex event shapes such as `thread.started` and `item.completed`
- Session state stores one `threadId`, which assumes one provider and one resume protocol
- MCP config management is tied to `.codex/config.toml`

That design makes Claude support look small at the process layer but expensive at every other layer. If Claude is added with direct branching inside the current code, the renderer will become a second provider parser and session semantics will stay ambiguous.

## Constraints

- Only one global provider is active at a time
- The provider is configured in Preferences, not per chat run
- Switching provider clears the current conversation handle and starts a new session
- SQL approval remains a VeloDeck concern, not a provider concern
- v1 supports exactly two providers: `codex` and `claude`
- Avoid a generic all-purpose LLM protocol

## Design Principles

- Put provider-specific knowledge in Bun, not in the renderer
- Normalize event streams before they cross the Electrobun RPC boundary
- Store an opaque conversation handle instead of a provider-specific `threadId`
- Keep MCP bridge ownership inside VeloDeck
- Reuse the existing SQL approval and SQL snapshot flow

## Architecture

### Provider Setting

Add an app preference:

- `agent.provider: "codex" | "claude"`

Behavior:

- Read at startup from persisted config
- Editable from Preferences
- Changing the value clears the current agent conversation state
- The next submitted prompt starts a fresh run under the selected provider

The provider is app-global, not connection-scoped and not run-scoped.

### Conversation Identity

Replace the renderer notion of `threadId` with a provider-neutral handle:

```ts
type AgentProvider = "codex" | "claude";

type AgentConversationHandle = {
  provider: AgentProvider;
  sessionId: string;
};
```

Rules:

- The handle is optional when no conversation exists yet
- Resume is allowed only when the stored handle provider matches the active provider
- Provider switch drops the stored handle before any new run starts

This removes incorrect assumptions from state names and keeps future providers cheap to add.

### Provider Adapter Boundary

Introduce a Bun-side adapter interface responsible for launch semantics and stream normalization.

```ts
interface AgentProviderAdapter {
  readonly provider: AgentProvider;
  resolveExecutable(): string;
  prepareRun(input: ProviderRunInput): ProviderLaunchSpec;
  parseStreamLine(source: "stdout" | "stderr", line: string): NormalizedAgentEvent[];
  toFailureMessage(exitCode: number, stderrSummary?: string): string;
}
```

Responsibilities:

- choose executable path and fallback lookup
- build CLI args and environment
- inject MCP config in the provider-specific form
- translate provider JSONL into normalized events
- expose provider-specific resume semantics

Non-responsibilities:

- SQL approval policy
- chat rendering
- workspace store mutations
- MCP server implementation

### Normalized Event Protocol

Replace raw provider JSON crossing into the renderer with normalized app events.

```ts
type NormalizedAgentEvent =
  | {
      kind: "conversation.started";
      conversation: AgentConversationHandle;
    }
  | {
      kind: "message.completed";
      itemId: string;
      role: "assistant";
      text: string;
    }
  | {
      kind: "tool.started";
      itemId: string;
      toolName: string;
      input?: unknown;
    }
  | {
      kind: "tool.completed";
      itemId: string;
      toolName: string;
      status: "completed" | "failed";
      output?: unknown;
      error?: string;
    }
  | {
      kind: "log";
      level: "info" | "warn" | "error";
      text: string;
      userFacing: boolean;
    };
```

Only normalized events are sent through `agent:run:event`.

Raw JSONL stays Bun-local for logging and debugging.

### Codex Mapping

Codex keeps the current transport but moves behind the adapter.

- `thread.started` -> `conversation.started`
- `item.completed` with `agent_message` -> `message.completed`
- `item.started` with `mcp_tool_call` -> `tool.started`
- `item.completed` with `mcp_tool_call` -> `tool.completed`
- stderr text or structured error payload -> `log`

Existing SQL parsing logic can largely survive, but it must move from renderer utilities into the Codex adapter or a shared normalizer used by adapters.

### Claude Mapping

Claude runs via `claude -p --output-format stream-json`.

Preferred launch mode:

- `--output-format stream-json`
- `--verbose`
- `--permission-mode default`
- provider-specific MCP config injection

Mapping:

- `system.init` with `session_id` -> `conversation.started`
- assistant message text chunks -> accumulate to one `message.completed` when the message is complete
- assistant `tool_use` blocks -> `tool.started`
- user `tool_result` blocks -> `tool.completed`
- `result` -> run completion status in the existing status channel
- `hook_*`, empty thinking frames, and replay noise -> ignored unless promoted to debug logs

Claude support must tolerate a noisier stream than Codex. The adapter therefore owns chunk accumulation and event deduplication before anything reaches the renderer.

### MCP Injection

Keep one VeloDeck MCP bridge service. Only the provider-specific way of exposing it changes.

- Codex path stays compatible with the current `.codex/config.toml` managed block
- Claude uses its own launch-time config surface, for example `--mcp-config`
- The MCP bridge token and URL remain issued by `AgentMCPService`

This means `AgentMCPService` should stop owning provider-specific config file paths and instead provide a neutral `buildManagedMCPConfig()` output that adapters consume.

### Agent Service Refactor

`AgentService` becomes the orchestration layer.

It should:

- load the active provider from config
- select the matching adapter
- ask the adapter for launch spec
- spawn the child process
- forward normalized events
- retain provider metadata for each run

It should not:

- know event field names from Codex or Claude
- build provider-specific argument arrays inline
- expose provider-specific resume terminology to the renderer

### Renderer Changes

The renderer becomes fully provider-agnostic.

State changes:

- replace `threadId: string` with `conversation: AgentConversationHandle | null`
- keep one session because provider is global
- clear `conversation` when provider preference changes

Bridge changes:

- consume normalized `agent:run:event`
- set conversation handle from `conversation.started`
- append assistant messages from `message.completed`
- keep SQL card updates sourced from normalized tool events and existing approval events
- show user-facing log events as chat errors or system notices depending on level

### Preferences UX

Preferences gains an `Agent` section with:

- provider selector: `Codex CLI` or `Claude Code`

When changed:

- persist the setting
- clear current agent session state
- clear stored conversation handle
- optionally append one system message such as "Provider changed to Claude Code. Started a new conversation."

No migration or cross-provider resume attempt is allowed.

## Error Handling

- Missing executable should produce a provider-specific setup error
- Resume mismatch between stored conversation provider and active provider should be treated as "no resumable conversation"
- Unknown provider JSON frames should be ignored unless they carry user-facing error text
- Non-zero exit uses the adapter failure formatter so messages do not mention the wrong provider name

## Testing

### Adapter Unit Tests

- Codex line -> normalized event mapping
- Claude line -> normalized event mapping
- ignored Claude hook and thinking frames do not leak into chat
- SQL tool call events still capture `velodeck_sql_execute` correctly

### Service Tests

- selected provider chooses the correct adapter
- provider switch clears stored conversation handle
- resume passes only when handle provider matches current provider
- non-zero exits use provider-specific failure text

### Renderer Tests

- normalized conversation event updates store handle
- assistant messages render without provider-specific parsing
- SQL tool cards still update from normalized tool events
- provider change clears session state and starts fresh

## Scope Boundaries

Explicitly out of scope for v1:

- per-run provider override
- concurrent mixed-provider conversations
- generic rendering for every tool type
- importing old Codex threads into Claude or vice versa
- exposing raw provider logs in the normal chat flow

## Migration Order

1. Add provider config and Preferences UI
2. Introduce provider-neutral conversation types and normalized event schema
3. Move Codex launch and parsing into a Codex adapter
4. Add Claude adapter with stream-json parsing
5. Update renderer bridge and store to consume normalized events only
6. Verify SQL approvals and snapshot tabs still work unchanged from the user perspective
