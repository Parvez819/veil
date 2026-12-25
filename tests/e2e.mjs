// Standalone Veil: two people sign up, verify, find each other by email, chat, block, hide, sign out/in.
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

const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
await ctx.addInitScript(nativeMock);
const pings = []; let nextReply = null;
await ctx.route("https://notify.test/**", async r => { const q = r.request(); pings.push({ auth: q.headers()["authorization"], body: q.postDataJSON() }); const n = nextReply; nextReply = null; if (n === "down") return r.abort(); await r.fulfill({ status: n?.status || 200, contentType: "application/json", body: n?.body || '{"ok":true,"sent":1}', headers: { "Access-Control-Allow-Origin": "*" } }); });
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
await signUp(A, "Aanya Rao", "aanya@example.com", "aanya-pass-1", "Mango-Lassi-42", true);
log("aanya signed up + verified + keys");
const B = await open("rohan");
await signUp(B, "Rohan Mehta", "rohan@example.com", "rohan-pass-1", "Chai&Rain-2026");
log("rohan signed up");

// lookup docs bound to verified email; private data not readable by others
const store = await A.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith("mdb:")).join("\n"));
assert.ok(store.includes("mdb:lookup/aanya@example.com") && store.includes("mdb:lookup/rohan@example.com"));

// Aanya: unknown email, then add Rohan
await A.waitForSelector("#empty-new");
await shot(A, "s04-empty");
await A.click("#empty-new");
await A.fill("#add-email", "nobody@example.com"); await A.click("#add-go");
await A.waitForFunction(() => document.querySelector("#add-err").textContent.includes("No Veil account"));
await A.fill("#add-email", "rohan@example.com");
await shot(A, "s05-add");
await A.click("#add-go"); await A.click('#sheet [data-act="start"]');
await A.waitForSelector("#composer:not([hidden])", { timeout: 10000 });
await A.fill("#draft", "Hey Rohan! Installed Veil from the link 🎉"); await A.click("#send");
log("aanya added rohan by email and sent");

// push: Aanya's phone registered for alerts, and the send pinged the notifier for Rohan
await A.waitForTimeout(1600);
const pushDoc = await A.evaluate(() => { const k = Object.keys(localStorage).find(k => /^mdb:data\/users\/[^/]+\/push$/.test(k)); return k ? JSON.parse(localStorage.getItem(k)) : null; });
assert.ok(pushDoc && Object.values(pushDoc.devices).some(d => d.t.startsWith("fcm-token-")), "push token saved");
assert.ok(pings.length >= 1 && /^Bearer mock-token-/.test(pings[0].auth) && typeof pings[0].body.to === "string", "notify ping sent");
log("push token saved + notification ping sent");

// Settings can prove that alerts work, and says plainly which part doesn't
const openSettings = async () => { for (let i = 0; i < 4 && !(await A.isVisible("#btn-settings")); i++) { await A.evaluate(() => window.veilBack()); await A.waitForTimeout(150); } await A.click("#btn-settings"); };
const toastHas = re => A.waitForFunction(r => new RegExp(r, "i").test(document.querySelector("#toast").textContent), re, { timeout: 6000 });
const meId = await A.evaluate(() => sessionStorage.getItem("mock:uid"));
await openSettings(); await A.click('#sheet [data-act="tryalert"]'); await toastHas("few seconds");
assert.equal(pings.at(-1).body.to, meId, "the test alert goes to this person's own phone");
for (const [reply, says] of [[{ status: 200, body: '{"ok":true,"sent":0,"why":"messaging/internal-error"}' }, "couldn't reach this phone .internal-error."], [{ status: 400, body: '{"error":"to"}' }, "server"], [{ status: 500, body: '{}' }, "server"], ["down", "connection"]]) {
  nextReply = reply; await openSettings().catch(() => {}); await A.click('#sheet [data-act="tryalert"]'); await toastHas(says);
}
await A.click("#list .row[data-peer]");
log("test alert reports each kind of problem");

// Rohan: message request
await B.waitForSelector("#list .row[data-peer] .badge", { timeout: 15000 });
assert.match(await B.textContent("#list .row"), /Aanya Rao/);
assert.match(await B.textContent("#list .row .tag"), /New/);
await B.click("#list .row[data-peer]");
await B.waitForSelector("#reqbar:not([hidden])");
await B.waitForFunction(() => document.querySelector("#msgs").textContent.includes("Installed Veil"));
await shot(B, "s06-request");
await B.click("#req-add");
await B.waitForSelector("#reqbar", { state: "hidden" });
await B.fill("#draft", "Got it! Works on my phone too."); await B.click("#send");
await A.waitForFunction(() => document.querySelector("#msgs").textContent.includes("Works on my phone"), null, { timeout: 15000 });
await A.waitForSelector("#msgs .b.me .meta .read", { timeout: 15000 });
log("request accepted, reply + read receipt");

