// Minimal webhook receiver for local testing: verifies the signature and logs the request.
//   WEBHOOK_SECRET=whsec_... node example/webhook-receiver.mjs
import { createServer } from "node:http";
import { createHmac, timingSafeEqual } from "node:crypto";

const SECRET = process.env.WEBHOOK_SECRET ?? "";
const PORT = Number(process.env.PORT ?? 9000);

createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const ts = req.headers["x-fr-timestamp"] ?? "";
    const sig = String(req.headers["x-fr-signature"] ?? "");
    const expected = "sha256=" + createHmac("sha256", SECRET).update(`${ts}.${raw}`).digest("hex");
    const valid = SECRET !== "" && sig.length === expected.length && timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
    const fresh = Math.abs(Date.now() / 1000 - Number(ts)) < 300;
    const body = JSON.parse(raw || "{}");
    console.log(JSON.stringify({ event: req.headers["x-fr-event"], valid, fresh, title: body.feature_request?.title, element: body.feature_request?.element?.selector }));
    if (SECRET && (!valid || !fresh)) {
      res.writeHead(401).end("bad signature");
      return;
    }
    // This is where you'd kick off your triage agent (e.g. a Claude Code routine) with `body`.
    res.writeHead(200, { "content-type": "application/json" }).end('{"ok":true}');
  });
}).listen(PORT, () => console.log(`webhook receiver on http://localhost:${PORT}`));
