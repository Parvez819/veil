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

await browser.close();
console.log("\n" + (errors.length ? "PAGE ERRORS:\n" + errors.join("\n") : "no page errors"));
console.log(`${passed} checks passed, ${fails.length} failed`);
if (fails.length || errors.length) { if (fails.length) console.log("FAILED:\n - " + fails.join("\n - ")); process.exit(1); }
console.log("SUDOKU UI PASSED");
