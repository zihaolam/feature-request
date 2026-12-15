/**
 * The dashboard's API, as a tRPC router at /api/trpc. The dashboard imports only its type.
 *
 * Import `D1Database` and the like from "@cloudflare/workers-types" in the files that this one
 * reaches: the dashboard has no Cloudflare globals, and a type that an editor cannot find there
 * becomes `any`. src/dashboard/src/trpc.test-d.ts fails if an `any` gets through.
 */
import { initTRPC, TRPCError } from "@trpc/server";
import { z } from "zod";
import { getProject, loadRequest } from "./db";
import { buildHeaders, keepsSecret } from "./headers";
import { screenshotLinker } from "./screenshots";
import { encryptSecret, rotateKey, signingContext } from "./secrets";
import { isValidTemplate } from "./template";
import {
  STATUSES,
  type DeliveryRow,
  type Env,
  type FeatureRequestRow,
  type ProjectRow,
  type User,
  type WebhookHeader,
  type WebhookRow,
} from "./types";
import { clip, isValidWebhookUrl, now, randomId, randomToken } from "./util";
import { deliver, fanOut, serializeRequest } from "./webhooks";

export interface Context {
  env: Env;
  /** Null when Cloudflare Access did not sign the request. */
  user: User | null;
  /** This Worker's own origin. */
  origin: string;
  waitUntil: (promise: Promise<unknown>) => void;
}

const t = initTRPC.context<Context>().create({
  isDev: false, // No stack traces in answers.
  errorFormatter: ({ shape, error }) =>
    // `cause` means that something threw it: its text can hold SQL or other internals.
    error.code === "INTERNAL_SERVER_ERROR" && error.cause
      ? { ...shape, message: "internal_error" }
      : shape,
});

/** Every procedure needs a valid Cloudflare Access identity. */
const authed = t.procedure.use(({ ctx, next }) => {
  if (ctx.user) return next({ ctx: { ...ctx, user: ctx.user } });
  const { env } = ctx;
  if ((env.ACCESS_TEAM_DOMAIN && env.ACCESS_AUD) || env.DEV_USER_EMAIL)
    throw new TRPCError({ code: "UNAUTHORIZED", message: "signed_out" });
  throw new TRPCError({
    code: "INTERNAL_SERVER_ERROR",
    message: "Server misconfigured: set ACCESS_TEAM_DOMAIN and ACCESS_AUD",
  });
});

/** The message is a code that the dashboard turns into text. */
const badRequest = (message: string) =>
  new TRPCError({ code: "BAD_REQUEST", message });
const notFound = () =>
  new TRPCError({ code: "NOT_FOUND", message: "not_found" });

/** Longer text is cut, not refused. */
const text = (max: number) => z.string().transform((s) => clip(s, max).trim());
const byId = z.object({ id: z.string() });

// ---- Projects -------------------------------------------------------------
const projects = t.router({
  list: authed.query(async ({ ctx }) => {
    const { results } = await ctx.env.DB.prepare(
      `SELECT p.*, (SELECT COUNT(*) FROM feature_requests r WHERE r.project_id = p.id) AS request_count
       FROM projects p ORDER BY p.created_at DESC`,
    ).all<ProjectRow & { request_count: number }>();
    return results;
  }),

  create: authed
    .input(z.object({ name: text(100), description: text(1000).optional() }))
    .mutation(async ({ ctx, input }) => {
      if (!input.name) throw badRequest("name_required");
      const row: ProjectRow = {
        id: randomId("prj", 10),
        name: input.name,
        description: input.description ?? "",
        created_by: ctx.user.email,
        created_at: now(),
      };
      await ctx.env.DB.prepare(
        "INSERT INTO projects (id, name, description, created_by, created_at) VALUES (?, ?, ?, ?, ?)",
      )
        .bind(row.id, row.name, row.description, row.created_by, row.created_at)
        .run();
      return { ...row, request_count: 0 };
    }),

  delete: authed.input(byId).mutation(async ({ ctx, input: { id } }) => {
    const { DB } = ctx.env;
    const { results: shots } = await DB.prepare(
      "SELECT screenshot_key AS key FROM feature_requests WHERE project_id = ? AND screenshot_key IS NOT NULL",
    )
      .bind(id)
      .all<{ key: string }>();
    // D1 enforces foreign keys, but be explicit so the delete works regardless.
    await DB.batch([
      DB.prepare(
        "DELETE FROM webhook_deliveries WHERE request_id IN (SELECT id FROM feature_requests WHERE project_id = ?)",
      ).bind(id),
      DB.prepare("DELETE FROM feature_requests WHERE project_id = ?").bind(id),
      DB.prepare(
        "DELETE FROM webhook_deliveries WHERE webhook_id IN (SELECT id FROM webhooks WHERE project_id = ?)",
      ).bind(id),
      DB.prepare("DELETE FROM webhooks WHERE project_id = ?").bind(id),
      DB.prepare("DELETE FROM projects WHERE id = ?").bind(id),
    ]);
    // R2 deletes at most 1000 objects in one call.
    for (let i = 0; i < shots.length; i += 1000)
      await ctx.env.SCREENSHOTS.delete(
        shots.slice(i, i + 1000).map((s) => s.key),
      );
  }),
});

