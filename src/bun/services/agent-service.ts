import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  APP_ACTIVE_DB_ENV,
  APP_DISPLAY_NAME,
  APP_MCP_BEARER_ENV,
} from "../../shared/app-identity";
import {
  type AgentConversationHandle,
  type AgentProvider,
  type AgentRunEvent,
  type AgentRunEventSource,
  type AgentRunUIContext,
  type AgentSQLApprovalPreview,
  type AgentSQLApprovalPreviewInput,
  type AgentSQLApprovalResolveInput,
  APP_EVENTS,
  CONFIG_DIR_NAME,
  type ConnectionProfile,
  type DataEntityRef,
  MCP_TOOL_NAMES,
} from "../../shared/contracts";
import type { EventService } from "../events";
import {
  readBooleanOption as readBoolOpt,
  readStringOption,
} from "../utils/connector-options";
import { resolveAgentPATH } from "./agent-cli-env";
import type { AgentMCPService } from "./agent-mcp-service";
import {
  getItemArgKeys,
  getScopeArgKeys,
  type MCPConnectionTerminology,
  resolveMCPConnectionTerminology,
} from "./agent-mcp-tooling";
import type {
  AgentProviderAdapter,
  AgentProviderEventParser,
} from "./agent-provider-adapter";
import { ClaudeProviderAdapter } from "./agent-providers/claude-provider-adapter";
import { CodexProviderAdapter } from "./agent-providers/codex-provider-adapter";
import type { ConfigService } from "./config-service";
import type { ConnectorGatewayService } from "./connector-gateway-service";
import { logger } from "./logger-service";
import type { SchemaContextCacheService } from "./schema-context-cache-service";
import type { SessionService } from "./session-service";

type AgentRun = {
  runId: string;
  provider: AgentProvider;
  adapter: AgentProviderAdapter;
  parser: AgentProviderEventParser;
  process: Bun.Subprocess<"ignore", "pipe", "pipe">;
  cancelled: boolean;
  resumedConversation: AgentConversationHandle | null;
  stderrSummary: string[];
  stdoutLineCount: number;
  stderrLineCount: number;
  emittedEventCount: number;
};

const STDERR_SUMMARY_LIMIT = 8;
const LOG_CLIP_LIMIT = 240;
const RAW_LOG_CLIP_LIMIT = 4000;
const TOOL_INPUT_LOG_CLIP_LIMIT = 800;

type AgentPromptInput = {
  userPrompt: string;
  connectionSummary: string;
  connectionId?: string;
  activeEntitySummary: string;
  dbVersion?: string;
  terminology: MCPConnectionTerminology;
  explorerMarkdown?: string;
  schemaContextMarkdown?: string;
};

function clipForLog(input: string, limit = LOG_CLIP_LIMIT): string {
  if (input.length <= limit) {
    return input;
  }

  return `${input.slice(0, limit)}...<truncated>`;
}

function summarizeToolInputForLog(input?: Record<string, unknown>): string {
  if (!input) {
    return "none";
  }

  try {
    return clipForLog(JSON.stringify(input), TOOL_INPUT_LOG_CLIP_LIMIT);
  } catch {
    return "<unserializable>";
  }
}

export function describeAgentRunEventForLog(event: AgentRunEvent): string {
  if (event.kind === "conversation.started") {
    return `conversation.started session=${event.conversation.sessionId}`;
  }

  if (event.kind === "message.completed") {
    return `message.completed item=${event.itemId} textChars=${event.text.length}`;
  }

  if (event.kind === "tool.started") {
    return `tool.started item=${event.itemId} tool=${event.toolName} input=${summarizeToolInputForLog(
      event.input,
    )}`;
  }

  if (event.kind === "tool.completed") {
    return `tool.completed item=${event.itemId} tool=${event.toolName} status=${event.status}`;
  }

  return `log level=${event.level} userFacing=${event.userFacing ? "yes" : "no"} text=${clipForLog(
    event.text,
    LOG_CLIP_LIMIT,
  )}`;
}

