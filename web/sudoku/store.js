// Phone-only storage for the game and the door. Test builds set globalThis.__veilNS so several
// test "phones" sharing one browser keep their own data.
export const ns = () => globalThis.__veilNS || "";
const key = k => "sd:" + ns() + k;
const ls = () => { try { return globalThis.localStorage || null; } catch { return null; } };
export function load(k, fallback) {
  try { const v = ls()?.getItem(key(k)); return v == null ? fallback : JSON.parse(v); } catch { return fallback; }
}
export function save(k, value) { try { ls()?.setItem(key(k), JSON.stringify(value)); } catch {} }
export function drop(k) { try { ls()?.removeItem(key(k)); } catch {} }
