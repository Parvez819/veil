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
  await p.click("#go-create"); await p.waitForTimeout(150);
  await p.fill("#auth-name", name); await p.fill("#auth-email", email); await p.fill("#auth-pass", pass);
  if (shots) await shot(p, "s02-signup");
  await p.click("#auth-go");
  await p.waitForSelector("#verify:not([hidden])", { timeout: 25000 }).catch(async e => { console.log("sign-up stuck:", await p.evaluate(() => [...document.querySelectorAll("[id$=err], #auth-go")].map(x => x.id + ":" + x.textContent).join(" | "))); throw e; });
  if (shots) await shot(p, "s03-verify");
  await p.click("#verify-done");
  await p.waitForFunction(() => document.querySelector("#verify-err").textContent.includes("Not verified"));
  await p.evaluate(e => window.__mockVerify(e), email);
  await p.click("#verify-done");
  await p.waitForSelector("#create:not([hidden])"); await p.waitForTimeout(150); /* the app moves the cursor once, 60 ms in */
  await p.fill("#passcode-new", code); await p.fill("#passcode-confirm", code);
  await p.click("#create-go");
  await p.waitForSelector("#app:not([hidden])", { timeout: 20000 });
  await setCode(p, email.startsWith("aanya") ? "482916" : "731942");
}

const A = await open("aanya");
await signUp(A, "Aanya Rao", "aanya@example.com", "aanya-pass-1", "Mango-Lassi-42");
const B = await open("rohan");
await signUp(B, "Rohan Mehta", "rohan@example.com", "rohan-pass-1", "Chai&Rain-2026");
await A.click("#empty-new"); await A.fill("#add-email", "rohan@example.com"); await A.click("#add-go"); await A.click('#sheet [data-act="start"]');
await A.waitForSelector("#composer:not([hidden])");
await A.fill("#draft", "hello"); await A.click("#send");
await B.click("#list .row[data-peer]"); await B.click("#req-add"); await B.waitForSelector("#reqbar", { state: "hidden" });
log("two phones connected");

const png = (w, h) => A.evaluate(([w, h]) => { const c = document.createElement("canvas"); c.width = w; c.height = h; const x = c.getContext("2d"); x.fillStyle = "#c33"; x.fillRect(0, 0, w, h); return c.toDataURL("image/png").split(",")[1]; }, [w, h]);
const big = Buffer.from(await png(2400, 1200), "base64");
const file = { name: "p.png", mimeType: "image/png", buffer: big };
// Photos show by themselves: nothing is tapped here.
// Picking shows a preview first; Send sends it.
const pickAndSend = async (p, f) => { await p.setInputFiles("#photo-file", f); await p.waitForSelector("#tray .stage img"); await p.click("#tray-send"); };
const openLast = async p => {
  await p.waitForFunction(() => { const i = [...document.querySelectorAll("#msgs .ph, #msgs img.ph-img")].at(-1); return i && i.tagName === "IMG" && i.complete && i.naturalWidth > 0; }, null, { timeout: 8000 });
  return p.evaluate(() => { const i = [...document.querySelectorAll("#msgs img.ph-img")].at(-1); return [i.naturalWidth, i.naturalHeight]; });
};

await A.waitForTimeout(1600); const before = pings.length;
await pickAndSend(A, file);
assert.deepEqual(await openLast(B), [1920, 960], "received photo is the smaller copy");
log("photo sent, shown without tapping, resized to 1920");

// tap to enlarge; Back and the close button shut it and stay in the chat
await B.locator("#msgs img.ph-img").last().click();
await B.waitForSelector("#viewer:not([hidden]) img");
const big1 = await B.locator("#viewer img").boundingBox();
assert.ok(big1.width >= 385, "enlarged photo fills the screen width");
await B.dblclick("#viewer");
await B.waitForFunction(() => document.querySelector("#viewer img").getBoundingClientRect().width > 700);
assert.equal(await B.evaluate(() => window.veilBack()), true);
assert.ok(await B.isHidden("#viewer") && await B.isVisible("#composer"), "Back closes the photo only");
await B.locator("#msgs img.ph-img").last().click(); await B.click("#viewer-close");
assert.ok(await B.isHidden("#viewer"));
log("photo enlarges and zooms");
await A.waitForTimeout(1600); assert.ok(pings.length > before, "a photo sends a notification");
const stored = await A.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith("mfile:")).map(k => atob(localStorage.getItem(k)).slice(0, 8)));
assert.equal(stored.length, 1); assert.ok(!stored[0].startsWith("\xff\xd8") && !stored[0].includes("PNG"), "server copy is scrambled");

