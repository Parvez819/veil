// Pure Sudoku logic: puzzle bank, solver, reshuffling, daily puzzle, game rules.
// Run: node --test tests/sudoku-engine.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { BANK } from "../web/sudoku/bank.js";
import { LEVELS, solve, countSolutions, rng, shuffle, newPuzzle, dailyLevel, dailyPuzzle } from "../web/sudoku/engine.js";

const clues = p => [...p].filter(c => c !== "0").length;
const validGrid = s => {
  if (!/^[1-9]{81}$/.test(s)) return false;
  const g = [...s].map(Number);
  for (let k = 0; k < 9; k++) {
    const row = new Set(), col = new Set(), box = new Set();
    for (let j = 0; j < 9; j++) {
      row.add(g[k * 9 + j]); col.add(g[j * 9 + k]);
      box.add(g[(Math.floor(k / 3) * 3 + Math.floor(j / 3)) * 9 + (k % 3) * 3 + (j % 3)]);
    }
    if (row.size !== 9 || col.size !== 9 || box.size !== 9) return false;
  }
  return true;
};
const RANGES = { easy: [38, 42], medium: [32, 35], hard: [28, 31], expert: [25, 27], master: [23, 24], extreme: [17, 22] };

test("levels are the six from the spec, in order", () => {
  assert.deepEqual(LEVELS.map(l => l.name), ["Easy", "Medium", "Hard", "Expert", "Master", "Extreme"]);
});

test("every bank puzzle has exactly one solution and the right number of clues", () => {
  for (const [id, [lo, hi]] of Object.entries(RANGES)) {
    assert.equal(BANK[id].length, 40, `${id} has 40 puzzles`);
    for (const p of BANK[id]) {
      assert.match(p, /^[0-9]{81}$/);
      const n = clues(p);
      assert.ok(n >= lo && n <= hi, `${id} puzzle has ${n} clues`);
      assert.equal(countSolutions(p), 1, `${id} puzzle is unique`);
    }
  }
});

test("solve returns a valid grid that agrees with the clues", () => {
  const p = BANK.extreme[0], s = solve(p);
  assert.ok(validGrid(s));
  for (let i = 0; i < 81; i++) if (p[i] !== "0") assert.equal(s[i], p[i]);
});

test("solve returns null for an impossible puzzle", () => {
  assert.equal(solve("11" + "0".repeat(79)), null);
});

test("shuffle keeps clue count and uniqueness and looks different", () => {
  const r = rng(42);
  for (const id of Object.keys(RANGES)) {
    const p = BANK[id][3], q = shuffle(p, r);
    assert.equal(clues(q), clues(p));
    assert.equal(countSolutions(q), 1);
    assert.ok(validGrid(solve(q)));
    assert.notEqual(q, p);
  }
});

test("newPuzzle gives a puzzle of that level with its solution", () => {
  const g = newPuzzle("hard", rng(7));
  assert.equal(g.level, "hard");
  const [lo, hi] = RANGES.hard, n = clues(g.puzzle);
  assert.ok(n >= lo && n <= hi);
  assert.equal(g.solution, solve(g.puzzle));
});

test("daily puzzle is the same all day, and its level follows the weekday", () => {
  assert.deepEqual(dailyPuzzle("2026-12-20"), dailyPuzzle("2026-12-20"));
  assert.notEqual(dailyPuzzle("2026-12-20").puzzle, dailyPuzzle("2026-12-21").puzzle);
  assert.equal(dailyLevel("2026-12-20"), "expert"); // Sunday
  assert.equal(dailyLevel("2026-12-21"), "easy");   // Monday
  assert.equal(dailyLevel("2026-12-23"), "medium"); // Wednesday
  assert.equal(dailyLevel("2026-12-25"), "hard");   // Friday
  assert.equal(dailyPuzzle("2026-12-20").level, "expert");
});

// ---------------- game rules ----------------
import { Game } from "../web/sudoku/game.js";

const P = "000308710050970000701502030510000400070009000690004008007400002430000060125036000";
const S = "249368715356971824781542639512783496874629153693154278967415382438297561125836947";
const fresh = () => Game.create({ level: "medium", puzzle: P, solution: S });
const firstBlank = g => g.values.findIndex((v, i) => !g.given[i] && !v);
const wrongDigit = i => (+S[i] % 9) + 1;

test("a correct number scores and a wrong one counts a mistake and stays flagged", () => {
  const g = fresh(), i = firstBlank(g);
  g.select(i);
  assert.equal(g.input(wrongDigit(i)), "wrong");
  assert.equal(g.mistakes, 1);
  assert.ok(g.wrong(i));
  assert.equal(g.input(+S[i]), "placed");
  assert.equal(g.score, 100); // 50 x Medium (2)
  assert.ok(!g.wrong(i));
});

