export const APP_DISPLAY_NAME = "BaseDeck";
export const APP_SLUG = "basedeck";
export const APP_BUNDLE_IDENTIFIER = "com.zoubingwu.basedeck";
export const CONFIG_DIR_NAME = ".basedeck";
export const LOG_FILE_NAME = "basedeck.log";
export const SAVED_SQL_DIR_NAME = "saved-sql";
export const DEFAULT_WEBSITE_URL = "https://basedeck.app";

export const DEFAULT_SOURCE_REPOSITORY = "zoubingwu/basedeck";
export const DEFAULT_PUBLIC_RELEASE_REPOSITORY = "zoubingwu/basedeck-releases";
export const DEFAULT_RELEASE_BASE_URL = `https://github.com/${DEFAULT_PUBLIC_RELEASE_REPOSITORY}/releases/latest/download`;

export const APP_ENV_PREFIX = "BASEDECK";
export const APP_RELEASE_BASE_URL_ENV = `${APP_ENV_PREFIX}_RELEASE_BASE_URL`;
export const APP_WEBSITE_URL_ENV = `${APP_ENV_PREFIX}_WEBSITE_URL`;
export const APP_CODEX_PATH_ENV = `${APP_ENV_PREFIX}_CODEX_PATH`;
export const APP_CLAUDE_PATH_ENV = `${APP_ENV_PREFIX}_CLAUDE_PATH`;
export const APP_KEYCHAIN_NODE_PATH_ENV = `${APP_ENV_PREFIX}_KEYCHAIN_NODE_PATH`;
export const AUTH_PROMPT_BINARY_NAME = APP_DISPLAY_NAME;
export const APP_AUTH_PROMPT_PATH_ENV = `${APP_ENV_PREFIX}_AUTH_PROMPT_PATH`;

export const APP_MCP_SERVER_NAME = `${APP_SLUG}_sql`;
export const APP_MCP_SERVER_INFO_NAME = `${APP_SLUG}-agent-sql-mcp`;
export const APP_MCP_BEARER_ENV = `${APP_ENV_PREFIX}_MCP_BEARER`;

/* App-run env contract for local CLI agents. */
export const APP_ACTIVE_DB_ENV = {
  kind: `${APP_ENV_PREFIX}_ACTIVE_DB_KIND`,
  host: `${APP_ENV_PREFIX}_ACTIVE_DB_HOST`,
  port: `${APP_ENV_PREFIX}_ACTIVE_DB_PORT`,
  user: `${APP_ENV_PREFIX}_ACTIVE_DB_USER`,
  name: `${APP_ENV_PREFIX}_ACTIVE_DB_NAME`,
  tls: `${APP_ENV_PREFIX}_ACTIVE_DB_TLS`,
} as const;
