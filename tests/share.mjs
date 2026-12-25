// Captions, videos, files, the voice recorder and profile photos. Run: tests/run.sh share
import { createRequire } from "node:module";
import fs from "node:fs";
const require = createRequire(import.meta.url);
const { chromium } = require("/opt/npm-tools/node_modules/playwright");
const BASE = "http://127.0.0.1:8766/index.html";
const SHOTS = "/home/claude/veil-android/tests/shots"; fs.mkdirSync(SHOTS, { recursive: true });
const fails = [], errors = []; let passed = 0, section = "";
const check = (name, ok, extra = "") => { if (ok) passed++; else { fails.push(`${section} › ${name}${extra ? " (" + extra + ")" : ""}`); console.log("   ✗", name, extra); } };
async function run(name, fn) { section = name; console.log("▶", name); try { await fn(); } catch (e) { console.log(e.stack.split("\n").filter(l => /share\.mjs/.test(l)).slice(0, 3).join("\n")); try { await A.screenshot({ path: "/tmp/sa.png" }); await B.screenshot({ path: "/tmp/sb" + name.split(".")[0] + ".png" }); for (const p of [A, B, C]) { await home(p); } await openRow(A, "Rohan"); await openRow(B, "Aanya"); await openRow(C, "Rohan"); } catch {} fails.push(`${name} › crashed: ${e.message.split("\n")[0]}`); console.log("   ✗ crashed:", e.message.split("\n")[0]); } }

const init = () => {
  const real = Date.now.bind(Date); window.__skew = 0; Date.now = () => real() + window.__skew;
  window.__native = { calls: [], crashed: 0 };
  window.VeilNative = new Proxy({}, { get: (_, fn) => (...a) => {
    window.__native.calls.push([fn, ...a]);
    if (fn === "crash") { window.__native.crashed++; return true; }
    return ({ version: "2.0.0", pushAvailable: false, micState: "granted", saveOpen: "save1", viewOpen: "view1", takeOpen: "", notifyStatus: "on" })[fn] ?? true;
  } });
};
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"] });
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


const color = (p, c, w = 600, h = 400) => p.evaluate(([c, w, h]) => { const k = document.createElement("canvas"); k.width = w; k.height = h; const g = k.getContext("2d"); g.fillStyle = c; g.fillRect(0, 0, w, h); return k.toDataURL("image/png").split(",")[1]; }, [c, w, h]).then(b => ({ name: c.slice(1) + ".png", mimeType: "image/png", buffer: Buffer.from(b, "base64") }));
const red = await color(A, "#cc3333"), green = await color(A, "#33aa55", 400, 700), blue = await color(A, "#3355cc");
const clip = { name: "clip.mp4", mimeType: "video/mp4", buffer: fs.readFileSync("tests/fixtures/clip.mp4") };
const pdf = { name: "Shop bill December.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 " + "bill ".repeat(4000)) };
const calls = (p, fn) => p.evaluate(f => window.__native.calls.filter(c => c[0] === f), fn);
const shot = (p, n) => p.bringToFront().then(() => p.waitForTimeout(700)).then(() => p.screenshot({ path: `${SHOTS}/${n}.png` }));