await B.fill("#draft", "nice"); await B.click("#send");
await B.waitForFunction(() => document.querySelector("#msgs").textContent.includes("nice"));
assert.equal(await B.locator("#msgs img.ph-img").count(), 1, "opened photo stays open when the chat redraws");
await B.click("#chat-back");
await pickAndSend(A, file);
await B.waitForFunction(() => document.querySelector("#list .row[data-peer]").textContent.includes("Photo"), null, { timeout: 8000 });
log("photo stays open; list preview says Photo");
await B.click("#list .row[data-peer]");

// opening the picker must not throw you back to Sudoku
const chooser = A.waitForEvent("filechooser");
await A.click("#attach"); await A.click('#sheet [data-act="photos"]'); await chooser;
await A.evaluate(() => { window.veilPause(); window.veilResume(); });
assert.ok(!(await isCovered(A)) && await A.isVisible("#composer"), "picking a photo keeps the chat open");
await A.waitForTimeout(2000);
await A.evaluate(() => window.veilPause());
assert.ok(await isCovered(A), "leaving after the pick still returns to Sudoku");
await A.evaluate(() => window.veilResume()); await unlock(A);
await A.click("#list .row[data-peer]");
const chooser2 = A.waitForEvent("filechooser");
await A.click("#attach"); await A.click('#sheet [data-act="photos"]'); await chooser2;
await A.evaluate(() => { window.veilPause(); window.__skew += 3 * 60e3; window.veilResume(); });
assert.ok(await isCovered(A), "away too long while picking returns to Sudoku");
await unlock(A); await A.click("#list .row[data-peer]");
log("picker keeps the chat; leaving still covers");

// pressing Home on top of the picker (reported by Android) switches to Sudoku at once
const chooser3 = A.waitForEvent("filechooser");
await A.click("#attach"); await A.click('#sheet [data-act="photos"]'); await chooser3;
await A.evaluate(() => { window.veilPause(); window.veilLeft(); });
assert.ok(await isCovered(A), "Home during a pick covers at once");
await A.evaluate(() => window.veilResume()); await unlock(A); await A.click("#list .row[data-peer]");
// and staying away more than 20 seconds does too, without waiting for the return
const chooser4 = A.waitForEvent("filechooser");
await A.click("#attach"); await A.click('#sheet [data-act="photos"]'); await chooser4;
await A.evaluate(() => window.veilPause());
await A.waitForTimeout(17000); assert.ok(!(await isCovered(A)), "still in the chat before 20 s");
await A.waitForTimeout(5000); assert.ok(await isCovered(A), "covered after 20 s away");
await A.evaluate(() => window.veilResume()); await unlock(A); await A.click("#list .row[data-peer]");
log("Home or 20 seconds away returns to Sudoku");

// a photo picked after the app switched to Sudoku waits, unseen, until its chat is opened again
const sentBefore = await B.locator("#msgs .ph, #msgs img.ph-img").count();
const late = A.waitForEvent("filechooser");
await A.click("#attach"); await A.click('#sheet [data-act="photos"]'); const picker = await late;
await A.evaluate(() => { window.veilPause(); window.veilLeft(); });
await picker.setFiles(file); await A.waitForTimeout(800);
assert.ok(await isCovered(A) && await A.isHidden("#tray"), "Sudoku stays on screen");
assert.ok(!(await A.evaluate(() => document.querySelector("#toast").classList.contains("on"))), "no message over Sudoku");
await A.evaluate(() => window.veilResume()); await unlock(A); await A.click("#list .row[data-peer]");
await A.waitForSelector("#tray .stage img"); await A.click("#tray-send");
await B.waitForFunction(n => document.querySelectorAll("#msgs .ph, #msgs img.ph-img").length === n + 1, sentBefore, { timeout: 10000 });
// and a problem with one is only reported after unlocking
const late2 = A.waitForEvent("filechooser");
await A.click("#attach"); await A.click('#sheet [data-act="photos"]'); const picker2 = await late2;
await A.evaluate(() => { window.veilPause(); window.veilLeft(); });
await picker2.setFiles({ name: "bad.png", mimeType: "image/png", buffer: Buffer.from("not a picture") });
await A.waitForTimeout(1500);
assert.ok(!(await A.evaluate(() => document.querySelector("#toast").classList.contains("on"))), "error held back while covered");
await A.evaluate(() => window.veilResume()); await unlock(A);
await A.waitForFunction(() => document.querySelector("#toast").classList.contains("on") && /photo/i.test(document.querySelector("#toast").textContent), null, { timeout: 4000 });
await A.click("#list .row[data-peer]");
log("late photo waits behind Sudoku; errors wait for unlock");

