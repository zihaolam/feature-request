import type { Env, FeatureRequestRow, ProjectRow, WebhookRow } from "./types";
import { clip, hmacSha256Hex, now, randomId } from "./util";

export const WEBHOOK_USER_AGENT = "FeatureRequest-Webhook/1.0";
const ATTEMPT_DELAYS_MS = [0, 2_000, 8_000];
const ATTEMPT_TIMEOUT_MS = 10_000;

function parseJson(raw: string | null): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/** Public JSON shape of a feature request (API + webhook payload). */
export function serializeRequest(
  row: FeatureRequestRow,
  project: Pick<ProjectRow, "id" | "name"> & { description?: string | null },
  origin: string,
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
    element: parseJson(row.element),
    context: parseJson(row.context),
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
  const body = JSON.stringify({
    id: deliveryId,
    ...payload,
    sent_at: new Date().toISOString(),
  });

  for (let attempt = 1; attempt <= ATTEMPT_DELAYS_MS.length; attempt++) {
    const delay = ATTEMPT_DELAYS_MS[attempt - 1];
    if (delay) await new Promise((r) => setTimeout(r, delay));

    const timestamp = Math.floor(Date.now() / 1000).toString();
    const signature = await hmacSha256Hex(hook.secret, `${timestamp}.${body}`);
    const started = Date.now();
    let status: number | null = null;
    let responseBody = "";
    let error: string | null = null;
    try {
      const res = await fetch(hook.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "user-agent": WEBHOOK_USER_AGENT,
          "x-fr-event": payload.event,
          "x-fr-delivery": deliveryId,
          "x-fr-timestamp": timestamp,
          "x-fr-signature": `sha256=${signature}`,
        },
        body,
        signal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS),
      });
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
    // Don't hammer endpoints that explicitly reject the request.
    if (
      status !== null &&
      status >= 400 &&
      status < 500 &&
      status !== 408 &&
      status !== 429
    )
      return false;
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
