// A call from ring to goodbye, with pretend phones, connections and time. Run: node --test tests/call.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import * as C from "../web/call.js";

// Time that only moves when told to.
function clock() {
  let t = 1_000_000, id = 0; const q = new Map();
  return { now: () => t, wait: (f, ms) => { q.set(++id, { at: t + ms, f }); return id; }, stop: i => q.delete(i),
    async go(ms) { const end = t + ms; for (;;) { await settle(); const next = [...q].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at)[0]; if (!next) break; q.delete(next[0]); t = Math.max(t, next[1].at); next[1].f(); } t = end; await settle(); } };
}
const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
class RTC {
  static all = []; constructor(cfg) { this.cfg = cfg; this.connectionState = "new"; this.added = []; this.got = []; RTC.all.push(this); }
  addTrack(t) { this.added.push(t); }
  addTransceiver(kind, o) { return this.line(kind, o.direction); }
  line(kind, direction) { const x = { direction, receiver: { track: { kind } }, sender: { track: null, set: [], async replaceTrack(n) { this.track = n; this.set.push(n && n.id); }, getParameters: () => ({ encodings: [{}] }), async setParameters(p) { this.params = p.encodings[0]; } } }; (this.lines ||= []).push(x); return x; }
  getTransceivers() { return this.lines || []; } getSenders() { return []; }
  async getStats() { return new Map(Object.entries(this.stats || {})); }
  async createOffer(o = {}) { this.offers = (this.offers || 0) + 1; return { type: "offer", sdp: `offer${this.offers}${o.iceRestart ? "r" : ""}` }; }
  async createAnswer() { return { type: "answer", sdp: "answer-to-" + this.remoteDescription.sdp }; }
  async setLocalDescription(d) { this.localDescription = d; this.onicecandidate?.({ candidate: { candidate: "cand-" + d.sdp, sdpMid: "0", sdpMLineIndex: 0 } }); }
  async setRemoteDescription(d) { this.remoteDescription = d; if (d.type === "offer" && !this.lines) this.line("video", "recvonly"); }
  async addIceCandidate(c) { if (!this.remoteDescription) throw new Error("too early"); this.got.push(c.candidate); }
  close() { this.closed = true; } state(s) { this.connectionState = s; this.onconnectionstatechange?.(); }
}
let shots = 0; const cam = log => async face => { const t = { id: `${face}${++shots}`, kind: "video", enabled: true, stopped: false, stop() { this.stopped = true; log?.push("off " + this.id); } }; log?.push("on " + t.id); return { t, getTracks: () => [t], getVideoTracks: () => [t] }; };
const stream = () => { const t = { enabled: true, stopped: false, stop() { this.stopped = true; } }; return { t, getTracks: () => [t] }; };
function pair({ micA, micB, link = true, camA, camB, video = false, lite = () => false } = {}) {
  const k = clock(), sA = stream(), sB = stream(), log = { a: [], b: [], fromA: [], fromB: [] }; RTC.all = [];
  const base = { id: "call1", RTC, lite, now: k.now, wait: k.wait, stop: k.stop };
  const a = C.createCall({ ...base, role: "a", video, cam: camA || cam(), mic: micA || (async () => sA), on: (s, w) => log.a.push(w ? `${s}:${w}` : s), post: b => { log.fromA.push(b); if (link) b_.got(JSON.parse(JSON.stringify(b))); } });
  const b_ = C.createCall({ ...base, role: "b", cam: camB || cam(), mic: micB || (async () => sB), on: (s, w) => log.b.push(w ? `${s}:${w}` : s), post: b => { log.fromB.push(b); if (link) a.got(JSON.parse(JSON.stringify(b))); } });
  return { k, a, b: b_, sA, sB, log, pcs: () => RTC.all };
}
const upCall = async () => { const p = pair(); await p.a.call(); p.b.ring(); await p.k.go(500); await p.b.answer(); await p.k.go(500); p.pcs().forEach(x => x.state("connected")); await p.k.go(300); return p; };

