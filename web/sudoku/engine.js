// Sudoku engine: solver, reshuffling and puzzle picking. No DOM, so it can be tested in Node.
// A puzzle is an 81-character string, row by row, with "0" for a blank square.
import { BANK } from "./bank.js";

export const LEVELS = [
  { id: "easy", name: "Easy", mult: 1 },
  { id: "medium", name: "Medium", mult: 2 },
  { id: "hard", name: "Hard", mult: 3 },
  { id: "expert", name: "Expert", mult: 4 },
  { id: "master", name: "Master", mult: 5 },
  { id: "extreme", name: "Extreme", mult: 6 },
];
export const levelOf = id => LEVELS.find(l => l.id === id) || LEVELS[0];

// The 20 squares that share a row, column or box with each square.
export const PEERS = Array.from({ length: 81 }, (_, i) => {
  const r = Math.floor(i / 9), c = i % 9, b = Math.floor(r / 3) * 3 + Math.floor(c / 3), out = [];
  for (let j = 0; j < 81; j++) {
    if (j === i) continue;
    const r2 = Math.floor(j / 9), c2 = j % 9, b2 = Math.floor(r2 / 3) * 3 + Math.floor(c2 / 3);
    if (r2 === r || c2 === c || b2 === b) out.push(j);
  }
  return out;
});

function search(g, limit, found) {
  let best = -1, bestMask = 0, bestN = 10;
  for (let i = 0; i < 81; i++) {
    if (g[i]) continue;
    let used = 0;
    for (const p of PEERS[i]) used |= 1 << g[p];
    const m = ~used & 0x3fe;
    let n = 0; for (let x = m; x; x &= x - 1) n++;
    if (n < bestN) { bestN = n; best = i; bestMask = m; if (n <= 1) break; }
  }
  if (best < 0) { found.push(g.join("")); return 1; }
  if (!bestN) return 0;
  let total = 0;
  for (let d = 1; d <= 9 && total < limit; d++) {
    if (!(bestMask & (1 << d))) continue;
    g[best] = d;
    total += search(g, limit - total, found);
  }
  g[best] = 0;
  return total;
}
function grid(p) {
  if (!/^[0-9]{81}$/.test(p)) return null;
  const g = [...p].map(Number);
  for (let i = 0; i < 81; i++) if (g[i] && PEERS[i].some(j => g[j] === g[i])) return null; // clashing clues
  return g;
}
export function countSolutions(p, limit = 2) {
  const g = grid(p);
  return g ? search(g, limit, []) : 0;
}
export function solve(p) {
  const g = grid(p), found = [];
  if (!g) return null;
  return search(g, 1, found) ? found[0] : null;
}

// Small seeded random generator (mulberry32) and a string hash (FNV-1a) to seed it.
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function seedOf(s) {
  let h = 0x811c9dc5;
  for (const ch of String(s)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}
function perm(n, r) {
  const a = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
// Lines inside a band (or stack) can swap, bands can swap, digits can be relabelled and the grid
// can be transposed. None of this changes how hard the puzzle is or that it has one solution.
function lineOrder(r) {
  const bands = perm(3, r), out = [];
  for (const b of bands) for (const k of perm(3, r)) out.push(b * 3 + k);
  return out;
}
export function shuffle(p, r = Math.random) {
  for (;;) {
    const digits = [0, ...perm(9, r).map(x => x + 1)], rows = lineOrder(r), cols = lineOrder(r), flip = r() < 0.5;
    let out = "";
    for (let i = 0; i < 81; i++) {
      let rr = rows[Math.floor(i / 9)], cc = cols[i % 9];
      if (flip) [rr, cc] = [cc, rr];
      out += digits[+p[rr * 9 + cc]];
    }
    if (out !== p) return out;
  }
}

export function newPuzzle(levelId, r = Math.random) {
  const level = levelOf(levelId).id, list = BANK[level];
  const puzzle = shuffle(list[Math.floor(r() * list.length)], r);
  return { level, puzzle, solution: solve(puzzle) };
}

// Daily puzzles get easier at the start of the week and harder at the end.
const BY_WEEKDAY = ["expert", "easy", "easy", "medium", "medium", "hard", "hard"];
export function dailyLevel(date) {
  const [y, m, d] = date.split("-").map(Number);
  return BY_WEEKDAY[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}
export function dailyPuzzle(date) {
  const r = rng(seedOf("daily:" + date));
  return { ...newPuzzle(dailyLevel(date), r), date };
}
