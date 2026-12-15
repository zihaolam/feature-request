import { QueryClient } from "@tanstack/react-query";
import { createTRPCClient, httpLink, TRPCClientError } from "@trpc/client";
import type { inferRouterInputs, inferRouterOutputs } from "@trpc/server";
import { createTRPCOptionsProxy } from "@trpc/tanstack-react-query";
import type { AppRouter } from "@feature-request/worker/router";

/** Access sends an expired session to its login page, so the API never gets the request. */
class SignedOutError extends Error {}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      // A refusal (signed out, not found) answers the same again; only retry network failures.
      retry: (failures, error) => errorCode(error) === null && failures < 2,
    },
  },
});

const client = createTRPCClient<AppRouter>({
  links: [
    // Not batched: a webhook test can take 20 seconds, and would hold back the rest.
    httpLink({
      url: "/api/trpc",
      fetch: async (url, init) => {
        const res = await fetch(url, {
          ...(init as RequestInit),
          credentials: "same-origin",
          redirect: "manual",
        });
        if (res.type === "opaqueredirect") throw new SignedOutError();
        return res;
      },
    }),
  ],
});

/** Typed query and mutation options: `useQuery(trpc.requests.get.queryOptions({ id }))`. */
export const trpc = createTRPCOptionsProxy<AppRouter>({ client, queryClient });

export interface ApiErrorInfo {
  /** tRPC's code, such as NOT_FOUND. */
  code: string;
  /** The server's own code, such as "invalid_url". */
  message: string;
}

/** Null when the server did not answer. */
export function errorCode(error: unknown): ApiErrorInfo | null {
  if (!(error instanceof TRPCClientError)) return null;
  if (error.cause instanceof SignedOutError)
    return { code: "UNAUTHORIZED", message: "signed_out" };
  const data = (error as TRPCClientError<AppRouter>).data;
  return data ? { code: data.code, message: error.message } : null;
}

export type Inputs = inferRouterInputs<AppRouter>;
export type Outputs = inferRouterOutputs<AppRouter>;
export type Project = Outputs["projects"]["list"][number];
export type FeatureRequest = Outputs["requests"]["list"]["items"][number];
export type Webhook = Outputs["webhooks"]["list"][number];
export type WebhookHeader = Webhook["headers"][number];
