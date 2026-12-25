// GIFs. Many keyboards paste a link instead of the picture itself; a message that is nothing but such a link
// is shown as the GIF. Only links to the big GIF services count: any other site could use a picture to learn
// who opened a message, and when. Gifs.java holds the same list and does the fetching.
export const GIF_SITES = ["klipy.com", "tenor.com", "giphy.com"];
export const MAX_GIF = 15 * 1024 * 1024;

export function gifLink(text) {
  const s = typeof text === "string" ? text.trim() : ""; if (!s || s.length > 1000 || /\s/.test(s)) return "";
  let u; try { u = new URL(s); } catch { return ""; }
  if (u.protocol !== "https:" || u.username || u.password || u.port || !/\.(gif|webp)$/i.test(u.pathname)) return "";
  return GIF_SITES.some(h => u.hostname === h || u.hostname.endsWith("." + h)) ? s : "";
}
// Whether a picture moves. Redrawing one of these to make it smaller would freeze it.
export function moves(b) {
  const at = (i, t) => [...t].every((c, k) => b[i + k] === c.charCodeAt(0));
  if (at(0, "GIF8")) return true;
  return at(0, "RIFF") && at(8, "WEBP") && at(12, "VP8X") && (b[20] & 2) === 2;
}
