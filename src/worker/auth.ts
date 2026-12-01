import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import type { MiddlewareHandler } from "hono";
import type { AppEnv, Env, User } from "./types";
import { now, randomToken, sha256b64url } from "./util";

const jwksCache = new Map<string, JWTVerifyGetKey>();

function jwks(teamDomain: string): JWTVerifyGetKey {
  let set = jwksCache.get(teamDomain);
  if (!set) {
    set = createRemoteJWKSet(
      new URL(`https://${teamDomain}/cdn-cgi/access/certs`),
    );
    jwksCache.set(teamDomain, set);
  }
  return set;
}

function normaliseTeamDomain(raw: string): string {
  return raw.replace(/^https?:\/\//, "").replace(/\/+$/, "");
}

/**
 * Resolve the Cloudflare Access identity for a request. Access puts a signed JWT in the
 * `Cf-Access-Jwt-Assertion` header (and the `CF_Authorization` cookie). We always verify it
 * ourselves so the worker stays safe even if it is reached by a route Access does not cover.
 */
export async function getAccessUser(
  req: Request,
  env: Env,
): Promise<User | null> {
  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) {
    // Local development escape hatch. Never set DEV_USER_EMAIL in production.
    if (env.DEV_USER_EMAIL) return { email: env.DEV_USER_EMAIL.toLowerCase() };
    return null;
  }
  const token =
    req.headers.get("cf-access-jwt-assertion") ??
    getCookieFromHeader(req.headers.get("cookie"), "CF_Authorization");
  if (!token) return null;
  const team = normaliseTeamDomain(env.ACCESS_TEAM_DOMAIN);
  try {
    const { payload } = await jwtVerify(token, jwks(team), {
      issuer: `https://${team}`,
      audience: env.ACCESS_AUD,
    });
    const email = typeof payload.email === "string" ? payload.email : null;
    if (!email) return null; // service tokens have no email; not supported for humans
    return { email: email.toLowerCase() };
  } catch {
    return null;
  }
}

function getCookieFromHeader(
  header: string | null,
  name: string,
): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}

/** Middleware for dashboard routes: requires a valid Cloudflare Access identity. */
export const requireAccess: MiddlewareHandler<AppEnv> = async (c, next) => {
  const user = await getAccessUser(c.req.raw, c.env);
  if (!user) {
    const configured =
      Boolean(c.env.ACCESS_TEAM_DOMAIN && c.env.ACCESS_AUD) ||
      Boolean(c.env.DEV_USER_EMAIL);
    return c.json(
      {
        error: configured
          ? "Not authenticated with Cloudflare Access"
          : "Server misconfigured: set ACCESS_TEAM_DOMAIN and ACCESS_AUD",
      },
      configured ? 401 : 500,
    );
  }
  c.set("user", user);
  await next();
};

// ---------------------------------------------------------------------------
// Widget bearer tokens
// ---------------------------------------------------------------------------

const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const HANDOFF_TTL_MS = 10 * 60 * 1000;

export async function issueWidgetToken(
  env: Env,
  email: string,
): Promise<string> {
  const token = `frt_${randomToken()}`;
  const t = now();
  await env.DB.prepare(
    "INSERT INTO widget_tokens (token_hash, email, created_at, expires_at) VALUES (?, ?, ?, ?)",
  )
    .bind(await sha256b64url(token), email, t, t + TOKEN_TTL_MS)
    .run();
  return token;
}

export async function getWidgetUser(
  req: Request,
  env: Env,
): Promise<User | null> {
  const auth = req.headers.get("authorization");
  const m = auth?.match(/^Bearer\s+(frt_[A-Za-z0-9_-]+)$/);
  if (!m) return null;
  const row = await env.DB.prepare(
    "SELECT email, expires_at FROM widget_tokens WHERE token_hash = ?",
  )
    .bind(await sha256b64url(m[1]))
    .first<{ email: string; expires_at: number }>();
  if (!row || row.expires_at < now()) return null;
  return { email: row.email };
}

export async function revokeWidgetToken(req: Request, env: Env): Promise<void> {
  const m = req.headers
    .get("authorization")
    ?.match(/^Bearer\s+(frt_[A-Za-z0-9_-]+)$/);
  if (!m) return;
  await env.DB.prepare("DELETE FROM widget_tokens WHERE token_hash = ?")
    .bind(await sha256b64url(m[1]))
    .run();
}

export const requireWidgetToken: MiddlewareHandler<AppEnv> = async (
  c,
  next,
) => {
  const user = await getWidgetUser(c.req.raw, c.env);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  c.set("user", user);
  await next();
};
