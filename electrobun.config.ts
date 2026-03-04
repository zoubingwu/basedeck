import type { ElectrobunConfig } from "electrobun";

const releaseBaseUrl = process.env["VELODECK_RELEASE_BASE_URL"]?.trim() ?? "";

export default {
  app: {
    name: "VeloDeck",
    identifier: "com.zoubingwu.velodeck",
    version: "0.1.0",
  },
  build: {
    copy: {
      "dist/index.html": "views/mainview/index.html",
      "dist/assets": "views/mainview/assets",
    },
    mac: {
      bundleCEF: false,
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
