// Photo sharing rules. Photos are resized on the phone (unless "Send smaller copies" is off),
// sealed like any other file (crypto.js), and sent as an "img" message.

export const MAX_SIDE = 1920;
export const MAX_PHOTO_BYTES = 100 * 1024 * 1024;
const TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];

// Scales width and height so the longest side is at most MAX_SIDE; never enlarges.
export function fitSize(w, h, max = MAX_SIDE) {
  const k = Math.min(1, max / Math.max(w, h));
  return { w: Math.round(w * k), h: Math.round(h * k) };
}

export function photoBody({ fileId, mime, w, h, bytes }) {
  if (!TYPES.includes(mime)) throw new Error("Only image files can be sent here.");
  if (bytes > MAX_PHOTO_BYTES) throw new Error("Files over 100 MB can't be sent.");
  return { t: "img", f: fileId, m: mime, w, h, s: bytes };
}
