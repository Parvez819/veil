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
