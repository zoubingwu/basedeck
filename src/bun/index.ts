import { release as getOperatingSystemRelease } from "node:os";
import { basename, dirname } from "node:path";
import Electrobun, {
  ApplicationMenu,
  type ApplicationMenuItemConfig,
  BrowserWindow,
  Updater,
  Utils,
} from "electrobun/bun";
import { APP_DISPLAY_NAME } from "../shared/app-identity";
import { APP_EVENTS } from "../shared/contracts";
import { APP_VERSION } from "./app-meta";
import { events } from "./events";
import {
  buildFeedbackMailtoUrl,
  FEEDBACK_EMAIL_ADDRESS,
  formatFeedbackOsInfo,
} from "./feedback-link";
import {
  configService,
  createBunRPC,
  devFlagsService,
  disconnectCurrentSession,
  telemetryService,
  toEffectiveLicenseState,
  updaterService,
} from "./rpc";
import { BundledSkillService } from "./services/bundled-skill-service";
import { logger } from "./services/logger-service";
import {
  applyWindowsProcessBranding,
  applyWindowsWindowBranding,
  resolveBundledWindowsIconPath,
} from "./services/windows-shell-branding";
import {
  WINDOWS_TRAY_ACTIONS,
  type WindowsTrayAction,
  WindowsTrayService,
} from "./services/windows-tray-service";

const APP_TITLE = APP_DISPLAY_NAME;
const DEV_SERVER_PORT = 5173;
const DEV_SERVER_URL = `http://localhost:${DEV_SERVER_PORT}`;
const PROD_VIEW_URL = "views://mainview/index.html";
const DEFAULT_WINDOW_X = 200;
const DEFAULT_WINDOW_Y = 200;
const MIN_VISIBLE_X = 20;
const MIN_VISIBLE_Y = 60;
const MIN_WINDOW_WIDTH = 800;
const MIN_WINDOW_HEIGHT = 560;
const APP_MENU_ACTIONS = {
  openSettings: "app-menu:open-settings",
  sendFeedback: "app-menu:send-feedback",
  checkForUpdates: "app-menu:check-for-updates",
  toggleDevLicenseCheckBypass: "app-menu:toggle-dev-license-check-bypass",
  openDevTools: "app-menu:open-devtools",
} as const;

type AppMenuAction = (typeof APP_MENU_ACTIONS)[keyof typeof APP_MENU_ACTIONS];

let mainWindow: BrowserWindow<any> | null = null;
let windowsTrayService: WindowsTrayService | null = null;
let appMenuListenerAttached = false;
let beforeQuitListenerAttached = false;
let updateCheckInProgress = false;
let showDevelopMenu = false;
let isQuitting = false;

process.title = APP_DISPLAY_NAME;

try {
  applyWindowsProcessBranding();
} catch (error) {
  logger.warn(
    `failed to apply Windows process branding: ${toErrorMessage(error)}`,
  );
}

try {
  new BundledSkillService().installBundledSkills();
} catch (error) {
  logger.warn(`failed to install bundled skills: ${toErrorMessage(error)}`);
}

function toErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}

