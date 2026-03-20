export function WorkspaceEmptyState() {
  return (
    <div
      data-testid="workspace-empty-state"
      className="flex h-full min-h-0 items-center justify-center bg-background"
    >
      <div className="flex max-w-sm flex-col items-center gap-3 px-6 text-center">
        <div className="space-y-1">
          <div className="text-sm font-medium">Nothing selected</div>
          <div className="text-xs text-muted-foreground">
            Open a table, saved SQL, or agent SQL snapshot from the workspace.
          </div>
        </div>
      </div>
    </div>
  );
}
