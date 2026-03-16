import type { APIRoute } from "astro";

import { createCheckoutRedirect } from "../../../lib/server/license-service";
import {
  errorResponse,
  redirectResponse,
  toOptionalString,
} from "../../../lib/server/runtime";

export const prerender = false;

export const GET: APIRoute = async (context) => {
  try {
    const url = new URL(context.request.url);
    const checkoutUrl = await createCheckoutRedirect(context, {
      email: toOptionalString(url.searchParams.get("email")),
      name: toOptionalString(url.searchParams.get("name")),
    });

    return redirectResponse(checkoutUrl);
  } catch (error) {
    return errorResponse(error);
  }
};
