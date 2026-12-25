// One call between two people, seen from one phone. The sound goes straight from phone to phone (WebRTC).
// This file only decides what happens when; the app gives it a way to post sealed notes to the other phone
// (post), the microphone (mic), the browser's connection class (RTC) and helpers for finding a way (ice). Notes replace each other, so each
// one carries everything the other side needs. Only the caller ever makes offers.
// Every call has a place for a picture from the start, empty until someone turns their camera on, so video
// can come and go without connecting again. m: 1 in a note while that side's camera is on.
//   caller:  { c: call id, r: "a", s: "ring" | "up" | "end", o: { n, sdp }, i: { n, l }, b: beat, v: 1 for a video call }
//   other:   { c, r: "b", s: "ringing" | "ans" | "end", a: { n, sdp }, i: { n, l }, q: times it asked for a new offer }
//   the end: { c, r, s: "end", w: "end" | "miss" | "no" | "busy" | "fail" }
export const RING_MS = 60000;   // how long a call rings
export const BEAT_MS = 10000;   // while ringing, the caller shows it's still there
export const LOST_MS = 27000;   // no sign of the caller for this long: stop ringing
export const RETRY_MS = 2500;   // a short gap in the sound isn't worth a new connection
export const GIVE_UP_MS = 30000; // can't connect, or can't reconnect

// Whether a ringing note is about now. Phones' clocks can be wrong, so a note that keeps changing counts too.
export const isLive = (ts, seen, now = Date.now()) => Math.abs(now - ts) < RING_MS + 15000 || (!!seen && seen !== ts);
// Both called each other at the same moment: the smaller id stays the caller.
export const keepsMine = (me, peer) => me < peer;

