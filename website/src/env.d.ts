/// <reference types="astro/client" />
/// <reference types="@cloudflare/workers-types" />

import type { WebsiteRuntimeEnv } from "./lib/server/runtime";

declare global {
  namespace App {
    interface Locals {
      runtime?: {
        env: WebsiteRuntimeEnv;
        cf?: {
          country?: string;
          regionCode?: string;
        };
        ctx?: {
          waitUntil(promise: Promise<unknown>): void;
        };
      };
    }
  }
}

export {};
