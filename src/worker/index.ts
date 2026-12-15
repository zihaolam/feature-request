import { Hono } from "hono";
import { cors } from "hono/cors";
import {
  HANDOFF_TTL_MS,
  getAccessUser,
  issueWidgetToken,
  requireAccess,
  requireWidgetToken,
  revokeWidgetToken,
} from "./auth";
import { buildHeaders, HeaderError, keepsSecret } from "./headers";
import { approvePage, donePage, errorPage } from "./pages";
import { encryptSecret, rotateKey, signingContext } from "./secrets";
import {
  STATUSES,
  type AppEnv,
  type FeatureRequestRow,
  type ProjectRow,
  type WebhookHeader,
  type WebhookRow,
} from "./types";
import {
  clip,
  isValidWebhookUrl,
  now,
  randomId,
  randomToken,
  sha256b64url,
  safeEqual,
} from "./util";
import { isValidTemplate } from "./template";
import { deliver, fanOut, serializeRequest } from "./webhooks";

const app = new Hono<AppEnv>();

app.onError((err, c) => {
  if (!(err instanceof HeaderError)) console.error(err);
  if (err instanceof HeaderError) return c.json({ error: err.code }, 400);
  return c.json({ error: "internal_error" }, 500);
});

const originOf = (url: string) => new URL(url).origin;

async function getProject(db: D1Database, id: string) {
  return db
    .prepare("SELECT * FROM projects WHERE id = ?")
    .bind(id)
    .first<ProjectRow>();
}

async function loadRequest(db: D1Database, id: string) {
  return db
    .prepare(
      `SELECT r.*, p.name AS project_name, p.description AS project_description FROM feature_requests r
       LEFT JOIN projects p ON p.id = r.project_id WHERE r.id = ?`,
    )
    .bind(id)
    .first<
      FeatureRequestRow & {
        project_name: string | null;
        project_description: string | null;
      }
    >();
}

// ===========================================================================
// Widget API — called cross-origin from any site embedding widget.js.
// Authenticated with a bearer token (NOT the Access cookie), so this path must
// be excluded from Cloudflare Access with a "Bypass" policy.
// ===========================================================================
const widget = new Hono<AppEnv>();
widget.use(
  "*",
  cors({
    origin: (o) => o || "*",
    allowHeaders: ["authorization", "content-type"],
    allowMethods: ["GET", "POST", "OPTIONS"],
    maxAge: 86400,
  }),
);

widget.get("/projects/:id", async (c) => {
  const p = await getProject(c.env.DB, c.req.param("id"));
  if (!p) return c.json({ error: "project_not_found" }, 404);
  return c.json({ id: p.id, name: p.name });
});

/** Exchange a completed sign-in hand-off for a bearer token (PKCE style). */
widget.post("/auth/redeem", async (c) => {
  const body = await c.req
    .json<{ handoff?: string; verifier?: string }>()
    .catch(() => ({}) as never);
  if (!body.handoff || !body.verifier)
    return c.json({ error: "bad_request" }, 400);
  const row = await c.env.DB.prepare("SELECT * FROM auth_handoffs WHERE id = ?")
    .bind(body.handoff)
    .first<{
      id: string;
      challenge: string;
      origin: string;
      token: string | null;
      created_at: number;
    }>();
  if (!row) return c.json({ status: "pending" }, 202);
  if (row.created_at < now() - HANDOFF_TTL_MS) {
    await c.env.DB.prepare("DELETE FROM auth_handoffs WHERE id = ?")
      .bind(row.id)
      .run();
    return c.json({ error: "expired" }, 410);
  }
  const reqOrigin = c.req.header("origin") ?? "";
  if (
    !safeEqual(await sha256b64url(body.verifier), row.challenge) ||
    reqOrigin !== row.origin
  ) {
    return c.json({ error: "forbidden" }, 403);
  }
  if (!row.token) return c.json({ status: "pending" }, 202);
  await c.env.DB.prepare("DELETE FROM auth_handoffs WHERE id = ?")
    .bind(row.id)
    .run();
  const email = await c.env.DB.prepare(
    "SELECT email FROM widget_tokens WHERE token_hash = ?",
  )
    .bind(await sha256b64url(row.token))
    .first<string>("email");
  return c.json({ status: "ok", token: row.token, email });
});

