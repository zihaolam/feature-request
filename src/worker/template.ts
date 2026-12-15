/**
 * Body templates: JSON whose strings can hold placeholders, so that one webhook can send
 * `{"text": "…"}` and another `{"issue": {"title": "…"}}`.
 *
 *   "New: {{feature_request.title}}"   text; an object or a list becomes JSON text
 *   "{{json feature_request}}"         alone in a string: the value itself, not text
 *
 * The template is parsed first and the values go in after, so a value (which can hold
 * quotes, or a placeholder of its own) cannot change the shape of the body.
 */
const PLACEHOLDER = /\{\{\s*([\w.]+)\s*\}\}/g;
const JSON_PLACEHOLDER = /^\{\{\s*json\s+([\w.]+)\s*\}\}$/;
const ROOTS = ["id", "event", "sent_at", "project", "feature_request"];

function lookup(data: unknown, path: string): unknown {
  let v = data;
  for (const key of path.split(".")) {
    if (v === null || typeof v !== "object" || !Object.hasOwn(v, key))
      return undefined;
    v = (v as Record<string, unknown>)[key];
  }
  return v;
}

function asText(v: unknown): string {
  if (v === null || v === undefined) return "";
  return typeof v === "object" ? JSON.stringify(v, null, 2) : String(v);
}

function mapStrings(node: unknown, f: (s: string) => unknown): unknown {
  if (typeof node === "string") return f(node);
  if (Array.isArray(node)) return node.map((n) => mapStrings(n, f));
  if (node !== null && typeof node === "object")
    return Object.fromEntries(
      Object.entries(node).map(([k, v]) => [k, mapStrings(v, f)]),
    );
  return node;
}

/** True when it is JSON and each placeholder starts at a field that the event has. */
export function isValidTemplate(template: string): boolean {
  let ok = true;
  try {
    mapStrings(JSON.parse(template), (s) => {
      const json = JSON_PLACEHOLDER.exec(s);
      const rest = json ? "" : s.replace(PLACEHOLDER, "");
      const paths = json
        ? [json[1]]
        : [...s.matchAll(PLACEHOLDER)].map((m) => m[1]);
      if (rest.includes("{{") || paths.some((p) => !isKnown(p))) ok = false;
      return s;
    });
  } catch {
    return false;
  }
  return ok;
}

const isKnown = (path: string) => ROOTS.includes(path.split(".")[0]);

export function renderTemplate(template: string, data: unknown): string {
  return JSON.stringify(
    mapStrings(JSON.parse(template), (s) => {
      const json = JSON_PLACEHOLDER.exec(s);
      if (json) return lookup(data, json[1]) ?? null;
      return s.replace(PLACEHOLDER, (_, path) => asText(lookup(data, path)));
    }),
  );
}
