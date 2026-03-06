import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  type AgentRunEventSource,
  type AgentSQLApprovalResolveInput,
  APP_EVENTS,
  CONFIG_DIR_NAME,
  type ConnectionProfile,
  type DataEntityRef,
} from "../../shared/contracts";
import type { EventService } from "../events";
import {
  readBooleanOption as readBoolOpt,
  readStringOption,
} from "../utils/connector-options";
import {
  type AgentMCPService,
  VELODECK_MCP_BEARER_ENV,
  VELODECK_MCP_SERVER_NAME,
} from "./agent-mcp-service";
import {
  getScopeArgKeys,
  resolveMCPConnectionTerminology,
} from "./agent-mcp-tooling";
import type { ConnectorGatewayService } from "./connector-gateway-service";
import { logger } from "./logger-service";
import type { SessionService } from "./session-service";

type AgentRun = {
  runId: string;
  process: Bun.Subprocess<"ignore", "pipe", "pipe">;
  cancelled: boolean;
  resumedThreadId?: string;
};

const CODEX_BASE_ARGS = [
  "exec",
  "--json",
  "--color",
  "never",
  "--skip-git-repo-check",
  "-s",
  "workspace-write",
] as const;

export class AgentService {
  private readonly runs = new Map<string, AgentRun>();
  private readonly configDir: string;

  constructor(
    private readonly events: EventService,
    private readonly mcpService: AgentMCPService,
    private readonly sessionService: SessionService,
    private readonly connectorService: ConnectorGatewayService,
  ) {
    this.configDir = join(homedir(), CONFIG_DIR_NAME);
  }

  async startRun(
    prompt: string,
    activeEntity?: DataEntityRef,
    threadId?: string,
  ): Promise<string> {
    const cleaned = prompt.trim();
    if (!cleaned) {
      throw new Error("prompt cannot be empty");
    }

    const runId = randomBytes(8).toString("hex");
    const activeConnection = this.sessionService.getActiveConnection();
    const activeConnectionId = this.sessionService.getActiveConnectionId();
    const mcpToken = this.mcpService.registerRun(
      runId,
      activeConnectionId,
      activeConnection,
    );
    const promptWithContext = await this.buildPromptWithContext(
      cleaned,
      activeConnection,
      activeEntity,
    );

    try {
      this.mcpService.upsertManagedProjectConfig(this.configDir);
      const mcpURL = this.mcpService.getMCPURL();
      const codexExecutable = this.resolveCodexExecutable();
      const resumedThreadId = threadId?.trim() || undefined;
      const codexArgs = resumedThreadId
        ? this.buildResumeArgs(mcpURL, resumedThreadId, promptWithContext)
        : this.buildExecArgs(mcpURL, promptWithContext);

      const child = Bun.spawn([codexExecutable, ...codexArgs], {
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        cwd: this.configDir,
        env: this.buildRunEnv(mcpToken, activeConnection),
      });

      this.runs.set(runId, {
        runId,
        process: child,
        cancelled: false,
        resumedThreadId,
      });

      await this.events.emit(APP_EVENTS.agentRunStatus, {
        runId,
        status: "started",
      });

      void this.watchRun(runId);

      return runId;
    } catch (error) {
      this.mcpService.revokeRun(runId);
      throw error;
    }
  }

  cancelRun(runId: string): boolean {
    const run = this.runs.get(runId);
    if (!run) {
      return false;
    }

    run.cancelled = true;
    run.process.kill();
    return true;
  }

  cancelAllRuns(): void {
    for (const run of this.runs.values()) {
      run.cancelled = true;
      run.process.kill();
    }
  }

  async resolveSQLApproval(input: AgentSQLApprovalResolveInput): Promise<void> {
    await this.mcpService.resolveApproval(input);
  }

  private resolveCodexExecutable(): string {
    const overridePath = process.env.VELODECK_CODEX_PATH?.trim();
    if (overridePath) {
      return overridePath;
    }

    const detected = Bun.which("codex");
    if (detected) {
      return detected;
    }

    const fallback = join(homedir(), ".bun", "bin", "codex");
    if (existsSync(fallback)) {
      return fallback;
    }

    return "codex";
  }