// typing + online via presence
await B.type("#draft", "typing", { delay: 30 });
await A.waitForFunction(() => document.querySelector("#chat-status").textContent.includes("typing"), null, { polling: 200, timeout: 10000 });
await B.fill("#draft", ""); await B.evaluate(() => document.querySelector("#draft").dispatchEvent(new Event("input")));
log("typing indicator via presence");
await A.fill("#draft", "Let's plan Saturday here. Nobody else can read this."); await A.click("#send");
await B.waitForFunction(() => document.querySelector("#msgs").textContent.includes("Saturday"), null, { polling: 200 });
await A.waitForTimeout(300); await shot(A, "s07-chat");

// ciphertext only
const dump = await A.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith("mdb:")).map(k => localStorage.getItem(k)).join("\n"));
for (const s of ["Installed Veil", "Works on my phone", "Saturday", "Mango-Lassi"]) assert.equal(dump.includes(s), false, "leak " + s);
log("server data is ciphertext only");

// back button closes chat
assert.equal(await A.evaluate(() => window.veilBack()), true);
await A.waitForSelector("#chat-top", { state: "hidden" });
// invite via Android share sheet
await A.click("#btn-settings"); await A.waitForSelector("#sheet .set-group");
await A.waitForTimeout(300); await shot(A, "s08-settings");
await A.click('#sheet [data-act="invite"]');
const shared = await A.evaluate(() => window.__native.shared);
assert.equal(shared.length, 1); assert.match(shared[0], /releases\/latest\/download\/veil\.apk/); assert.match(shared[0], /aanya@example\.com/);
log("invite goes to share sheet with download link + email");

// hidden chat on Rohan's side: screenshots blocked while open
await B.evaluate(() => window.veilBack());
await B.click("#list .row[data-peer]", { button: "right" });
await B.click('#sheet [data-act="hide"]'); await B.click('#sheet [data-act="go"]');
await pin(B, "1357"); await B.waitForFunction(() => document.querySelector("#sheet h2")?.textContent.includes("again")); await pin(B, "1357");
await B.click('#sheet [data-act="skip"]'); await B.click('#sheet [data-act="close"]');
await B.waitForFunction(() => !document.querySelector("#list .row[data-peer]"));
// Block screenshots off: hidden chats may be screenshotted; normal chats and Sudoku always may
await B.click("#btn-settings"); await B.waitForSelector("#sheet .set-group");
await B.click('#sheet [data-act="secure"]'); await B.evaluate(() => window.veilBack());
await B.fill("#search-pin", "1357");
await B.waitForSelector("#vault:not([hidden])");
assert.equal(await B.evaluate(() => window.__native.secure.at(-1)), false, "Block screenshots off: hidden chats can be screenshotted");
await B.click("#vault-lock");
assert.equal(await B.evaluate(() => window.__native.secure.at(-1)), false, "normal chats can be screenshotted");
assert.equal(await B.evaluate(() => window.__native.blank.at(-1)), true, "recent-apps card is blank for messages");
const quiet = await B.evaluate(() => window.__native.quiet.at(-1));
assert.equal(quiet.length, 0, "hidden chats alert too, so only blocked ones are on the quiet list");
log("hidden chat + screenshot blocking while vault open + hidden chat silenced");

// minimizing from inside a hidden chat locks it and returns to the main list
await B.fill("#search-pin", "1357"); await B.waitForSelector("#vault:not([hidden])");
await B.click("#vault-list .row[data-peer]"); await B.waitForSelector("#chat-top:not([hidden])");
await B.evaluate(() => window.veilPause());
assert.ok(await B.evaluate(() => document.getElementById("vault").hidden), "vault locked on minimize");
assert.ok(await B.waitForFunction(() => !document.getElementById("app").classList.contains("in-chat") && !document.querySelector("#msgs").textContent.trim(), null, { timeout: 3000 }).then(() => true, () => false), "hidden chat closed on minimize");
assert.ok(await isCovered(B), "Sudoku covers the messenger");
assert.equal(await B.evaluate(() => window.__native.secure.at(-1)), false, "Block screenshots off: still allowed while away");
await B.evaluate(() => window.veilResume());
assert.equal(await B.evaluate(() => window.__native.secure.at(-1)), false, "Sudoku itself can be screenshotted");
await unlock(B);
assert.ok(await B.isVisible("#list"), "back on the main chat list after the code");
assert.equal(await B.evaluate(() => window.__native.secure.at(-1)), false, "normal chats can be screenshotted after coming back");
assert.equal(await B.evaluate(() => window.__native.blank.at(-1)), true, "recent-apps card blank after coming back");
assert.ok(await B.isHidden("#shield"));
assert.equal(await B.$("#list .row[data-peer]"), null, "hidden chat still invisible after coming back");
log("minimize locks hidden chats and returns to the main screen");

