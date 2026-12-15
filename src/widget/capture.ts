/**
 * Takes a picture of a part of the page, with no permission prompt and no library.
 *
 * A browser cannot read its own pixels, so this copies the page into an SVG
 * (<foreignObject>), with its stylesheets, images and fonts inside it, and draws that on a
 * canvas. Not in the picture: iframes, and images, styles and fonts from other sites that do
 * not allow reading (CORS). Iframes and such images show as a grey box.
 */

export interface Area {
  x: number;
  y: number;
  width: number;
  height: number;
}

const FETCH_TIMEOUT_MS = 4000;
const MAX_SIDE = 2600;
const GREY = "#d4d4d8";
const SKIP = new Set([
  "SCRIPT",
  "NOSCRIPT",
  "STYLE",
  "LINK",
  "TEMPLATE",
  "BASE",
]);
const CSS_URL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^"')\s]*))\s*\)/g;

// ---- Files as data: URLs (an SVG image cannot load anything else) -----------
type Loader = (url: string) => Promise<string | null>;

function createLoader(): Loader {
  const cache = new Map<string, Promise<string | null>>();
  const load = async (url: string) => {
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!res.ok) return null;
      const blob = await res.blob();
      return await new Promise<string | null>((resolve) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result as string);
        r.onerror = () => resolve(null);
        r.readAsDataURL(blob);
      });
    } catch {
      return null;
    }
  };
  return (url) => {
    let hit = cache.get(url);
    if (!hit) cache.set(url, (hit = load(url)));
    return hit;
  };
}

