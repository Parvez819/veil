// Private marks: things one person sets for themselves (pins, mutes, stars, "delete for me" and so on),
// plus small rules for reactions, editing and forwarding. No storage or drawing here.
const KEYS = ["pin", "mute", "arch", "clear", "un", "star", "gone"];
const EDIT_MS = 15 * 60 * 1000;
export const EMOJI = ["❤️", "👍", "😂", "😮", "😢", "🙏"];
export const MORE = ["🎉", "🔥", "👏", "😍", "😊", "😎", "🤔", "😅", "🥳", "😡", "😴", "🤯", "💯", "✅", "❌", "👀", "🙌", "💪", "🤝", "🌹", "😘", "🤗", "😭", "👌"];

export function cleanMarks(o) {
  const out = {};
  for (const k of KEYS) {
    out[k] = {};
    const v = o && typeof o === "object" ? o[k] : null;
    if (!v || typeof v !== "object" || Array.isArray(v)) continue;
    for (const [id, x] of Object.entries(v)) {
      if (k === "star") { if (x && typeof x.p === "string" && Number.isFinite(x.t)) out.star[id] = { p: x.p, t: x.t }; }
      else if (Number.isFinite(x)) out[k][id] = x;
    }
  }
  return out;
}
export const isMuted = (m, id, now = Date.now()) => (m.mute[id] || 0) > now;

const okEmoji = e => typeof e === "string" && e.length > 0 && e.length <= 12 && !/[<>&"'\s\w]/.test(e);
// Reactions on one message: theirs first, same emoji counted together.
export function chips(mine, theirs, key) {
  const out = [];
  for (const [set, me] of [[theirs, false], [mine, true]]) {
    const e = set?.[key]; if (!okEmoji(e)) continue;
    const c = out.find(x => x.e === e);
    if (c) { c.n++; c.mine ||= me; } else out.push({ e, n: 1, mine: me });
  }
  return out;
}
export const canEdit = (it, me, now = Date.now()) => it.from === me && !it.del && it.body?.t === "text" && now - it.ts <= EDIT_MS;

// A forwarded copy carries the content only: no quote, timer or edit mark from the first chat.
export function forwardBody(body, fileId = null) {
  const { r, e, ed, ...b } = body;
  return fileId ? { ...b, f: fileId, fw: 1 } : { ...b, fw: 1 };
}
