// Voice calls between real pages: sound really flows between them, from a pretend microphone. Run: tests/run.sh calls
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
    if (fn === "crash") { window.__native.crashed++; return true; }
    return ({ version: "2.0.0", camState: window.__camAsk ? "ask" : "granted", pushAvailable: false, takeOpen: "", notifyStatus: "on" })[fn] ?? true;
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

// These are about calls that hide behind Sudoku; tests/phone.mjs has the ones that look like phone calls.
for (const p of [A, B, M]) { await back(p, 3); await p.click("#btn-settings"); await p.click('#sheet [data-act="calls"]'); await p.click('#page [data-act="set"]'); await p.click('#page [data-id="puzzle"]'); await sleep(200); await back(p, 2); }
await run("1. only people you've added", async () => {
  await chat(B, "Aanya"); check("no call button for a stranger", !(await vis(B, "#chat-call")));
  await chat(A, "Rohan"); await A.click("#chat-call"); await sleep(1500); check("a stranger's call doesn't ring", !(await vis(B, "#call"))); await A.click('#call [data-act="end"]'); await over(A);
  await B.click("#req-add"); await sleep(300); check("button appears once added", await vis(B, "#chat-call")); await back(B);
  await chat(A, "Meera"); await A.click("#req-add"); await sleep(300); await back(A);
});
await run("2. a call, answered", async () => {
  alerts.length = 0; await chat(A, "Rohan"); await A.click("#chat-call");
  check("caller sees the call screen", (await who(A)) === "Rohan Mehta" && /Calling|Ringing/.test(await line(A)));
  check("it rings on the other phone, with the name", await incoming(B) && (await who(B)) === "Aanya Rao" && (await line(B)) === "Voice call"); check("it rings aloud there", (await last(B, "ringTone"))[0] === true);
  check("caller sees it ringing", await until(A, () => document.querySelector("#call-line").textContent === "Ringing")); check("the phone was woken with a ring", alerts.some(a => a.kind === "ring" && a.c && a.to));
  check("the other phone's microphone is still off", (await B.evaluate(() => window.__pcs.length)) === 0);
  await B.screenshot({ path: `${SHOTS}/call-in.png` }); await B.click('#call [data-act="answer"]');
  check("both are talking", await talking(A) && await talking(B)); check("sound arrives both ways", await heard(A) > 5 && await heard(B) > 5);
  check("ringing stopped, phone in call mode", (await last(B, "ringTone"))[0] === false && (await natives(B, "callStart")).length === 1 && (await natives(A, "callStart")).length >= 1 && (await natives(A, "callUp")).length === 1);
  await A.screenshot({ path: `${SHOTS}/call-voice.png` });
});
await run("3. during the call", async () => {
  await A.click('#call [data-act="mute"]'); check("mute shows and switches the microphone off", (await A.getAttribute('#call [data-act="mute"]', "aria-pressed")) === "true" && await A.evaluate(() => window.__pcs.at(-1).getSenders()[0].track.enabled === false)); await A.click('#call [data-act="mute"]');
  await A.click('#call [data-act="spk"]'); check("speaker", (await last(A, "callSpeaker"))[0] === true);
  await A.click('#call [data-act="msg"]'); check("messages while talking, with a bar on top", await vis(A, "#callbar") && await vis(A, "#composer") && !(await vis(A, "#call"))); check("nothing is hidden under the bar", await A.evaluate(() => document.querySelector("#callbar").getBoundingClientRect().bottom <= document.querySelector("#chat-top").getBoundingClientRect().top + 1));
  await A.fill("#draft", "typing while talking"); await A.click("#send"); await A.screenshot({ path: `${SHOTS}/call-bar.png` }); await A.click("#callbar"); check("the bar leads back", await vis(A, "#call"));
  await back(A); check("Android's Back keeps the call going", await vis(A, "#callbar"));
  await A.click("#callbar"); await A.click('#call [data-act="sudoku"]'); check("Sudoku on top", await covered(A) && !(await vis(A, "#call")) && !(await vis(A, "#callbar"))); check("nothing about the call shows", !(await A.evaluate(() => document.querySelector("#sudoku").innerText)).includes("Rohan")); check("still talking behind it", await heard(B) > 5);
  await toSudoku(B); check("the other one leaves the app: still talking", await covered(B) && await heard(A) > 5);
  await door(A, "482916"); check("the code brings the call back", await vis(A, "#call") && (await who(A)) === "Rohan Mehta"); await door(B, "731942");
});
await run("4. hanging up", async () => {
  const s = await line(A); await B.click('#call [data-act="end"]'); check("it says the call ended", await until(A, () => document.querySelector("#call-line")?.textContent === "Call ended", null, 4000)); check("then closes on both", await over(A) && await over(B));
  await chat(A, "Rohan"); await chat(B, "Aanya"); await sleep(500); const a = await bubbles(A), b = await bubbles(B);
  check("the chat keeps it, on both phones", /^Voice call\|\d+ sec$/.test(a.at(-1)) && a.at(-1) === b.at(-1), a.at(-1) + " " + b.at(-1) + " " + s); check("phone back to normal", (await natives(A, "callEnd")).length >= 1 && (await natives(B, "callEnd")).length >= 1);
  check("the microphone is released", await A.evaluate(() => window.__pcs.at(-1).signalingState === "closed")); await back(B); check("no unread mark for a call that was answered", !(await vis(B, "#list .badge"))); check("the list says so", (await B.textContent("#list .row")).includes("Voice call, "));
});
await run("5. missed, declined", async () => {
  alerts.length = 0; await A.click("#chat-call"); await incoming(B); await sleep(400); await A.click('#call [data-act="end"]'); check("cancelled: stops ringing", await over(B) && (await last(B, "ringTone"))[0] === false); await over(A); await sleep(1800);
  check("the phone is told to stop, and that something was missed", alerts.some(a => a.kind === "stop") && alerts.some(a => a.to && !a.kind)); check("caller's chat says no answer", (await bubbles(A)).at(-1) === "Voice call|No answer"); check("unread on the other phone", await vis(B, "#list .badge"));
  await chat(B, "Aanya"); check("missed call in the chat", (await bubbles(B)).at(-1) === "Missed voice call|Tap to call back"); await B.screenshot({ path: `${SHOTS}/call-chat.png` });
  await B.click("#msgs .cl.miss >> nth=-1"); check("tapping it calls back", await incoming(A)); await A.click('#call [data-act="end"]'); check("declined shows to the caller", await until(B, () => document.querySelector("#call-line")?.textContent === "Declined", null, 4000)); await over(B); await sleep(400); check("and in the chat", (await bubbles(B)).at(-1) === "Voice call|Declined");
  await back(B); await A.click("#chat-call"); await incoming(B); await B.click('#call [data-act="say"]'); check("decline with a message opens the chat", await vis(B, "#composer") && !(await vis(B, "#call"))); await over(A);
});
await run("6. ringing behind Sudoku", async () => {
  await toSudoku(B); await A.click("#chat-call"); check("the phone shows the puzzle ring", await until(B, () => window.__native.calls.some(c => c[0] === "ring" && c[1]))); check("nothing on Sudoku's screen", await covered(B) && !(await vis(B, "#call")) && (await last(B, "ringTone"))[0] === false);
  await door(B, "731942"); check("after the code: who it is", await incoming(B) && (await who(B)) === "Aanya Rao"); check("the puzzle alert is gone, the app rings", (await natives(B, "ringStop")).length > 0 && (await last(B, "ringTone"))[0] === true); await B.click('#call [data-act="answer"]'); check("talking", await talking(A) && await talking(B));
  await A.evaluate(() => 0); await chat(M, "Aanya"); await M.click("#chat-call"); check("a second caller hears that they're busy", await until(M, () => document.querySelector("#call-line")?.textContent === "On another call", null, 8000)); check("the first call isn't disturbed", await heard(B) > 5); await over(M);
  await B.evaluate(() => window.veilCall("end")); check("the phone's own End button works", await over(A) && await over(B)); await sleep(500); check("missed call from the second caller", (await A.evaluate(() => document.querySelector("#list").textContent)).includes("Missed voice call"));
});
await run("6b. leaving the app while it rings", async () => {
  await chat(A, "Rohan"); await A.click("#chat-call"); await incoming(B); const n = (await natives(B, "ring")).length; check("the alert was only put away, not ended", (await last(B, "ringStop"))[0] === "");
  await toSudoku(B); await sleep(200); const r = await natives(B, "ring"); check("the phone takes over the ringing", r.length > n && !!r.at(-1)[0] && await covered(B)); await B.evaluate(() => window.veilCall("no")); check("Not now turns it down", await until(A, () => document.querySelector("#call-line")?.textContent === "Declined", null, 4000)); check("and ends the alert for good", (await last(B, "ringStop"))[0] === r.at(-1)[0]); await over(A); await door(B, "731942"); check("nothing left ringing", !(await vis(B, "#call")));
});
await run("7. both call at the same moment", async () => {
  await chat(A, "Rohan"); await chat(B, "Aanya"); { const at = Date.now() + 500; for (const p of [A, B]) await p.evaluate(at => { setTimeout(() => document.querySelector("#chat-call").click(), at - Date.now()); }, at); await sleep(700); } check("they end up in one call", await talking(A) && await talking(B)); check("with sound", await heard(A) > 5 && await heard(B) > 5);
  await A.click('#call [data-act="end"]'); await over(A); await over(B); await sleep(600); check("one entry, not two", (await bubbles(A)).at(-1) === (await bubbles(B)).at(-1) && /sec$/.test((await bubbles(A)).at(-1)), (await bubbles(A)).slice(-2).join(" / "));
});
await run("8. how it rings", async () => {
  await back(B, 2); const mode = async id => { await B.click("#btn-settings"); await B.click('#sheet [data-act="calls"]'); await B.click('#page [data-act="set"]'); await B.click(`#page [data-id="${id}"]`); await sleep(200); };
  await mode("quiet"); await B.screenshot({ path: `${SHOTS}/call-settings.png` }); await back(B); check("Back leads to the list of calls", await vis(B, "#page [data-calls]")); await B.screenshot({ path: `${SHOTS}/call-list.png` }); await back(B); check("the phone is told", (await last(B, "setRing"))[0] === "quiet");
  await A.click("#chat-call"); check("quiet: shows, without sound", await incoming(B) && (await last(B, "ringTone"))[0] === false); await A.click('#call [data-act="end"]'); await over(A); await over(B);
  await mode("off"); await back(B, 2); await A.click("#chat-call"); await sleep(2500); check("off: nothing shows", !(await vis(B, "#call"))); await A.click('#call [data-act="end"]'); await over(A); await sleep(600); check("but it's in the chat", (await B.evaluate(() => document.querySelector("#list").textContent)).includes("Missed voice call")); await mode("puzzle"); await back(B, 2);
  await B.click("#btn-settings"); await B.click('#sheet [data-act="calls"]'); const n = await B.locator("#page .crow").count(); await B.click('#page [data-act="missed"]'); const m = await B.locator("#page .crow").count(); check("the list, and only the missed ones", n >= 7 && m >= 2 && m < n && (await B.locator("#page .crow:not(.miss)").count()) === 0, `${n} ${m}`); await back(B);
});
await run("9. hidden chats ring without a name", async () => {
  const key = async (p, d) => { for (const c of d) await p.click(`#sheet .key[data-k="${c}"]`); await sleep(350); };
  await B.click("#btn-settings"); await B.click('#sheet [data-act="vault"]'); await B.click('#sheet [data-act="go"]'); await key(B, "4071"); await key(B, "4071"); await sleep(400); await B.click('#sheet [data-act="skip"]'); await back(B, 2);
  await B.click('#list .row:has-text("Aanya")', { button: "right" }); await B.click('#sheet [data-act="hide"]'); await key(B, "4071"); await sleep(1200);
  await A.click("#chat-call"); check("it rings", await incoming(B) && (await who(B)) === "Private call"); check("the name isn't anywhere", !(await B.evaluate(() => document.querySelector("#call").innerHTML + document.querySelector("#toast").textContent)).includes("Aanya")); await B.screenshot({ path: `${SHOTS}/call-private.png` });
  await B.click('#call [data-act="answer"]'); await talking(B); await B.click('#call [data-act="msg"]'); check("Message doesn't open the hidden chat", await vis(B, "#callbar") && !(await vis(B, "#composer")) && !(await B.textContent("#callbar")).includes("Aanya"));
  await B.click("#btn-settings"); await B.click('#sheet [data-act="calls"]'); check("nor does the list of calls", !(await B.textContent("#page")).includes("Aanya")); await back(B);
  await B.fill("#search-pin", "4071"); await sleep(1300); check("with the PIN the name shows", (await B.textContent("#callbar")).includes("Aanya")); await A.click('#call [data-act="end"]'); await over(A); await over(B); await B.evaluate(() => document.querySelector("#vault-lock").click());
});
await run("9a. video calls", async () => {
  await back(A, 2); await back(B, 2); if (await vis(B, "#vault-lock")) await B.click("#vault-lock");
  await chat(A, "Rohan"); await A.click("#chat-video"); check("caller sees their own camera while it rings", await until(A, () => !document.querySelector("#cv-me").hidden && document.querySelector("#cv-me").videoWidth > 0)); await A.screenshot({ path: `${SHOTS}/video-out.png` });
  check("it rings as a video call", await incoming(B) && (await line(B)) === "Video call" || !!(await vis(B, '#call [data-act="voice"]'))); check("their camera is off until they answer", (await camsOn(B)) === 0); check("can be answered without video", await vis(B, '#call [data-act="voice"]')); await B.screenshot({ path: `${SHOTS}/video-in.png` });
  await B.click('#call [data-act="answer"]'); check("both are talking", await talking(A) && await talking(B)); check("both see each other", await seen(A) && await seen(B)); check("and hear each other", await heard(A) > 5 && await heard(B) > 5);
  check("speaker by itself, screen stays on", (await natives(A, "callLoud")).length > 0 && (await last(A, "keepScreenOn"))[0] === true); await A.screenshot({ path: `${SHOTS}/video-call.png` });
  await A.click('#call [data-act="flip"]'); await sleep(700); check("switching camera: never two at once, one connection", await A.evaluate(() => window.__cams.at(-1).back && window.__cams.at(-1).others === 0) && (await camsOn(A)) === 1 && await seen(B)); check("the back camera isn't mirrored", await A.evaluate(() => !document.querySelector("#cv-me").classList.contains("flip")));
  await A.click('#call [data-act="sudoku"]'); await sleep(500); check("Sudoku on top: camera off, voice goes on", (await camsOn(A)) === 0 && await covered(A) && !(await vis(A, "#cv-me")) && !(await vis(A, "#cv-them")) && await heard(B) > 5); check("the screen may sleep again as Sudoku decides", await until(B, () => document.querySelector("#cv-them").hidden));
  await door(A, "482916"); check("back in the call the camera is on again", await until(A, () => !document.querySelector("#cv-me").hidden) && await seen(B));
  await A.click('#call [data-act="min"]'); await sleep(400); check("reading messages: camera off, bar shows", (await camsOn(A)) === 0 && await vis(A, "#callbar")); await A.click("#callbar"); check("and on again", await seen(B));
  await A.evaluate(() => window.veilPause()); await sleep(400); check("in another app the camera is off", (await camsOn(A)) === 0); await A.evaluate(() => window.veilResume()); await sleep(200); if (await covered(A)) await door(A, "482916"); check("on return it's on", await until(A, () => !document.querySelector("#cv-me").hidden));
  await A.click('#call [data-act="cam"]'); await B.click('#call [data-act="cam"]'); check("both off: a voice call again", await until(A, () => !document.querySelector("#call").classList.contains("vid")) && await until(B, () => !document.querySelector("#call").classList.contains("vid")) && await heard(A) > 5 && (await camsOn(A)) + (await camsOn(B)) === 0);
  await A.click('#call [data-act="end"]'); await over(A); await over(B); await sleep(500); await chat(A, "Rohan"); check("the chat says video call", /^Video call\|\d+ sec$/.test((await bubbles(A)).at(-1)), (await bubbles(A)).at(-1)); check("no camera left on", (await camsOn(A)) + (await camsOn(B)) === 0);
});
await run("9a2. voice first, video later", async () => {
  await A.click("#chat-call"); await incoming(B); await B.click('#call [data-act="answer"]'); await talking(A); const n = await B.evaluate(() => window.__cams.length); await A.click('#call [data-act="cam"]'); check("one turns video on: the other sees it", await seen(B)); check("their own camera stays off", (await B.evaluate(() => window.__cams.length)) === n && await vis(A, "#call .cwho")); await A.screenshot({ path: `${SHOTS}/video-one.png` }); await B.screenshot({ path: `${SHOTS}/video-one-b.png` });
  await B.click('#call [data-act="cam"]'); check("then both", await seen(A)); await B.click('#call [data-act="end"]'); await over(A); await over(B);
  await A.click("#chat-video"); await incoming(B); await B.click('#call [data-act="voice"]'); check("answered without video: they see, aren't seen", await seen(B) && (await camsOn(B)) === 0); await A.click('#call [data-act="end"]'); await over(A); await over(B);
  await A.click("#chat-video"); await incoming(B); await sleep(300); await A.click('#call [data-act="end"]'); await over(A); await over(B); await sleep(1800); check("a missed call in a hidden chat isn't mentioned", !(await B.evaluate(() => document.querySelector("#list").textContent)).includes("Missed video call")); await B.fill("#search-pin", "4071"); await sleep(1300); check("missed video call", (await B.evaluate(() => document.body.innerText)).includes("Missed video call"));
  await B.evaluate(() => { window.__noCam = true; }); await A.click("#chat-video"); await incoming(B); await B.click('#call [data-act="answer"]'); check("no camera there: the call works and says so", await talking(B) && await until(B, () => document.querySelector("#toast").textContent.includes("camera")) && await seen(B)); await A.click('#call [data-act="end"]'); await over(A); await over(B); await B.evaluate(() => { window.__noCam = false; });
  await A.evaluate(() => { window.__camAsk = true; }); await A.click("#chat-video"); await sleep(400); check("Android is asked for the camera first", (await natives(A, "askCam")).length === 1 && !(await vis(A, "#call"))); await A.evaluate(() => window.veilCam(false)); check("refused: a voice call instead", await incoming(B) && (await camsOn(A)) === 0 && await vis(A, '#call [data-act="msg"]')); await A.click('#call [data-act="end"]'); await over(A); await over(B); await A.evaluate(() => { window.__camAsk = false; });
});
await run("9b. phones that can't reach each other go through the relay", async () => {
  let Turn; try { Turn = require("/tmp/turn/node_modules/node-turn"); } catch { return console.log("   (skipped: npm i node-turn in /tmp/turn to run a relay here)"); }
  const ip = Object.values((await import("node:os")).networkInterfaces()).flat().find(i => i.family === "IPv4" && !i.internal).address;
  const server = new Turn({ listeningPort: 34780, listeningIps: [ip], relayIps: [ip], authMech: "long-term", credentials: { pass1: "word1" }, realm: "t", debugLevel: "OFF" }); server.start();
  await A.evaluate(() => localStorage.setItem("relayOnly", "1")); alerts.length = 0;
  await A.click("#chat-call"); await incoming(B); await B.click('#call [data-act="answer"]'); await sleep(6000); check("without a pass there's no way through", !/^\d/.test(await line(A)) && alerts.some(a => a.relay === true)); await A.click('#call [data-act="end"]').catch(() => {}); await over(A); await over(B);
  passes = [{ urls: [`turn:${ip}:34780?transport=udp`], username: "pass1", credential: "word1" }];
  await A.click("#chat-call"); await incoming(B); await B.click('#call [data-act="answer"]'); check("with one they talk", await talking(A) && await talking(B)); check("and hear each other", await heard(A) > 5 && await heard(B) > 5);
  check("the sound really goes through the relay", await A.evaluate(async () => { let ok = false; const st = await window.__pcs.at(-1).getStats(); st.forEach(s => { if (s.type === "candidate-pair" && s.nominated && s.state === "succeeded") ok ||= st.get(s.localCandidateId)?.candidateType === "relay"; }); return ok; }));
  await A.click('#call [data-act="cam"]'); check("video goes through it too, kept small", await seen(B) && await A.evaluate(() => { const s = window.__pcs.at(-1).getSenders().find(x => x.track?.kind === "video"); return s.getParameters().encodings[0].maxBitrate <= 160000; }));
  const n = alerts.filter(a => a.relay).length; await A.click('#call [data-act="end"]'); await over(A); await over(B); await A.click("#chat-call"); await incoming(B); await A.click('#call [data-act="end"]'); await over(A); await over(B); check("the pass is kept, not asked for every time", alerts.filter(a => a.relay).length === n);
  tight = true; await A.evaluate(() => { window.__skew = 2 * 3600e3; }); await A.click("#chat-call"); await sleep(700); await A.evaluate(() => { window.__skew = 0; }); await A.click('#call [data-act="end"]'); await over(A); await over(B); await A.click("#chat-call"); await incoming(B); await B.click('#call [data-act="answer"]'); await talking(A); await sleep(500); const relayAsked = alerts.filter(a => a.relay).length > n; await A.click('#call [data-act="cam"]'); await sleep(400); check("relay nearly used up: video is refused, voice goes on", relayAsked && (await camsOn(A)) === 0 && (await A.textContent("#toast")).includes("Video isn't available") && await heard(B) > 5, String(relayAsked)); await A.click('#call [data-act="end"]'); await over(A); await over(B); await A.evaluate(() => { window.__skew = 0; });
  await A.evaluate(() => localStorage.removeItem("relayOnly")); server.stop();
});
await run("10. nobody is there", async () => {
  await B.close(); await A.click("#chat-call"); await sleep(3000); check("keeps calling, not 'ringing'", (await line(A)) === "Calling"); await A.click('#call [data-act="end"]'); await over(A);
  await A.evaluate(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new Error("x")); }); const n = (await bubbles(A)).length; await A.click("#chat-call"); await over(A); await sleep(300); check("no microphone: says so, leaves nothing behind", (await A.textContent("#toast")).includes("microphone") && (await bubbles(A)).length === n);
});

await browser.close();
console.log("\n" + (errors.length ? "PAGE ERRORS:\n" + errors.join("\n") : "no page errors"));
console.log(`${passed} checks passed, ${fails.length} failed`);
if (fails.length || errors.length) { if (fails.length) console.log("FAILED:\n - " + fails.join("\n - ")); process.exit(1); }
console.log("CALLS PASSED"); process.exit(0); // the pretend relay would keep it open
