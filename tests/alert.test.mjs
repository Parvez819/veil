// What the server hands to Google for an alert. Run: node --test tests/alert.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { alertData, isDead } from "../functions/alert.js";

const RESERVED = /^(from|message_type|collapse_key|google.*|gcm.*)$/i; // Google rejects the whole alert if one of these is a key
const msg = alertData({ from: "aaaaaaaaaaaa", to: "bbbbbbbbbbbb", name: "Raaz" });
const own = alertData({ from: "aaaaaaaaaaaa", to: "aaaaaaaaaaaa", name: "" });

test("no key is a word Google keeps for itself, and every value is text", () => {
  for (const d of [msg, own]) for (const [k, v] of Object.entries(d)) { assert.ok(!RESERVED.test(k), `"${k}" is reserved`); assert.equal(typeof v, "string"); }
});
test("a message alert says who wrote and to whom; alerting yourself is a test", () => {
  assert.equal(msg.t, "msg"); assert.equal(msg.by, "aaaaaaaaaaaa"); assert.equal(msg.to, "bbbbbbbbbbbb"); assert.equal(msg.name, "Raaz"); assert.equal(own.t, "test");
});
test("the phone reads only what the server sends", () => {
  const java = fs.readFileSync("android/app/src/main/java/app/veil/chat/VeilMessagingService.java", "utf8");
  const reads = [...java.matchAll(/d\.get\("([^"]+)"\)/g)].map(m => m[1]);
  assert.ok(reads.includes("by")); for (const k of reads) assert.ok(k in msg, `the phone looks for "${k}", which is never sent`);
});
test("a phone is only forgotten when Google says it's gone, not when our alert was wrong", () => {
  assert.equal(isDead("messaging/registration-token-not-registered"), true); assert.equal(isDead("messaging/invalid-registration-token"), true);
  for (const c of ["messaging/invalid-argument", "messaging/mismatched-credential", "messaging/internal-error", undefined]) assert.equal(isDead(c), false);
});
test("the sender uses these rules", () => {
  const js = fs.readFileSync("functions/index.js", "utf8"); assert.match(js, /data: alertData\(/); assert.match(js, /isDead\(/);
});
test("the phone alerts for hidden chats, and stays silent only for blocked and muted ones", () => {
  const java = fs.readFileSync("android/app/src/main/java/app/veil/chat/VeilMessagingService.java", "utf8");
  assert.match(java, /foreground && !MainActivity\.covered && Notify\.isActive\(this, to\) && !MainActivity\.unseen\.contains\(from\)/);
  const app = fs.readFileSync("web/app.js", "utf8"); assert.ok(!/Hidden (and blocked )?chats (never|stay silent)/.test(app), "no leftover promise that hidden chats are silent");
});
