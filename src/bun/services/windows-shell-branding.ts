import { dlopen, FFIType, type Pointer, ptr } from "bun:ffi";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  native as electrobunNative,
  toCString,
} from "../../../node_modules/electrobun/dist/api/bun/proc/native";
import { APP_BUNDLE_IDENTIFIER } from "../../shared/app-identity";

type WindowHandle = {
  ptr: Pointer;
};

const IMAGE_ICON = 1;
const LR_LOADFROMFILE = 0x0010;
const WM_SETICON = 0x0080;
const ICON_SMALL = 0;
const ICON_BIG = 1;
const GCLP_HICON = -14;
const GCLP_HICONSM = -34;
const SM_CXICON = 11;
const SM_CYICON = 12;
const SM_CXSMICON = 49;
const SM_CYSMICON = 50;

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
    IsWindow: {
      args: [FFIType.ptr];
      returns: FFIType.bool;
    };
    GetSystemMetrics: {
      args: [FFIType.i32];
      returns: FFIType.i32;
    };
    LoadImageW: {
      args: [
        FFIType.ptr,
        FFIType.ptr,
        FFIType.u32,
        FFIType.i32,
        FFIType.i32,
        FFIType.u32,
      ];
      returns: FFIType.ptr;
    };
    SendMessageW: {
      args: [FFIType.ptr, FFIType.u32, FFIType.u64, FFIType.ptr];
      returns: FFIType.ptr;
    };
    SetClassLongPtrW: {
      args: [FFIType.ptr, FFIType.i32, FFIType.ptr];
      returns: FFIType.ptr;
    };
  }>
>;

let user32Binding: User32Binding | null = null;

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
      IsWindow: {
        args: [FFIType.ptr],
        returns: FFIType.bool,
      },
      GetSystemMetrics: {
        args: [FFIType.i32],
        returns: FFIType.i32,
      },
      LoadImageW: {
        args: [
          FFIType.ptr,
          FFIType.ptr,
          FFIType.u32,
          FFIType.i32,
          FFIType.i32,
          FFIType.u32,
        ],
        returns: FFIType.ptr,
      },
      SendMessageW: {
        args: [FFIType.ptr, FFIType.u32, FFIType.u64, FFIType.ptr],
        returns: FFIType.ptr,
      },
      SetClassLongPtrW: {
        args: [FFIType.ptr, FFIType.i32, FFIType.ptr],
        returns: FFIType.ptr,
      },
    });
  }

  return user32Binding;
}

function toWideCString(value: string): Uint16Array {
  const buffer = new Uint16Array(value.length + 1);
  for (let index = 0; index < value.length; index += 1) {
    buffer[index] = value.charCodeAt(index);
  }
  buffer[value.length] = 0;
  return buffer;
}

function readWindowIconSize(metric: number, fallback: number): number {
  const user32 = getUser32Binding();
  return user32.symbols.GetSystemMetrics(metric) || fallback;
}

function loadIconHandle(
  iconPath: string,
  width: number,
  height: number,
): Pointer {
  const user32 = getUser32Binding();
  const iconHandle = user32.symbols.LoadImageW(
    null,
    ptr(toWideCString(iconPath)),
    IMAGE_ICON,
    width,
    height,
    LR_LOADFROMFILE,
  );

  if (!iconHandle) {
    throw new Error(`failed to load Windows icon from ${iconPath}`);
  }

  return iconHandle;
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

export function applyWindowsWindowBranding(window: WindowHandle): void {
  if (process.platform !== "win32") {
    return;
  }

  const iconPath = resolveBundledWindowsIconPath();
  if (!iconPath) {
    throw new Error("Windows runtime icon was not found");
  }

  electrobunNative.symbols.setWindowIcon(window.ptr, toCString(iconPath));

  const user32 = getUser32Binding();
  if (!user32.symbols.IsWindow(window.ptr)) {
    return;
  }

  const bigIcon = loadIconHandle(
    iconPath,
    readWindowIconSize(SM_CXICON, 32),
    readWindowIconSize(SM_CYICON, 32),
  );
  const smallIcon = loadIconHandle(
    iconPath,
    readWindowIconSize(SM_CXSMICON, 16),
    readWindowIconSize(SM_CYSMICON, 16),
  );

  user32.symbols.SetClassLongPtrW(window.ptr, GCLP_HICON, bigIcon);
  user32.symbols.SetClassLongPtrW(window.ptr, GCLP_HICONSM, smallIcon);
  user32.symbols.SendMessageW(window.ptr, WM_SETICON, ICON_BIG, bigIcon);
  user32.symbols.SendMessageW(window.ptr, WM_SETICON, ICON_SMALL, smallIcon);
}
