import { QueryCache, QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

type AppQueryErrorMode = "toast" | "inline" | "silent";

type AppQueryMeta = {
  errorMode?: AppQueryErrorMode;
};

function toErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error ?? "Unknown error");
}

function resolveQueryMeta(meta: unknown): AppQueryMeta {
  if (!meta || typeof meta !== "object") {
    return {};
  }

  const candidate = meta as Record<string, unknown>;
  const errorMode = candidate.errorMode;

  return {
    errorMode:
      errorMode === "inline" || errorMode === "silent" || errorMode === "toast"
        ? errorMode
        : undefined,
  };
}

export const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (error, query) => {
      const meta = resolveQueryMeta(query.meta);
      if (meta.errorMode === "inline" || meta.errorMode === "silent") {
        return;
      }

      const message = toErrorMessage(error);

      toast.error(message);
    },
  }),
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      staleTime: Infinity,
      retry: false,
    },
  },
});
