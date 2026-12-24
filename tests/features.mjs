// Message options, chat list tools and scheduled messages. Run: tests/run.sh features
import { createRequire } from "node:module";
import fs from "node:fs";
const require = createRequire(import.meta.url);
const { chromium } = require("/opt/npm-tools/node_modules/playwright");
const BASE = "http://127.0.0.1:8766/index.html";
const SHOTS = "/home/claude/veil-android/tests/shots"; fs.mkdirSync(SHOTS, { recursive: true });
const fails = [], errors = []; let passed = 0, section = "";
const check = (name, ok, extra = "") => { if (ok) passed++; else { fails.push(`${section} › ${name}${extra ? " (" + extra + ")" : ""}`); console.log("   ✗", name, extra); } };
async function run(name, fn) { section = name; console.log("▶", name); try { await fn(); } catch (e) { console.log(e.stack.split("\n").filter(l => /features\.mjs/.test(l)).slice(0, 3).join("\n")); try { await A.screenshot({ path: "/tmp/fa.png" }); await B.screenshot({ path: "/tmp/fb" + name.split(".")[0] + ".png" }); for (const p of [A, B, C]) { await home(p); } await openRow(A, "Rohan"); await openRow(B, "Aanya"); } catch {} fails.push(`${name} › crashed: ${e.message.split("\n")[0]}`); console.log("   ✗ crashed:", e.message.split("\n")[0]); } }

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



const reopened = p => p.waitForFunction(() => !document.getElementById("app").hidden && !document.body.classList.contains("covered"), null, { timeout: 20000 });
const toCover = async p => { await p.evaluate(() => { window.veilPause(); window.veilResume(); }); await p.waitForTimeout(100); };
const back = p => p.evaluate(() => window.veilBack());
const home = async p => { for (let i = 0; i < 6; i++) if (!(await back(p))) break; };
const openRow = async (p, name) => { await p.click(`#list .row:has-text("${name}")`); await p.waitForSelector("#composer:not([hidden])"); };
const say = async (p, t) => { await p.fill("#draft", t); await p.click("#send"); await p.waitForSelector(`#msgs .b:has-text("${t}")`); };
const sees = (p, t) => p.waitForSelector(`#msgs .b:has-text("${t}")`, { timeout: 10000 });
async function hold(p, loc, ms = 650) {
  const l = typeof loc === "string" ? p.locator(loc).last() : loc; let b = null;
  for (let i = 0; i < 12 && !b; i++) { await p.waitForTimeout(150); try { await l.evaluate(e => e.scrollIntoView({ block: "center" }), null, { timeout: 1500 }); await p.waitForTimeout(120); b = await l.boundingBox({ timeout: 1500 }); } catch {} }
  if (!b) throw new Error("not found: " + loc);
  await p.mouse.move(b.x + Math.min(30, b.width / 2), b.y + b.height / 2); await p.mouse.down(); await p.waitForTimeout(ms); await p.mouse.up(); await p.waitForTimeout(80);
}
const menu = async (p, t) => { await hold(p, p.locator(`#msgs .b:has-text("${t}")`).last()); await p.waitForSelector("#sheet:not([hidden]) .acts-list"); };
const act = (p, a) => p.click(`#sheet [data-act="${a}"]`);
const skew = (p, ms) => p.evaluate(m => { window.__skew += m; }, ms);
const mdb = (p, re) => p.evaluate(r => Object.entries(localStorage).filter(([k]) => new RegExp(r).test(k)).map(([k, v]) => k + "=" + v), re);
const lastCall = (p, fn) => p.evaluate(f => window.__native.calls.filter(c => c[0] === f).pop(), fn);
const png = p => p.evaluate(() => { const c = document.createElement("canvas"); c.width = 600; c.height = 400; const g = c.getContext("2d"); g.fillStyle = "#F2A65A"; g.fillRect(0, 0, 600, 400); g.fillStyle = "#2F5D73"; g.fillRect(0, 240, 600, 160); return c.toDataURL("image/png").split(",")[1]; });
async function add(p, email) { await p.click("#btn-new"); await p.fill("#add-email", email); await p.click("#add-go"); await p.click('#sheet [data-act="start"]'); await p.waitForSelector("#composer:not([hidden])"); }
async function person(tag, name, email, code) { const p = await open(tag); await signUp(p, name, email, tag + "-pass-1", "Mango-Lassi-42"); await setCode(p, code); return p; }

