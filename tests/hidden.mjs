// Hidden chats, decoy PIN, lock on minimize and the wrong-PIN game, tested hard.
// Three people: Aanya and Meera both chat with Rohan; all checks run on Rohan's phone.
// Soft checks: every failure is collected and printed at the end, so one run shows every bug.
import { createRequire } from "node:module";
import fs from "node:fs";
const require = createRequire(import.meta.url);
const { chromium } = require("/opt/npm-tools/node_modules/playwright");
const BASE = "http://127.0.0.1:8766/index.html";
const SHOTS = "/home/claude/veil-android/tests/shots"; fs.mkdirSync(SHOTS, { recursive: true });
const t0 = Date.now(); const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);
const errors = [], fails = []; let passed = 0, section = "";
const check = (name, ok, extra = "") => { if (ok) passed++; else { fails.push(`${section} › ${name}${extra ? " (" + extra + ")" : ""}`); console.log("   ✗", name, extra); } };
const sec = name => { section = name; log("▶", name); };
let L, V, m, g, t, ok, q, sc, end, firstUntil;
async function run(name, fn) { sec(name); try { await home(B); await fn(); } catch (e) { fails.push(`${name} › crashed: ${e.message.split("\n")[0]}`); console.log("   ✗ crashed:", e.message.split("\n")[0]); await home(B).catch(() => {}); } }