// ---- Feature requests -----------------------------------------------------
type LoadedRequest = NonNullable<Awaited<ReturnType<typeof loadRequest>>>;

const serializeLoaded = async (r: LoadedRequest, { env, origin }: Context) =>
  serializeRequest(
    r,
    {
      id: r.project_id,
      name: r.project_name ?? "",
      description: r.project_description,
    },
    origin,
    await (
      await screenshotLinker(env, origin)
    )(r.screenshot_key),
  );

const requests = t.router({
  list: authed
    .input(
      z.object({
        scope: z.enum(["mine", "all"]),
        project: z.string().nullish(),
        status: z.enum(STATUSES).nullish(),
        q: z.string().nullish(),
        before: z.number().nullish(),
        limit: z.number().int().min(1).max(100).default(50),
      }),
    )
    .query(async ({ ctx, input }) => {
      const where: string[] = [];
      const params: unknown[] = [];
      if (input.scope === "mine") {
        where.push("r.reporter_email = ?");
        params.push(ctx.user.email);
      }
      if (input.project) {
        where.push("r.project_id = ?");
        params.push(input.project);
      }
      if (input.status) {
        where.push("r.status = ?");
        params.push(input.status);
      }
      const q = input.q?.trim();
      if (q) {
        where.push(
          `(r.title LIKE ? ESCAPE '\\' OR r.description LIKE ? ESCAPE '\\' OR r.reporter_email LIKE ? ESCAPE '\\')`,
        );
        const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
        params.push(like, like, like);
      }
      if (input.before) {
        where.push("r.created_at < ?");
        params.push(input.before);
      }
      const { results } = await ctx.env.DB.prepare(
        `SELECT r.*, p.name AS project_name FROM feature_requests r
         LEFT JOIN projects p ON p.id = r.project_id
         ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
         ORDER BY r.created_at DESC LIMIT ?`,
      )
        .bind(...params, input.limit + 1)
        .all<FeatureRequestRow & { project_name: string | null }>();
      const page = results.slice(0, input.limit);
      const link = await screenshotLinker(ctx.env, ctx.origin);
      return {
        items: await Promise.all(
          page.map(async (r) =>
            serializeRequest(
              r,
              { id: r.project_id, name: r.project_name ?? "" },
              ctx.origin,
              await link(r.screenshot_key),
            ),
          ),
        ),
        next:
          results.length > input.limit
            ? page[page.length - 1].created_at
            : null,
      };
    }),

  get: authed.input(byId).query(async ({ ctx, input }) => {
    const r = await loadRequest(ctx.env.DB, input.id);
    if (!r) throw notFound();
    const { results: deliveries } = await ctx.env.DB.prepare(
      `SELECT d.id, d.webhook_id, w.name AS webhook_name, d.event, d.attempt, d.status_code, d.ok, d.error, d.duration_ms, d.created_at
       FROM webhook_deliveries d LEFT JOIN webhooks w ON w.id = d.webhook_id
       WHERE d.request_id = ? ORDER BY d.created_at DESC LIMIT 50`,
    )
      .bind(r.id)
      .all<
        Omit<DeliveryRow, "request_id" | "response_body"> & {
          webhook_name: string | null;
        }
      >();
    return { ...(await serializeLoaded(r, ctx)), deliveries };
  }),

  setStatus: authed
    .input(z.object({ id: z.string(), status: z.enum(STATUSES) }))
    .mutation(async ({ ctx, input }) => {
      const { meta } = await ctx.env.DB.prepare(
        "UPDATE feature_requests SET status = ?, updated_at = ? WHERE id = ?",
      )
        .bind(input.status, now(), input.id)
        .run();
      if (!meta.changes) throw notFound();
    }),

  delete: authed.input(byId).mutation(async ({ ctx, input }) => {
    const { DB } = ctx.env;
    const r = await loadRequest(DB, input.id);
    if (!r) throw notFound();
    if (r.reporter_email !== ctx.user.email)
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "only_reporter_can_delete",
      });
    await DB.batch([
      DB.prepare("DELETE FROM webhook_deliveries WHERE request_id = ?").bind(
        r.id,
      ),
      DB.prepare("DELETE FROM feature_requests WHERE id = ?").bind(r.id),
    ]);
    if (r.screenshot_key) await ctx.env.SCREENSHOTS.delete(r.screenshot_key);
  }),

  /** Re-send a request to every matching webhook (e.g. after fixing the receiver). */
  redeliver: authed.input(byId).mutation(async ({ ctx, input }) => {
    const r = await loadRequest(ctx.env.DB, input.id);
    if (!r) throw notFound();
    ctx.waitUntil(fanOut(ctx.env, await serializeLoaded(r, ctx)));
  }),
});

