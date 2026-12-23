// The secret door: a 6-digit code typed into Sudoku's search bar opens the messenger.
// The code is kept on this phone only, as a salted PBKDF2 hash. A wrong code never shows an error:
// the caller closes the app as if it crashed.
import { load, save, drop } from "./sudoku/store.js";

const ROUNDS = 100000, WINDOW = 10 * 60000, MAX_WRONG = 5;
const b64 = u8 => btoa(String.fromCharCode(...u8));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

async function derive(code, salt) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(code), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: ROUNDS }, k, 256));
}
function same(a, b) {
  if (a.length !== b.length) return false;
  let x = 0; for (let i = 0; i < a.length; i++) x |= a[i] ^ b[i];
  return x === 0;
}

export const hasCode = () => !!load("door", null)?.hash;

// Refuses anything that isn't 6 digits, one digit repeated, straight runs (wrapping too) and short repeats.
export function isWeakCode(c) {
  if (!/^\d{6}$/.test(c)) return true;
  if (/^(\d)\1{5}$/.test(c)) return true;
  if ("012345678901234".includes(c) || "987654321098765".includes(c)) return true;
  return c.slice(0, 2).repeat(3) === c || c.slice(0, 3).repeat(2) === c;
}

// "" is the main profile; every extra profile has its own id and its own code.
const extra = () => load("doors", {}) || {};
export const doorIds = () => Object.keys(extra());
export const doorOf = id => (id ? extra()[id] : load("door", null)) || null;
export function putDoor(id, entry) { save("doors", { ...extra(), [id]: { salt: entry.salt, hash: entry.hash } }); }
export function dropDoor(id) { const d = extra(); delete d[id]; save("doors", d); }
const opens = async (code, e) => !!e?.hash && same(await derive(code, unb64(e.salt)), unb64(e.hash));

// Which profile a code opens: "" for the main one, an id for another, null for none.
// Every entry is always checked, so timing doesn't show which one matched.
async function whose(code) {
  const ids = ["", ...doorIds()];
  const hits = await Promise.all(ids.map(id => opens(code, doorOf(id))));
  const i = hits.indexOf(true);
  return i < 0 ? null : ids[i];
}
export async function codeTaken(c, mine = "") { const w = await whose(c); return w !== null && w !== mine; }

export async function setCode(c, id = "") {
  if (isWeakCode(c) || (await codeTaken(c, id))) return false;
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const entry = { salt: b64(salt), hash: b64(await derive(c, salt)) };
  if (id) putDoor(id, entry); else save("door", { v: 1, ...entry });
  return true;
}

// Moving between profiles reloads the page. The note that lets it open uncovered is used once and expires.
export const setGo = (id, now = Date.now()) => save("door:go", { id, t: now });
export function takeGo(now = Date.now()) {
  const g = load("door:go", null); drop("door:go");
  return g && Math.abs(now - g.t) < 20000 ? g.id : null;
}
export const lastProfile = () => load("door:last", "") || "";
export const setLast = id => save("door:last", id);
// Deleted profiles, so an old copy on the server never brings one back.
export const isGone = id => (load("door:gone", []) || []).includes(id);
export const markGone = id => save("door:gone", [...(load("door:gone", []) || []), id]);

// guard.fails: every wrong try, for the count shown after the next open.
// guard.n: wrong codes actually checked; 5 within 10 minutes locks the door for 10 minutes from the 5th.
// Tries during a lockout are not checked, so they never make it longer.
export async function check(text, now = Date.now()) {
  const stored = load("door", null);
  const g = load("door:guard", { fails: [], until: 0 });
  const wrong = checked => {
    g.fails = [...(g.fails || []), { t: now, c: checked }].slice(-50);
    if (checked && g.fails.filter(f => f.c && now - f.t < WINDOW).length >= MAX_WRONG) g.until = now + WINDOW;
    save("door:guard", g);
    return "crash";
  };
  if (!stored?.hash) return "crash";
  if (g.until && now < g.until) return wrong(false);
  const code = String(text ?? "");
  const id = /^\d{6}$/.test(code) ? await whose(code) : null;
  if (id === null) return wrong(true);
  save("door:pending", (g.fails || []).length);
  save("door:guard", { fails: [], until: 0 });
  return id ? "open:" + id : "open";
}

// How many wrong tries happened before the last successful open. Reported once.
export function takeFails() {
  const n = load("door:pending", 0) || 0;
  save("door:pending", 0);
  return n;
}
