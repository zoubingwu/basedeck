import { Infographic } from "@antv/infographic";
import { useEffect, useRef, useState } from "react";

function readAspectRatioFromSVG(node: Element | null): number | null {
  if (!(node instanceof SVGSVGElement)) {
    return null;
  }

  const { width, height } = node.viewBox.baseVal;
  if (width <= 0 || height <= 0) {
    return null;
  }

  return width / height;
}

export function InfographicPreview({
  syntax,
  onError,
}: {
  syntax: string;
  onError: (message: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [aspectRatio, setAspectRatio] = useState<number | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    container.replaceChildren();
    setAspectRatio(null);
    let infographic: Infographic | null = null;
    const handleLoaded = ({ node }: { node?: SVGSVGElement }) => {
      const nextAspectRatio =
        readAspectRatioFromSVG(node || null) ||
        readAspectRatioFromSVG(container.querySelector("svg"));
      if (nextAspectRatio) {
        setAspectRatio(nextAspectRatio);
      }
    };

    try {
      infographic = new Infographic({
        container,
        width: "100%",
        height: "100%",
      });
      infographic.on("loaded", handleLoaded);
      infographic.render(syntax);
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
    }

    return () => {
      infographic?.off("loaded", handleLoaded);
      infographic?.destroy();
      container.replaceChildren();
    };
  }, [onError, syntax]);

  return (
    <div
      data-testid="infographic-preview"
      className="force-select-text w-full overflow-hidden"
      ref={containerRef}
      style={{
        aspectRatio: aspectRatio ? String(aspectRatio) : undefined,
        minHeight: aspectRatio ? undefined : "30rem",
      }}
    />
  );
}
