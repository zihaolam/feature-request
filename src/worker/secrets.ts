/**
 * Encrypts webhook secrets before they go to D1 (AES-256-GCM). The key is in D1 too, so the
 * Worker needs no setup and a person can rotate it. This keeps the secrets out of the API,
 * the dashboard and a look at the `webhooks` table. It does not protect them from a person
 * who can read the whole database.
 */
import type { D1PreparedStatement } from "@cloudflare/workers-types";
import type { Env, WebhookHeader, WebhookRow } from "./types";
import { now, randomId } from "./util";

const toBase64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const fromBase64 = (s: string) =>
  Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const utf8 = (s: string) => new TextEncoder().encode(s);

const importKey = (raw: Uint8Array<ArrayBuffer>) =>
  crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);

/** `context` is authenticated: a value that is copied to another place does not open. */
async function seal(
  key: KeyRow,
  plain: string,
  context: string,
): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: utf8(context) },
    await importKey(fromBase64(key.key)),
    utf8(plain),
  );
  return `v1.${key.id}.${toBase64(iv)}.${toBase64(new Uint8Array(data))}`;
}

interface KeyRow {
  id: string;
  key: string;
}

function newKey(env: Env, user: string) {
  const row: KeyRow = {
    id: randomId("key", 16),
    key: toBase64(crypto.getRandomValues(new Uint8Array(32))),
  };
  const insert = env.DB.prepare(
    "INSERT INTO encryption_keys (id, key, created_by, created_at) VALUES (?, ?, ?, ?)",
  ).bind(row.id, row.key, user, now());
  return { row, insert };
}

/** Encrypts with the newest key, and makes the first one. The result names its key. */
export async function encryptSecret(
  env: Env,
  user: string,
  plain: string,
  context: string,
): Promise<string> {
  const row = await env.DB.prepare(
    "SELECT id, key FROM encryption_keys ORDER BY created_at DESC LIMIT 1",
  ).first<KeyRow>();
  if (row) return seal(row, plain, context);
  const made = newKey(env, user);
  await made.insert.run();
  return seal(made.row, plain, context);
}

export async function decryptSecret(
  env: Env,
  stored: string,
  context: string,
): Promise<string> {
  const [version, keyId, iv, data] = stored.split(".");
  if (version !== "v1" || !data) throw new Error("Unknown secret format");
  const row = await env.DB.prepare(
    "SELECT id, key FROM encryption_keys WHERE id = ?",
  )
    .bind(keyId)
    .first<KeyRow>();
  if (!row) throw new Error("Unknown encryption key");
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(iv), additionalData: utf8(context) },
    await importKey(fromBase64(row.key)),
    fromBase64(data),
  );
  return new TextDecoder().decode(plain);
}

export const signingContext = (hookId: string) => `${hookId}:signing`;
export const headerContext = (hookId: string, name: string) =>
  `${hookId}:header:${name.toLowerCase()}`;

/**
 * Makes a new key, encrypts every secret again with it, and deletes the old keys. It is
 * one transaction. A webhook that changed in the meantime keeps its old key until the next
 * rotation.
 */
export async function rotateKey(env: Env, user: string): Promise<void> {
  const made = newKey(env, user);
  const { results } = await env.DB.prepare(
    "SELECT * FROM webhooks",
  ).all<WebhookRow>();
  const reseal = async (stored: string, context: string) =>
    seal(made.row, await decryptSecret(env, stored, context), context);

  const updates: D1PreparedStatement[] = [];
  for (const h of results) {
    const headers = await Promise.all(
      (JSON.parse(h.headers) as WebhookHeader[]).map(async (x) =>
        x.secret
          ? { ...x, value: await reseal(x.value, headerContext(h.id, x.name)) }
          : x,
      ),
    );
    updates.push(
      env.DB.prepare(
        "UPDATE webhooks SET secret = ?, headers = ? WHERE id = ? AND secret = ? AND headers = ?",
      ).bind(
        await reseal(h.secret, signingContext(h.id)),
        JSON.stringify(headers),
        h.id,
        h.secret,
        h.headers,
      ),
    );
  }
  await env.DB.batch([
    made.insert,
    ...updates,
    env.DB.prepare(
      `DELETE FROM encryption_keys WHERE id != ? AND NOT EXISTS (
         SELECT 1 FROM webhooks w
         WHERE instr(w.secret, encryption_keys.id) OR instr(w.headers, encryption_keys.id))`,
    ).bind(made.row.id),
  ]);
}
