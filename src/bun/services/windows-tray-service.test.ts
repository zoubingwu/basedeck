import { describe, expect, it, mock } from "bun:test";
import type { MenuItemConfig } from "electrobun/bun";

mock.module("electrobun/bun", () => ({
  Tray: class {
    setMenu = mock(() => {});
    on = mock(() => {});
    remove = mock(() => {});
    constructor() {}
  },
}));

const { WINDOWS_TRAY_ACTIONS, WindowsTrayService, parseWindowsTrayAction } =
  await import("./windows-tray-service");

type FakeTray = {
  setMenu: ReturnType<typeof mock>;
  on: ReturnType<typeof mock>;
  remove: ReturnType<typeof mock>;
};

function createFakeTray() {
  return {
    visible: true,
    setMenu: mock((_: unknown) => {}),
    on: mock((_: unknown, __: unknown) => {}),
    remove: mock(() => {}),
  };
}

type WindowsTrayAction = Parameters<
  (typeof WindowsTrayService)["prototype"]["handleTrayAction"]
>[0];

function createService(overrides?: {
  tray?: FakeTray;
  onAction?: (action: WindowsTrayAction) => void;
  openOnNativeTrayClick?: boolean;
}) {
  const tray = overrides?.tray ?? createFakeTray();
  const onAction = mock((action: WindowsTrayAction) => {
    overrides?.onAction?.(action);
  });
  const service = new WindowsTrayService({
    iconPath: "assets/icon.ico",
    onAction: (action) => {
      onAction(action);
    },
    trayFactory: () => tray,
    openOnNativeTrayClick: overrides?.openOnNativeTrayClick,
  });

  return { onAction, service, tray };
}

function getNormalMenuItems(service: InstanceType<typeof WindowsTrayService>) {
  return service
    .getMenuTemplate()
    .filter(
      (
        item,
      ): item is Extract<MenuItemConfig, { type: "normal"; label: string }> =>
        item.type === "normal",
    );
}

describe("WindowsTrayService", () => {
  it("builds the agreed menu template order and labels", () => {
    const { service } = createService();
    const menu = getNormalMenuItems(service);

    expect(menu.map((item) => item.label)).toEqual([
      "Open BaseDeck",
      "Send Feedback...",
      "Check for Updates...",
      "Quit",
    ]);
    expect(menu.map((item) => item.action)).toEqual([
      WINDOWS_TRAY_ACTIONS.openBaseDeck,
      WINDOWS_TRAY_ACTIONS.sendFeedback,
      WINDOWS_TRAY_ACTIONS.checkForUpdates,
      WINDOWS_TRAY_ACTIONS.quit,
    ]);
  });

  it("initializes tray once and binds click + menu", () => {
    const { service, tray } = createService();

    service.initialize();
    service.initialize();

    expect(tray.on).toHaveBeenCalledTimes(1);
    expect(tray.setMenu).toHaveBeenCalledTimes(1);
    expect(tray.setMenu.mock.calls[0]![0]).toEqual(service.getMenuTemplate());
  });

  it("routes tray payload actions and ignores unsupported actions", async () => {
    const handled: WindowsTrayAction[] = [];
    const { service } = createService({
      onAction(action) {
        handled.push(action);
      },
    });

    await service.handleTrayPayload({
      action: WINDOWS_TRAY_ACTIONS.openBaseDeck,
    });
    await service.handleTrayPayload({
      data: { action: WINDOWS_TRAY_ACTIONS.quit },
    });
    await service.handleTrayPayload({ action: "not-supported" });

    expect(handled).toEqual([
      WINDOWS_TRAY_ACTIONS.openBaseDeck,
      WINDOWS_TRAY_ACTIONS.quit,
    ]);
  });

  it("can open the main window on native tray click when explicitly enabled", async () => {
    const handled: WindowsTrayAction[] = [];
    const { service } = createService({
      openOnNativeTrayClick: true,
      onAction(action) {
        handled.push(action);
      },
    });

    await service.handleTrayPayload({ id: 1 });

    expect(handled).toEqual([WINDOWS_TRAY_ACTIONS.openBaseDeck]);
  });

  it("ignores native tray click without action by default", async () => {
    const handled: WindowsTrayAction[] = [];
    const { service } = createService({
      onAction(action) {
        handled.push(action);
      },
    });

    await service.handleTrayPayload({ id: 1 });

    expect(handled).toEqual([]);
  });

  it("parses only known tray actions", () => {
    expect(
      parseWindowsTrayAction({
        action: WINDOWS_TRAY_ACTIONS.checkForUpdates,
      }),
    ).toBe(WINDOWS_TRAY_ACTIONS.checkForUpdates);
    expect(parseWindowsTrayAction({ action: "bad-action" })).toBeNull();
    expect(
      parseWindowsTrayAction({
        data: { action: WINDOWS_TRAY_ACTIONS.sendFeedback },
      }),
    ).toBe(WINDOWS_TRAY_ACTIONS.sendFeedback);
    expect(parseWindowsTrayAction({ data: { action: "" } })).toBeNull();
    expect(parseWindowsTrayAction(null)).toBeNull();
  });

  it("removes tray resources on dispose", () => {
    const { service, tray } = createService();

    service.initialize();
    service.dispose();
    service.dispose();

    expect(tray.remove).toHaveBeenCalledTimes(1);
  });

  it("reports tray readiness from the native tray state", () => {
    const tray = {
      ...createFakeTray(),
      visible: false,
    };
    const { service } = createService({
      tray,
    });

    service.initialize();

    expect(service.isReady()).toBe(false);
  });
});
