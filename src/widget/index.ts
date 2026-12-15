/**
 * Feature Request widget — drop-in script, react-grab style.
 *
 *   <script src="https://feedback.example.com/widget.js" data-project-id="prj_xxx" defer></script>
 *
 * Optional attributes:
 *   data-position="center" | "right" | "left"   (toolbar placement, default "center")
 *   data-api="https://feedback.example.com"     (defaults to the script's origin)
 *
 * Global API: window.FeatureRequest.{ select(), open(), close(), show(), hide(), signIn(), signOut() }
 */
import type {
  ElementInfo,
  RequestContext,
} from "@feature-request/worker/element";
import { collectElementInfo, labelFor } from "./element-info";
import { css } from "./styles";

type Position = "center" | "right" | "left";

interface Config {
  projectId: string;
  api: string;
  position: Position;
}

const I = {
  pointer: `<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M4.04 4.69a.5.5 0 0 1 .65-.65l16 6.5a.5.5 0 0 1-.06.95l-6.13 1.58a2 2 0 0 0-1.43 1.43l-1.58 6.13a.5.5 0 0 1-.95.06z"/></svg>`,
  chevron: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>`,
  x: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>`,
  plus: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>`,
  list: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/></svg>`,
  logIn: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3"/></svg>`,
  logOut: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/></svg>`,
  eyeOff: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.7 5.1A10.7 10.7 0 0 1 22 12a13 13 0 0 1-1.7 2.7M6.6 6.6A13.5 13.5 0 0 0 2 12s3 7 10 7a9.7 9.7 0 0 0 5.4-1.6M2 2l20 20M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>`,
  check: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>`,
  target: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3"/></svg>`,
};

const isMac =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad/.test(navigator.platform);

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  html?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (html !== undefined) el.innerHTML = html;
  return el;
}

function escapeText(s: string): string {
  return s.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
}

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const randomB64 = (n: number) =>
  b64url(crypto.getRandomValues(new Uint8Array(n)));
const sha256 = async (s: string) =>
  b64url(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)),
    ),
  );

function safeStorage<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

class Widget {
  private cfg: Config;
  private host: HTMLElement;
  private root: HTMLDivElement;
  private toolbar!: HTMLDivElement;
  private selectBtn!: HTMLButtonElement;
  private highlight: HTMLDivElement | null = null;
  private chip: HTMLDivElement | null = null;
  private menu: HTMLDivElement | null = null;
  private composer: HTMLDivElement | null = null;
  private toast: HTMLDivElement | null = null;

  private selecting = false;
  private hovered: Element | null = null;
  private target: Element | null = null; // element attached to the open composer
  private info: ElementInfo | null = null;
  private draft = { title: "", description: "" };
  private submitting = false;
  private error: string | null = null;

  private token: string | null;
  private email: string | null;
  private projectName: string | null = null;
  private pendingAuth: {
    handoff: string;
    verifier: string;
    started: number;
    timer: number;
  } | null = null;
  private raf = 0;

  constructor(cfg: Config) {
    this.cfg = cfg;
    this.token = safeStorage(
      () => localStorage.getItem(this.key("token")),
      null,
    );
    this.email = safeStorage(
      () => localStorage.getItem(this.key("email")),
      null,
    );

    this.host = document.createElement("feature-request-widget");
    this.host.style.cssText =
      "position:fixed;inset:0;pointer-events:none;z-index:2147483647;";
    const shadow = this.host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = css;
    this.root = h("div", "root");
    shadow.append(style, this.root);
    document.documentElement.appendChild(this.host);
    this.loadFont();
    this.renderToolbar();
    this.bindGlobal();
    void this.loadProject();
    if (this.token) void this.verifyToken();
  }

  // ------------------------------------------------------------------ utils
  private key(k: string) {
    return `feature-request:${k}:${this.cfg.api}`;
  }

  private loadFont() {
    if (document.querySelector("link[data-feature-request-font]")) return;
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href =
      "https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600&display=swap";
    link.setAttribute("data-feature-request-font", "");
    document.head.appendChild(link);
  }

  private isOurs(e: Event) {
    return e.composedPath().includes(this.host);
  }