export function buildAgentPrompt(input: AgentPromptInput): string {
  const scopeKeys = getScopeArgKeys(input.terminology);
  const scopePrimary = input.terminology.scope.primaryParam;
  const scopeAliases = scopeKeys.filter((key) => key !== scopePrimary);
  const scopeAliasText =
    scopeAliases.length > 0
      ? ` (aliases: ${scopeAliases.map((key) => `\`${key}\``).join(", ")})`
      : "";
  const itemPrimary = input.terminology.item.primaryParam;
  const itemKeys = getItemArgKeys(input.terminology);
  const itemAliases = itemKeys.filter((key) => key !== itemPrimary);
  const itemAliasText =
    itemAliases.length > 0
      ? ` (aliases: ${itemAliases.map((key) => `\`${key}\``).join(", ")})`
      : "";
  const scopeHint = input.terminology.scope.hint
    ? `- ${input.terminology.scope.hint}`
    : "";
  const explorerMarkdown = input.explorerMarkdown?.trim() || "";
  const schemaContextMarkdown = input.schemaContextMarkdown?.trim() || "";
  const focusedEntityShortcut =
    input.activeEntitySummary !== "none"
      ? `- If the user's request is clearly about the focused entity in UI (\`${input.activeEntitySummary}\`), skip \`${MCP_TOOL_NAMES.catalogBrowse}\`; start with \`${MCP_TOOL_NAMES.entitySchemaGet}\`, then use \`${MCP_TOOL_NAMES.sqlExecute}\` as needed.`
      : "";

  const lines = [
    `You are running inside the ${APP_DISPLAY_NAME} desktop app.`,
    "",
    "Runtime context:",
    `- Connection: ${input.connectionSummary}`,
    ...(input.connectionId ? [`- Connection ID: ${input.connectionId}`] : []),
    `- Database version: ${input.dbVersion || "unknown"}`,
    `- Focused entity in UI: ${input.activeEntitySummary}`,
    "",
    "Execution rules:",
    `- Start with \`${MCP_TOOL_NAMES.connectionInfo}\` when connection context is unclear.`,
    ...(focusedEntityShortcut ? [focusedEntityShortcut] : []),
    `- When a chart or explanation diagram would communicate better than plain text, use the \`infographic\` skill and call \`${MCP_TOOL_NAMES.presentInfographic}\` with \`syntax\` and optional \`reason\`.`,
    `- Discover catalog structure with \`${MCP_TOOL_NAMES.catalogBrowse}\`: call it without \`${scopePrimary}\` for the two-level tree, or with \`${scopePrimary}\`${scopeAliasText} to narrow to one ${input.terminology.scope.singular}.`,
    `- If \`${MCP_TOOL_NAMES.catalogBrowse}\` returns \`truncated=true\`, narrow to one ${input.terminology.scope.singular} before continuing.`,
    `- Use \`${MCP_TOOL_NAMES.entitySchemaGet}\` with \`${scopePrimary}\`${scopeAliasText} and \`${itemPrimary}\`${itemAliasText} to inspect one ${input.terminology.item.singular}, then use \`${MCP_TOOL_NAMES.sqlExecute}\` for sample rows and all reads/writes.`,
    ...(scopeHint ? [scopeHint] : []),
    "- Return end-user output as concise Markdown.",
    "- Do not dump raw infographic syntax into the markdown reply.",
    "- Do not output raw JSON event objects.",
  ];

  if (explorerMarkdown) {
    lines.push("", explorerMarkdown);
  }

  if (schemaContextMarkdown) {
    lines.push("", schemaContextMarkdown);
  }

  lines.push("", "User request:", input.userPrompt);
  return lines.join("\n");
}

