// The secret door: a 6-digit code typed into Sudoku's search bar opens the messenger.
// The code is kept on this phone only, as a salted PBKDF2 hash. A wrong code never shows an error:
// the caller closes the app as if it crashed.
import { load, save } from "./sudoku/store.js";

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

export async function setCode(c) {
  if (isWeakCode(c)) return false;
  const salt = crypto.getRandomValues(new Uint8Array(16));
  save("door", { v: 1, salt: b64(salt), hash: b64(await derive(c, salt)) });
  return true;
}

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
  if (!/^\d{6}$/.test(code) || !same(await derive(code, unb64(stored.salt)), unb64(stored.hash))) return wrong(true);
  save("door:pending", (g.fails || []).length);
  save("door:guard", { fails: [], until: 0 });
  return "open";
}

// How many wrong tries happened before the last successful open. Reported once.
export function takeFails() {
  const n = load("door:pending", 0) || 0;
  save("door:pending", 0);
  return n;
}
