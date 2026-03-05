import packageJson from "../../package.json";

type PackageManifest = {
  version: string;
};

const manifest = packageJson as PackageManifest;

export const APP_VERSION = manifest.version;
