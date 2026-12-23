// Local stand-in for backend-firebase.js, for browser tests only.
// Tabs in one browser context share data via localStorage + BroadcastChannel and
// enforce the same access rules as firestore.rules.
import { delivery } from "../functions/deliver.js";
export function createMockBackend(slot = "") {
  const UIDK = "mock:uid" + (slot ? ":" + slot : "");
  const LS = "mdb:";
  const ch = new BroadcastChannel("mockdb");
  let mem = null;
  const M = () => { if (!mem) { mem = new Map(); for (const k of Object.keys(localStorage)) if (k.startsWith(LS)) mem.set(k.slice(LS.length), localStorage.getItem(k)); } return mem; };
  const listeners = new Set();
  const notify = () => listeners.forEach(l => { try { l(); } catch (e) { console.error(e); } });
  ch.onmessage = e => { const { p, v } = e.data; if (v === null) M().delete(p); else M().set(p, v); notify(); };
  const tick = (ms = 5) => new Promise(r => setTimeout(r, ms));
  const err = code => Object.assign(new Error(code), { code });
  const read = p => { const v = M().get(p); return v ? JSON.parse(v) : undefined; };
  const seg = p => p.split("/");

  // ---- auth
  const ACC = "mock:accounts";
  const accounts = () => JSON.parse(localStorage.getItem(ACC) || "{}");
  const saveAcc = a => localStorage.setItem(ACC, JSON.stringify(a));
  let uid = sessionStorage.getItem(UIDK) || null;
  const authCbs = new Set();
  const cur = () => { if (!uid) return null; const a = Object.values(accounts()).find(x => x.uid === uid); return a ? { uid, email: a.email, verified: !!a.verified, name: a.name } : null; };
  const setUid = u => { uid = u; if (u) sessionStorage.setItem(UIDK, u); else sessionStorage.removeItem(UIDK); setTimeout(() => authCbs.forEach(cb => cb(cur())), 10); };
  window.__mockVerify = email => { const a = accounts(); if (a[email]) { a[email].verified = true; saveAcc(a); } };
  const auth = {
    current: cur,
    onChange: cb => { authCbs.add(cb); setTimeout(() => cb(cur()), 20); return () => authCbs.delete(cb); },
    async signUp(name, email, pass) {
      await tick(30); const a = accounts();
      if (a[email]) throw err("auth/email-already-in-use");
      if (pass.length < 6) throw err("auth/weak-password");
      a[email] = { uid: "u" + Math.random().toString(36).slice(2, 12), email, pass, name, verified: false }; saveAcc(a);
      setUid(a[email].uid); return cur();
    },
    async signIn(email, pass) { await tick(30); const a = accounts()[email]; if (!a || a.pass !== pass) throw err("auth/invalid-credential"); setUid(a.uid); return cur(); },
    async sendVerify() {},
    async refresh() { await tick(10); return cur(); },
    async reset() {},
    async signOut() { setUid(null); },
    async remove(email, pass) { await tick(20); const a = accounts(); if (a[email]?.pass !== pass) throw err("auth/invalid-credential"); delete a[email]; saveAcc(a); setUid(null); },
    async setName() {},
    idToken: async () => (uid ? "mock-token-" + uid : null),
  };

  // ---- rules (mirror firestore.rules)
  const me = () => uid;
  const verifiedEmail = () => { const c = cur(); return c && c.verified ? c.email : null; };
  function canRead(p) {
    const s = seg(p); if (!me()) return false;
    if (s[0] === "data" && s[1] === "users") return s[2] === me();
    if (s[0] === "knock") return s[1] === me();
    if (s[0] === "later") { const c = read(p); return !c || c.uid === me(); }
    return true;
  }
  function canWrite(p, v) {
    const s = seg(p); if (!me()) return false;
    if (s[0] === "data" && s[1] === "users") return s[2] === me();
    if (["profiles", "people", "presence"].includes(s[0])) return s[1] === me();
    if (s[0] === "outbox") return s[1] === me();
    if (s[0] === "invites") { const c = read(p); return /^[2-9A-HJ-NP-Z]{9}$/.test(s[1]) && (!c || c.uid === me()) && (v === null ? !!c : v.uid === me()); }
    if (s[0] === "later") { const c = read(p); if (c && c.uid !== me()) return false; return v === null ? !!c : v.uid === me() && /^[0-9a-f]{32}$/.test(v.tag) && v.to !== v.uid && Number.isInteger(v.at) && v.at > Date.now() && v.at < Date.now() + 366 * 864e5 && v.rec.ts === v.at && v.rec.id === s[1] && Object.keys(v.rec).sort().join() === "ct,id,iv,ts" && Object.keys(v).sort().join() === "at,rec,tag,to,uid"; }
    if (s[0] === "lookup") return !!verifiedEmail() && s[1] === verifiedEmail() && (v === null || v.uid === me());
    if (s[0] === "knock") return v === null ? (s[1] === me() || s[3] === me()) : s[3] === me();
    return false;
  }
  const freeze = o => JSON.parse(JSON.stringify(o));
  const snapDoc = p => { const d = canRead(p) ? read(p) : undefined; return { id: seg(p).pop(), exists: d !== undefined, data: () => (d === undefined ? undefined : freeze(d)), metadata: { fromCache: false, hasPendingWrites: false }, _j: JSON.stringify(d ?? null) }; };
  const qs = docs => ({ docs, size: docs.length, empty: !docs.length, docChanges: () => [], metadata: { fromCache: false, hasPendingWrites: false } });
  function docRef(p) {
    if (seg(p).length % 2) throw new TypeError("doc path needs even segments: " + p);
    const write = async v => {
      await tick(15);
      if (!canWrite(p, v)) throw { code: "invalid_argument", message: "denied " + p };
      const j = v === null ? null : JSON.stringify(v);
      if (j === null) { localStorage.removeItem(LS + p); M().delete(p); } else { localStorage.setItem(LS + p, j); M().set(p, j); }
      ch.postMessage({ p, v: j }); notify();
    };
    return {
      id: seg(p).pop(), path: p,
      async get() { await tick(); return snapDoc(p); },
      async getFresh() { await tick(); return snapDoc(p); },
      set: v => write(v), delete: () => write(null),
      async update(v) { const c = read(p); if (!c) throw { code: "invalid_argument" }; return write({ ...c, ...v }); },
      onSnapshot(next) { let last; const l = () => { const s = snapDoc(p); if (s._j !== last) { last = s._j; next(s); } }; listeners.add(l); setTimeout(l, 8); return () => listeners.delete(l); },
      collection: sub => collRef(p + "/" + sub),
    };
  }
  function collRef(p, filters = []) {
    const depth = seg(p).length + 1;
    const docs = () => [...M().keys()].filter(x => x.startsWith(p + "/") && seg(x).length === depth && canRead(x)).sort().map(snapDoc)
      .filter(s => filters.every(([f, op, v]) => op !== "==" || s.data()?.[f] === v));
    const q = {
      path: p, where: (f, op, v) => collRef(p, [...filters, [f, op, v]]), orderBy: () => q, limit: () => q,
      async get() { await tick(); return qs(docs()); },
      onSnapshot(next) { let last; const l = () => { const ds = docs(); const j = JSON.stringify(ds.map(d => [d.id, d._j])); if (j !== last) { last = j; next(qs(ds)); } }; listeners.add(l); setTimeout(l, 8); return () => listeners.delete(l); },
      doc: id => docRef(p + "/" + (id || Math.random().toString(36).slice(2))),
    };
    return q;
  }
  const db = { doc: docRef, collection: p => collRef(p) };
  const people = {
    async get(ids) { const o = {}; for (const id of ids) { const d = read("people/" + id); o[id] = { name: d?.name || "" }; } return o; },
    set: name => docRef("people/" + me()).set({ name, at: Date.now() }),
  };
  const lookup = {
    async find(email) { const d = read("lookup/" + email); return d?.uid || null; },
    async claim() { const e = verifiedEmail(); if (e) await docRef("lookup/" + e).set({ uid: me(), at: Date.now() }); },
  };
  const invites = {
    async find(code) { await tick(); return read("invites/" + code)?.uid || null; },
    add: code => docRef("invites/" + code).set({ uid: me(), at: Date.now() }),
    remove: code => docRef("invites/" + code).delete(),
  };
  const later = {
    watch: cb => collRef("later").onSnapshot(q => cb(q.docs.map(d => ({ id: d.id, ...d.data() })))),
    put: (id, data) => docRef("later/" + id).set(data),
    async change(id, data) { await tick(); const c = read("later/" + id); if (!c) return false; await docRef("later/" + id).set({ ...c, ...data }); return true; },
    async take(id) { await tick(); if (!read("later/" + id)) return false; await docRef("later/" + id).delete(); return true; },
  };
  // Stands in for the once-a-minute server job, using the server's own delivery rules.
  window.__mockRunLater = () => {
    const raw = (p, v) => { const j = v === null ? null : JSON.stringify(v); if (j === null) { localStorage.removeItem(LS + p); M().delete(p); } else { localStorage.setItem(LS + p, j); M().set(p, j); } ch.postMessage({ p, v: j }); };
    for (const k of [...M().keys()].filter(k => k.startsWith("later/"))) { const d = delivery(k.slice(6), read(k)); if (d) { raw(d.path, d.data); raw(k, null); } }
    notify();
  };
  const presence = {
    set: fields => docRef("presence/" + me()).set({ ...fields, at: Date.now() }).catch(() => {}),
    watch: (id, cb) => docRef("presence/" + id).onSnapshot(s => cb(s.exists ? s.data() : null)),
  };
  // Stand-in for Firebase Storage: holds exactly the bytes the app uploads.
  const where = (id, temp) => "mfile:" + (temp ? "chat-temp/" : "") + id;
  const files = {
    async put(id, bytes, { temp = false, onProgress = null } = {}) {
      onProgress?.(0.4); await tick(20); if (window.__failPut) throw err("unavailable");
      if (temp && bytes.length > 26 * 1024 * 1024) throw err("permission-denied");
      let t = ""; for (let i = 0; i < bytes.length; i += 0x8000) t += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); localStorage.setItem(where(id, temp), btoa(t)); onProgress?.(1);
    },
    async get(id, temp = false) { await tick(20); const v = localStorage.getItem(where(id, temp)); if (v === null) throw err("not-found"); return Uint8Array.from(atob(v), c => c.charCodeAt(0)); },
  };
  return { auth, db, people, lookup, invites, later, presence, files, kind: "mock" };
}
