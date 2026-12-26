// Swiping a shape to open messages and hidden chats, with real touch events. Run: tests/run.sh swipe
import { createRequire } from "node:module";
import fs from "node:fs";
const require = createRequire(import.meta.url);
const { chromium } = require("/opt/npm-tools/node_modules/playwright");
const BASE = "http://127.0.0.1:8766/index.html";
const SHOTS = "/home/claude/veil-android/tests/shots"; fs.mkdirSync(SHOTS, { recursive: true });
const fails = [], errors = []; let passed = 0, section = "";
const check = (name, ok, extra = "") => { if (ok) passed++; else { fails.push(`${section} › ${name}${extra ? " (" + extra + ")" : ""}`); console.log("   ✗", name, extra); } };
async function run(name, fn) { section = name; console.log("▶", name); try { await fn(); } catch (e) { fails.push(`${name} › crashed: ${e.message.split("\n")[0]}`); console.log("   ✗ crashed:", e.message.split("\n")[0]); } }

const init = () => {
  const real = Date.now.bind(Date); window.__skew = 0; Date.now = () => real() + window.__skew;
  window.__native = { calls: [], crashed: 0 };
  window.VeilNative = new Proxy({}, { get: (_, fn) => (...a) => {
    window.__native.calls.push([fn, ...a]);
    if (fn === "crash") { window.__native.crashed++; return true; }
    return ({ version: "2.0.0", pushAvailable: false, takeOpen: "", notifyStatus: "on" })[fn] ?? true;
  } });
};
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
await ctx.addInitScript(init);
await ctx.route("https://notify.test/**", r => r.fulfill({ status: 200, contentType: "application/json", body: "{}", headers: { "Access-Control-Allow-Origin": "*" } }));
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
const N = "7415963", S = "321456987", M = "7418529", DEC = "2145698";
const cdp = new Map();
// One finger through the middles of these boxes of an element.
async function swipe(p, sel, seq, { size = 1, dx = 0, dy = 0, steps = 7 } = {}) {
  await p.bringToFront(); // touches only reach the page in front
  if (!cdp.has(p)) cdp.set(p, await ctx.newCDPSession(p));
  const s = cdp.get(p), b = await p.locator(sel).first().boundingBox();
  const pt = k => [b.x + b.width / 2 + dx + (((k - 1) % 3) - 1) * b.width / 3 * size, b.y + b.height / 2 + dy + (Math.floor((k - 1) / 3) - 1) * b.height / 3 * size];
  const T = (type, q) => s.send("Input.dispatchTouchEvent", { type, touchPoints: q ? [{ x: q[0], y: q[1] }] : [] });
  const ps = [...seq].map(pt); await T("touchStart", ps[0]);
  for (let i = 1; i < ps.length; i++) for (let j = 1; j <= steps; j++) { await T("touchMove", [ps[i - 1][0] + (ps[i][0] - ps[i - 1][0]) * j / steps, ps[i - 1][1] + (ps[i][1] - ps[i - 1][1]) * j / steps]); await sleep(6); }
  await T("touchEnd"); await sleep(900);
}
const key = async (p, d) => { for (const c of d) await p.click(`#sheet .key[data-k="${c}"]`); await sleep(350); };
const skew = (p, ms) => p.evaluate(ms => { window.__skew += ms; }, ms);
const back = async (p, n = 1) => { for (let i = 0; i < n; i++) await p.evaluate(() => window.veilBack()); await sleep(80); };
const toSudoku = async p => { await p.evaluate(() => { window.veilPause(); window.veilResume(); }); await sleep(150); if (await vis(p, '[data-a="resume"]')) await p.click('[data-a="resume"]'); };
const newGame = async p => { await p.click("#sd-new"); await p.click('[data-level="easy"]'); await p.waitForSelector(".sd-board"); };
const ways = async p => { await p.click("#btn-settings"); await p.click('#sheet [data-act="ways"]'); await p.waitForSelector("#page [data-ways]"); };
const msg = p => p.textContent("#dr-msg"), title = p => p.textContent("#dr-title");
const vault = p => p.evaluate(() => JSON.parse(localStorage.getItem(`mdb:data/users/${sessionStorage.getItem("mock:uid")}/vault`) || "{}"));
const lastSecure = p => p.evaluate(() => window.__native.calls.filter(c => c[0] === "setSecure").at(-1)?.[1]);
const inVault = p => vis(p, "#vault");
const lockV = async p => { await p.evaluate(() => document.querySelector("#vault-lock").click()); await sleep(200); };