function normalizeMenuAction(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parseAppMenuAction(payload: unknown): AppMenuAction | null {
  if (!payload || typeof payload !== "object") {
    return null;
  }

  const record = payload as {
    action?: unknown;
    data?: { action?: unknown } | null;
  };
  const action =
    normalizeMenuAction(record.action) ??
    normalizeMenuAction(record.data?.action);

  if (
    action === APP_MENU_ACTIONS.openSettings ||
    action === APP_MENU_ACTIONS.sendFeedback ||
    action === APP_MENU_ACTIONS.checkForUpdates ||
    action === APP_MENU_ACTIONS.toggleDevLicenseCheckBypass ||
    action === APP_MENU_ACTIONS.openDevTools
  ) {
    return action;
  }

  return null;
}

async function handleCheckForUpdatesMenuAction(): Promise<void> {
  if (updateCheckInProgress) {
    return;
  }

  updateCheckInProgress = true;

  try {
    const checkResult = await updaterService.checkForUpdate();

    if (checkResult.error) {
      await Utils.showMessageBox({
        type: "warning",
        title: "Cannot Check for Updates",
        message: checkResult.error,
      });
      return;
    }

    if (!checkResult.updateAvailable) {
      await Utils.showMessageBox({
        type: "info",
        title: `${APP_TITLE} Is Up to Date`,
        message: "You are running the latest version.",
      });
      return;
    }

    const updateVersion = checkResult.version.trim() || "a newer version";

    if (checkResult.updateReady) {
      const { response: installChoice } = await Utils.showMessageBox({
        type: "question",
        title: "Update Ready",
        message: "Restart and install the update now?",
        detail: `${APP_TITLE} will relaunch after the update is applied.`,
        buttons: ["Restart and Install", "Later"],
        defaultId: 0,
        cancelId: 1,
      });

      if (installChoice === 0) {
        await updaterService.applyUpdate();
      }
      return;
    }

    const { response: downloadChoice } = await Utils.showMessageBox({
      type: "question",
      title: "Update Available",
      message: `${APP_TITLE} ${updateVersion} is available.`,
      detail:
        "Download the update now? You can choose to restart after it is ready.",
      buttons: ["Download", "Later"],
      defaultId: 0,
      cancelId: 1,
    });

    if (downloadChoice !== 0) {
      return;
    }

    const downloadResult = await updaterService.downloadUpdate();

    if (downloadResult.error) {
      await Utils.showMessageBox({
        type: "error",
        title: "Update Download Failed",
        message: downloadResult.error,
      });
      return;
    }

    if (!downloadResult.updateReady) {
      await Utils.showMessageBox({
        type: "info",
        title: "Update Downloading",
        message: "The update is downloading in the background.",
      });
      return;
    }

    const { response: installChoice } = await Utils.showMessageBox({
      type: "question",
      title: "Update Ready",
      message: "Restart and install the update now?",
      detail: `${APP_TITLE} will relaunch after the update is applied.`,
      buttons: ["Restart and Install", "Later"],
      defaultId: 0,
      cancelId: 1,
    });

    if (installChoice === 0) {
      await updaterService.applyUpdate();
    }
  } catch (error) {
    const message = toErrorMessage(error);
    logger.warn(`check-for-updates menu action failed: ${message}`);
    await Utils.showMessageBox({
      type: "error",
      title: "Update Check Failed",
      message,
    });
  } finally {
    updateCheckInProgress = false;
  }
}

function handleOpenDevToolsMenuAction(): void {
  if (!mainWindow) {
    logger.warn("open-devtools menu action ignored: main window is not ready");
    return;
  }

  mainWindow.webview.openDevTools();
}

async function handleToggleDevLicenseCheckBypassMenuAction(): Promise<void> {
  const enabled = devFlagsService.toggleLicenseCheckBypass();
  installApplicationMenu(showDevelopMenu);
  logger.info(`dev license check bypass ${enabled ? "enabled" : "disabled"}`);
  await events.emit(
    APP_EVENTS.appLicenseStateChanged,
    toEffectiveLicenseState(),
  );
}

async function handleSendFeedbackMenuAction(): Promise<void> {
  const osInfo = formatFeedbackOsInfo(
    process.platform,
    getOperatingSystemRelease(),
    process.arch,
  );
  let feedbackMailtoUrl = buildFeedbackMailtoUrl({
    appVersion: APP_VERSION,
    buildChannel: "unknown",
    osInfo,
  });

  try {
    const { version: appVersion, channel: buildChannel } =
      await updaterService.getLocalInfo();
    feedbackMailtoUrl = buildFeedbackMailtoUrl({
      appVersion,
      buildChannel,
      osInfo,
    });
  } catch (error) {
    logger.warn(
      `failed to resolve feedback metadata, using fallback values: ${toErrorMessage(error)}`,
    );
  }

  try {
    const opened = await Utils.openExternal(feedbackMailtoUrl);
    if (opened) {
      return;
    }
  } catch (error) {
    logger.warn(`send-feedback menu action failed: ${toErrorMessage(error)}`);
  }

  await Utils.showMessageBox({
    type: "error",
    title: "Unable to Open Email App",
    message:
      "BaseDeck could not open your email app. Send your feedback to the address below.",
    detail: FEEDBACK_EMAIL_ADDRESS,
  });
}

async function restoreOrCreateMainWindow(): Promise<void> {
  if (mainWindow) {
    if (mainWindow.isMinimized()) {
      mainWindow.unminimize();
    }
    mainWindow.focus();
    return;
  }

  await createMainWindow();
}

async function handleWindowsTrayAction(
  action: WindowsTrayAction,
): Promise<void> {
  switch (action) {
    case WINDOWS_TRAY_ACTIONS.openBaseDeck: {
      await restoreOrCreateMainWindow();
      return;
    }
    case WINDOWS_TRAY_ACTIONS.sendFeedback: {
      await handleSendFeedbackMenuAction();
      return;
    }
    case WINDOWS_TRAY_ACTIONS.checkForUpdates: {
      await handleCheckForUpdatesMenuAction();
      return;
    }
    case WINDOWS_TRAY_ACTIONS.quit: {
      isQuitting = true;
      windowsTrayService?.dispose();
      windowsTrayService = null;
      Utils.quit();
      return;
    }
  }
}

async function showWindowsTrayNoticeOnce(): Promise<void> {
  if (process.platform !== "win32") {
    return;
  }

  if (configService.getShellSettings().windowsTrayNoticeShown) {
    return;
  }

  await Utils.showMessageBox({
    type: "info",
    title: "BaseDeck Is Still Running",
    message:
      "BaseDeck stays available in the system tray after you close the window.",
    detail: "Use the tray icon menu to reopen BaseDeck or quit the app.",
  });

  configService.saveShellSettings({
    windowsTrayNoticeShown: true,
  });
}

function ensureWindowsTrayService(): void {
  if (process.platform !== "win32" || windowsTrayService) {
    return;
  }

  const trayIconPath = resolveBundledWindowsIconPath();
  if (!trayIconPath) {
    logger.warn(
      "windows tray icon was not found; falling back to default icon",
    );
  }

  windowsTrayService = new WindowsTrayService({
    iconPath: trayIconPath ?? "",
    onAction: handleWindowsTrayAction,
  });
  windowsTrayService.initialize();

  if (!windowsTrayService.isReady()) {
    logger.warn(
      "windows tray is unavailable; BaseDeck will quit when the last window closes",
    );
    windowsTrayService = null;
  }
}

async function handleAppMenuAction(action: AppMenuAction): Promise<void> {
  switch (action) {
    case APP_MENU_ACTIONS.openSettings: {
      await events.emit(APP_EVENTS.appSettingsRequested, null);
      return;
    }
    case APP_MENU_ACTIONS.sendFeedback: {
      await handleSendFeedbackMenuAction();
      return;
    }
    case APP_MENU_ACTIONS.checkForUpdates: {
      await handleCheckForUpdatesMenuAction();
      return;
    }
    case APP_MENU_ACTIONS.toggleDevLicenseCheckBypass: {
      await handleToggleDevLicenseCheckBypassMenuAction();
      return;
    }
    case APP_MENU_ACTIONS.openDevTools: {
      handleOpenDevToolsMenuAction();
      return;
    }
  }
}

function installApplicationMenu(showDevTools: boolean) {
  if (process.platform !== "darwin") {
    return;
  }

  showDevelopMenu = showDevTools;
  const menu: ApplicationMenuItemConfig[] = [
    {
      submenu: [
        { role: "about" },
        { type: "separator" },
        {
          label: "Settings...",
          action: APP_MENU_ACTIONS.openSettings,
          accelerator: ",",
        },
        {
          label: "Check for Updates...",
          action: APP_MENU_ACTIONS.checkForUpdates,
        },
        { type: "separator" },
        {
          label: "Services",
          submenu: [{ label: "No Services Available", enabled: false }],
        },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "showAll" },
        { type: "separator" },
        { role: "quit", accelerator: "q" },
      ],
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "pasteAndMatchStyle" },
        { role: "delete" },
        { role: "selectAll" },
      ],
    },
    {
      label: "Help",
      submenu: [
        {
          label: "Send Feedback...",
          action: APP_MENU_ACTIONS.sendFeedback,
        },
      ],
    },
  ];

  if (showDevTools) {
    menu.push({
      label: "Develop",
      submenu: [
        {
          label: devFlagsService.isLicenseCheckBypassed()
            ? "Disable License Check Bypass"
            : "Enable License Check Bypass",
          action: APP_MENU_ACTIONS.toggleDevLicenseCheckBypass,
        },
        { type: "separator" },
        {
          label: "Open DevTools",
          action: APP_MENU_ACTIONS.openDevTools,
          accelerator: "Alt+Command+I",
        },
      ],
    });
  }

  ApplicationMenu.setApplicationMenu(menu);

  if (appMenuListenerAttached) {
    return;
  }

  ApplicationMenu.on("application-menu-clicked", (payload: unknown) => {
    const action = parseAppMenuAction(payload);
    if (!action) {
      return;
    }

    void handleAppMenuAction(action);
  });

  appMenuListenerAttached = true;
}

