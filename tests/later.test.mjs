// Scheduled messages: quick picks, calendar, wording, and what the server job is allowed to deliver.
// Run: node --test tests/later.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { quickPicks, monthGrid, whenText, stepTime, tooSoon } from "../web/later.js";
import { delivery } from "../functions/deliver.js";

const at = (...a) => new Date(...a).getTime();
test("quick picks are always in the future and never repeat", () => {
  const wed = at(2026, 11, 23, 12, 0);
  assert.deepEqual(quickPicks(wed).map(p => p.at), [at(2026, 11, 23, 21), at(2026, 11, 24, 8), at(2026, 11, 28, 8)]);
  assert.deepEqual(quickPicks(at(2026, 11, 23, 20, 45)).map(p => p.at), [at(2026, 11, 24, 8), at(2026, 11, 28, 8)], "tonight is over");
  assert.deepEqual(quickPicks(at(2026, 11, 27, 12)).map(p => p.at), [at(2026, 11, 27, 21), at(2026, 11, 28, 8)], "on Sunday, tomorrow is Monday");
  assert.deepEqual(quickPicks(at(2026, 11, 23, 1)).map(p => p.at)[1], at(2026, 11, 24, 8));
});
test("the calendar starts on Monday", () => {
  const g = monthGrid(2026, 11);
  assert.equal(g.filter(d => !d).length, 1); assert.equal(g[1], 1); assert.equal(g.at(-1), 31);
  assert.equal(monthGrid(2027, 0).indexOf(1), 4);
  assert.equal(monthGrid(2028, 1).at(-1), 29);
});
test("times are named plainly", () => {
  const now = at(2026, 11, 23, 12);
  assert.match(whenText(at(2026, 11, 23, 21), now), /^Today, 9:00/); assert.match(whenText(at(2026, 11, 24, 8), now), /^Tomorrow, 8:00/);
  assert.match(whenText(at(2026, 11, 25, 8, 30), now), /25.*8:30/); assert.match(whenText(at(2027, 2, 1, 8), now), /2027/);
});
test("the time wheel wraps", () => {
  assert.deepEqual(stepTime({ h: 23, m: 55 }, "m", 1), { h: 23, m: 0 }); assert.deepEqual(stepTime({ h: 8, m: 0 }, "m", -1), { h: 8, m: 55 });
  assert.deepEqual(stepTime({ h: 11, m: 5 }, "h", 1), { h: 0, m: 5 }, "hours stay on their side of noon"); assert.deepEqual(stepTime({ h: 12, m: 5 }, "h", -1), { h: 23, m: 5 });
  assert.equal(tooSoon(1000, 1000), true); assert.equal(tooSoon(1000 + 60000, 1000), false);
});
const good = { uid: "uAbcdefghij1", to: "uZyxwvutsrq2", tag: "a".repeat(32), at: 5000, rec: { id: "mb1-Abc123", ts: 5000, iv: "AAAA", ct: "BBBB" } };
test("the server turns a due message into one ordinary outbox entry", () => {
  const d = delivery("mb1-Abc123", good, 6000);
  assert.equal(d.path, `outbox/${good.uid}/b/${good.tag}_s.mb1-Abc123`);
  assert.deepEqual(d.data, { tag: good.tag, k: "m", dev: "s.mb1-Abc123", n: 0, ts: 5000, m: [good.rec] });
});
test("the server refuses anything early or malformed", () => {
  assert.equal(delivery("mb1-Abc123", good, 4000), null, "not due");
  for (const bad of [{ uid: "../x" }, { tag: "x/y" }, { rec: { ...good.rec, ts: 1 } }, { rec: { ...good.rec, del: 1 } }, { rec: null }, { to: good.uid }, { rec: { ...good.rec, id: "other" } }])
    assert.equal(delivery("mb1-Abc123", { ...good, ...bad }, 6000), null, JSON.stringify(bad));
});
