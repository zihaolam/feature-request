import type { ZodType } from "zod";
import { contextSchema, elementSchema } from "./element";
import { decryptSecret, headerContext, signingContext } from "./secrets";
import type {
  Env,
  FeatureRequestRow,
  ProjectRow,
  WebhookHeader,
  WebhookRow,
} from "./types";
import { renderTemplate } from "./template";
import { clip, hmacSha256Hex, now, randomId } from "./util";

export const WEBHOOK_USER_AGENT = "FeatureRequest-Webhook/1.0";
const ATTEMPT_DELAYS_MS = [0, 2_000, 8_000];
const ATTEMPT_TIMEOUT_MS = 10_000;
/** A system with its own body can be slow to answer, and is not called again after a timeout. */
const TEMPLATE_TIMEOUT_MS = 20_000;

/** Null when it is absent, was cut, or is not what the widget sends. */
function parseStored<T>(schema: ZodType<T>, raw: string | null): T | null {
  if (!raw) return null;
  try {
    return schema.safeParse(JSON.parse(raw)).data ?? null;
  } catch {
    return null;
  }
}

/** Public JSON shape of a feature request (API + webhook payload). */
export function serializeRequest(
  row: FeatureRequestRow,
  project: Pick<ProjectRow, "id" | "name"> & { description?: string | null },
  origin: string,
  screenshotUrls: string[],
) {
  return {
    id: row.id,
    number: row.number,
    title: row.title,
    description: row.description,
    status: row.status,
    project: {
      id: project.id,
      name: project.name,
      description: project.description ?? null,
    },
    reporter: { email: row.reporter_email },
    page: { url: row.page_url, title: row.page_title },
    element: parseStored(elementSchema, row.element),
    context: parseStored(contextSchema, row.context),
    /** They work for 30 days. */
    screenshot_urls: screenshotUrls,
    dashboard_url: `${origin}/#/request?id=${row.id}`,
    created_at: new Date(row.created_at).toISOString(),
    updated_at: new Date(row.updated_at).toISOString(),
  };
}

export type SerializedRequest = ReturnType<typeof serializeRequest>;

export interface WebhookEvent {
  event: "feature_request.created" | "ping";
  feature_request?: SerializedRequest;
  project?: SerializedRequest["project"];
}

/** What a test sends to a webhook with its own body, so that each placeholder has a value. */
function sampleRequest(): SerializedRequest {
  const at = new Date().toISOString();
  return {
    id: "fr_test",
    number: 0,
    title: "Test request: ignore it and change nothing",
    description:
      "This is a test of the webhook from the feature request dashboard. There is nothing to do.",
    status: "open",
    project: { id: "prj_test", name: "Test project", description: null },
    reporter: { email: "test@example.com" },
    page: { url: "https://example.com/", title: "Test page" },
    element: null,
    context: null,
    screenshot_urls: [],
    dashboard_url: "https://example.com/",
    created_at: at,
    updated_at: at,
  };
}

async function customHeaders(
  env: Env,
  hook: WebhookRow,
): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const h of JSON.parse(hook.headers) as WebhookHeader[])
    out[h.name] = h.secret
      ? await decryptSecret(env, h.value, headerContext(hook.id, h.name))
      : h.value;
  return out;
}

async function buildRequest(
  env: Env,
  hook: WebhookRow,
  payload: WebhookEvent,
  deliveryId: string,
  body: string,
): Promise<RequestInit> {
  let custom: Record<string, string>;
  let signingSecret: string;
  try {
    custom = await customHeaders(env, hook);
    signingSecret = await decryptSecret(
      env,
      hook.secret,
      signingContext(hook.id),
    );
  } catch {
    throw new Error(
      "Could not decrypt this webhook's secrets. Set its secret headers again and rotate its signing secret.",
    );
  }
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = await hmacSha256Hex(signingSecret, `${timestamp}.${body}`);
  return {
    method: "POST",
    // A redirect must not carry the headers to another address.
    redirect: "manual",
    headers: {
      ...custom,
      "content-type": "application/json",
      "user-agent": WEBHOOK_USER_AGENT,
      "x-fr-event": payload.event,
      "x-fr-delivery": deliveryId,
      "x-fr-timestamp": timestamp,
      "x-fr-signature": `sha256=${signature}`,
    },
    body,
    signal: AbortSignal.timeout(
      hook.body_template ? TEMPLATE_TIMEOUT_MS : ATTEMPT_TIMEOUT_MS,
    ),
  };
}

/**
 * With no answer, the receiver can have done the work. The default body has a delivery id
 * that tells a repeat apart, so it is sent again. Another system's body has none (a Claude
 * routine would start a second session), so it is not.
 */
function shouldRetry(hook: WebhookRow, status: number | null): boolean {
  if (status === null || status === 408) return hook.body_template === null;
  return status === 429 || status >= 500;
}

/**
 * Sign and POST an event to one webhook, with a couple of quick retries.
 * Signature: X-FR-Signature: sha256=<hex HMAC_SHA256(secret, `${timestamp}.${rawBody}`)>
 */
export async function deliver(
  env: Env,
  hook: WebhookRow,
  payload: WebhookEvent,
): Promise<boolean> {
  const deliveryId = randomId("whd", 16);
  const data = {
    id: deliveryId,
    ...payload,
    sent_at: new Date().toISOString(),
  };
  const sample =
    payload.event === "ping" && hook.body_template ? sampleRequest() : null;
  const body = hook.body_template
    ? renderTemplate(hook.body_template, {
        ...data,
        ...(sample ? { feature_request: sample, project: sample.project } : {}),
      })
    : JSON.stringify(data);

  for (let attempt = 1; attempt <= ATTEMPT_DELAYS_MS.length; attempt++) {
    const delay = ATTEMPT_DELAYS_MS[attempt - 1];
    if (delay) await new Promise((r) => setTimeout(r, delay));

    const started = Date.now();
    let status: number | null = null;
    let responseBody = "";
    let error: string | null = null;
    try {
      const res = await fetch(
        hook.url,
        await buildRequest(env, hook, payload, deliveryId, body),
      );
      status = res.status;
      responseBody = clip(await res.text().catch(() => ""), 2000);
    } catch (e) {
      error = clip(e instanceof Error ? e.message : String(e), 500);
    }
    const ok = status !== null && status >= 200 && status < 300;
    await env.DB.prepare(
      `INSERT INTO webhook_deliveries
        (id, webhook_id, request_id, event, attempt, status_code, ok, error, response_body, duration_ms, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        `${deliveryId}_${attempt}`,
        hook.id,
        payload.feature_request?.id ?? null,
        payload.event,
        attempt,
        status,
        ok ? 1 : 0,
        error,
        responseBody,
        Date.now() - started,
        now(),
      )
      .run();
    if (ok) return true;
    if (!shouldRetry(hook, status)) return false;
  }
  return false;
}

export async function webhooksForProject(
  env: Env,
  projectId: string,
): Promise<WebhookRow[]> {
  const { results } = await env.DB.prepare(
    "SELECT * FROM webhooks WHERE enabled = 1 AND (project_id IS NULL OR project_id = ?)",
  )
    .bind(projectId)
    .all<WebhookRow>();
  return results;
}

export async function fanOut(
  env: Env,
  request: SerializedRequest,
): Promise<void> {
  const hooks = await webhooksForProject(env, request.project.id);
  await Promise.allSettled(
    hooks.map((h) =>
      deliver(env, h, {
        event: "feature_request.created",
        feature_request: request,
        project: request.project,
      }),
    ),
  );
}
