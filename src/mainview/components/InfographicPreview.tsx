import { Infographic } from "@antv/infographic";
import { useEffect, useRef } from "react";

export function InfographicPreview({
  syntax,
  onError,
}: {
  syntax: string;
  onError: (message: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    container.replaceChildren();
    let infographic: Infographic | null = null;

    try {
      infographic = new Infographic({
        container,
        width: "100%",
        height: "100%",
      });
      infographic.render(syntax);
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
    }

    return () => {
      infographic?.destroy();
      container.replaceChildren();
    };
  }, [onError, syntax]);

  return (
    <div
      data-testid="infographic-preview"
      className="h-120 w-full overflow-hidden"
      ref={containerRef}
    />
  );
}
