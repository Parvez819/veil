// Sudoku screens in a real browser (test build). Run: node tests/sudoku-ui.mjs
// Uses window.__sudoku (exposed only by the test build) to show the game layer directly.
import { createRequire } from "node:module";
import fs from "node:fs";
const require = createRequire(import.meta.url);
const { chromium } = require("/opt/npm-tools/node_modules/playwright");
const BASE = "http://127.0.0.1:8766/index.html";
const SHOTS = "/home/claude/veil-android/tests/shots"; fs.mkdirSync(SHOTS, { recursive: true });
const only = process.argv[2] || "";
const fails = [], errors = []; let passed = 0, section = "";
const check = (name, ok, extra = "") => { if (ok) passed++; else { fails.push(`${section} › ${name}${extra ? " (" + extra + ")" : ""}`); console.log("   ✗", name, extra); } };

const native = () => {
  window.__native = { calls: [] };
  window.VeilNative = new Proxy({}, { get: (_, fn) => (...a) => { window.__native.calls.push([fn, ...a]); return fn === "version" ? "2.0.0" : fn === "pushAvailable" ? false : true; } });
};
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
await ctx.addInitScript(native);
const p = await ctx.newPage();
p.on("pageerror", e => errors.push(e.message));
p.setDefaultTimeout(6000);
const boot = async () => { await p.goto(BASE); await p.waitForFunction(() => window.__sudoku); await p.evaluate(() => window.__sudoku.show()); await p.waitForSelector("#sudoku:not([hidden]) .sd"); };
const store = k => p.evaluate(k => JSON.parse(localStorage.getItem("sd:" + (globalThis.__veilNS || "") + k) || "null"), k);
const text = s => p.evaluate(s => document.querySelector(s)?.textContent.trim() ?? null, s);
const vis = s => p.isVisible(s);
const cellText = i => p.evaluate(i => document.querySelector(`.sd-cell[data-i="${i}"]`).textContent.trim(), i);
const cellHas = (i, c) => p.evaluate(([i, c]) => document.querySelector(`.sd-cell[data-i="${i}"]`).classList.contains(c), [i, c]);
async function put(i, d) { await p.click(`.sd-cell[data-i="${i}"]`); await p.click(`.sd-key[data-d="${d}"]`); }
async function startLevel(name) { await p.click("#sd-new"); await p.click(`#sd-sheet [data-level]:has-text("${name}")`); await p.waitForSelector(".sd-board"); }
const blanks = g => g.values.map((v, i) => (!v ? i : -1)).filter(i => i >= 0);
const wrongOf = (g, i) => (+g.solution[i] % 9) + 1;
async function run(name, fn) {
  if (only && !name.startsWith(only)) return;
  section = name; console.log("▶", name);
  try { await fn(); } catch (e) { fails.push(`${name} › crashed: ${e.message.split("\n")[0]}`); console.log("   ✗ crashed:", e.message.split("\n")[0]); }
}

await boot();

await run("4a. home and new game", async () => {
  check("home title says Sudoku", (await text(".sd-title")) === "Sudoku");
  check("no word Veil anywhere on the Sudoku layer", !/veil|message|code/i.test(await text("#sudoku")));
  await p.click("#sd-new");
  const levels = await p.$$eval("#sd-sheet [data-level] .sd-lv-name", els => els.map(e => e.textContent.trim()));
  check("new game offers the six levels in order", levels.join(",") === "Easy,Medium,Hard,Expert,Master,Extreme", levels.join(","));
  await p.click('#sd-sheet [data-level]:has-text("Medium")'); await p.waitForSelector(".sd-board");
  check("board has 81 squares", (await p.$$(".sd-cell")).length === 81);
  check("title shows the level", (await text(".sd-gtitle")) === "Medium");
  await p.screenshot({ path: `${SHOTS}/sd-game.png` });
});

await run("4b. entering numbers, mistakes and notes", async () => {
  const g = await store("game"), [a, b] = blanks(g);
  await put(a, +g.solution[a]);
  check("a correct number shows in the square", (await cellText(a)) === g.solution[a] && await cellHas(a, "sd-user"));
  await put(b, wrongOf(g, b));
  check("a wrong number is marked", await cellHas(b, "sd-wrong"));
  check("mistakes read 1/3", (await text("#sd-mistakes")) === "1/3");
  await p.click(`.sd-cell[data-i="${b}"]`); await p.click("#sd-erase");
  const c = blanks(await store("game"))[1];
  await p.click("#sd-notes");
  check("notes switch shows ON", (await text("#sd-notes .sd-badge")) === "ON");
  await put(c, 3); await p.click('.sd-key[data-d="7"]');
  check("notes show as small digits", (await p.$$(`.sd-cell[data-i="${c}"] .sd-note`)).length === 9 && (await cellText(c)).replace(/\s/g, "") === "37");
  await p.click("#sd-notes");
  await p.click("#sd-undo");
  check("undo removes the last note", (await cellText(c)).replace(/\s/g, "") === "3");
});

