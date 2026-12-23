// Invite codes: shape and reading what people type. Run: node --test tests/invite.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { newInvite, readInvite, showInvite } from "../web/invite.js";

test("codes are 9 characters without look-alikes, and differ", () => {
  const seen = new Set();
  for (let i = 0; i < 300; i++) { const c = newInvite(); assert.match(c, /^[2-9A-HJ-NP-Z]{9}$/); seen.add(c); }
  assert.equal(seen.size, 300);
});
test("a code is read however it was typed", () => {
  assert.equal(readInvite("7kq 4mx 9tb"), "7KQ4MX9TB");
  assert.equal(readInvite(" 7KQ-4MX-9TB "), "7KQ4MX9TB");
  assert.equal(readInvite("7KQ4MX9T"), null);
  assert.equal(readInvite("7KQ4MX9T0"), null, "0 is never used");
  assert.equal(readInvite("rohan@example.com"), null);
  assert.equal(showInvite("7KQ4MX9TB"), "7KQ 4MX 9TB");
});
