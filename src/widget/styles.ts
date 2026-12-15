/** Styles for the widget's shadow root. Visual language follows react-grab. */
export const ACCENT = "#ff40e0";

export const css = /* css */ `
:host { all: initial; }
* { box-sizing: border-box; margin: 0; padding: 0; }
.root {
  --panel: #171717; --panel-2: #1f1f1f; --border: rgba(255,255,255,.08); --text: #fafafa;
  --muted: #a1a1aa; --dim: #71717a; --accent: ${ACCENT}; --danger: #f87171;
  font-family: Geist, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  font-size: 13px; line-height: 1.4; color: var(--text); -webkit-font-smoothing: antialiased;
}
button { font: inherit; color: inherit; background: none; border: 0; cursor: pointer; }
svg { display: block; flex-shrink: 0; }

/* ---------- toolbar ---------- */
.toolbar {
  position: fixed; z-index: 2147483646; bottom: 16px; display: flex; align-items: center; gap: 2px;
  height: 36px; padding: 0 4px; border-radius: 999px; background: var(--panel);
  box-shadow: 0 0 0 1px var(--border), 0 8px 24px rgba(0,0,0,.25), 0 2px 6px rgba(0,0,0,.2);
  pointer-events: auto; user-select: none; transition: transform .2s cubic-bezier(.34,1.56,.64,1), opacity .2s;
  animation: pop .25s cubic-bezier(.34,1.56,.64,1);
}
.toolbar.center { left: 50%; transform: translateX(-50%); }
.toolbar.right { right: 16px; }
.toolbar.left { left: 16px; }
.toolbar.hidden { opacity: 0; pointer-events: none; }
@keyframes pop { from { opacity: 0; scale: .9; } to { opacity: 1; scale: 1; } }

.tb-btn {
  height: 28px; min-width: 28px; padding: 0 8px; border-radius: 999px; display: inline-flex; align-items: center;
  justify-content: center; gap: 6px; color: var(--muted); transition: background .15s, color .15s;
}
.tb-btn:hover { background: rgba(255,255,255,.08); color: var(--text); }
.tb-btn.active { color: var(--accent); background: rgba(255,64,224,.12); }
.tb-btn .label { font-size: 12.5px; font-weight: 500; color: var(--text); }
.tb-sep { width: 1px; height: 16px; background: var(--border); margin: 0 2px; }
.tb-btn.chev { padding: 0 6px; min-width: 24px; }

/* tooltip */
.tip { position: relative; }
.tip[data-tip]:hover::after {
  content: attr(data-tip); position: absolute; bottom: calc(100% + 10px); left: 50%; transform: translateX(-50%);
  white-space: nowrap; background: var(--panel); color: var(--text); font-size: 11.5px; padding: 5px 8px;
  border-radius: 6px; box-shadow: 0 0 0 1px var(--border), 0 4px 12px rgba(0,0,0,.3); pointer-events: none;
}
.toolbar.menu-open .tip:hover::after { display: none; }
kbd { font-family: inherit; font-size: 11px; color: var(--dim); margin-left: 6px; }

/* ---------- menu ---------- */
.menu {
  position: fixed; z-index: 2147483647; min-width: 220px; padding: 4px; border-radius: 12px; background: var(--panel);
  box-shadow: 0 0 0 1px var(--border), 0 12px 32px rgba(0,0,0,.35); pointer-events: auto;
  animation: pop .18s cubic-bezier(.34,1.56,.64,1);
}
.menu-head { padding: 8px 10px 6px; font-size: 11.5px; color: var(--dim); }
.menu-head b { color: var(--muted); font-weight: 500; }
.menu-item {
  width: 100%; display: flex; align-items: center; gap: 10px; padding: 7px 10px; border-radius: 8px; text-align: left;
  color: var(--text); font-size: 13px;
}
.menu-item svg { color: var(--muted); }
.menu-item:hover { background: rgba(255,255,255,.06); }
.menu-item.danger { color: var(--danger); }
.menu-item.danger svg { color: var(--danger); }
.menu-sep { height: 1px; background: var(--border); margin: 4px 2px; }

/* ---------- selection overlay ---------- */
.highlight {
  position: fixed; z-index: 2147483645; pointer-events: none; border: 1.5px solid var(--accent); border-radius: 3px;
  background: rgba(255,64,224,.08); transition: all .08s ease-out;
}
.highlight.locked { border-style: solid; background: rgba(255,64,224,.12); transition: none; }
.chip {
  position: fixed; z-index: 2147483646; pointer-events: none; display: inline-flex; align-items: center; gap: 6px;
  height: 22px; padding: 0 8px; border-radius: 6px; background: var(--panel); font-size: 11.5px; white-space: nowrap;
  box-shadow: 0 0 0 1px var(--border), 0 4px 12px rgba(0,0,0,.25);
}
.chip .comp { color: var(--text); font-weight: 500; }
.chip .tag { color: var(--accent); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; }
.chip .hint { color: var(--dim); }

/* ---------- screenshot ---------- */
.cropper { position: fixed; inset: 0; z-index: 2147483647; pointer-events: auto; cursor: crosshair; touch-action: none; user-select: none; }
.crop-box { position: fixed; display: none; border: 1px solid #fff; outline: 1px solid rgba(0,0,0,.4); box-shadow: 0 0 0 200vmax rgba(0,0,0,.35); }
.cropper.drawing .crop-box { display: block; }
.crop-size {
  position: fixed; visibility: hidden; pointer-events: none; padding: 3px 8px; border-radius: 6px; background: var(--panel);
  font-size: 11.5px; white-space: nowrap; box-shadow: 0 0 0 1px var(--border), 0 4px 12px rgba(0,0,0,.25);
}

/* ---------- composer ---------- */
.composer.away { display: none; }
.c-crop { margin: 8px 12px 0; display: inline-flex; align-items: center; gap: 6px; height: 26px; padding: 0 10px 0 8px; border-radius: 6px; font-size: 12px; color: var(--muted); background: rgba(255,255,255,.06); }
.c-crop:hover { color: var(--text); background: rgba(255,255,255,.1); }
.c-shots { margin: 8px 12px 0; display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
.c-shots.one { grid-template-columns: 1fr; }
.c-shot { position: relative; height: 72px; border-radius: 8px; overflow: hidden; background: #000; box-shadow: 0 0 0 1px var(--border); }
.one .c-shot { height: auto; min-height: 72px; }
.c-shot img { display: block; width: 100%; height: 100%; object-fit: cover; }
.one .c-shot img { height: auto; max-height: 180px; object-fit: contain; }
.c-taking { display: grid; place-items: center; }
.c-shot .icon-btn { position: absolute; top: 4px; right: 4px; background: rgba(0,0,0,.65); color: #fff; }
.composer {
  position: fixed; z-index: 2147483647; width: 360px; max-width: calc(100vw - 24px); border-radius: 14px;
  background: var(--panel); pointer-events: auto; overflow: hidden;
  box-shadow: 0 0 0 1px var(--border), 0 20px 48px rgba(0,0,0,.4), 0 4px 12px rgba(0,0,0,.2);
  animation: pop .2s cubic-bezier(.34,1.56,.64,1);
}
.c-head { display: flex; align-items: center; gap: 8px; padding: 10px 10px 0 12px; }
.c-target {
  flex: 1; min-width: 0; display: inline-flex; align-items: center; gap: 6px; height: 24px; padding: 0 8px;
  border-radius: 6px; background: rgba(255,64,224,.1); color: var(--accent); font-size: 11.5px; overflow: hidden;
}
.c-target span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.c-target .comp { color: var(--text); font-weight: 500; }
.c-target.general { background: rgba(255,255,255,.06); color: var(--muted); }
.icon-btn { width: 24px; height: 24px; border-radius: 6px; display: grid; place-items: center; color: var(--dim); }
.icon-btn:hover { background: rgba(255,255,255,.08); color: var(--text); }
.c-body { padding: 10px 12px 0; display: grid; gap: 6px; }
.c-title, .c-desc {
  width: 100%; font: inherit; color: var(--text); background: transparent; border: 0; outline: none; resize: none;
}
.c-title { font-size: 14.5px; font-weight: 500; padding: 2px 0; }
.c-desc { font-size: 13px; color: #d4d4d8; min-height: 72px; max-height: 220px; line-height: 1.5; }
.c-title::placeholder, .c-desc::placeholder { color: var(--dim); }
.c-meta { padding: 8px 12px; font-size: 11px; color: var(--dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.c-foot {
  display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 8px 8px 12px;
  border-top: 1px solid var(--border); background: rgba(0,0,0,.15);
}
.c-who { font-size: 11.5px; color: var(--dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.c-who b { color: var(--muted); font-weight: 500; }
.c-actions { display: flex; gap: 6px; flex-shrink: 0; }
.btn {
  height: 28px; padding: 0 12px; border-radius: 8px; font-size: 12.5px; font-weight: 500; display: inline-flex;
  align-items: center; gap: 6px; transition: opacity .15s, transform .1s, background .15s;
}
.btn:active { transform: scale(.97); }
.btn:disabled { opacity: .5; cursor: default; }
.btn.ghost { color: var(--muted); }
.btn.ghost:hover { background: rgba(255,255,255,.06); color: var(--text); }
.btn.primary { background: var(--text); color: #0a0a0a; }
.btn.accent { background: var(--accent); color: #fff; }
.btn kbd { color: inherit; opacity: .55; margin: 0; }
.c-error { margin: 0 12px 8px; padding: 6px 8px; border-radius: 6px; font-size: 12px; color: var(--danger); background: rgba(248,113,113,.1); }
.c-waiting { margin: 0 12px 8px; display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--muted); }
.spinner { width: 12px; height: 12px; border-radius: 999px; border: 1.5px solid rgba(255,255,255,.2); border-top-color: var(--accent); animation: spin .7s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }

/* ---------- toast ---------- */
.toast {
  position: fixed; z-index: 2147483647; bottom: 64px; display: flex; align-items: center; gap: 10px; padding: 8px 8px 8px 12px;
  border-radius: 12px; background: var(--panel); pointer-events: auto; font-size: 13px;
  box-shadow: 0 0 0 1px var(--border), 0 12px 32px rgba(0,0,0,.35); animation: pop .2s cubic-bezier(.34,1.56,.64,1);
}
.toast.center { left: 50%; transform: translateX(-50%); }
.toast.right { right: 16px; }
.toast.left { left: 16px; }
.toast .ok { width: 20px; height: 20px; border-radius: 999px; display: grid; place-items: center; background: rgba(255,64,224,.15); color: var(--accent); }
.toast a { color: var(--muted); text-decoration: none; font-size: 12.5px; padding: 4px 8px; border-radius: 6px; }
.toast a:hover { color: var(--text); background: rgba(255,255,255,.06); }
`;
