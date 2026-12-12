import { build } from "esbuild";
import { cpSync, mkdirSync } from "node:fs";
mkdirSync("dist", { recursive: true });
cpSync("public", "dist", { recursive: true });
await build({ entryPoints: ["src/app.js"], bundle: true, minify: true, format: "esm", target: "chrome110", outfile: "dist/app.js" });
console.log("Built to dist/");
