/// <reference types="astro/client" />
/// <reference types="@cloudflare/workers-types" />

import type { BillingRuntimeEnv } from "./lib/server/runtime";

declare global {
  namespace App {
    interface Locals {
      runtime?: {
        env: BillingRuntimeEnv;
      };
    }
  }
}

export {};