// Android bridge stand-in, plus a clock we can push forward (lockouts, auto-lock, search limits).
const init = () => {
  const real = Date.now.bind(Date); window.__skew = 0; Date.now = () => real() + window.__skew;
  window.__native = { secure: [], blank: [], quiet: [], unseen: [], muted: [] };
  window.VeilNative = { share: () => true, setSecure: b => { window.__native.secure.push(b); return true; }, setBlankRecents: b => { window.__native.blank.push(b); return true; }, openUrl: () => true, copy: () => true,
    version: () => "1.0.7", setBadge: () => true, pushAvailable: () => true, pushToken: () => "fcm-" + sessionStorage.getItem("mock:uid"),
    notifyStatus: () => "on", askNotify: () => "on", openNotifySettings: () => true, setQuiet: j => { window.__native.quiet.push(JSON.parse(j)); return true; }, setUnseen: j => { window.__native.unseen.push(JSON.parse(j)); return true; }, setMuted: j => { window.__native.muted.push(JSON.parse(j)); return true; },
    setNotifyName: () => true, clearNotifications: () => true, takeOpen: () => "", crash: () => { window.__native.crashed = (window.__native.crashed || 0) + 1; return true; }, keepScreenOn: () => true };
};
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
await ctx.addInitScript(init);
await ctx.route("https://notify.test/**", r => r.fulfill({ status: 200, contentType: "application/json", body: "{}", headers: { "Access-Control-Allow-Origin": "*" } }));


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
async function signUp(p, name, email, pass, code) {
  await p.waitForSelector("#welcome:not([hidden])"); await p.click("#go-create"); await p.waitForTimeout(150);
  await p.fill("#auth-name", name); await p.fill("#auth-email", email); await p.fill("#auth-pass", pass); await p.click("#auth-go");
  await p.waitForSelector("#verify:not([hidden])", { timeout: 25000 }).catch(async e => { console.log("sign-up stuck:", await p.evaluate(() => [...document.querySelectorAll("[id$=err], #auth-go")].map(x => x.id + ":" + x.textContent).join(" | "))); throw e; }); await p.evaluate(e => window.__mockVerify(e), email); await p.click("#verify-done");
  await p.waitForSelector("#create:not([hidden])"); await p.waitForTimeout(150); /* the app moves the cursor once, 60 ms in */ await p.fill("#passcode-new", code); await p.fill("#passcode-confirm", code); await p.click("#create-go");
  await p.waitForSelector("#app:not([hidden])", { timeout: 30000 }).catch(async e => { console.log("stuck on:", await p.evaluate(() => [...document.querySelectorAll("body > *")].filter(e => !e.hidden && e.id).map(e => e.id + ":" + e.innerText.slice(0, 900)).join(" | "))); throw e; });
  await setCode(p, { aanya: "482916", rohan: "731942", meera: "593817" }[email.split("@")[0]]);
  await p.waitForTimeout(1800); if (await p.isVisible("#sheet")) await p.evaluate(() => window.veilBack()); // notification prompt
}
async function addAndSend(p, email, text) {
  await p.click("#btn-new"); await p.fill("#add-email", email); await p.click("#add-go"); await p.click('#sheet [data-act="start"]');
  await p.waitForSelector("#composer:not([hidden])", { timeout: 10000 }); await p.fill("#draft", text); await p.click("#send");
  await p.evaluate(() => window.veilBack());
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const skew = (p, ms) => p.evaluate(ms => { window.__skew += ms; }, ms);
const key = async (p, d) => { for (const c of d) await p.click(`#sheet .key[data-k="${c}"]`); await p.waitForTimeout(250); };
const holdLogo = async p => { await p.dispatchEvent("#brand", "pointerdown"); await p.waitForTimeout(750); await p.dispatchEvent("#brand", "pointerup"); await p.waitForSelector("#sheet .keys", { timeout: 3000 }); };
const search = async (p, v) => { await p.fill("#search-pin", ""); await p.fill("#search-pin", v); await p.waitForTimeout(900); };
const vis = (p, s) => p.isVisible(s);
const lockV = p => p.evaluate(() => document.querySelector("#vault-lock").click());
const names = (p, s = "#list") => p.$$eval(`${s} .row .nm`, els => els.map(e => e.textContent.trim()));
const has = (arr, n) => arr.some(x => x.includes(n));
const bodyText = p => p.evaluate(() => document.body.innerText);
const domText = (p, s) => p.evaluate(s => document.querySelector(s)?.textContent || "", s);
const lastSecure = p => p.evaluate(() => window.__native.secure.at(-1));
const lastBlank = p => p.evaluate(() => window.__native.blank.at(-1));
const sheetH2 = p => p.evaluate(() => document.querySelector("#sheet:not([hidden]) h2")?.textContent || "");
const pm = p => p.evaluate(() => document.querySelector("#sheet #pm")?.textContent || "");
const marks = p => p.evaluate(() => ({ x: document.querySelectorAll("#ttt-board .mx").length, o: document.querySelectorAll("#ttt-board .mo").length }));
const guard = p => p.evaluate(() => { const v = localStorage.getItem(`mdb:data/users/${sessionStorage.getItem("mock:uid")}/guard`); return v ? JSON.parse(v) : {}; });
const now = p => p.evaluate(() => Date.now());
async function home(p) {
  await unlock(p);
  await p.evaluate(() => { for (let i = 0; i < 8; i++) if (!window.veilBack()) break; });
  await p.fill("#search-pin", ""); await p.evaluate(() => document.querySelector("#search-pin").dispatchEvent(new Event("input")));
  await p.waitForTimeout(200);
}
async function openSettingsVault(p) { await home(p); await p.click("#btn-settings"); await p.click('#sheet [data-act="vault"]'); await p.waitForTimeout(200); }
async function rowMenu(p, who, list = "#list") { await p.click(`${list} .row:has-text("${who}")`, { button: "right" }); await p.waitForSelector("#sheet .acts-list"); }

// ───────────────────────────── setup: three people ─────────────────────────────
const A = await open("aanya"); await signUp(A, "Aanya Rao", "aanya@example.com", "aanya-pass-1", "Mango-Lassi-42");
const B = await open("rohan"); await signUp(B, "Rohan Mehta", "rohan@example.com", "rohan-pass-1", "Chai&Rain-2026");
const C = await open("meera"); await signUp(C, "Meera Iyer", "meera@example.com", "meera-pass-1", "Filter-Kaapi-77");
await addAndSend(A, "rohan@example.com", "secret-alpha from Aanya");
await addAndSend(C, "rohan@example.com", "hi from Meera");
for (const who of ["Aanya", "Meera"]) {
  await B.waitForSelector(`#list .row:has-text("${who}")`, { timeout: 15000 });
  await B.click(`#list .row:has-text("${who}")`); await B.click("#req-add"); await B.waitForSelector("#reqbar", { state: "hidden" });
  await B.evaluate(() => window.veilBack());
}
const AID = await A.evaluate(() => sessionStorage.getItem("mock:uid")), CID = await C.evaluate(() => sessionStorage.getItem("mock:uid"));
log("setup: Rohan has chats with Aanya and Meera");
B.setDefaultTimeout(8000);

// ───────────────────────────── 1. choosing PINs ─────────────────────────────
const quietNow = () => B.evaluate(() => window.__native.quiet.at(-1) || []), unseenNow = () => B.evaluate(() => window.__native.unseen.at(-1) || []);
await run("1. set up hidden chats from Settings", async () => {
await openSettingsVault(B);
check("setup screen explains the feature", (await sheetH2(B)).includes("Hidden chats") && await vis(B, '#sheet [data-act="go"]'));
await B.click('#sheet [data-act="go"]');
await key(B, "1234"); check("easy PIN 1234 refused", (await pm(B)).includes("less obvious"));
await key(B, "1111"); check("easy PIN 1111 refused", (await pm(B)).includes("less obvious"));
await key(B, "1357"); check("asks to repeat the PIN", (await sheetH2(B)).includes("again"));
await key(B, "1358"); check("mismatch refused", (await pm(B)).includes("didn't match"));
await key(B, "1357"); check("decoy offered after PIN set", (await sheetH2(B)).includes("decoy"));
await B.click('#sheet [data-act="set"]');
await key(B, "1357"); check("decoy can't equal the real PIN", (await pm(B)).includes("less obvious"));
await key(B, "2468"); await key(B, "2468");
check("ready screen shown", (await sheetH2(B)).includes("ready"));
await home(B);

// ───────────────────────────── 2. hiding a chat ─────────────────────────────
});
await run("2. hide Aanya's chat", async () => {
await rowMenu(B, "Aanya"); await B.click('#sheet [data-act="hide"]');
await key(B, "9999");
check("wrong PIN while hiding shows an error (owner's own action, no game)", (await pm(B)).includes("Wrong PIN") && !(await vis(B, "#ttt")));
await key(B, "1357"); await B.waitForTimeout(500);
L = await names(B);
check("Aanya gone from the chat list", !has(L, "Aanya"), L.join(","));
check("Meera still in the list", has(L, "Meera"));
check("hidden chat is not silent: it alerts like any other", !(await quietNow()).includes(AID));
check("the phone alerts even while Messages is open, as nothing on screen would show it", (await unseenNow()).includes(AID));
await B.click("#btn-new"); await B.waitForSelector("#ppl");
check("hidden chat not offered in New chat", !(await domText(B, "#ppl")).includes("Aanya"));
await home(B);
await B.fill("#search-pin", "Aan"); await B.waitForTimeout(300);
check("searching her name finds nothing", !has(await names(B), "Aanya"));
await home(B);

// ───────────────────────────── 3. real PIN + messaging inside ─────────────────────────────
});
await run("3. real PIN in search, chat inside, lock", async () => {
await search(B, "1357");
check("vault opens", await vis(B, "#vault"));
check("search box cleared after opening", (await B.inputValue("#search-pin")) === "");
V = await names(B, "#vault-list");
check("vault shows Aanya only", has(V, "Aanya") && !has(V, "Meera"), V.join(","));
check("intruder alert shows the 1 wrong PIN", (await domText(B, "#vault-alert")).includes("1 failed attempt"));
check("screenshots blocked while open", (await lastSecure(B)) === true);
await B.click('#vault-list .row:has-text("Aanya")'); await B.waitForSelector("#chat-top:not([hidden])");
check("hidden-chat badge in the chat header", await B.isVisible("#chat-name .vbadge"));
await B.fill("#draft", "secret-bravo from Rohan"); await B.click("#send");
await A.click('#list .row:has-text("Rohan")');
await A.waitForFunction(() => document.querySelector("#msgs").textContent.includes("secret-bravo"), null, { timeout: 15000 }).then(() => check("Aanya receives a message sent from the hidden chat", true), () => check("Aanya receives a message sent from the hidden chat", false));
await A.fill("#draft", "secret-charlie from Aanya"); await A.click("#send");
await B.waitForFunction(() => document.querySelector("#msgs").textContent.includes("secret-charlie"), null, { timeout: 15000 }).then(() => check("reply arrives inside the hidden chat", true), () => check("reply arrives inside the hidden chat", false));
await B.click("#chat-back"); await lockV(B); await B.waitForTimeout(300);
check("vault closed", !(await vis(B, "#vault")));
check("normal chats can be screenshotted", (await lastSecure(B)) === false);
check("recent-apps card is blank for messages", (await lastBlank(B)) === true);
check("no hidden text left anywhere on screen", !/Aanya|secret-/.test(await bodyText(B)));
check("hidden messages wiped from the page after locking", !(await domText(B, "#msgs")).includes("secret-"));

// ───────────────────────────── 4. new message while hidden ─────────────────────────────
});
await run("4. new message to a hidden chat shows nothing inside the app", async () => {
await A.fill("#draft", "secret-delta from Aanya"); await A.click("#send");
await B.waitForTimeout(2500);
check("no pop-up naming Aanya", !(await domText(B, "#toast")).includes("Aanya"));
check("app title has no unread count", (await B.title()) === "Sudoku", await B.title());
check("still not in the list", !has(await names(B), "Aanya"));
await search(B, "1357");
check("no phone alert while that space is open, the badge shows it", !(await unseenNow()).includes(AID));
check("unread badge shows inside the vault", await B.isVisible('#vault-list .row:has-text("Aanya") .badge'));
await lockV(B);

// ───────────────────────────── 5–7. lock leaves nothing behind ─────────────────────────────
});
await run("5. minimize with a message menu open in a hidden chat", async () => {
await search(B, "1357"); await B.click('#vault-list .row:has-text("Aanya")'); await B.waitForSelector("#chat-top:not([hidden])");
await B.click("#msgs .b.them", { button: "right" }); await B.waitForSelector("#sheet .acts-list");
await B.evaluate(() => window.veilPause());
check("vault locked", !(await vis(B, "#vault")));
check("hidden chat closed", !(await vis(B, "#chat-top")));
check("message menu closed", !(await vis(B, "#sheet")));
check("screenshots still blocked while away", (await lastSecure(B)) === true);
await B.evaluate(() => window.veilResume()); await unlock(B);
check("normal chats can be screenshotted after coming back", (await lastSecure(B)) === false);
check("recent-apps card still blank after coming back", (await lastBlank(B)) === true);
check("nothing hidden visible after coming back", !/Aanya|secret-/.test(await bodyText(B)));

});
await run("6. minimize with the chat menu open in a hidden chat", async () => {
await search(B, "1357"); await B.click('#vault-list .row:has-text("Aanya")'); await B.click("#chat-more"); await B.waitForSelector("#sheet .acts-list");
await B.evaluate(() => window.veilPause()); await B.evaluate(() => window.veilResume()); await unlock(B);
check("chat menu closed", !(await vis(B, "#sheet")));
check("nothing hidden visible", !/Aanya|secret-/.test(await bodyText(B)));

});
await run("7. auto-lock after 90s idle with a menu open", async () => {
await search(B, "1357"); await B.click('#vault-list .row:has-text("Aanya")'); await B.click("#chat-more"); await B.waitForSelector("#sheet .acts-list");
await skew(B, 95000); await B.waitForTimeout(5600);
check("vault auto-locked", !(await vis(B, "#vault")));
check("menu closed with it", !(await vis(B, "#sheet")));
check("nothing hidden visible", !/Aanya|secret-/.test(await bodyText(B)));
await home(B);

});
await run("8. minimize closes everything PIN-related", async () => {
await holdLogo(B); await B.evaluate(() => { window.veilPause(); window.veilResume(); }); await unlock(B);
check("PIN pad closed", !(await vis(B, "#sheet")));
await B.fill("#search-pin", "13"); await B.evaluate(() => { window.veilPause(); window.veilResume(); }); await unlock(B);
check("half-typed PIN cleared from search", (await B.inputValue("#search-pin")) === "");
await holdLogo(B); await key(B, "0000"); check("wrong PIN opened the game", await vis(B, "#ttt"));
await B.evaluate(() => { window.veilPause(); window.veilResume(); }); await unlock(B);
check("game closed", !(await vis(B, "#ttt")));
await search(B, "2468"); await B.evaluate(() => { window.veilPause(); window.veilResume(); }); await unlock(B);
check("decoy space locked", !(await vis(B, "#vault")));

// ───────────────────────────── 9–11. decoy PIN ─────────────────────────────
});
await run("9. decoy PIN opens an empty space", async () => {
await search(B, "2468");
check("decoy opens the hidden space", await vis(B, "#vault"));
check("it's empty", (await domText(B, "#vault-list")).includes("Nothing hidden"));
check("no real hidden chat anywhere", !/Aanya|secret-/.test(await bodyText(B)));
check("no intruder alert in the decoy", (await domText(B, "#vault-alert")).trim() === "");
check("screenshots blocked like the real one", (await lastSecure(B)) === true);
await lockV(B);
await holdLogo(B); await key(B, "2468");
check("decoy works from the logo too", await vis(B, "#vault") && !(await vis(B, "#ttt")));
await lockV(B);

});
await run("10. decoy PIN can hide chats into its own space", async () => {
await rowMenu(B, "Meera"); await B.click('#sheet [data-act="hide"]'); await key(B, "2468"); await B.waitForTimeout(500);
check("decoy PIN accepted when hiding a chat (no 'Wrong PIN' giveaway)", !(await pm(B)).includes("Wrong") && !(await vis(B, "#sheet .keys")));
check("Meera gone from the list", !has(await names(B), "Meera"));
await search(B, "2468"); V = await names(B, "#vault-list");
check("decoy space shows Meera, not Aanya", has(V, "Meera") && !has(V, "Aanya"), V.join(","));
await lockV(B);
await search(B, "1357"); V = await names(B, "#vault-list");
check("real space shows Aanya, not Meera", has(V, "Aanya") && !has(V, "Meera"), V.join(","));
await lockV(B);
check("neither hidden chat is silent", !(await quietNow()).some(x => x === AID || x === CID));
q = await unseenNow(); check("both alert while locked", q.includes(AID) && q.includes(CID));
await search(B, "2468"); q = await unseenNow(); check("with the decoy open, the real one still alerts", q.includes(AID) && !q.includes(CID)); await lockV(B);
await search(B, "2468"); await rowMenu(B, "Meera", "#vault-list"); await B.click('#sheet [data-act="unhide"]'); await B.waitForTimeout(500);
await lockV(B);
check("unhide from the decoy space brings Meera back", has(await names(B), "Meera"));

});
await run("11. decoy PIN in Settings › Hidden chats", async () => {
await openSettingsVault(B); await key(B, "2468");
check("decoy PIN shows the same menu, not a game", (await sheetH2(B)).includes("Hidden chats") && !(await vis(B, "#ttt")));
check("menu looks the same as the real one", await vis(B, '#sheet [data-act="change"]') && await vis(B, '#sheet [data-act="decoy"]') && await vis(B, '#sheet [data-act="off"]'));
await B.click('#sheet [data-act="open"]');
check("'Open hidden chats' opens the empty decoy space", await vis(B, "#vault") && (await domText(B, "#vault-list")).includes("Nothing hidden"));
await lockV(B);
await openSettingsVault(B); await key(B, "1357"); await B.click('#sheet [data-act="open"]');
check("real PIN in Settings opens the real space", has(await names(B, "#vault-list"), "Aanya"));
await lockV(B);

// ───────────────────────────── 12. wrong PIN game ─────────────────────────────
});
await run("12. wrong PIN shows Tic-Tac-Toe", async () => {
await holdLogo(B); check("pad says only 'Enter PIN'", (await sheetH2(B)) === "Enter PIN");
check("no 'Forgot?' on the logo pad (it would give the feature away)", !(await vis(B, '#sheet [data-act="forgot"]')));
await key(B, "5555");
check("game opens", await vis(B, "#ttt"));
check("PIN pad gone", !(await vis(B, "#sheet")));
check("it's your turn first", (await domText(B, "#ttt-msg")).includes("Your turn"));
await B.click('#ttt-board .cell[data-i="4"]'); await B.click("#ttt-new"); await B.waitForTimeout(1100);
m = await marks(B);
check("'New game' while the phone is thinking doesn't leave stray moves", m.x === 0 && m.o <= 1, JSON.stringify(m));
await B.click("#ttt-new"); await B.waitForTimeout(700);
// play to the end, always taking the first free square
for (let i = 0; i < 6 && !(await B.evaluate(() => /win|draw/i.test(document.querySelector("#ttt-msg").textContent))); i++) {
  await B.waitForFunction(() => !document.querySelector("#ttt-msg").textContent.includes("thinking"), null, { timeout: 3000 });
  if (/win|draw/i.test(await domText(B, "#ttt-msg"))) break;
  await B.click("#ttt-board .cell:not([disabled])"); await B.waitForTimeout(650);
}
end = await domText(B, "#ttt-msg");
check("a full game ends with a result", /You win|Phone wins|draw/.test(end), end);
sc = await B.evaluate(() => ["#ttt-you", "#ttt-draw", "#ttt-ai"].map(s => +document.querySelector(s).textContent).reduce((a, b) => a + b, 0));
check("scoreboard counts the result", sc >= 1, String(sc));
check("finished board can't be played", (await B.$$("#ttt-board .cell:not([disabled])")).length === 0);
await B.screenshot({ path: `${SHOTS}/h12-game-over.png` });
check("back button closes the game", (await B.evaluate(() => window.veilBack())) === true && !(await vis(B, "#ttt")));
await search(B, "5555");
check("wrong PIN in search stays silent (no game, no vault)", !(await vis(B, "#ttt")) && !(await vis(B, "#vault")));
await home(B);

// ───────────────────────────── 13. lockout ─────────────────────────────
});
await run("13. five wrong PINs, then a lockout that stays hidden", async () => {
await holdLogo(B); await key(B, "1357"); await lockV(B); // fresh start: guard reset
for (const w of ["1111", "2222", "3333", "4444", "5555"]) { await holdLogo(B); await key(B, w); check(`wrong ${w} opens the game`, await vis(B, "#ttt")); await B.evaluate(() => window.veilBack()); }
g = await guard(B), t = await now(B);
check("lockout started (~30s)", g.until > t + 20000 && g.until < t + 40000, `${Math.round((g.until - t) / 1000)}s`);
firstUntil = g.until;
await holdLogo(B); check("no countdown shown on the logo pad", !(await pm(B)).includes("Too many"));
await key(B, "1357");
check("real PIN during lockout still shows the game (no hint of a lockout)", await vis(B, "#ttt") && !(await vis(B, "#vault")));
await B.evaluate(() => window.veilBack());
await holdLogo(B); await key(B, "1357"); await B.evaluate(() => window.veilBack());
g = await guard(B);
check("trying during the lockout doesn't make it longer", g.until <= firstUntil + 1000, `+${Math.round((g.until - firstUntil) / 1000)}s`);
await search(B, "1357");
check("search also respects the lockout", !(await vis(B, "#vault")));
await home(B);
await skew(B, 32000);
await holdLogo(B); await key(B, "1357");
check("after the lockout the real PIN works", await vis(B, "#vault"));
check("intruder alert counts every try", /7 failed attempts/.test(await domText(B, "#vault-alert")), await domText(B, "#vault-alert"));
await lockV(B);
await holdLogo(B); await key(B, "8888"); await B.evaluate(() => window.veilBack());
await holdLogo(B); await key(B, "1357");
check("opening resets the counter (one typo later doesn't lock you out)", await vis(B, "#vault"));
await lockV(B);

// ───────────────────────────── 14. search limits ─────────────────────────────
});
await run("14. search PIN: owner can reopen often; guessing is limited", async () => {
ok = 0;
for (let i = 0; i < 7; i++) { await search(B, "1357"); if (await vis(B, "#vault")) { ok++; await lockV(B); } }
check("real PIN in search works every time (7 opens in a row)", ok === 7, `${ok}/7`);
for (const w of ["1112", "1113", "1114", "1115", "1116"]) await search(B, w);
await search(B, "1357");
check("after 5 wrong search guesses, search goes quiet for a while", !(await vis(B, "#vault")));
await B.reload(); await B.waitForSelector("#sudoku:not([hidden])", { timeout: 20000 }); await B.waitForTimeout(1500); await unlock(B); await B.waitForSelector("#app:not([hidden])", { timeout: 20000 }); await B.waitForTimeout(1500); await home(B);
check("hidden chats still hidden after restarting the app", !has(await names(B), "Aanya") && has(await names(B), "Meera"));
await search(B, "1357");
check("restarting the app doesn't reset the search limit", !(await vis(B, "#vault")));
await skew(B, 20 * 60000); await search(B, "1357");
check("search works again after 10 minutes", await vis(B, "#vault"));
if (await vis(B, "#vault")) await lockV(B);
await holdLogo(B); await key(B, "1357");
check("logo PIN works after a restart", await vis(B, "#vault"));
await lockV(B);

// ───────────────────────────── 15. forgot PIN ─────────────────────────────
});
await run("15. forgot PIN from Settings", async () => {
for (const w of ["1111", "2222", "3333", "4444", "5555"]) { await holdLogo(B); await key(B, w); await B.evaluate(() => window.veilBack()); }
await openSettingsVault(B);
check("'Forgot?' is on the Settings PIN pad", await vis(B, '#sheet [data-act="forgot"]'));
await B.click('#sheet [data-act="forgot"]');
await B.fill("#passcode-fp", "wrong-passcode"); await B.click("#fp-form button"); await B.waitForTimeout(2500);
check("wrong passcode refused", (await domText(B, "#fp-err")).includes("doesn't match"));
await B.fill("#passcode-fp", "Chai&Rain-2026"); await B.click("#fp-form button");
await B.waitForFunction(() => document.querySelector("#sheet h2")?.textContent.includes("new PIN"), null, { timeout: 15000 });
await key(B, "2580"); await key(B, "2580"); await B.waitForTimeout(600);
check("new PIN saved", (await domText(B, "#toast")).includes("New PIN"));
await home(B); await skew(B, 20 * 60000);
await search(B, "1357"); check("old PIN no longer works", !(await vis(B, "#vault")));
await search(B, "2468"); check("old decoy PIN no longer works", !(await vis(B, "#vault")));
await holdLogo(B); await key(B, "9998"); await B.evaluate(() => window.veilBack());
await holdLogo(B); await key(B, "2580");
check("new PIN opens hidden chats right away, even after a typo (lockout cleared)", await vis(B, "#vault"));
check("Aanya still hidden in there", has(await names(B, "#vault-list"), "Aanya"));
await lockV(B);

// ───────────────────────────── 16. game switch ─────────────────────────────
});
await run("16. 'Wrong PIN opens a game' can be switched off", async () => {
await openSettingsVault(B); await key(B, "2580");
check("switch is in the menu, on by default", (await domText(B, '#sheet [data-act="game"]')).includes("On"));
await B.click('#sheet [data-act="game"]');
check("switch turns off", (await domText(B, '#sheet [data-act="game"]')).includes("Off"));
await home(B); await holdLogo(B);
check("with the game off, the logo pad shows 'Forgot?'", await vis(B, '#sheet [data-act="forgot"]'));
await key(B, "7777");
check("wrong PIN shows an error instead", (await pm(B)).includes("Wrong PIN") && !(await vis(B, "#ttt")));
await home(B); await openSettingsVault(B); await key(B, "2580"); await B.click('#sheet [data-act="game"]');
check("switch back on", (await domText(B, '#sheet [data-act="game"]')).includes("On"));
await home(B);

// ───────────────────────────── 17. change PIN ─────────────────────────────
});
await run("17. decoy PIN and change PIN", async () => {
await openSettingsVault(B); await key(B, "2580"); await B.click('#sheet [data-act="decoy"]'); await B.click('#sheet [data-act="set"]');
await key(B, "3690"); await key(B, "3690"); await B.waitForTimeout(300); await home(B);
await search(B, "3690"); check("new decoy PIN works", await vis(B, "#vault") && (await domText(B, "#vault-list")).includes("Nothing hidden"));
await lockV(B);
await rowMenu(B, "Meera"); await B.click('#sheet [data-act="hide"]'); await key(B, "3690"); await B.waitForTimeout(400);
check("Meera hidden in the decoy space", !has(await names(B), "Meera"));
await openSettingsVault(B); await key(B, "3690"); await B.click('#sheet [data-act="change"]');
await key(B, "2580"); check("decoy menu won't let you pick the real PIN", (await pm(B)).includes("less obvious"));
await key(B, "1470"); await key(B, "1470"); await B.waitForTimeout(400); await home(B);
await search(B, "1470"); check("decoy PIN changed from the decoy menu", await vis(B, "#vault") && has(await names(B, "#vault-list"), "Meera"));
await lockV(B);
await search(B, "2580"); check("real PIN untouched by the decoy menu", has(await names(B, "#vault-list"), "Aanya"));
await lockV(B);
await openSettingsVault(B); await key(B, "2580"); await B.click('#sheet [data-act="change"]');
await key(B, "8520"); await key(B, "8520"); await B.waitForTimeout(500);
check("toast reminds to set the decoy again", (await domText(B, "#toast")).includes("decoy"));
await home(B);
check("decoy chats come back to the list when the real PIN changes", has(await names(B), "Meera"));
await search(B, "1470"); check("old decoy PIN stops working", !(await vis(B, "#vault")));
await search(B, "8520"); check("new real PIN works", has(await names(B, "#vault-list"), "Aanya"));
await lockV(B);

// ───────────────────────────── 18. turn off ─────────────────────────────
});
await run("18. turn off hidden chats", async () => {
await openSettingsVault(B); await key(B, "8520"); await B.click('#sheet [data-act="off"]'); await B.waitForTimeout(600);
L = await names(B);
check("all chats back in the list", has(L, "Aanya") && has(L, "Meera"), L.join(","));
check("nothing left on either list", !(await quietNow()).includes(AID) && (await unseenNow()).length === 0);
await openSettingsVault(B);
check("Settings shows the setup screen again", await vis(B, '#sheet [data-act="go"]'));
await home(B); await search(B, "8520");
check("old PIN does nothing", !(await vis(B, "#vault")));
await home(B);

});
await browser.close();
console.log("\n" + (errors.length ? "PAGE ERRORS:\n" + errors.join("\n") : "no page errors"));
console.log(`${passed} checks passed, ${fails.length} failed`);
if (fails.length) { console.log("FAILED:\n - " + fails.join("\n - ")); process.exit(1); }
log("HIDDEN CHATS SUITE PASSED");