  private async buildPromptWithContext(
    userPrompt: string,
    activeConnection: ConnectionProfile | null,
    activeEntity?: DataEntityRef,
  ): Promise<string> {
    const connectionSummary = this.describeConnection(activeConnection);
    const activeEntitySummary = this.describeActiveEntity(activeEntity);
    const dbVersion = await this.resolveConnectionVersion(activeConnection);
    const terminology = resolveMCPConnectionTerminology(activeConnection?.kind);
    const scopeKeys = getScopeArgKeys(terminology);
    const scopePrimary = terminology.scope.primaryParam;
    const scopeAliases = scopeKeys.filter((key) => key !== scopePrimary);
    const scopeAliasText =
      scopeAliases.length > 0
        ? ` (aliases: ${scopeAliases.map((key) => `\`${key}\``).join(", ")})`
        : "";
    const scopeHint = terminology.scope.hint
      ? `- ${terminology.scope.hint}`
      : "";

    const lines = [
      "You are running inside the VeloDeck desktop app.",
      "",
      "Runtime context:",
      `- Connection: ${connectionSummary}`,
      `- Database version: ${dbVersion || "unknown"}`,
      `- Focused entity in UI: ${activeEntitySummary}`,
      "",
      "Execution rules:",
      `- Discover ${terminology.scope.plural} first: \`velodeck_namespace_list\` -> \`velodeck_entity_list\` (use \`${scopePrimary}\`${scopeAliasText}) -> \`velodeck_entity_schema_get\`.`,
      `- Use \`velodeck_entity_read\` for sample ${terminology.item.singular} rows, then run \`velodeck_sql_execute\`.`,
      ...(scopeHint ? [scopeHint] : []),
      "- Return end-user output as concise Markdown.",
      "- Do not output raw JSON event objects.",
      "",
      "User request:",
      userPrompt,
    ];

    return lines.join("\n");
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

  private buildMCPConfigArgs(mcpURL: string): string[] {
    return [
      "-c",
      `mcp_servers.${VELODECK_MCP_SERVER_NAME}.url=\"${mcpURL}\"`,
      "-c",
      `mcp_servers.${VELODECK_MCP_SERVER_NAME}.bearer_token_env_var=\"${VELODECK_MCP_BEARER_ENV}\"`,
      "-c",
      `mcp_servers.${VELODECK_MCP_SERVER_NAME}.required=true`,
      "-c",
      `mcp_servers.${VELODECK_MCP_SERVER_NAME}.enabled=true`,
    ];
  }

  private buildExecArgs(mcpURL: string, promptWithContext: string): string[] {
    return [
      ...CODEX_BASE_ARGS,
      ...this.buildMCPConfigArgs(mcpURL),
      "--",
      promptWithContext,
    ];
  }

  private buildResumeArgs(
    mcpURL: string,
    threadId: string,
    promptWithContext: string,
  ): string[] {
    return [
      "exec",
      promptWithContext,
      "--json",
      "--color",
      "never",
      "--skip-git-repo-check",
      "--full-auto",
      ...this.buildMCPConfigArgs(mcpURL),
      "resume",
      threadId,
    ];
  }

  private buildRunEnv(
    mcpToken: string,
    activeConnection: ConnectionProfile | null,
  ): Record<string, string> {
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env)) {
      env[key] = String(value ?? "");
    }

    env[VELODECK_MCP_BEARER_ENV] = mcpToken;
    env.VELODECK_ACTIVE_DB_KIND = activeConnection?.kind || "";

    if (!activeConnection) {
      env.VELODECK_ACTIVE_DB_HOST = "";
      env.VELODECK_ACTIVE_DB_PORT = "";
      env.VELODECK_ACTIVE_DB_USER = "";
      env.VELODECK_ACTIVE_DB_NAME = "";
      env.VELODECK_ACTIVE_DB_TLS = "0";
      return env;
    }

    env.VELODECK_ACTIVE_DB_HOST = readStringOption(
      activeConnection.options,
      "host",
    );
    env.VELODECK_ACTIVE_DB_PORT = readStringOption(
      activeConnection.options,
      "port",
    );
    env.VELODECK_ACTIVE_DB_USER = readStringOption(
      activeConnection.options,
      "user",
    );
    env.VELODECK_ACTIVE_DB_NAME =
      readStringOption(activeConnection.options, "dbName") ||
      readStringOption(activeConnection.options, "filePath") ||
      readStringOption(activeConnection.options, "projectId");
    env.VELODECK_ACTIVE_DB_TLS = readBoolOpt(activeConnection.options, "useTLS")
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
      const stdoutTask = this.consumeStream(
        runId,
        "stdout",
        run.process.stdout,
      );
      const stderrTask = this.consumeStream(
        runId,
        "stderr",
        run.process.stderr,
      );
      const waitExit = run.process.exited;

      const results = await Promise.all([stdoutTask, stderrTask, waitExit]);
      exitCode = results[2];
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : String(error);
      logger.error(`agent run failed (${runId}): ${errorMessage}`);
    } finally {
      this.mcpService.revokeRun(runId);
      this.runs.delete(runId);
    }

    if (run.cancelled) {
      await this.events.emit(APP_EVENTS.agentRunStatus, {
        runId,
        status: "cancelled",
        exitCode,
      });
      return;
    }

    if (errorMessage || exitCode !== 0) {
      const errorText = errorMessage || `codex exited with code ${exitCode}`;
      if (run.resumedThreadId) {
        logger.warn(
          `agent run failed while resuming thread ${run.resumedThreadId}: ${errorText}`,
        );
      }
      await this.events.emit(APP_EVENTS.agentRunStatus, {
        runId,
        status: "failed",
        exitCode,
        error: errorText,
      });
      return;
    }

    await this.events.emit(APP_EVENTS.agentRunStatus, {
      runId,
      status: "completed",
      exitCode,
    });
  }

  private async consumeStream(
    runId: string,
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
        buffer = await this.flushLines(runId, source, buffer);
      }

      buffer += decoder.decode();
      if (buffer.trim().length > 0) {
        await this.emitRunEvent(runId, source, buffer.trim());
      }
    } finally {
      reader.releaseLock();
    }
  }

  private async flushLines(
    runId: string,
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
      await this.emitRunEvent(runId, source, trimmed);
    }

    return tail;
  }

  private async emitRunEvent(
    runId: string,
    source: AgentRunEventSource,
    raw: string,
  ): Promise<void> {
    const clipped =
      raw.length > 4000 ? `${raw.slice(0, 4000)}...<truncated>` : raw;
    if (source === "stderr") {
      logger.warn(`[agent:${runId}] ${source}: ${clipped}`);
    } else {
      logger.info(`[agent:${runId}] ${source}: ${clipped}`);
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = undefined;
    }

    await this.events.emit(APP_EVENTS.agentRunEvent, {
      runId,
      source,
      raw,
      parsed,
    });
  }
}
