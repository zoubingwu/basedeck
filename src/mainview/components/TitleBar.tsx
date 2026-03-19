import { Loader } from "lucide-react";
import { memo } from "react";
import { api } from "@/bridge";
import { useWorkspaceStore } from "@/stores/workspace-store";

export const TITLE_BAR_HEIGHT = 28;

type TitleBarProps = {
  title: string;
};

async function toggleMaximisedState() {
  const isMaximised = await api.window.isMaximised();

  if (isMaximised) {
    await api.window.unmaximise();
    return;
  }

  await api.window.maximise();
}

function TitleBar({ title }: TitleBarProps) {
  const titleBarBusy = useWorkspaceStore((state) => state.titleBarBusy);

  return (
    <div
      data-testid="title-bar"
      onDoubleClick={() => {
        void toggleMaximisedState();
      }}
      style={{ height: TITLE_BAR_HEIGHT }}
      className="electrobun-webkit-app-region-drag flex shrink-0 items-center justify-center gap-2 border-b border-border/70 bg-card px-3 text-card-foreground select-none"
    >
      {titleBarBusy ? (
        <Loader
          data-testid="title-bar-loading-indicator"
          className="size-3 animate-spin"
        />
      ) : null}
      <span
        data-testid="title-bar-title"
        className="truncate text-xs font-medium"
      >
        {title}
      </span>
    </div>
  );
}

export default memo(TitleBar);