  private async loadProject() {
    try {
      const res = await fetch(
        `${this.cfg.api}/api/widget/projects/${encodeURIComponent(this.cfg.projectId)}`,
      );
      if (res.ok)
        this.projectName = ((await res.json()) as { name: string }).name;
      else
        console.warn(
          `[feature-request] Unknown project id "${this.cfg.projectId}"`,
        );
    } catch {
      /* offline; ignore */
    }
  }

  private async verifyToken() {
    try {
      const res = await fetch(`${this.cfg.api}/api/widget/me`, {
        headers: { authorization: `Bearer ${this.token}` },
      });
      if (res.status === 401) this.clearAuth();
      else if (res.ok)
        this.setAuth(
          this.token!,
          ((await res.json()) as { email: string }).email,
        );
    } catch {
      /* keep the token; we'll find out on submit */
    }
  }

  private setAuth(token: string, email: string | null) {
    this.token = token;
    this.email = email;
    safeStorage(() => {
      localStorage.setItem(this.key("token"), token);
      if (email) localStorage.setItem(this.key("email"), email);
    }, undefined);
    this.refreshComposer();
  }

  private clearAuth() {
    this.token = null;
    this.email = null;
    safeStorage(() => {
      localStorage.removeItem(this.key("token"));
      localStorage.removeItem(this.key("email"));
    }, undefined);
    this.refreshComposer();
  }

  // ---------------------------------------------------------------- toolbar
  private renderToolbar() {
    this.toolbar = h("div", `toolbar ${this.cfg.position}`);
    this.selectBtn = h("button", "tb-btn tip", I.pointer) as HTMLButtonElement;
    this.selectBtn.setAttribute(
      "data-tip",
      "Select an element to request a feature",
    );
    this.selectBtn.setAttribute(
      "aria-label",
      "Request a feature on an element",
    );
    this.selectBtn.onclick = () =>
      this.selecting ? this.stopSelecting() : this.startSelecting();

    const newBtn = h("button", "tb-btn tip", I.plus) as HTMLButtonElement;
    newBtn.setAttribute("data-tip", "New feature request");
    newBtn.setAttribute("aria-label", "New feature request");
    newBtn.onclick = () => this.openComposer(null);

    const chev = h("button", "tb-btn chev", I.chevron) as HTMLButtonElement;
    chev.setAttribute("aria-label", "More");
    chev.onclick = (e) => {
      e.stopPropagation();
      this.menu ? this.closeMenu() : this.openMenu();
    };
    this.toolbar.append(this.selectBtn, newBtn, h("div", "tb-sep"), chev);
    this.root.appendChild(this.toolbar);
  }

  private openMenu() {
    this.closeMenu();
    const m = h("div", "menu");
    const head = h(
      "div",
      "menu-head",
      this.email
        ? `Signed in as <b>${escapeText(this.email)}</b>`
        : "Not signed in",
    );
    if (this.projectName)
      head.innerHTML += `<br/>Project <b>${escapeText(this.projectName)}</b>`;
    m.appendChild(head);
    const item = (icon: string, label: string, fn: () => void, cls = "") => {
      const b = h(
        "button",
        `menu-item ${cls}`,
        `${icon}<span>${escapeText(label)}</span>`,
      );
      b.onclick = () => {
        this.closeMenu();
        fn();
      };
      m.appendChild(b);
    };
    item(I.pointer, "Select element", () => this.startSelecting());
    item(I.plus, "New request", () => this.openComposer(null));
    item(I.list, "My requests", () =>
      window.open(
        `${this.cfg.api}/#/mine?project=${encodeURIComponent(this.cfg.projectId)}`,
        "_blank",
      ),
    );
    m.appendChild(h("div", "menu-sep"));
    if (this.token)
      item(I.logOut, "Sign out", () => void this.signOut(), "danger");
    else item(I.logIn, "Sign in", () => void this.signIn());
    item(I.eyeOff, "Hide toolbar", () => this.hide());
    this.root.appendChild(m);
    this.menu = m;
    this.toolbar.classList.add("menu-open");
    const r = this.toolbar.getBoundingClientRect();
    const mr = m.getBoundingClientRect();
    let left = r.left + r.width / 2 - mr.width / 2;
    if (this.cfg.position === "right") left = r.right - mr.width;
    if (this.cfg.position === "left") left = r.left;
    m.style.left = `${Math.max(8, Math.min(left, innerWidth - mr.width - 8))}px`;
    m.style.top = `${r.top - mr.height - 8}px`;
  }

