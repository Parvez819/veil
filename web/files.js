// Videos, documents, captions and voice pictures: limits and message bodies. No storage or drawing here.
// Videos and files go to a folder the server empties after 30 days; photos and voice messages stay.
export const MAX_FILE = 25 * 1024 * 1024, KEEP_MS = 30 * 864e5, MAX_PICK = 10, BARS = 40;
const MAX_POSTER = 16000, MAX_CAPTION = 1000;

export function sizeText(n) {
  if (n < 1024 * 1000) return `${Math.max(1, Math.round(n / 1024))} KB`;
  const mb = n / 1048576; return `${mb < 10 ? Math.round(mb * 10) / 10 : Math.round(mb)} MB`;
}
export function kindText(name) { const m = /\.([A-Za-z0-9]{1,5})$/.exec(name || ""); return m ? m[1].toUpperCase() : "File"; }
export function cleanName(name) {
  const s = String(name || "").replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "").replace(/[\\/:*?"<>|]+/g, "_").replace(/^[._\s]+/, "").trim();
  if (!s) return "file";
  if (s.length <= 100) return s;
  const dot = s.lastIndexOf("."), end = dot > 0 && s.length - dot <= 8 ? s.slice(dot) : "";
  return s.slice(0, 100 - end.length) + end;
}
const okMime = m => (/^[a-z]+\/[a-z0-9.+-]{1,80}$/i.test(m || "") ? m.toLowerCase() : "application/octet-stream");
function check(bytes, what) {
  if (!(bytes > 0)) throw new Error(`This ${what} is empty.`);
  if (bytes > MAX_FILE) throw new Error(what === "video" ? "Videos can be up to 25 MB. Try a shorter one." : "Files can be up to 25 MB.");
}
export function fileBody({ fileId, name, mime, bytes }) {
  check(bytes, "file"); const n = cleanName(name);
  return { t: "file", f: fileId, n, m: okMime(mime), s: bytes, x: `File: ${n}. Update the app to open it.` };
}
export function videoBody({ fileId, mime, w, h, ms, bytes, poster }) {
  check(bytes, "video");
  const b = { t: "video", f: fileId, m: okMime(mime), w, h, d: Math.round(ms), s: bytes, x: "Video. Update the app to watch it." };
  if (poster && poster.length <= MAX_POSTER) b.p = poster;
  return b;
}
export function withCaption(body, text) { const c = String(text || "").trim().slice(0, MAX_CAPTION); return c ? { ...body, c } : body; }
export const isTemp = body => body?.t === "file" || body?.t === "video";
export const isGone = (it, now = Date.now()) => isTemp(it.body) && now - it.ts > KEEP_MS;

// Loudness over time, squeezed into 40 digits that travel inside the encrypted message.
export function packLevels(list) {
  const out = [], top = Math.max(...list, 0);
  for (let i = 0; i < BARS; i++) {
    const a = Math.floor(i * list.length / BARS), b = Math.max(a + 1, Math.floor((i + 1) * list.length / BARS));
    out.push(top ? Math.round(9 * Math.max(0, ...list.slice(a, b)) / top) : 0);
  }
  return out.join("");
}
export const levels = s => (/^[0-9]{40}$/.test(s || "") ? [...s].map(Number) : [..."3465738642573846527384653728465738264537"].map(Number));
export function clock(ms) { const s = Math.floor(Math.max(0, ms) / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; }
export function kindOf(file, asked) {
  if (asked === "file") return "file";
  if (/^image\/(jpeg|png|webp|gif|heic|heif|avif|bmp)$/i.test(file.type)) return "img";
  return /^video\//i.test(file.type) ? "video" : "file";
}

// Phones write where a video was filmed into its index ("moov"). Blanks those notes in place, so every
// other byte keeps its position and the video still plays. Returns whether anything was found.
export function stripPlace(u) {
  const dv = new DataView(u.buffer, u.byteOffset, u.byteLength); let found = false;
  const walk = (from, to, on) => {
    for (let p = from; p + 8 <= to;) {
      let n = dv.getUint32(p), head = 8; const type = String.fromCharCode(...u.subarray(p + 4, p + 8));
      if (n === 1 && p + 16 <= to) { n = dv.getUint32(p + 8) * 2 ** 32 + dv.getUint32(p + 12); head = 16; } else if (n === 0) n = to - p;
      if (n < head || p + n > to) return;
      on(type, p + head, p + n, p + 4); p += n;
    }
  };
  const blank = (a, b, at) => { u.set([0x66, 0x72, 0x65, 0x65], at); u.fill(0, a, b); found = true; }; // "free": players skip it
  walk(0, u.length, (t, a, b) => {
    if (t === "moov") walk(a, b, (t2, a2, b2, at2) => {
      if (t2 === "meta") blank(a2, b2, at2);
      else if (t2 === "udta") walk(a2, b2, (t3, a3, b3, at3) => { if (["\xa9xyz", "loci", "meta"].includes(t3)) blank(a3, b3, at3); });
    });
  });
  return found;
}