const A = await open("aanya"); await signUp(A, "Aanya Rao", "aanya@example.com", "aanya-pass-1", "Mango-Lassi-42"); await setCode(A, "482916");
const B = await open("rohan"); await signUp(B, "Rohan Mehta", "rohan@example.com", "rohan-pass-1", "Chai&Rain-2026"); await setCode(B, "731942");
await A.click("#btn-new"); await A.fill("#add-email", "rohan@example.com"); await A.click("#add-go"); await A.click('#sheet [data-act="start"]');
await A.waitForSelector("#composer:not([hidden])"); await A.fill("#draft", "hello Rohan"); await A.click("#send"); await back(A);
await B.waitForSelector('#list .row:has-text("Aanya")', { timeout: 15000 });

await run("1. nothing changes until a swipe is set", async () => {
  await toSudoku(B); await newGame(B);
  await swipe(B, ".sd-board", N);
  check("swiping the board does nothing", await covered(B) && (await crashes(B)) === 0);
  await B.click(".sd-cell >> nth=40"); check("a tap still picks a square", await vis(B, ".sd-cell.sd-sel"));
  await back(B); await door(B, "731942"); check("the code opens messages", !(await covered(B)));
});

await run("2. drawing the swipe for messages", async () => {
  await ways(B);
  check("both logo ways, and the way back, are always on", (await B.locator("#page .wi em").allTextContents()).join() === "Always on,Always on,Always on");
  check("both swipes start off", (await B.locator('#page [aria-checked="true"]').count()) === 0);
  await B.click('#page [data-act="sw"]');
  check("asks for a shape", (await title(B)) === "Draw your swipe" && !(await vis(B, "#dr-next")) && !(await vis(B, "#dr-clear")));
  await swipe(B, "#dr-grid", "123"); check("too short", (await msg(B)).includes("at least 5 boxes"));
  await swipe(B, "#dr-grid", "12547"); check("has to reach every side", (await msg(B)).includes("Reach the top"));
  await swipe(B, "#dr-grid", "14789"); check("a plain L is refused", (await msg(B)).startsWith("Too easy") && !(await vis(B, "#dr-next")));
  await B.screenshot({ path: `${SHOTS}/swipe-easy.png` });
  await swipe(B, "#dr-grid", N); check("an N is fine", (await msg(B)).startsWith("7 boxes") && await vis(B, "#dr-next"));
  check("the boxes it goes through light up", (await B.locator("#dr-grid i.on").count()) === 7);
  await B.screenshot({ path: `${SHOTS}/swipe-draw.png` });
  await B.click("#dr-next"); check("asks again", (await title(B)) === "Draw it again");
  await swipe(B, "#dr-grid", S); check("a different one doesn't match", (await msg(B)).includes("didn't match"));
  await swipe(B, "#dr-grid", N); check("saved, back on Ways in", await vis(B, "#page [data-ways]") && (await B.getAttribute('#page [data-act="sw"]', "aria-checked")) === "true");
  await back(B); check("one Back closes the page", !(await vis(B, "#page"))); await ways(B);
  await back(B);
});

