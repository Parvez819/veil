// Photos and voice messages between two phones, under the same security policy the Android app sends.
// Run: node tests/media.mjs
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import fs from "node:fs";
const require = createRequire(import.meta.url);
const { chromium } = require("/opt/npm-tools/node_modules/playwright");
const BASE = "http://127.0.0.1:8766/index.html";
const SHOTS = "/home/claude/veil-android/tests/shots"; fs.mkdirSync(SHOTS, { recursive: true });
const t0 = Date.now(); const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);
const errors = [];
const nativeMock = () => { window.__native = { shared: [], secure: [], blank: [], opened: [], quiet: [] }; window.VeilNative = {
  share: t => { window.__native.shared.push(t); return true; }, setSecure: b => { window.__native.secure.push(b); return true; },
  setBlankRecents: b => { window.__native.blank.push(b); return true; },
  openUrl: u => { window.__native.opened.push(u); return true; }, copy: () => true, version: () => "1.0.7", setBadge: () => true,
  pushAvailable: () => true, pushToken: () => "fcm-token-" + sessionStorage.getItem("mock:uid"), notifyStatus: () => "on", askNotify: () => "on",
  openNotifySettings: () => true, setQuiet: j => { window.__native.quiet.push(JSON.parse(j)); return true; }, setNotifyName: () => true,
  clearNotifications: () => true, takeOpen: () => "", crash: () => { window.__native.crashed = (window.__native.crashed || 0) + 1; return true; }, keepScreenOn: () => true }; };

const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
await ctx.addInitScript(nativeMock);
await ctx.addInitScript(() => { const real = Date.now.bind(Date); window.__skew = 0; Date.now = () => real() + window.__skew; });
const java = fs.readFileSync("android/app/src/main/java/app/veil/chat/MainActivity.java", "utf8");
const from = java.indexOf('h.put("Content-Security-Policy"');
const CSP = [...java.slice(from, java.indexOf(");", from)).matchAll(/"([^"]*)"/g)].slice(1).map(m => m[1]).join("")
  .replace("connect-src ", "connect-src https://notify.test "); // the stand-in for the real *.cloudfunctions.net notifier
await ctx.route(BASE, async r => { const res = await r.fetch(); await r.fulfill({ response: res, headers: { ...res.headers(), "content-security-policy": CSP } }); });
const pings = [];
await ctx.route("https://notify.test/**", async r => { const q = r.request(); pings.push({ auth: q.headers()["authorization"], body: q.postDataJSON() }); await r.fulfill({ status: 200, contentType: "application/json", body: '{"ok":true,"sent":1}', headers: { "Access-Control-Allow-Origin": "*" } }); });
const shot = (p, n) => p.screenshot({ path: `${SHOTS}/${n}.png` });
const pin = async (p, d) => { for (const c of d) await p.click(`#sheet .key[data-k="${c}"]`); };

// The app now opens as Sudoku once a secret code is set: these get past it like a person would.
const CODES = {};
async function setCode(p, code) {
  await p.waitForSelector("#setcode:not([hidden])", { timeout: 15000 });
  for (const c of code + code) await p.click(`#setcode .sc-key[data-k="${c}"]`);
  await p.waitForFunction(() => document.querySelector("#sheet:not([hidden]) h2")?.textContent.includes("all set"));
  await p.click('#sheet [data-act="stay"]');
  CODES[await p.evaluate(() => globalThis.__veilNS)] = code;
}
const isCovered = p => p.evaluate(() => document.body.classList.contains("covered"));
async function unlock(p) {
  if (!(await isCovered(p))) return;
  const code = CODES[await p.evaluate(() => globalThis.__veilNS)];
  await p.dispatchEvent("#sd-logo", "pointerdown"); await p.waitForTimeout(750); await p.dispatchEvent("#sd-logo", "pointerup");
  await p.waitForSelector("#sd-q"); await p.fill("#sd-q", code);
  await p.waitForFunction(() => !document.body.classList.contains("covered"), null, { timeout: 8000 });
}
async function open(tag) { const p = await ctx.newPage(); p.on("pageerror", e => errors.push(`${tag}: ${e.message}`)); await p.goto(BASE); return p; }
async function signUp(p, name, email, pass, code, shots) {
  await p.waitForSelector("#welcome:not([hidden])");
  if (shots) await shot(p, "s01-welcome");
  await p.click("#go-create");
  await p.fill("#auth-name", name); await p.fill("#auth-email", email); await p.fill("#auth-pass", pass);
  if (shots) await shot(p, "s02-signup");
  await p.click("#auth-go");
  await p.waitForSelector("#verify:not([hidden])");
  if (shots) await shot(p, "s03-verify");
  await p.click("#verify-done");
  await p.waitForFunction(() => document.querySelector("#verify-err").textContent.includes("Not verified"));
  await p.evaluate(e => window.__mockVerify(e), email);
  await p.click("#verify-done");
  await p.waitForSelector("#create:not([hidden])");
  await p.fill("#passcode-new", code); await p.fill("#passcode-confirm", code);
  await p.click("#create-go");
  await p.waitForSelector("#app:not([hidden])", { timeout: 20000 });
  await setCode(p, email.startsWith("aanya") ? "482916" : "731942");
}

