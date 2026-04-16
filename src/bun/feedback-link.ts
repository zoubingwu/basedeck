import { DEFAULT_PUBLIC_RELEASE_REPOSITORY } from "../shared/app-identity";

const FEEDBACK_TEMPLATE_ID = "feedback.yml";
const FEEDBACK_BASE_URL = `https://github.com/${DEFAULT_PUBLIC_RELEASE_REPOSITORY}/issues/new`;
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

export function buildFeedbackIssueUrl(context: FeedbackContext): string {
  const url = new URL(FEEDBACK_BASE_URL);

  url.searchParams.set("template", FEEDBACK_TEMPLATE_ID);
  url.searchParams.set(
    "app_version",
    normalizeFeedbackValue(context.appVersion),
  );
  url.searchParams.set(
    "build_channel",
    normalizeFeedbackValue(context.buildChannel),
  );
  url.searchParams.set("os_info", normalizeFeedbackValue(context.osInfo));

  return url.toString();
}
