import {
  type Dirent,
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { asRecord, asString } from "../../shared/coercion";
import {
  type AgentConversationSnapshot,
  type AgentConversationSnapshotMessage,
  type AgentProvider,
  CONFIG_DIR_NAME,
} from "../../shared/contracts";

const LEGACY_CONFIG_DIR_NAMES = [".velodeck"] as const;
const MAX_SESSION_FILES_PER_PROVIDER = 40;

type SessionFile = {
  path: string;
  mtimeMs: number;
};

type AgentHistoryServiceOptions = {
  homeDir?: string;
};

function parseJSONLine(line: string): Record<string, unknown> | null {
  try {
    return asRecord(JSON.parse(line));
  } catch {
    return null;
  }
}

function toTimestamp(value: unknown, fallback: number): number {
  const parsed = Date.parse(asString(value));
  return Number.isFinite(parsed) ? parsed : fallback;
}

function encodeClaudeProjectDir(path: string): string {
  return path.replaceAll("/", "-").replaceAll(".", "");
}

function looksLikeAppPrompt(text: string): boolean {
  const trimmed = text.trim();
  return (
    trimmed.includes("You are running inside the ") &&
    trimmed.includes("desktop app.") &&
    trimmed.includes("Runtime context:") &&
    trimmed.includes("User request:")
  );
}

function extractVisibleUserMessage(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) {
    return "";
  }

  if (!looksLikeAppPrompt(trimmed)) {
    return trimmed;
  }

  const marker = "User request:";
  const index = trimmed.lastIndexOf(marker);
  if (index < 0) {
    return trimmed;
  }

  const extracted = trimmed.slice(index + marker.length).trim();
  return extracted || trimmed;
}

function pickNewestFiles(files: SessionFile[]): SessionFile[] {
  return files
    .sort((left, right) => right.mtimeMs - left.mtimeMs)
    .slice(0, MAX_SESSION_FILES_PER_PROVIDER);
}

function collectFilesRecursively(
  root: string,
  predicate: (entry: Dirent) => boolean,
): SessionFile[] {
  if (!existsSync(root)) {
    return [];
  }

  const files: SessionFile[] = [];
  const stack = [root];

  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) {
      continue;
    }

    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const nextPath = join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(nextPath);
        continue;
      }

      if (!entry.isFile() || !predicate(entry)) {
        continue;
      }

      files.push({
        path: nextPath,
        mtimeMs: statSync(nextPath).mtimeMs,
      });
    }
  }

  return files;
}

function readCodexMessageText(payload: Record<string, unknown>): {
  kind: AgentConversationSnapshotMessage["kind"];
  content: string;
  isAppPrompt: boolean;
} | null {
  if (asString(payload.type) !== "message") {
    return null;
  }

  const role = asString(payload.role);
  if (role !== "user" && role !== "assistant") {
    return null;
  }

  const content = Array.isArray(payload.content) ? payload.content : [];
  const textParts: string[] = [];

  for (const entry of content) {
    const block = asRecord(entry);
    if (!block) {
      continue;
    }

    const blockType = asString(block.type);
    if (role === "user" && blockType !== "input_text") {
      continue;
    }
    if (role === "assistant" && blockType !== "output_text") {
      continue;
    }

    const text = asString(block.text);
    if (text) {
      textParts.push(text);
    }
  }

  if (textParts.length === 0) {
    return null;
  }

  const rawText = textParts.join("\n\n");
  const isAppPrompt = role === "user" && looksLikeAppPrompt(rawText);
  const contentText =
    role === "user" ? extractVisibleUserMessage(rawText) : rawText.trim();
  if (!contentText) {
    return null;
  }

  return {
    kind: role,
    content: contentText,
    isAppPrompt,
  };
}

function readClaudeAssistantText(payload: Record<string, unknown>): string {
  const message = asRecord(payload.message);
  const content = Array.isArray(message?.content) ? message.content : [];
  const textParts: string[] = [];

  for (const entry of content) {
    const block = asRecord(entry);
    if (!block || asString(block.type) !== "text") {
      continue;
    }

    const text = asString(block.text);
    if (text) {
      textParts.push(text);
    }
  }

  return textParts.join("\n\n").trim();
}

export class AgentHistoryService {
  private readonly homeDir: string;
  private readonly allowedConfigDirs: string[];
  private readonly allowedConfigDirSet: Set<string>;
  private readonly codexSessionsDir: string;
  private readonly claudeProjectsDir: string;

  constructor(options: AgentHistoryServiceOptions = {}) {
    this.homeDir = options.homeDir || homedir();
    this.allowedConfigDirs = [
      join(this.homeDir, CONFIG_DIR_NAME),
      ...LEGACY_CONFIG_DIR_NAMES.map((name) => join(this.homeDir, name)),
    ];
    this.allowedConfigDirSet = new Set(this.allowedConfigDirs);
    this.codexSessionsDir = join(this.homeDir, ".codex", "sessions");
    this.claudeProjectsDir = join(this.homeDir, ".claude", "projects");
  }

  getLatestConversationSnapshot(
    provider: AgentProvider,
  ): AgentConversationSnapshot | null {
    if (provider === "codex") {
      return this.getLatestCodexConversationSnapshot();
    }

    return this.getLatestClaudeConversationSnapshot();
  }

