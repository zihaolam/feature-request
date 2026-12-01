import { useSyncExternalStore } from "react";

const MOBILE_BREAKPOINT = 768;

const QUERY = `(max-width: ${MOBILE_BREAKPOINT - 1}px)`;

const subscribe = (onChange: () => void) => {
  const mql = window.matchMedia(QUERY);
  mql.addEventListener("change", onChange);
  return () => mql.removeEventListener("change", onChange);
};

const isMobileNow = () => window.matchMedia(QUERY).matches;

/** Whether the screen is narrower than a tablet. Read from the media query
 *  itself, so the first render already has the answer. */
export function useIsMobile() {
  return useSyncExternalStore(subscribe, isMobileNow);
}