await run("3. swiping on the board", async () => {
  await toSudoku(B); await newGame(B);
  const before = await B.evaluate(() => document.querySelector(".sd-board").outerHTML);
  await swipe(B, ".sd-board", S);
  check("a wrong one does nothing: no crash, no change on the board", await covered(B) && (await crashes(B)) === 0 && before === await B.evaluate(() => document.querySelector(".sd-board").outerHTML));
  await B.click(".sd-cell >> nth=40"); check("playing goes on", await vis(B, ".sd-cell.sd-sel"));
  await swipe(B, ".sd-board", N); check("the right one opens messages", !(await covered(B)) && await vis(B, "#list .row"));
  await toSudoku(B); await swipe(B, ".sd-board", N, { size: .6, dx: 30, dy: -25 }); check("drawn smaller and off centre works too", !(await covered(B)));
  await toSudoku(B); await swipe(B, ".sd-board", N, { steps: 2 }); check("a very fast one works", !(await covered(B)));
  await toSudoku(B); await B.click("#sd-pause"); await sleep(100); await swipe(B, ".sd-board", N); check("not while paused", await covered(B)); await B.click('[data-a="resume"]');
  await swipe(B, ".sd-board", N); check("and again after resuming", !(await covered(B)));
});

await run("3b. swiping on Sudoku's home page", async () => {
  await toSudoku(B); await back(B); check("on the home page", await vis(B, ".sd-home"));
  await swipe(B, ".sd-home", S); check("a wrong one does nothing", await covered(B) && await vis(B, ".sd-home") && !(await vis(B, "#sd-sheet")) && (await crashes(B)) === 0);
  await swipe(B, ".sd-home", N); check("the right one opens messages", !(await covered(B)));
  await toSudoku(B); await swipe(B, ".sd-home", N, { size: .5, dy: 120 }); check("also small, over the buttons", !(await covered(B)));
  await toSudoku(B); await swipe(B, ".sd-home", N, { steps: 2 }); check("and fast", !(await covered(B)));
  await toSudoku(B); await swipe(B, ".sd-home", N, { steps: 16, dx: -6, dy: -4 }); check("and slowly", !(await covered(B)));
  await toSudoku(B); await B.tap("#sd-new"); check("a tap on a button still works", await vis(B, "#sd-sheet")); await swipe(B, ".sd-home", N); check("not under a menu", await covered(B)); await back(B);
  await door(B, "731942"); check("holding the logo still works", !(await covered(B)));
  await toSudoku(B); await B.click("#sd-continue"); await sleep(100);
});
await run("4. five wrong swipes pause swiping, never the code", async () => {
  await toSudoku(B);
  for (let i = 0; i < 5; i++) await swipe(B, ".sd-board", S, { steps: 3 });
  await swipe(B, ".sd-board", N); check("the right swipe is ignored now, without a word", await covered(B) && (await crashes(B)) === 0);
  await skew(B, 10 * 60000 + 5000); await swipe(B, ".sd-board", N); check("works again after 10 minutes", !(await covered(B)));
  await toSudoku(B); for (let i = 0; i < 5; i++) await swipe(B, ".sd-board", S, { steps: 3 });
  await back(B); await door(B, "731942"); check("the code opens at any time", !(await covered(B)));
});

await run("5. the swipe for hidden chats needs the PIN", async () => {
  await ways(B); await B.click('#page [data-act="swHid"]');
  check("no PIN yet: sets up hidden chats first", (await sheetH2(B)) === "Hidden chats");
  await B.click('#sheet [data-act="go"]'); await key(B, "4071"); await key(B, "4071"); await sleep(400);
  check("then offers a decoy", (await sheetH2(B)).includes("decoy")); await B.click('#sheet [data-act="set"]'); await key(B, "9264"); await key(B, "9264"); await sleep(400);
  await back(B, 2); await ways(B); await B.click('#page [data-act="swHid"]');
  check("asks for the PIN", (await sheetH2(B)) === "Enter PIN");
  await key(B, "1357"); await sleep(400); check("a wrong PIN opens the game, on top", await vis(B, "#ttt") && await B.evaluate(() => !!document.elementFromPoint(195, 400)?.closest("#ttt"))); await B.click("#ttt-x");
  await B.click('#page [data-act="swHid"]'); await key(B, "4071"); await sleep(400);
  check("the right one asks for a shape", (await title(B)) === "Swipe for hidden chats"); check("screenshots are blocked while it's drawn", (await lastSecure(B)) === true);
  await swipe(B, "#dr-grid", N); check("has to start sideways", (await msg(B)).includes("left or right"));
  await swipe(B, "#dr-grid", S); check("an S is fine", (await msg(B)).startsWith("9 boxes")); await B.screenshot({ path: `${SHOTS}/swipe-hidden-draw.png` });
  await B.click("#dr-next"); await swipe(B, "#dr-grid", S); await sleep(500);
  check("saved", (await B.getAttribute('#page [data-act="swHid"]', "aria-checked")) === "true"); check("and screenshots are allowed again", (await lastSecure(B)) === false);
  const v = await vault(B); check("what's stored is sealed", v.sw === true && Object.keys(v.swipes).sort().join() === "ct,iv");
  await sleep(4000); await B.screenshot({ path: `${SHOTS}/swipe-ways-on.png` }); await back(B);
});

