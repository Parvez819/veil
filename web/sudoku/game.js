// One Sudoku game: the board, notes, mistakes, hints, score and clock. No DOM.
import { levelOf, PEERS } from "./engine.js";

const FIELDS = ["v", "level", "puzzle", "solution", "daily", "values", "notes", "sel", "mistakes", "hints",
  "seconds", "score", "secondChance", "done", "lost", "scored", "history"];

export class Game {
  static create({ level, puzzle, solution, daily = null }) {
    return Object.assign(new Game(), {
      v: 1, level, puzzle, solution, daily, values: [...puzzle].map(Number), notes: Array(81).fill(0), sel: -1,
      mistakes: 0, hints: 3, seconds: 0, score: 0, secondChance: false, done: false, lost: false, scored: [], history: [],
    });
  }
  // Returns null for anything that isn't a saved game, so a damaged save just starts fresh.
  static from(json) {
    if (!json || json.v !== 1 || !/^[0-9]{81}$/.test(json.puzzle || "") || !/^[1-9]{81}$/.test(json.solution || "")) return null;
    const g = new Game();
    for (const k of FIELDS) g[k] = JSON.parse(JSON.stringify(json[k] ?? null));
    if (!Array.isArray(g.values) || g.values.length !== 81 || !Array.isArray(g.notes)) return null;
    g.scored = g.scored || []; g.history = g.history || [];
    return g;
  }
  toJSON() { const o = {}; for (const k of FIELDS) o[k] = JSON.parse(JSON.stringify(this[k] ?? null)); return o; }

  get given() { return this._given && this._gp === this.puzzle ? this._given : (this._gp = this.puzzle, this._given = [...this.puzzle].map(c => c !== "0")); }
  get mult() { return levelOf(this.level).mult; }
  answer(i) { return +this.solution[i]; }
  wrong(i) { return !!this.values[i] && this.values[i] !== this.answer(i); }
  locked(i, check) { return this.given[i] || (check && this.values[i] === this.answer(i)); }
  isSolved() { return this.values.every((v, i) => v === this.answer(i)); }
  filled(d) { return this.values.reduce((n, v, i) => n + (v === d && v === this.answer(i)), 0); }
  over() { return this.done || this.lost; }

  select(i) { this.sel = i; }
  remember() { this.history.push({ values: this.values.slice(), notes: this.notes.slice() }); if (this.history.length > 100) this.history.shift(); }

  input(d, { notesMode = false, autoNotes = true, checkMistakes = true, limit = 3 } = {}) {
    const i = this.sel;
    if (i < 0 || this.over() || this.locked(i, checkMistakes)) return "ignored";
    if (notesMode) {
      if (this.values[i]) return "ignored";
      this.remember();
      this.notes[i] ^= 1 << d;
      return "note";
    }
    if (this.values[i] === d) return "ignored";
    this.remember();
    this.values[i] = d; this.notes[i] = 0;
    if (d === this.answer(i)) {
      if (!this.scored.includes(i)) { this.scored.push(i); this.score += 50 * this.mult; }
      if (autoNotes) this.clearNotes(i, d);
      this.finishIfSolved();
      return "placed";
    }
    if (!checkMistakes) return "placed";
    this.mistakes++;
    if (limit && this.mistakes >= limit) this.lost = true;
    return "wrong";
  }
  clearNotes(i, d) { for (const p of PEERS[i]) this.notes[p] &= ~(1 << d); }
  finishIfSolved() {
    if (!this.isSolved()) return;
    this.done = true;
    this.score += Math.max(0, 600 * this.mult - this.seconds);
  }
  erase({ checkMistakes = true } = {}) {
    const i = this.sel;
    if (i < 0 || this.over() || this.locked(i, checkMistakes) || (!this.values[i] && !this.notes[i])) return false;
    this.remember();
    this.values[i] = 0; this.notes[i] = 0;
    return true;
  }
  // Undo brings back numbers and notes. Mistakes, hints and points stay as they were.
  undo() {
    const h = this.history.pop();
    if (!h || this.over()) return false;
    this.values = h.values; this.notes = h.notes;
    return true;
  }
  hint() {
    if (this.hints <= 0 || this.over()) return -1;
    let i = this.sel;
    if (i < 0 || this.given[i] || this.values[i] === this.answer(i)) i = this.values.findIndex((v, k) => v !== this.answer(k));
    if (i < 0) return -1;
    this.hints--;
    this.values[i] = this.answer(i); this.notes[i] = 0; this.sel = i;
    if (!this.scored.includes(i)) this.scored.push(i); // hints earn no points
    this.clearNotes(i, this.values[i]);
    this.finishIfSolved();
    return i;
  }
  useSecondChance(limit = 3) {
    if (!this.lost || this.secondChance) return false;
    this.lost = false; this.secondChance = true; this.mistakes = Math.max(0, limit - 1);
    return true;
  }
  tick(sec = 1) { if (!this.over()) this.seconds += sec; }
}
