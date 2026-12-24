// Extra profiles behind their own codes, and invite codes. Run: node tests/profiles.mjs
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


const P2 = "739104", MAIN = "482916";
const reopened = p => p.waitForFunction(() => !document.getElementById("app").hidden && !document.body.classList.contains("covered"), null, { timeout: 20000 });
const openWith = async (p, code) => { await door(p, code); await reopened(p); await p.waitForTimeout(500); };
const toCover = async p => { await p.evaluate(() => { window.veilPause(); window.veilResume(); }); await p.waitForTimeout(100); };
const inviteOf = async p => { await p.click("#btn-settings"); await p.click('#sheet [data-act="invcode"]'); await p.waitForSelector(`#page [data-act="copy"]:not([disabled])`); const c = (await p.textContent("#page .inv-grid")).replace(/\s/g, ""); return c; };
async function startProfile(p, name) {
  await p.click("#btn-settings"); await p.click('#sheet [data-act="profile"]');
  await p.waitForSelector("#page:not([hidden]) #pf-name"); await p.fill("#pf-name", name); await p.click('#page [data-act="next"]');
  await p.waitForSelector("#setcode:not([hidden])");
}
const everything = p => p.evaluate(() => document.body.innerText + " " + [...document.querySelectorAll("#list,#sheet,#page")].map(e => e.innerHTML).join(" "));

const A = await open("aanya");
await signUp(A, "Aanya Rao", "aanya@example.com", "aanya-pass-1", "Mango-Lassi-42"); await setCode(A, MAIN);
const B = await open("rohan");
await signUp(B, "Rohan Mehta", "rohan@example.com", "rohan-pass-1", "Chai&Rain-2026"); await setCode(B, "731942");
let code = "", mainCode = "";

await run("1. creating a profile", async () => {
  mainCode = await inviteOf(A);
  check("the main profile has an invite code too", /^[2-9A-HJ-NP-Z]{9}$/.test(mainCode), mainCode);
  await A.evaluate(() => window.veilBack()); check("Back closes the page", !(await vis(A, "#page")));
  await A.evaluate(() => { if (!document.getElementById("sheet").hidden) window.veilBack(); });
  await A.click("#btn-settings"); await A.click('#sheet [data-act="profile"]'); await A.waitForSelector("#pf-name");
  await A.screenshot({ path: SHOTS + "/p1-create.png" });
  await A.click('#page [data-act="next"]');
  check("a name is required", (await A.textContent("#pf-err")).includes("name"));
  await A.fill("#pf-name", "R. Kapoor"); await A.click('#page [data-act="next"]'); await A.waitForSelector("#setcode:not([hidden])");
  check("asks for this profile's code", (await A.textContent("#sc-title")).includes("R. Kapoor"));
  await codeKeys(A, "123456"); check("easy code refused", (await A.textContent("#sc-msg")).includes("less obvious"));
  await codeKeys(A, MAIN); await A.waitForTimeout(400);
  check("a code already in use gets the same answer as an easy one", (await A.textContent("#sc-msg")) === "Pick a less obvious code");
  await codeKeys(A, P2); await A.waitForTimeout(400); await A.screenshot({ path: SHOTS + "/p2-code.png" }); await codeKeys(A, P2);
  await A.waitForFunction(() => document.getElementById("list")?.textContent.includes("You're R. Kapoor here"), null, { timeout: 25000 });
  await A.waitForTimeout(400); await A.screenshot({ path: SHOTS + "/p3-home.png" });
  check("no passcode or verification screens", !(await vis(A, "#create")) && !(await vis(A, "#verify")));
});

await run("2. nothing in it points to the main profile", async () => {
  await A.click("#btn-settings");
  const t = await everything(A);
  check("no main name or email", !/aanya/i.test(t)); check("no made-up address shown", !/@profiles/.test(t));
  check("no email, passcode or lock options", !(await vis(A, '#sheet [data-act="pass"]')) && !(await vis(A, '#sheet [data-act="lock"]')) && !(await vis(A, '#sheet [data-act="reset"]')) && !(await vis(A, '#sheet [data-act="signout"]')));
  check("can be deleted", await vis(A, '#sheet [data-act="delprofile"]'));
  await A.evaluate(() => window.veilBack());
  code = await inviteOf(A); await A.screenshot({ path: SHOTS + "/p4-invite.png" });
  check("its invite code is its own", /^[2-9A-HJ-NP-Z]{9}$/.test(code) && code !== mainCode);
  await A.click('#page [data-act="copy"]');
  const copied = await A.evaluate(() => window.__native.calls.filter(c => c[0] === "copy").pop()?.[1]);
  check("copy gives the code", copied?.replace(/\s/g, "") === code, copied);
  await A.click('#page [data-act="share"]');
  const shared = await A.evaluate(() => window.__native.calls.filter(c => c[0] === "share").pop()?.[1] || "");
  check("share text has the code and no email", shared.replace(/\s/g, "").includes(code) && !shared.includes("@"), shared);
  await A.evaluate(() => window.veilBack());
});