export class AgentService {
  private readonly runs = new Map<string, AgentRun>();
  private readonly configDir: string;
  private readonly adapters: Record<AgentProvider, AgentProviderAdapter>;
  private rawAgentLogsEnabled: Promise<boolean> | null = null;

  constructor(
    private readonly events: EventService,
    private readonly mcpService: AgentMCPService,
    private readonly sessionService: SessionService,
    private readonly connectorService: ConnectorGatewayService,
    private readonly configService: ConfigService,
    private readonly schemaContextCacheService: SchemaContextCacheService,
  ) {
    this.configDir = join(homedir(), CONFIG_DIR_NAME);
    this.adapters = {
      codex: new CodexProviderAdapter(),
      claude: new ClaudeProviderAdapter(),
    };
  }

  async startRun(
    prompt: string,
    activeEntity?: DataEntityRef,
    conversation?: AgentConversationHandle,
    uiContext?: AgentRunUIContext,
  ): Promise<string> {
    const cleaned = prompt.trim();
    if (!cleaned) {
      throw new Error("prompt cannot be empty");
    }

    const runId = randomBytes(8).toString("hex");
    const provider = this.configService.getAgentSettings().provider;
    const adapter = this.adapters[provider];
    const activeConnection = this.sessionService.getActiveConnection();
    const activeDisplayConnection =
      this.sessionService.getActiveDisplayConnection();
    const activeConnectionId = this.sessionService.getActiveConnectionId();
    const mcpToken = this.mcpService.registerRun(
      runId,
      activeConnectionId,
      activeConnection,
    );
    const promptWithContext = await this.buildPromptWithContext(
      cleaned,
      activeDisplayConnection,
      activeConnection,
      activeEntity,
      uiContext,
    );
    const resumedConversation =
      conversation && conversation.provider === provider ? conversation : null;

    try {
      const launch = adapter.prepareRun({
        prompt: promptWithContext,
        conversation: resumedConversation,
        configDir: this.configDir,
        mcpURL: this.mcpService.getMCPURL(),
      });
      logger.info(
        `[agent:${runId}:${provider}] start requested connection=${activeConnectionId || "none"} entity=${this.describeActiveEntity(
          activeEntity,
        )} resume=${resumedConversation?.sessionId || "none"} promptChars=${cleaned.length}`,
      );
      logger.info(
        `[agent:${runId}:${provider}] launch executable=${launch.executable} cwd=${launch.cwd} args=${this.summarizeLaunchArgs(
          launch.args,
        )}`,
      );
      const child = Bun.spawn([launch.executable, ...launch.args], {
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        cwd: launch.cwd,
        env: {
          ...this.buildRunEnv(mcpToken, activeDisplayConnection),
          ...(launch.env || {}),
        },
      });
      logger.info(
        `[agent:${runId}:${provider}] spawned pid=${child.pid ?? "unknown"}`,
      );

      this.runs.set(runId, {
        runId,
        provider,
        adapter,
        parser: adapter.createEventParser(),
        process: child,
        cancelled: false,
        resumedConversation,
        stderrSummary: [],
        stdoutLineCount: 0,
        stderrLineCount: 0,
        emittedEventCount: 0,
      });

      await this.events.emit(APP_EVENTS.agentRunStatus, {
        runId,
        status: "started",
      });

      void this.watchRun(runId);
      return runId;
    } catch (error) {
      this.mcpService.revokeRun(runId);
      logger.error(
        `[agent:${runId}:${provider}] failed before spawn: ${clipForLog(
          error instanceof Error ? error.message : String(error),
          800,
        )}`,
      );
      throw error;
    }
  }

  cancelRun(runId: string, reason = "unspecified"): boolean {
    const run = this.runs.get(runId);
    if (!run) {
      logger.warn(
        `[agent:${runId}] cancel requested for missing run reason=${reason}`,
      );
      return false;
    }

    logger.info(
      `[agent:${runId}:${run.provider}] cancel requested reason=${reason}`,
    );
    run.cancelled = true;
    run.process.kill();
    return true;
  }

