// Bundles the web app into the Android project's assets.
//   node build.mjs          -> android/app/src/main/assets/www (real Firebase backend)
//   node build.mjs --test   -> build-test/www (mock backend, for local browser tests)
import { build } from "esbuild";
import fs from "node:fs";
import path from "node:path";

const test = process.argv.includes("--test");
const out = test ? "build-test/www" : "android/app/src/main/assets/www";
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, "fonts"), { recursive: true });

await build({
  entryPoints: [test ? "tests/main-test.js" : "web/main.js"],
  bundle: true, format: "iife", target: ["chrome90"], minify: !test,
  outfile: path.join(out, "app.bundle.js"), legalComments: "none", logLevel: "warning",
});
for (const f of ["index.html", "fonts.css", "sudoku.css"]) fs.copyFileSync(path.join("web", f), path.join(out, f));
const fonts = {
  "geist-400.woff2": "@fontsource/geist-sans/files/geist-sans-latin-400-normal.woff2",
  "geist-500.woff2": "@fontsource/geist-sans/files/geist-sans-latin-500-normal.woff2",
  "geist-600.woff2": "@fontsource/geist-sans/files/geist-sans-latin-600-normal.woff2",
  "instrument-serif-400.woff2": "@fontsource/instrument-serif/files/instrument-serif-latin-400-normal.woff2",
  "instrument-serif-400-italic.woff2": "@fontsource/instrument-serif/files/instrument-serif-latin-400-italic.woff2",
};
for (const [to, from] of Object.entries(fonts)) fs.copyFileSync(path.join("node_modules", from), path.join(out, "fonts", to));
const kb = Math.round(fs.statSync(path.join(out, "app.bundle.js")).size / 1024);
console.log(`built ${out} (app.bundle.js ${kb} KB)`);
