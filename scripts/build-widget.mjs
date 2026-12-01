import { build } from "esbuild";

await build({
  entryPoints: ["src/widget/index.ts"],
  outfile: "dist/client/widget.js",
  bundle: true,
  minify: process.argv.includes("--minify"),
  format: "iife",
  target: ["es2020"],
  legalComments: "none",
  sourcemap: false,
});
console.log("built dist/client/widget.js");