  cancelAllRuns(reason = "unspecified"): void {
    for (const [runId, run] of this.runs.entries()) {
      logger.info(
        `[agent:${runId}:${run.provider}] cancel requested reason=${reason}`,
      );
      run.cancelled = true;
      run.process.kill();
    }
  }

  async resolveSQLApproval(input: AgentSQLApprovalResolveInput): Promise<void> {
    await this.mcpService.resolveApproval(input);
  }

  async previewSQLApproval(
    input: AgentSQLApprovalPreviewInput,
  ): Promise<AgentSQLApprovalPreview> {
    return this.mcpService.previewApproval(input);
  }

  private async buildPromptWithContext(
    userPrompt: string,
    activeDisplayConnection: ConnectionProfile | null,
    activeConnection: ConnectionProfile | null,
    activeEntity?: DataEntityRef,
    uiContext?: AgentRunUIContext,
  ): Promise<string> {
    const connectionSummary = this.describeConnection(activeDisplayConnection);
    const activeEntitySummary = this.describeActiveEntity(activeEntity);
    const dbVersion = await this.resolveConnectionVersion(activeConnection);
    const terminology = resolveMCPConnectionTerminology(
      activeDisplayConnection?.kind,
    );
    const activeConnectionId = this.sessionService.getActiveConnectionId();
    const schemaContextMarkdown = activeConnectionId
      ? await this.schemaContextCacheService.renderPromptMarkdown(
          activeConnectionId,
          { activeEntity },
        )
      : "";
    return buildAgentPrompt({
      userPrompt,
      connectionSummary,
      connectionId: activeConnectionId || undefined,
      activeEntitySummary,
      dbVersion,
      terminology,
      explorerMarkdown: uiContext?.explorerMarkdown,
      schemaContextMarkdown,
    });
  }

  private async resolveConnectionVersion(
    activeConnection: ConnectionProfile | null,
  ): Promise<string> {
    if (!activeConnection) {
      return "";
    }

    try {
      return await this.connectorService.getVersion(activeConnection);
    } catch (error) {
      logger.warn(
        `failed to resolve DB version for prompt context: ${String(error)}`,
      );
      return "";
    }
  }

  private describeConnection(
    activeConnection: ConnectionProfile | null,
  ): string {
    if (!activeConnection) {
      return "none";
    }

    const host = readStringOption(activeConnection.options, "host");
    const port = readStringOption(activeConnection.options, "port");
    const user = readStringOption(activeConnection.options, "user");
    const dbName = readStringOption(activeConnection.options, "dbName");
    const filePath = readStringOption(activeConnection.options, "filePath");
    const projectId = readStringOption(activeConnection.options, "projectId");

    if (host || port) {
      return `${activeConnection.kind} ${user}@${host}:${port}/${dbName}`;
    }

    if (filePath) {
      return `${activeConnection.kind} file=${filePath}`;
    }

    if (projectId) {
      return `${activeConnection.kind} project=${projectId}`;
    }

    return activeConnection.kind;
  }

  private describeActiveEntity(entity?: DataEntityRef): string {
    if (!entity) {
      return "none";
    }

    const namespaceTitle = entity.namespaceDisplayName || entity.namespace;
    const qualified = namespaceTitle
      ? `${namespaceTitle}.${entity.name}`
      : entity.name;
    return `${entity.entityType} ${qualified}`;
  }

