// Calls that look like ordinary phone calls, over Sudoku and from a closed app. Run: tests/run.sh phone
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
    return ({ version: "2.0.0", camState: window.__camAsk ? "ask" : "granted", pushAvailable: false, takeOpen: "", takeAnswer: fn === "takeAnswer" ? (() => { const a = localStorage.getItem("testAnswer:" + sessionStorage.getItem("veil:ns")) || ""; localStorage.removeItem("testAnswer:" + sessionStorage.getItem("veil:ns")); return a; })() : "", notifyStatus: "on" })[fn] ?? true;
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


const setLook = async (p, id, name) => { await back(p, 3); await p.click("#btn-settings"); await p.click('#sheet [data-act="calls"]'); await p.click('#page [data-act="set"]'); await p.click(`#page [data-id="${id}"]`); await sleep(150); if (name !== undefined) { await p.fill("#call-name", name); await sleep(800); } };
const text = p => p.evaluate(() => document.querySelector("#call").innerText + " " + document.querySelector("#call").innerHTML);
const dial = async (p, c) => { await p.bringToFront(); for (const d of c) await p.tap(`#call [data-k="${d}"]`); await sleep(600); };
const shot = (p, n) => p.screenshot({ path: `${SHOTS}/phone-${n}.png` });
await chat(B, "Aanya"); await B.click("#req-add"); await sleep(300); await back(B);