await run("6. swiping across the chat list", async () => {
  await swipe(B, "#list", "1236547"); check("a wrong one does nothing", !(await inVault(B)) && await vis(B, "#list .row") && !(await vis(B, "#sheet")) && !(await vis(B, "#ttt")));
  await swipe(B, "#list", S); check("the right one opens hidden chats", await inVault(B)); check("and blocks screenshots", (await lastSecure(B)) === true);
  await lockV(B); await swipe(B, "#list", S, { size: .55, dy: -60 }); check("drawn small over the rows works too", await inVault(B));
  await toSudoku(B); check("leaving locks them", await covered(B)); if (await vis(B, "#sd-continue")) await B.click("#sd-continue"); await swipe(B, ".sd-board", S); check("the hidden shape doesn't open anything from Sudoku", await covered(B));
  await swipe(B, ".sd-board", N); check("messages open without hidden chats showing", !(await covered(B)) && !(await inVault(B)));
  await B.tap('#list .row:has-text("Aanya")'); await sleep(300); check("a tap still opens a chat", await vis(B, "#composer") || await vis(B, "#reqbar")); await back(B);
});

await run("7. scrolling still works", async () => {
  await B.evaluate(() => { const d = document.createElement("div"); d.id = "tall"; d.style.height = "2400px"; document.querySelector("#list").append(d); });
  await swipe(B, "#list", "852"); check("dragging up scrolls", await B.evaluate(() => document.querySelector("#list").scrollTop) > 100);
  const at = await B.evaluate(() => (document.querySelector("#list").scrollTop = 300, document.querySelector("#list").scrollTop));
  await swipe(B, "#list", S); check("the shape opens hidden chats without scrolling", await inVault(B) && at === await B.evaluate(() => document.querySelector("#list").scrollTop));
  await lockV(B); await B.evaluate(() => document.querySelector("#tall")?.remove());
});

await run("8. the decoy PIN has a swipe of its own", async () => {
  await ways(B); await B.click('#page [data-act="drawHid"]'); await key(B, "9264"); await sleep(400);
  await swipe(B, "#dr-grid", S); check("the real shape gets the same answer as an easy one", (await msg(B)).startsWith("Too easy"));
  await swipe(B, "#dr-grid", DEC); await B.click("#dr-next"); await swipe(B, "#dr-grid", DEC); await sleep(500); await back(B);
  await swipe(B, "#list", DEC); check("it opens the decoy space", await inVault(B)); await lockV(B);
  await swipe(B, "#list", S); check("the real shape still works", await inVault(B)); await lockV(B);
});

await run("9. five wrong swipes pause it here too", async () => {
  for (let i = 0; i < 5; i++) await swipe(B, "#list", M, { steps: 3 });
  await swipe(B, "#list", S); check("strokes that only scroll don't count as tries", await inVault(B)); await lockV(B);
  for (let i = 0; i < 5; i++) await swipe(B, "#list", "1236547", { steps: 3 });
  await swipe(B, "#list", S); check("the right one is ignored after five wrong ones", !(await inVault(B)));
  await B.fill("#search-pin", "4071"); await sleep(1200); check("the PIN still opens them", await inVault(B)); await lockV(B);
  await skew(B, 10 * 60000 + 5000); await sleep(1500); await swipe(B, "#list", S); check("works again after 10 minutes", await inVault(B)); await lockV(B);
});

