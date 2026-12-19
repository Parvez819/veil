// Generates Android launcher icons from one SVG design.
import { createRequire } from "node:module";
import fs from "node:fs";
const require = createRequire(import.meta.url);
const sharp = require("/opt/npm-tools/node_modules/sharp");

// 108x108 adaptive-icon canvas; artwork stays inside the 66px safe zone (21..87).
// A Sudoku grid on paper, one red square, two digits: reads as an ordinary puzzle app.
const art = `
  <rect x="31" y="31" width="46" height="46" rx="8" fill="#FFFFFF" stroke="#141117" stroke-width="2.6"/>
  <path d="M46.3 31v46M61.7 31v46M31 46.3h46M31 61.7h46" stroke="#141117" stroke-width="1.6"/>
  <rect x="63.4" y="32.8" width="11.8" height="11.8" rx="2.6" fill="#E23B26"/>
  <text x="38.65" y="43.4" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="10.5" font-weight="700" fill="#141117">5</text>
  <text x="54" y="58.8" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="10.5" font-weight="700" fill="#2B59C3">9</text>
  <text x="69.35" y="74.2" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="10.5" font-weight="700" fill="#141117">3</text>`;
const fg =`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 108 108">${art}</svg>`;
const full = shape => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="18 18 72 72">${shape === "round" ? '<circle cx="54" cy="54" r="36" fill="#F6F5F4"/>' : '<rect x="18" y="18" width="72" height="72" rx="16" fill="#F6F5F4"/>'}${art}</svg>`;
const D = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
const res = "android/app/src/main/res";
for (const [d, k] of Object.entries(D)) {
  fs.mkdirSync(`${res}/mipmap-${d}`, { recursive: true });
  await sharp(Buffer.from(fg), { density: 72 * k * 4 }).resize(Math.round(108 * k)).png().toFile(`${res}/mipmap-${d}/ic_launcher_foreground.png`);
  await sharp(Buffer.from(full("square")), { density: 72 * k * 4 }).resize(Math.round(48 * k)).png().toFile(`${res}/mipmap-${d}/ic_launcher.png`);
  await sharp(Buffer.from(full("round")), { density: 72 * k * 4 }).resize(Math.round(48 * k)).png().toFile(`${res}/mipmap-${d}/ic_launcher_round.png`);
}
await sharp(Buffer.from(full("square")), { density: 2000 }).resize(512).png().toFile("tools/icon-512.png");
console.log("icons written");
