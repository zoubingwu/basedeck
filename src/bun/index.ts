import { dirname } from "node:path";
import Electrobun, {
  ApplicationMenu,
  BrowserWindow,
  Updater,
  Utils,
} from "electrobun/bun";
import { APP_EVENTS } from "../shared/contracts";
import { events } from "./events";
import {
  configService,
  createBunRPC,
  disconnectCurrentSession,
  updaterService,
} from "./rpc";
import { logger } from "./services/logger-service";

const APP_TITLE = "VeloDeck";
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
} as const;

type AppMenuAction = (typeof APP_MENU_ACTIONS)[keyof typeof APP_MENU_ACTIONS];

let mainWindow: BrowserWindow<any> | null = null;
let appMenuListenerAttached = false;
let beforeQuitListenerAttached = false;
let updateCheckInProgress = false;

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
    action === APP_MENU_ACTIONS.checkForUpdates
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
  }
}

function installApplicationMenu() {
  ApplicationMenu.setApplicationMenu([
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
  ]);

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

async function getMainViewUrl(): Promise<string> {
  const channel = await Updater.localInfo.channel();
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
  const url = await getMainViewUrl();

  // app menu logic must put here https://github.com/blackboardsh/electrobun/issues/136
  installApplicationMenu();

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
  });

  mainWindow = new BrowserWindow({
    title: APP_TITLE,
    url,
    titleBarStyle: "default",
    styleMask: {
      Borderless: false,
      Titled: true,
      Closable: true,
      Miniaturizable: true,
      Resizable: true,
      UnifiedTitleAndToolbar: false,
      FullScreen: false,
      FullSizeContentView: false,
      UtilityWindow: false,
      DocModalWindow: false,
      NonactivatingPanel: false,
      HUDWindow: false,
    },
    frame: {
      x: frameX,
      y: frameY,
      width: frameWidth,
      height: frameHeight,
    },
    rpc,
  });

  logger.info(
    `[window-debug] style=default frame=(${frameX},${frameY},${frameWidth},${frameHeight})`,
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
});
