// Shapes drawn with a finger, read as the boxes of a 3x3 grid they go through: 1 2 3 / 4 5 6 / 7 8 9.
// A shape has to reach all four sides of the grid. That way it can be found wherever and however big
// it's drawn, because its own edges say where the grid was.
export const MIN = 5;
const REACH = 0.42; // how close to a box's middle counts, in boxes; a diagonal passes corners at 0.7

const bounds = pts => { let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; for (const [x, y] of pts) { a = Math.min(a, x); b = Math.min(b, y); c = Math.max(c, x); d = Math.max(d, y); } return { x: a, y: b, w: c - a, h: d - b }; };

// With a rectangle the grid is that area. Without one it's fitted around the stroke itself.
export function read(pts, rect = null, reach = REACH) {
  const b = rect || bounds(pts);
  const at = rect ? ([x, y]) => [(x - b.x) / b.w * 3, (y - b.y) / b.h * 3] : ([x, y]) => [.5 + (b.w ? (x - b.x) / b.w * 2 : 1), .5 + (b.h ? (y - b.y) / b.h * 2 : 1)];
  let out = "", last = 0, prev = null;
  const look = (u, v) => {
    const c = Math.floor(u), r = Math.floor(v);
    if (c < 0 || r < 0 || c > 2 || r > 2 || Math.hypot(u - c - .5, v - r - .5) > reach) return;
    const k = r * 3 + c + 1; if (k !== last) { out += k; last = k; }
  };
  for (const p of pts) {
    const q = at(p), n = prev ? Math.min(200, Math.ceil(Math.hypot(q[0] - prev[0], q[1] - prev[1]) / .05)) : 1;
    for (let i = 1; i <= n; i++) prev ? look(prev[0] + (q[0] - prev[0]) * i / n, prev[1] + (q[1] - prev[1]) * i / n) : look(q[0], q[1]);
    prev = q;
  }
  return out.slice(0, 24);
}

export const boxes = s => new Set(s).size;
const spans = s => /[123]/.test(s) && /[789]/.test(s) && /[147]/.test(s) && /[369]/.test(s);
// A plain L any way round, and a plain Z.
const EASY = new Set(["14789", "36987", "12369", "32147", "1235789"].flatMap(s => [s, [...s].reverse().join("")]));
export function problem(s) {
  if (boxes(s) < MIN) return "short";
  if (!spans(s)) return "span";
  return EASY.has(s) ? "easy" : null;
}
// The chat list scrolls up and down, so a shape drawn there has to begin along a row.
export const sideways = s => s.length > 1 && Math.floor((s[0] - 1) / 3) === Math.floor((s[1] - 1) / 3);

// ---------- telling shapes apart ----------
// A swipe is remembered as the path the owner drew, twice, so their own rounded corners are part of it.
// The path is fitted to its own edges, so where and how big it's drawn makes no difference. Two paths are
// compared point by point: the same shape drawn by hand is 0.05 to 0.15 apart, different ones over 0.27.
const POINTS = 40, SAME = .18, CLOSE = .24;
const ABC = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
export function path(pts) {
  const b = bounds(pts), q = pts.map(([x, y]) => [b.w ? (x - b.x) / b.w : .5, b.h ? (y - b.y) / b.h : .5]), at = [0];
  for (let i = 1; i < q.length; i++) at.push(at[i - 1] + Math.hypot(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1]));
  const len = at[at.length - 1]; let out = "", i = 1;
  for (let k = 0; k < POINTS; k++) {
    const t = len * k / (POINTS - 1); while (i < q.length - 1 && at[i] < t) i++;
    const p = q[i - 1], n = q[i] || p, f = (t - at[i - 1]) / ((at[i] - at[i - 1]) || 1);
    for (const c of [0, 1]) out += ABC[Math.max(0, Math.min(63, Math.round((p[c] + (n[c] - p[c]) * f) * 63)))];
  }
  return out;
}
const apart = (a, b) => { let d = 0; for (let i = 0; i < POINTS * 2; i += 2) d += Math.hypot(ABC.indexOf(a[i]) - ABC.indexOf(b[i]), ABC.indexOf(a[i + 1]) - ABC.indexOf(b[i + 1])); return d / 63 / POINTS; };
// saved: one or more paths joined together. Gives the distance to the nearest.
const nearest = (p, saved) => { let d = 9; for (let i = 0; i + POINTS * 2 <= (saved || "").length; i += POINTS * 2) d = Math.min(d, apart(p, saved.slice(i, i + POINTS * 2))); return d; };
export const same = (p, saved) => nearest(p, saved) < SAME;
export const close = (p, saved) => nearest(p, saved) < CLOSE; // too alike to be used for two different things
// all: { name: saved }. The name of the shape this is, or null.
export function pick(p, all) {
  let best = null, d = SAME;
  for (const [k, v] of Object.entries(all)) { const x = nearest(p, v); if (x < d) { d = x; best = k; } }
  return best;
}
// Fills an unused place. It's as long as a real one and no finger could draw it.
export const filler = () => [...crypto.getRandomValues(new Uint8Array(POINTS * 4))].map(b => ABC[b & 63]).join("");

const mid = k => [(k - 1) % 3, Math.floor((k - 1) / 3)];
const PLAIN = [...EASY].map(s => path([...s].map(Number).map(mid))).join("");
// What's wrong with a new shape, if anything. The grid is on screen while it's drawn.
export function trouble(pts, rect) {
  return problem(read(pts, rect, .44)) || (same(path(pts), PLAIN) ? "easy" : null);
}
// Taps, straight lines and tiny scribbles are never a try.
export function isTry(pts, rect) {
  const b = bounds(pts), min = Math.min(rect.w, rect.h) / 4;
  return pts.length > 1 && b.w >= min && b.h >= min && boxes(read(pts, null, .5)) >= 4;
}

// One straight, quick swipe to the left: the way back to Sudoku from anywhere in Messages.
export function isLeft(pts, ms) {
  const [x, y] = pts[0], [u, v] = pts[pts.length - 1], dx = x - u, b = bounds(pts);
  return ms < 800 && dx >= 90 && Math.abs(v - y) <= dx * .4 && b.h <= dx * .5 && b.w <= dx * 1.15;
}

// Follows one finger from where it lands in the area until it lifts. A second finger cancels.
// area(event) gives the element to watch, or null. Nothing is drawn, and taps go on working.
export function follow(root, area, done, move) {
  let pts = null, id = 0, rect = null;
  const add = e => { for (const c of (e.getCoalescedEvents?.() || []).concat(e)) pts.push([c.clientX, c.clientY]); };
  const off = () => { pts = null; removeEventListener("pointermove", mv); removeEventListener("pointerup", up); removeEventListener("pointercancel", off); };
  const mv = e => { if (e.pointerId !== id) return; if (pts.length < 6000) add(e); move?.(pts, rect); };
  const up = e => { if (e.pointerId !== id) return; add(e); const p = pts, r = rect; off(); done(p, r); };
  root.addEventListener("pointerdown", e => {
    if (pts) return off();
    if (e.button) return;
    const el = area(e); if (!el) return;
    const r = el.getBoundingClientRect(); rect = { x: r.left, y: r.top, w: r.width, h: r.height };
    id = e.pointerId; pts = [[e.clientX, e.clientY]]; move?.(pts, rect);
    addEventListener("pointermove", mv); addEventListener("pointerup", up); addEventListener("pointercancel", off);
  });
}