const A = await person("aanya", "Aanya Rao", "aanya@example.com", "482916");
const B = await person("rohan", "Rohan Mehta", "rohan@example.com", "731942");
const C = await person("cara", "Cara Dsouza", "cara@example.com", "604815");
await add(A, "rohan@example.com"); await say(A, "Dinner at 8 tomorrow?");
await B.waitForSelector('#list .row:has-text("Aanya")', { timeout: 15000 }); await openRow(B, "Aanya"); await B.click("#req-add"); await say(B, "Yes, where?");
await back(B); await add(B, "cara@example.com"); await say(B, "hello Cara"); await C.waitForSelector('#list .row:has-text("Rohan")', { timeout: 15000 }); await openRow(C, "Rohan"); await C.click("#req-add"); await say(C, "hello Rohan"); await home(C); await home(B); await openRow(B, "Aanya");

await run("1. reactions", async () => {
  const before = await A.locator("#msgs .b").count();
  await menu(B, "Dinner at 8"); await B.screenshot({ path: SHOTS + "/f1-menu.png" }); await B.click('#sheet .rx[data-e="❤️"]');
  await B.waitForSelector('#msgs .b:has-text("Dinner") .re'); await A.waitForSelector('#msgs .b:has-text("Dinner") .re:has-text("❤️")', { timeout: 8000 }); check("both see it", true);
  check("it isn't a message", (await A.locator("#msgs .b").count()) === before);
  await A.click('#msgs .b:has-text("Dinner") .re'); await B.waitForSelector('#msgs .re:has-text("2")', { timeout: 8000 }); check("tapping one adds yours", true);
  await B.click("#msgs .re"); await A.waitForFunction(() => document.querySelector("#msgs .re") && !/2/.test(document.querySelector("#msgs .re").textContent), null, { timeout: 8000 }); check("tapping yours removes it", true);
  await menu(B, "Dinner at 8"); await B.click('#sheet [data-act="more"]'); await B.click('#sheet .rx[data-e="🎉"]'); await A.waitForSelector('#msgs .re:has-text("🎉")', { timeout: 8000 }); check("more emoji", true);
  check("the server can't see which", !(await mdb(A, "^mdb:outbox")).some(x => /❤|🎉/.test(x)));
});

await run("2. editing", async () => {
  await say(A, "Monday 3 PM"); await sees(B, "Monday 3 PM");
  await A.fill("#draft", "");  await menu(A, "Monday 3 PM"); await act(A, "edit"); check("text is ready to change", (await A.inputValue("#draft")) === "Monday 3 PM"); await A.screenshot({ path: SHOTS + "/f2-edit.png" });
  await A.fill("#draft", "Monday 4 PM"); await A.click("#send"); await sees(B, "Monday 4 PM"); check("marked as edited on both", (await B.locator('#msgs .b:has-text("Monday 4 PM")').textContent()).includes("Edited") && (await A.locator('#msgs .b:has-text("Monday 4 PM")').textContent()).includes("Edited"));
  check("no second message", (await B.locator('#msgs .b:has-text("Monday")').count()) === 1);
  await menu(B, "Monday 4 PM"); check("only the sender can edit", !(await vis(B, '#sheet [data-act="edit"]'))); await back(B);
  await A.fill("#draft", "half typed"); await menu(A, "Monday 4 PM"); await act(A, "edit"); await A.click("#reply-x"); check("cancelling brings your draft back", (await A.inputValue("#draft")) === "half typed"); await A.fill("#draft", "");
  await skew(A, 16 * 60000); await menu(A, "Monday 4 PM"); check("not after 15 minutes", !(await vis(A, '#sheet [data-act="edit"]'))); await back(A); await skew(A, -16 * 60000);
});