await run("4c. pause hides the board and stops the clock", async () => {
  await p.click("#sd-pause");
  check("pause sheet shows", (await text("#sd-sheet h2")) === "Paused");
  check("board is hidden", await p.evaluate(() => document.querySelector(".sd-board").classList.contains("sd-hidden")));
  const t1 = await text("#sd-timer"); await p.waitForTimeout(2300);
  check("clock stopped", (await text("#sd-timer")) === t1);
  await p.click('#sd-sheet [data-a="resume"]'); await p.waitForTimeout(2300);
  check("clock runs again", (await text("#sd-timer")) !== t1);
});

await run("4d. reload resumes game", async () => {
  const before = await store("game");
  await p.reload(); await p.waitForFunction(() => window.__sudoku); await p.evaluate(() => window.__sudoku.show());
  check("home offers Continue", await vis("#sd-continue"));
  await p.click("#sd-continue"); await p.waitForSelector(".sd-board");
  const after = await store("game");
  check("same puzzle and entries", after.puzzle === before.puzzle && after.values.join() === before.values.join() && after.notes.join() === before.notes.join());
  check("same mistakes", (await text("#sd-mistakes")) === "1/3");
  check("time kept", Math.abs(after.seconds - before.seconds) <= 2, `${before.seconds} → ${after.seconds}`);
});

await run("4e. three mistakes, one second chance", async () => {
  const g = await store("game"), i = blanks(g)[0];
  await put(i, wrongOf(g, i)); await p.click("#sd-erase"); await p.click(`.sd-key[data-d="${wrongOf(g, i)}"]`);
  check("game over after the third mistake", (await text("#sd-sheet h2")) === "Game over");
  check("second chance offered", await vis('#sd-sheet [data-a="second"]'));
  await p.click('#sd-sheet [data-a="second"]');
  check("back to 2/3", (await text("#sd-mistakes")) === "2/3");
  await p.click("#sd-erase"); await p.click(`.sd-key[data-d="${wrongOf(g, i)}"]`);
  check("game over again", (await text("#sd-sheet h2")) === "Game over");
  check("no second chance the second time", !(await vis('#sd-sheet [data-a="second"]')));
  await p.click('#sd-sheet [data-a="new"]');
  check("new game sheet opens", (await p.$$("#sd-sheet [data-level]")).length === 6);
  await p.evaluate(() => window.__sudoku.back());
});

await run("4f. solving shows the results", async () => {
  await startLevel("Easy");
  const g = await store("game");
  for (const i of blanks(g)) await put(i, +g.solution[i]);
  await p.waitForSelector(".sd-solved");
  check("solved screen", (await text(".sd-solved h1")) === "Solved");
  check("shows time and score", /\d\d:\d\d/.test(await text("#sd-res-time")) && +((await text("#sd-res-score")).replace(/,/g, "")) > 0);
  await p.screenshot({ path: `${SHOTS}/sd-solved.png` });
  await p.click('.sd-solved [data-a="home"]');
  check("back home, no Continue for a finished game", (await text(".sd-title")) === "Sudoku" && !(await vis("#sd-continue")));
});

await run("5a. daily challenge", async () => {
  await p.evaluate(() => window.__sudoku.back());
  await p.click('.sd-tabs [data-a="daily"]');
  check("daily screen", (await text(".sd-h")) === "Daily challenges");
  const today = await p.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; });
  const label = await p.evaluate(() => { const d = new Date(); return d.getDate() + " " + ["January","February","March","April","May","June","July","August","September","October","November","December"][d.getMonth()]; });
  check("today is ringed", await p.evaluate(t => !!document.querySelector(`.sd-day.today[data-day="${t}"]`), today));
  check("future days can't be picked", await p.evaluate(() => [...document.querySelectorAll(".sd-day.future")].every(b => b.disabled)));
  check("button plays today", (await text("#sd-daily-play")) === "Play " + label, await text("#sd-daily-play"));
  await p.click("#sd-daily-play"); await p.waitForSelector(".sd-board");
  check("game title shows the date", (await text(".sd-gtitle")).endsWith("· " + label));
  const d1 = await store("dgame");
  await p.click('[data-a="home"]'); await p.click('.sd-tabs [data-a="daily"]');
  check("button now continues", (await text("#sd-daily-play")) === "Continue " + label);
  await p.click("#sd-daily-play"); await p.waitForSelector(".sd-board");
  check("same daily puzzle", (await store("dgame")).puzzle === d1.puzzle);
  for (const i of blanks(d1)) await put(i, +d1.solution[i]);
  await p.waitForSelector(".sd-solved");
  check("daily marked solved", (await store("daily")).solved[today] === true);
  await p.click('.sd-solved [data-a="home"]'); await p.click('.sd-tabs [data-a="daily"]');
  check("today shows as solved", await p.evaluate(t => document.querySelector(`.sd-day[data-day="${t}"]`).classList.contains("done"), today));
  check("trophy progress counts it", /^1 of \d\d solved$/.test(await text(".sd-trophy b")), await text(".sd-trophy b"));
  check("regular game untouched by the daily", (await store("game")).level === "easy");
  await p.screenshot({ path: `${SHOTS}/sd-daily.png` });
});

