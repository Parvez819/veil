// Generates Android launcher icons from one SVG design.
import { createRequire } from "node:module";
import fs from "node:fs";
const require = createRequire(import.meta.url);
const sharp = require("/opt/npm-tools/node_modules/sharp");

// 108x108 adaptive-icon canvas; artwork stays inside the 66px safe zone (21..87).
const art = `
  <defs>
    <linearGradient id="v" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FF6A4D"/><stop offset="1" stop-color="#D92E1C"/></linearGradient>
    <linearGradient id="w" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#FF7A5C" stop-opacity="0"/><stop offset="1" stop-color="#FF7A5C" stop-opacity=".6"/></linearGradient>
    <clipPath id="c"><path d="M38 33h32a11 11 0 0 1 11 11v16a11 11 0 0 1-11 11H48l-10 9 2-9h-2a11 11 0 0 1-11-11V44a11 11 0 0 1 11-11z"/></clipPath>
  </defs>
  <path d="M38 33h32a11 11 0 0 1 11 11v16a11 11 0 0 1-11 11H48l-10 9 2-9h-2a11 11 0 0 1-11-11V44a11 11 0 0 1 11-11z" fill="#F3F0F4"/>
  <g clip-path="url(#c)">
    <rect x="35" y="44" width="30" height="4" rx="2" fill="#141117" opacity=".55"/>
    <rect x="35" y="53" width="36" height="4" rx="2" fill="#141117" opacity=".3"/>
    <path d="M50 30c10 14 12 30 6 46h40V30z" fill="url(#w)"/>
    <path d="M60 30c8 14 9 31 2 46h34V30z" fill="url(#v)"/>
  </g>`;
const fg =`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 108 108">${art}</svg>`;
const full = shape => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="18 18 72 72">${shape === "round" ? '<circle cx="54" cy="54" r="36" fill="#141117"/>' : '<rect x="18" y="18" width="72" height="72" rx="16" fill="#141117"/>'}${art}</svg>`;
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
