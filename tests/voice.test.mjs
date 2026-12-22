// Voice messages: the rules for a recording before it is sent. Run: node --test tests/voice.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { pickAudioType, voiceBody, MAX_VOICE_MS } from "../web/voice.js";

test("prefers Opus in WebM, then MP4, when the device can record it", () => {
  const can = t => t === "audio/mp4";
  assert.equal(pickAudioType(can), "audio/mp4");
  assert.equal(pickAudioType(() => true), "audio/webm;codecs=opus");
});

test("returns an empty type when nothing can be recorded", () => {
  assert.equal(pickAudioType(() => false), "");
});

test("a recording of up to two minutes becomes a voice message body", () => {
  const b = voiceBody({ fileId: "f1", ms: 42000, mime: "audio/webm" });
  assert.deepEqual(b, { t: "voice", f: "f1", d: 42000, m: "audio/webm" });
});

test("a recording longer than the limit is refused", () => {
  assert.equal(MAX_VOICE_MS, 2 * 60 * 1000);
  assert.throws(() => voiceBody({ fileId: "f1", ms: MAX_VOICE_MS + 1, mime: "audio/webm" }), /2 minutes/);
});

test("an empty recording is refused", () => {
  assert.throws(() => voiceBody({ fileId: "f1", ms: 0, mime: "audio/webm" }), /empty/);
});
