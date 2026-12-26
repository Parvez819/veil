// Swipe shapes: reading a finger's path as boxes of a 3x3 grid, shapes that are too easy, and the
// phone-only store that opens the right profile. Run: node --test tests/swipe.test.mjs
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

const mem = new Map();
globalThis.localStorage = { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
const W = await import("../web/swipe.js");
const door = await import("../web/door.js");
const V = await import("../web/crypto.js");
const MIN = 60000, R = { x: 16, y: 98, w: 360, h: 360 };
// A finger moving through the middles of these boxes, a few points per box like a fast swipe gives.
const draw = (seq, r = R, n = 4) => {
  const p = [...seq].map(k => [r.x + r.w * (((k - 1) % 3) + .5) / 3, r.y + r.h * (Math.floor((k - 1) / 3) + .5) / 3]), out = [p[0]];
  for (let i = 1; i < p.length; i++) for (let j = 1; j <= n; j++) out.push([p[i - 1][0] + (p[i][0] - p[i - 1][0]) * j / n, p[i - 1][1] + (p[i][1] - p[i - 1][1]) * j / n]);
  return out;
};
const N = "7415963", S = "321456987";
beforeEach(() => mem.clear());

test("a path is read as the boxes it goes through", () => {
  assert.equal(W.read(draw(N), R), N);
  assert.equal(W.read(draw(S), R), S);
  assert.equal(W.read([draw("1")[0], draw("3")[0]], R), "123", "a fast swipe with only two points still finds the box between");
});

// A hand-drawn version: aim is off a little, corners get cut, the finger trembles. Same results every run.
let seed = 11; const R1 = () => ((seed = (seed * 16807) % 2147483647) / 2147483647), G = () => Math.sqrt(-2 * Math.log(R1() + 1e-9)) * Math.cos(6.283 * R1());
function hand(seq, r = R, aim = .045, cut = 6) {
  const p = [...seq].map(k => [((k - 1) % 3 + .5) / 3 + G() * aim, (Math.floor((k - 1) / 3) + .5) / 3 + G() * aim]), q = [];
  for (let i = 1; i < p.length; i++) for (let j = 0; j < 20; j++) q.push([p[i - 1][0] + (p[i][0] - p[i - 1][0]) * j / 20, p[i - 1][1] + (p[i][1] - p[i - 1][1]) * j / 20]);
  q.push(p.at(-1));
  return q.map((_, i) => { const w = Math.min(cut, i, q.length - 1 - i); let x = 0, y = 0; for (let k = i - w; k <= i + w; k++) { x += q[k][0]; y += q[k][1]; } return [r.x + r.w * x / (2 * w + 1) + G() * 1.5, r.y + r.h * y / (2 * w + 1) + G() * 1.5]; }).filter((_, i, l) => i % 4 === 0 || i === l.length - 1);
}
const LIST = { x: 0, y: 122, w: 390, h: 722 }, SHAPES = { N: "7193", S: "314697", two: "136479", M: "71539", W: "17593", G: "317956", spiral: "1397456" };
const saved = seq => { for (;;) { const a = W.path(hand(seq)), b = W.path(hand(seq)); if (W.same(b, a)) return a + b; } };

test("the same shape is known again when it's drawn by hand, smaller, off to one side or stretched", () => {
  let good = 0, all = 0;
  for (const seq of Object.values(SHAPES)) for (let k = 0; k < 150; k++) {
    const z = .5 + R1() * .5, r = { w: LIST.w * z, h: LIST.h * z }; r.x = LIST.x + (LIST.w - r.w) * R1(); r.y = LIST.y + (LIST.h - r.h) * R1();
    const s = saved(seq), e = hand(seq, r); all++; if (W.isTry(e, LIST) && W.same(W.path(e), s)) good++;
  }
  assert.ok(good / all > .97, `${good} of ${all}`);
});

test("other shapes, and the same one drawn backwards, are not", () => {
  const list = Object.values(SHAPES); let bad = 0, all = 0;
  for (const a of list) { const s = saved(a); for (const b of list) for (let k = 0; k < 40; k++) { if (a === b) { assert.ok(!W.same(W.path(hand([...a].reverse().join(""))), s), "backwards " + a); continue; } all++; if (W.same(W.path(hand(b)), s)) bad++; } }
  assert.ok(bad / all < .005, `${bad} of ${all}`);
  for (let k = 0; k < 300; k++) assert.ok(!W.same(W.path(hand("314697")), W.filler()));
});

test("taps, straight lines and tiny scribbles are never a try", () => {
  assert.equal(W.isTry([[50, 150]], R), false);
  assert.equal(W.isTry(draw("123"), R), false); assert.equal(W.isTry(draw("159"), R), false);
  assert.equal(W.isTry(draw(N, { x: 100, y: 200, w: 60, h: 60 }), R), false);
  assert.equal(W.isTry(draw("14789"), R), true);
});

test("a plain L or Z drawn by hand is still too easy", () => {
  for (const s of ["179", "971", "397", "1379"]) { const t = W.trouble(hand(s, R, .02, 3), R); assert.ok(t, s + " " + t); }
  assert.equal(W.trouble(draw(N), R), null); assert.equal(W.trouble(draw(S), R), null);
});

test("problems are named: short, not reaching every side, too easy", () => {
  assert.equal(W.problem("1478"), "short");
  assert.equal(W.problem("125452"), "short", "going back and forth over four boxes isn't five");
  assert.equal(W.problem("12547"), "span");
  for (const s of ["14789", "98741", "12369", "96321", "36987", "78963", "74123", "32147", "1235789", "9875321"]) assert.equal(W.problem(s), "easy", s);
  for (const s of [N, S, "147896", "12357896", "1478963"]) assert.equal(W.problem(s), null, s);
});

test("a shape for the chat list has to start sideways", () => {
  assert.equal(W.sideways(S), true); assert.equal(W.sideways("2145698"), true);
  assert.equal(W.sideways(N), false); assert.equal(W.sideways("159"), false);
});

const P = seq => W.path(draw(seq)), T = seq => P(seq) + P(seq);

test("a swipe needs a code first and stays apart from it", async () => {
  assert.equal(door.setSwipe(T(N)), false, "no code, no swipe");
  await door.setCode("482916");
  assert.equal(door.hasSwipe(), false); assert.equal(door.checkSwipe(P(N)), null);
  assert.equal(door.setSwipe(T(N)), true); assert.equal(door.hasSwipe(), true);
  assert.equal(door.checkSwipe(P(S)), null, "a wrong one does nothing");
  assert.equal(door.checkSwipe(P(N)), "open");
  assert.equal(await door.check("482916"), "open");
});

test("each profile has its own swipe", async () => {
  await door.setCode("482916"); await door.setCode("593817", "p1");
  door.setSwipe(T(N));
  assert.equal(door.swipeTaken(P(N), "p1"), true); assert.equal(door.swipeTaken(P(N)), false); assert.equal(door.isSwipe(P(N)), true);
  door.setSwipe(T(S), "p1");
  assert.equal(door.checkSwipe(P(S)), "open:p1"); assert.equal(door.checkSwipe(P(N)), "open");
  door.dropDoor("p1"); assert.equal(door.checkSwipe(P(S)), null, "a deleted profile's swipe goes with it");
  door.dropSwipe(); assert.equal(door.hasSwipe(), false); assert.equal(door.checkSwipe(P(N)), null);
});

test("five wrong swipes in ten minutes stop swiping for ten minutes, quietly, and never lock the code", async () => {
  await door.setCode("482916"); door.setSwipe(T(N));
  const t = 1_000_000;
  for (let k = 0; k < 5; k++) door.checkSwipe(P(S), t + k * 1000);
  assert.equal(door.checkSwipe(P(N), t + MIN), null, "paused");
  assert.equal(await door.check("482916", t + MIN), "open", "the code still opens");
  assert.equal(door.checkSwipe(P(N), t + 2 * MIN), "open", "opening with the code ends the pause");
  for (let k = 0; k < 5; k++) door.checkSwipe(P(S), t + 20 * MIN + k * 1000);
  assert.equal(door.checkSwipe(P(N), t + 30 * MIN + 5000), "open");
});

test("wrong codes are still reported after opening with a swipe", async () => {
  await door.setCode("482916"); door.setSwipe(T(N));
  await door.check("000001"); await door.check("000002");
  assert.equal(door.checkSwipe(P(N)), "open"); assert.equal(door.takeFails(), 2);
});

test("hidden chats: swipes are sealed, and what's stored looks the same with or without a decoy one", async () => {
  const mk = () => crypto.subtle.importKey("raw", crypto.getRandomValues(new Uint8Array(32)), "HKDF", false, ["deriveBits", "deriveKey"]);
  const key = await mk(), one = await V.sealSwipes(key, { real: T(S), decoy: W.filler() }), two = await V.sealSwipes(key, { real: T(S), decoy: T("2145698") });
  assert.equal(one.ct.length, two.ct.length);
  assert.equal(W.pick(P(S), await V.openSwipes(key, one)), "real"); assert.equal(W.pick(P("2145698"), await V.openSwipes(key, one)), null);
  assert.equal(W.pick(P("2145698"), await V.openSwipes(key, two)), "decoy");
  assert.ok(!one.ct.includes(P(S))); assert.deepEqual(await V.openSwipes(key, undefined), {});
  await assert.rejects(async () => V.openSwipes(await mk(), one), "another account can't open them");
});

test("one straight swipe to the left, and nothing else, goes back to Sudoku", () => {
  const go = (...p) => p; assert.ok(W.isLeft(go([300, 400], [200, 404], [120, 398]), 180)); assert.ok(W.isLeft(go([300, 400], [180, 440]), 200), "a hand that isn't level"); assert.ok(W.isLeft(go([330, 400], [60, 380]), 600));
  for (const [why, p, ms] of [["to the right", go([120, 400], [300, 400]), 150], ["short", go([300, 400], [250, 400]), 100], ["scrolling", go([300, 700], [260, 300]), 200], ["diagonal", go([300, 300], [150, 420]), 200], ["slow", go([300, 400], [120, 400]), 1200], ["there and back", go([300, 400], [100, 400], [190, 400]), 300], ["a tap", go([300, 400]), 40]]) assert.equal(W.isLeft(p, ms), false, why);
  for (const s of ["321456987", "7415963", "3214789"]) assert.equal(W.isLeft(draw(s), 700), false, "a shape for hidden chats: " + s);
});
