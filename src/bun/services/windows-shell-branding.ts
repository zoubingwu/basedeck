import { dlopen, FFIType, JSCallback, type Pointer, ptr } from "bun:ffi";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  native as electrobunNative,
  toCString,
} from "../../../node_modules/electrobun/dist/api/bun/proc/native";
import {
  APP_BUNDLE_IDENTIFIER,
  APP_DISPLAY_NAME,
} from "../../shared/app-identity";

type WindowHandle = {
  ptr: Pointer;
};

const WTA_NONCLIENT = 1;
const WTNCA_NODRAWICON = 0x00000002;
const SWP_NOSIZE = 0x0001;
const SWP_NOMOVE = 0x0002;
const SWP_NOZORDER = 0x0004;
const SWP_NOACTIVATE = 0x0010;
const SWP_FRAMECHANGED = 0x0020;
const FRAME_REFRESH_FLAGS =
  SWP_NOSIZE | SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED;
const WINDOW_LOOKUP_RETRY_COUNT = 10;
const WINDOW_LOOKUP_RETRY_DELAY_MS = 50;

type Shell32Binding = ReturnType<
  typeof dlopen<{
    SetCurrentProcessExplicitAppUserModelID: {
      args: [FFIType.ptr];
      returns: FFIType.i32;
    };
  }>
>;

let shell32Binding: Shell32Binding | null = null;

type User32Binding = ReturnType<
  typeof dlopen<{
    EnumWindows: {
      args: [FFIType.function, FFIType.ptr];
      returns: FFIType.bool;
    };
    GetWindowThreadProcessId: {
      args: [FFIType.ptr, FFIType.ptr];
      returns: FFIType.u32;
    };
    GetWindowTextLengthW: {
      args: [FFIType.ptr];
      returns: FFIType.i32;
    };
    GetWindowTextW: {
      args: [FFIType.ptr, FFIType.ptr, FFIType.i32];
      returns: FFIType.i32;
    };
    IsWindowVisible: {
      args: [FFIType.ptr];
      returns: FFIType.bool;
    };
    SetWindowPos: {
      args: [
        FFIType.ptr,
        FFIType.ptr,
        FFIType.i32,
        FFIType.i32,
        FFIType.i32,
        FFIType.i32,
        FFIType.u32,
      ];
      returns: FFIType.bool;
    };
  }>
>;

let user32Binding: User32Binding | null = null;

type UxThemeBinding = ReturnType<
  typeof dlopen<{
    SetWindowThemeAttribute: {
      args: [FFIType.ptr, FFIType.u32, FFIType.ptr, FFIType.u32];
      returns: FFIType.i32;
    };
  }>
>;

let uxThemeBinding: UxThemeBinding | null = null;

function getShell32Binding(): Shell32Binding {
  if (!shell32Binding) {
    shell32Binding = dlopen("shell32.dll", {
      SetCurrentProcessExplicitAppUserModelID: {
        args: [FFIType.ptr],
        returns: FFIType.i32,
      },
    });
  }

  return shell32Binding;
}

function getUser32Binding(): User32Binding {
  if (!user32Binding) {
    user32Binding = dlopen("user32.dll", {
      EnumWindows: {
        args: [FFIType.function, FFIType.ptr],
        returns: FFIType.bool,
      },
      GetWindowThreadProcessId: {
        args: [FFIType.ptr, FFIType.ptr],
        returns: FFIType.u32,
      },
      GetWindowTextLengthW: {
        args: [FFIType.ptr],
        returns: FFIType.i32,
      },
      GetWindowTextW: {
        args: [FFIType.ptr, FFIType.ptr, FFIType.i32],
        returns: FFIType.i32,
      },
      IsWindowVisible: {
        args: [FFIType.ptr],
        returns: FFIType.bool,
      },
      SetWindowPos: {
        args: [
          FFIType.ptr,
          FFIType.ptr,
          FFIType.i32,
          FFIType.i32,
          FFIType.i32,
          FFIType.i32,
          FFIType.u32,
        ],
        returns: FFIType.bool,
      },
    });
  }

  return user32Binding;
}

function getUxThemeBinding(): UxThemeBinding {
  if (!uxThemeBinding) {
    uxThemeBinding = dlopen("uxtheme.dll", {
      SetWindowThemeAttribute: {
        args: [FFIType.ptr, FFIType.u32, FFIType.ptr, FFIType.u32],
        returns: FFIType.i32,
      },
    });
  }

  return uxThemeBinding;
}

function toWideCString(value: string): Uint16Array {
  const buffer = new Uint16Array(value.length + 1);
  for (let index = 0; index < value.length; index += 1) {
    buffer[index] = value.charCodeAt(index);
  }
  buffer[value.length] = 0;
  return buffer;
}

