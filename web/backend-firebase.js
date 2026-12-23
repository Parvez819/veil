// Veil backend on Firebase (Auth + Firestore).
// Firebase only ever stores ciphertext, public keys, opaque stream tags,
// display names and timestamps. All encryption happens in crypto.js.
import { initializeApp } from "firebase/app";
import {
  initializeAuth, indexedDBLocalPersistence, browserLocalPersistence, onAuthStateChanged,
  createUserWithEmailAndPassword, signInWithEmailAndPassword, sendEmailVerification,
  sendPasswordResetEmail, signOut, updateProfile, deleteUser,
} from "firebase/auth";
import { getStorage, ref as sref, uploadBytes, uploadBytesResumable, getBytes } from "firebase/storage";
import { initializeFirestore, memoryLocalCache, doc, collection, getDoc, setDoc, updateDoc, deleteDoc, onSnapshot, query, where, orderBy, limit, getDocs, getDocFromServer, runTransaction } from "firebase/firestore";

const CODES = {
  "permission-denied": "invalid_argument", unauthenticated: "invalid_argument", "invalid-argument": "invalid_argument",
  "failed-precondition": "invalid_argument", "not-found": "invalid_argument", "already-exists": "invalid_argument",
  "resource-exhausted": "resource_exhausted", unavailable: "unavailable", "deadline-exceeded": "unavailable",
  aborted: "unavailable", internal: "unavailable", cancelled: "unavailable",
};
const mapErr = e => ({ code: CODES[e?.code] || "unavailable", message: e?.message || String(e), raw: e?.code });
const rethrow = e => { throw mapErr(e); };

const wrapDoc = s => ({
  id: s.id, exists: s.exists(),
  data: () => (s.exists() ? s.data() : undefined),
  metadata: { fromCache: s.metadata.fromCache, hasPendingWrites: s.metadata.hasPendingWrites },
});
const wrapQuery = s => ({
  docs: s.docs.map(wrapDoc), size: s.size, empty: s.empty,
  docChanges: () => s.docChanges().map(c => ({ type: c.type, doc: wrapDoc(c.doc), oldIndex: c.oldIndex, newIndex: c.newIndex })),
  metadata: { fromCache: s.metadata.fromCache, hasPendingWrites: s.metadata.hasPendingWrites },
});

