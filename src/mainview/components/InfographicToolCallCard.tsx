import { useEffect, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { parseInfographicToolOutput } from "@/lib/infographic-tool";
import { type AgentMCPToolCall } from "@/stores/workspace-store";
import { InfographicPreview } from "./InfographicPreview";

export function InfographicToolCallCard({
  toolCall,
}: {
  toolCall: AgentMCPToolCall;
}) {
  const parsed = parseInfographicToolOutput(toolCall.outputText);
  const [renderError, setRenderError] = useState("");

  useEffect(() => {
    setRenderError("");
  }, [parsed.syntax]);

  if (toolCall.status === "running") {
    return (
      <div
        data-testid="ai-panel-infographic-tool-call"
        data-tool-call-id={toolCall.id}
        data-tool-call-status={toolCall.status}
        className="my-2 rounded-md border border-border/70 bg-background p-3"
      >
        <div className="text-xs text-muted-foreground">
          Generating infographic...
        </div>
        <Skeleton className="mt-3 h-5 w-2/5 rounded-full bg-foreground/20" />
        <Skeleton className="mt-2 h-64 w-full rounded-md bg-foreground/10" />
      </div>
    );
  }

  const nextError = toolCall.error || parsed.error || renderError;
  const rawContent = parsed.syntax || parsed.rawText;

  return (
    <div
      data-testid="ai-panel-infographic-tool-call"
      data-tool-call-id={toolCall.id}
      data-tool-call-status={toolCall.status}
      className="my-2 rounded-md border border-border/70 bg-background p-3"
    >
      {parsed.reason ? (
        <p className="force-select-text mb-3 text-xs whitespace-pre-wrap break-words text-muted-foreground">
          {parsed.reason}
        </p>
      ) : null}

      {!nextError && parsed.syntax ? (
        <InfographicPreview syntax={parsed.syntax} onError={setRenderError} />
      ) : null}

      {nextError ? (
        <>
          <div className="force-select-text text-xs whitespace-pre-wrap break-words text-destructive">
            {nextError}
          </div>
          <pre className="force-select-text mt-3 overflow-auto rounded-md bg-muted/[0.2] px-3 py-3 font-mono text-[12px] leading-5 whitespace-pre-wrap break-words text-foreground">
            {rawContent}
          </pre>
        </>
      ) : null}
    </div>
  );
}
