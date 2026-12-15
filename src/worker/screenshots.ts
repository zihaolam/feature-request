/**
 * Screenshots are in a private R2 bucket. The only way to one is a link to this Worker,
 * /assets/<key>?token=<expiry>.<signature>, which works for 30 days.
 */
import type { Env } from "./types";
import { hmacSha256Hex, now, randomId, randomToken, safeEqual } from "./util";

export const MAX_SCREENSHOT_BYTES = 5 * 1024 * 1024;
const LINK_TTL_S = 30 * 24 * 60 * 60;
const HOUR_S = 60 * 60;

async function signingKey(env: Env): Promise<string> {
  const read = () =>
    env.DB.prepare("SELECT key FROM asset_signing_key").first<string>("key");
  const key = await read();
  if (key) return key;
  await env.DB.prepare(
    "INSERT OR IGNORE INTO asset_signing_key (id, key, created_at) VALUES (1, ?, ?)",
  )
    .bind(randomToken(), now())
    .run();
  // Read it again: another request could have made the key first.
  return (await read())!;
}

const sign = (secret: string, key: string, expires: string) =>
  hmacSha256Hex(secret, `${key}.${expires}`);

export type ScreenshotLinker = (key: string | null) => Promise<string | null>;

export async function screenshotLinker(
  env: Env,
  origin: string,
): Promise<ScreenshotLinker> {
  const secret = await signingKey(env);
  // Counted from the next full hour, so that a page that refreshes keeps the same link.
  const expires = String(
    Math.ceil(now() / 1000 / HOUR_S) * HOUR_S + LINK_TTL_S,
  );
  return async (key) =>
    key &&
    `${origin}/assets/${key}?token=${expires}.${await sign(secret, key, expires)}`;
}

/** JPEG only. Null when the bytes are something else. */
export async function storeScreenshot(
  env: Env,
  image: ArrayBuffer,
): Promise<string | null> {
  const [a, b, c] = new Uint8Array(image);
  if (a !== 0xff || b !== 0xd8 || c !== 0xff) return null;
  const key = `${randomId("img", 24)}.jpg`;
  await env.SCREENSHOTS.put(key, image, {
    httpMetadata: { contentType: "image/jpeg" },
  });
  return key;
}

/** The same answer for a bad token, an expired one and a missing file. */
const notFound = () => new Response("Not found", { status: 404 });

export async function serveScreenshot(
  env: Env,
  key: string,
  token: string,
): Promise<Response> {
  const [, expires, signature] =
    token.match(/^(\d{1,12})\.([0-9a-f]{64})$/) ?? [];
  if (!expires || Number(expires) * 1000 < now()) return notFound();
  if (!safeEqual(signature, await sign(await signingKey(env), key, expires)))
    return notFound();
  const object = await env.SCREENSHOTS.get(key);
  if (!object) return notFound();
  return new Response(object.body as unknown as BodyInit, {
    headers: {
      "content-type": "image/jpeg",
      "content-length": String(object.size),
      "cache-control": "private, max-age=3600",
      "content-security-policy": "default-src 'none'; sandbox",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "x-robots-tag": "noindex",
    },
  });
}
