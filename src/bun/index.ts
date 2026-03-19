import { dirname } from "node:path";
import Electrobun, {
  ApplicationMenu,
  type ApplicationMenuItemConfig,
  BrowserWindow,
  Updater,
  Utils,
} from "electrobun/bun";
import { APP_DISPLAY_NAME } from "../shared/app-identity";
import { APP_EVENTS } from "../shared/contracts";
import { events } from "./events";
import {
  configService,
  createBunRPC,
  devFlagsService,
  disconnectCurrentSession,
  toEffectiveLicenseState,
  updaterService,
} from "./rpc";
import { logger } from "./services/logger-service";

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
  checkForUpdates: "app-menu:check-for-updates",
  toggleDevProLimits: "app-menu:toggle-dev-pro-limits",
  openDevTools: "app-menu:open-devtools",
} as const;

type AppMenuAction = (typeof APP_MENU_ACTIONS)[keyof typeof APP_MENU_ACTIONS];

let mainWindow: BrowserWindow<any> | null = null;
let appMenuListenerAttached = false;
let beforeQuitListenerAttached = false;
let updateCheckInProgress = false;
let showDevelopMenu = false;

process.title = APP_DISPLAY_NAME;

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
    action === APP_MENU_ACTIONS.checkForUpdates ||
    action === APP_MENU_ACTIONS.toggleDevProLimits ||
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
      if (
        checkResult.updateMode === "manual" &&
        checkResult.entitlementLimited &&
        checkResult.latestOverallVersion
      ) {
        const updatesUntil = checkResult.updatesUntil || "your included window";
        await Utils.showMessageBox({
          type: "info",
          title: "Updates Window Reached",
          message: `Your included Pro updates currently stop at ${updatesUntil}.`,
          detail: `A newer release (${checkResult.latestOverallVersion}) exists, but this install is already on the newest version allowed for your license.`,
        });
        return;
      }

      await Utils.showMessageBox({
        type: "info",
        title: `${APP_TITLE} Is Up to Date`,
        message: "You are running the latest version.",
      });
      return;
    }

    const updateVersion = checkResult.version.trim() || "a newer version";

    if (checkResult.updateMode === "manual") {
      const { response: downloadChoice } = await Utils.showMessageBox({
        type: "question",
        title: "Update Available",
        message: `${APP_TITLE} ${updateVersion} is available.`,
        detail:
          "This Pro update will open in your browser for a manual download and install.",
        buttons: ["Open Download", "Later"],
        defaultId: 0,
        cancelId: 1,
      });

      if (downloadChoice !== 0) {
        return;
      }

      await updaterService.openManualUpdate(updateVersion);
      await Utils.showMessageBox({
        type: "info",
        title: "Download Opened",
        message: "The installer download has been opened in your browser.",
        detail: "Install the new version manually after the download finishes.",
      });
      return;
    }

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

async function handleToggleDevProLimitsMenuAction(): Promise<void> {
  const enabled = devFlagsService.toggleProLimits();
  installApplicationMenu(showDevelopMenu);
  logger.info(`dev pro limit override ${enabled ? "enabled" : "disabled"}`);
  await events.emit(
    APP_EVENTS.appLicenseStateChanged,
    toEffectiveLicenseState(),
  );
}

async function handleAppMenuAction(action: AppMenuAction): Promise<void> {
  switch (action) {
    case APP_MENU_ACTIONS.openSettings: {
      await events.emit(APP_EVENTS.appSettingsRequested, null);
      return;
    }
    case APP_MENU_ACTIONS.checkForUpdates: {
      await handleCheckForUpdatesMenuAction();
      return;
    }
    case APP_MENU_ACTIONS.toggleDevProLimits: {
      await handleToggleDevProLimitsMenuAction();
      return;
    }
    case APP_MENU_ACTIONS.openDevTools: {
      handleOpenDevToolsMenuAction();
      return;
    }
  }
}

function installApplicationMenu(showDevTools: boolean) {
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
  ];

  if (showDevTools) {
    menu.push({
      label: "Develop",
      submenu: [
        {
          label: devFlagsService.isProLimitsUnlocked()
            ? "Disable Pro Limit Override"
            : "Enable Pro Limit Override",
          action: APP_MENU_ACTIONS.toggleDevProLimits,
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

async function createMainWindow(): Promise<void> {
  if (mainWindow) {
    mainWindow.focus();
    return;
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
  });

  mainWindow = new BrowserWindow({
    title: APP_TITLE,
    url,
    titleBarStyle: "hiddenInset",
    frame: {
      x: frameX,
      y: frameY,
      width: frameWidth,
      height: frameHeight,
    },
    rpc,
  });

  logger.info(
    `[window-debug] frame=(${frameX},${frameY},${frameWidth},${frameHeight})`,
  );

  events.attachWindow(mainWindow);

  if (windowSettings.isMaximized) {
    mainWindow.maximize();
  }

  mainWindow.on("closed", () => {
    mainWindow = null;
    Utils.quit();
  });

  logger.info("Electrobun window created");
}

await createMainWindow();

Electrobun.events.on("before-quit", () => {
  persistMainWindowSettings();
  void disconnectCurrentSession();
});