await run("1. several photos with captions", async () => {
  await A.click("#attach"); await A.waitForSelector('#sheet [data-act="photos"]'); await shot(A, "k1-attach"); check("four ways to send", await A.locator("#sheet .way").count() === 4);
  const laid = await A.evaluate(() => { const r = [...document.querySelectorAll("#sheet .way")].map(x => x.getBoundingClientRect()), note = document.querySelector("#sheet p").getBoundingClientRect(); return { wide: r.every(x => x.width > 150), clear: note.top >= r[3].bottom && r[2].top >= r[0].bottom, fits: [...document.querySelectorAll("#sheet .way")].every(x => x.scrollWidth <= x.clientWidth) }; }); check("the four are laid out properly", laid.wide && laid.clear && laid.fits, JSON.stringify(laid));
  const ch = A.waitForEvent("filechooser"); await act(A, "photos"); const c = await ch; check("several can be picked", c.isMultiple()); await c.setFiles([red, green, blue]);
  await A.waitForSelector("#tray:not([hidden])"); await A.waitForFunction(() => document.querySelectorAll("#tray .tt img").length === 3); check("nothing is sent yet", await B.locator("#msgs .ph, #msgs img.ph-img").count() === 0);
  check("says who it's for", (await A.textContent("#tray")).includes("To Rohan Mehta")); await A.fill("#tray-cap", "Last evening in Goa"); await A.locator("#tray .tt").nth(1).click(); check("each photo has its own caption", (await A.inputValue("#tray-cap")) === ""); await A.fill("#tray-cap", "see https://example.com/map"); await A.locator("#tray .tt").nth(0).click(); check("captions are kept", (await A.inputValue("#tray-cap")) === "Last evening in Goa"); await shot(A, "k2-tray");
  check("button counts", (await A.textContent("#tray-send")).trim() === "Send 3"); await A.click("#tray-send"); check("back in the chat", await A.isHidden("#tray") && await vis(A, "#composer"));
  await B.waitForFunction(() => document.querySelectorAll("#msgs img.ph-img").length === 3, null, { timeout: 15000 }); const t = await B.textContent("#msgs"); check("captions arrive", t.includes("Last evening in Goa") && t.includes("https://example.com/map")); check("in the order picked", t.indexOf("Goa") < t.indexOf("example.com/map")); check("links in captions work", await B.locator('#msgs .cap a').count() === 1); await shot(B, "k3-received");
  await home(B); check("list shows the last one", /Photo/.test(await B.textContent('#list .row:has-text("Aanya")'))); await B.fill("#search-pin", "goa"); await B.waitForSelector("#list .hit"); check("captions can be searched", true); await B.fill("#search-pin", ""); await openRow(B, "Aanya");
});

await run("2. changing your mind", async () => {
  await A.setInputFiles("#photo-file", [red, green]); await A.waitForFunction(() => document.querySelectorAll("#tray .tt img").length === 2); await A.click("#tray-del"); check("one can be taken out", await A.locator("#tray .tt:not(.add)").count() === 1 && (await A.textContent("#tray-send")).trim() === "Send");
  const ch = A.waitForEvent("filechooser"); await A.click("#tray-add"); await (await ch).setFiles([blue]); await A.waitForFunction(() => document.querySelectorAll("#tray .tt img").length === 2); check("more can be added", true); await back(A); check("Back closes it without sending", await A.isHidden("#tray") && await vis(A, "#composer")); await A.waitForTimeout(400); check("nothing went out", await B.locator("#msgs img.ph-img").count() === 3);
  await A.setInputFiles("#photo-file", Array(12).fill(red)); await A.waitForFunction(() => document.querySelectorAll("#tray .tt img").length === 10); check("ten at most", true); await A.click("#tray-x");
});

await run("3. a video", async () => {
  await A.setInputFiles("#video-file", clip); await A.waitForSelector("#tray .stage video"); await A.fill("#tray-cap", "the parade"); await shot(A, "k4-video"); await A.click("#tray-send"); await B.waitForSelector("#msgs .vid", { timeout: 15000 });
  check("shows its picture, length and size", await B.locator("#msgs .vid img").count() === 1 && /0:03, \d+ KB/.test(await B.textContent("#msgs .vid"))); await B.click("#msgs .vid"); await B.waitForFunction(() => { const v = document.querySelector("#viewer video"); return v && !v.hidden && v.currentTime > 0.2; }, null, { timeout: 10000 }); check("plays full screen", true); await shot(B, "k5-play"); await back(B); check("closing stops it", await B.evaluate(() => !document.querySelector("#viewer video").getAttribute("src")) && await vis(B, "#composer"));
  const c0 = (await calls(B, "saveClose")).length; await hold(B, "#msgs .vid"); await act(B, "save"); await B.waitForFunction(n => window.__native.calls.filter(c => c[0] === "saveClose").length > n, c0); check("video can be saved", (await lastCall(B, "saveOpen"))[2] === "video/mp4");
});