// a long press on a photo gives the message menu, not the full-screen view
const shotBox = await B.locator("#msgs img.ph-img").last().boundingBox();
await B.mouse.move(shotBox.x + 20, shotBox.y + 20); await B.mouse.down(); await B.waitForTimeout(800); await B.mouse.up();
assert.ok(await B.isVisible("#sheet") && await B.isHidden("#viewer"), "long press opens the menu only");
await B.evaluate(() => window.veilBack());
log("long press still gives the message menu");

// a refused microphone: Android showed no question, so the settings page opens
await A.evaluate(() => { window.__mic = "ask"; window.__settings = 0; window.VeilNative.micState = () => "ask"; window.VeilNative.askMic = () => true; window.VeilNative.openAppSettings = () => { window.__settings++; return true; }; });
await A.click("#mic"); await A.evaluate(() => window.veilMic(false));
assert.equal(await A.evaluate(() => window.__settings), 1, "settings opened after an instant refusal");
await A.evaluate(() => window.veilPause());
assert.ok(await isCovered(A), "going to Android settings counts as leaving at once");
await A.evaluate(() => window.veilResume()); await unlock(A); await A.click("#list .row[data-peer]");
await A.click("#mic"); await A.waitForTimeout(900); await A.evaluate(() => window.veilMic(false));
assert.equal(await A.evaluate(() => window.__settings), 1, "a person who said no is not sent to settings");
await A.evaluate(() => { window.VeilNative.micState = () => "granted"; });
await A.waitForTimeout(1700);
log("refused microphone handled");

// Send smaller copies off: full size
await A.click("#chat-back"); await A.click("#btn-settings");
await A.click('#sheet [data-act="smaller"]'); await A.evaluate(() => window.veilBack());
await A.click("#list .row[data-peer]");
const nOff = await B.locator("#msgs .ph, #msgs img.ph-img").count();
await pickAndSend(A, file);
await B.waitForFunction(n => document.querySelectorAll("#msgs .ph, #msgs img.ph-img").length === n + 1, nOff, { timeout: 8000 });
assert.deepEqual(await openLast(B), [2400, 1200], "full size when smaller copies is off");
log("full-size send with the setting off");

// voice: the first tap asks Android for the microphone and must not lose the chat
await A.evaluate(() => { window.__mic = "ask"; window.__asked = 0; window.VeilNative.micState = () => window.__mic; window.VeilNative.askMic = () => { window.__asked++; return true; }; });
await A.click("#mic");
assert.equal(await A.evaluate(() => window.__asked), 1, "Android is asked for the microphone");
await A.evaluate(() => { window.veilPause(); window.__mic = "granted"; window.veilMic(true); window.veilResume(); });
assert.ok(!(await isCovered(A)) && await A.isVisible("#composer") && await A.isHidden("#recbar"), "chat stays open after the prompt");
await A.waitForTimeout(2000);
log("microphone prompt handled");
const voices = () => B.locator("#msgs .vp").count();
const recording = "#recbar:not([hidden])";
await A.click("#mic"); await A.waitForSelector(recording); await A.waitForTimeout(4000); await A.click("#rec-send");
await B.waitForSelector("#msgs .vp", { timeout: 8000 });
await B.click("#msgs .vp-b"); await B.waitForSelector("#msgs .vp.on");
log("voice message sent and plays");
await A.click("#mic"); await A.waitForSelector(recording); await A.waitForTimeout(600);
await A.evaluate(() => { window.__skew += 125e3; }); await A.waitForTimeout(300); await A.click("#rec-send");
await B.waitForFunction(() => document.querySelectorAll("#msgs .vp").length === 2, null, { timeout: 8000 });
log("a recording at the 2 minute limit is still sent");
await A.click("#mic"); await A.waitForSelector(recording);
await A.waitForTimeout(400); await A.evaluate(() => window.veilPause());
assert.ok(await A.isHidden("#recbar"), "leaving the app stops the recording");
await A.waitForTimeout(1200);
assert.equal(await voices(), 2, "an interrupted recording is not sent");
log("leaving the app discards the recording");

console.log(errors.length ? "PAGE ERRORS:\n" + errors.join("\n") : "no page errors");
assert.equal(errors.length, 0);
await browser.close(); log("MEDIA PASSED");