await run("3. a friend adds it with the code", async () => {
  await B.click("#btn-new"); await B.fill("#add-email", "222 222 222"); await B.click("#add-go");
  await B.waitForFunction(() => document.querySelector("#add-err").textContent.length > 5); check("unknown code explained", /code/i.test(await B.textContent("#add-err")));
  await B.fill("#add-email", code.toLowerCase().replace(/(...)/g, "$1 ")); await B.click("#add-go");
  await B.waitForSelector("#found"); check("shows who it is first", (await B.textContent("#found")).includes("R. Kapoor")); await B.screenshot({ path: SHOTS + "/p5-found.png" });
  await B.click('#sheet [data-act="start"]'); await B.waitForSelector("#composer:not([hidden])");
  await B.fill("#draft", "hi Kapoor"); await B.click("#send");
  await A.waitForSelector('#list .row:has-text("Rohan")', { timeout: 15000 }); await A.click('#list .row:has-text("Rohan")');
  check("arrives as a request", await vis(A, "#reqbar")); await A.click("#req-add"); await A.waitForSelector("#reqbar", { state: "hidden" });
  await A.fill("#draft", "hello Rohan"); await A.click("#send"); await B.waitForSelector('#msgs :text("hello Rohan")');
  await B.evaluate(() => window.veilBack());
  check("the friend sees only this profile", !/aanya/i.test(await B.textContent("#list")));
});

await run("4. switching by code", async () => {
  await toCover(A); check("leaving shows Sudoku", await covered(A));
  await openWith(A, MAIN);
  const t = await everything(A); check("main code opens the main profile without the other's chats", !/Kapoor|Rohan/.test(t));
  await A.click("#btn-settings"); const st = await A.innerText("#sheet");
  check("main profile's own settings", st.includes("Aanya Rao") && st.includes("aanya@example.com") && !/Kapoor/.test(st));
  check("still offers to create a profile, with no hint one exists", st.includes("Create another profile") && !/second|already|1 profile/i.test(st));
  await A.evaluate(() => window.veilBack());
  await toCover(A); await openWith(A, P2);
  await A.waitForSelector('#list .row:has-text("Rohan")', { timeout: 15000 }); check("its chats are back", true);
  await toCover(A); const n = await crashes(A); await door(A, "860213"); check("a wrong code still closes the app", (await crashes(A)) === n + 1);
  await toCover(A); await openWith(A, P2);
});

