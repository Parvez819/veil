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
  async createOffer(o = {}) { this.offers = (this.offers || 0) + 1; return { type: "offer", sdp: `offer${this.offers}${o.iceRestart ? "r" : ""}` }; }
  async createAnswer() { return { type: "answer", sdp: "answer-to-" + this.remoteDescription.sdp }; }
  async setLocalDescription(d) { this.localDescription = d; this.onicecandidate?.({ candidate: { candidate: "cand-" + d.sdp, sdpMid: "0", sdpMLineIndex: 0 } }); }
  async setRemoteDescription(d) { this.remoteDescription = d; }
  async addIceCandidate(c) { if (!this.remoteDescription) throw new Error("too early"); this.got.push(c.candidate); }
  close() { this.closed = true; } state(s) { this.connectionState = s; this.onconnectionstatechange?.(); }
}
const stream = () => { const t = { enabled: true, stopped: false, stop() { this.stopped = true; } }; return { t, getTracks: () => [t] }; };
function pair({ micA, micB, link = true } = {}) {
  const k = clock(), sA = stream(), sB = stream(), log = { a: [], b: [], fromA: [], fromB: [] }; RTC.all = [];
  const base = { id: "call1", RTC, now: k.now, wait: k.wait, stop: k.stop };
  const a = C.createCall({ ...base, role: "a", mic: micA || (async () => sA), on: (s, w) => log.a.push(w ? `${s}:${w}` : s), post: b => { log.fromA.push(b); if (link) b_.got(JSON.parse(JSON.stringify(b))); } });
  const b_ = C.createCall({ ...base, role: "b", mic: micB || (async () => sB), on: (s, w) => log.b.push(w ? `${s}:${w}` : s), post: b => { log.fromB.push(b); if (link) a.got(JSON.parse(JSON.stringify(b))); } });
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