widget.get("/me", requireWidgetToken, (c) => c.json(c.get("user")));

widget.post("/auth/logout", async (c) => {
  await revokeWidgetToken(c.req.raw, c.env);
  return c.json({ ok: true });
});

widget.post("/requests", requireWidgetToken, async (c) => {
  const user = c.get("user");
  const b = await c.req.json<Record<string, unknown>>().catch(() => null);
  if (!b) return c.json({ error: "bad_request" }, 400);
  const projectId = clip(b.projectId, 64);
  const title = clip(b.title, 200).trim();
  if (!title) return c.json({ error: "title_required" }, 400);
  const project = await getProject(c.env.DB, projectId);
  if (!project) return c.json({ error: "project_not_found" }, 404);

  const element = b.element ? clip(JSON.stringify(b.element), 60_000) : null;
  const context = b.context ? clip(JSON.stringify(b.context), 10_000) : null;
  const id = randomId("fr");
  const t = now();
  await c.env.DB.prepare(
    `INSERT INTO feature_requests
      (id, number, project_id, title, description, status, reporter_email, page_url, page_title, element, context, created_at, updated_at)
     SELECT ?, COALESCE(MAX(number), 0) + 1, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?
     FROM feature_requests WHERE project_id = ?`,
  )
    .bind(
      id,
      project.id,
      title,
      clip(b.description, 10_000),
      user.email,
      clip(b.pageUrl, 2000),
      clip(b.pageTitle, 300),
      element,
      context,
      t,
      t,
      project.id,
    )
    .run();

  const row = (await loadRequest(c.env.DB, id))!;
  const serialized = serializeRequest(row, project, originOf(c.req.url));
  c.executionCtx.waitUntil(fanOut(c.env, serialized));
  return c.json(serialized, 201);
});

app.route("/api/widget", widget);

// ===========================================================================
// Sign-in hand-off pages (behind Cloudflare Access).
// The widget opens /auth/widget in a new tab. Access handles the login, then the
// user approves the origin, we mint a token and park it in auth_handoffs. The
// widget (back in the original tab) redeems it with its PKCE verifier.
// ===========================================================================
app.get("/auth/widget", async (c) => {
  const user = await getAccessUser(c.req.raw, c.env);
  if (!user)
    return c.html(
      errorPage("You are not signed in with Cloudflare Access."),
      401,
    );
  const handoff = c.req.query("h") ?? "";
  const challenge = c.req.query("c") ?? "";
  const origin = c.req.query("o") ?? "";
  const projectId = c.req.query("p") ?? "";
  if (
    !/^[A-Za-z0-9_-]{16,128}$/.test(handoff) ||
    !/^[A-Za-z0-9_-]{43}$/.test(challenge)
  ) {
    return c.html(errorPage("This sign-in link is invalid."), 400);
  }
  let parsedOrigin: string;
  try {
    parsedOrigin = new URL(origin).origin;
  } catch {
    return c.html(errorPage("This sign-in link has an invalid origin."), 400);
  }
  const project = projectId ? await getProject(c.env.DB, projectId) : null;
  return c.html(
    approvePage({
      email: user.email,
      origin: parsedOrigin,
      handoff,
      challenge,
      projectName: project?.name ?? null,
    }),
  );
});

app.post("/auth/widget", async (c) => {
  const user = await getAccessUser(c.req.raw, c.env);
  if (!user)
    return c.html(
      errorPage("You are not signed in with Cloudflare Access."),
      401,
    );
  // CSRF: only accept form posts from our own pages.
  if (c.req.header("origin") !== originOf(c.req.url))
    return c.html(errorPage("Cross-site request blocked."), 403);
  const form = await c.req.parseBody();
  const handoff = String(form.h ?? "");
  const challenge = String(form.c ?? "");
  const origin = String(form.o ?? "");
  if (
    !/^[A-Za-z0-9_-]{16,128}$/.test(handoff) ||
    !/^[A-Za-z0-9_-]{43}$/.test(challenge) ||
    !origin
  ) {
    return c.html(errorPage("This sign-in link is invalid."), 400);
  }
  const token = await issueWidgetToken(c.env, user.email);
  await c.env.DB.prepare(
    `INSERT INTO auth_handoffs (id, challenge, origin, token, created_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO NOTHING`,
  )
    .bind(handoff, challenge, origin, token, now())
    .run();
  // Opportunistic cleanup of stale hand-offs.
  c.executionCtx.waitUntil(
    c.env.DB.prepare("DELETE FROM auth_handoffs WHERE created_at < ?")
      .bind(now() - HANDOFF_TTL_MS)
      .run(),
  );
  return c.html(donePage({ origin, handoff, email: user.email }));
});

