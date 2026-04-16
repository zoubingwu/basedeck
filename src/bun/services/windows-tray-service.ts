import { type MenuItemConfig, Tray, type TrayOptions } from "electrobun/bun";

export const WINDOWS_TRAY_ACTIONS = {
  openBaseDeck: "windows-tray:open-base-deck",
  sendFeedback: "windows-tray:send-feedback",
  checkForUpdates: "windows-tray:check-for-updates",
  quit: "windows-tray:quit",
} as const;

export type WindowsTrayAction =
  (typeof WINDOWS_TRAY_ACTIONS)[keyof typeof WINDOWS_TRAY_ACTIONS];

const WINDOWS_TRAY_ACTIONS_SET = new Set<string>([
  WINDOWS_TRAY_ACTIONS.openBaseDeck,
  WINDOWS_TRAY_ACTIONS.sendFeedback,
  WINDOWS_TRAY_ACTIONS.checkForUpdates,
  WINDOWS_TRAY_ACTIONS.quit,
]);

interface TrayLike {
  visible?: boolean;
  setMenu: (items: MenuItemConfig[]) => void;
  on: (name: "tray-clicked", handler: (payload: unknown) => void) => void;
  remove: () => void;
}

type WindowsTrayServiceOptions = {
  iconPath?: string;
  onAction: (action: WindowsTrayAction) => Promise<void> | void;
  trayFactory?: (options: TrayOptions) => TrayLike;
  openOnNativeTrayClick?: boolean;
};

function toActionCandidate(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function toRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  return value as Record<string, unknown>;
}

function extractActionFromData(value: unknown): string | null {
  const record = toRecord(value);
  if (!record) {
    return null;
  }

  return toActionCandidate(record.action);
}

export function parseWindowsTrayAction(
  payload: unknown,
): WindowsTrayAction | null {
  const record = toRecord(payload);
  const action =
    toActionCandidate(record?.action) ?? extractActionFromData(record?.data);

  if (!action || !WINDOWS_TRAY_ACTIONS_SET.has(action)) {
    return null;
  }

  return action as WindowsTrayAction;
}

function isTrayActivationPayload(payload: unknown): boolean {
  const record = toRecord(payload);
  if (!record) {
    return false;
  }

  const hasAction = toActionCandidate(record.action) !== null;
  const hasDataAction =
    toActionCandidate(extractActionFromData(record.data)) !== null;
  if (hasAction || hasDataAction) {
    return false;
  }

  return typeof record.id === "number";
}

export class WindowsTrayService {
  private tray: TrayLike | null = null;

  private readonly trayFactory: (options: TrayOptions) => TrayLike;
  private readonly onAction: (
    action: WindowsTrayAction,
  ) => Promise<void> | void;
  private readonly openOnNativeTrayClick: boolean;

  constructor({
    iconPath = "",
    onAction,
    trayFactory = (options) => new Tray(options),
    openOnNativeTrayClick = false,
  }: WindowsTrayServiceOptions) {
    this.trayFactory = trayFactory;
    this.onAction = onAction;
    this.iconPath = iconPath;
    this.openOnNativeTrayClick = openOnNativeTrayClick;
  }

  private readonly iconPath: string;

  getMenuTemplate(): MenuItemConfig[] {
    return [
      {
        type: "normal",
        label: "Open BaseDeck",
        action: WINDOWS_TRAY_ACTIONS.openBaseDeck,
      },
      {
        type: "normal",
        label: "Send Feedback...",
        action: WINDOWS_TRAY_ACTIONS.sendFeedback,
      },
      {
        type: "normal",
        label: "Check for Updates...",
        action: WINDOWS_TRAY_ACTIONS.checkForUpdates,
      },
      {
        type: "normal",
        label: "Quit",
        action: WINDOWS_TRAY_ACTIONS.quit,
      },
    ];
  }

  initialize(): void {
    if (this.tray) {
      return;
    }

    const tray = this.trayFactory({
      image: this.iconPath,
      template: false,
    });

    tray.setMenu(this.getMenuTemplate());
    tray.on("tray-clicked", (payload) => {
      void this.handleTrayPayload(payload);
    });

    this.tray = tray;
  }

  isReady(): boolean {
    if (!this.tray) {
      return false;
    }

    return this.tray.visible ?? true;
  }

  async handleTrayAction(action: WindowsTrayAction): Promise<void> {
    await this.onAction(action);
  }

  async handleTrayPayload(payload: unknown): Promise<void> {
    const action = parseWindowsTrayAction(payload);
    if (!action) {
      if (this.openOnNativeTrayClick && isTrayActivationPayload(payload)) {
        await this.handleTrayAction(WINDOWS_TRAY_ACTIONS.openBaseDeck);
      }
      return;
    }

    await this.handleTrayAction(action);
  }

  dispose(): void {
    if (!this.tray) {
      return;
    }

    this.tray.remove();
    this.tray = null;
  }
}
