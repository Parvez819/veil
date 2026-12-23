// Dates and times for scheduled messages, in the phone's own time zone.
export const MAX_AHEAD = 365 * 864e5;
export const tooSoon = (at, now = Date.now()) => at < now + 60000;
const day = (d, add, h) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + add, h).getTime();
export function quickPicks(now = Date.now()) {
  const d = new Date(now), wd = d.getDay(), toMon = (8 - wd) % 7 || 7, out = [];
  if (now < day(d, 0, 21) - 30 * 60000) out.push({ label: "Tonight", at: day(d, 0, 21) });
  out.push({ label: "Tomorrow morning", at: day(d, 1, 8) });
  if (toMon !== 1) out.push({ label: "Monday morning", at: day(d, toMon, 8) });
  return out;
}
// Days of a month in calendar order, weeks starting on Monday; nulls fill the first week.
export function monthGrid(y, m) {
  const lead = (new Date(y, m, 1).getDay() + 6) % 7, n = new Date(y, m + 1, 0).getDate();
  return [...Array(lead).fill(null), ...Array.from({ length: n }, (_, i) => i + 1)];
}
export const timeText = at => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
export function dayText(at, now = Date.now()) {
  const a = new Date(at), n = new Date(now), diff = Math.round((day(a, 0, 12) - day(n, 0, 12)) / 864e5);
  if (diff === 0) return "Today"; if (diff === 1) return "Tomorrow";
  const y = a.getFullYear() === n.getFullYear() ? "" : " " + a.getFullYear();
  return `${a.toLocaleDateString([], { weekday: "short" })} ${a.getDate()} ${a.toLocaleDateString([], { month: "short" })}${y}`;
}
export const whenText = (at, now = Date.now()) => `${dayText(at, now)}, ${timeText(at)}`;
export function stepTime({ h, m }, part, by) {
  if (part === "m") return { h, m: (m + by * 5 + 60) % 60 };
  const half = h >= 12 ? 12 : 0; // AM/PM has its own switch
  return { h: half + ((h - half + by + 12) % 12), m };
}
