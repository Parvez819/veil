// Passes for the call relay, used only when two phones can't reach each other directly. The account key stays
// on the server. Phones get a pass that ends by itself after two days, shared by everyone and renewed daily.
// A new pass can take two minutes to work, so it's made well before the old one ends.
const HOUR = 3600e3;
export const LIFE_S = 48 * 3600, RENEW_MS = 24 * HOUR, READY_MS = 3 * 60e3, RETRY_MS = 10 * 60e3;

// state: { list: [{ made, ice }], tried }. Newest first.
export const due = (state, now) => now - (state?.list?.[0]?.made || 0) > RENEW_MS && now - (state?.tried || 0) > RETRY_MS;
// The pass to hand out now, or nothing. With an hour to spare, so a call doesn't lose it halfway.
export function current(state, now) {
  const good = (state?.list || []).filter(p => now - p.made < LIFE_S * 1000 - HOUR);
  return (good.find(p => now - p.made > READY_MS) || good[0])?.ice || [];
}
// Share of this month's free data that's used, looked at twice an hour. Past the mark, video keeps off the relay.
export const USED_MS = 30 * 60e3, TIGHT = .6;
export const lookDue = (state, now) => now - (state?.usedAt || 0) > USED_MS;
export async function usedShare({ app, key, get = fetch }) {
  const r = await get(`https://${app}.metered.live/api/v1/turn/current_usage?secretKey=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`relay usage ${r.status}`);
  const d = await r.json(), all = Number(d.quotaInGB);
  return all > 0 ? Math.min(1, (Number(d.usageInGB) || 0) / all) : 0;
}
// One entry for the browser: direct over UDP first, then the ways that get through strict networks.
export function compact(servers) {
  const turn = (Array.isArray(servers) ? servers : []).filter(s => typeof s?.urls === "string" && /^turns?:/.test(s.urls) && s.username && s.credential);
  if (!turn.length) return [];
  return [{ urls: turn.map(s => s.urls).slice(0, 4), username: String(turn[0].username), credential: String(turn[0].credential) }];
}
export async function newPass({ app, key, get = fetch, now = Date.now() }) {
  const base = `https://${app}.metered.live/api/v1/turn`, signal = AbortSignal.timeout(15000);
  const made = await get(`${base}/credential?secretKey=${encodeURIComponent(key)}`, { method: "POST", signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expiryInSeconds: LIFE_S, label: "app" }) });
  if (!made.ok) throw new Error(`relay pass ${made.status}`);
  const { apiKey } = await made.json();
  const list = await get(`${base}/credentials?apiKey=${encodeURIComponent(apiKey)}`, { signal });
  if (!list.ok) throw new Error(`relay list ${list.status}`);
  const ice = compact(await list.json());
  if (!ice.length) throw new Error("relay gave no addresses");
  return { made: now, ice };
}