await run("3. delete for me, star, save", async () => {
  await say(A, "only gone for Rohan"); await sees(B, "only gone for Rohan"); await menu(B, "only gone for Rohan"); await act(B, "delme"); await B.click('#sheet [data-act="go"]').catch(() => {});
  await B.waitForFunction(() => !document.querySelector("#msgs").textContent.includes("only gone for Rohan")); await B.waitForTimeout(500);
  check("stays for the other person", await vis(A, '#msgs .b:has-text("only gone for Rohan")'));
  await say(A, "Locker is 214"); await sees(B, "Locker is 214"); await menu(B, "Locker is 214"); await act(B, "star"); await B.waitForSelector('#msgs .b:has-text("Locker") .stm'); check("star shows on the message", true);
  await home(B); await B.click("#btn-settings"); await act(B, "starred"); await B.waitForSelector("#page .hit"); await B.screenshot({ path: SHOTS + "/f3-starred.png" }); check("listed", (await B.textContent("#page")).includes("Locker is 214"));
  await B.click("#page .hit"); await B.waitForSelector("#msgs .b.flash"); check("opens at the message", (await B.textContent("#msgs .b.flash")).includes("Locker"));
  const marks = await mdb(B, "/marks$"); check("marks are encrypted on the server", marks.length === 1 && !/star|gone|pin/.test(marks[0].split("=").slice(1).join("=")), marks[0]?.slice(0, 80));
});

await run("4. forwarding", async () => {
  await A.setInputFiles("#photo-file", { name: "p.png", mimeType: "image/png", buffer: Buffer.from(await png(A), "base64") }); await A.waitForSelector("#tray .stage img"); await A.click("#tray-send"); await B.waitForSelector("#msgs img.ph-img", { timeout: 10000 });
  await hold(B, "#msgs img.ph-img"); await B.waitForSelector("#sheet .acts-list"); check("save is offered for photos", await vis(B, '#sheet [data-act="save"]')); await act(B, "save"); await B.waitForTimeout(400);
  const sv = await B.evaluate(() => window.__native.calls.map(c => c[0]).filter(n => n.startsWith("save"))); check("photo handed to the phone in full", sv[0] === "saveOpen" && sv.at(-1) === "saveClose" && sv.includes("saveChunk"), sv.join());
  await hold(B, "#msgs img.ph-img"); await act(B, "fwd"); await B.waitForSelector("#page .pick"); await B.screenshot({ path: SHOTS + "/f4-forward.png" });
  await B.fill("#fw-q", "car"); check("search narrows the list", (await B.locator("#page .pick").count()) === 1); await B.click('#page .pick:has-text("Cara")'); await B.click('#page [data-act="send"]');
  await openRow(C, "Rohan"); await C.waitForSelector("#msgs img.ph-img", { timeout: 12000 }); check("photo opens for the new person", (await C.textContent("#msgs")).includes("Forwarded"));
  const files = await C.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith("mfile:")).length); check("re-encrypted as a new file", files === 2, String(files));
});

await run("5. selecting several", async () => {
  await say(A, "Sea View Residency"); await say(A, "Check in after 1 PM"); await sees(B, "Check in after 1 PM");
  await menu(B, "Sea View"); await act(B, "sel"); await B.click('#msgs .b:has-text("Check in after")'); await B.waitForTimeout(150); check("counts", (await B.textContent("#sel-n")).includes("2")); await B.screenshot({ path: SHOTS + "/f5-select.png" });
  await B.click('#selbar [data-act="copy"]'); check("copies in order", (await lastCall(B, "copy"))?.[1] === "Sea View Residency\nCheck in after 1 PM");
  await menu(B, "Sea View"); await act(B, "sel"); await B.click('#msgs .b:has-text("Check in after")'); await B.click('#selbar [data-act="fwd"]'); await B.click('#page .pick:has-text("Cara")'); await B.click('#page [data-act="send"]');
  await sees(C, "Check in after 1 PM"); const o = await C.evaluate(() => { const t = document.querySelector("#msgs").textContent; return t.indexOf("Sea View") < t.indexOf("Check in after"); }); check("forwarded in order", o);
  await menu(B, "Sea View"); await act(B, "sel"); check("Back leaves selection first", await back(B) && await vis(B, "#composer") && !(await vis(B, "#selbar")));
});