await run("4. a document", async () => {
  await A.setInputFiles("#any-file", pdf); await A.waitForSelector("#tray .stage .doc"); await shot(A, "k6-file"); await A.click("#tray-send"); await B.waitForSelector("#msgs .file", { timeout: 15000 }); const t = await B.textContent("#msgs .file"); check("shows name, kind and size", t.includes("Shop bill December.pdf") && /PDF, 20 KB/.test(t)); await shot(B, "k7-chat");
  await B.click("#msgs .file .fo"); await B.waitForFunction(() => window.__native.calls.some(c => c[0] === "viewShow")); const o = await lastCall(B, "viewOpen"); check("opens in the phone's own app", o[1] === "Shop bill December.pdf"); const got = (await calls(B, "saveChunk")).filter(c => c[1] === "view1").map(c => Buffer.from(c[2], "base64url")); check("with the right contents", Buffer.concat(got).equals(pdf.buffer));
  await B.click("#msgs .file .fs"); await B.waitForFunction(() => window.__native.calls.some(c => c[0] === "saveOpen" && c[1].endsWith(".pdf"))); check("can be saved", true);
  const temp = await A.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith("mfile:chat-temp/")).map(k => atob(localStorage.getItem(k)))); check("kept in the 30-day folder, scrambled", temp.length === 2 && !temp.some(x => x.includes("%PDF") || x.includes("ftyp")));
  await A.setInputFiles("#any-file", { name: "big.zip", mimeType: "application/zip", buffer: Buffer.alloc(25 * 1048576 + 1) }); await A.waitForFunction(() => /25 MB/.test(document.querySelector("#toast").textContent)); check("too big is refused with the limit", await A.isHidden("#tray"));
  await home(B); check("list shows the name", /Shop bill December\.pdf/.test(await B.textContent('#list .row:has-text("Aanya")'))); await B.fill("#search-pin", "december"); await B.waitForSelector("#list .hit"); check("file names can be searched", true); await B.fill("#search-pin", ""); await openRow(B, "Aanya");
});

await run("5. a send that fails", async () => {
  await A.evaluate(() => { window.__failPut = true; }); await A.setInputFiles("#photo-file", red); await A.waitForSelector("#tray .tt img"); await A.fill("#tray-cap", "try again"); await A.click("#tray-send"); await A.waitForSelector("#msgs .up.fail"); check("stays in the chat as not sent", (await A.textContent("#msgs .up.fail")).includes("Not sent")); await shot(A, "k8-failed");
  await A.evaluate(() => { window.__failPut = false; }); await A.click("#msgs .up.fail"); await shot(A, "k17-notsent"); await act(A, "again"); await B.waitForFunction(() => document.querySelector("#msgs").textContent.includes("try again"), null, { timeout: 10000 }); check("can be sent again", await A.locator("#msgs .up").count() === 0);
});

await run("6. voice messages", async () => {
  await A.click("#mic"); await A.waitForSelector("#recbar:not([hidden])"); check("recorder takes the message box's place", !(await vis(A, "#composer"))); await A.waitForFunction(() => document.querySelector("#rec-time").textContent !== "0:00"); await A.waitForTimeout(700); await shot(A, "k9-recording");
  await A.click("#rec-pause"); const t1 = await A.textContent("#rec-time"); await A.waitForTimeout(1300); check("pause stops the clock", (await A.textContent("#rec-time")) === t1 && (await A.textContent("#rec-pause")).trim() === "Resume"); await A.click("#rec-pause"); await A.waitForTimeout(1300); check("resume goes on", (await A.textContent("#rec-time")) !== t1);
  await A.click("#rec-cancel"); check("cancel brings the message box back", await vis(A, "#composer") && await A.isHidden("#recbar")); await A.waitForTimeout(500); check("cancel sends nothing", await B.locator("#msgs .vp").count() === 0);
  await A.click("#mic"); await A.waitForSelector("#recbar:not([hidden])"); await A.waitForTimeout(7000); await A.click("#rec-send"); await B.waitForSelector("#msgs .vp", { timeout: 10000 }); check("sound picture has 40 bars", await B.locator("#msgs .vp .wave i").count() === 40); check("length shown", /0:0[6-9]/.test(await B.textContent("#msgs .vp")), await B.textContent("#msgs .vp")); await B.bringToFront();
  await B.click("#msgs .vp-b"); await B.waitForSelector("#msgs .vp.on"); await B.waitForFunction(() => /0:0[1-4] of/.test(document.querySelector("#msgs .vp").textContent), null, { timeout: 8000 }); check("plays and counts", true); await B.click("#msgs .vp-r"); check("faster", (await B.textContent("#msgs .vp-r")).trim() === "1.5x"); await B.click("#msgs .vp-r"); check("twice as fast", (await B.textContent("#msgs .vp-r")).trim() === "2x");
  await B.waitForFunction(() => !document.querySelector("#msgs .vp.on"), null, { timeout: 10000 }); check("goes back when finished", true);
  await B.click("#msgs .vp-b"); await B.waitForSelector("#msgs .vp.on"); await say(A, "while it plays"); await sees(B, "while it plays"); check("a new message doesn't disturb it", await B.locator("#msgs .vp.on").count() === 1); await shot(B, "k10-playing"); await B.click("#msgs .vp-b"); check("pause", await B.locator("#msgs .vp.on.held").count() === 1);
  await A.click("#mic"); await A.waitForSelector("#recbar:not([hidden])"); await A.waitForTimeout(500); await skew(A, 125e3); await A.waitForFunction(() => document.querySelector("#rec-time").textContent === "2:00"); check("stops at two minutes and waits", await vis(A, "#recbar")); await A.click("#rec-send"); await B.waitForFunction(() => document.querySelectorAll("#msgs .vp").length === 2, null, { timeout: 10000 }); await A.evaluate(() => { window.__skew = 0; });
});

