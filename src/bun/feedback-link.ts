export const FEEDBACK_EMAIL_ADDRESS = "feedback@basedeck.app";

const FEEDBACK_EMAIL_SUBJECT = "BaseDeck feedback";
const UNKNOWN_VALUE = "unknown";

type FeedbackContext = {
  appVersion: string | null | undefined;
  buildChannel: string | null | undefined;
  osInfo: string | null | undefined;
};

function normalizeFeedbackValue(value: string | null | undefined): string {
  if (typeof value !== "string") {
    return UNKNOWN_VALUE;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : UNKNOWN_VALUE;
}

function formatPlatformLabel(platform: string | null | undefined): string {
  const normalized = normalizeFeedbackValue(platform);

  if (normalized === "darwin") {
    return "macOS";
  }
  if (normalized === "win32") {
    return "Windows";
  }
  if (normalized === "linux") {
    return "Linux";
  }

  return normalized;
}

export function formatFeedbackOsInfo(
  platform: string | null | undefined,
  systemVersion: string | null | undefined,
  architecture: string | null | undefined,
): string {
  const parts = [
    formatPlatformLabel(platform),
    normalizeFeedbackValue(systemVersion),
    normalizeFeedbackValue(architecture),
  ];

  if (parts.every((part) => part === UNKNOWN_VALUE)) {
    return UNKNOWN_VALUE;
  }

  return parts.join(" ");
}

export function buildFeedbackMailtoUrl(context: FeedbackContext): string {
  const body = [
    "",
    "",
    "---",
    "BaseDeck diagnostics",
    `Version: ${normalizeFeedbackValue(context.appVersion)}`,
    `Channel: ${normalizeFeedbackValue(context.buildChannel)}`,
    `OS: ${normalizeFeedbackValue(context.osInfo)}`,
  ].join("\r\n");

  return `mailto:${FEEDBACK_EMAIL_ADDRESS}?subject=${encodeURIComponent(FEEDBACK_EMAIL_SUBJECT)}&body=${encodeURIComponent(body)}`;
}
