# Agent Provider Adapter Implementation Plan

Date: 2026-03-07
Status: Ready

Note: the `writing-plans` skill is not available in this session, so this file is the direct fallback deliverable.

## Step 1: Shared Types and Config

- Add `AgentProvider` and `AgentConversationHandle` to shared contracts
- Replace `threadId` in RPC inputs and renderer store state with `conversation`
- Add persisted config for the global provider preference
- Extend the settings RPC surface to load and save the provider selection

## Step 2: Preferences UI

- Add an `Agent` section to Preferences
- Render a provider selector with `Codex CLI` and `Claude Code`
- On change, persist the provider and clear the current agent session state
- Add stable `data-testid` coverage for the new controls

## Step 3: Normalized Event Contract

- Define normalized agent event payload types in shared contracts
- Update the `agent:run:event` app event payload to carry normalized events
- Keep `agent:run:status` and SQL approval events unchanged
- Preserve Bun-side raw logging for diagnostics only

## Step 4: Provider Adapter Interface

- Introduce a Bun-side `AgentProviderAdapter` interface
- Add shared adapter input and launch-spec types
- Refactor `AgentService` to select an adapter from the active config
- Track run metadata including provider and optional conversation handle

## Step 5: Codex Adapter Extraction

- Move Codex executable resolution out of `AgentService`
- Move Codex arg building and resume handling into `CodexProviderAdapter`
- Move Codex JSON event parsing out of renderer-only utilities
- Keep current SQL tool-call extraction behavior while making the output normalized

## Step 6: Claude Adapter

- Add `ClaudeProviderAdapter`
- Resolve `claude` executable from PATH with optional override env support
- Launch Claude in `--print` + `--output-format stream-json`
- Inject VeloDeck MCP config using Claude's launch-time config surface
- Normalize Claude system, message, tool-use, and tool-result frames into the shared event protocol

## Step 7: MCP Config Decoupling

- Remove provider-specific config file ownership from `AgentMCPService`
- Keep token issuance and local MCP server lifecycle in `AgentMCPService`
- Let each adapter choose how to consume the MCP URL and bearer token
- Preserve current Codex managed config behavior as an adapter detail

## Step 8: Renderer Refactor

- Replace provider-specific parsing in `use-agent-session-bridge`
- Replace `threadId` state with provider-neutral conversation state
- Update `AIPanel` start-run requests to pass the conversation handle only when compatible
- Keep SQL snapshot and approval behavior unchanged from the user's perspective

## Step 9: Documentation and Architecture Sync

- Update `AGENTS.md` to describe multi-provider agent support after the code lands
- Update `README.md` to stop claiming Codex is the only supported agent
- Document provider selection and fresh-session behavior on provider switch

## Step 10: Verification

- Run `bun run typecheck`
- Run `bun run lint`
- Add focused tests for adapter parsing and provider switch session reset
- Manually verify:
  - Codex run works
  - Claude run works
  - provider switch clears conversation
  - write SQL approval flow still works