await run("6. swipe to reply, jump to the quoted message", async () => {
  for (let i = 1; i <= 24; i++) await A.evaluate(n => { document.querySelector("#draft").value = "filler " + n; document.querySelector("#composer").requestSubmit(); }, i);
  await sees(B, "filler 24"); await B.waitForTimeout(1200); await B.locator('#msgs .b:has-text("filler 24")').scrollIntoViewIfNeeded(); await B.waitForTimeout(200);
  await B.bringToFront(); await B.waitForTimeout(300);
  const b = await B.locator('#msgs .b:has-text("filler 24")').boundingBox(); await B.mouse.move(b.x + 20, b.y + 10); await B.mouse.down(); await B.mouse.move(b.x + 60, b.y + 12, { steps: 4 }); await B.evaluate(() => { const m = document.querySelector("#msgs"); m.innerHTML = m.innerHTML; }); await B.mouse.move(b.x + 120, b.y + 12, { steps: 4 }); await B.mouse.up();
  await B.waitForTimeout(300); check("swiping right starts a reply", await vis(B, "#replybar") && (await B.textContent("#reply-text")).includes("filler 24")); await B.click("#reply-x");
  await menu(B, "Locker is 214"); await act(B, "reply"); await say(B, "thanks, got it"); await B.waitForTimeout(300);
  await B.click('#msgs .b:has-text("thanks, got it") .q'); await B.waitForSelector('#msgs .b.flash:has-text("Locker")'); await B.waitForTimeout(500); check("quote jumps to the original", await B.evaluate(() => { const r = [...document.querySelectorAll("#msgs .b")].find(x => x.textContent.startsWith("Locker")).getBoundingClientRect(); return r.top > 0 && r.bottom < innerHeight; }));
  await B.waitForSelector("#tolast:not([hidden])"); await say(A, "newest one"); await B.waitForFunction(() => /1 new/.test(document.querySelector("#tolast").textContent), null, { timeout: 8000 }); check("new messages are counted while reading above", true); check("the rest of the chat doesn't flicker", await B.evaluate(() => [...document.querySelectorAll("#msgs .b")].filter(b => b.getAnimations().length).length <= 1)); await B.screenshot({ path: SHOTS + "/f6-jump.png" });
  await B.click("#tolast"); await B.waitForFunction(() => document.querySelector("#tolast").hidden); check("button goes to the latest", true);
});

await run("7. searching", async () => {
  await B.click("#chat-more"); await act(B, "find"); await B.fill("#find-q", "filler 1"); check("counts matches", /of 11/.test(await B.textContent("#find-n")), await B.textContent("#find-n")); check("highlights", (await B.locator("#msgs mark").count()) >= 11); await B.screenshot({ path: SHOTS + "/f7-find.png" });
  const n = await B.textContent("#find-n"); await B.click("#find-up"); check("moves to an older match", (await B.textContent("#find-n")) !== n); await back(B); check("Back closes the search only", !(await vis(B, "#findbar")) && await vis(B, "#composer"));
  await home(B); await B.fill("#search-pin", "locker"); await B.waitForSelector("#list .hit"); await B.screenshot({ path: SHOTS + "/f8-searchall.png" }); await B.click("#list .hit"); await B.waitForSelector('#msgs .b.flash:has-text("Locker")'); check("search finds old messages and opens them there", true); await home(B); await B.fill("#search-pin", "");
});