test("ring, answer, talk, hang up", async () => {
  const p = await upCall();
  assert.deepEqual(p.log.a, ["calling", "ringing", "joining", "up"]); assert.deepEqual(p.log.b, ["in", "joining", "up"]);
  const [x, y] = p.pcs(); assert.equal(x.remoteDescription.sdp, "answer-to-offer1"); assert.deepEqual(y.got, ["cand-offer1"]); assert.deepEqual(x.got, ["cand-answer-to-offer1"]);
  await p.k.go(65000); p.b.end(); await settle();
  assert.equal(p.log.a.at(-1), "over:end"); assert.equal(p.a.secs(), 65); assert.ok(p.sA.t.stopped && p.sB.t.stopped && x.closed && y.closed);
});
test("nobody answers: it stops by itself after a minute, on both phones", async () => {
  const p = pair(); await p.a.call(); p.b.ring(); await p.k.go(C.RING_MS - 1000);
  assert.equal(p.a.st, "ringing"); assert.equal(p.b.st, "in"); await p.k.go(2000);
  assert.equal(p.log.a.at(-1), "over:miss"); assert.equal(p.log.b.at(-1), "over:miss"); assert.ok(p.sA.t.stopped);
});
test("turned down, cancelled, and the microphone never opens until it's answered", async () => {
  let asked = 0; const p = pair({ micB: async () => { asked++; return stream(); } }); await p.a.call(); p.b.ring(); await p.k.go(3000); assert.equal(asked, 0);
  p.b.end(); await settle(); assert.equal(p.log.a.at(-1), "over:no"); assert.equal(p.a.secs(), 0);
  const q = pair(); await q.a.call(); q.b.ring(); await q.k.go(3000); q.a.end(); await settle(); assert.equal(q.log.b.at(-1), "over:miss");
});
test("the caller's phone dies while ringing: the other one stops ringing", async () => {
  const p = pair({ link: false }); await p.a.call(); p.b.got(p.log.fromA[0]); p.b.ring(); await p.k.go(C.LOST_MS + 100); assert.equal(p.log.b.at(-1), "over:miss");
});
test("no microphone: the call never starts, or the caller is told", async () => {
  const no = async () => { throw new Error("denied"); };
  const p = pair({ micA: no }); await p.a.call(); assert.equal(p.log.a.at(-1), "over:mic"); assert.equal(p.log.fromA.length, 0);
  const q = pair({ micB: no }); await q.a.call(); q.b.ring(); await q.k.go(100); await q.b.answer(); await settle(); assert.equal(q.log.b.at(-1), "over:mic"); assert.equal(q.a.st, "over");
});
test("a lost connection is made again, whoever notices", async () => {
  for (const who of [0, 1]) {
    const p = await upCall(), [x, y] = p.pcs(); (who ? y : x).state("disconnected"); await p.k.go(C.RETRY_MS + 500);
    if (who) x.connectionState = "disconnected"; await p.k.go(600);
    assert.equal((who ? p.b : p.a).st, "again");
    if (!who) { assert.equal(x.localDescription.sdp, "offer2r"); assert.equal(y.remoteDescription.sdp, "offer2r"); assert.equal(x.remoteDescription.sdp, "answer-to-offer2r"); }
    x.state("connected"); y.state("connected"); assert.equal(p.a.st, "up"); assert.equal(p.b.st, "up"); await p.k.go(C.GIVE_UP_MS + 1000); assert.equal(p.a.st, "up", "no leftover timer ends it");
  }
});
test("a short gap doesn't restart anything, a long one ends the call", async () => {
  const p = await upCall(), [x, y] = p.pcs(); x.state("disconnected"); await p.k.go(1000); x.state("connected"); await p.k.go(5000); assert.equal(x.offers, 1); assert.equal(p.a.st, "up");
  x.state("failed"); y.state("failed"); await p.k.go(C.GIVE_UP_MS + 500); assert.equal(p.log.a.at(-1), "over:fail");
});
test("never connects at all: gives up", async () => {
  const p = pair(); await p.a.call(); p.b.ring(); await p.k.go(300); await p.b.answer(); await p.k.go(C.GIVE_UP_MS + 500); assert.equal(p.log.a.at(-1), "over:fail"); assert.equal(p.a.secs(), 0);
});
test("notes about another call, or repeats, change nothing", async () => {
  const p = await upCall(); p.a.got({ c: "other", r: "b", s: "end", w: "no" }); p.a.got(p.log.fromB.at(-1)); await settle(); assert.equal(p.a.st, "up"); assert.equal(p.pcs()[0].got.length, 1);
});
test("mute switches the microphone off without ending anything, also before it's answered", async () => {
  const p = await upCall(); p.a.mute(true); assert.equal(p.sA.t.enabled, false); p.a.mute(false); assert.equal(p.sA.t.enabled, true);
  const q = pair(); q.a.mute(true); await q.a.call(); assert.equal(q.sA.t.enabled, false);
});
test("old notes don't ring, a wrong clock doesn't stop a real call", () => {
  const now = 5e9; assert.equal(C.isLive(now - 5000, 0, now), true); assert.equal(C.isLive(now - 3600e3, 0, now), false);
  assert.equal(C.isLive(now - 3600e3, now - 3600e3, now), false, "the same old note again"); assert.equal(C.isLive(now - 3590e3, now - 3600e3, now), true, "it keeps changing");
  assert.notEqual(C.keepsMine("aa", "bb"), C.keepsMine("bb", "aa"));
});
test("what stays in the chat reads right for both people, and in older versions", () => {
  assert.equal(C.record("x", "end", 720).x, "Voice call, 12 min"); assert.equal(C.record("x", "miss", 0).x, "Missed voice call"); assert.equal(C.describe(C.record("x", "fail", 0), false).line, "Didn't connect");
  const miss = C.record("x", "miss", 0), no = C.record("x", "no", 0), busy = C.record("x", "busy", 0);
  assert.deepEqual(C.describe(miss, false), { title: "Missed voice call", line: "Tap to call back", missed: true }); assert.equal(C.describe(miss, true).line, "No answer");
  assert.equal(C.describe(no, true).line, "Declined"); assert.equal(C.describe(busy, true).line, "On another call"); assert.equal(C.describe(busy, false).missed, true);
  assert.equal(C.clock(252), "4:12"); assert.equal(C.clock(3725), "1:02:05"); assert.equal(C.long(3600), "1 hr"); assert.equal(C.long(45), "45 sec");
});
test("waits for a way through the network, and goes on without one", async () => {
  const p = pair(); let give; const slow = C.createCall({ id: "c9", role: "a", RTC, now: p.k.now, wait: p.k.wait, stop: p.k.stop, mic: async () => stream(), on() {}, post() {}, ice: () => new Promise(r => { give = r; }) });
  RTC.all = []; slow.call(); await settle(); assert.equal(RTC.all.length, 0); give([{ urls: "turn:x" }]); await settle(); assert.deepEqual(RTC.all[0].cfg.iceServers, [{ urls: "turn:x" }]);
  const q = C.createCall({ id: "c8", role: "a", RTC, now: p.k.now, wait: p.k.wait, stop: p.k.stop, mic: async () => stream(), on() {}, post() {}, ice: async () => { throw new Error("no"); } }); RTC.all = []; await q.call(); assert.deepEqual(RTC.all[0].cfg.iceServers, []);
  let g2; const s = stream(), end = C.createCall({ id: "c7", role: "a", RTC, now: p.k.now, wait: p.k.wait, stop: p.k.stop, mic: async () => s, on() {}, post() {}, ice: () => new Promise(r => { g2 = r; }) }); RTC.all = []; end.call(); await settle(); end.end(); g2([]); await settle(); assert.equal(RTC.all.length, 0, "cancelled meanwhile: nothing opens"); assert.ok(s.t.stopped);
});