await run("5. servers and phones can't tie them together", async () => {
  const d = await A.evaluate(() => { const o = {}; for (const k of Object.keys(localStorage)) { const m = /^mdb:outbox\/([^/]+)\/b\//.exec(k); if (m) { const v = JSON.parse(localStorage[k]); (o[m[1]] ||= []).push(v.dev); } } const acc = Object.values(JSON.parse(localStorage["mock:accounts"])); return { o, main: acc.find(a => a.name === "Aanya Rao").uid, second: acc.find(a => a.name === "R. Kapoor").uid }; });
  await toCover(A); await openWith(A, MAIN);
  await A.click("#btn-new"); await A.fill("#add-email", "rohan@example.com"); await A.click("#add-go"); await A.click('#sheet [data-act="start"]'); await A.waitForSelector("#composer:not([hidden])"); await A.fill("#draft", "from Aanya"); await A.click("#send"); await A.waitForTimeout(400);
  const dm = await A.evaluate(u => Object.keys(localStorage).filter(k => k.startsWith(`mdb:outbox/${u}/b/`)).map(k => JSON.parse(localStorage[k]).dev), d.main);
  const d2 = new Set((d.o[d.second] || []).filter(Boolean));
  check("different device marks in messages", dm.length && d2.size && !dm.some(x => d2.has(x)), JSON.stringify([dm, [...d2]]));
  const q = await A.evaluate(() => window.__native.calls.filter(c => c[0] === "setQuiet").pop());
  check("quiet chats are kept per profile", q?.[2] === d.main, JSON.stringify(q)); 
  const act = await A.evaluate(() => window.__native.calls.filter(c => c[0] === "setActive").pop()); check("phone knows which profile is open", act?.[1] === d.main);
  await A.evaluate(() => window.veilBack());
});

await run("6. replacing the invite code", async () => {
  await toCover(A); await openWith(A, P2);
  const old = await inviteOf(A); await A.click('#page [data-act="replace"]'); await A.click('#sheet [data-act="go"]');
  await A.waitForFunction(o => document.querySelector("#page .inv-grid")?.textContent.replace(/\s/g, "") !== o, old); const now = (await A.textContent("#page .inv-grid")).replace(/\s/g, "");
  await A.evaluate(() => window.veilBack());
  await B.click("#btn-new"); await B.fill("#add-email", old); await B.click("#add-go"); await B.waitForFunction(() => document.querySelector("#add-err").textContent.length > 5); check("old code stops working", !(await vis(B, "#found")));
  await B.fill("#add-email", now); await B.click("#add-go"); await B.waitForSelector("#found"); check("new code works", true); await B.evaluate(() => window.veilBack());
  check("chats stay", await A.isVisible('#list .row:has-text("Rohan")'));
});

await run("7. changing its code, more profiles", async () => {
  await A.click("#btn-settings"); await A.click('#sheet [data-act="code"]'); await A.waitForSelector("#setcode:not([hidden])");
  await codeKeys(A, "518273"); await A.waitForTimeout(400); await codeKeys(A, "518273"); await A.waitForSelector("#setcode", { state: "hidden" });
  await toCover(A); await openWith(A, MAIN); await A.waitForTimeout(800);
  await startProfile(A, "Third One"); await codeKeys(A, "518273"); await A.waitForTimeout(400);
  check("another profile's code looks like an easy one", (await A.textContent("#sc-msg")) === "Pick a less obvious code");
  await codeKeys(A, "604815"); await A.waitForTimeout(400); await codeKeys(A, "604815");
  await A.waitForFunction(() => document.getElementById("list")?.textContent.includes("You're Third One here"), null, { timeout: 25000 }); check("a third profile works", true);
  await toCover(A); await openWith(A, MAIN); await A.waitForTimeout(800);
});

await run("8. a new phone", async () => {
  const dump = await A.evaluate(() => Object.fromEntries(Object.entries(localStorage).filter(([k]) => k.startsWith("mdb:") || k === "mock:accounts")));
  check("server holds no code, name list or address for profiles in the clear", !Object.entries(dump).some(([k, v]) => /\/more$/.test(k) && /Kapoor|Third|@profiles|518273/.test(v)));
  const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 } }); await ctx2.addInitScript(init);
  await ctx2.addInitScript(d => { if (!localStorage.getItem("mock:accounts")) for (const k in d) localStorage.setItem(k, d[k]); }, dump);
  await ctx2.route("https://notify.test/**", r => r.fulfill({ status: 200, body: "{}", headers: { "Access-Control-Allow-Origin": "*" } }));
  const C = await ctx2.newPage(); C.on("pageerror", e => errors.push("new phone: " + e.message)); C.setDefaultTimeout(10000); await C.goto(BASE);
  await C.click("#go-signin"); await C.fill("#auth-email", "aanya@example.com"); await C.fill("#auth-pass", "aanya-pass-1"); await C.click("#auth-go");
  await C.waitForSelector("#unlock:not([hidden])"); await C.fill("#passcode-unlock", "Mango-Lassi-42"); await C.click("#unlock-go");
  await C.waitForSelector("#setcode:not([hidden])", { timeout: 20000 }); await C.waitForTimeout(800);
  await codeKeys(C, MAIN); await C.waitForTimeout(400); await codeKeys(C, MAIN); await C.waitForSelector("#sheet:not([hidden])"); await C.click('#sheet [data-act="stay"]');
  await toCover(C); await openWith(C, "518273"); await C.waitForSelector('#list .row:has-text("Rohan")', { timeout: 15000 });
  await C.click('#list .row:has-text("Rohan")'); await C.waitForSelector('#msgs :text("hi Kapoor")'); check("its latest code opens it, with its messages", true);
  await ctx2.close();
});

await run("9. deleting a profile", async () => {
  await toCover(A); await openWith(A, "518273");
  await A.click("#btn-settings"); await A.click('#sheet [data-act="delprofile"]'); await A.screenshot({ path: SHOTS + "/p6-delete.png" }); await A.click('#sheet [data-act="go"]');
  await A.waitForFunction(() => document.body.classList.contains("covered"), null, { timeout: 20000 }); check("ends on Sudoku", true); await A.waitForTimeout(600);
  const left = await A.evaluate(() => { const a = Object.values(JSON.parse(localStorage["mock:accounts"])).find(x => x.name === "R. Kapoor"); return a ? "account" : ""; }); check("account is gone", left === "");
  const n = await crashes(A); await door(A, "518273"); check("its code closes the app", (await crashes(A)) === n + 1);
  await toCover(A); await openWith(A, MAIN); await A.waitForTimeout(1200); await toCover(A);
  const m = await crashes(A); await door(A, "518273"); check("opening the main profile doesn't bring it back", (await crashes(A)) === m + 1);
  await toCover(A); await openWith(A, "604815"); check("other profiles are untouched", (await A.textContent("#list")).includes("Third One"));
});

console.log(`\n${passed} passed, ${fails.length} failed`); fails.forEach(f => console.log(" -", f));
console.log(errors.length ? "PAGE ERRORS:\n" + errors.join("\n") : "no page errors");
await browser.close(); process.exit(fails.length || errors.length ? 1 : 0);