await run("8. pin, mute, archive, unread, clear", async () => {
  await hold(B, '#list .row:has-text("Cara")'); await B.screenshot({ path: SHOTS + "/f9-rowmenu.png" }); await act(B, "pin"); await openRow(A, "Rohan").catch(() => {}); await say(A, "after pinning"); await B.waitForSelector('#list .row:has-text("after pinning")', { timeout: 8000 });
  check("pinned chat stays on top", (await B.locator("#list .row").first().textContent()).includes("Cara"));
  await hold(B, '#list .row:has-text("Aanya")'); await act(B, "mute"); await B.click('#sheet [data-act="pick"][data-v="28800000"]'); await B.waitForTimeout(400);
  const m = await lastCall(B, "setMuted"); check("phone is told until when", !!m && Object.values(JSON.parse(m[1])).some(t => Math.abs(t - Date.now() - 288e5) < 60000), JSON.stringify(m));
  await B.evaluate(() => { window.__toasts = []; new MutationObserver(() => window.__toasts.push(document.querySelector("#toast").textContent)).observe(document.querySelector("#toast"), { childList: true, characterData: true, subtree: true }); }); await say(A, "while muted"); await B.waitForSelector('#list .row:has-text("while muted")'); await B.waitForTimeout(300); check("no pop-up from a muted chat", !(await B.evaluate(() => window.__toasts)).some(t => /New message/.test(t)));
  await openRow(B, "Aanya"); await home(B); await hold(B, '#list .row:has-text("Aanya")'); await act(B, "unread"); await B.waitForSelector('#list .row.unread:has-text("Aanya") .badge'); check("mark as unread", true); await openRow(B, "Aanya"); await home(B); await B.waitForTimeout(400); check("opening it clears that", !(await vis(B, '#list .row.unread:has-text("Aanya")')));
  await hold(B, '#list .row:has-text("Aanya")'); await act(B, "arch"); await B.waitForSelector('#list [data-act="arch"]'); check("archived chat leaves the list", !(await vis(B, '#list .row:has-text("Aanya")'))); await B.screenshot({ path: SHOTS + "/f10-list.png" });
  await say(A, "to the archive"); await B.waitForTimeout(500); check("and stays there", !(await vis(B, '#list .row:has-text("Aanya")')));
  await B.click('#list [data-act="arch"]'); await B.waitForSelector('#list .row:has-text("Aanya")'); await hold(B, '#list .row:has-text("Aanya")'); await act(B, "arch"); await home(B); await B.waitForSelector('#list .row:has-text("Aanya")'); check("can be taken out again", true);
  await hold(B, '#list .row:has-text("Cara")'); await act(B, "clear"); await act(B, "go"); await openRow(B, "Cara"); check("clearing empties it here", (await B.locator("#msgs .b").count()) === 0); await C.waitForTimeout(300); check("but not for the other person", (await C.locator("#msgs .b").count()) > 2); await home(B); check("cleared chat stays in the list", await vis(B, '#list .row:has-text("Cara")'));
  await B.waitForTimeout(700); await B.reload(); await reopened(B).catch(() => {}); if (await covered(B)) { await door(B, "731942"); await reopened(B); } await B.waitForSelector('#list .row:has-text("Aanya")', { timeout: 15000 }); await B.waitForTimeout(800);
  check("everything survives a restart", (await B.locator("#list .row").first().textContent()).includes("Cara")); await openRow(B, "Aanya"); check("deleted-for-me stays deleted", !(await B.textContent("#msgs")).includes("only gone for Rohan"));
});

await run("9. contact page and shared media", async () => {
  await say(A, "see https://example.com/menu"); await sees(B, "example.com/menu"); await toCover(A); await B.waitForTimeout(500);
  await B.click("#chat-who"); await B.waitForSelector("#page .ct-name"); await B.waitForFunction(() => /last seen/i.test(document.querySelector("#page").textContent), null, { timeout: 20000 }); check("last seen", true); await B.waitForTimeout(500); await B.screenshot({ path: SHOTS + "/f11-contact.png" });
  await B.click('#page [data-act="media"]'); await B.waitForSelector("#page .grid img"); check("photos", true); await B.screenshot({ path: SHOTS + "/f12-media.png" }); await B.click('#page .grid img'); check("opens full screen", await vis(B, "#viewer")); await back(B);
  await B.click('#page [data-tab="links"]'); check("links", (await B.textContent("#page")).includes("https://example.com/menu")); await home(B);
  await B.click("#btn-settings"); await act(B, "online"); await B.waitForTimeout(400); const pr = (await mdb(B, "^mdb:presence")).map(x => JSON.parse(x.slice(x.indexOf("=") + 1))); check("turning it off removes your last seen", pr.some(p => p.ls === null && !p.on)); await act(B, "online"); await back(B);
  await door(A, "482916"); await reopened(A);
});