test("video can be turned on and off by either side in any call, without a new connection", async () => {
  const p = await upCall(), [x, y] = p.pcs(); assert.equal(x.lines[0].direction, "sendrecv"); assert.equal(y.lines[0].direction, "sendrecv", "the other side can send too"); assert.equal(p.b.theirCam, false);
  assert.equal(await p.a.setCam(true), true); await p.k.go(300); assert.equal(p.a.cam, true); assert.equal(p.b.theirCam, true); assert.equal(p.b.cam, false, "their own camera stays off"); assert.match(x.lines[0].sender.track.id, /^user/);
  await p.b.setCam(true); await p.k.go(300); assert.equal(p.a.theirCam, true); const t = x.lines[0].sender.track;
  await p.a.setCam(false); await p.k.go(300); assert.equal(p.b.theirCam, false); assert.ok(t.stopped, "the camera is really off"); assert.equal(x.lines[0].sender.track, null); assert.equal(x.offers, 1); assert.ok(p.a.wasVideo && p.b.wasVideo);
});
test("a video call: the picture is ready while it rings, and nobody sees it before it's answered", async () => {
  const p = pair({ video: true }); await p.a.setCam(true); await p.a.call(); assert.equal(p.log.fromA[0].v, 1); p.b.ring(); await p.k.go(500); assert.equal(p.a.cam, true); assert.ok(p.a.preview); assert.equal(p.b.cam, false); assert.equal(p.pcs().length, 1);
  await p.b.answer(); await p.b.setCam(true); await p.k.go(500); p.pcs().forEach(c => c.state("connected")); await p.k.go(300); assert.ok(p.a.theirCam && p.b.theirCam); assert.match(p.pcs()[0].lines[0].sender.track.id, /^user/); assert.match(p.pcs()[1].lines[0].sender.track.id, /^user/);
});
test("switching between front and back closes one camera before opening the other", async () => {
  const log = [], p = pair({ camA: cam(log) }); await p.a.call(); await p.a.setCam(true); await p.a.flip(); assert.deepEqual(log.map(s => s.replace(/\d+/, "")), ["on user", "off user", "on environment"]); assert.equal(p.a.face, "environment"); assert.match(p.pcs()[0].lines[0].sender.track.id, /^environment/);
  p.a.end(); assert.match(log.at(-1), /^off environment/);
});
test("no camera, or only one: the call goes on", async () => {
  let n = 0; const p = await upCall(), only = pair({ camA: async f => { n++; if (f === "environment") throw new Error("none"); return cam()(f); } }); await only.a.call(); await only.a.setCam(true); assert.equal(await only.a.flip(), false); assert.equal(only.a.face, "user"); assert.equal(only.a.cam, true, "back to the one that works");
  const none = pair({ camA: async () => { throw new Error("no"); } }); await none.a.call(); assert.equal(await none.a.setCam(true), false); assert.equal(none.a.cam, false); assert.equal(none.a.st, "calling"); p.a.end();
});
test("hanging up while the camera opens leaves no camera on", async () => {
  let give; const log = [], p = pair({ camA: () => new Promise(r => { give = async () => r(await cam(log)("user")); }) }); await p.a.call(); const q = p.a.setCam(true); await settle(); p.a.end(); await give(); assert.equal(await q, false); assert.match(log.at(-1), /^off/); assert.equal(p.a.cam, false);
});
test("lighter video when saving data, and lightest through the relay", async () => {
  const relayed = { T: { type: "transport", selectedCandidatePairId: "P" }, P: { type: "candidate-pair", localCandidateId: "L", remoteCandidateId: "R" }, L: { candidateType: "srflx" }, R: { candidateType: "relay" } };
  const run = async (lite, stats) => { const p = pair({ lite: () => lite }); await p.a.call(); p.b.ring(); await p.k.go(300); await p.b.answer(); await p.k.go(300); p.pcs()[0].stats = stats; p.pcs().forEach(c => c.state("connected")); await p.k.go(300); await p.a.setCam(true); await settle(); return [p.pcs()[0].lines[0].sender.params.maxBitrate, p.a.relayed]; };
  const [full, d] = await run(false), [less] = await run(true), [relay, r] = await run(false, relayed); assert.ok(full > less && less > relay, [full, less, relay].join()); assert.equal(d, false); assert.equal(r, true); assert.ok(relay <= 160000);
});
test("what a video call leaves in the chat", () => {
  assert.equal(C.record("x", "end", 60, true).x, "Video call, 1 min"); assert.deepEqual(C.describe(C.record("x", "miss", 0, true), false), { title: "Missed video call", line: "Tap to call back", missed: true });
});