  private closeMenu() {
    this.menu?.remove();
    this.menu = null;
    this.toolbar?.classList.remove("menu-open");
  }

  hide() {
    this.stopSelecting();
    this.closeComposer();
    this.toolbar.classList.add("hidden");
  }

  show() {
    this.toolbar.classList.remove("hidden");
  }

  // -------------------------------------------------------------- selection
  startSelecting() {
    this.closeMenu();
    this.closeComposer();
    this.show();
    this.selecting = true;
    this.selectBtn.classList.add("active");
    document.documentElement.style.setProperty(
      "cursor",
      "crosshair",
      "important",
    );
    this.highlight = h("div", "highlight");
    this.highlight.style.display = "none";
    this.chip = h("div", "chip");
    this.chip.style.display = "none";
    this.root.append(this.highlight, this.chip);
  }

  stopSelecting() {
    if (!this.selecting) return;
    this.selecting = false;
    this.hovered = null;
    this.selectBtn.classList.remove("active");
    document.documentElement.style.removeProperty("cursor");
    this.chip?.remove();
    this.chip = null;
    if (!this.composer) {
      this.highlight?.remove();
      this.highlight = null;
    }
  }

  private positionHighlight(el: Element, withChip: boolean) {
    if (!this.highlight) return;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    Object.assign(this.highlight.style, {
      display: "block",
      left: `${r.left - 2}px`,
      top: `${r.top - 2}px`,
      width: `${r.width + 4}px`,
      height: `${r.height + 4}px`,
      borderRadius:
        cs.borderRadius && cs.borderRadius !== "0px" ? cs.borderRadius : "3px",
    });
    if (!withChip || !this.chip) return;
    const { component, tag } = labelFor(el);
    this.chip.innerHTML =
      (component ? `<span class="comp">${escapeText(component)}</span>` : "") +
      `<span class="tag">${escapeText(tag)}</span><span class="hint">click to select</span>`;
    this.chip.style.display = "inline-flex";
    const cr = this.chip.getBoundingClientRect();
    let top = r.top - cr.height - 6;
    if (top < 4) top = r.bottom + 6;
    if (top + cr.height > innerHeight - 4) top = Math.max(4, r.top + 4);
    this.chip.style.left = `${Math.max(4, Math.min(r.left, innerWidth - cr.width - 4))}px`;
    this.chip.style.top = `${top}px`;
  }

  private elementAt(x: number, y: number): Element | null {
    const els = document.elementsFromPoint(x, y);
    return (
      els.find(
        (el) =>
          el !== this.host &&
          el !== document.documentElement &&
          el !== document.body,
      ) ?? null
    );
  }

  // ----------------------------------------------------------------- events
  private bindGlobal() {
    const block = (e: Event) => {
      if (!this.selecting || this.isOurs(e)) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
    };
    for (const type of [
      "pointerdown",
      "mousedown",
      "pointerup",
      "mouseup",
      "dblclick",
      "contextmenu",
      "auxclick",
    ]) {
      window.addEventListener(type, block, true);
    }
    window.addEventListener(
      "mousemove",
      (e) => {
        if (!this.selecting || this.isOurs(e)) return;
        const el = this.elementAt(e.clientX, e.clientY);
        if (!el || el === this.hovered) return;
        this.hovered = el;
        this.positionHighlight(el, true);
      },
      true,
    );
    window.addEventListener(
      "click",
      (e) => {
        if (this.menu && !this.isOurs(e)) this.closeMenu();
        if (!this.selecting || this.isOurs(e)) return;
        block(e);
        const el = this.hovered ?? this.elementAt(e.clientX, e.clientY);
        if (!el) return;
        this.stopSelecting();
        this.openComposer(el);
      },
      true,
    );
    window.addEventListener(
      "keydown",
      (e) => {
        if (e.key === "Escape") {
          if (this.menu) this.closeMenu();
          else if (this.selecting) this.stopSelecting();
          else if (this.composer && !this.submitting) this.closeComposer();
        }
      },
      true,
    );
    const reflow = () => {
      cancelAnimationFrame(this.raf);
      this.raf = requestAnimationFrame(() => {
        if (this.selecting && this.hovered)
          this.positionHighlight(this.hovered, true);
        if (this.composer && this.target) {
          this.positionHighlight(this.target, false);
          this.positionComposer();
        }
      });
    };
    window.addEventListener("scroll", reflow, true);
    window.addEventListener("resize", reflow);

    // Sign-in tab tells us it's done; also re-check whenever this tab regains focus.
    window.addEventListener("message", (e) => {
      if (e.origin !== this.cfg.api) return;
      const d = e.data as { type?: string; handoff?: string } | null;
      if (
        d?.type === "feature-request:signed-in" &&
        this.pendingAuth?.handoff === d.handoff
      )
        void this.redeem();
    });
    const onReturn = () => {
      if (this.pendingAuth && document.visibilityState === "visible")
        void this.redeem();
    };
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
  }