function installWindowsInitialViewportNudge(window: BrowserWindow<any>): void {
  if (process.platform !== "win32") {
    return;
  }

  let applied = false;

  window.webview.on("dom-ready", () => {
    if (applied || window.isMaximized() || window.isFullScreen()) {
      return;
    }

    applied = true;

    const { width, height } = window.getSize();
    if (width <= 0 || height <= 0) {
      return;
    }

    window.setSize(width + 1, height);
    setTimeout(() => {
      if (
        mainWindow !== window ||
        window.isMaximized() ||
        window.isFullScreen()
      ) {
        return;
      }

      window.setSize(width, height);
    }, 0);
  });
}

function normalizeCoordinate(
  value: number | undefined,
  fallback: number,
  min: number,
): number {
  if (value === undefined || value === -1 || !Number.isFinite(value)) {
    return fallback;
  }
  return value < min ? fallback : value;
}

function normalizeSize(
  value: number | undefined,
  fallback: number,
  min: number,
): number {
  if (value === undefined || !Number.isFinite(value)) {
    return fallback;
  }
  return value < min ? fallback : value;
}

function persistMainWindowSettings() {
  if (!mainWindow) {
    return;
  }

  const frame = mainWindow.getFrame();
  configService.saveWindowSettings({
    width: frame.width,
    height: frame.height,
    x: frame.x,
    y: frame.y,
    isMaximized: mainWindow.isMaximized(),
  });
}