await run("7. shared photos, files and links", async () => {
  await B.click("#chat-who"); await B.waitForSelector("#page .ct-name"); await B.click('#page [data-act="media"]'); await B.waitForSelector("#page .tabs"); check("videos sit with the photos", await B.locator("#page .grid .vid").count() === 1); await shot(B, "k11-shared"); await B.click('#page [data-tab="files"]'); check("files tab", (await B.textContent("#page")).includes("Shop bill December.pdf")); await shot(B, "k12-files"); await B.click('#page [data-tab="voice"]'); check("voice tab", await B.locator("#page .vp").count() === 2); await B.click("#page .vp-b"); await B.waitForSelector("#page .vp.on"); check("plays there too", true); await B.click('#page [data-tab="links"]'); check("links from captions", (await B.textContent("#page")).includes("example.com/map")); await home(B); await openRow(B, "Aanya");
});

await run("8. forwarding a file and a video", async () => {
  const n = await A.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith("mfile:chat-temp/")).length);
  await hold(B, "#msgs .file .fo"); await act(B, "fwd"); await B.click('#page .pick:has-text("Cara")'); await B.click('#page [data-act="send"]'); await openRow(C, "Rohan"); await C.waitForSelector("#msgs .file", { timeout: 15000 }); check("arrives as forwarded", (await C.textContent("#msgs")).includes("Forwarded")); check("locked again for the new person", await A.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith("mfile:chat-temp/")).length) === n + 1);
  await C.click("#msgs .file .fo"); await C.waitForFunction(() => window.__native.calls.some(c => c[0] === "viewShow")); check("the new person can open it", true);
});

await run("9. gone after 30 days", async () => {
  await skew(B, 31 * 864e5); await home(B); await openRow(B, "Aanya"); await B.click("#msgs .file .fo"); await B.waitForFunction(() => /30 days/.test(document.querySelector("#toast").textContent)); check("says why it can't open", true); check("no save offered", await B.locator("#msgs .file .fs").count() === 0); await B.evaluate(() => { window.__skew = 0; }); await home(B); await openRow(B, "Aanya");
});

