/**
 * Screenshots are in a private R2 bucket. The only way to one is a link to this Worker,
 * /assets/<key>?token=<expiry>.<signature>, which works for 30 days.
 */
import { MAX_SCREENSHOTS, MAX_SCREENSHOT_BYTES } from "./limits";
import type { Env } from "./types";
import { hmacSha256Hex, now, randomId, randomToken, safeEqual } from "./util";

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

/** Takes the column `screenshot_keys`. */
export type ScreenshotLinker = (keys: string) => Promise<string[]>;

export const parseKeys = (keys: string) => JSON.parse(keys) as string[];

export async function screenshotLinker(
  env: Env,
  origin: string,
): Promise<ScreenshotLinker> {
  const secret = await signingKey(env);
  // Counted from the next full hour, so that a page that refreshes keeps the same link.
  const expires = String(
    Math.ceil(now() / 1000 / HOUR_S) * HOUR_S + LINK_TTL_S,
  );
  return (keys) =>
    Promise.all(
      parseKeys(keys).map(
        async (key) =>
          `${origin}/assets/${key}?token=${expires}.${await sign(secret, key, expires)}`,
      ),
    );
}

async function isJpeg(image: Blob): Promise<boolean> {
  const [a, b, c] = new Uint8Array(await image.slice(0, 3).arrayBuffer());
  return a === 0xff && b === 0xd8 && c === 0xff;
}

/** Why these files are refused, or null when they are fine. */
export async function checkScreenshots(images: Blob[]) {
  if (images.length > MAX_SCREENSHOTS) return "too_many_screenshots";
  if (images.some((i) => i.size > MAX_SCREENSHOT_BYTES))
    return "screenshot_too_large";
  const jpegs = await Promise.all(images.map(isJpeg));
  return jpegs.every(Boolean) ? null : "invalid_screenshot";
}

/** Stores all of them or none. The keys are in the order of the images. */
export async function storeScreenshots(
  env: Env,
  images: Blob[],
): Promise<string[]> {
  const keys = images.map(() => `${randomId("img", 24)}.jpg`);
  const puts = await Promise.allSettled(
    images.map(async (image, i) =>
      env.SCREENSHOTS.put(keys[i], await image.arrayBuffer(), {
        httpMetadata: { contentType: "image/jpeg" },
      }),
    ),
  );
  const failed = puts.find((p) => p.status === "rejected");
  if (failed) {
    await deleteScreenshots(env, keys);
    throw failed.reason;
  }
  return keys;
}

export async function deleteScreenshots(env: Env, keys: string[]) {
  // R2 deletes at most 1000 objects in one call.
  for (let i = 0; i < keys.length; i += 1000)
    await env.SCREENSHOTS.delete(keys.slice(i, i + 1000));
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