  // --------------------------------------------------------------- composer
  open() {
    this.openComposer(null);
  }

  private openComposer(el: Element | null) {
    this.closeMenu();
    this.closeComposer(true);
    this.show();
    this.target = el;
    this.info = el ? collectElementInfo(el) : null;
    this.error = null;
    if (el) {
      if (!this.highlight) {
        this.highlight = h("div", "highlight");
        this.root.appendChild(this.highlight);
      }
      this.highlight.classList.add("locked");
      this.positionHighlight(el, false);
    }
    this.composer = h("div", "composer");
    this.root.appendChild(this.composer);
    this.renderComposer();
    this.positionComposer();
    (
      this.composer.querySelector(".c-title") as HTMLInputElement | null
    )?.focus();
  }

  close() {
    this.closeComposer();
  }

  private closeComposer(keepDraft = false) {
    this.composer?.remove();
    this.composer = null;
    this.target = null;
    this.info = null;
    this.highlight?.remove();
    this.highlight = null;
    if (!keepDraft) this.draft = { title: "", description: "" };
  }

  private refreshComposer() {
    if (!this.composer) return;
    const focused = this.composer.querySelector(":focus") as HTMLElement | null;
    const cls = focused?.className;
    this.renderComposer();
    if (cls)
      (
        this.composer.querySelector(
          `.${cls.split(" ")[0]}`,
        ) as HTMLElement | null
      )?.focus();
  }

