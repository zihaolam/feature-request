import { queryOptions } from "@tanstack/react-query";

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(code);
  }
}

export async function api<T>(
  path: string,
  init?: RequestInit & { json?: unknown },
): Promise<T> {
  const { json, ...rest } = init ?? {};
  const res = await fetch(`/api${path}`, {
    credentials: "same-origin",
    ...rest,
    headers: {
      ...(json !== undefined ? { "content-type": "application/json" } : {}),
      ...rest.headers,
    },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  // Access redirects an expired session to its login page; fetch follows it and gets HTML.
  if (res.redirected || !res.headers.get("content-type")?.includes("json"))
    throw new ApiError(401, "signed_out");
  const body = await res.json();
  if (!res.ok)
    throw new ApiError(
      res.status,
      (body as { error?: string }).error ?? "error",
    );
  return body as T;
}

export const STATUSES = [
  "open",
  "triaged",
  "in_progress",
  "pr_opened",
  "done",
  "wont_do",
] as const;
export type Status = (typeof STATUSES)[number];

export const STATUS_LABELS: Record<Status, string> = {
  open: "Open",
  triaged: "Triaged",
  in_progress: "In progress",
  pr_opened: "PR opened",
  done: "Done",
  wont_do: "Won't do",
};

export interface Project {
  id: string;
  name: string;
  description: string;
  created_by: string;
  created_at: number;
  request_count: number;
}

export interface ComponentFrame {
  name: string;
  source?: string;
}

export interface ElementInfo {
  selector: string;
  tag: string;
  id?: string;
  classes?: string[];
  text?: string;
  html: string;
  attributes: Record<string, string>;
  rect: { x: number; y: number; width: number; height: number };
  componentStack: ComponentFrame[];
}

export interface FeatureRequest {
  id: string;
  number: number;
  title: string;
  description: string;
  status: Status;
  project: { id: string; name: string | null };
  reporter: { email: string };
  page: { url: string; title: string };
  element: ElementInfo | null;
  context: Record<string, unknown> | null;
  dashboard_url: string;
  created_at: string;
  updated_at: string;
}

export interface Delivery {
  id: string;
  webhook_id: string;
  webhook_name?: string | null;
  request_id?: string | null;
  request_title?: string | null;
  event: string;
  attempt: number;
  status_code: number | null;
  ok: number;
  error: string | null;
  response_body?: string | null;
  duration_ms: number | null;
  created_at: number;
}

export interface WebhookHeader {
  name: string;
  /** Absent for a secret: the server never sends it. */
  value?: string;
  secret: boolean;
}

export interface Webhook {
  id: string;
  name: string;
  url: string;
  headers: WebhookHeader[];
  body_template: string | null;
  /** Only in the answer that makes or rotates it. */
  signing_secret?: string;
  project_id: string | null;
  project_name?: string | null;
  enabled: boolean;
  created_by: string;
  created_at: number;
  last_ok?: number | null;
  last_delivery_at?: number | null;
}

export interface RequestFilters {
  scope: "mine" | "all";
  project?: string | null;
  status?: string | null;
  q?: string | null;
}

export const meQuery = () =>
  queryOptions({
    queryKey: ["me"],
    queryFn: () => api<{ email: string }>("/me"),
  });

export const projectsQuery = () =>
  queryOptions({
    queryKey: ["projects"],
    queryFn: () => api<Project[]>("/projects"),
  });

export const requestsQuery = (f: RequestFilters) =>
  queryOptions({
    queryKey: ["requests", f],
    queryFn: () => {
      const p = new URLSearchParams({ scope: f.scope, limit: "100" });
      if (f.project) p.set("project", f.project);
      if (f.status) p.set("status", f.status);
      if (f.q) p.set("q", f.q);
      return api<{ items: FeatureRequest[]; next: number | null }>(
        `/requests?${p}`,
      );
    },
  });

export const requestQuery = (id: string) =>
  queryOptions({
    queryKey: ["request", id],
    queryFn: () =>
      api<FeatureRequest & { deliveries: Delivery[] }>(`/requests/${id}`),
  });

export const webhooksQuery = () =>
  queryOptions({
    queryKey: ["webhooks"],
    queryFn: () => api<Webhook[]>("/webhooks"),
  });

export const encryptionKeyQuery = () =>
  queryOptions({
    queryKey: ["encryption-key"],
    queryFn: () =>
      api<{ key: { created_by: string; created_at: number } | null }>(
        "/encryption-key",
      ),
  });

export const deliveriesQuery = (id: string) =>
  queryOptions({
    queryKey: ["deliveries", id],
    queryFn: () => api<Delivery[]>(`/webhooks/${id}/deliveries`),
  });
