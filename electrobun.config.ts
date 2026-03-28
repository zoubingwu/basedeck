import type { ElectrobunConfig } from "electrobun";
import { APP_VERSION } from "./src/bun/app-meta";
import {
  APP_BUNDLE_IDENTIFIER,
  APP_DISPLAY_NAME,
  APP_RELEASE_BASE_URL_ENV,
  AUTH_PROMPT_BINARY_NAME,
  DEFAULT_RELEASE_BASE_URL,
} from "./src/shared/app-identity";

const releaseBaseUrl =
  process.env[APP_RELEASE_BASE_URL_ENV]?.trim() || DEFAULT_RELEASE_BASE_URL;

export default {
  app: {
    name: APP_DISPLAY_NAME,
    identifier: APP_BUNDLE_IDENTIFIER,
    version: APP_VERSION,
  },
  build: {
    copy: {
      "dist/index.html": "views/mainview/index.html",
      "dist/assets": "views/mainview/assets",
      "resources/skills": "skills",
      "native/keychain-macos/build/Release/keychain.node":
        "native/keychain-macos/build/Release/keychain.node",
      [`native/auth-prompt-macos/build/Release/${AUTH_PROMPT_BINARY_NAME}`]:
        `native/auth-prompt-macos/build/Release/${AUTH_PROMPT_BINARY_NAME}`,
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
