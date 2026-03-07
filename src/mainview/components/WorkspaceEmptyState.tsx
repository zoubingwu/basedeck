import { DatabaseIcon } from "lucide-react";

export function WorkspaceEmptyState() {
  return (
    <div className="flex h-full min-h-0 items-center justify-center bg-background">
      <div className="flex max-w-sm flex-col items-center gap-3 px-6 text-center">
        <div className="flex size-9 items-center justify-center rounded-md border border-border/70 bg-muted/40 text-muted-foreground">
          <DatabaseIcon className="size-4" />
        </div>
        <div className="space-y-1">
          <div className="text-sm font-medium">No table selected</div>
          <div className="text-xs text-muted-foreground">
            Open a table from the explorer or inspect an AI SQL snapshot.
          </div>
        </div>
      </div>
    </div>
  );
}
