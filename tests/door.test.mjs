// The secret door: code storage, weak codes, crash on a wrong code, lockout, failed-attempt count.
// Run: node --test tests/door.test.mjs
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

const mem = new Map();
globalThis.localStorage = { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
const door = await import("../web/door.js");
const MIN = 60000;
beforeEach(() => mem.clear());

test("weak codes are refused and a good one is accepted", () => {
  for (const c of ["000000", "111111", "123456", "654321", "012345", "789012", "121212", "123123", "12345", "12a456"]) assert.ok(door.isWeakCode(c), c);
  assert.equal(door.isWeakCode("482916"), false);
});

test("the code is stored only as a salted hash", async () => {
  assert.equal(door.hasCode(), false);
  assert.equal(await door.setCode("482916"), true);
  assert.equal(door.hasCode(), true);
  const raw = [...mem.values()].join(" ");
  assert.ok(!raw.includes("482916"));
  assert.equal(await door.setCode("111111"), false, "weak code not saved");
});

test("right code opens, anything else crashes", async () => {
  await door.setCode("482916");
  assert.equal(await door.check("482916"), "open");
  assert.equal(await door.check("482917"), "crash");
  assert.equal(await door.check("abc"), "crash");
});

test("typo then right code opens", async () => {
  await door.setCode("482916");
  const t = 1_000_000;
  assert.equal(await door.check("482910", t), "crash");
  assert.equal(await door.check("482916", t + 5000), "open");
});

test("five wrong codes in ten minutes lock the door, even for the right code, until ten minutes pass", async () => {
  await door.setCode("482916");
  const t = 1_000_000;
  for (let k = 0; k < 5; k++) assert.equal(await door.check("00000" + k, t + k * MIN), "crash");
  const fifth = t + 4 * MIN;
  assert.equal(await door.check("482916", fifth + MIN), "crash", "locked");
  assert.equal(await door.check("482916", fifth + 5 * MIN), "crash", "still locked, and this try must not extend it");
  assert.equal(await door.check("482916", fifth + 10 * MIN + 1000), "open");
});

test("wrong codes spread over more than ten minutes don't lock the door", async () => {
  await door.setCode("482916");
  const t = 1_000_000;
  for (let k = 0; k < 5; k++) await door.check("11111" + k, t + k * 3 * MIN);
  assert.equal(await door.check("482916", t + 12 * MIN + 1), "open");
});

test("failed attempts since the last open are reported once", async () => {
  await door.setCode("482916");
  const t = 1_000_000;
  await door.check("000001", t); await door.check("000002", t + 1000); await door.check("000003", t + 2000);
  assert.equal(await door.check("482916", t + 3000), "open");
  assert.equal(door.takeFails(), 3);
  assert.equal(door.takeFails(), 0);
});

test("without a code nothing opens", async () => {
  assert.equal(await door.check("482916"), "crash");
});

test("each extra profile has its own code, and codes never clash", async () => {
  await door.setCode("482916");
  assert.equal(await door.setCode("739104", "p1"), true);
  assert.equal(await door.check("739104"), "open:p1");
  assert.equal(await door.check("482916"), "open");
  assert.equal(await door.codeTaken("739104"), true);
  assert.equal(await door.codeTaken("739104", "p1"), false, "a profile may keep its own code");
  assert.equal(await door.codeTaken("482916", "p1"), true);
  assert.equal(await door.setCode("482916", "p2"), false, "another profile's code is refused");
  assert.equal(await door.setCode("739104"), false, "the main code can't take a profile's code either");
  assert.equal(await door.setCode("518273", "p1"), true);
  assert.equal(await door.check("739104"), "crash", "the old code stops working");
  assert.equal(await door.check("518273"), "open:p1");
});

test("a profile's code can be carried to another phone and removed", async () => {
  await door.setCode("482916"); await door.setCode("518273", "p1");
  const e = door.doorOf("p1");
  assert.ok(!JSON.stringify(e).includes("518273"), "only a salted hash is kept");
  door.dropDoor("p1"); assert.equal(door.doorOf("p1"), null);
  assert.equal(await door.check("518273"), "crash");
  door.putDoor("p1", e); assert.equal(await door.check("518273"), "open:p1");
  door.dropDoor("p1");
});
