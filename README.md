# Feature requests

A [react-grab](https://github.com/aidenybai/react-grab)-style feature request widget, plus a dashboard to read the requests and send them to webhooks. It all runs on one Cloudflare Worker with D1 and R2, behind Cloudflare Access.

- **Widget** (`src/widget`): one `<script>` tag. It shows a dark floating toolbar (bottom-center, or bottom-right/left). Click the pointer, hover any element, click it, and describe the feature you want. Or click the crop icon and drag over a part of the page to attach a screenshot. The request records the element's selector, HTML, text, React component stack, page URL and viewport.
- **Dashboard** (`src/dashboard`): _My requests_, _All requests_ (everyone sees everything), request details with status, **Projects** (create one and copy its embed snippet) and **Webhooks** (configure, test, see deliveries, rotate secrets). It uses the same stack as `techlawdify/telemetry`: React 19, Vite, Tailwind v4, shadcn/ui (new-york, neutral), radix-ui, lucide, TanStack Query, Poppins, and hash routing.
- **Worker** (`src/worker`): Hono on D1. The dashboard's API is a tRPC router (`router.ts`), so the dashboard gets its types from the server; the widget's few routes are plain HTTP. It checks the Cloudflare Access JWT and sends signed webhooks.

## Embedding

```html
<script
  src="https://feedback.example.com/widget.js"
  data-project-id="prj_xxxxxxxxxx"
  defer
></script>
```

| Attribute         | Default             | Meaning                                        |
| ----------------- | ------------------- | ---------------------------------------------- |
| `data-project-id` | required            | Project id from the dashboard's Projects page  |
| `data-position`   | `center`            | `center`, `right` or `left` (toolbar position) |
| `data-api`        | the script's origin | Base URL of the Worker                         |

You can also control it from code: `window.FeatureRequest.select() / screenshot() / open() / close() / hide() / show() / signIn() / signOut()`. Press `Esc` to cancel and `⌘/Ctrl+Enter` to submit.

## How sign-in works

The widget runs on another origin, and browsers block third-party cookies, so it cannot use the Access cookie directly. Instead:

1. When the user clicks **Sign in to submit**, the widget makes a random `handoff` id and a PKCE `verifier`. It opens `/auth/widget?h=…&c=sha256(verifier)&o=<origin>` in a **new tab**.
2. Cloudflare Access signs the user in on that tab. The page then asks them to allow the site (it shows the origin and project). Approving stores a fresh token against the handoff.
3. The tab posts a message back to the opener and closes. The original tab also checks every 2 seconds, and again on focus or when the tab becomes visible. Either way it calls `POST /api/widget/auth/redeem` with the verifier. This only works from the same origin that started the sign-in.
4. The token (30 days) is saved in the host page's `localStorage`. After that, the widget sends it as `Authorization: Bearer` on its API calls. The draft request stays in place while the user signs in.

## Screenshots

The widget draws the picture itself (`src/widget/capture.ts`), so the browser asks for no permission. It copies the page with its styles, images and fonts, and draws the part that the user selected. Iframes, and images from other sites that do not allow it (CORS), show as a grey box. The content of web components (shadow DOM) does not show.

The files are in a private R2 bucket. A link looks like `/assets/img_….jpg?token=<expiry>.<signature>` and works for 30 days; the Worker checks the token before it reads the file. Anyone who has a link and can reach the Worker can open it until then, so treat links as secrets. The key that signs them is in D1 (`asset_signing_key`): delete its row to stop every link that exists. Deleting a request or a project deletes its screenshots.

`/assets` is behind Cloudflare Access like the rest of the site, so only a signed-in person can open a link. For a webhook's receiver to open `screenshot_url`, add `/assets` to the Bypass app below. The token is then the only check.

## Webhooks

Each new request is `POST`ed as JSON to every enabled webhook. A webhook is either for all projects or for one project. The **Webhooks** page shows the full payload. It includes the request, its project (with the description, which is a good place to name the repo), the reporter, the page, the grabbed element with its component stack, a `screenshot_url` (or null), and a `dashboard_url`.

**Custom headers.** Add any header to a webhook, and mark it as secret to encrypt it. The API and the dashboard never return a secret's value. If you move a webhook to another host, you must type its secrets again, so nobody can send a stored secret to their own server.

**Custom body.** By default the body is the whole event. For a system that wants another shape, write the JSON body with placeholders: `"{{feature_request.title}}"` puts in text (an object becomes JSON text), and `"{{json feature_request}}"`, alone in a string, puts in the JSON value. A test sends a sample request.

**Claude Code routine.** Click **Claude routine** in the form, paste the fire URL, and put the token after `Bearer `. The body is `{"text": "New feature request:\n\n{{feature_request}}"}`. Claude gets the text in a `<routine-fire-payload>` block and treats it as data, so the routine's own prompt must say to act on it, for example "Triage the feature request in the routine-fire-payload block and open a PR". Each delivery, and each test, starts a session.

**Encryption.** Secrets are encrypted with AES-256-GCM. The Worker makes the key and keeps it in D1; **Rotate** on the Webhooks page makes a new key and encrypts every secret again. Because the key is in the same database, a person who can read the whole database can decrypt the secrets.

Headers: `X-FR-Event` (`feature_request.created` or `ping`), `X-FR-Delivery`, `X-FR-Timestamp`, and `X-FR-Signature: sha256=HMAC_SHA256(secret, "<timestamp>.<raw body>")`. A failed delivery is retried after 2 seconds and again after 8 seconds. Every attempt is logged, and you can **Redeliver** from the request page. `example/webhook-receiver.mjs` is a small receiver that checks the signature; your triage/PR agent goes where its comment says.

## Deploy

```bash
bun install
bunx wrangler d1 create feature-requests      # paste database_id into wrangler.jsonc
bunx wrangler r2 bucket create feature-request-screenshots
bun run deploy                                # build + remote migrations + deploy
```

Then in `wrangler.jsonc`:

- Add a `routes` entry for your custom domain (e.g. `feedback.example.com`). `workers_dev` is off on purpose.
- Set `ACCESS_TEAM_DOMAIN` (e.g. `lawdify.cloudflareaccess.com`) and `ACCESS_AUD`.

### Cloudflare Access (Zero Trust → Access → Applications)

1. **Self-hosted app** for `feedback.example.com` (the whole host) with your normal Allow policy. Copy its **Application Audience (AUD) tag** into `ACCESS_AUD`.
2. **Self-hosted app** for `feedback.example.com/api/widget/` and `feedback.example.com/widget.js` with a **Bypass / Everyone** policy. These paths are called cross-origin from the embedding sites and use the widget's bearer token, not Access. `/auth/widget` must stay behind Access.

The Worker checks the Access JWT itself on every dashboard and `/auth` route, so a route Access does not cover still cannot be used without signing in. If the variables are missing, it refuses every request (500).

## Local development

```bash
cp .dev.vars.example .dev.vars                 # DEV_USER_EMAIL=you@example.com (skips Access locally)
bun run db:migrate:local
bun run dev                                   # builds, then wrangler dev on :8787
```

Open http://localhost:8787 for the dashboard. Create a project, put its id into `example/index.html`, and serve that file from another port (e.g. `bunx serve -l 5173 example`) to try the widget across origins. In dev mode, plain `http://` webhook URLs are allowed so `bun run webhook:receiver` (`example/webhook-receiver.ts`) works. To work on the dashboard with hot reload, run `bun run dev:dashboard` on :3300; it forwards requests to wrangler.

`src/worker`, `src/widget` and `src/dashboard` are Bun workspaces, each with its own `package.json` and `tsconfig.json`. Add a dependency to one with `bun add <package> --cwd src/dashboard`. A new workspace also needs an entry in the root `tsconfig.json`'s `references`.

Bun does everything: it installs packages (`bun.lock`), runs the scripts, bundles the widget (`Bun.build`, `scripts/build-widget.ts`), checks types (`bun check`, which follows the `references` in the root `tsconfig.json` to the worker, widget, dashboard and scripts) and formats (`bun run format`, `bun fmt`). Vite, run with `bunx --bun`, builds the dashboard.
