import { describe, expect, it } from "bun:test";
import { parseInfographicToolOutput } from "./infographic-tool";

describe("parseInfographicToolOutput", () => {
  it("extracts syntax and reason from valid tool output", () => {
    expect(
      parseInfographicToolOutput(
        JSON.stringify({
          ok: true,
          syntax: "infographic chart-line-plain-text",
          reason: "A chart makes the trend easier to scan.",
        }),
      ),
    ).toEqual({
      syntax: "infographic chart-line-plain-text",
      reason: "A chart makes the trend easier to scan.",
      error: "",
      rawText:
        '{"ok":true,"syntax":"infographic chart-line-plain-text","reason":"A chart makes the trend easier to scan."}',
    });
  });

  it("returns an error when syntax is missing", () => {
    expect(
      parseInfographicToolOutput(
        JSON.stringify({
          ok: true,
          reason: "No syntax.",
        }),
      ),
    ).toEqual({
      syntax: "",
      reason: "No syntax.",
      error: "Infographic payload is missing syntax.",
      rawText: '{"ok":true,"reason":"No syntax."}',
    });
  });

  it("returns an error when the payload is not valid json", () => {
    expect(parseInfographicToolOutput("not-json")).toEqual({
      syntax: "",
      reason: "",
      error: "Infographic payload is not valid JSON.",
      rawText: "not-json",
    });
  });
});
