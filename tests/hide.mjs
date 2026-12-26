// One swipe down from Messages to Sudoku, and the one-time question about the name for calls. Run: tests/run.sh hide
import { createRequire } from "node:module";
import fs from "node:fs";
const require = createRequire(import.meta.url);
const { chromium } = require("/opt/npm-tools/node_modules/playwright");
const BASE = "http://127.0.0.1:8766/index.html";
const SHOTS = "/home/claude/veil-android/tests/shots"; fs.mkdirSync(SHOTS, { recursive: true });
const fails = [], errors = []; let passed = 0, section = "";
const check = (name, ok, extra = "") => { if (ok) passed++; else { fails.push(`${section} › ${name}${extra ? " (" + extra + ")" : ""}`); console.log("   ✗", name, extra); } };
async function run(name, fn) { section = name; console.log("▶", name); try { await fn(); } catch (e) { fails.push(`${name} › crashed: ${e.message.split("\n")[0]}`); console.log("   ✗ crashed:", e.message.slice(0, 700)); for (const [n, p] of Object.entries(P)) await p.screenshot({ path: `/tmp/crash-${n}.png` }).catch(() => {}); } }

const init = () => {
  const real = Date.now.bind(Date); window.__skew = 0; Date.now = () => real() + window.__skew;
  window.__native = { calls: [], crashed: 0 }; window.__pcs = [];
  const R = window.RTCPeerConnection; window.RTCPeerConnection = class extends R { constructor(c) { const turn = (c?.iceServers || []).filter(x => x.username); super(localStorage.getItem("relayOnly") ? { ...c, iceServers: turn, iceTransportPolicy: "relay" } : { ...c, iceServers: [] }); this.turn = turn; window.__pcs.push(this); } };
  // Every camera opened on this phone; the pretend one stands in for both front and back.
  window.__cams = []; const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async c => { if (!c.video) return gum(c); if (window.__noCam) throw new Error("no camera"); const back = !!c.video.facingMode?.exact, s = await gum({ video: { width: 640, height: 480 } }); window.__cams.push({ back, t: s.getVideoTracks()[0], others: window.__cams.filter(x => x.t.readyState === "live").length }); return s; };
  window.VeilNative = new Proxy({}, { get: (_, fn) => (...a) => {
    window.__native.calls.push([fn, ...a]);
    if (fn === "ringNo") localStorage.setItem("testNo", a[0]); if (fn === "ringGone") return localStorage.getItem("testNo") === a[0] ? "gone" : "";
    if (fn === "crash") { window.__native.crashed++; return true; }
    return ({ version: "2.0.0", camState: window.__camAsk ? "ask" : "granted", pushAvailable: false, takeOpen: "", lockScreenCalls: localStorage.getItem("testAsk") ? "on" : "", takeAnswer: fn === "takeAnswer" ? (() => { const a = localStorage.getItem("testAnswer:" + sessionStorage.getItem("veil:ns")) || ""; localStorage.removeItem("testAnswer:" + sessionStorage.getItem("veil:ns")); return a; })() : "", notifyStatus: "on" })[fn] ?? true;
  } });
};
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--disable-features=WebRtcHideLocalIpsWithMdns", "--autoplay-policy=no-user-gesture-required"] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
await ctx.addInitScript(init);
const alerts = []; let passes = [], tight = false;
await ctx.route("https://notify.test/**", r => { let d = {}; try { d = r.request().postDataJSON() || {}; } catch {} alerts.push(d); r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(d.relay ? { ok: true, ice: passes, tight } : { ok: true, sent: 1, ring: d.kind === "ring" }), headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" } }); });
async function open(tag) { const p = await ctx.newPage(); p.on("pageerror", e => errors.push(`${tag}: ${e.message}`)); p.setDefaultTimeout(8000); await p.goto(BASE); return p; }

const vis = (p, s) => p.isVisible(s);
const covered = p => p.evaluate(() => document.body.classList.contains("covered") && !document.getElementById("sudoku").hidden);
const crashes = p => p.evaluate(() => window.__native.crashed);
const sheetH2 = p => p.evaluate(() => document.querySelector("#sheet:not([hidden]) h2")?.textContent || "");
async function codeKeys(p, code) { for (const c of code) await p.click(`#setcode .sc-key[data-k="${c}"]`); await p.waitForTimeout(150); }
async function holdLogo(p) { await p.dispatchEvent("#sd-logo", "pointerdown"); await p.waitForTimeout(750); await p.dispatchEvent("#sd-logo", "pointerup"); }
async function door(p, text, enter = false) {
  await holdLogo(p); await p.waitForSelector("#sd-q");
  await p.fill("#sd-q", text);
  if (enter) await p.press("#sd-q", "Enter");
  await p.waitForTimeout(700); // PBKDF2 check
}
async function signUp(p, name, email, pass, passcode) {
  await p.waitForSelector("#welcome:not([hidden])"); await p.click("#go-create"); await p.waitForTimeout(150);
  await p.fill("#auth-name", name); await p.fill("#auth-email", email); await p.fill("#auth-pass", pass); await p.click("#auth-go");
  await p.waitForSelector("#verify:not([hidden])", { timeout: 25000 }).catch(async e => { console.log("sign-up stuck:", await p.evaluate(() => [...document.querySelectorAll("[id$=err], #auth-go")].map(x => x.id + ":" + x.textContent).join(" | "))); throw e; }); await p.evaluate(e => window.__mockVerify(e), email); await p.click("#verify-done");
  await p.waitForSelector("#create:not([hidden])"); await p.waitForTimeout(150); /* the app moves the cursor once, 60 ms in */ await p.fill("#passcode-new", passcode); await p.fill("#passcode-confirm", passcode); await p.click("#create-go");
  await p.waitForSelector("#app:not([hidden])", { timeout: 30000 }).catch(async e => {
    console.log("stuck:", await p.evaluate(() => ({ covered: document.body.className, shown: [...document.querySelectorAll("body > *")].filter(e => !e.hidden && e.id).map(e => e.id), ns: globalThis.__veilNS, err: document.querySelector("#create-err")?.textContent })));
    throw e;
  });
}
async function setCode(p, code) {
  await p.waitForSelector("#setcode:not([hidden])", { timeout: 10000 });
  await codeKeys(p, code); await codeKeys(p, code);
  await p.waitForFunction(() => document.querySelector("#sheet:not([hidden]) h2")?.textContent.includes("all set"));
  await p.click('#sheet [data-act="stay"]');
}


const sleep = ms => new Promise(r => setTimeout(r, ms));
const back = async (p, n = 1) => { for (let i = 0; i < n; i++) await p.evaluate(() => window.veilBack()); await sleep(80); };
const toSudoku = async p => { await p.evaluate(() => { window.veilPause(); window.veilResume(); }); await sleep(150); };
const natives = (p, fn) => p.evaluate(fn => window.__native.calls.filter(c => c[0] === fn).map(c => c.slice(1)), fn);
const last = async (p, fn) => (await natives(p, fn)).at(-1);
const line = p => p.textContent("#call-line"), who = p => p.textContent("#call .cwho h1");
const until = (p, f, a, ms = 12000) => p.waitForFunction(f, a, { timeout: ms }).then(() => true, () => false);
const talking = p => until(p, () => /^\d+:\d\d$/.test(document.querySelector("#call-line")?.textContent || ""));
const over = p => until(p, () => document.querySelector("#call").hidden && document.querySelector("#callbar").hidden);
const incoming = p => until(p, () => !!document.querySelector('#call:not([hidden]) [data-act="answer"]'));
// Sound that has really arrived from the other page.
const heard = async p => { const n = () => p.evaluate(async () => { const pc = window.__pcs.at(-1); let k = 0; (await pc.getStats()).forEach(s => { if (s.type === "inbound-rtp" && s.kind === "audio") k = s.packetsReceived; }); return k; }); const a = await n(); await sleep(700); return (await n()) - a; };
// Pictures that have really arrived and are playing.
const seen = async p => { const n = () => p.evaluate(() => { const v = document.querySelector("#cv-them"); return v.hidden ? -1 : v.getVideoPlaybackQuality().totalVideoFrames; }); await until(p, () => { const v = document.querySelector("#cv-them"); return !v.hidden && v.videoWidth > 0 && v.getVideoPlaybackQuality().totalVideoFrames > 2; }, null, 8000); const a = await n(); await sleep(900); const b = await n(); return a >= 0 && b > a; };
const camsOn = p => p.evaluate(() => window.__cams.filter(c => c.t.readyState === "live").length);
const chat = async (p, name) => { await back(p, 3); await p.click(`#list .row:has-text("${name}")`); await p.waitForSelector("#chat-top:not([hidden])"); };
const bubbles = p => p.$$eval("#msgs .cl", e => e.map(x => x.querySelector("b").textContent + "|" + x.querySelector("small").textContent));
const people = [["Aanya Rao", "aanya", "482916"], ["Rohan Mehta", "rohan", "731942"], ["Meera Iyer", "meera", "593817"]], P = {};
for (const [n, e, code] of people) { P[e] = await open(e); await signUp(P[e], n, e + "@example.com", e + "-pass-12", "Filter-Kaapi-77"); await setCode(P[e], code); await sleep(300); }
const A = P.aanya, B = P.rohan, M = P.meera;
const befriend = async (x, y, em, name, xname) => { await x.click("#btn-new"); await x.fill("#add-email", em); await x.click("#add-go"); await x.click('#sheet [data-act="start"]'); await x.waitForSelector("#composer:not([hidden])"); await x.fill("#draft", "hello"); await x.click("#send"); await sleep(300); await back(x); await y.waitForSelector(`#list .row:has-text("${xname}")`, { timeout: 15000 }); };
await befriend(A, B, "rohan@example.com", "Rohan", "Aanya"); await befriend(M, A, "aanya@example.com", "Aanya", "Meera");



const cdp = new Map();
async function drag(p, pts, { hold = 0, steps = 6 } = {}) {
  await p.bringToFront(); if (!cdp.has(p)) cdp.set(p, await ctx.newCDPSession(p)); const s = cdp.get(p), T = (type, q) => s.send("Input.dispatchTouchEvent", { type, touchPoints: q ? [{ x: q[0], y: q[1] }] : [] });
  await T("touchStart", pts[0]); for (let i = 1; i < pts.length; i++) for (let j = 1; j <= steps; j++) { await T("touchMove", [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * j / steps, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * j / steps]); await sleep(8 + hold / steps); } await T("touchEnd"); await sleep(350);
}
const down = (p, y = 420, o) => drag(p, [[200, y], [206, y + 210]], o), bar = p => down(p, 36);
const shot = (p, n) => p.screenshot({ path: `${SHOTS}/hide-${n}.png` });

await run("1. from the chat list", async () => {
  await back(A, 3); await bar(A); check("one swipe down from the top bar shows Sudoku", await covered(A)); check("it's the ordinary way back, not a crash", (await crashes(A)) === 0); await door(A, "482916"); check("the code opens messages again", !(await covered(A)));
  await drag(A, [[200, 600], [200, 300]]); check("up does nothing", !(await covered(A))); await drag(A, [[60, 420], [330, 430]]); check("nor does sideways", !(await covered(A))); await down(A, 420, { hold: 1500 }); check("nor a slow drag", !(await covered(A))); await drag(A, [[200, 200], [200, 420], [200, 280]]); check("nor changing your mind", !(await covered(A)));
  await down(A, 150); check("a short list: starting on a chat works, and doesn't open it", await covered(A)); await door(A, "482916"); check("the list is still there", !(await vis(A, "#composer")));
});
await run("2. inside a chat", async () => {
  await chat(A, "Rohan"); await A.fill("#draft", "half a thought"); await bar(A); check("from the bar with the name", await covered(A)); check("nothing of the chat shows", !(await vis(A, "#msgs"))); await door(A, "482916"); await chat(A, "Rohan"); check("what was typed isn't lost", (await A.inputValue("#draft")) === "half a thought");
  for (let i = 0; i < 26; i++) { await A.fill("#draft", `line ${i}`); await A.click("#send"); } await sleep(500); const top = () => A.evaluate(() => document.querySelector("#msgs").scrollTop), was = await top(); await down(A, 300); check("a long chat scrolls to older messages instead", !(await covered(A)) && (await top()) < was, `${was} ${await top()}`);
  await A.evaluate(() => { document.querySelector("#msgs").scrollTop = 0; }); await sleep(1300); await down(A, 300); check("also at its very beginning, where people keep pulling", !(await covered(A)));
  const b = await A.locator("#msgs .b").first().boundingBox(); await drag(A, [[b.x + 12, b.y + 10], [b.x + 150, b.y + 10]]); check("a message to the right still replies", await vis(A, "#replybar") && !(await covered(A))); await A.click("#reply-x"); await bar(A); check("the bar works here too", await covered(A)); await door(A, "482916");
});
await run("3. pages, sheets and photos", async () => {
  await A.click("#btn-settings"); await A.waitForTimeout(400); const h = await A.evaluate(() => { const s = document.querySelector("#sheet"); return [s.scrollHeight, s.clientHeight, s.getBoundingClientRect().top]; }); await down(A, Math.round(h[2]) + 40); check("from settings, at the top", await covered(A), h.join()); await door(A, "482916"); check("settings are closed", !(await vis(A, "#sheet")));
  await A.click("#btn-settings"); await A.waitForTimeout(400); await A.evaluate(() => { document.querySelector("#sheet").scrollTop = 200; }); await sleep(1200); await down(A, 400); check("scrolled down, it scrolls back first", !(await covered(A))); await back(A);
  await A.click("#btn-settings"); await A.click('#sheet [data-act="ways"]'); check("Ways in tells about it", (await A.textContent("#page")).includes("Swipe down")); await shot(A, "ways"); await bar(A); check("from a page", await covered(A)); await door(A, "482916"); check("the page is closed", !(await vis(A, "#page")));
});
await run("4. calls are left alone", async () => {
  await chat(B, "Aanya"); await B.click("#req-add"); await sleep(300); await back(B); await chat(A, "Rohan"); await A.click("#chat-call"); await incoming(B); await bar(B); await down(B, 300); check("ringing: nothing happens", await incoming(B) && !(await covered(B))); await B.click('#call [data-act="answer"]'); await talking(A); await bar(A); await bar(B); await down(B, 300); check("talking: nothing happens", await vis(A, "#call") && await vis(B, "#call") && !(await covered(A)) && await heard(A) > 5);
  await A.click('#call [data-act="msg"]'); await bar(A); check("reading messages during a call: the call covers Sudoku", await covered(A) && await vis(A, "#call") && await heard(B) > 5); await bar(A); check("and there a swipe does nothing", await vis(A, "#call")); await A.click('#call [data-act="end"]'); await over(A); await over(B); await door(A, "482916");
});
await run("5. the name for calls is asked for once", async () => {
  await M.evaluate(() => localStorage.setItem("testAsk", "1")); await M.reload(); await sleep(4500); check("not over Sudoku", await covered(M) && !(await vis(M, "#sheet"))); await door(M, "593817"); check("it's asked on the chat list", await until(M, () => document.querySelector("#sheet:not([hidden]) h2")?.textContent === "Choose a name for calls")); await shot(M, "name");
  await M.fill("#name-ask", "Suresh Plumber"); await M.click('#sheet [data-act="save"]'); await sleep(300); check("saved, and the phone knows", !(await vis(M, "#sheet")) && (await last(M, "setCallName"))[0] === "Suresh Plumber"); await M.reload(); await sleep(1500); await door(M, "593817"); await sleep(6500); check("not asked again", !(await vis(M, "#sheet")));
  await B.reload(); await sleep(1500); await door(B, "731942"); await until(B, () => !!document.querySelector("#sheet:not([hidden]) #name-ask")); await B.click('#sheet [data-act="close"]'); await B.reload(); await sleep(1500); await door(B, "731942"); await sleep(6500); check("nor after keeping Private number", !(await vis(B, "#sheet")));
  await A.reload(); await A.waitForSelector("#sd-logo"); await door(A, "482916"); await A.click('#list .row:has-text("Rohan")'); await sleep(6000); check("never in the middle of a chat", !(await vis(A, "#sheet"))); await back(A); check("but back on the list", await until(A, () => !!document.querySelector("#sheet:not([hidden]) #name-ask"))); await A.evaluate(() => localStorage.removeItem("testAsk"));
});

await browser.close();
console.log("\n" + (errors.length ? "PAGE ERRORS:\n" + errors.join("\n") : "no page errors"));
console.log(`${passed} checks passed, ${fails.length} failed`);
if (fails.length || errors.length) { if (fails.length) console.log("FAILED:\n - " + fails.join("\n - ")); process.exit(1); }
console.log("HIDE PASSED"); process.exit(0);