  private getLatestCodexConversationSnapshot(): AgentConversationSnapshot | null {
    const candidates = pickNewestFiles(
      collectFilesRecursively(
        this.codexSessionsDir,
        (entry) =>
          entry.name.startsWith("rollout-") && entry.name.endsWith(".jsonl"),
      ),
    );

    for (const candidate of candidates) {
      const snapshot = this.readCodexSnapshot(candidate.path);
      if (snapshot) {
        return snapshot;
      }
    }

    return null;
  }

  private getLatestClaudeConversationSnapshot(): AgentConversationSnapshot | null {
    const files: SessionFile[] = [];

    for (const configDir of this.allowedConfigDirs) {
      const projectDir = join(
        this.claudeProjectsDir,
        encodeClaudeProjectDir(configDir),
      );
      if (!existsSync(projectDir)) {
        continue;
      }

      for (const entry of readdirSync(projectDir, { withFileTypes: true })) {
        if (!entry.isFile() || !entry.name.endsWith(".jsonl")) {
          continue;
        }

        const filePath = join(projectDir, entry.name);
        files.push({
          path: filePath,
          mtimeMs: statSync(filePath).mtimeMs,
        });
      }
    }

    for (const candidate of pickNewestFiles(files)) {
      const snapshot = this.readClaudeSnapshot(candidate.path);
      if (snapshot) {
        return snapshot;
      }
    }

    return null;
  }

  private readCodexSnapshot(
    filePath: string,
  ): AgentConversationSnapshot | null {
    const lines = readFileSync(filePath, "utf8").split(/\r?\n/).filter(Boolean);
    if (lines.length === 0) {
      return null;
    }

    const metadata = parseJSONLine(lines[0]);
    const payload = asRecord(metadata?.payload);
    const cwd = asString(payload?.cwd);
    if (
      asString(metadata?.type) !== "session_meta" ||
      !payload ||
      !this.allowedConfigDirSet.has(cwd)
    ) {
      return null;
    }

    const sessionId = asString(payload.id) || basename(filePath, ".jsonl");
    const messages: AgentConversationSnapshotMessage[] = [];
    let matchedAppPrompt = false;

    for (const [index, line] of lines.entries()) {
      const record = parseJSONLine(line);
      if (asString(record?.type) !== "response_item") {
        continue;
      }

      const messagePayload = asRecord(record?.payload);
      if (!messagePayload) {
        continue;
      }

      const message = readCodexMessageText(messagePayload);
      if (!message) {
        continue;
      }

      if (message.kind === "user" && message.isAppPrompt) {
        matchedAppPrompt = true;
      }
      if (!matchedAppPrompt) {
        continue;
      }

      messages.push({
        id: asString(messagePayload.id) || `${message.kind}:${index}`,
        kind: message.kind,
        content: message.content,
        createdAt: toTimestamp(record?.timestamp, index),
      });
    }

    if (!matchedAppPrompt || messages.length === 0) {
      return null;
    }

    return {
      conversation: {
        provider: "codex",
        sessionId,
      },
      messages,
    };
  }

  private readClaudeSnapshot(
    filePath: string,
  ): AgentConversationSnapshot | null {
    const lines = readFileSync(filePath, "utf8").split(/\r?\n/).filter(Boolean);
    if (lines.length === 0) {
      return null;
    }

    const messages: AgentConversationSnapshotMessage[] = [];
    let matchedAllowedCwd = false;
    let matchedAppPrompt = false;

    for (const [index, line] of lines.entries()) {
      const payload = parseJSONLine(line);
      if (!payload) {
        continue;
      }

      const cwd = asString(payload.cwd);
      if (cwd && this.allowedConfigDirSet.has(cwd)) {
        matchedAllowedCwd = true;
      }

      const type = asString(payload.type);
      if (type === "user") {
        const message = asRecord(payload.message);
        const content = message?.content;
        if (typeof content !== "string") {
          continue;
        }

        const text = extractVisibleUserMessage(content);
        if (!text) {
          continue;
        }

        if (looksLikeAppPrompt(content)) {
          matchedAppPrompt = true;
        }
        if (!matchedAppPrompt) {
          continue;
        }

        messages.push({
          id: asString(payload.uuid) || `user:${index}`,
          kind: "user",
          content: text,
          createdAt: toTimestamp(payload.timestamp, index),
        });
        continue;
      }

      if (type !== "assistant") {
        continue;
      }
      if (!matchedAppPrompt) {
        continue;
      }

      const text = readClaudeAssistantText(payload);
      if (!text) {
        continue;
      }

      const message = asRecord(payload.message);
      messages.push({
        id:
          asString(payload.uuid) ||
          asString(message?.id) ||
          `assistant:${index}`,
        kind: "assistant",
        content: text,
        createdAt: toTimestamp(payload.timestamp, index),
      });
    }

    if (!matchedAllowedCwd || !matchedAppPrompt || messages.length === 0) {
      return null;
    }

    return {
      conversation: {
        provider: "claude",
        sessionId: basename(filePath, ".jsonl"),
      },
      messages,
    };
  }
}
