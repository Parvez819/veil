// Turns one due scheduled message into the outbox entry its sender's phone would have written.
// The content is already encrypted for the recipient; nothing here can read it.
const UID = /^[A-Za-z0-9]{10,128}$/, TAG = /^[0-9a-f]{32}$/, ID = /^[A-Za-z0-9-]{3,60}$/;
export function delivery(id, d, now = Date.now()) {
  const r = d?.rec;
  if (!ID.test(id) || !r || typeof r !== "object" || typeof d.uid !== "string" || typeof d.to !== "string" || typeof d.tag !== "string") return null;
  if (!UID.test(d.uid) || !UID.test(d.to) || d.uid === d.to || !TAG.test(d.tag)) return null;
  if (!Number.isInteger(d.at) || d.at > now || r.ts !== d.at || r.id !== id) return null;
  if (typeof r.iv !== "string" || typeof r.ct !== "string" || Object.keys(r).length !== 4) return null;
  const rec = { id: r.id, ts: r.ts, iv: r.iv, ct: r.ct };
  return { path: `outbox/${d.uid}/b/${d.tag}_s.${id}`, data: { tag: d.tag, k: "m", dev: "s." + id, n: 0, ts: d.at, m: [rec] } };
}
