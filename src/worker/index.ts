import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { Hono } from "hono";
import { cors } from "hono/cors";
import {
  HANDOFF_TTL_MS,
  getAccessUser,
  issueWidgetToken,
  requireWidgetToken,
  revokeWidgetToken,
} from "./auth";
import { getProject, loadRequest } from "./db";
import { approvePage, donePage, errorPage } from "./pages";
import { appRouter } from "./router";
import {
  MAX_SCREENSHOT_BYTES,
  screenshotLinker,
  serveScreenshot,
  storeScreenshot,
} from "./screenshots";
import type { AppEnv } from "./types";
import { clip, now, originOf, randomId, sha256b64url, safeEqual } from "./util";
import { fanOut, serializeRequest } from "./webhooks";

const app = new Hono<AppEnv>();

app.onError((err, c) => {
  console.error(err);
  return c.json({ error: "internal_error" }, 500);
});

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

/** JSON, or a form with that JSON in `request` and a JPEG in `screenshot`. */
async function readRequest(req: Request) {
  if (!req.headers.get("content-type")?.startsWith("multipart/form-data"))
    return { json: await req.text(), screenshot: null };
  const form = await req.formData();
  const file = form.get("screenshot");
  return {
    json: String(form.get("request") ?? ""),
    // Text is not an image: storeScreenshot refuses it.
    screenshot:
      typeof file === "string" ? new Blob([file]) : (file as Blob | null),
  };
}

widget.post("/requests", requireWidgetToken, async (c) => {
  const user = c.get("user");
  // The form around the image is small.
  if (Number(c.req.header("content-length")) > MAX_SCREENSHOT_BYTES + 200_000)
    return c.json({ error: "screenshot_too_large" }, 413);
  const sent = await readRequest(c.req.raw).catch(() => null);
  let b: Record<string, unknown> | null = null;
  try {
    b = JSON.parse(sent?.json ?? "");
  } catch {
    /* answered below */
  }
  if (!b) return c.json({ error: "bad_request" }, 400);
  const projectId = clip(b.projectId, 64);
  const title = clip(b.title, 200).trim();
  if (!title) return c.json({ error: "title_required" }, 400);
  const project = await getProject(c.env.DB, projectId);
  if (!project) return c.json({ error: "project_not_found" }, 404);

  const element = b.element ? clip(JSON.stringify(b.element), 60_000) : null;
  const context = b.context ? clip(JSON.stringify(b.context), 10_000) : null;
  let screenshotKey: string | null = null;
  if (sent?.screenshot) {
    if (sent.screenshot.size > MAX_SCREENSHOT_BYTES)
      return c.json({ error: "screenshot_too_large" }, 413);
    screenshotKey = await storeScreenshot(
      c.env,
      await sent.screenshot.arrayBuffer(),
    );
    if (!screenshotKey) return c.json({ error: "invalid_screenshot" }, 400);
  }
  const id = randomId("fr");
  const t = now();
  const insert = c.env.DB.prepare(
    `INSERT INTO feature_requests
      (id, number, project_id, title, description, status, reporter_email, page_url, page_title, element, context, screenshot_key, created_at, updated_at)
     SELECT ?, COALESCE(MAX(number), 0) + 1, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?
     FROM feature_requests WHERE project_id = ?`,
  ).bind(
    id,
    project.id,
    title,
    clip(b.description, 10_000),
    user.email,
    clip(b.pageUrl, 2000),
    clip(b.pageTitle, 300),
    element,
    context,
    screenshotKey,
    t,
    t,
    project.id,
  );
  try {
    await insert.run();
  } catch (e) {
    if (screenshotKey) await c.env.SCREENSHOTS.delete(screenshotKey);
    throw e;
  }

  const row = (await loadRequest(c.env.DB, id))!;
  const origin = originOf(c.req.url);
  const link = await screenshotLinker(c.env, origin);
  const serialized = serializeRequest(
    row,
    project,
    origin,
    await link(row.screenshot_key),
  );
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
// Dashboard API (behind Cloudflare Access): the tRPC router in router.ts
// ===========================================================================
app.all("/api/trpc/*", (c) =>
  fetchRequestHandler({
    endpoint: "/api/trpc",
    req: c.req.raw,
    router: appRouter,
    createContext: async () => ({
      env: c.env,
      user: await getAccessUser(c.req.raw, c.env),
      origin: originOf(c.req.url),
      waitUntil: (p) => c.executionCtx.waitUntil(p),
    }),
    onError: ({ error, path }) => {
      if (error.code === "INTERNAL_SERVER_ERROR") console.error(path, error);
    },
  }),
);

// The token is the only check here: see screenshots.ts.
app.get("/assets/:key", (c) =>
  serveScreenshot(c.env, c.req.param("key"), c.req.query("token") ?? ""),
);

app.all("/api/*", (c) => c.json({ error: "not_found" }, 404));

export default app;