// ---- Webhooks -------------------------------------------------------------
const newSigningSecret = () => `whsec_${randomToken(24)}`;
const parseHeaders = (h: WebhookRow) =>
  JSON.parse(h.headers) as WebhookHeader[];

type PublicHeader =
  | { name: string; value: string; secret: false }
  | { name: string; secret: true };

/** What the browser gets: no signing secret, and no value of a secret header. */
function publicHook(h: WebhookRow) {
  const { secret: _, ...rest } = h;
  return {
    ...rest,
    enabled: Boolean(h.enabled),
    headers: parseHeaders(h).map((x): PublicHeader =>
      x.secret
        ? { name: x.name, secret: true }
        : { name: x.name, value: x.value, secret: false },
    ),
  };
}

function checkUrl(raw: string, env: Env): string {
  const url = clip(raw, 2000).trim();
  if (!isValidWebhookUrl(url, Boolean(env.DEV_USER_EMAIL)))
    throw badRequest("invalid_url");
  return url;
}

/** Empty or null: the whole event. */
function checkTemplate(raw: string | null): string | null {
  if (!raw) return null;
  if (raw.length > 20_000 || !isValidTemplate(raw))
    throw badRequest("invalid_template");
  return raw;
}

async function checkProject(id: string | null, env: Env) {
  if (id && !(await getProject(env.DB, id)))
    throw badRequest("project_not_found");
  return id || null;
}

async function loadHook(env: Env, id: string): Promise<WebhookRow> {
  const h = await env.DB.prepare("SELECT * FROM webhooks WHERE id = ?")
    .bind(id)
    .first<WebhookRow>();
  if (!h) throw notFound();
  return h;
}

const webhookFields = z.object({
  name: text(100),
  url: z.string(),
  /** A secret with no value keeps the value that is stored under the same name. */
  headers: z.array(
    z.object({
      name: z.string(),
      value: z.string().optional(),
      secret: z.boolean(),
    }),
  ),
  /** JSON with placeholders. Null or empty: the whole event. */
  body_template: z.string().nullable(),
  project_id: z.string().nullable(),
});