const runJob = p => p.evaluate(() => window.__mockRunLater());
await run("10. scheduling", async () => {
  await home(A); await openRow(A, "Rohan"); await openRow(B, "Aanya");
  const holdSend = async () => { const b = await A.locator("#send").boundingBox(); await A.mouse.move(b.x + 20, b.y + 20); await A.mouse.down(); await A.waitForTimeout(650); await A.mouse.up(); await A.waitForSelector("#sheet:not([hidden]) .later-x"); };
  await A.fill("#draft", "All the best!"); await holdSend(); await A.screenshot({ path: SHOTS + "/g1-later.png" }); check("holding Send doesn't send", !(await A.textContent("#msgs")).includes("All the best!"));
  await A.click('#sheet [data-act="at"] >> nth=0'); await A.waitForSelector("#msgs .b.wait"); check("waits in the chat", (await A.inputValue("#draft")) === ""); await A.screenshot({ path: SHOTS + "/g2-wait.png" });
  await runJob(A); await B.waitForTimeout(400); check("not sent early", !(await B.textContent("#msgs")).includes("All the best!") && await vis(A, "#msgs .b.wait"));
  const srv = (await mdb(A, "^mdb:later/")); check("server only holds scrambled text", srv.length === 1 && !srv[0].includes("best"));
  await A.fill("#draft", "Second one"); await holdSend(); await A.click('#sheet [data-act="cal"]'); await A.waitForSelector("#page .cal"); await A.screenshot({ path: SHOTS + "/g3-pick.png" }); await A.click('#page [data-act="next"]'); await A.click('#page .cal [data-d="15"]'); const lab = await A.textContent('#page [data-act="ok"]'); check("button says when", /15/.test(lab), lab); await A.click('#page [data-act="ok"]'); await A.waitForFunction(() => document.querySelectorAll("#msgs .b.wait").length === 2);
  await A.click('#msgs .b.wait:has-text("Second one")'); await A.waitForSelector('#sheet [data-act="now"]'); await A.screenshot({ path: SHOTS + "/g4-options.png" }); await act(A, "edit"); await A.fill("#draft", "Second, edited"); await A.click("#send"); await A.waitForSelector('#msgs .b.wait:has-text("Second, edited")'); check("edit", true);
  await A.click('#msgs .b.wait:has-text("Second, edited")'); await act(A, "now"); await sees(B, "Second, edited"); await A.waitForFunction(() => document.querySelectorAll("#msgs .b.wait").length === 1); check("send now", (await mdb(A, "^mdb:later/")).length === 1);
  await A.fill("#draft", "Never sent"); await holdSend(); await A.click('#sheet [data-act="at"] >> nth=1'); await A.waitForSelector('#msgs .b.wait:has-text("Never sent")'); await home(A); await A.click("#btn-settings"); await act(A, "scheduled"); await A.waitForSelector("#page .hit"); await A.screenshot({ path: SHOTS + "/g5-all.png" }); check("Scheduled page lists both", (await A.locator("#page .hit").count()) === 2);
  await A.click('#page .hit:has-text("Never sent")'); await act(A, "del"); await A.waitForFunction(() => document.querySelectorAll("#page .hit").length === 1); check("delete", true);
  await skew(A, 48 * 36e5); await runJob(A); await runJob(A); await sees(B, "All the best!"); check("sent once when due", (await B.locator('#msgs .b:has-text("All the best!")').count()) === 1 && (await mdb(A, "^mdb:later/")).length === 0); await skew(A, -48 * 36e5);
  await home(A); await openRow(A, "Rohan"); check("then it's an ordinary message", !(await vis(A, "#msgs .b.wait")) && await vis(A, '#msgs .b.me:has-text("All the best!")'));
  await menu(A, "All the best!"); await act(A, "del"); await B.waitForFunction(() => !document.querySelector("#msgs").textContent.includes("All the best!"), null, { timeout: 8000 }); check("and can be deleted for everyone", true);
});