await run("5b. statistics", async () => {
  await p.click('.sd-tabs [data-a="stats"]');
  await p.click('[data-tab="easy"]');
  const row = async k => p.evaluate(k => [...document.querySelectorAll(".sd-row")].find(r => r.firstElementChild.textContent === k)?.lastElementChild.textContent, k);
  check("easy: one started, one won", (await row("Started")) === "1" && (await row("Won")) === "1" && (await row("Win rate")) === "100%");
  check("easy best time recorded", /^\d\d:\d\d$/.test(await row("Best time")));
  await p.click('[data-tab="medium"]');
  check("medium: started but not won", (await row("Started")) === "1" && (await row("Won")) === "0");
  await p.click('[data-a="reset-stats"]'); await p.click('#sd-sheet [data-a="reset-yes"]');
  check("reset clears it", (await row("Started")) === "0");
  await p.click('[data-tab="easy"]');
  check("reset clears every level", (await row("Won")) === "0");
});

await run("5c. settings persist", async () => {
  await p.click('.sd-tabs [data-a="play"]'); await p.click('[data-a="settings"]');
  const reopen = async () => { await p.reload(); await p.waitForFunction(() => window.__sudoku); await p.evaluate(() => window.__sudoku.show()); await p.click('[data-a="settings"]'); };
  await p.click('[data-set="sound"]');
  await reopen();
  check("sound stays off", (await p.getAttribute('[data-set="sound"]', "aria-checked")) === "false");
  await p.click('[data-theme="dark"]'); await p.click('[data-a="limit"]');
  await reopen();
  check("dark theme applied", await p.evaluate(() => document.querySelector(".sd").classList.contains("sd-dark")));
  check("mistake limit off", (await text('[data-a="limit"] .sd-muted')).startsWith("Off"));
  await p.click('[data-a="how"]');
  check("how to play opens", (await text("#sd-sheet h2")) === "How to play");
  await p.click('#sd-sheet [data-a="close"]');
  await p.screenshot({ path: `${SHOTS}/sd-settings-dark.png` });
  await p.click('[data-a="limit"]'); await p.click('[data-theme="light"]');
});

await run("5d. hide finished numbers, show mistakes off, keep screen on", async () => {
  await p.click('[data-set="keepOn"]'); await p.click('[data-set="showMistakes"]');
  await p.click('[data-a="home"]'); await startLevel("Easy");
  const g = await store("game"), d = 5, spots = g.solution.split("").map((c, i) => (+c === d && !g.values[i] ? i : -1)).filter(i => i >= 0);
  for (const i of spots) await put(i, d);
  check("finished number's key hides", await p.evaluate(() => document.querySelector('.sd-key[data-d="5"]').classList.contains("sd-done")));
  const i = blanks(await store("game"))[0], bad = [1, 2, 3, 4, 6, 7, 8, 9].find(x => x !== +g.solution[i]); // 5's key is hidden now
  await put(i, bad);
  check("wrong number not marked when mistakes are hidden", !(await cellHas(i, "sd-wrong")) && (await text("#sd-mistakes")) === "–");
  check("keep screen on asked of the phone", await p.evaluate(() => window.__native.calls.some(c => c[0] === "keepScreenOn" && c[1] === true)));
  await p.click('[data-a="home"]');
  check("screen allowed to sleep outside a game", await p.evaluate(() => window.__native.calls.filter(c => c[0] === "keepScreenOn").at(-1)[1] === false));
});

await browser.close();
console.log("\n" + (errors.length ? "PAGE ERRORS:\n" + errors.join("\n") : "no page errors"));
console.log(`${passed} checks passed, ${fails.length} failed`);
if (fails.length || errors.length) { if (fails.length) console.log("FAILED:\n - " + fails.join("\n - ")); process.exit(1); }
console.log("SUDOKU UI PASSED");