async function getMainViewUrl(channel: string): Promise<string> {
  if (channel === "dev") {
    try {
      await fetch(DEV_SERVER_URL, { method: "HEAD" });
      logger.info(`HMR enabled: ${DEV_SERVER_URL}`);
      return DEV_SERVER_URL;
    } catch {
      logger.info("Vite dev server not running; fallback to bundled view");
    }
  }

  return PROD_VIEW_URL;
}

async function createMainWindow(): Promise<string | null> {
  if (mainWindow) {
    mainWindow.focus();
    return null;
  }

  const windowSettings = configService.getWindowSettings();
  const channel = await Updater.localInfo.channel();
  const url = await getMainViewUrl(channel);

  // app menu logic must put here https://github.com/blackboardsh/electrobun/issues/136
  installApplicationMenu(channel === "dev");

  const frameX = normalizeCoordinate(
    windowSettings.x,
    DEFAULT_WINDOW_X,
    MIN_VISIBLE_X,
  );
  const frameY = normalizeCoordinate(
    windowSettings.y,
    DEFAULT_WINDOW_Y,
    MIN_VISIBLE_Y,
  );
  const frameWidth = normalizeSize(
    windowSettings.width,
    1024,
    MIN_WINDOW_WIDTH,
  );
  const frameHeight = normalizeSize(
    windowSettings.height,
    768,
    MIN_WINDOW_HEIGHT,
  );

  const rpc = createBunRPC({
    isMaximised: () => Boolean(mainWindow?.isMaximized()),
    maximise: () => {
      mainWindow?.maximize();
    },
    unmaximise: () => {
      mainWindow?.unmaximize();
    },
    readClipboardText: () => Utils.clipboardReadText() ?? "",
    pickSQLiteFile: async (currentPath: string) => {
      const startingFolder = currentPath.trim()
        ? dirname(currentPath.trim())
        : "~/";
      const picked = await Utils.openFileDialog({
        startingFolder,
        allowedFileTypes: "sqlite,db,db3",
        canChooseFiles: true,
        canChooseDirectory: false,
        allowsMultipleSelection: false,
      });
      return picked[0] || "";
    },
    pickPrivateKeyFile: async (currentPath: string) => {
      const startingFolder = currentPath.trim()
        ? dirname(currentPath.trim())
        : "~/.ssh";
      const picked = await Utils.openFileDialog({
        startingFolder,
        canChooseFiles: true,
        canChooseDirectory: false,
        allowsMultipleSelection: false,
      });
      return picked[0] || "";
    },
    pickBigQueryCredentialFile: async (currentPath: string) => {
      const startingFolder = currentPath.trim()
        ? dirname(currentPath.trim())
        : "~/";
      const picked = await Utils.openFileDialog({
        startingFolder,
        allowedFileTypes: "json",
        canChooseFiles: true,
        canChooseDirectory: false,
        allowsMultipleSelection: false,
      });
      const selectedPath = picked[0] || "";

      if (!selectedPath) {
        return "";
      }

      return {
        fileName: basename(selectedPath),
        path: selectedPath,
      };
    },
  });

  mainWindow = new BrowserWindow({
    title: APP_TITLE,
    url,
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
    frame: {
      x: frameX,
      y: frameY,
      width: frameWidth,
      height: frameHeight,
    },
    rpc,
  });

  installWindowsInitialViewportNudge(mainWindow);

  try {
    applyWindowsWindowBranding(mainWindow);
  } catch (error) {
    logger.warn(
      `failed to apply Windows window branding: ${toErrorMessage(error)}`,
    );
  }

  logger.info(
    `[window-debug] frame=(${frameX},${frameY},${frameWidth},${frameHeight})`,
  );

  events.attachWindow(mainWindow);

  if (windowSettings.isMaximized) {
    mainWindow.maximize();
  }

  mainWindow.on("close", () => {
    persistMainWindowSettings();
    mainWindow = null;

    if (process.platform === "win32" && !isQuitting && windowsTrayService) {
      void showWindowsTrayNoticeOnce();
      return;
    }

    if (!isQuitting) {
      Utils.quit();
    }
  });

  logger.info("Electrobun window created");
  return channel;
}

ensureWindowsTrayService();
const startupChannel = await createMainWindow();
if (startupChannel !== null && startupChannel !== "dev") {
  void telemetryService.reportStartup(startupChannel);
}

Electrobun.events.on("before-quit", () => {
  isQuitting = true;
  windowsTrayService?.dispose();
  windowsTrayService = null;
  persistMainWindowSettings();
  void disconnectCurrentSession();
});
