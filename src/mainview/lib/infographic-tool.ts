import { asRecord, asString } from "@shared/coercion";
import type { InfographicPresentationOutput } from "@shared/contracts";

export type ParsedInfographicToolOutput = {
  syntax: string;
  reason: string;
  error: string;
  rawText: string;
};

export function parseInfographicToolOutput(
  outputText?: string,
): ParsedInfographicToolOutput {
  const rawText = outputText?.trim() || "";
  if (!rawText) {
    return {
      syntax: "",
      reason: "",
      error: "Infographic payload is empty.",
      rawText,
    };
  }

  try {
    const parsed = asRecord(
      JSON.parse(rawText),
    ) as InfographicPresentationOutput | null;
    const syntax = asString(parsed?.syntax).trim();
    const reason = asString(parsed?.reason).trim();

    if (!syntax) {
      return {
        syntax: "",
        reason,
        error: "Infographic payload is missing syntax.",
        rawText,
      };
    }

    return {
      syntax,
      reason,
      error: "",
      rawText,
    };
  } catch {
    return {
      syntax: "",
      reason: "",
      error: "Infographic payload is not valid JSON.",
      rawText,
    };
  }
}
