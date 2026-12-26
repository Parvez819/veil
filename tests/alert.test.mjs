// What the server hands to Google for an alert. Run: node --test tests/alert.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { alertData, callData, CALL_ID, isDead } from "../functions/alert.js";

const RESERVED = /^(from|message_type|collapse_key|google.*|gcm.*)$/i; // Google rejects the whole alert if one of these is a key
const msg = alertData({ from: "aaaaaaaaaaaa", to: "bbbbbbbbbbbb", name: "Raaz" });
const ring = callData({ kind: "ring", from: "aaaaaaaaaaaa", to: "bbbbbbbbbbbb", c: "abc123", at: 5 });
const own = alertData({ from: "aaaaaaaaaaaa", to: "aaaaaaaaaaaa", name: "" });

test("no key is a word Google keeps for itself, and every value is text", () => {
  for (const d of [msg, own, ring]) for (const [k, v] of Object.entries(d)) { assert.ok(!RESERVED.test(k), `"${k}" is reserved`); assert.equal(typeof v, "string"); }
});
test("a message alert says who wrote and to whom; alerting yourself is a test", () => {
  assert.equal(msg.t, "msg"); assert.equal(msg.by, "aaaaaaaaaaaa"); assert.equal(msg.to, "bbbbbbbbbbbb"); assert.equal(msg.name, "Raaz"); assert.equal(own.t, "test");
});
test("the phone reads only what the server sends", () => {
  const java = fs.readFileSync("android/app/src/main/java/app/veil/chat/VeilMessagingService.java", "utf8");
  const reads = [...java.matchAll(/d\.get\("([^"]+)"\)/g)].map(m => m[1]);
  assert.ok(reads.includes("by")); for (const k of reads) assert.ok(k in msg || k in ring, `the phone looks for "${k}", which is never sent`);
});
test("a phone is only forgotten when Google says it's gone, not when our alert was wrong", () => {
  assert.equal(isDead("messaging/registration-token-not-registered"), true); assert.equal(isDead("messaging/invalid-registration-token"), true);
  for (const c of ["messaging/invalid-argument", "messaging/mismatched-credential", "messaging/internal-error", undefined]) assert.equal(isDead(c), false);
});
test("the sender uses these rules", () => {
  const js = fs.readFileSync("functions/index.js", "utf8"); assert.match(js, /data: .*alertData\(/); assert.match(js, /isDead\(/);
});
test("the phone alerts for hidden chats, and stays silent only for blocked and muted ones", () => {
  const java = fs.readFileSync("android/app/src/main/java/app/veil/chat/VeilMessagingService.java", "utf8");
  assert.match(java, /foreground && !MainActivity\.covered && Notify\.isActive\(this, to\) && !MainActivity\.unseen\.contains\(from\)/);
  const app = fs.readFileSync("web/app.js", "utf8"); assert.ok(!/Hidden (and blocked )?chats (never|stay silent)/.test(app), "no leftover promise that hidden chats are silent");
});
test("a call alert never says who or what it is, only which call", () => {
  assert.deepEqual(ring, { t: "ring", by: "aaaaaaaaaaaa", to: "bbbbbbbbbbbb", c: "abc123", at: "5" }); assert.ok(CALL_ID.test("abc123")); for (const x of ["", "a b", "x".repeat(65), "a'b"]) assert.ok(!CALL_ID.test(x), x);
  // A call may look like a phone call, but nothing shown mentions messages, the app's own name or the caller.
  const read = f => fs.readFileSync(`android/app/src/main/java/app/veil/chat/${f}.java`, "utf8"), java = ["Ringer", "CallService", "CallFace", "RingActivity"].map(read).join();
  for (const t of java.match(/"[^"]*"/g)) assert.ok(!/\b(messages?|chat|voice|veil)\b/i.test(t.replace(/app\.veil\.chat/g, "")), `the phone would show ${t}`);
  for (const [, t] of java.matchAll(/setContent(?:Title|Text)\(([^)]*)\)/g)) assert.ok(/^("(Incoming call|Call in progress|Missed call|Puzzle in progress|Tap to go back to your game)"|name|TITLE|TEXT)$/.test(t), `shown: ${t}`);
  for (const [, t] of java.matchAll(/String name = ([^;]*);/g)) assert.ok(/^(name\w*For\(c, \w+\)|Ringer\.activeName\(c\))$/.test(t), `the name comes from ${t}`);
});
test("older apps still get plain message alerts from the new server", () => {
  const js = fs.readFileSync("functions/index.js", "utf8"); assert.match(js, /push\(from, to, kind \? \{ kind, c \} : null\)/); assert.match(js, /call \? callData\(.*: alertData\(\{ from, to, name \}\)/);
});