await run("11. a change at the moment of sending", async () => {
  await A.fill("#draft", "Racing"); const b = await A.locator("#send").boundingBox(); await A.mouse.move(b.x + 20, b.y + 20); await A.mouse.down(); await A.waitForTimeout(650); await A.mouse.up(); await A.click('#sheet [data-act="at"] >> nth=0'); await A.waitForSelector("#msgs .b.wait");
  await A.click("#msgs .b.wait"); await skew(A, 48 * 36e5); await runJob(A); await act(A, "now").catch(() => {}); await sees(B, "Racing"); await B.waitForTimeout(700); check("never sent twice", (await B.locator('#msgs .b:has-text("Racing")').count()) === 1); await skew(A, -48 * 36e5);
});

await run("12. hidden chats stay hidden", async () => {
  await home(A); await home(B); await openRow(B, "Aanya"); await menu(B, "Locker is 214"); check("still starred", await vis(B, '#sheet [data-act="star"]')); await back(B); await B.fill("#draft", "hidden later"); const b = await B.locator("#send").boundingBox(); await B.mouse.move(b.x + 20, b.y + 20); await B.mouse.down(); await B.waitForTimeout(650); await B.mouse.up(); await B.click('#sheet [data-act="at"] >> nth=0'); await B.waitForSelector("#msgs .b.wait"); await home(B);
  const pin = async n => { for (const c of n) { await B.click(`#sheet .key[data-k="${c}"]`); await B.waitForTimeout(40); } await B.waitForTimeout(250); };
  await hold(B, '#list .row:has-text("Aanya")'); await act(B, "hide"); await act(B, "go"); await pin("1357"); await pin("1357"); await B.waitForTimeout(400); if (await vis(B, '#sheet [data-act="skip"]')) await act(B, "skip"); await B.waitForTimeout(200); await home(B);
  check("gone from the list", !(await vis(B, '#list .row:has-text("Aanya")')));
  await B.fill("#search-pin", "locker"); await B.waitForTimeout(300); check("not in search", !(await vis(B, "#list .hit"))); await B.fill("#search-pin", "");
  await B.click("#btn-settings"); await act(B, "starred"); await B.waitForTimeout(200); check("not in starred", !/Locker|Aanya/.test(await B.textContent("#page"))); await back(B); await home(B);
  await B.click("#btn-settings"); await act(B, "scheduled"); await B.waitForTimeout(200); check("not in scheduled", !/hidden later|Aanya/.test(await B.textContent("#page"))); await home(B);
  await openRow(B, "Cara"); await say(B, "to forward"); await menu(B, "to forward"); await act(B, "fwd"); await B.waitForSelector("#page"); check("not offered when forwarding", !/Aanya/.test(await B.textContent("#page"))); await home(B);
  await B.fill("#search-pin", "1357"); await B.waitForSelector("#vault-list .row"); await B.click("#vault-list .row"); await sees(B, "Locker is 214"); await B.click("#chat-who"); await B.waitForSelector("#page .ct-name"); await B.screenshot({ path: SHOTS + "/g6-hidden.png" }); await B.click('#page [data-act="starred"]'); await B.waitForSelector("#page .hit"); check("available again inside hidden chats", true);
  await toCover(B); check("leaving closes everything", await covered(B) && !(await vis(B, "#page")));
});

console.log(`\n${passed} passed, ${fails.length} failed`); fails.forEach(f => console.log(" -", f));
console.log(errors.length ? "PAGE ERRORS:\n" + errors.join("\n") : "no page errors");
await browser.close(); process.exit(fails.length || errors.length ? 1 : 0);
