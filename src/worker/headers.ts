/** The custom headers of a webhook: checks what the dashboard sends, and encrypts secrets. */
import { TRPCError } from "@trpc/server";
import { encryptSecret, headerContext } from "./secrets";
import type { Env, WebhookHeader } from "./types";

const MAX_HEADERS = 30;
const NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/;
/** Visible ASCII and spaces: no line break can add another header. */
const VALUE = /^[\x21-\x7e]([\x20-\x7e]{0,3998}[\x21-\x7e])?$/;
const RESERVED =
  /^(host|content-length|content-type|connection|transfer-encoding|user-agent|x-fr-.*)$/i;

export interface HeaderInput {
  name: string;
  /** A secret with no value keeps the value that is stored under the same name. */
  value?: string;
  secret: boolean;
}

/** The message is a code that the dashboard turns into text. */
class HeaderError extends TRPCError {
  constructor(message: string) {
    super({ code: "BAD_REQUEST", message });
  }
}

export async function buildHeaders(
  env: Env,
  user: string,
  hookId: string,
  input: HeaderInput[],
  stored: WebhookHeader[],
): Promise<WebhookHeader[]> {
  if (input.length > MAX_HEADERS) throw new HeaderError("too_many_headers");
  const seen = new Set<string>();
  const out: WebhookHeader[] = [];
  for (const h of input) {
    const name = h.name.trim();
    const value = h.value?.trim() ?? "";
    const { secret } = h;
    if (!NAME.test(name)) throw new HeaderError("invalid_header_name");
    if (RESERVED.test(name)) throw new HeaderError("reserved_header");
    if (seen.has(name.toLowerCase())) throw new HeaderError("duplicate_header");
    seen.add(name.toLowerCase());
    if (secret && !value) {
      const old = stored.find(
        (s) => s.secret && s.name.toLowerCase() === name.toLowerCase(),
      );
      if (!old) throw new HeaderError("header_value_required");
      out.push({ name, value: old.value, secret });
      continue;
    }
    if (!value) throw new HeaderError("header_value_required");
    if (!VALUE.test(value)) throw new HeaderError("invalid_header_value");
    out.push({
      name,
      value: secret
        ? await encryptSecret(env, user, value, headerContext(hookId, name))
        : value,
      secret,
    });
  }
  return out;
}

/** True when `next` still holds a secret that was not typed again. */
export function keepsSecret(
  next: WebhookHeader[],
  stored: WebhookHeader[],
): boolean {
  const old = new Set(stored.filter((h) => h.secret).map((h) => h.value));
  return next.some((h) => h.secret && old.has(h.value));
}