// ===========================================================================
// Dashboard API (behind Cloudflare Access)
// ===========================================================================
const api = new Hono<AppEnv>();
api.use("*", async (c, next) => {
  // /api/widget/* is token-authenticated and mounted separately above.
  if (c.req.path.startsWith("/api/widget/")) return next();
  return requireAccess(c, next);
});

api.get("/me", (c) => c.json(c.get("user")));

// ---- Projects -------------------------------------------------------------
api.get("/projects", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT p.*, (SELECT COUNT(*) FROM feature_requests r WHERE r.project_id = p.id) AS request_count
     FROM projects p ORDER BY p.created_at DESC`,
  ).all();
  return c.json(results);
});

api.post("/projects", async (c) => {
  const b = await c.req
    .json<{ name?: string; description?: string }>()
    .catch(() => ({}) as never);
  const name = clip(b.name, 100).trim();
  if (!name) return c.json({ error: "name_required" }, 400);
  const row: ProjectRow = {
    id: randomId("prj", 10),
    name,
    description: clip(b.description, 1000),
    created_by: c.get("user").email,
    created_at: now(),
  };
  await c.env.DB.prepare(
    "INSERT INTO projects (id, name, description, created_by, created_at) VALUES (?, ?, ?, ?, ?)",
  )
    .bind(row.id, row.name, row.description, row.created_by, row.created_at)
    .run();
  return c.json({ ...row, request_count: 0 }, 201);
});

api.patch("/projects/:id", async (c) => {
  const b = await c.req
    .json<{ name?: string; description?: string }>()
    .catch(() => ({}) as never);
  const p = await getProject(c.env.DB, c.req.param("id"));
  if (!p) return c.json({ error: "not_found" }, 404);
  const name = b.name !== undefined ? clip(b.name, 100).trim() : p.name;
  if (!name) return c.json({ error: "name_required" }, 400);
  const description =
    b.description !== undefined ? clip(b.description, 1000) : p.description;
  await c.env.DB.prepare(
    "UPDATE projects SET name = ?, description = ? WHERE id = ?",
  )
    .bind(name, description, p.id)
    .run();
  return c.json({ ...p, name, description });
});

api.delete("/projects/:id", async (c) => {
  const id = c.req.param("id");
  // D1 enforces foreign keys, but be explicit so the delete works regardless.
  await c.env.DB.batch([
    c.env.DB.prepare(
      "DELETE FROM webhook_deliveries WHERE request_id IN (SELECT id FROM feature_requests WHERE project_id = ?)",
    ).bind(id),
    c.env.DB.prepare("DELETE FROM feature_requests WHERE project_id = ?").bind(
      id,
    ),
    c.env.DB.prepare(
      "DELETE FROM webhook_deliveries WHERE webhook_id IN (SELECT id FROM webhooks WHERE project_id = ?)",
    ).bind(id),
    c.env.DB.prepare("DELETE FROM webhooks WHERE project_id = ?").bind(id),
    c.env.DB.prepare("DELETE FROM projects WHERE id = ?").bind(id),
  ]);
  return c.json({ ok: true });
});

// ---- Feature requests -----------------------------------------------------
api.get("/requests", async (c) => {
  const user = c.get("user");
  const scope = c.req.query("scope") === "mine" ? "mine" : "all";
  const where: string[] = [];
  const params: unknown[] = [];
  if (scope === "mine") {
    where.push("r.reporter_email = ?");
    params.push(user.email);
  }
  const project = c.req.query("project");
  if (project) {
    where.push("r.project_id = ?");
    params.push(project);
  }
  const status = c.req.query("status");
  if (status && (STATUSES as readonly string[]).includes(status)) {
    where.push("r.status = ?");
    params.push(status);
  }
  const q = c.req.query("q")?.trim();
  if (q) {
    where.push(
      "(r.title LIKE ? OR r.description LIKE ? OR r.reporter_email LIKE ?)",
    );
    const like = `%${q.replace(/[%_]/g, (m) => `\\${m}`)}%`;
    params.push(like, like, like);
  }
  const before = Number(c.req.query("before"));
  if (before > 0) {
    where.push("r.created_at < ?");
    params.push(before);
  }
  const limit = Math.min(Math.max(Number(c.req.query("limit")) || 50, 1), 100);
  const sql = `SELECT r.*, p.name AS project_name FROM feature_requests r
    LEFT JOIN projects p ON p.id = r.project_id
    ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY r.created_at DESC LIMIT ?`;
  const { results } = await c.env.DB.prepare(
    sql.replace(/LIKE \?/g, "LIKE ? ESCAPE '\\'"),
  )
    .bind(...params, limit + 1)
    .all<FeatureRequestRow & { project_name: string | null }>();
  const origin = originOf(c.req.url);
  const page = results.slice(0, limit);
  return c.json({
    items: page.map((r) =>
      serializeRequest(
        r,
        { id: r.project_id, name: r.project_name ?? "" },
        origin,
      ),
    ),
    next: results.length > limit ? page[page.length - 1].created_at : null,
  });
});

api.get("/requests/:id", async (c) => {
  const r = await loadRequest(c.env.DB, c.req.param("id"));
  if (!r) return c.json({ error: "not_found" }, 404);
  const { results: deliveries } = await c.env.DB.prepare(
    `SELECT d.id, d.webhook_id, w.name AS webhook_name, d.event, d.attempt, d.status_code, d.ok, d.error, d.duration_ms, d.created_at
     FROM webhook_deliveries d LEFT JOIN webhooks w ON w.id = d.webhook_id
     WHERE d.request_id = ? ORDER BY d.created_at DESC LIMIT 50`,
  )
    .bind(r.id)
    .all();
  return c.json({
    ...serializeRequest(
      r,
      {
        id: r.project_id,
        name: r.project_name ?? "",
        description: r.project_description,
      },
      originOf(c.req.url),
    ),
    deliveries,
  });
});

api.patch("/requests/:id", async (c) => {
  const b = await c.req
    .json<{ status?: string; title?: string; description?: string }>()
    .catch(() => ({}) as never);
  const r = await loadRequest(c.env.DB, c.req.param("id"));
  if (!r) return c.json({ error: "not_found" }, 404);
  const status = b.status ?? r.status;
  if (!(STATUSES as readonly string[]).includes(status))
    return c.json({ error: "invalid_status" }, 400);
  const title =
    b.title !== undefined ? clip(b.title, 200).trim() || r.title : r.title;
  const description =
    b.description !== undefined ? clip(b.description, 10_000) : r.description;
  await c.env.DB.prepare(
    "UPDATE feature_requests SET status = ?, title = ?, description = ?, updated_at = ? WHERE id = ?",
  )
    .bind(status, title, description, now(), r.id)
    .run();
  const updated = (await loadRequest(c.env.DB, r.id))!;
  return c.json(
    serializeRequest(
      updated,
      {
        id: updated.project_id,
        name: updated.project_name ?? "",
        description: updated.project_description,
      },
      originOf(c.req.url),
    ),
  );
});

api.delete("/requests/:id", async (c) => {
  const r = await loadRequest(c.env.DB, c.req.param("id"));
  if (!r) return c.json({ error: "not_found" }, 404);
  if (r.reporter_email !== c.get("user").email)
    return c.json({ error: "only_reporter_can_delete" }, 403);
  await c.env.DB.batch([
    c.env.DB.prepare(
      "DELETE FROM webhook_deliveries WHERE request_id = ?",
    ).bind(r.id),
    c.env.DB.prepare("DELETE FROM feature_requests WHERE id = ?").bind(r.id),
  ]);
  return c.json({ ok: true });
});

/** Re-send a request to every matching webhook (e.g. after fixing the receiver). */
api.post("/requests/:id/redeliver", async (c) => {
  const r = await loadRequest(c.env.DB, c.req.param("id"));
  if (!r) return c.json({ error: "not_found" }, 404);
  const serialized = serializeRequest(
    r,
    {
      id: r.project_id,
      name: r.project_name ?? "",
      description: r.project_description,
    },
    originOf(c.req.url),
  );
  c.executionCtx.waitUntil(fanOut(c.env, serialized));
  return c.json({ ok: true });
});

// ---- Webhooks -------------------------------------------------------------
const allowHttp = (env: AppEnv["Bindings"]) => Boolean(env.DEV_USER_EMAIL);

const newSigningSecret = () => `whsec_${randomToken(24)}`;
/** Undefined when it is not valid. */
function parseTemplate(raw: unknown): string | null | undefined {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw !== "string" || raw.length > 20_000) return undefined;
  return isValidTemplate(raw) ? raw : undefined;
}
const parseHeaders = (h: WebhookRow) =>
  JSON.parse(h.headers) as WebhookHeader[];

/** What the browser gets: no signing secret, and no value of a secret header. */
function publicHook(h: WebhookRow & { project_name?: string | null }) {
  const { secret: _, ...rest } = h;
  return {
    ...rest,
    enabled: Boolean(h.enabled),
    headers: parseHeaders(h).map((x) =>
      x.secret ? { name: x.name, secret: true } : x,
    ),
  };
}

api.get("/webhooks", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT w.*, p.name AS project_name,
       (SELECT ok FROM webhook_deliveries d WHERE d.webhook_id = w.id ORDER BY d.created_at DESC LIMIT 1) AS last_ok,
       (SELECT created_at FROM webhook_deliveries d WHERE d.webhook_id = w.id ORDER BY d.created_at DESC LIMIT 1) AS last_delivery_at
     FROM webhooks w LEFT JOIN projects p ON p.id = w.project_id ORDER BY w.created_at DESC`,
  ).all<WebhookRow & { project_name: string | null }>();
  return c.json(results.map(publicHook));
});

