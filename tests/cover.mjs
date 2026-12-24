// Sudoku over the messenger: first-run code, the search-bar door, crash, lockout, and the messenger
// staying silent behind Sudoku. Run: node tests/cover.mjs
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
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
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

const A = await open("aanya");

await run("6a. no code, no cover", async () => {
  check("first run opens the messenger's own welcome", await vis(A, "#welcome") && !(await covered(A)));
  await A.evaluate(() => { window.veilPause(); window.veilResume(); });
  check("leaving during sign-up doesn't switch to Sudoku before a code exists", await vis(A, "#welcome") && !(await covered(A)));
});

await run("6b. choosing the secret code", async () => {
  await signUp(A, "Aanya Rao", "aanya@example.com", "aanya-pass-1", "Mango-Lassi-42");
  await A.waitForSelector("#setcode:not([hidden])", { timeout: 10000 });
  check("asks for a code right after sign-up", (await A.textContent("#sc-title")).includes("secret code"));
  await codeKeys(A, "123456");
  check("easy code refused", (await A.textContent("#sc-msg")).includes("less obvious"));
  await codeKeys(A, "482916");
  check("asks to repeat it", (await A.textContent("#sc-title")).includes("again"));
  await codeKeys(A, "482917");
  check("mismatch refused", (await A.textContent("#sc-msg")).includes("didn't match"));
  await codeKeys(A, "482916"); await codeKeys(A, "482916");
  await A.waitForFunction(() => document.querySelector("#sheet:not([hidden]) h2")?.textContent.includes("all set"));
  check("explains how to get back", (await A.textContent("#sheet")).includes("press and hold"));
  await A.screenshot({ path: `${SHOTS}/cv-setcode-done.png` });
  await A.click('#sheet [data-act="stay"]');
  check("stays in the messenger", await vis(A, "#app") && !(await covered(A)));
});

const B = await open("rohan");
await signUp(B, "Rohan Mehta", "rohan@example.com", "rohan-pass-1", "Chai&Rain-2026");
await setCode(B, "731942");
await A.click("#btn-new"); await A.fill("#add-email", "rohan@example.com"); await A.click("#add-go"); await A.click('#sheet [data-act="start"]');
await A.waitForSelector("#composer:not([hidden])", { timeout: 10000 }); await A.fill("#draft", "hello from Aanya"); await A.click("#send");
await B.waitForSelector('#list .row:has-text("Aanya")', { timeout: 15000 });
await B.click('#list .row:has-text("Aanya")'); await B.click("#req-add"); await B.waitForSelector("#reqbar", { state: "hidden" });
await B.evaluate(() => window.veilBack());
const AID = await A.evaluate(() => sessionStorage.getItem("mock:uid"));

await run("6c. leaving the app shows Sudoku", async () => {
  await B.evaluate(() => { window.veilPause(); window.veilResume(); });
  check("Sudoku covers the messenger", await covered(B));
  check("page title is Sudoku", (await B.title()) === "Sudoku");
  const txt = await B.evaluate(() => document.body.innerText);
  check("nothing of the messenger is readable", !/Aanya|Messages|Veil/.test(txt), txt.slice(0, 80));
});

const lastCovered = p => p.evaluate(() => window.__native.calls.filter(c => c[0] === "setCovered").pop()?.[1]);
await run("6c2. the phone is told when Sudoku is on top, so it sends the alert itself", async () => {
  check("covered", await covered(B) && (await lastCovered(B)) === true);
});

await run("6d. messages stay silent behind Sudoku", async () => {
  const before = await B.textContent("#toast");
  await B.evaluate(() => { document.getElementById("toast").textContent = ""; });
  await A.fill("#draft", "secret-zeta"); await A.click("#send");
  await B.waitForTimeout(2500);
  check("no toast naming the sender", !(await B.textContent("#toast")).includes("Aanya"), `left over from before: "${before}"`);
  check("title stays Sudoku", (await B.title()) === "Sudoku");
  check("still covered", await covered(B));
  check("a notification tap can't open a chat", (await B.evaluate(id => window.veilOpenChat(id), AID)) === false && await covered(B));
});

await run("6e. the door", async () => {
  await B.click("#sd-logo"); await B.waitForTimeout(300);
  check("a short tap on the logo does nothing", !(await vis(B, "#sd-q")));
  await holdLogo(B);
  check("holding the logo shows a search bar", await vis(B, "#sd-q"));
  check("it just says Search", (await B.getAttribute("#sd-q", "placeholder")) === "Search" && !/code|pin|password/i.test(await B.textContent("#sudoku")));
  await B.screenshot({ path: `${SHOTS}/cv-search.png` });
  await B.click('[data-a="search-cancel"]');
  const c0 = await crashes(B);
  await door(B, "111222");
  check("a wrong code closes the app", (await crashes(B)) === c0 + 1 && await covered(B));
  await door(B, "abc", true);
  check("Enter with anything else closes the app", (await crashes(B)) === c0 + 2);
  await door(B, "73194299");
  check("long input checks the first six: right code opens messages", !(await covered(B)) && await vis(B, "#app"));
  check("failed attempts reported", (await B.textContent("#toast")).includes("2 failed attempts"), await B.textContent("#toast"));
  check("the new message is there", await vis(B, '#list .row:has-text("Aanya")'));
  const last = n => B.evaluate(n => window.__native.calls.filter(c => c[0] === n).at(-1)?.[1], n);
  check("normal chats can be screenshotted", (await last("setSecure")) === false);
  check("recent-apps card is blank for messages", (await last("setBlankRecents")) === true);
  await B.evaluate(() => window.veilPause());
  check("recent-apps card stays blank while the app is being left", (await last("setBlankRecents")) === true);
  await B.evaluate(() => window.veilResume());
  check("Sudoku can be screenshotted like any game", (await last("setSecure")) === false);
  check("Sudoku has a normal recent-apps card", (await last("setBlankRecents")) === false);
  await door(B, "731942");
});