  private renderComposer() {
    const c = this.composer!;
    const info = this.info;
    const comp = info?.componentStack[0]?.name;
    const target = info
      ? `<div class="c-target">${I.target}${comp ? `<span class="comp">${escapeText(comp)}</span>` : ""}<span>&lt;${escapeText(info.tag)}&gt;${
          info.text ? ` “${escapeText(info.text.slice(0, 40))}”` : ""
        }</span></div>`
      : `<div class="c-target general"><span>General request${this.projectName ? ` · ${escapeText(this.projectName)}` : ""}</span></div>`;
    const signedIn = Boolean(this.token);
    const waiting = Boolean(this.pendingAuth);
    const mod = isMac ? "⌘" : "Ctrl";
    c.innerHTML = `
      <div class="c-head">${target}<button class="icon-btn c-close" aria-label="Close">${I.x}</button></div>
      <div class="c-body">
        <input class="c-title" placeholder="What should we build?" maxlength="200" />
        <textarea class="c-desc" placeholder="Describe the feature, why it matters, and how it should work…" rows="4"></textarea>
      </div>
      <div class="c-meta">${escapeText(location.host + location.pathname)}</div>
      ${this.error ? `<div class="c-error">${escapeText(this.error)}</div>` : ""}
      ${waiting ? `<div class="c-waiting"><span class="spinner"></span>Finish signing in in the new tab, then come back here.</div>` : ""}
      <div class="c-foot">
        <div class="c-who">${signedIn ? `as <b>${escapeText(this.email ?? "you")}</b>` : "Sign in required"}</div>
        <div class="c-actions">
          <button class="btn ghost c-cancel">Cancel</button>
          ${
            signedIn
              ? `<button class="btn primary c-submit" ${this.submitting ? "disabled" : ""}>${this.submitting ? "Submitting…" : `Submit <kbd>${mod}↵</kbd>`}</button>`
              : `<button class="btn accent c-signin">${I.logIn}${waiting ? "Reopen sign in" : "Sign in to submit"}</button>`
          }
        </div>
      </div>`;
    const title = c.querySelector(".c-title") as HTMLInputElement;
    const desc = c.querySelector(".c-desc") as HTMLTextAreaElement;
    title.value = this.draft.title;
    desc.value = this.draft.description;
    title.oninput = () => (this.draft.title = title.value);
    desc.oninput = () => (this.draft.description = desc.value);
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation(); // don't trigger host-app shortcuts while typing
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        signedIn ? void this.submit() : void this.signIn();
      } else if (e.key === "Enter" && e.target === title) {
        e.preventDefault();
        desc.focus();
      } else if (e.key === "Escape" && !this.submitting) {
        this.closeComposer();
      }
    };
    title.onkeydown = onKey;
    desc.onkeydown = onKey;
    for (const t of [title, desc])
      t.onkeyup = t.onkeypress = (e) => e.stopPropagation();
    (c.querySelector(".c-close") as HTMLButtonElement).onclick = () =>
      this.closeComposer();
    (c.querySelector(".c-cancel") as HTMLButtonElement).onclick = () =>
      this.closeComposer();
    (
      c.querySelector(".c-submit") as HTMLButtonElement | null
    )?.addEventListener("click", () => void this.submit());
    (
      c.querySelector(".c-signin") as HTMLButtonElement | null
    )?.addEventListener("click", () => void this.signIn());
  }

  private positionComposer() {
    const c = this.composer;
    if (!c) return;
    const cr = c.getBoundingClientRect();
    const margin = 12;
    let left: number;
    let top: number;
    if (this.target) {
      const r = this.target.getBoundingClientRect();
      left = r.left;
      top = r.bottom + 10;
      if (top + cr.height > innerHeight - margin) top = r.top - cr.height - 10;
      if (top < margin)
        top = Math.min(
          innerHeight - cr.height - margin,
          Math.max(margin, r.top + 10),
        );
    } else {
      const tr = this.toolbar.getBoundingClientRect();
      left = tr.left + tr.width / 2 - cr.width / 2;
      if (this.cfg.position === "right") left = tr.right - cr.width;
      if (this.cfg.position === "left") left = tr.left;
      top = tr.top - cr.height - 10;
    }
    c.style.left = `${Math.max(margin, Math.min(left, innerWidth - cr.width - margin))}px`;
    c.style.top = `${Math.max(margin, top)}px`;
  }

  private async submit() {
    if (this.submitting) return;
    if (!this.draft.title.trim()) {
      this.error = "Give your request a short title.";
      this.refreshComposer();
      (this.composer?.querySelector(".c-title") as HTMLElement | null)?.focus();
      return;
    }
    this.submitting = true;
    this.error = null;
    this.refreshComposer();
    try {
      const res = await fetch(`${this.cfg.api}/api/widget/requests`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${this.token}`,
        },
        body: JSON.stringify({
          projectId: this.cfg.projectId,
          title: this.draft.title.trim(),
          description: this.draft.description.trim(),
          pageUrl: location.href,
          pageTitle: document.title,
          element: this.info,
          context: {
            viewport: {
              width: innerWidth,
              height: innerHeight,
              dpr: devicePixelRatio,
            },
            scroll: { x: scrollX, y: scrollY },
            userAgent: navigator.userAgent,
            language: navigator.language,
            referrer: document.referrer || undefined,
          } satisfies RequestContext,
        }),
      });
      if (res.status === 401) {
        this.clearAuth();
        this.error = "Your session expired. Sign in again to submit.";
        return;
      }
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        this.error =
          body.error === "project_not_found"
            ? `Project "${this.cfg.projectId}" doesn't exist. Check data-project-id.`
            : "Couldn't submit your request. Please try again.";
        return;
      }
      const created = (await res.json()) as {
        number: number;
        dashboard_url: string;
      };
      this.closeComposer();
      this.showToast(
        `Request #${created.number} submitted`,
        created.dashboard_url,
      );
    } catch {
      this.error = "Network error — couldn't reach the feature request server.";
    } finally {
      this.submitting = false;
      this.refreshComposer();
    }
  }

  private showToast(message: string, href?: string) {
    this.toast?.remove();
    const t = h("div", `toast ${this.cfg.position}`);
    t.innerHTML = `<span class="ok">${I.check}</span><span>${escapeText(message)}</span>${
      href
        ? `<a href="${escapeText(href)}" target="_blank" rel="noopener">View</a>`
        : ""
    }`;
    this.root.appendChild(t);
    this.toast = t;
    setTimeout(() => {
      if (this.toast === t) {
        t.remove();
        this.toast = null;
      }
    }, 5000);
  }

  // ------------------------------------------------------------------- auth
  /** Opens the sign-in page (behind Cloudflare Access) in a new tab and waits for it. */
  async signIn() {
    if (!crypto.subtle) {
      this.error = "Sign in requires a secure (https) page.";
      this.refreshComposer();
      return;
    }
    if (!this.pendingAuth) {
      const verifier = randomB64(32);
      this.pendingAuth = {
        handoff: randomB64(24),
        verifier,
        started: Date.now(),
        timer: 0,
      };
      this.pendingAuth.timer = window.setInterval(
        () => void this.redeem(),
        2000,
      );
    }
    const p = this.pendingAuth;
    const url = new URL("/auth/widget", this.cfg.api);
    url.searchParams.set("h", p.handoff);
    url.searchParams.set("c", await sha256(p.verifier));
    url.searchParams.set("o", location.origin);
    url.searchParams.set("p", this.cfg.projectId);
    // Not "noopener": the sign-in tab posts a message back to us when it's done.
    window.open(url.toString(), "_blank");
    this.error = null;
    this.refreshComposer();
  }

  private redeeming = false;
  private async redeem() {
    const p = this.pendingAuth;
    if (!p || this.redeeming) return;
    if (Date.now() - p.started > 10 * 60 * 1000)
      return this.cancelPendingAuth();
    this.redeeming = true;
    try {
      const res = await fetch(`${this.cfg.api}/api/widget/auth/redeem`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ handoff: p.handoff, verifier: p.verifier }),
      });
      if (res.status === 200) {
        const body = (await res.json()) as {
          token: string;
          email: string | null;
        };
        this.cancelPendingAuth();
        this.setAuth(body.token, body.email);
        this.showToast(`Signed in${body.email ? ` as ${body.email}` : ""}`);
      } else if (res.status !== 202) {
        this.cancelPendingAuth();
        this.error = "Sign in failed. Please try again.";
        this.refreshComposer();
      }
    } catch {
      /* transient; next poll will retry */
    } finally {
      this.redeeming = false;
    }
  }

  private cancelPendingAuth() {
    if (this.pendingAuth) clearInterval(this.pendingAuth.timer);
    this.pendingAuth = null;
    this.refreshComposer();
  }

  async signOut() {
    const token = this.token;
    this.clearAuth();
    if (token) {
      await fetch(`${this.cfg.api}/api/widget/auth/logout`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
      }).catch(() => {});
    }
  }

  select() {
    this.startSelecting();
  }
}

// ---------------------------------------------------------------------------
// Bootstrap
// ---------------------------------------------------------------------------
declare global {
  interface Window {
    FeatureRequest?: Widget;
  }
}

(function boot() {
  if (typeof window === "undefined" || window.FeatureRequest) return;
  const script =
    (document.currentScript as HTMLScriptElement | null) ??
    document.querySelector<HTMLScriptElement>(
      "script[data-project-id][src*='widget']",
    );
  const projectId = script?.dataset.projectId;
  if (!projectId) {
    console.warn(
      "[feature-request] Missing data-project-id on the widget <script> tag.",
    );
    return;
  }
  const api = (
    script?.dataset.api ||
    (script?.src ? new URL(script.src).origin : location.origin)
  ).replace(/\/+$/, "");
  const pos = script?.dataset.position;
  const position: Position = pos === "right" || pos === "left" ? pos : "center";
  const start = () => {
    window.FeatureRequest = new Widget({ projectId, api, position });
  };
  if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})();