async function inlineUrls(css: string, base: string, load: Loader) {
  const found = new Map<string, string>();
  await Promise.all(
    [...css.matchAll(CSS_URL)].map(async (m) => {
      const raw = m[1] ?? m[2] ?? m[3];
      if (!raw || /^(data:|#)/.test(raw)) return;
      let data: string | null = null;
      try {
        data = await load(new URL(raw, base).href);
      } catch {
        /* not a URL */
      }
      found.set(m[0], `url("${data ?? "data:,"}")`);
    }),
  );
  return css.replace(CSS_URL, (m) => found.get(m) ?? m);
}

// ---- Stylesheets ------------------------------------------------------------
const bare = (s: string) => s.replace(/["']/g, "").trim().toLowerCase();

/** Only the font files that the page has loaded: a family can have hundreds. */
function isFontInUse(rule: CSSFontFaceRule): boolean {
  const s = rule.style;
  const get = (name: string, fallback: string) =>
    bare(s.getPropertyValue(name) || fallback);
  for (const f of document.fonts)
    if (
      f.status === "loaded" &&
      bare(f.family) === get("font-family", "") &&
      bare(f.style) === get("font-style", "normal") &&
      bare(f.weight).replace("normal", "400").replace("bold", "700") ===
        get("font-weight", "400")
          .replace("normal", "400")
          .replace("bold", "700") &&
      bare(f.unicodeRange).replace(/\s/g, "") ===
        get("unicode-range", "u+0-10ffff").replace(/\s/g, "")
    )
      return true;
  return false;
}

async function sheetText(sheet: CSSStyleSheet, load: Loader): Promise<string> {
  const base = sheet.href ?? document.baseURI;
  if (sheet.disabled) return "";
  let rules: CSSRuleList;
  try {
    rules = sheet.cssRules;
  } catch {
    // From another site: its text can be read only if that site allows it.
    try {
      const res = await fetch(base, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      const copy = new CSSStyleSheet();
      copy.replaceSync(await res.text());
      rules = copy.cssRules;
    } catch {
      return "";
    }
  }
  const parts = await Promise.all(
    [...rules].map(async (rule) => {
      if (rule instanceof CSSImportRule) {
        if (!rule.styleSheet) return "";
        let css = await sheetText(rule.styleSheet, load);
        if (rule.layerName != null) css = `@layer ${rule.layerName}{${css}}`;
        return rule.media.length
          ? `@media ${rule.media.mediaText}{${css}}`
          : css;
      }
      if (rule instanceof CSSFontFaceRule && !isFontInUse(rule)) return "";
      return inlineUrls(rule.cssText, base, load);
    }),
  );
  const css = parts.join("\n");
  return sheet.media.length ? `@media ${sheet.media.mediaText}{${css}}` : css;
}

async function pageCss(load: Loader): Promise<string> {
  const sheets = [...document.styleSheets, ...document.adoptedStyleSheets];
  const css = await Promise.all(sheets.map((s) => sheetText(s, load)));
  // An animation would start again from its first frame, which is often invisible.
  return `${css.join("\n")}
*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important;scrollbar-color:transparent transparent!important}`;
}

// ---- The copy of the page ---------------------------------------------------
interface Copy {
  root: HTMLElement;
  /** Elements whose place depends on the scroll position or the top layer. */
  pinned: { from: Element; to: HTMLElement }[];
}

/** A picture in place of an element, with the same size. */
function setPicture(to: HTMLElement, from: Element, src: string | null) {
  const s = getComputedStyle(from);
  to.style.width = s.width;
  to.style.height = s.height;
  to.style.boxSizing = s.boxSizing;
  to.style.border = s.border;
  if (src) to.setAttribute("src", src);
  else {
    to.removeAttribute("src");
    to.removeAttribute("alt");
    to.style.background = GREY;
  }
}

function drawn(
  source: HTMLCanvasElement | HTMLVideoElement | HTMLImageElement,
  width: number,
  height: number,
): string | null {
  try {
    const c = document.createElement("canvas");
    c.width = width;
    c.height = height;
    c.getContext("2d")!.drawImage(source, 0, 0, width, height);
    return c.toDataURL();
  } catch {
    return null; // Empty, or it holds an image from another site.
  }
}

/** A form field keeps what the user typed outside its HTML. */
function copyField(from: Element, to: Element) {
  if (from instanceof HTMLInputElement) {
    if (from.type === "file") return;
    const value =
      from.type === "password" ? "•".repeat(from.value.length) : from.value;
    to.setAttribute("value", value);
    to.toggleAttribute("checked", from.checked);
  } else if (from instanceof HTMLTextAreaElement) {
    to.textContent = from.value;
  } else if (from instanceof HTMLOptionElement) {
    to.toggleAttribute("selected", from.selected);
  }
}

function inTopLayer(el: Element): boolean {
  try {
    return el.matches(":modal, :popover-open");
  } catch {
    return false; // An older browser.
  }
}

async function copyPage(skip: Element, load: Loader): Promise<Copy> {
  // Nothing runs or loads in this document: no custom elements, no images.
  const inert = document.implementation.createHTMLDocument();
  const pinned: Copy["pinned"] = [];
  const work: Promise<void>[] = [];
  const moving = new Set<Element>();
  for (const a of document.getAnimations()) {
    const effect = a.effect as KeyframeEffect | null;
    if (effect?.target && !effect.pseudoElement) moving.add(effect.target);
  }

  const visible = (r: DOMRect) =>
    r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;

  const copyNode = (from: Node): Node | null => {
    if (from.nodeType === Node.TEXT_NODE) return inert.importNode(from);
    if (!(from instanceof Element)) return null;
    if (from === skip || SKIP.has(from.tagName)) return null;

    const asImage =
      from instanceof HTMLCanvasElement || from instanceof HTMLVideoElement;
    const asBox = from instanceof HTMLIFrameElement;
    const to = (
      asImage
        ? inert.createElement("img")
        : asBox
          ? inert.createElement("div")
          : inert.importNode(from)
    ) as HTMLElement;
    // For an <img> in place of a canvas, video or iframe.
    if (asImage || asBox)
      for (const name of ["class", "style", "id"])
        if (from.hasAttribute(name))
          to.setAttribute(name, from.getAttribute(name)!);
    // XML refuses names such as "@click", and an SVG image must not run or load anything.
    for (const { name } of [...to.attributes])
      if (!/^[a-z_][\w.-]*$/i.test(name) && !/^(xlink|xml):\w+$/.test(name))
        to.removeAttribute(name);
      else if (/^on/i.test(name)) to.removeAttribute(name);

    const s = getComputedStyle(from);
    if (moving.has(from) && to.style) {
      to.style.opacity = s.opacity;
      to.style.transform = s.transform;
    }
    if (from instanceof HTMLCanvasElement) {
      setPicture(to, from, drawn(from, from.width, from.height));
      to.style.display = s.display;
    } else if (from instanceof HTMLVideoElement) {
      setPicture(to, from, drawn(from, from.videoWidth, from.videoHeight));
      to.style.display = s.display;
      to.style.objectFit = s.objectFit;
    } else if (asBox) {
      setPicture(to, from, null);
      to.style.display = s.display === "inline" ? "inline-block" : s.display;
    } else if (from instanceof HTMLImageElement) {
      for (const name of ["srcset", "sizes", "loading", "src"])
        to.removeAttribute(name);
      if (from.currentSrc && visible(from.getBoundingClientRect()))
        work.push(
          load(from.currentSrc).then((src) =>
            setPicture(
              to,
              from,
              src ?? drawn(from, from.naturalWidth, from.naturalHeight),
            ),
          ),
        );
      else {
        to.style.width = s.width;
        to.style.height = s.height;
      }
    } else if (from instanceof HTMLSourceElement) return null;
    else copyField(from, to);
    if (to.style?.cssText.includes("url("))
      work.push(
        inlineUrls(to.style.cssText, document.baseURI, load).then((css) => {
          to.style.cssText = css;
        }),
      );

    const top = inTopLayer(from);
    if (top) {
      to.style.zIndex = "2147483647";
      to.style.display = s.display;
      to.removeAttribute("popover");
    }
    if (
      to.style &&
      (top || s.position === "fixed" || s.position === "sticky")
    ) {
      if (s.position === "fixed" || top) {
        // Its size can come from the window, which is not its container in the copy.
        to.style.position = "fixed";
        to.style.boxSizing = s.boxSizing;
        to.style.margin = "0";
        // A little wider, or rounding can wrap the last word.
        to.style.width = `calc(${s.width} + 0.5px)`;
        to.style.height = s.height;
        to.style.maxWidth = to.style.maxHeight = "none";
      }
      pinned.push({ from, to });
    }

    if (asImage || asBox || from instanceof HTMLTextAreaElement) return to;
    for (const child of from.childNodes) {
      const c = copyNode(child);
      if (c) to.appendChild(c);
    }
    return to;
  };

  const root = copyNode(document.documentElement) as HTMLElement;

  // A copy starts at the top of each scroll area: move the content instead.
  const shift = (el: HTMLElement, from: Element, x: number, y: number) => {
    if (!el.style) return;
    const t = getComputedStyle(from).translate;
    const [tx = "0px", ty = "0px"] = !t || t === "none" ? [] : t.split(" ");
    el.style.translate = `calc(${tx} - ${x}px) calc(${ty} - ${y}px)`;
  };
  const scrollInside = (from: Element, to: Element) => {
    // The copy has the same children, less the skipped ones.
    const kids = [...from.children].filter(
      (k) => k !== skip && !SKIP.has(k.tagName) && k.tagName !== "SOURCE",
    );
    const page = from === document.scrollingElement;
    if (!page && (from.scrollTop || from.scrollLeft))
      kids.forEach((k, i) =>
        shift(
          to.children[i] as HTMLElement,
          k,
          from.scrollLeft,
          from.scrollTop,
        ),
      );
    kids.forEach((k, i) => {
      if (to.children[i]?.children.length) scrollInside(k, to.children[i]);
    });
  };
  scrollInside(document.documentElement, root);
  const body = root.querySelector("body");
  if (body && (scrollX || scrollY))
    shift(body, document.body, scrollX, scrollY);
  for (const el of [root, body])
    el?.style.setProperty("overflow", "visible", "important");

  await Promise.all(work);
  return { root, pinned };
}

/**
 * Lays the copy out in a hidden frame and moves each fixed or sticky element to where it is
 * on the real page. Parents come first, so a child's correction counts its parent's.
 */
async function placePinned({ root, pinned }: Copy, css: string) {
  if (!pinned.length) return;
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-same-origin"); // No scripts.
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = `position:fixed;left:-99999px;top:0;border:0;visibility:hidden;width:${innerWidth}px;height:${innerHeight}px`;
  document.documentElement.appendChild(frame);
  try {
    const doc = frame.contentDocument!;
    const style = doc.createElement("style");
    style.textContent = css;
    doc.replaceChild(doc.adoptNode(root), doc.documentElement);
    root.prepend(style);
    root.getBoundingClientRect(); // Asks for the fonts.
    await Promise.race([
      doc.fonts.ready,
      new Promise((r) => setTimeout(r, 1000)),
    ]);
    for (const { from, to } of pinned) {
      const want = from.getBoundingClientRect();
      const got = to.getBoundingClientRect();
      const dx = want.left - got.left;
      const dy = want.top - got.top;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
      const t = frame.contentWindow!.getComputedStyle(to).translate;
      const [x = "0px", y = "0px"] = !t || t === "none" ? [] : t.split(" ");
      to.style.translate = `calc(${x} + ${dx}px) calc(${y} + ${dy}px)`;
    }
    style.remove();
  } finally {
    frame.remove();
  }
}

// ---- The picture ------------------------------------------------------------
function backgroundColor(): string {
  for (const el of [document.documentElement, document.body]) {
    const c = getComputedStyle(el).backgroundColor;
    if (c && c !== "transparent" && c !== "rgba(0, 0, 0, 0)") return c;
  }
  return "#fff";
}

function toSvg(root: HTMLElement, css: string): string {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  // `:root` is the <svg> here, so it gets what the page's rules look for on <html>.
  for (const { name, value } of document.documentElement.attributes)
    if (/^(class|lang|dir|data-[\w.-]+)$/.test(name))
      svg.setAttribute(name, value);
  const s = getComputedStyle(document.documentElement);
  svg.setAttribute(
    "style",
    `${root.style.cssText};font-size:${s.fontSize};color-scheme:${s.colorScheme};width:${innerWidth}px;height:${innerHeight}px;padding:0;margin:0;background:none;display:block`,
  );
  svg.setAttribute("width", String(innerWidth));
  svg.setAttribute("height", String(innerHeight));
  const style = document.createElementNS(ns, "style");
  style.textContent = css;
  const holder = document.createElementNS(ns, "foreignObject");
  holder.setAttribute("width", "100%");
  holder.setAttribute("height", "100%");
  holder.appendChild(root);
  svg.append(style, holder);
  return (
    new XMLSerializer()
      .serializeToString(svg)
      // XML has no way to write these characters, and a URL none for half a character.
      .replace(/[^\t\n\r\P{C}\p{Cf}\p{Co}]/gu, "")
  );
}

/** A JPEG of `area`, which is in window coordinates. `skip` is left out (the widget). */
export async function capture(area: Area, skip: Element): Promise<Blob> {
  const load = createLoader();
  const background = backgroundColor();
  const [css, copy] = await Promise.all([pageCss(load), copyPage(skip, load)]);
  await placePinned(copy, css);

  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(toSvg(copy.root, css))}`;
  await img.decode();
  // Safari says it is ready before the fonts and images inside are.
  if (/^((?!chrome|android).)*safari/i.test(navigator.userAgent))
    await new Promise((r) => setTimeout(r, 300));

  const scale = Math.min(
    Math.max(devicePixelRatio, 1),
    MAX_SIDE / Math.max(area.width, area.height),
  );
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(area.width * scale));
  canvas.height = Math.max(1, Math.round(area.height * scale));
  const g = canvas.getContext("2d")!;
  g.fillStyle = background;
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.scale(scale, scale);
  g.drawImage(img, -area.x, -area.y, innerWidth, innerHeight);
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Could not make the image"))),
      "image/jpeg",
      0.9,
    ),
  );
}
