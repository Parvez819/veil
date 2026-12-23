// Private marks (pins, stars and so on) and reactions. Run: node --test tests/marks.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanMarks, isMuted, chips, canEdit, forwardBody } from "../web/marks.js";
test("damaged marks never break the app", () => {
  for (const x of [null, 1, "a", {}, { pin: [], star: "x", mute: { a: "b" } }]) { const m = cleanMarks(x); assert.deepEqual(Object.keys(m).sort(), ["arch", "clear", "gone", "mute", "pin", "star", "un"]); assert.deepEqual(m.mute, {}); }
  assert.deepEqual(cleanMarks({ pin: { a: 5 }, star: { k: { p: "x", t: 1 }, z: 3 } }).star, { k: { p: "x", t: 1 } });
});
test("mutes end", () => { const m = cleanMarks({ mute: { a: 100, b: 9e15 } }); assert.equal(isMuted(m, "a", 99), true); assert.equal(isMuted(m, "a", 100), false); assert.equal(isMuted(m, "b", 1e13), true); assert.equal(isMuted(m, "c", 1), false); });
test("reactions are grouped", () => {
  assert.deepEqual(chips({ k: "❤️" }, { k: "❤️" }, "k"), [{ e: "❤️", n: 2, mine: true }]);
  assert.deepEqual(chips({ k: "❤️" }, { k: "👍" }, "k"), [{ e: "👍", n: 1, mine: false }, { e: "❤️", n: 1, mine: true }]);
  assert.deepEqual(chips({}, { k: "<b>x</b> and more" }, "k"), [], "only a short emoji is accepted from the other side");
});
test("only your own recent text can be edited", () => {
  const it = { from: "me", ts: 0, body: { t: "text", x: "a" } };
  assert.equal(canEdit(it, "me", 14 * 60000), true); assert.equal(canEdit(it, "me", 15 * 60000 + 1), false); assert.equal(canEdit(it, "you", 1), false);
  assert.equal(canEdit({ ...it, body: { t: "img" } }, "me", 1), false); assert.equal(canEdit({ ...it, del: true }, "me", 1), false);
});
test("a forwarded message leaves its history behind", () => {
  assert.deepEqual(forwardBody({ t: "text", x: "hi", r: { x: "secret" }, e: 300, ed: 1 }), { t: "text", x: "hi", fw: 1 });
  assert.deepEqual(forwardBody({ t: "img", f: "old", m: "image/png", w: 1, h: 2, s: 3, e: 5 }, "new"), { t: "img", f: "new", m: "image/png", w: 1, h: 2, s: 3, fw: 1 });
});
