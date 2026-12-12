import { build } from "esbuild";
import { cpSync, mkdirSync } from "node:fs";
mkdirSync("docs", { recursive: true });
cpSync("public", "docs", { recursive: true });
await build({ entryPoints: ["src/app.js"], bundle: true, minify: true, format: "esm", target: "chrome110", outfile: "docs/app.js" });
console.log("Built to docs/");