export function createCall({ id, role, post, on, mic, RTC, ice = async () => [], cam = null, video = false, lite = () => false, changed = () => {}, play = () => {}, now = Date.now, wait = setTimeout, stop = clearTimeout }) {
  const me = { id, role, st: "new", why: "", upAt: 0, endAt: 0, muted: false, cam: false, theirCam: false, face: "user", preview: null, wasVideo: !!video, relayed: false };
  let pc = null, stream = null, out = { c: id, r: role }, n = 0, cands = [], theirN = 0, offer = null, asked = 0, seenAsk = 0, used = 0, pend = null, chain = Promise.resolve(), line = null, shots = Promise.resolve();
  if (video) out.v = 1;
  const T = {}, set = (k, f, ms) => { stop(T[k]); T[k] = wait(f, ms); }, clear = k => { stop(T[k]); delete T[k]; };
  const over = () => me.st === "over";
  const say = (st, why = "") => { if (over() || (me.st === st && me.why === why)) return; me.st = st; me.why = why; on(st, why); };
  const flush = () => { clear("post"); post({ ...out }); };
  const soon = () => { if (!T.post && !over()) set("post", () => { delete T.post; flush(); }, 200); };

  async function make() {
    const servers = await ice().catch(() => []); if (over()) return;
    pc = new RTC({ iceServers: servers, bundlePolicy: "max-bundle" });
    for (const t of stream.getTracks()) { t.enabled = !me.muted; pc.addTrack(t, stream); }
    if (role === "a") { line = pc.addTransceiver("video", { direction: "sendrecv" }); await showCam(); }
    pc.onicecandidate = e => { if (!e.candidate || !e.candidate.candidate) return; cands.push({ candidate: e.candidate.candidate, sdpMid: e.candidate.sdpMid, sdpMLineIndex: e.candidate.sdpMLineIndex }); out.i = { n: role === "a" ? n : theirN, l: [...cands] }; soon(); };
    pc.ontrack = e => play(e.track);
    pc.onconnectionstatechange = () => {
      const s = pc?.connectionState; if (over()) return;
      if (s === "connected") { way(); clear("give"); clear("retry"); clear("ring"); clear("beat"); if (!me.upAt) me.upAt = now(); say("up"); if (role === "a" && out.s !== "up") { out.s = "up"; soon(); } }
      else if (s === "disconnected") { if (!T.retry) set("retry", () => { delete T.retry; recover(); }, RETRY_MS); }
      else if (s === "failed") { clear("retry"); recover(); }
    };
  }
  // Clear speech needs little, and some calls go through a relay with a monthly limit.
  const cap = (sender, o) => { try { const p = sender.getParameters(); if (p.encodings?.[0]) { Object.assign(p.encodings[0], o); sender.setParameters(p).catch(() => {}); } } catch {} };
  function thrift() {
    for (const x of pc?.getSenders?.() || []) if (x.track?.kind === "audio") cap(x, { maxBitrate: 28000 });
    if (line && me.cam) cap(line.sender, me.relayed ? { maxBitrate: 140000, maxFramerate: 15, scaleResolutionDownBy: 4 } : lite() ? { maxBitrate: 380000, maxFramerate: 24, scaleResolutionDownBy: 2 } : { maxBitrate: 1300000, maxFramerate: 30, scaleResolutionDownBy: 1 });
  }
  // Whether this connection goes straight to the other phone or through the relay.
  async function way() {
    try {
      const all = await pc.getStats(); let pair = null;
      all.forEach(x => { if (x.type === "transport" && x.selectedCandidatePairId) pair = all.get(x.selectedCandidatePairId); });
      const was = me.relayed; me.relayed = [pair?.localCandidateId, pair?.remoteCandidateId].some(i => all.get(i)?.candidateType === "relay");
      if (was !== me.relayed) changed();
    } catch {}
    if (!over()) thrift();
  }
  // Puts my picture into the call, or takes it out.
  async function showCam() {
    if (!line) return;
    await line.sender.replaceTrack(me.preview?.getVideoTracks()[0] || null).catch(() => {}); thrift();
  }
  const shut = () => { me.preview?.getTracks().forEach(t => t.stop()); me.preview = null; me.cam = false; };
  async function shoot(want, face) {
    if (over() || (want === me.cam && face === me.face)) return me.cam === want;
    let ok = true; const old = me.face; shut();
    if (want) {
      const open = async f => { const x = await cam(f); if (over()) { x.getTracks().forEach(t => t.stop()); return false; } me.preview = x; me.face = f; me.cam = me.wasVideo = true; return true; };
      try { ok = await open(face); } catch { ok = false; if (face !== old && !over()) await open(old).catch(() => {}); } // phones open one camera at a time
    }
    if (over()) return false;
    await showCam(); if (me.cam) out.m = 1; else delete out.m;
    if (out.s && !over()) flush();
    changed(); return ok;
  }
  function recover() {
    if (over() || pc?.connectionState === "connected") return;
    if (me.upAt) say("again");
    if (!T.give) set("give", () => finish("fail"), GIVE_UP_MS);
    if (role === "a") makeOffer(true).catch(() => finish("fail")); else { out.q = ++asked; flush(); }
  }
  async function makeOffer(again = false) {
    n++; cands = []; delete out.i;
    const d = await pc.createOffer(again ? { iceRestart: true } : {});
    if (over()) return;
    await pc.setLocalDescription(d);
    out.o = { n, sdp: d.sdp }; flush();
  }
  async function takeCands(i, want) {
    if (!i || i.n !== want || !pc?.remoteDescription) return;
    for (; used < i.l.length; used++) await pc.addIceCandidate(i.l[used]).catch(() => {});
  }
  async function takeOffer() {
    if (!offer || offer.n <= theirN || over()) return;
    const o = offer; cands = []; used = 0; delete out.i; theirN = o.n;
    await pc.setRemoteDescription({ type: "offer", sdp: o.sdp });
    if (!line && (line = pc.getTransceivers().find(x => x.receiver?.track?.kind === "video") || null)) { line.direction = "sendrecv"; await showCam(); }
    const d = await pc.createAnswer(); await pc.setLocalDescription(d);
    if (over()) return;
    out.s = "ans"; out.a = { n: o.n, sdp: d.sdp }; flush();
    await takeCands(pend, theirN);
  }
  async function openMic() {
    try { stream = await mic(); } catch { stream = null; }
    if (stream && over()) { stream.getTracks().forEach(t => t.stop()); stream = null; }
    return !!stream;
  }
  async function got(b) {
    if (over() || !b || b.c !== id || b.r === role) return;
    if (b.s === "end") return finish(b.w || "end", false);
    if (!!b.m !== me.theirCam) { me.theirCam = !!b.m; if (b.m) me.wasVideo = true; changed(); }
    if (role === "a") {
      if (b.s === "ringing") { if (me.st === "calling") say("ringing"); return; }
      if (b.s !== "ans") return;
      if (b.a && b.a.n === n && theirN !== n) {
        theirN = n; used = 0;
        clear("ring"); clear("beat"); if (!me.upAt) { say("joining"); if (!T.give) set("give", () => finish("fail"), GIVE_UP_MS); }
        await pc.setRemoteDescription({ type: "answer", sdp: b.a.sdp });
      }
      await takeCands(b.i, n);
      if ((b.q || 0) > seenAsk) { seenAsk = b.q; if (pc.connectionState !== "connected") { if (me.upAt) say("again"); await makeOffer(true); } }
    } else {
      if (b.o) offer = b.o; pend = b.i || null;
      if (!pc) { set("lost", () => finish("miss", false), LOST_MS); return; }
      await takeOffer(); await takeCands(pend, theirN);
    }
  }
  function finish(why = "end", tell = true) {
    if (over()) return;
    Object.keys(T).forEach(clear);
    me.endAt = now(); out = { c: id, r: role, s: "end", w: why };
    if (tell) post({ ...out });
    if (pc) { pc.onicecandidate = pc.ontrack = pc.onconnectionstatechange = null; try { pc.close(); } catch {} pc = null; }
    stream?.getTracks().forEach(t => t.stop()); stream = null; shut(); line = null; me.theirCam = false;
    say("over", why);
  }

  me.got = b => (chain = chain.then(() => got(b)).catch(() => finish("fail")));
  // Caller: ring the other phone.
  me.call = async () => {
    say("calling");
    if (!(await openMic())) return finish("mic", false);
    try { await make(); if (over()) return; out.s = "ring"; out.b = 0; await makeOffer(); } catch { return finish("fail"); }
    if (over()) return;
    set("ring", () => finish("miss"), RING_MS);
    const beat = () => { out.b++; flush(); set("beat", beat, BEAT_MS); }; set("beat", beat, BEAT_MS);
  };
  // Other side: it's ringing here.
  me.ring = () => { say("in"); out.s = "ringing"; flush(); set("lost", () => finish("miss", false), LOST_MS); set("ring", () => finish("miss", false), RING_MS + 20000); };
  me.answer = async () => {
    if (me.st !== "in") return;
    say("joining"); clear("ring"); clear("lost");
    if (!(await openMic())) return finish(over() ? "end" : "mic");
    set("give", () => finish("fail"), GIVE_UP_MS);
    try { await make(); if (over()) return; chain = chain.then(takeOffer).catch(() => finish("fail")); await chain; } catch { finish("fail"); }
  };
  // Hang up, cancel or turn down, whichever fits.
  me.end = () => finish(me.upAt ? "end" : role === "a" ? "miss" : me.st === "in" ? "no" : "end");
  me.leave = why => finish(why, false); // stop here without telling: answered on another phone
  me.mute = on => { me.muted = !!on; stream?.getTracks().forEach(t => { t.enabled = !on; }); };
  // One change of camera at a time. Gives false when the camera couldn't be used.
  me.setCam = on => (shots = shots.then(() => shoot(!!on, me.face)).catch(() => false));
  me.flip = () => (shots = shots.then(() => (me.cam ? shoot(true, me.face === "user" ? "environment" : "user") : false)).catch(() => false));
  me.tune = () => { if (pc && !over()) thrift(); };
  me.secs = () => (me.upAt ? Math.max(0, Math.round(((me.endAt || now()) - me.upAt) / 1000)) : 0);
  return me;
}