await run("10. picked too late", async () => {
  const before = await B.locator("#msgs img.ph-img, #msgs .ph").count(); await A.click("#attach"); const ch = A.waitForEvent("filechooser"); await act(A, "photos"); const c = await ch; await A.evaluate(() => { window.veilPause(); window.veilLeft(); }); await c.setFiles([green]); await A.waitForTimeout(700); check("nothing shows over Sudoku", await covered(A) && await A.isHidden("#tray"));
  await A.evaluate(() => window.veilResume()); await door(A, "482916"); await reopened(A); await A.waitForFunction(() => /ready/i.test(document.querySelector("#toast").textContent)); check("told after unlocking", true); await openRow(A, "Rohan"); await A.waitForSelector("#tray:not([hidden])"); check("waits in that chat", await B.locator("#msgs img.ph-img, #msgs .ph").count() === before); await A.click("#tray-x");
  await A.setInputFiles("#photo-file", [red]); await A.waitForSelector("#tray .tt img"); await A.fill("#tray-cap", "half written"); await toCover(A); check("leaving hides an open one", await covered(A) && await A.isHidden("#tray")); await door(A, "482916"); await reopened(A); await openRow(A, "Rohan"); await A.waitForSelector("#tray:not([hidden])"); check("and keeps what you wrote", (await A.inputValue("#tray-cap")) === "half written"); await A.click("#tray-x"); await home(A); await openRow(A, "Rohan"); check("closing it really closes it", await A.isHidden("#tray"));
});

await run("10b. a video still being made smaller", async () => {
  const n = async () => (await calls(A, "photoDone")).length; await A.evaluate(() => window.veilShrink(10)); check("shows progress", /10%/.test(await A.textContent("#toast"))); const before = await n();
  await home(A); await openRow(A, "Rohan"); check("opening a chat doesn't throw it away", (await n()) === before); await A.click("#attach"); await act(A, "video"); check("a second one has to wait", /Still getting/.test(await A.textContent("#toast"))); await A.evaluate(() => window.veilShrink(-1));
});

await run("11. profile photo", async () => {
  await home(A); await A.click("#btn-settings"); await shot(A, "k18-settings"); await A.click('#sheet [data-act="face"]'); await A.waitForSelector('#sheet [data-act="pickface"]'); await shot(A, "k19-face"); await A.setInputFiles("#face-file", green); await A.waitForSelector("#page .crop"); await shot(A, "k13-crop"); await A.click('#page [data-act="use"]'); await A.waitForSelector("#page", { state: "hidden" });
  await home(B); await B.waitForFunction(() => [...document.querySelectorAll("#list .row")].find(r => r.textContent.includes("Aanya"))?.querySelector("img.av").src.startsWith("data:image/jpeg"), null, { timeout: 15000 }); check("contacts see it in the list", true); await shot(B, "k14-list"); await openRow(B, "Aanya"); check("and in the chat", (await B.getAttribute("#chat-av", "src")).startsWith("data:image/jpeg")); await B.click("#chat-who"); await B.waitForSelector("#page .ct-name"); await shot(B, "k15-contact"); await B.click("#page .av.xl"); check("tap to see it large", await vis(B, "#viewer")); await home(B); await openRow(B, "Aanya");
  const raw = await mdb(A, "outbox/.*_a$"); check("the server can't see it", raw.length >= 1 && !raw.some(x => x.includes("/9j/") || x.includes("_9j_")));
  await A.click("#btn-settings"); await A.click('#sheet [data-act="face"]'); await act(A, "noface"); await B.waitForFunction(() => !document.querySelector("#chat-av").src.startsWith("data:image/jpeg"), null, { timeout: 10000 }); check("can be taken off again", true); await home(A); await openRow(A, "Rohan");
});

