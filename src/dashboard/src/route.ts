/**
 * The view and its filters live in the URL hash (`#/<view>?<query>`), so a reload,
 * a shared link and Back keep them — same convention as the telemetry dashboard.
 */
import { useSyncExternalStore } from "react";

export const VIEWS = [
  "mine",
  "all",
  "request",
  "projects",
  "webhooks",
] as const;
export type View = (typeof VIEWS)[number];

const subscribe = (onChange: () => void) => {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
};

const isView = (v: string): v is View =>
  (VIEWS as readonly string[]).includes(v);

export function parseHash(hash: string): {
  view: View;
  query: URLSearchParams;
} {
  const raw = hash.replace(/^#\/?/, "");
  const [path = "", qs = ""] = raw.split("?");
  return { view: isView(path) ? path : "mine", query: new URLSearchParams(qs) };
}

export function useRoute() {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  return parseHash(hash);
}

export function hrefOf(
  view: View,
  query: Record<string, string | undefined | null> = {},
) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v) params.set(k, v);
  const qs = params.toString();
  return `#/${view}${qs ? `?${qs}` : ""}`;
}

export function go(
  view: View,
  query: Record<string, string | undefined | null> = {},
) {
  window.location.hash = hrefOf(view, query);
}