  private buildRunEnv(
    mcpToken: string,
    activeConnection: ConnectionProfile | null,
  ): Record<string, string> {
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env)) {
      env[key] = String(value ?? "");
    }

    const agentPATH = resolveAgentPATH();
    if (agentPATH) {
      env.PATH = agentPATH;
    }

    env[APP_MCP_BEARER_ENV] = mcpToken;
    env[APP_ACTIVE_DB_ENV.kind] = activeConnection?.kind || "";

    if (!activeConnection) {
      env[APP_ACTIVE_DB_ENV.host] = "";
      env[APP_ACTIVE_DB_ENV.port] = "";
      env[APP_ACTIVE_DB_ENV.user] = "";
      env[APP_ACTIVE_DB_ENV.name] = "";
      env[APP_ACTIVE_DB_ENV.tls] = "0";
      return env;
    }

    env[APP_ACTIVE_DB_ENV.host] = readStringOption(
      activeConnection.options,
      "host",
    );
    env[APP_ACTIVE_DB_ENV.port] = readStringOption(
      activeConnection.options,
      "port",
    );
    env[APP_ACTIVE_DB_ENV.user] = readStringOption(
      activeConnection.options,
      "user",
    );
    env[APP_ACTIVE_DB_ENV.name] =
      readStringOption(activeConnection.options, "dbName") ||
      readStringOption(activeConnection.options, "filePath") ||
      readStringOption(activeConnection.options, "projectId");
    env[APP_ACTIVE_DB_ENV.tls] = readBoolOpt(activeConnection.options, "useTLS")
      ? "1"
      : "0";

    return env;
  }

  private async watchRun(runId: string): Promise<void> {
    const run = this.runs.get(runId);
    if (!run) {
      return;
    }

    let exitCode = -1;
    let errorMessage = "";

    try {
      logger.info(`[agent:${runId}:${run.provider}] watch started`);
      const stdoutTask = this.consumeStream(run, "stdout", run.process.stdout);
      const stderrTask = this.consumeStream(run, "stderr", run.process.stderr);
      const waitExit = run.process.exited;

      const results = await Promise.all([stdoutTask, stderrTask, waitExit]);
      exitCode = results[2];

      await this.emitRunEvents(run, run.parser.flush(), "flush");
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : String(error);
      logger.error(
        `[agent:${runId}:${run.provider}] watch failed: ${clipForLog(
          errorMessage,
          800,
        )}`,
      );
    } finally {
      this.mcpService.revokeRun(runId);
      this.runs.delete(runId);
    }

    if (run.cancelled) {
      logger.info(
        `[agent:${runId}:${run.provider}] cancelled exitCode=${exitCode} stdoutLines=${run.stdoutLineCount} stderrLines=${run.stderrLineCount} events=${run.emittedEventCount}`,
      );
      await this.events.emit(APP_EVENTS.agentRunStatus, {
        runId,
        status: "cancelled",
        exitCode,
      });
      return;
    }

    if (errorMessage || exitCode !== 0) {
      const errorText =
        errorMessage ||
        run.adapter.formatExitError(exitCode, run.stderrSummary.at(-1) || "");
      logger.error(
        `[agent:${runId}:${run.provider}] failed exitCode=${exitCode} stdoutLines=${run.stdoutLineCount} stderrLines=${run.stderrLineCount} events=${run.emittedEventCount} error=${clipForLog(
          errorText,
          800,
        )}`,
      );
      await this.events.emit(APP_EVENTS.agentRunStatus, {
        runId,
        status: "failed",
        exitCode,
        error: errorText,
        clearConversation:
          Boolean(run.resumedConversation) &&
          run.adapter.shouldClearConversation(errorText),
      });
      return;
    }

    if (run.emittedEventCount === 0) {
      logger.warn(
        `[agent:${runId}:${run.provider}] completed with no normalized events stdoutLines=${run.stdoutLineCount} stderrLines=${run.stderrLineCount}`,
      );
    }
    logger.info(
      `[agent:${runId}:${run.provider}] completed exitCode=${exitCode} stdoutLines=${run.stdoutLineCount} stderrLines=${run.stderrLineCount} events=${run.emittedEventCount}`,
    );
    await this.events.emit(APP_EVENTS.agentRunStatus, {
      runId,
      status: "completed",
      exitCode,
    });
  }

  private async consumeStream(
    run: AgentRun,
    source: AgentRunEventSource,
    stream: ReadableStream<Uint8Array>,
  ): Promise<void> {
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }

        buffer += decoder.decode(value, { stream: true });
        buffer = await this.flushLines(run, source, buffer);
      }

      buffer += decoder.decode();
      const trimmed = buffer.trim();
      if (trimmed.length > 0) {
        await this.handleLine(run, source, trimmed);
      }
    } finally {
      reader.releaseLock();
    }
  }

  private async flushLines(
    run: AgentRun,
    source: AgentRunEventSource,
    content: string,
  ): Promise<string> {
    const lines = content.split(/\r?\n/);
    const tail = lines.pop() ?? "";

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) {
        continue;
      }
      await this.handleLine(run, source, trimmed);
    }

    return tail;
  }

  private async handleLine(
    run: AgentRun,
    source: AgentRunEventSource,
    line: string,
  ): Promise<void> {
    if (source === "stderr") {
      run.stderrLineCount += 1;
    } else {
      run.stdoutLineCount += 1;
    }

    const events = run.parser.parseLine(source, line);
    const rawLogsEnabled = await this.shouldLogRawAgentLines();

    if (source === "stderr") {
      this.pushStderrSummary(run, line);
    }

    if (rawLogsEnabled || source === "stderr") {
      const clipped = clipForLog(line, RAW_LOG_CLIP_LIMIT);
      if (source === "stderr") {
        logger.warn(
          `[agent:${run.runId}:${run.provider}] ${source}: ${clipped}`,
        );
      } else {
        logger.info(
          `[agent:${run.runId}:${run.provider}] ${source}: ${clipped}`,
        );
      }
    }

    await this.emitRunEvents(run, events, source);
  }

  private pushStderrSummary(run: AgentRun, line: string): void {
    if (!line.trim()) {
      return;
    }

    run.stderrSummary.push(line.trim());
    if (run.stderrSummary.length > STDERR_SUMMARY_LIMIT) {
      run.stderrSummary.shift();
    }
  }

  private async emitRunEvents(
    run: AgentRun,
    events: AgentRunEvent[],
    source: AgentRunEventSource | "flush",
  ): Promise<void> {
    if (events.length === 0) {
      return;
    }

    for (const event of events) {
      run.emittedEventCount += 1;
      logger.info(
        `[agent:${run.runId}:${run.provider}] normalized(${source}): ${describeAgentRunEventForLog(event)}`,
      );
      await this.events.emit(APP_EVENTS.agentRunEvent, {
        runId: run.runId,
        provider: run.provider,
        event,
      });
    }
  }

  private async shouldLogRawAgentLines(): Promise<boolean> {
    if (!this.rawAgentLogsEnabled) {
      this.rawAgentLogsEnabled = import("electrobun/bun")
        .then(({ Updater }) => Updater.localInfo.channel())
        .then((channel) => channel === "dev")
        .catch(() => process.env.NODE_ENV !== "production");
    }

    return this.rawAgentLogsEnabled;
  }

  private summarizeLaunchArgs(args: string[]): string {
    const preview = args
      .slice(0, 16)
      .map((arg) => this.sanitizeLaunchArg(arg))
      .join(" ");

    if (args.length <= 16) {
      return preview;
    }

    return `${preview} ...(${args.length - 16} more)`;
  }

  private sanitizeLaunchArg(arg: string): string {
    if (!arg) {
      return '""';
    }

    if (arg.includes("\n")) {
      return `<multiline:${arg.length} chars>`;
    }

    if (arg.startsWith("{") && arg.includes(APP_MCP_BEARER_ENV)) {
      return "<mcp-config>";
    }

    if (arg.length > 160) {
      return `<arg:${arg.length} chars>`;
    }

    return arg;
  }
}