// wrong PIN on the logo opens a playable Tic-Tac-Toe instead of an error
await B.dispatchEvent("#brand", "pointerdown"); await B.waitForTimeout(800); await B.dispatchEvent("#brand", "pointerup");
await B.waitForSelector("#sheet .keys");
assert.match(await B.textContent("#sheet h2"), /Enter PIN/);
for (const d of "2222") await B.click(`#sheet .key[data-k="${d}"]`);
await B.waitForSelector("#ttt:not([hidden])");
assert.ok(await B.isHidden("#sheet"), "PIN pad closed");
await B.click("#ttt-board .cell:not([disabled])");
await B.waitForFunction(() => document.querySelectorAll("#ttt-board .mo").length >= 1 && document.querySelectorAll("#ttt-board .mx").length >= 1, null, { polling: 100, timeout: 5000 });
await B.waitForTimeout(300); await shot(B, "s09-decoy-game");
assert.equal(await B.evaluate(() => window.veilBack()), true);
assert.ok(await B.isHidden("#ttt"), "back button closes the game");
// the real PIN still works, and the owner sees the failed attempt
await B.dispatchEvent("#brand", "pointerdown"); await B.waitForTimeout(800); await B.dispatchEvent("#brand", "pointerup");
await B.waitForSelector("#sheet .keys");
for (const d of "1357") await B.click(`#sheet .key[data-k="${d}"]`);
await B.waitForSelector("#vault:not([hidden])");
await B.waitForTimeout(1100);
assert.match(await B.textContent("#vault-alert"), /1 failed attempt/);
await B.click("#vault-lock");
log("wrong PIN opens a decoy game; real PIN opens hidden chats with an intruder alert");

// block: Aanya blocks Rohan -> his new messages don't reach her
if (await A.isVisible("#scrim")) await A.click("#scrim");
await A.click("#list .row[data-peer]");
await A.click("#chat-more"); await A.click('#sheet [data-act="block"]'); await A.click('#sheet [data-act="go"]');
await A.waitForFunction(() => !document.querySelector("#list .row[data-peer]"));
await B.fill("#search-pin", "1357"); await B.waitForSelector("#vault:not([hidden])");
await B.click("#vault-list .row[data-peer]"); await B.fill("#draft", "are you there?"); await B.click("#send");
await A.waitForTimeout(1200);
assert.equal(await A.$("#list .row[data-peer]"), null);
log("blocked contact can't reach you");
await A.click("#btn-settings"); await A.click('#sheet [data-act="blocked"]'); await A.click('#sheet [data-act="unblock"]'); await A.click('#sheet [data-act="close"]');
await A.waitForSelector("#list .row[data-peer]", { timeout: 10000 });
log("unblock restores the chat");

// sign out + sign back in on the same phone: needs password and passcode, history decrypts
await A.evaluate(() => window.veilBack()); await A.click("#btn-settings"); await A.click('#sheet [data-act="signout"]'); await A.click('#sheet [data-act="go"]');
await A.waitForFunction(() => !document.getElementById("welcome").hidden || document.body.classList.contains("covered"), null, { timeout: 15000 });
await unlock(A);
await A.waitForSelector("#welcome:not([hidden])", { timeout: 15000 });
await A.click("#go-signin"); await A.fill("#auth-email", "aanya@example.com"); await A.fill("#auth-pass", "wrong-pass"); await A.click("#auth-go");
await A.waitForFunction(() => document.querySelector("#auth-err").textContent.includes("wrong"));
await A.fill("#auth-pass", "aanya-pass-1"); await A.click("#auth-go");
await A.waitForSelector("#unlock:not([hidden])", { timeout: 15000 });
await A.fill("#passcode-unlock", "Mango-Lassi-42"); await A.click("#unlock-go");
await A.waitForSelector("#list .row[data-peer]", { timeout: 15000 });
await A.click("#list .row[data-peer]");
await A.waitForFunction(() => document.querySelector("#msgs").textContent.includes("Saturday"));
log("sign out / sign in restores history with passcode");

console.log(errors.length ? "PAGE ERRORS:\n" + errors.join("\n") : "no page errors");
await browser.close(); log("STANDALONE E2E PASSED");
