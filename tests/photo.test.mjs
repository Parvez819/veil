// Photo sharing rules: sizes, allowed types, and the "Send smaller copies" resize. Run: node --test tests/photo.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { fitSize, photoBody, MAX_PHOTO_BYTES, MAX_SIDE } from "../web/photo.js";

test("the longest side is capped at 1920 px and the ratio is kept", () => {
  assert.equal(MAX_SIDE, 1920);
  assert.deepEqual(fitSize(4000, 3000), { w: 1920, h: 1440 });
  assert.deepEqual(fitSize(3000, 4000), { w: 1440, h: 1920 });
});

test("a photo already small enough keeps its size", () => {
  assert.deepEqual(fitSize(800, 600), { w: 800, h: 600 });
});

test("a photo body carries the file id, type and size", () => {
  const b = photoBody({ fileId: "p1", mime: "image/jpeg", w: 800, h: 600, bytes: 12345 });
  assert.deepEqual(b, { t: "img", f: "p1", m: "image/jpeg", w: 800, h: 600, s: 12345 });
});

test("a file over 100 MB is refused", () => {
  assert.equal(MAX_PHOTO_BYTES, 100 * 1024 * 1024);
  assert.throws(() => photoBody({ fileId: "p1", mime: "image/jpeg", w: 1, h: 1, bytes: MAX_PHOTO_BYTES + 1 }), /100 MB/);
});

test("only common image types are accepted", () => {
  assert.throws(() => photoBody({ fileId: "p1", mime: "application/pdf", w: 1, h: 1, bytes: 10 }), /image/);
  assert.equal(photoBody({ fileId: "p1", mime: "image/png", w: 1, h: 1, bytes: 10 }).m, "image/png");
});