function fromWideBuffer(buffer: Uint16Array, length: number): string {
  if (length <= 0) {
    return "";
  }

  return Buffer.from(buffer.buffer, buffer.byteOffset, length * 2).toString(
    "utf16le",
  );
}

function readWindowTitle(hwnd: Pointer): string {
  const user32 = getUser32Binding();
  const titleLength = user32.symbols.GetWindowTextLengthW(hwnd);
  if (titleLength <= 0) {
    return "";
  }

  const titleBuffer = new Uint16Array(titleLength + 1);
  const copiedLength = user32.symbols.GetWindowTextW(
    hwnd,
    ptr(titleBuffer),
    titleBuffer.length,
  );

  return fromWideBuffer(titleBuffer, copiedLength).trim();
}

function readWindowProcessId(hwnd: Pointer): number {
  const user32 = getUser32Binding();
  const processIdBuffer = new Uint32Array(1);
  user32.symbols.GetWindowThreadProcessId(hwnd, ptr(processIdBuffer));
  return processIdBuffer[0] ?? 0;
}

function findCurrentProcessWindow(title: string): Pointer | null {
  const user32 = getUser32Binding();
  let exactMatch: Pointer | null = null;
  let fallbackMatch: Pointer | null = null;

  const callback = new JSCallback(
    (hwnd) => {
      if (!user32.symbols.IsWindowVisible(hwnd)) {
        return true;
      }

      if (readWindowProcessId(hwnd) !== process.pid) {
        return true;
      }

      const windowTitle = readWindowTitle(hwnd);
      if (!windowTitle) {
        return true;
      }

      fallbackMatch ??= hwnd;
      if (windowTitle === title) {
        exactMatch = hwnd;
        return false;
      }

      return true;
    },
    {
      args: ["ptr", "ptr"],
      returns: "bool",
    },
  );

  try {
    user32.symbols.EnumWindows(callback, null);
  } finally {
    callback.close();
  }

  return exactMatch ?? fallbackMatch;
}

async function resolveCurrentProcessWindow(title: string): Promise<Pointer> {
  for (let attempt = 0; attempt < WINDOW_LOOKUP_RETRY_COUNT; attempt += 1) {
    const hwnd = findCurrentProcessWindow(title);
    if (hwnd) {
      return hwnd;
    }

    await Bun.sleep(WINDOW_LOOKUP_RETRY_DELAY_MS);
  }

  throw new Error(`failed to resolve Windows HWND for title "${title}"`);
}

function hideWindowCaptionIcon(hwnd: Pointer): void {
  const uxTheme = getUxThemeBinding();
  const user32 = getUser32Binding();
  const options = new Uint32Array([WTNCA_NODRAWICON, WTNCA_NODRAWICON]);
  const result = uxTheme.symbols.SetWindowThemeAttribute(
    hwnd,
    WTA_NONCLIENT,
    ptr(options),
    options.byteLength,
  );

  if (result !== 0) {
    throw new Error(`SetWindowThemeAttribute failed with HRESULT ${result}`);
  }

  user32.symbols.SetWindowPos(hwnd, null, 0, 0, 0, 0, FRAME_REFRESH_FLAGS);
}

function resolveBundledWindowsIconPath(): string | null {
  const execDir = dirname(process.execPath);
  const candidates = [
    join(process.cwd(), "assets", "icon.ico"),
    join(execDir, "..", "resources", "app", "assets", "icon.ico"),
    join(execDir, "..", "Resources", "app", "assets", "icon.ico"),
    join(import.meta.dir, "..", "..", "..", "assets", "icon.ico"),
  ].map((item) => resolve(item));

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }

  return null;
}

export function applyWindowsProcessBranding(): void {
  if (process.platform !== "win32") {
    return;
  }

  const binding = getShell32Binding();
  const appUserModelId = toWideCString(APP_BUNDLE_IDENTIFIER);
  const result = binding.symbols.SetCurrentProcessExplicitAppUserModelID(
    ptr(appUserModelId),
  );

  if (result !== 0) {
    throw new Error(
      `SetCurrentProcessExplicitAppUserModelID failed with HRESULT ${result}`,
    );
  }
}

export async function applyWindowsWindowBranding(
  window: WindowHandle,
): Promise<void> {
  if (process.platform !== "win32") {
    return;
  }

  const iconPath = resolveBundledWindowsIconPath();
  if (!iconPath) {
    throw new Error("Windows runtime icon was not found");
  }

  electrobunNative.symbols.setWindowIcon(window.ptr, toCString(iconPath));
  const hwnd = await resolveCurrentProcessWindow(APP_DISPLAY_NAME);
  hideWindowCaptionIcon(hwnd);
}
