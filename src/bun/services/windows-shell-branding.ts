import { dlopen, FFIType, type Pointer, ptr, suffix } from "bun:ffi";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { APP_BUNDLE_IDENTIFIER } from "../../shared/app-identity";

type WindowHandle = {
  ptr: Pointer;
};

type Shell32Binding = ReturnType<
  typeof dlopen<{
    SetCurrentProcessExplicitAppUserModelID: {
      args: [FFIType.ptr];
      returns: FFIType.i32;
    };
  }>
>;

type NativeWrapperBinding = ReturnType<
  typeof dlopen<{
    setWindowIcon: {
      args: [FFIType.ptr, FFIType.cstring];
      returns: FFIType.void;
    };
  }>
>;

let shell32Binding: Shell32Binding | null = null;
let nativeWrapperBinding: NativeWrapperBinding | null = null;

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

function getNativeWrapperBinding(): NativeWrapperBinding {
  if (!nativeWrapperBinding) {
    const nativeWrapperPath = join(process.cwd(), `libNativeWrapper.${suffix}`);
    nativeWrapperBinding = dlopen(nativeWrapperPath, {
      setWindowIcon: {
        args: [FFIType.ptr, FFIType.cstring],
        returns: FFIType.void,
      },
    });
  }

  return nativeWrapperBinding;
}

function toWideCString(value: string): Uint16Array {
  const buffer = new Uint16Array(value.length + 1);
  for (let index = 0; index < value.length; index += 1) {
    buffer[index] = value.charCodeAt(index);
  }
  buffer[value.length] = 0;
  return buffer;
}

function toCStringBuffer(value: string): Buffer {
  return Buffer.from(`${value}\0`);
}

export function resolveBundledWindowsIconPath(): string | null {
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

  getNativeWrapperBinding().symbols.setWindowIcon(
    window.ptr,
    toCStringBuffer(iconPath),
  );
}