await run("10. bigger text, reload, and turning both off", async () => {
  await B.reload(); await sleep(1500); check("opens as Sudoku", await covered(B)); await B.click("#sd-continue"); await B.waitForSelector(".sd-board");
  await swipe(B, ".sd-board", N); await B.waitForSelector("#list .row", { timeout: 10000 }); check("the swipe works after a restart", !(await covered(B)));
  await B.click("#btn-settings"); for (let i = 0; i < 4; i++) await B.click('#sheet [data-act="fontUp"]'); await B.click('#sheet [data-act="ways"]');
  await B.click('#page [data-act="draw"]'); const g = await B.evaluate(() => { const g = document.querySelector("#dr-grid").getBoundingClientRect(); return [g.left, g.right, g.width, innerWidth].map(Math.round); });
  check("the drawing area fits with the biggest text", g[2] > 150 && g[0] >= 0 && g[1] <= g[3], g.join());
  await swipe(B, "#dr-grid", M); check("a shape is read right with bigger text", (await msg(B)).startsWith("7 boxes"), await msg(B)); await B.screenshot({ path: `${SHOTS}/swipe-big.png` });
  await back(B); check("Back returns to Ways in", await vis(B, "#page [data-ways]"));
  await B.click('#page [data-act="sw"]'); check("board swipe off", (await B.getAttribute('#page [data-act="sw"]', "aria-checked")) === "false");
  await B.click('#page [data-act="swHid"]'); check("turning the hidden one off needs the PIN", (await sheetH2(B)) === "Enter PIN"); await key(B, "4071"); await sleep(600);
  check("hidden swipe off", (await B.getAttribute('#page [data-act="swHid"]', "aria-checked")) === "false"); await back(B);
  await swipe(B, "#list", S); check("list swipe no longer works", !(await inVault(B)));
  await toSudoku(B); await swipe(B, ".sd-board", N); check("board swipe no longer works", await covered(B));
});

await run("11. another profile has its own swipe", async () => {
  await B.click("#sd-back, [data-a='home']").catch(() => {}); await door(B, "731942"); await B.waitForSelector("#list .row");
  const who = async () => { await B.click("#btn-settings"); const n = await B.textContent("#sheet .who-card .nm"); await back(B); return n; };
  const opened = async () => { await B.waitForFunction(() => !document.getElementById("app").hidden && !document.body.classList.contains("covered"), null, { timeout: 20000 }); await sleep(600); };
  const board = async () => { await toSudoku(B); if (await vis(B, "#sd-continue")) await B.click("#sd-continue"); await B.waitForSelector(".sd-board"); };
  const make = async seq => { await ways(B); await B.click('#page [data-act="sw"]'); await swipe(B, "#dr-grid", seq); const m = await msg(B); if (await vis(B, "#dr-next")) { await B.click("#dr-next"); await swipe(B, "#dr-grid", seq); } await back(B, 2); return m; };
  await make(N);
  await B.click("#btn-settings"); await B.click('#sheet [data-act="profile"]'); await B.fill("#pf-name", "R. Kapoor"); await B.click('#page [data-act="next"]');
  await codeKeys(B, "284617"); await codeKeys(B, "284617"); await sleep(1500); await opened(); await back(B, 2);
  check("in the new profile, with no swipe yet", (await who()) === "R. Kapoor");
  check("a shape another profile uses is only called too easy", (await make(N)).startsWith("Too easy"));
  await make(DEC); await board();
  await swipe(B, ".sd-board", N); await opened(); check("the first swipe opens the first profile", (await who()) === "Rohan Mehta");
  await board(); await swipe(B, ".sd-board", DEC); await opened(); check("the second opens the second", (await who()) === "R. Kapoor");
});

await browser.close();
console.log("\n" + (errors.length ? "PAGE ERRORS:\n" + errors.join("\n") : "no page errors"));
console.log(`${passed} checks passed, ${fails.length} failed`);
if (fails.length || errors.length) { if (fails.length) console.log("FAILED:\n - " + fails.join("\n - ")); process.exit(1); }
console.log("SWIPE PASSED");