await run("6f. the messenger's logo", async () => {
  await B.click("#brand"); await B.waitForTimeout(300);
  check("tapping it goes back to Sudoku", await covered(B));
  await door(B, "731942");
  await B.dispatchEvent("#brand", "pointerdown"); await B.waitForTimeout(750); await B.dispatchEvent("#brand", "pointerup");
  await B.waitForTimeout(300);
  check("holding it still opens hidden chats", (await sheetH2(B)).includes("Hidden chats") && !(await covered(B)));
  await B.evaluate(() => window.veilBack());
});

await run("6g. Android back button in Sudoku", async () => {
  await B.evaluate(() => { window.veilPause(); window.veilResume(); });
  await B.click("#sd-new"); await B.click('#sd-sheet [data-level="easy"]'); await B.waitForSelector(".sd-board");
  check("back leaves the game for Sudoku home", (await B.evaluate(() => window.veilBack())) === true && await vis(B, "#sd-new"));
  check("back on Sudoku home lets the app close", (await B.evaluate(() => window.veilBack())) === false);
});

await run("6h1. what the phone was told", async () => {
  const c = await covered(B); check("matches the screen", (await lastCovered(B)) === c); const told = await B.evaluate(() => window.__native.calls.filter(c => c[0] === "setCovered").map(c => c[1])); check("told both ways", told.includes(true) && told.includes(false)); check("opening clears the puzzle reminder", await B.evaluate(() => window.__native.calls.some(c => c[0] === "clearNotifications")));
});

await run("6h. reopening the app starts on Sudoku", async () => {
  check("the messenger's loading screen starts hidden, so it can't flash on launch", (await (await fetch(BASE)).text()).includes('<div id="boot" class="screen" hidden>'));
  await B.reload(); await B.waitForTimeout(1500);
  check("Sudoku first", await covered(B));
  check("loading screen never shown under the cover", await B.evaluate(() => document.getElementById("boot").hidden));
  await door(B, "731942");
  await B.waitForSelector('#list .row:has-text("Aanya")', { timeout: 15000 });
  check("messages after the code", !(await covered(B)));
});

await run("6i. five wrong codes lock the door", async () => {
  await B.evaluate(() => { window.veilPause(); window.veilResume(); });
  const c0 = await crashes(B);
  for (const w of ["100001", "200002", "300003", "400004", "500005"]) await door(B, w);
  await door(B, "731942");
  check("even the right code closes the app during the lockout", (await crashes(B)) === c0 + 6 && await covered(B));
  await B.evaluate(() => { window.__skew += 11 * 60000; });
  await door(B, "731942");
  check("opens again after ten minutes", !(await covered(B)));
});

await run("6j. text size and colours in settings", async () => {
  await B.click("#btn-settings"); await B.waitForSelector("#sheet .set-group");
  await B.click('#sheet [data-act="fontUp"]');
  check("bigger text raises the saved size to 110%", await B.evaluate(() => document.documentElement.style.zoom) === "1.1");
  await B.click('#sheet [data-act="fontDown"]'); await B.click('#sheet [data-act="fontDown"]');
  check("smaller text goes to 90%", await B.evaluate(() => document.documentElement.style.zoom) === "0.9");
  await B.click('#sheet [data-act="fontUp"]'); await B.click('#sheet [data-act="fontUp"]'); await B.click('#sheet [data-act="fontUp"]');
  await B.click('#sheet [data-act="fontUp"]'); await B.click('#sheet [data-act="fontUp"]'); await B.click('#sheet [data-act="fontUp"]');
  check("text size stops at 140%", await B.evaluate(() => document.documentElement.style.zoom) === "1.4");
  await B.fill('#sheet input[data-color="bgColor"]', "#112233");
  check("background colour applies", await B.evaluate(() => document.documentElement.style.getPropertyValue("--bg").trim()) === "#112233");
  await B.click('#sheet [data-act="colorReset"]');
  check("reset clears the colours", await B.evaluate(() => !document.documentElement.style.getPropertyValue("--bg")));
  await B.click('#sheet [data-act="fontUp"]');
  await B.click('#sheet [data-act="fontDown"]'); await B.click('#sheet [data-act="fontDown"]');
  await B.evaluate(() => window.veilBack());
});

await browser.close();
console.log("\n" + (errors.length ? "PAGE ERRORS:\n" + errors.join("\n") : "no page errors"));
console.log(`${passed} checks passed, ${fails.length} failed`);
if (fails.length || errors.length) { if (fails.length) console.log("FAILED:\n - " + fails.join("\n - ")); process.exit(1); }
console.log("COVER PASSED");