// ---------- what a finished call leaves in the chat ----------
// s: "ok" | "miss" | "no" | "busy" | "fail". x is what older versions of the app show.
export function record(id, why, secs, video = false) {
  const s = secs > 0 ? "ok" : why === "no" ? "no" : why === "busy" ? "busy" : why === "fail" ? "fail" : "miss", kind = video ? "video call" : "voice call";
  return { t: "call", c: id, v: video ? 1 : 0, s, d: secs, x: s === "ok" ? `${kind[0].toUpperCase()}${kind.slice(1)}, ${long(secs)}` : s === "no" ? `Declined ${kind}` : s === "fail" ? `${kind[0].toUpperCase()}${kind.slice(1)}, didn't connect` : `Missed ${kind}` };
}
export const long = s => (s < 60 ? `${s} sec` : s < 3600 ? `${Math.round(s / 60)} min` : `${Math.floor(s / 3600)} hr${Math.round((s % 3600) / 60) ? ` ${Math.round((s % 3600) / 60)} min` : ""}`);
export const clock = s => (s >= 3600 ? `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}` : `${Math.floor(s / 60)}`) + ":" + String(s % 60).padStart(2, "0");
// Title and line under it. mine: this person made the call.
export function describe(b, mine) {
  const kind = b.v ? "video call" : "voice call", Kind = kind[0].toUpperCase() + kind.slice(1);
  if (b.s === "ok") return { title: Kind, line: long(Number(b.d) || 0), missed: false };
  if (b.s === "fail") return { title: Kind, line: "Didn't connect", missed: false };
  if (mine) return { title: Kind, line: b.s === "no" ? "Declined" : b.s === "busy" ? "On another call" : "No answer", missed: false };
  return b.s === "no" ? { title: Kind, line: "Declined", missed: false } : { title: `Missed ${kind}`, line: "Tap to call back", missed: true };
}
