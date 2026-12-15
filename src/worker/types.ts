import type { D1Database, Fetcher, R2Bucket } from "@cloudflare/workers-types";

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  /** Private. Read it only through src/worker/screenshots.ts. */
  SCREENSHOTS: R2Bucket;
  /** e.g. "acme.cloudflareaccess.com" */
  ACCESS_TEAM_DOMAIN?: string;
  /** Application Audience (AUD) tag of the Access application. */
  ACCESS_AUD?: string;
  /** Local development only: bypass Access and act as this email. */
  DEV_USER_EMAIL?: string;
}

export interface User {
  email: string;
}

export type AppEnv = { Bindings: Env; Variables: { user: User } };

export const STATUSES = [
  "open",
  "triaged",
  "in_progress",
  "pr_opened",
  "done",
  "wont_do",
] as const;
export type Status = (typeof STATUSES)[number];

export interface ProjectRow {
  id: string;
  name: string;
  description: string;
  created_by: string;
  created_at: number;
}

export interface FeatureRequestRow {
  id: string;
  number: number;
  project_id: string;
  title: string;
  description: string;
  status: Status;
  reporter_email: string;
  page_url: string;
  page_title: string;
  element: string | null;
  context: string | null;
  /** JSON of string[]: keys in R2. */
  screenshot_keys: string;
  created_at: number;
  updated_at: number;
}

export interface WebhookHeader {
  name: string;
  /** Encrypted when `secret` is true. */
  value: string;
  secret: boolean;
}

export interface WebhookRow {
  id: string;
  name: string;
  url: string;
  /** The signing secret, encrypted. */
  secret: string;
  /** JSON of WebhookHeader[]. */
  headers: string;
  /** NULL: send the whole event as JSON. */
  body_template: string | null;
  project_id: string | null;
  enabled: number;
  created_by: string;
  created_at: number;
}

export interface DeliveryRow {
  id: string;
  webhook_id: string;
  /** Null for a test. */
  request_id: string | null;
  event: string;
  attempt: number;
  status_code: number | null;
  ok: number;
  error: string | null;
  response_body: string | null;
  duration_ms: number | null;
  created_at: number;
}