interface WebhookInput {
  name?: string;
  url?: string;
  /** JSON with placeholders. Null or empty: the whole event. */
  body_template?: string | null;
  headers?: unknown;
  project_id?: string | null;
  enabled?: boolean;
  rotate_secret?: boolean;
}

api.post("/webhooks", async (c) => {
  const b = await c.req.json<WebhookInput>().catch(() => ({}) as never);
  const user = c.get("user").email;
  const template = parseTemplate(b.body_template);
  if (template === undefined) return c.json({ error: "invalid_template" }, 400);
  const url = clip(b.url, 2000).trim();
  if (!isValidWebhookUrl(url, allowHttp(c.env)))
    return c.json({ error: "invalid_url" }, 400);
  const projectId = b.project_id || null;
  if (projectId && !(await getProject(c.env.DB, projectId)))
    return c.json({ error: "project_not_found" }, 400);
  const id = randomId("wh", 10);
  const signingSecret = newSigningSecret();
  const headers = await buildHeaders(c.env, user, id, b.headers ?? [], []);
  const row: WebhookRow = {
    id,
    name: clip(b.name, 100).trim() || new URL(url).host,
    url,
    secret: await encryptSecret(c.env, user, signingSecret, signingContext(id)),
    headers: JSON.stringify(headers),
    body_template: template,
    project_id: projectId,
    enabled: 1,
    created_by: user,
    created_at: now(),
  };
  await c.env.DB.prepare(
    `INSERT INTO webhooks (id, name, url, secret, headers, body_template, project_id, enabled, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      row.id,
      row.name,
      row.url,
      row.secret,
      row.headers,
      row.body_template,
      row.project_id,
      row.enabled,
      row.created_by,
      row.created_at,
    )
    .run();
  // The signing secret leaves the Worker only here and when it is rotated.
  return c.json({ ...publicHook(row), signing_secret: signingSecret }, 201);
});

api.patch("/webhooks/:id", async (c) => {
  const h = await c.env.DB.prepare("SELECT * FROM webhooks WHERE id = ?")
    .bind(c.req.param("id"))
    .first<WebhookRow>();
  if (!h) return c.json({ error: "not_found" }, 404);
  const b = await c.req.json<WebhookInput>().catch(() => ({}) as never);
  const user = c.get("user").email;
  const next = { ...h };
  if (b.name !== undefined) next.name = clip(b.name, 100).trim() || h.name;
  if (b.body_template !== undefined) {
    const template = parseTemplate(b.body_template);
    if (template === undefined)
      return c.json({ error: "invalid_template" }, 400);
    next.body_template = template;
  }
  if (b.url !== undefined) {
    const url = clip(b.url, 2000).trim();
    if (!isValidWebhookUrl(url, allowHttp(c.env)))
      return c.json({ error: "invalid_url" }, 400);
    next.url = url;
  }
  if (b.headers !== undefined)
    next.headers = JSON.stringify(
      await buildHeaders(c.env, user, h.id, b.headers, parseHeaders(h)),
    );
  // Or a person could point the webhook at their own server to read a stored secret.
  if (
    new URL(next.url).origin !== new URL(h.url).origin &&
    keepsSecret(parseHeaders(next), parseHeaders(h))
  )
    return c.json({ error: "secrets_need_reentry" }, 400);
  if (b.project_id !== undefined) {
    next.project_id = b.project_id || null;
    if (next.project_id && !(await getProject(c.env.DB, next.project_id)))
      return c.json({ error: "project_not_found" }, 400);
  }
  if (b.enabled !== undefined) next.enabled = b.enabled ? 1 : 0;
  let signingSecret: string | undefined;
  if (b.rotate_secret) {
    signingSecret = newSigningSecret();
    next.secret = await encryptSecret(
      c.env,
      user,
      signingSecret,
      signingContext(h.id),
    );
  }
  // The url, secret and headers must still be the ones read above: another edit could have
  // changed the address, or a key rotation the ciphertext.
  const { meta } = await c.env.DB.prepare(
    `UPDATE webhooks SET name = ?, url = ?, project_id = ?, enabled = ?, secret = ?, headers = ?, body_template = ?
     WHERE id = ? AND url = ? AND secret = ? AND headers = ?`,
  )
    .bind(
      next.name,
      next.url,
      next.project_id,
      next.enabled,
      next.secret,
      next.headers,
      next.body_template,
      h.id,
      h.url,
      h.secret,
      h.headers,
    )
    .run();
  if (!meta.changes) return c.json({ error: "conflict" }, 409);
  return c.json({
    ...publicHook(next),
    ...(signingSecret ? { signing_secret: signingSecret } : {}),
  });
});

api.delete("/webhooks/:id", async (c) => {
  const id = c.req.param("id");
  await c.env.DB.batch([
    c.env.DB.prepare(
      "DELETE FROM webhook_deliveries WHERE webhook_id = ?",
    ).bind(id),
    c.env.DB.prepare("DELETE FROM webhooks WHERE id = ?").bind(id),
  ]);
  return c.json({ ok: true });
});

api.post("/webhooks/:id/test", async (c) => {
  const h = await c.env.DB.prepare("SELECT * FROM webhooks WHERE id = ?")
    .bind(c.req.param("id"))
    .first<WebhookRow>();
  if (!h) return c.json({ error: "not_found" }, 404);
  const ok = await deliver(c.env, h, { event: "ping" });
  const last = await c.env.DB.prepare(
    "SELECT status_code, error, response_body, duration_ms FROM webhook_deliveries WHERE webhook_id = ? ORDER BY created_at DESC LIMIT 1",
  )
    .bind(h.id)
    .first();
  return c.json({ ok, last });
});

api.get("/webhooks/:id/deliveries", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT d.*, r.title AS request_title FROM webhook_deliveries d
     LEFT JOIN feature_requests r ON r.id = d.request_id
     WHERE d.webhook_id = ? ORDER BY d.created_at DESC LIMIT 50`,
  )
    .bind(c.req.param("id"))
    .all();
  return c.json(results);
});

// ---- The key that encrypts the webhooks' secrets --------------------------
api.get("/encryption-key", async (c) => {
  const row = await c.env.DB.prepare(
    "SELECT id, created_by, created_at FROM encryption_keys ORDER BY created_at DESC LIMIT 1",
  ).first();
  return c.json({ key: row });
});

api.post("/encryption-key/rotate", async (c) => {
  await rotateKey(c.env, c.get("user").email);
  return c.json({ ok: true });
});

app.route("/api", api);

app.all("/api/*", (c) => c.json({ error: "not_found" }, 404));

export default app;
