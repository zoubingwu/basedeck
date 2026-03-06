# Multi-Tab Workspace Design

Date: 2026-03-06
Status: Approved

## Goal

Replace the single-table main data view with a VSCode-like multi-tab workspace while keeping the AI panel as a dedicated right sidebar. Tabs are session-scoped: they exist only for the active connection and are cleared on disconnect.

## Problem

The current renderer workspace is built around one global `selectedEntity` plus one global `pageIndex/pageSize`. That model can only render one table at a time. It also stores AI chat state locally inside `AIPanel`, so SQL tool calls are not persisted as structured records and cannot open durable result views.

## Design Principles

- Use one session-scoped workspace store as the single source of truth.
- Reuse existing table tabs by stable id instead of opening duplicates.
- Treat AI SQL executions as immutable result snapshots, not live query editors.
- Keep the AI panel independent from the center workspace.
- Avoid generic tool abstractions until more than SQL needs them.

## Architecture

### Workspace Session State

Move the main view to a session-scoped runtime model:

- `tabs: WorkspaceTab[]`
- `activeTabId: string | null`
- `selectedEntityNodeId: string`
- `dbTreeWidth`
- `aiPanelWidth`
- `showAIPanel`
- `agentSession`
  - `messages`
  - `toolCallsById`
  - `currentRunId`
  - `threadId`
  - `pendingApprovals`

Disconnect resets all runtime state.

### Tab Types

Two tab kinds are supported.

#### Entity Tab

Stable id:

`entity:${connectorKind}:${namespace}:${entityType}:${name}`

State:

- `id`
- `kind = "entity"`
- `title`
- `subtitle`
- `entity`
- `pageIndex`
- `pageSize`

Behavior:

- Clicking the same table reuses the existing tab.
- Each entity tab keeps its own pagination state.

#### SQL Snapshot Tab

Stable id:

`sql:${toolCallId}`

State:

- `id`
- `kind = "sql-snapshot"`
- `title`
- `subtitle`
- `toolCallId`
- `sql`
- `classification`
- `status`
- `executedAt`
- `result`
- `error`
- optional source metadata (`runId`, related entity)

Behavior:

- Opens from a structured SQL tool call card in chat.
- Shows the exact execution snapshot and never reruns automatically.
- Reuses an existing tab if opened again from chat.

## UI Structure

The main screen becomes a three-pane layout:

- Explorer on the left
- Tab workspace in the center
- AI panel on the right

Only the center pane becomes IDE-like.

### Tab Strip

- Horizontal, scrollable tab strip
- VSCode-inspired active tab silhouette with higher contrast than inactive tabs
- Close button on every tab
- Placeholder add-tab affordance reserved for future work

### Content Area

- `entity` tab renders the data table plus light metadata header
- `sql-snapshot` tab renders:
  - SQL summary card
  - status and classification badges
  - result table or mutation summary
  - error block when execution failed or was rejected

### Empty State

If the last tab closes, the center workspace shows a dedicated empty state instead of leaving the main view.

### AI Panel Width

- Minimum width: `320`
- Default width target: `420-460`
- Maximum width: relaxed to at least `720` or unconstrained by a small hard cap

## Data Flow

### Explorer to Entity Tab

1. User clicks a table in explorer.
2. Store computes the stable entity tab id.
3. Existing tab is activated or a new tab is created.
4. Content area reads the active tab and fetches data for that tab only.

### Agent Events to Chat and SQL Tabs

Agent events are normalized into store-owned records:

- `ChatMessage`
- `AgentToolCall`

Only `velodeck_sql_execute` is promoted into structured SQL cards in v1.

`AgentToolCall` fields:

- `id`
- `runId`
- `toolName`
- `status`
- `sql`
- `classification`
- `namespace`
- `startedAt`
- `completedAt`
- `result`
- `error`

The same `toolCallId` powers:

- chat SQL card identity
- SQL snapshot tab identity
- approval state updates

## Approval UX

Write-SQL approval stays inside the chat stream.

- No modal dialog
- Pending SQL card shows inline `Approve` and `Reject`
- Button clicks call existing approval RPC
- Resolution updates the same card and the same tool-call record
- Rejected SQL remains visible as a snapshotable record

## Interaction Rules

- Re-clicking a table activates the existing entity tab
- Clicking a SQL card opens or activates the related snapshot tab
- Closing the active tab activates the closest left neighbor
- Explorer highlight follows the active entity tab
- When the active tab is a SQL snapshot, explorer keeps the last entity highlight

## Scope Boundaries

Explicitly out of scope for v1:

- tab drag sorting
- pin/fixed tabs
- blank tabs
- rerunning SQL from snapshot tabs
- cross-connection tab restore
- generic result UIs for every possible tool call

## Testing

### Store

- entity tabs are reused by stable id
- SQL snapshot tabs are reused by tool call id
- closing active tabs picks the correct next active tab
- disconnect clears tabs and agent session state

### UI

- explorer opens entity tabs
- chat SQL cards open snapshot tabs
- inline approval buttons update card state

### Integration

- agent run events produce structured SQL cards
- approval requested/resolved/completed all update the same tool call record
- entity tab pagination does not leak across tabs

## Migration Order

1. Refactor workspace store and shared tab/tool-call types
2. Replace the center pane with a tab workspace
3. Move AI state from local component state into the store
4. Render structured SQL cards with inline approvals
5. Add SQL snapshot tabs and finish the UI styling