const webhooks = t.router({
  list: authed.query(async ({ ctx }) => {
    const { results } = await ctx.env.DB.prepare(
      `SELECT w.*, p.name AS project_name,
         (SELECT ok FROM webhook_deliveries d WHERE d.webhook_id = w.id ORDER BY d.created_at DESC LIMIT 1) AS last_ok,
         (SELECT created_at FROM webhook_deliveries d WHERE d.webhook_id = w.id ORDER BY d.created_at DESC LIMIT 1) AS last_delivery_at
       FROM webhooks w LEFT JOIN projects p ON p.id = w.project_id ORDER BY w.created_at DESC`,
    ).all<
      WebhookRow & {
        project_name: string | null;
        last_ok: number | null;
        last_delivery_at: number | null;
      }
    >();
    return results.map((h) => ({
      ...publicHook(h),
      project_name: h.project_name,
      last_ok: h.last_ok,
      last_delivery_at: h.last_delivery_at,
    }));
  }),

  create: authed.input(webhookFields).mutation(async ({ ctx, input }) => {
    const { env, user } = ctx;
    const url = checkUrl(input.url, env);
    const body_template = checkTemplate(input.body_template);
    const project_id = await checkProject(input.project_id, env);
    const id = randomId("wh", 10);
    const signingSecret = newSigningSecret();
    const headers = await buildHeaders(env, user.email, id, input.headers, []);
    const row: WebhookRow = {
      id,
      name: input.name || new URL(url).host,
      url,
      secret: await encryptSecret(
        env,
        user.email,
        signingSecret,
        signingContext(id),
      ),
      headers: JSON.stringify(headers),
      body_template,
      project_id,
      enabled: 1,
      created_by: user.email,
      created_at: now(),
    };
    await env.DB.prepare(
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
    return { ...publicHook(row), signing_secret: signingSecret };
  }),

  update: authed
    .input(
      webhookFields.partial().extend({
        id: z.string(),
        enabled: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { env, user } = ctx;
      const h = await loadHook(env, input.id);
      const next = { ...h };
      if (input.name) next.name = input.name;
      if (input.url !== undefined) next.url = checkUrl(input.url, env);
      if (input.body_template !== undefined)
        next.body_template = checkTemplate(input.body_template);
      if (input.headers !== undefined)
        next.headers = JSON.stringify(
          await buildHeaders(
            env,
            user.email,
            h.id,
            input.headers,
            parseHeaders(h),
          ),
        );
      // Or a person could point the webhook at their own server to read a stored secret.
      if (
        new URL(next.url).origin !== new URL(h.url).origin &&
        keepsSecret(parseHeaders(next), parseHeaders(h))
      )
        throw badRequest("secrets_need_reentry");
      if (input.project_id !== undefined)
        next.project_id = await checkProject(input.project_id, env);
      if (input.enabled !== undefined) next.enabled = input.enabled ? 1 : 0;
      // The url and headers must still be the ones read above: another edit could have
      // changed the address, or a key rotation the ciphertext.
      const { meta } = await env.DB.prepare(
        `UPDATE webhooks SET name = ?, url = ?, project_id = ?, enabled = ?, headers = ?, body_template = ?
         WHERE id = ? AND url = ? AND headers = ?`,
      )
        .bind(
          next.name,
          next.url,
          next.project_id,
          next.enabled,
          next.headers,
          next.body_template,
          h.id,
          h.url,
          h.headers,
        )
        .run();
      if (!meta.changes)
        throw new TRPCError({ code: "CONFLICT", message: "conflict" });
      return publicHook(next);
    }),

  rotateSigningSecret: authed
    .input(byId)
    .mutation(async ({ ctx, input: { id } }) => {
      const signingSecret = newSigningSecret();
      const sealed = await encryptSecret(
        ctx.env,
        ctx.user.email,
        signingSecret,
        signingContext(id),
      );
      const { meta } = await ctx.env.DB.prepare(
        "UPDATE webhooks SET secret = ? WHERE id = ?",
      )
        .bind(sealed, id)
        .run();
      if (!meta.changes) throw notFound();
      return { signing_secret: signingSecret };
    }),

  delete: authed.input(byId).mutation(async ({ ctx, input: { id } }) => {
    const { DB } = ctx.env;
    await DB.batch([
      DB.prepare("DELETE FROM webhook_deliveries WHERE webhook_id = ?").bind(
        id,
      ),
      DB.prepare("DELETE FROM webhooks WHERE id = ?").bind(id),
    ]);
  }),

  test: authed.input(byId).mutation(async ({ ctx, input }) => {
    const h = await loadHook(ctx.env, input.id);
    const ok = await deliver(ctx.env, h, { event: "ping" });
    const last = await ctx.env.DB.prepare(
      "SELECT status_code, error FROM webhook_deliveries WHERE webhook_id = ? ORDER BY created_at DESC LIMIT 1",
    )
      .bind(h.id)
      .first<Pick<DeliveryRow, "status_code" | "error">>();
    return { ok, last };
  }),

  deliveries: authed.input(byId).query(async ({ ctx, input }) => {
    const { results } = await ctx.env.DB.prepare(
      `SELECT d.*, r.title AS request_title FROM webhook_deliveries d
       LEFT JOIN feature_requests r ON r.id = d.request_id
       WHERE d.webhook_id = ? ORDER BY d.created_at DESC LIMIT 50`,
    )
      .bind(input.id)
      .all<DeliveryRow & { request_title: string | null }>();
    return results;
  }),
});

// ---- The key that encrypts the webhooks' secrets --------------------------
const encryptionKey = t.router({
  get: authed.query(({ ctx }) =>
    ctx.env.DB.prepare(
      "SELECT created_by, created_at FROM encryption_keys ORDER BY created_at DESC LIMIT 1",
    ).first<{ created_by: string; created_at: number }>(),
  ),
  rotate: authed.mutation(({ ctx }) => rotateKey(ctx.env, ctx.user.email)),
});

export const appRouter = t.router({
  me: authed.query(({ ctx }) => ctx.user),
  projects,
  requests,
  webhooks,
  encryptionKey,
});
export type AppRouter = typeof appRouter;