await run("1. choosing the name", async () => {
  await setLook(B, "phone", "Suresh Plumber"); await shot(B, "settings"); check("the phone knows the look and the name", (await last(B, "setRing"))[0] === "phone" && (await last(B, "setCallName"))[0] === "Suresh Plumber");
  await back(B); await B.click('#page [data-act="set"]'); check("it's kept", (await B.inputValue("#call-name")) === "Suresh Plumber"); await back(B, 2);
  await setLook(A, "phone"); check("without one it says Private number", (await A.getAttribute("#call-name", "placeholder")) === "Private number"); await back(A, 2);
});
await run("2. ringing over Sudoku, no code needed", async () => {
  await toSudoku(B); await chat(A, "Rohan"); await A.click("#chat-call"); check("the call covers Sudoku", await incoming(B) && await vis(B, "#call")); const t = await text(B);
  check("under the chosen name only", (await B.textContent("#call h1")) === "Suresh Plumber" && !/Aanya|AR|Encrypted|Sudoku/.test(t)); check("it rings", (await last(B, "ringTone"))[0] === true && await B.evaluate(() => document.body.classList.contains("covered"))); await shot(B, "in");
  check("no way into messages from here", !(await vis(B, '#call [data-act="say"]')) && !(await vis(B, "#app")));
  await B.click('#call [data-act="answer"]'); check("they talk", await talking(A) && await talking(B) && await heard(A) > 5 && await heard(B) > 5); await shot(B, "talk"); check("the caller sees a phone call as well", (await A.textContent("#call h1")) === "Private number" && !(await text(A)).includes("Rohan"));
});
await run("3. everything stays in reach", async () => {
  await B.click('#call [data-act="mute"]'); check("mute", await B.evaluate(() => window.__pcs.at(-1).getSenders()[0].track.enabled === false) && (await last(B, "callState"))[0] === true); await B.evaluate(() => window.veilCall("mute")); check("the notification's Mute works too", (await B.getAttribute('#call [data-act="mute"]', "aria-pressed")) === "false");
  await B.click('#call [data-act="spk"]'); check("speaker", (await last(B, "callSpeaker"))[0] === true); check("the notification knows since when they talk", (await last(B, "callState"))[1] > 0);
  await toSudoku(B); check("leaving the app and coming back: still the call, not Sudoku", await vis(B, "#call") && await heard(A) > 5); check("Back only leaves the app", (await B.evaluate(() => window.veilBack())) === false && await vis(B, "#call"));
});
await run("4. the keypad", async () => {
  await B.click('#call [data-act="keys"]'); await dial(B, "482917"); check("a wrong code is just dialling", (await B.textContent("#call output")) === "482917" && await vis(B, "#call") && (await crashes(B)) === 0); await shot(B, "keys");
  await dial(B, "55"); await B.evaluate(() => window.veilBack()); check("Back closes the keypad", !(await vis(B, ".pkeys")) && await vis(B, "#call")); await B.click('#call [data-act="keys"]'); check("and forgets what was typed", (await B.textContent("#call output")) === "");
  await dial(B, "731942"); check("the code opens messages, the call goes on", await vis(B, "#app") && await vis(B, "#callbar") && !(await vis(B, "#call")) && await heard(A) > 5); check("the real name shows there", (await B.textContent("#callbar")).includes("Aanya Rao"));
  await B.click("#callbar"); check("back to the call: the chosen name", (await B.textContent("#call h1")) === "Suresh Plumber" && await vis(B, '#call [data-act="msg"]') && !(await vis(B, '#call [data-act="keys"]'))); await shot(B, "inapp"); await B.click('#call [data-act="min"]'); check("and to messages again", await vis(B, "#callbar"));
  await toSudoku(B); check("leaving messages: the call covers Sudoku", await vis(B, "#call") && await covered(B)); await B.click('#call [data-act="end"]'); check("ended for both", await over(A) && await over(B)); check("then it's Sudoku", await covered(B)); await sleep(400);
  check("the note about the call isn't alerted as a puzzle", (await natives(B, "ringHush")).length === 1); await door(B, "731942"); await chat(B, "Aanya"); check("in messages it's all there", /^Voice call\|\d+ sec$/.test((await bubbles(B)).at(-1))); await back(B);
});
await run("5. missed", async () => {
  await toSudoku(B); await A.click("#chat-call"); await incoming(B); await sleep(300); await A.click('#call [data-act="end"]'); await over(A); check("stops, and the phone shows a missed call", await over(B) && (await natives(B, "ringMissed")).length === 1);
  await A.click("#chat-call"); await incoming(B); await B.click('#call [data-act="end"]'); await over(A); check("declining isn't missing", (await natives(B, "ringMissed")).length === 1);
});
await run("6. video", async () => {
  await A.click("#chat-video"); await incoming(B); check("rings as a video call", (await line(B)) === "Incoming video call"); await shot(B, "video-in"); await B.click('#call [data-act="answer"]'); await talking(B); check("both see each other, over Sudoku", await seen(A) && await seen(B) && await covered(B) && await vis(B, "#cv-me")); await shot(B, "video"); await shot(A, "video-app");
  await B.click('#call [data-act="keys"]'); check("the keypad replaces the picture, the camera stays on", await vis(B, ".pkeys") && !(await vis(B, "#cv-them")) && (await camsOn(B)) === 1); await shot(B, "video-keys"); await dial(B, "731942"); await sleep(400); check("reading messages turns the camera off", (await camsOn(B)) === 0 && await vis(B, "#callbar"));
  await toSudoku(B); check("back on the call it's on", await until(B, () => !document.querySelector("#cv-me").hidden)); await B.click('#call [data-act="end"]'); await over(A); await over(B);
});
await run("7. answered while the app is closed", async () => {
  const me = (await last(B, "setActive"))[0]; await A.click("#chat-call"); await incoming(B); const c = (await A.evaluate(() => window.__native.calls.length), await B.evaluate(() => window.__native.calls.filter(x => x[0] === "ringStop").length), alerts.filter(a => a.kind === "ring").at(-1).c);
  await B.evaluate(([c, to]) => { localStorage.setItem("testAnswer:" + sessionStorage.getItem("veil:ns"), JSON.stringify({ c, to, at: Date.now() })); }, [c, me]); await B.reload(); await B.waitForSelector("#call:not([hidden])", { timeout: 6000 }).catch(() => {}); check("the call is on screen at once, with the name", (await B.textContent("#call h1").catch(() => "")) === "Suresh Plumber"); await shot(B, "cold");
  check("and it connects by itself", await talking(B) && await talking(A) && await heard(B) > 5); check("Sudoku is still underneath", await covered(B)); await B.click('#call [data-act="end"]'); await over(A); await over(B);
  await A.click("#chat-call"); await incoming(B); const c2 = alerts.filter(a => a.kind === "ring").at(-1).c; await B.evaluate(([c, to]) => { localStorage.setItem("testAnswer:" + sessionStorage.getItem("veil:ns"), JSON.stringify({ c, to, at: Date.now() })); }, [c2, me]); await B.reload(); await B.waitForSelector("#call:not([hidden])"); await B.evaluate(() => window.veilCall("end")); check("hung up before it connected: the caller hears it", await over(A)); check("and nothing rings again", await over(B));
  await A.click("#chat-call"); await incoming(B); const c3 = alerts.filter(a => a.kind === "ring").at(-1).c; await B.evaluate(c => localStorage.setItem("testNo", c), c3); await B.reload(); check("declined while closed: the caller hears it when the app opens", await until(A, () => document.querySelector("#call-line")?.textContent === "Declined")); check("without ringing", !(await vis(B, "#call"))); await over(A);
  await B.evaluate(to => { localStorage.setItem("testAnswer:" + sessionStorage.getItem("veil:ns"), JSON.stringify({ c: "gone12345", to, at: Date.now() - 200000 })); }, me); await B.reload(); await sleep(1500); check("an old one is ignored", !(await vis(B, "#call")) && await covered(B), `${await vis(B, "#call")} ${await covered(B)} ${(await text(B)).slice(0, 200)}`);
});
await run("8. a hidden contact, and the other looks", async () => {
  await door(B, "731942"); const key = async (p, d) => { for (const c of d) await p.click(`#sheet .key[data-k="${c}"]`); await sleep(350); };
  await B.click("#btn-settings"); await B.click('#sheet [data-act="vault"]'); await B.click('#sheet [data-act="go"]'); await key(B, "4071"); await key(B, "4071"); await sleep(400); await B.click('#sheet [data-act="skip"]'); await back(B, 2); await B.click('#list .row:has-text("Aanya")', { button: "right" }); await B.click('#sheet [data-act="hide"]'); await key(B, "4071"); await sleep(1200);
  await A.click("#chat-call"); await incoming(B); check("looks like every other call", (await B.textContent("#call h1")) === "Suresh Plumber" && !/Private|Aanya/.test(await text(B)) && !(await vis(B, '#call [data-act="say"]'))); await B.click('#call [data-act="answer"]'); await talking(B); await B.click('#call [data-act="min"]'); check("the bar doesn't name them", !(await B.textContent("#callbar")).includes("Aanya")); await A.click('#call [data-act="end"]'); await over(A); await over(B);
  await setLook(B, "quiet"); await back(B, 2); await toSudoku(B); await A.click("#chat-call"); await sleep(2500); check("quiet: nothing covers Sudoku", !(await vis(B, "#call"))); await door(B, "731942"); check("after the code it's there", await incoming(B)); await A.click('#call [data-act="end"]'); await over(A); await over(B);
});

await browser.close();
console.log("\n" + (errors.length ? "PAGE ERRORS:\n" + errors.join("\n") : "no page errors"));
console.log(`${passed} checks passed, ${fails.length} failed`);
if (fails.length || errors.length) { if (fails.length) console.log("FAILED:\n - " + fails.join("\n - ")); process.exit(1); }
console.log("PHONE PASSED"); process.exit(0);
