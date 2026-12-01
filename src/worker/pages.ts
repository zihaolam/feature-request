import { escapeHtml } from "./util";

/** Server-rendered pages for the "sign in in a new tab" flow. Styled like the widget. */
function layout(title: string, body: string, script = ""): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="referrer" content="same-origin" />
<title>${escapeHtml(title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600&family=Geist+Mono&display=swap" rel="stylesheet" />
<style>
  :root { --bg:#0a0a0a; --panel:#171717; --border:#262626; --text:#fafafa; --muted:#a1a1aa; --accent:#ff40e0; }
  * { box-sizing: border-box; margin: 0; }
  body { min-height: 100vh; display: grid; place-items: center; background: var(--bg); color: var(--text);
    font-family: Geist, ui-sans-serif, system-ui, sans-serif; -webkit-font-smoothing: antialiased; padding: 16px; }
  .card { width: 100%; max-width: 400px; background: var(--panel); border: 1px solid var(--border); border-radius: 16px;
    padding: 24px; box-shadow: 0 20px 60px rgba(0,0,0,.5); }
  .logo { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; color: var(--muted); margin-bottom: 20px; }
  .dot { width: 8px; height: 8px; border-radius: 999px; background: var(--accent); box-shadow: 0 0 12px var(--accent); }
  h1 { font-size: 18px; font-weight: 600; letter-spacing: -.01em; margin-bottom: 8px; }
  p { font-size: 14px; line-height: 1.55; color: var(--muted); }
  code { font-family: "Geist Mono", ui-monospace, monospace; font-size: 12.5px; color: var(--text);
    background: #0a0a0a; border: 1px solid var(--border); border-radius: 6px; padding: 1px 6px; word-break: break-all; }
  .rows { margin: 18px 0; display: grid; gap: 10px; font-size: 13px; }
  .row { display: flex; justify-content: space-between; gap: 12px; }
  .row span:first-child { color: var(--muted); }
  .row span:last-child { text-align: right; word-break: break-all; }
  button, .btn { appearance: none; border: 0; cursor: pointer; width: 100%; height: 38px; border-radius: 10px;
    font: inherit; font-size: 14px; font-weight: 500; display: inline-flex; align-items: center; justify-content: center;
    text-decoration: none; transition: transform .1s, opacity .15s; }
  button:active, .btn:active { transform: scale(.98); }
  .primary { background: var(--text); color: #0a0a0a; }
  .ghost { background: transparent; color: var(--muted); margin-top: 8px; }
  .ok { width: 36px; height: 36px; border-radius: 999px; display: grid; place-items: center; margin-bottom: 14px;
    background: rgba(255,64,224,.12); color: var(--accent); }
</style>
</head>
<body>
<main class="card">
  <div class="logo"><span class="dot"></span>Feature Requests</div>
  ${body}
</main>
${script}
</body>
</html>`;
}

export function approvePage(o: {
  email: string;
  origin: string;
  handoff: string;
  challenge: string;
  projectName: string | null;
}) {
  return layout(
    "Sign in to Feature Requests",
    `<h1>Allow this site to submit requests as you?</h1>
     <p>The feature request widget on <code>${escapeHtml(o.origin)}</code> wants to submit feature requests on your behalf.</p>
     <div class="rows">
       <div class="row"><span>Signed in as</span><span>${escapeHtml(o.email)}</span></div>
       ${o.projectName ? `<div class="row"><span>Project</span><span>${escapeHtml(o.projectName)}</span></div>` : ""}
       <div class="row"><span>Site</span><span>${escapeHtml(o.origin)}</span></div>
     </div>
     <form method="post" action="/auth/widget">
       <input type="hidden" name="h" value="${escapeHtml(o.handoff)}" />
       <input type="hidden" name="c" value="${escapeHtml(o.challenge)}" />
       <input type="hidden" name="o" value="${escapeHtml(o.origin)}" />
       <button class="primary" type="submit" autofocus>Continue</button>
     </form>
     <button class="ghost" type="button" onclick="window.close()">Cancel</button>`,
  );
}

export function donePage(o: {
  origin: string;
  handoff: string;
  email: string;
}) {
  const data = JSON.stringify({ origin: o.origin, handoff: o.handoff }).replace(
    /</g,
    "\\u003c",
  );
  return layout(
    "Signed in",
    `<div class="ok"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg></div>
     <h1>You're signed in</h1>
     <p>Signed in as ${escapeHtml(o.email)}. Head back to your original tab to finish your feature request — this tab will close itself.</p>
     <div style="height:18px"></div>
     <a class="btn primary" href="${escapeHtml(o.origin)}" onclick="window.close()">Return to ${escapeHtml(new URL(o.origin).host)}</a>`,
    `<script>
      (function () {
        var d = ${data};
        try { if (window.opener) window.opener.postMessage({ type: "feature-request:signed-in", handoff: d.handoff }, d.origin); } catch (e) {}
        setTimeout(function () { try { window.close(); } catch (e) {} }, 900);
      })();
    </script>`,
  );
}

export function errorPage(message: string) {
  return layout(
    "Feature Requests",
    `<h1>Something went wrong</h1><p>${escapeHtml(message)}</p>`,
  );
}
