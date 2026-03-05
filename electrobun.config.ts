import type { ElectrobunConfig } from "electrobun";
import { APP_VERSION } from "./src/bun/app-meta";

const releaseBaseUrl =
  "https://github.com/zoubingwu/velodeck/releases/latest/download";

export default {
  app: {
    name: "VeloDeck",
    identifier: "com.zoubingwu.velodeck",
    version: APP_VERSION,
  },
  build: {
    copy: {
      "dist/index.html": "views/mainview/index.html",
      "dist/assets": "views/mainview/assets",
      "native/keychain-macos/build/Release/keychain.node":
        "native/keychain-macos/build/Release/keychain.node",
      "native/auth-prompt-macos/build/Release/VeloDeck":
        "native/auth-prompt-macos/build/Release/VeloDeck",
    },
    mac: {
      bundleCEF: false,
      icons: "assets/icon.iconset",
    },
    linux: {
      bundleCEF: false,
    },
    win: {
      bundleCEF: false,
    },
  },
  release: {
    baseUrl: releaseBaseUrl,
    generatePatch: true,
  },
} satisfies ElectrobunConfig;
