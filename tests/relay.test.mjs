// The relay's passes: renewed in time, never handed out expired, and the key never leaves the server.
// Run: node --test tests/relay.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as R from "../functions/relay.js";
const H = 3600e3, now = 1e12, ice = n => [{ urls: ["turn:x:80"], username: n, credential: "c" }];
const SERVERS = [{ urls: "stun:s:80" }, { urls: "turn:g:80", username: "u", credential: "p" }, { urls: "turn:g:80?transport=tcp", username: "u", credential: "p" }, { urls: "turn:g:443", username: "u", credential: "p" }, { urls: "turns:g:443?transport=tcp", username: "u", credential: "p" }];

test("renewed once a day, and not over and over when it fails", () => {
  assert.equal(R.due(null, now), true); assert.equal(R.due({ list: [{ made: now - 2 * H }] }, now), false); assert.equal(R.due({ list: [{ made: now - 25 * H }] }, now), true);
  assert.equal(R.due({ tried: now - 60e3 }, now), false); assert.equal(R.due({ tried: now - 11 * 60e3 }, now), true);
});
test("a pass that's too new waits while the older one still works, an ended one is never given", () => {
  const list = [{ made: now - 30e3, ice: ice("new") }, { made: now - 25 * H, ice: ice("old") }];
  assert.equal(R.current({ list }, now)[0].username, "old"); assert.equal(R.current({ list }, now + 4 * 60e3)[0].username, "new");
  assert.equal(R.current({ list: [list[0]] }, now)[0].username, "new", "better than none"); assert.deepEqual(R.current({ list: [{ made: now - 47.5 * H, ice: ice("x") }] }, now), []); assert.deepEqual(R.current(null, now), []);
});
test("asks for a pass that ends by itself, and keeps only what the browser needs", async () => {
  const asked = [], get = async (u, o = {}) => { asked.push([u, o]); return { ok: true, json: async () => (o.method === "POST" ? { apiKey: "short", username: "u", password: "p" } : SERVERS) }; };
  const p = await R.newPass({ app: "puzzle1", key: "S&K", get, now });
  assert.match(asked[0][0], /^https:\/\/puzzle1\.metered\.live\/.*secretKey=S%26K$/); assert.equal(JSON.parse(asked[0][1].body).expiryInSeconds, 172800);
  assert.deepEqual(p.ice, [{ urls: SERVERS.slice(1).map(s => s.urls), username: "u", credential: "p" }]); assert.ok(!JSON.stringify(p).includes("S&K") && !JSON.stringify(p).includes("short"));
  await assert.rejects(R.newPass({ app: "a", key: "k", get: async () => ({ ok: false, status: 402 }) })); assert.deepEqual(R.compact({ error: "x" }), []);
});
test("the key is only in the server's settings, never in the app, its answers or its logs", () => {
  const js = fs.readFileSync("functions/index.js", "utf8"), app = ["app", "call", "main", "config"].map(f => fs.readFileSync(`web/${f}.js`, "utf8")).join();
  assert.equal((js.match(/METERED_SECRET/g) || []).length, 1); assert.ok(!/metered/i.test(app)); assert.ok(!/console\.\w+\([^)]*METERED/.test(js));
  assert.match(fs.readFileSync("firestore.rules", "utf8"), /match \/databases/); assert.ok(!/relay/.test(fs.readFileSync("firestore.rules", "utf8")), "no rule opens the stored pass to phones");
});
test("knows when most of the month is used, so video leaves the rest to voices", async () => {
  const get = d => async () => ({ ok: true, json: async () => d }); assert.equal(await R.usedShare({ app: "a", key: "k", get: get({ quotaInGB: .5, usageInGB: .4 }) }), .8); assert.equal(await R.usedShare({ app: "a", key: "k", get: get({ quotaInGB: .5, usageInGB: 9 }) }), 1); assert.equal(await R.usedShare({ app: "a", key: "k", get: get({}) }), 0);
  assert.equal(R.lookDue({}, now), true); assert.equal(R.lookDue({ usedAt: now - 60e3 }, now), false); assert.ok(.8 > R.TIGHT);
});