test("three mistakes end the game, and a second chance works only once", () => {
  const g = fresh(), i = firstBlank(g);
  g.select(i);
  for (let k = 0; k < 3; k++) { g.values[i] = 0; g.input(wrongDigit(i)); }
  assert.equal(g.mistakes, 3);
  assert.ok(g.lost);
  assert.equal(g.input(+S[i]), "ignored");
  assert.equal(g.useSecondChance(), true);
  assert.equal(g.lost, false);
  assert.equal(g.mistakes, 2);
  g.values[i] = 0; g.input(wrongDigit(i));
  assert.ok(g.lost);
  assert.equal(g.useSecondChance(), false);
});

test("with mistake checking off, wrong numbers count nothing", () => {
  const g = fresh(), i = firstBlank(g);
  g.select(i);
  for (let k = 0; k < 4; k++) { g.values[i] = 0; g.input(wrongDigit(i), { checkMistakes: false }); }
  assert.equal(g.mistakes, 0);
  assert.equal(g.lost, false);
});

test("notes toggle, and a correct number clears that digit from notes in the same row, column and box", () => {
  const g = fresh(), a = firstBlank(g);
  const b = g.values.findIndex((v, i) => i !== a && !g.given[i] && !v && Math.floor(i / 9) === Math.floor(a / 9));
  const d = +S[a];
  g.select(b); g.input(d, { notesMode: true }); g.input(wrongDigit(b), { notesMode: true });
  assert.ok(g.notes[b] & (1 << d));
  g.input(d, { notesMode: true });
  assert.ok(!(g.notes[b] & (1 << d)));
  g.input(d, { notesMode: true });
  g.select(a); g.input(d);
  assert.ok(!(g.notes[b] & (1 << d)), "peer note cleared");
  assert.ok(g.notes[b] & (1 << wrongDigit(b)), "other notes kept");
  const h = fresh(); h.select(b); h.input(d, { notesMode: true }); h.select(a); h.input(d, { autoNotes: false });
  assert.ok(h.notes[b] & (1 << d), "kept when automatic removal is off");
});

test("undo brings back numbers and notes but not mistakes, and points are not scored twice", () => {
  const g = fresh(), i = firstBlank(g);
  g.select(i); g.input(wrongDigit(i));
  g.undo();
  assert.equal(g.values[i], 0);
  assert.equal(g.mistakes, 1);
  g.input(+S[i]); g.undo(); g.input(+S[i]);
  assert.equal(g.score, 100);
});

test("erase never touches the given numbers or locked correct ones", () => {
  const g = fresh(), giv = g.given.indexOf(true), i = firstBlank(g);
  g.select(giv); g.erase();
  assert.equal(g.values[giv], +P[giv]);
  g.select(i); g.input(wrongDigit(i)); g.erase();
  assert.equal(g.values[i], 0);
  g.input(+S[i]); g.erase();
  assert.equal(g.values[i], +S[i]);
});

test("a hint fills the selected square, or the first unsolved one, with no points", () => {
  const g = fresh(), i = firstBlank(g), j = g.values.findIndex((v, k) => k > i && !g.given[k] && !v);
  g.select(j);
  assert.equal(g.hint(), j);
  assert.equal(g.values[j], +S[j]);
  assert.equal(g.hints, 2);
  g.select(g.given.indexOf(true));
  assert.equal(g.hint(), i);
  assert.equal(g.score, 0);
  g.hint();
  assert.equal(g.hints, 0);
  assert.equal(g.hint(), -1);
});

test("filling the last square solves the puzzle and adds the time bonus", () => {
  const g = fresh();
  g.tick(100);
  let last = -1;
  for (let i = 0; i < 81; i++) if (!g.given[i]) { if (last >= 0) g.values[last] = +S[last]; last = i; }
  g.select(last); g.input(+S[last]);
  assert.ok(g.done && g.isSolved());
  assert.equal(g.score, 100 + (1200 - 100));
  g.tick(5);
  assert.equal(g.seconds, 100, "clock stops when solved");
});

test("a saved game comes back exactly", () => {
  const g = fresh(), i = firstBlank(g);
  g.select(i); g.input(wrongDigit(i)); g.tick(42); g.input(3, { notesMode: true });
  const back = Game.from(JSON.parse(JSON.stringify(g.toJSON())));
  assert.deepEqual(back.toJSON(), g.toJSON());
  back.undo();
  assert.equal(back.values[i], 0);
});

test("filled counts only correct copies of a digit", () => {
  const g = fresh(), d = 9;
  const before = g.filled(d);
  const i = g.values.findIndex((v, k) => !g.given[k] && !v && +S[k] === d);
  g.select(i); g.input(d);
  assert.equal(g.filled(d), before + 1);
});
