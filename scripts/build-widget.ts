// Bundles the embeddable widget into one IIFE script that the Worker serves at /widget.js.
const result = await Bun.build({
  entrypoints: ["src/widget/index.ts"],
  outdir: "dist/client",
  naming: "widget.js",
  target: "browser",
  format: "iife",
  minify: process.argv.includes("--minify"),
});
if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}
console.log("built dist/client/widget.js");