await run("11b. GIFs", async () => {
  const gif = fs.readFileSync("tests/fixtures/ball.gif"), link = "https://static.klipy.com/ii/4e7b/79/82/LLPIOaT8.gif", asked = []; let up = true;
  await ctx.route(/\/gif\?u=/, r => { asked.push([r.request().frame().page() === B ? "B" : "A", new URL(r.request().url()).searchParams.get("u")]); return up ? r.fulfill({ status: 200, contentType: "image/gif", body: gif }) : r.fulfill({ status: 404, body: "" }); });
  await ctx.route(/\/kbd\/k1$/, r => r.fulfill({ status: 200, contentType: "image/gif", body: gif }));
  const imgs = p => p.locator("#msgs .b:last-child img.ph-img"), isGif = p => p.evaluate(async () => { const i = [...document.querySelectorAll("#msgs img.ph-img")].pop(); return i ? (await (await fetch(i.src)).text()).slice(0, 4) : ""; });
  await home(A); await openRow(A, "Rohan"); await home(B); await openRow(B, "Aanya");
  await A.fill("#draft", link); await A.click("#send"); await A.waitForFunction(() => { const b = [...document.querySelectorAll("#msgs .b")].pop(); return b?.querySelector("img.ph-img"); }, null, { timeout: 8000 }); await B.waitForFunction(() => { const b = [...document.querySelectorAll("#msgs .b")].pop(); return b?.querySelector("img.ph-img"); }, null, { timeout: 10000 });
  check("a pasted GIF link arrives as the GIF, still moving", (await isGif(B)) === "GIF8"); check("no link shown", !(await B.textContent("#msgs .b:last-child")).includes("klipy")); check("the other phone never contacts the GIF site", !asked.some(x => x[0] === "B")); await shot(B, "k20-gif");
  await home(B); check("list says GIF", /GIF/.test(await B.textContent('#list .row:has-text("Aanya")'))); await openRow(B, "Aanya");
  await A.focus("#draft"); await A.evaluate(() => window.veilGif("k1", "image/gif")); await A.waitForSelector("#tray .stage img"); check("one from the keyboard can be looked at first", (await A.textContent("#tray-send")).trim() === "Send"); const n = await B.locator("#msgs img.ph-img").count(); await A.click("#tray-send"); await B.waitForFunction(k => document.querySelectorAll("#msgs img.ph-img").length > k, n, { timeout: 10000 }); check("and keeps moving", (await isGif(B)) === "GIF8");
  up = false; await A.fill("#draft", link); await A.click("#send"); await sees(B, "klipy.com"); check("without that site, the link still goes through", true); await home(B); await B.reload(); up = true; await reopened(B).catch(() => {}); 
});

await run("11c. a GIF link from an older app", async () => {
  if (await covered(B)) { await door(B, "731942"); await reopened(B); } await openRow(B, "Aanya"); await B.waitForFunction(() => !document.querySelector("#msgs").textContent.includes("klipy") && [...document.querySelectorAll("#msgs img.ph-img")].pop()?.dataset.id.startsWith("gif:"), null, { timeout: 10000 }); check("shows as the GIF without a tap", true); await shot(B, "k21-giflink");
  await B.locator('#msgs img[data-id^="gif:"]').last().click(); check("tap makes it large", await vis(B, "#viewer")); await back(B); await say(A, "https://evil.example/x.gif"); await sees(B, "evil.example"); check("links from other sites stay links", await B.locator('#msgs a[href="https://evil.example/x.gif"]').count() === 1); await home(A); await openRow(A, "Rohan");
});

await run("12. hidden chats", async () => {
  await home(B); const pin = async n => { for (const c of n) { await B.click(`#sheet .key[data-k="${c}"]`); await B.waitForTimeout(40); } await B.waitForTimeout(250); };
  await hold(B, '#list .row:has-text("Aanya")'); await act(B, "hide"); await act(B, "go"); await pin("1357"); await pin("1357"); await B.waitForTimeout(400); if (await vis(B, '#sheet [data-act="skip"]')) await act(B, "skip"); await home(B);
  await B.fill("#search-pin", "1357"); await B.waitForSelector("#vault-list .row"); await B.click("#vault-list .row"); await B.waitForSelector("#composer:not([hidden])"); await shot(B, "k16-hidden"); await B.setInputFiles("#photo-file", [red]); await B.waitForSelector("#tray .tt img"); await toCover(B); await door(B, "731942"); await reopened(B); check("a waiting photo doesn't give the hidden chat away", await B.isHidden("#tray") && !/Aanya/.test(await B.textContent("#toast")));
  await B.fill("#search-pin", "1357"); await B.waitForSelector("#vault-list .row"); await B.click("#vault-list .row"); await B.waitForSelector("#tray:not([hidden])"); check("it waits inside the hidden chat", true); await B.click("#tray-send"); await A.waitForFunction(() => document.querySelectorAll("#msgs .b").length > 0); check("sends from there", true);
});

console.log(`\n${passed} passed, ${fails.length} failed`); fails.forEach(f => console.log(" -", f));
console.log(errors.length ? "PAGE ERRORS:\n" + errors.join("\n") : "no page errors");
await browser.close(); process.exit(fails.length || errors.length ? 1 : 0);