// Each profile on the phone is a separate Firebase app instance, with its own sign-in.
export function createBackend(config, slot = "") {
  const app = slot ? initializeApp(config.firebase, "p-" + slot) : initializeApp(config.firebase);
  let auth;
  try { auth = initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] }); }
  catch { auth = initializeAuth(app, { persistence: browserLocalPersistence }); }
  const fs = initializeFirestore(app, { localCache: memoryLocalCache(), ignoreUndefinedProperties: true });

  function docRef(path) {
    const r = doc(fs, path);
    return {
      id: r.id, path,
      get: () => getDoc(r).then(wrapDoc, rethrow),
      // Straight from the server, never the local cache: used before anything is created.
      getFresh: () => getDocFromServer(r).then(wrapDoc, rethrow),
      set: data => setDoc(r, data).catch(rethrow),
      update: data => updateDoc(r, data).catch(rethrow),
      delete: () => deleteDoc(r).catch(rethrow),
      onSnapshot: (next, err) => onSnapshot(r, s => next(wrapDoc(s)), e => err && err(mapErr(e))),
      collection: sub => collRef(path + "/" + sub),
    };
  }
  function collRef(path, cons = []) {
    const base = collection(fs, path);
    const q = () => (cons.length ? query(base, ...cons) : base);
    const self = {
      path,
      where: (f, op, v) => collRef(path, [...cons, where(f, op, v)]),
      orderBy: (f, d) => collRef(path, [...cons, orderBy(f, d)]),
      limit: n => collRef(path, [...cons, limit(n)]),
      get: () => getDocs(q()).then(wrapQuery, rethrow),
      onSnapshot: (next, err) => onSnapshot(q(), s => next(wrapQuery(s)), e => err && err(mapErr(e))),
      doc: id => docRef(id ? path + "/" + id : doc(base).path),
      add: async data => { const r = docRef(doc(base).path); await r.set(data); return r; },
    };
    return self;
  }
  const db = { doc: docRef, collection: p => collRef(p) };

  const cur = () => {
    const u = auth.currentUser;
    return u ? { uid: u.uid, email: (u.email || "").toLowerCase(), verified: !!u.emailVerified, name: u.displayName || "" } : null;
  };
  const authApi = {
    current: cur,
    onChange: cb => onAuthStateChanged(auth, () => cb(cur())),
    async signUp(name, email, pass, quiet = false) {
      const c = await createUserWithEmailAndPassword(auth, email, pass);
      try { await updateProfile(c.user, { displayName: name }); } catch {}
      if (!quiet) try { await sendEmailVerification(c.user); } catch {}
      return cur();
    },
    async signIn(email, pass) { await signInWithEmailAndPassword(auth, email, pass); return cur(); },
    async sendVerify() { if (auth.currentUser) await sendEmailVerification(auth.currentUser); },
    // Re-reads the account and refreshes the token so security rules see email_verified.
    async refresh() { const u = auth.currentUser; if (!u) return null; await u.reload(); await u.getIdToken(true); return cur(); },
    reset: email => sendPasswordResetEmail(auth, email),
    signOut: () => signOut(auth),
    // Deletes this account. Firebase wants a fresh sign-in first.
    async remove(email, pass) { const c = await signInWithEmailAndPassword(auth, email, pass); await deleteUser(c.user); },
    async setName(name) { if (auth.currentUser) await updateProfile(auth.currentUser, { displayName: name }); },
    idToken: () => (auth.currentUser ? auth.currentUser.getIdToken() : Promise.resolve(null)),
  };

  // Display names live in people/{uid}; email -> uid lookups in lookup/{email}.
  const nameCache = new Map();
  const people = {
    async get(ids) {
      const out = {};
      await Promise.all([...new Set(ids)].map(async id => {
        const c = nameCache.get(id);
        if (c && Date.now() - c.t < 60000) { out[id] = c.v; return; }
        try { const s = await getDoc(doc(fs, "people", id)); const v = s.exists() ? { name: String(s.data().name || "").slice(0, 60) } : { name: "" }; nameCache.set(id, { v, t: Date.now() }); out[id] = v; }
        catch { out[id] = c?.v || { name: "" }; }
      }));
      return out;
    },
    async set(name) { const u = cur(); if (!u) return; nameCache.delete(u.uid); await setDoc(doc(fs, "people", u.uid), { name: name.slice(0, 60), at: Date.now() }).catch(rethrow); },
  };
  const lookup = {
    async find(email) {
      const e = String(email).trim().toLowerCase();
      if (!e || e.includes("/")) return null;
      try { const s = await getDoc(doc(fs, "lookup", e)); return s.exists() ? s.data().uid || null : null; } catch (x) { throw mapErr(x); }
    },
    async claim() { const u = cur(); if (!u || !u.verified || !u.email || u.email.includes("/")) return; await setDoc(doc(fs, "lookup", u.email), { uid: u.uid, at: Date.now() }).catch(rethrow); },
  };
  // Invite codes: a code leads to an account id, nothing else, and nobody can list them.
  const invites = {
    async find(code) { try { const s = await getDocFromServer(doc(fs, "invites", code)); return s.exists() ? s.data().uid || null : null; } catch (x) { throw mapErr(x); } },
    async add(code) { const u = cur(); if (!u) throw { code: "invalid_argument" }; await setDoc(doc(fs, "invites", code), { uid: u.uid, at: Date.now() }).catch(rethrow); },
    async remove(code) { await deleteDoc(doc(fs, "invites", code)).catch(rethrow); },
  };
  // Scheduled messages. Every change is a transaction, so it can't collide with the server sending one,
  // and it fails straight away without internet instead of waiting silently.
  const inTime = p => Promise.race([p, new Promise((_, no) => setTimeout(() => no({ code: "unavailable" }), 15000))]);
  const later = {
    watch(cb) { return onSnapshot(query(collection(fs, "later"), where("uid", "==", cur()?.uid || "")), s => cb(s.docs.map(d => ({ id: d.id, ...d.data() }))), e => console.warn("scheduled", e?.code)); },
    put: (id, data) => inTime(runTransaction(fs, async tx => { const r = doc(fs, "later", id); await tx.get(r); tx.set(r, data); })).catch(rethrow),
    // Both give false when the message has already gone.
    change: (id, data) => inTime(runTransaction(fs, async tx => { const r = doc(fs, "later", id); if (!(await tx.get(r)).exists()) return false; tx.update(r, data); return true; })).catch(rethrow),
    take: id => inTime(runTransaction(fs, async tx => { const r = doc(fs, "later", id); if (!(await tx.get(r)).exists()) return false; tx.delete(r); return true; })).catch(rethrow),
  };
  const presence = {
    set(fields) { const u = cur(); if (!u) return Promise.resolve(); return setDoc(doc(fs, "presence", u.uid), { ...fields, at: Date.now() }).catch(() => {}); },
    watch(id, cb) { return onSnapshot(doc(fs, "presence", id), s => cb(s.exists() ? s.data() : null), () => {}); },
  };
  // Encrypted attachments. Bytes are sealed on the device before they get here (see crypto.js).
  const MAX_BYTES = 100 * 1024 * 1024;
  const store = getStorage(app);
  const where = (id, temp) => sref(store, (temp ? "chat-temp/" : "chat-files/") + id);
  const files = {
    // temp: videos and documents, which the server deletes after 30 days.
    async put(fileId, bytes, { temp = false, signal = null, onProgress = null } = {}) {
      if (!cur()) throw { code: "invalid_argument", message: "Sign in first." };
      if (bytes.length > MAX_BYTES) throw { code: "invalid_argument", message: "File is over 100 MB." };
      const to = where(fileId, temp), meta = { contentType: "application/octet-stream" };
      if (bytes.length < 1024 * 1024) { await uploadBytes(to, bytes, meta).catch(rethrow); return; }
      await new Promise((res, rej) => {
        const task = uploadBytesResumable(to, bytes, meta);
        signal?.addEventListener("abort", () => task.cancel(), { once: true });
        task.on("state_changed", s => onProgress?.(s.bytesTransferred / s.totalBytes), rej, res);
      }).catch(rethrow);
    },
    async get(fileId, temp = false) { return new Uint8Array(await getBytes(where(fileId, temp), MAX_BYTES).catch(rethrow)); },
  };
  return { auth: authApi, db, people, lookup, invites, later, presence, files, kind: "firebase" };
}
