// Tries the relay for real: two connections in one browser that may only talk through it.
// Reads the relay's addresses from the file given, prints only whether it worked.
import fs from "node:fs";
import { chromium } from "playwright-core";
const ice = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const b = await chromium.launch({ channel: "chrome", args: ["--no-sandbox"] }), p = await b.newPage();
await p.goto("about:blank");
const run = servers => p.evaluate(async ice => {
  const o = { iceServers: ice, iceTransportPolicy: "relay" }, a = new RTCPeerConnection(o), z = new RTCPeerConnection(o), t0 = Date.now(), kinds = new Set();
  a.onicecandidate = e => { if (e.candidate) { kinds.add(e.candidate.type); z.addIceCandidate(e.candidate); } }; z.onicecandidate = e => e.candidate && a.addIceCandidate(e.candidate);
  const ch = a.createDataChannel("x"), got = new Promise(r => { z.ondatachannel = e => { e.channel.onmessage = m => r(m.data); }; }); ch.onopen = () => ch.send("hello");
  await a.setLocalDescription(await a.createOffer()); await z.setRemoteDescription(a.localDescription); await z.setLocalDescription(await z.createAnswer()); await a.setRemoteDescription(z.localDescription);
  const ok = await Promise.race([got, new Promise(r => setTimeout(() => r(null), 20000))]); a.close(); z.close();
  return { ok: ok === "hello", ms: Date.now() - t0, kinds: [...kinds].join() };
}, servers);
let r; for (let i = 0; i < 6; i++) { r = await run(ice); if (r.ok) break; await new Promise(f => setTimeout(f, 20000)); } // a new pass can take 2 minutes to work
console.log(r.ok ? `RELAY WORKS: connected through it in ${r.ms} ms` : `relay did not connect (${r.kinds || "no relay address given"})`);
await b.close(); process.exit(r.ok ? 0 : 1);
