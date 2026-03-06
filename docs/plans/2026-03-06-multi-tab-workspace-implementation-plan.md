# Multi-Tab Workspace Implementation Plan

Date: 2026-03-06
Status: Ready

Note: the `writing-plans` skill is not available in this session, so this file is the direct fallback deliverable.

## Step 1: Store and Types

- Define runtime tab types in the renderer workspace store
- Add tab actions: open entity tab, open SQL snapshot tab, activate tab, close tab, update entity tab pagination
- Add agent session state and tool-call state into the same store
- Preserve only layout preferences in persisted storage

## Step 2: Center Workspace Shell

- Extract a dedicated tab workspace component
- Add VSCode-like tab strip and empty workspace state
- Route the center content by active tab kind
- Keep explorer selection linked to the active entity tab

## Step 3: Entity Tab Rendering

- Adapt existing table query hook to accept an entity tab instead of global selection
- Keep pagination per tab
- Reuse current table, placeholder, and status bar pieces where possible

## Step 4: Agent Event Normalization

- Parse Codex JSON events into store mutations
- Capture structured SQL tool calls for `velodeck_sql_execute`
- Keep assistant/user/system/error chat items in store-backed message lists

## Step 5: Chat UX

- Replace local AI panel message state with store selectors
- Render SQL execution cards inside the chat flow
- Move write approval controls into the SQL cards
- Keep clear-session behavior scoped to the current connection session

## Step 6: SQL Snapshot Tabs

- Open snapshot tabs from SQL cards using stable `sql:${toolCallId}` ids
- Render SQL text, execution status, result table, row counts, and errors
- Ensure rejected or failed executions remain inspectable

## Step 7: Visual Polish

- Relax AI panel width cap
- Add intentional IDE-like surface layering for the tab strip
- Add empty-state and metadata headers without turning the center pane into card soup

## Step 8: Verification

- Run `bun run typecheck`
- Run `bun run lint`
- Fix regressions before stopping
