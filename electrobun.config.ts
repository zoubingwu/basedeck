/// <reference types="@types/bun" />

import { existsSync } from "node:fs";
import type { ElectrobunConfig } from "electrobun";
import { APP_VERSION } from "./src/bun/app-meta";
import {
  APP_BUNDLE_IDENTIFIER,
  APP_DISPLAY_NAME,
  APP_RELEASE_BASE_URL_ENV,
  DEFAULT_RELEASE_BASE_URL,
} from "./src/shared/app-identity";

const releaseBaseUrl =
  process.env[APP_RELEASE_BASE_URL_ENV]?.trim() || DEFAULT_RELEASE_BASE_URL;
const windowsExecutableIcon =
  process.env.BASEDECK_SKIP_ELECTROBUN_WINDOWS_ICON === "1"
    ? undefined
    : "assets/icon.ico";

const copy: Record<string, string> = {
  "dist/index.html": "views/mainview/index.html",
  "dist/assets": "views/mainview/assets",
  "resources/skills": "skills",
};

if (
  process.platform === "darwin" &&
  existsSync("native/keychain-macos/build/Release/keychain.node")
) {
  copy["native/keychain-macos/build/Release/keychain.node"] =
    "native/keychain-macos/build/Release/keychain.node";
}

if (
  process.platform === "win32" &&
  existsSync("native/windows-credential/credential-store.ps1")
) {
  copy["native/windows-credential/credential-store.ps1"] =
    "native/windows-credential/credential-store.ps1";
}

if (process.platform === "win32" && existsSync("assets/icon.ico")) {
  copy["assets/icon.ico"] = "assets/icon.ico";
}

export default {
  app: {
    name: APP_DISPLAY_NAME,
    identifier: APP_BUNDLE_IDENTIFIER,
    version: APP_VERSION,
  },
  build: {
    bun: {
      external: ["cpu-features"],
    },
    copy,
    mac: {
      bundleCEF: false,
      icons: "assets/icon.iconset",
    },
    linux: {
      bundleCEF: false,
    },
    win: {
      bundleCEF: false,
      icon: windowsExecutableIcon,
    },
  },
  scripts: {
    postBuild: "./scripts/post-build-windows-icons.ts",
  },
  runtime: {
    exitOnLastWindowClosed: process.platform === "win32" ? false : true,
  },
  release: {
    baseUrl: releaseBaseUrl,
    generatePatch: true,
  },
} satisfies ElectrobunConfig;
