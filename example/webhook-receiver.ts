// Minimal webhook receiver for local testing: verifies the signature and logs the request.
//   WEBHOOK_SECRET=whsec_... bun example/webhook-receiver.ts
import { createHmac, timingSafeEqual } from "node:crypto";

const SECRET = process.env.WEBHOOK_SECRET ?? "";
const PORT = Number(process.env.PORT ?? 9000);

Bun.serve({
  port: PORT,
  async fetch(req) {
    const raw = await req.text();
    const ts = req.headers.get("x-fr-timestamp") ?? "";
    const sig = req.headers.get("x-fr-signature") ?? "";
    const expected =
      "sha256=" +
      createHmac("sha256", SECRET).update(`${ts}.${raw}`).digest("hex");
    const valid =
      SECRET !== "" &&
      sig.length === expected.length &&
      timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
    const fresh = Math.abs(Date.now() / 1000 - Number(ts)) < 300;
    const body = JSON.parse(raw || "{}");
    console.log(
      JSON.stringify({
        event: req.headers.get("x-fr-event"),
        valid,
        fresh,
        title: body.feature_request?.title,
        element: body.feature_request?.element?.selector,
      }),
    );
    if (SECRET && (!valid || !fresh))
      return new Response("bad signature", { status: 401 });
    // This is where you'd kick off your triage agent (e.g. a Claude Code routine) with `body`.
    return Response.json({ ok: true });
  },
});
console.log(`webhook receiver on http://localhost:${PORT}`);
