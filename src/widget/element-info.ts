/** Collects context about a grabbed DOM element, similar to what react-grab copies. */

export interface ComponentFrame {
  name: string;
  source?: string;
}

export interface ElementInfo {
  selector: string;
  tag: string;
  id?: string;
  classes?: string[];
  text?: string;
  html: string;
  attributes: Record<string, string>;
  rect: { x: number; y: number; width: number; height: number };
  componentStack: ComponentFrame[];
}

const INTERESTING_ATTRS = [
  "data-testid",
  "data-test",
  "data-cy",
  "aria-label",
  "role",
  "name",
  "href",
  "type",
  "placeholder",
  "alt",
  "title",
];

function cssEscape(s: string): string {
  return typeof CSS !== "undefined" && CSS.escape
    ? CSS.escape(s)
    : s.replace(/[^a-zA-Z0-9_-]/g, "\\$&");
}

export function buildSelector(el: Element): string {
  const parts: string[] = [];
  let node: Element | null = el;
  while (
    node &&
    node.nodeType === 1 &&
    node !== document.documentElement &&
    parts.length < 8
  ) {
    const tag = node.tagName.toLowerCase();
    if (
      node.id &&
      document.querySelectorAll(`#${cssEscape(node.id)}`).length === 1
    ) {
      parts.unshift(`#${cssEscape(node.id)}`);
      break;
    }
    const testId = node.getAttribute("data-testid");
    if (testId) {
      parts.unshift(`${tag}[data-testid="${testId.replace(/"/g, '\\"')}"]`);
      break;
    }
    let part = tag;
    const parent: Element | null = node.parentElement;
    if (parent) {
      const siblings = Array.from(parent.children).filter(
        (c) => c.tagName === node!.tagName,
      );
      if (siblings.length > 1)
        part += `:nth-of-type(${siblings.indexOf(node) + 1})`;
    }
    parts.unshift(part);
    node = parent;
  }
  return parts.join(" > ");
}

type Fiber = {
  type: unknown;
  return: Fiber | null;
  _debugSource?: {
    fileName?: string;
    lineNumber?: number;
    columnNumber?: number;
  };
  _debugOwner?: Fiber | null;
};

function getFiber(el: Element): Fiber | null {
  let node: Element | null = el;
  while (node) {
    for (const key of Object.keys(node)) {
      if (
        key.startsWith("__reactFiber$") ||
        key.startsWith("__reactInternalInstance$")
      ) {
        return (node as unknown as Record<string, Fiber>)[key];
      }
    }
    node = node.parentElement;
  }
  return null;
}

function componentName(type: unknown): string | null {
  if (!type) return null;
  if (typeof type === "function") {
    const t = type as { displayName?: string; name?: string };
    return t.displayName || t.name || null;
  }
  if (typeof type === "object") {
    const t = type as {
      displayName?: string;
      render?: unknown;
      type?: unknown;
    };
    if (t.displayName) return t.displayName;
    if (t.render) return componentName(t.render); // forwardRef
    if (t.type) return componentName(t.type); // memo
  }
  return null;
}

const NOISE =
  /^(Fragment|Suspense|StrictMode|Provider|Consumer|Context|Router|Routes|Route|Outlet|InnerLayoutRouter|RedirectBoundary|NotFoundBoundary|ErrorBoundary|LoadingBoundary|HotReload|ScrollAndFocusHandler|RenderFromTemplateContext|OuterLayoutRouter|AppRouter|Root)$/;

export function getComponentStack(el: Element, max = 6): ComponentFrame[] {
  const frames: ComponentFrame[] = [];
  let fiber = getFiber(el);
  const seen = new Set<string>();
  while (fiber && frames.length < max) {
    const name = componentName(fiber.type);
    if (name && !NOISE.test(name) && !name.startsWith("_") && !seen.has(name)) {
      seen.add(name);
      const src = fiber._debugSource;
      frames.push({
        name,
        source: src?.fileName
          ? `${src.fileName}:${src.lineNumber ?? 0}:${src.columnNumber ?? 0}`
          : undefined,
      });
    }
    fiber = fiber.return;
  }
  return frames;
}

export function collectElementInfo(el: Element): ElementInfo {
  const r = el.getBoundingClientRect();
  const attributes: Record<string, string> = {};
  for (const a of INTERESTING_ATTRS) {
    const v = el.getAttribute(a);
    if (v) attributes[a] = v.slice(0, 300);
  }
  let html = el.outerHTML;
  if (html.length > 4000) html = html.slice(0, 4000) + "…";
  const text = ((el as HTMLElement).innerText ?? el.textContent ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 500);
  const classes =
    typeof el.className === "string"
      ? el.className.split(/\s+/).filter(Boolean).slice(0, 20)
      : undefined;
  return {
    selector: buildSelector(el),
    tag: el.tagName.toLowerCase(),
    id: el.id || undefined,
    classes: classes?.length ? classes : undefined,
    text: text || undefined,
    html,
    attributes,
    rect: {
      x: Math.round(r.x + scrollX),
      y: Math.round(r.y + scrollY),
      width: Math.round(r.width),
      height: Math.round(r.height),
    },
    componentStack: getComponentStack(el),
  };
}

/** Short label shown on the hover chip, e.g. "LoginForm  button". */
export function labelFor(el: Element): {
  component: string | null;
  tag: string;
} {
  const stack = getComponentStack(el, 1);
  return { component: stack[0]?.name ?? null, tag: el.tagName.toLowerCase() };
}