const A = await open("aanya");
await signUp(A, "Aanya Rao", "aanya@example.com", "aanya-pass-1", "Mango-Lassi-42");
const B = await open("rohan");
await signUp(B, "Rohan Mehta", "rohan@example.com", "rohan-pass-1", "Chai&Rain-2026");
await A.click("#empty-new"); await A.fill("#add-email", "rohan@example.com"); await A.click("#add-go");
await A.waitForSelector("#composer:not([hidden])");
await A.fill("#draft", "hello"); await A.click("#send");
await B.click("#list .row[data-peer]"); await B.click("#req-add"); await B.waitForSelector("#reqbar", { state: "hidden" });
log("two phones connected");

const png = (w, h) => A.evaluate(([w, h]) => { const c = document.createElement("canvas"); c.width = w; c.height = h; const x = c.getContext("2d"); x.fillStyle = "#c33"; x.fillRect(0, 0, w, h); return c.toDataURL("image/png").split(",")[1]; }, [w, h]);
const big = Buffer.from(await png(2400, 1200), "base64");
const file = { name: "p.png", mimeType: "image/png", buffer: big };
const openLast = async p => {
  await p.waitForSelector("#msgs .ph", { timeout: 8000 });
  await p.locator("#msgs .ph").last().click();
  await p.waitForFunction(() => { const i = [...document.querySelectorAll("#msgs .ph, #msgs img.ph-img")].at(-1); return i && i.tagName === "IMG" && i.complete && i.naturalWidth > 0; /* newest */ }, null, { timeout: 8000 });
  return p.evaluate(() => { const i = [...document.querySelectorAll("#msgs img.ph-img")].at(-1); return [i.naturalWidth, i.naturalHeight]; });
};

await A.waitForTimeout(1600); const before = pings.length;
await A.setInputFiles("#photo-file", file);
assert.deepEqual(await openLast(B), [1920, 960], "received photo is the smaller copy");
log("photo sent, opened, resized to 1920");
await A.waitForTimeout(1600); assert.ok(pings.length > before, "a photo sends a notification");
const stored = await A.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith("mfile:")).map(k => atob(localStorage.getItem(k)).slice(0, 8)));
assert.equal(stored.length, 1); assert.ok(!stored[0].startsWith("\xff\xd8") && !stored[0].includes("PNG"), "server copy is scrambled");

await B.fill("#draft", "nice"); await B.click("#send");
await B.waitForFunction(() => document.querySelector("#msgs").textContent.includes("nice"));
assert.equal(await B.locator("#msgs img.ph-img").count(), 1, "opened photo stays open when the chat redraws");
await B.click("#chat-back");
await A.setInputFiles("#photo-file", file);
await B.waitForFunction(() => document.querySelector("#list .row[data-peer]").textContent.includes("Photo"), null, { timeout: 8000 });
log("photo stays open; list preview says Photo");
await B.click("#list .row[data-peer]");

// opening the picker must not throw you back to Sudoku
const chooser = A.waitForEvent("filechooser");
await A.click("#attach"); await chooser;
await A.evaluate(() => { window.veilPause(); window.veilResume(); });
assert.ok(!(await isCovered(A)) && await A.isVisible("#composer"), "picking a photo keeps the chat open");
await A.waitForTimeout(2000);
await A.evaluate(() => window.veilPause());
assert.ok(await isCovered(A), "leaving after the pick still returns to Sudoku");
await A.evaluate(() => window.veilResume()); await unlock(A);
await A.click("#list .row[data-peer]");
const chooser2 = A.waitForEvent("filechooser");
await A.click("#attach"); await chooser2;
await A.evaluate(() => { window.veilPause(); window.__skew += 3 * 60e3; window.veilResume(); });
assert.ok(await isCovered(A), "away too long while picking returns to Sudoku");
await unlock(A); await A.click("#list .row[data-peer]");
log("picker keeps the chat; leaving still covers");

// Send smaller copies off: full size
await A.click("#chat-back"); await A.click("#btn-settings");
await A.click('#sheet [data-act="smaller"]'); await A.evaluate(() => window.veilBack());
await A.click("#list .row[data-peer]");
await A.setInputFiles("#photo-file", file);
await B.waitForFunction(() => document.querySelectorAll("#msgs .ph, #msgs img.ph-img").length === 3, null, { timeout: 8000 });
assert.deepEqual(await openLast(B), [2400, 1200], "full size when smaller copies is off");
log("full-size send with the setting off");

// voice
const voices = () => B.locator("#msgs .vp").count();
await A.click("#mic"); await A.waitForSelector("#mic.rec"); await A.waitForTimeout(1200); await A.click("#mic");
await B.waitForSelector("#msgs .vp", { timeout: 8000 });
await B.click("#msgs .vp");
await B.waitForFunction(() => document.querySelector("#msgs .vp").textContent.includes("Playing"), null, { timeout: 5000, polling: 50 });
log("voice message sent and plays");
await A.click("#mic"); await A.waitForSelector("#mic.rec"); await A.waitForTimeout(600);
await A.evaluate(() => { window.__skew += 125e3; }); await A.click("#mic");
await B.waitForFunction(() => document.querySelectorAll("#msgs .vp").length === 2, null, { timeout: 8000 });
log("a recording at the 2 minute limit is still sent");
await A.click("#mic"); await A.waitForSelector("#mic.rec");
await A.waitForTimeout(400); await A.evaluate(() => window.veilPause());
assert.ok((await A.$("#mic.rec")) === null, "leaving the app stops the recording");
await A.waitForTimeout(1200);
assert.equal(await voices(), 2, "an interrupted recording is not sent");
log("leaving the app discards the recording");

console.log(errors.length ? "PAGE ERRORS:\n" + errors.join("\n") : "no page errors");
assert.equal(errors.length, 0);
await browser.close(); log("MEDIA PASSED");
