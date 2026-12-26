// Veil — app logic (standalone Android build).
// Storage and sign-in come from the backend (Firebase). Every message is
// encrypted in crypto.js before it leaves this device.
import * as V from "./crypto.js";
import * as D from "./door.js";
import * as VC from "./voice.js";
import * as PH from "./photo.js";
import * as F from "./files.js";
import * as GI from "./gif.js";
import * as IN from "./invite.js";
import * as K from "./marks.js";
import * as L from "./later.js";
import * as W from "./swipe.js";
import { follow } from "./swipe.js";
import * as CA from "./call.js";

export function start(makeBackend, CONFIG, ext = {}) {
const SD = ext.sudoku || null; // the Sudoku app shown over the messenger once a secret code is set
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ico = (n, st = "") => `<svg class="i" ${st ? `style="${st}"` : ""}><use href="#i-${n}"/></svg>`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const rid = () => Date.now().toString(36) + "-" + V.b64e(V.rand(6)).replace(/[^A-Za-z0-9]/g, "x");
const FINE = matchMedia("(pointer:fine)").matches;
const NATIVE = window.VeilNative || null;
const EMAIL_RE = /^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/;

const MAX_PEERS = 150, BUCKET_MAX = 150, BUCKET_BYTES = 180000, AUTO_LOCK_MS = 90000;
const TTLS = [[0, "Off"], [300, "5 minutes"], [3600, "1 hour"], [86400, "24 hours"], [604800, "7 days"]];
const ttlName = v => (TTLS.find(t => t[0] === v) || [0, `${Math.round(v / 60)} minutes`])[1];
const PALETTE = ["#E23B26", "#1D4ED8", "#0F766E", "#C2410C", "#0E7490", "#BE185D", "#4D7C0F", "#7C3AED", "#334155", "#B45309"];

const S = {
  B: null, db: null, me: null, account: null, device: null, readonly: false, entered: false,
  backup: null, myProfile: null, keys: null, fp: null,
  settings: {}, vault: null, hidden: new Set(), dhidden: new Set(), guard: {}, reads: {},
  contacts: { c: {}, blocked: {} }, knocks: new Set(), profSubs: new Map(), presSubs: new Map(), pres: {},
  pairs: new Map(), peerDocs: new Map(), myDocs: new Map(), local: new Map(), myState: new Map(),
  chats: new Map(), dec: new Map(), pending: new Map(), names: {}, faces: new Map(), face: null,
  online: new Set(), typing: new Map(), typingTag: null, typingTimer: 0, presAt: 0,
  open: null, inVault: false, vaultOpen: null, reply: null, drafts: new Map(),
  myReady: false, bootTs: Date.now(), seen: new Set(), lastAct: Date.now(), passFails: 0, passUntil: 0,
  front: false, askNotifyLater: false,
  marks: K.cleanMarks(null), marksReady: false, myReac: new Map(), later: new Map(), laterRaw: [],
  edit: null, sel: null, find: null, inArch: false, newBelow: 0,
};
// A chat can be hidden in the real space (S.hidden) or in the decoy space (S.dhidden), never both.
const isHid = id => S.hidden.has(id) || S.dhidden.has(id);
let resolveMine; const mineReady = new Promise(r => (resolveMine = r));

const P = {
  identity: () => `data/users/${S.me}/identity`,
  settings: () => `data/users/${S.me}/settings`,
  vault: () => `data/users/${S.me}/vault`,
  guard: () => `data/users/${S.me}/guard`,
  reads: () => `data/users/${S.me}/reads`,
  contacts: () => `data/users/${S.me}/contacts`,
  push: () => `data/users/${S.me}/push`,
  invite: () => `data/users/${S.me}/invite`,
  more: () => `data/users/${S.me}/more`,
  marks: () => `data/users/${S.me}/marks`,
  face: () => `data/users/${S.me}/face`,
  profile: id => `profiles/${id}`,
  box: id => `outbox/${id}/b`,
  doc: (id, docId) => `outbox/${id}/b/${docId}`,
  knockIn: () => `knock/${S.me}/from`,
  knockTo: id => `knock/${id}/from/${S.me}`,
};

// ---------------- small helpers ----------------

async function fresh(ref, ms = 20000) {
  if (typeof ref.getFresh === "function") {
    let last;
    for (let i = 0; i < 3; i++) {
      try { return await Promise.race([ref.getFresh(), sleep(ms).then(() => { throw { code: "timeout", raw: "timeout" }; })]); }
      catch (e) { last = e; if (e?.code === "invalid_argument") break; await sleep(800 * (i + 1)); }
    }
    throw last;
  }
  return new Promise((res, rej) => {
    let done = false, unsub = null;
    const t = setTimeout(() => { if (!done) { done = true; unsub && unsub(); rej({ code: "timeout" }); } }, ms);
    unsub = ref.onSnapshot(s => {
      if (done || s.metadata?.fromCache) return;
      done = true; clearTimeout(t); setTimeout(() => unsub && unsub(), 0); res(s);
    }, e => { if (done) return; done = true; clearTimeout(t); rej(e); });
  });
}

const wq = new Map();
function save(path, build) {
  let q = wq.get(path);
  if (!q) wq.set(path, q = { busy: false, dirty: false, build: null, waiters: [] });
  q.build = build;
  return new Promise((res, rej) => {
    q.waiters.push({ res, rej });
    if (q.busy) q.dirty = true; else pump(path, q);
  });
}
async function pump(path, q) {
  if (S.leaving) { q.waiters.splice(0).forEach(w => w.res()); return; } // this profile is being deleted
  q.busy = true;
  for (;;) {
    q.dirty = false;
    const waiters = q.waiters.splice(0);
    let err = null;
    for (let a = 0; a < 2; a++) {
      try {
        const data = q.build();
        if (data === null) await S.db.doc(path).delete(); else await S.db.doc(path).set(data);
        err = null; break;
      } catch (e) { err = e; if (e?.code !== "unavailable" || a) break; await sleep(500 + Math.random() * 800); }
    }
    waiters.forEach(w => err ? w.rej(err) : w.res());
    if (err) writeError(err);
    if (!q.dirty) break;
  }
  q.busy = false;
}
function writeError(e) {
  const c = e?.code;
  if (c === "invalid_argument") toast("The server refused that change. Check your connection or sign in again.");
  else if (c === "resource_exhausted") toast("The server is busy. Try again in a moment.");
  else toast("Couldn't save. Check your connection.");
}
const errCode = e => String(e?.raw || e?.code || e?.name || e?.message || "unknown").replace(/^firestore\//, "");
function listenErr(e) { if (e?.code === "invalid_argument") console.warn("listener refused", e); }

const idb = {
  _o: null,
  open() {
    return this._o || (this._o = new Promise((res, rej) => {
      const r = indexedDB.open("veil", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("k");
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    }));
  },
  async op(mode, fn) {
    try {
      const d = await this.open();
      return await new Promise((res, rej) => { const st = d.transaction("k", mode).objectStore("k"); const r = fn(st); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    } catch { return null; }
  },
  get(k) { return this.op("readonly", s => s.get(k)); },
  set(k, v) { return this.op("readwrite", s => s.put(v, k)); },
  del(k) { return this.op("readwrite", s => s.delete(k)); },
};
// The profile this page runs as: "" for the main one. GO is set when a code has just opened it.
let GO = D.takeGo();
if (GO && !D.doorOf(GO)) GO = null;
const PROF = GO !== null ? GO : D.doorOf(D.lastProfile()) ? D.lastProfile() : "";
function deviceId() {
  // Messages carry this mark, so each profile has its own: a shared one would tie them together.
  const k = "veil:dev" + (PROF ? ":" + PROF : "");
  try { let d = localStorage.getItem(k); if (!d) { d = V.b64e(V.rand(6)).replace(/[^A-Za-z0-9]/g, "z"); localStorage.setItem(k, d); } return d; }
  catch { return V.b64e(V.rand(6)).replace(/[^A-Za-z0-9]/g, "z"); }
}
function hashColor(id) { let h = 0; for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return PALETTE[h % PALETTE.length]; }
function avatarFor(id, name) {
  const parts = String(name || "?").trim().split(/\s+/).filter(Boolean);
  const ini = ((parts[0]?.[0] || "?") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="${hashColor(id)}"/><text x="48" y="60" font-family="Geist,Arial,sans-serif" font-size="${ini.length > 1 ? 36 : 42}" font-weight="600" fill="#fff" text-anchor="middle">${esc(ini)}</text></svg>`;
  return "data:image/svg+xml," + encodeURIComponent(svg);
}
function native(fn, ...a) { try { return NATIVE && typeof NATIVE[fn] === "function" ? NATIVE[fn](...a) : undefined; } catch { return undefined; } }

// ---------------- screens ----------------

const SCREENS = ["boot", "gate", "welcome", "auth", "verify", "create", "unlock", "app"];
function show(name) { SCREENS.forEach(s => { $(s).hidden = s !== name; }); }
function gate(title, body) { $("gate-title").textContent = title; $("gate-body").textContent = body; show("gate"); }
let toastT = 0;
function toast(msg, ms = 2800, call = false) { if (S.front && !(call && document.body.classList.contains("overcall"))) return; const t = $("toast"); t.textContent = msg; t.classList.add("on"); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("on"), ms); }
function shake(id) { const el = $(id); if (!el) return; el.classList.remove("shake"); void el.offsetWidth; el.classList.add("shake"); }

// ---------------- boot & account ----------------

function boot() {
  const f = CONFIG.firebase || {};
  if (!f.apiKey || /^PASTE/.test(f.apiKey)) return gate("Almost ready", "This copy of Veil doesn't have its server settings yet. Add the Firebase settings to config.js and build it again.");
  try { S.B = makeBackend(PROF); } catch (e) { console.error(e); return gate("Couldn't start Veil", "The server settings in this build look wrong. Check config.js and build it again."); }
  S.db = S.B.db;
  const slow = setTimeout(() => { $("boot-msg").textContent = "Still connecting… check your internet connection."; }, 10000);
  S.B.auth.onChange(u => { clearTimeout(slow); onAuth(u); });
}
let authBusy = false;
async function onAuth(u) {
  if (S.leaving) return;
  if (PROF && !S.prof) S.prof = await idb.get("prof:" + PROF);
  if (S.entered) { if (!u || u.uid !== S.me) location.reload(); return; }
  if (authBusy) return;
  if (!u && PROF) return signInProfile();
  if (!u) return show("welcome");
  S.me = u.uid; S.account = u;
  if (!u.verified && !PROF) return showVerify();
  authBusy = true;
  try { await afterVerified(); } finally { authBusy = false; }
}

function authMode(mode) {
  const up = mode === "up";
  $("auth").dataset.mode = mode;
  $("auth-title").textContent = up ? "Create your account" : "Welcome back";
  $("auth-sub").textContent = up ? "Your email is how friends find you on Veil. Your messages stay encrypted on your phone." : "Sign in with the email and password you used for Veil.";
  $("auth-name-wrap").hidden = !up;
  $("auth-pass").autocomplete = up ? "new-password" : "current-password";
  $("auth-pass").placeholder = up ? "Password (8+ characters)" : "Password";
  $("auth-go").textContent = up ? "Create account" : "Sign in";
  $("auth-switch").textContent = up ? "I already have an account" : "New to Veil? Create an account";
  $("auth-forgot").hidden = up;
  $("auth-err").textContent = "";
  show("auth");
  setTimeout(() => (up ? $("auth-name") : $("auth-email")).focus(), 60);
}
$("go-create").onclick = () => authMode("up");
$("go-signin").onclick = () => authMode("in");
$("auth-switch").onclick = () => authMode($("auth").dataset.mode === "up" ? "in" : "up");
$("auth-back").onclick = () => show("welcome");
function authMsg(e) {
  const c = e?.code || "";
  if (c.includes("email-already-in-use")) return "That email already has a Veil account. Sign in instead.";
  if (c.includes("invalid-email")) return "That email address doesn't look right.";
  if (c.includes("weak-password")) return "Pick a longer password (8+ characters).";
  if (c.includes("invalid-credential") || c.includes("wrong-password") || c.includes("user-not-found") || c.includes("invalid-login")) return "Email or password is wrong.";
  if (c.includes("too-many-requests")) return "Too many attempts. Wait a few minutes and try again.";
  if (c.includes("network")) return "No internet connection.";
  if (c.includes("operation-not-allowed")) return "Email sign-up isn't turned on in Firebase yet.";
  return "Something went wrong. Try again.";
}
["auth-name", "auth-email", "auth-pass"].forEach(id => $(id).addEventListener("input", () => { $("auth-err").textContent = ""; }));
$("auth-form").onsubmit = async e => {
  e.preventDefault();
  const up = $("auth").dataset.mode === "up", err = $("auth-err"), btn = $("auth-go");
  const name = $("auth-name").value.trim().replace(/\s+/g, " "), email = $("auth-email").value.trim().toLowerCase(), pass = $("auth-pass").value;
  if (up && (name.length < 1 || name.length > 40)) { err.textContent = "Add your name (up to 40 characters)."; return shake("auth-form"); }
  if (!EMAIL_RE.test(email)) { err.textContent = "Enter a valid email address."; return shake("auth-form"); }
  if (up && pass.length < 8) { err.textContent = "Use at least 8 characters for your password."; return shake("auth-form"); }
  if (!pass) return;
  btn.disabled = true; const label = btn.textContent; btn.textContent = up ? "Creating account…" : "Signing in…";
  try {
    if (up) { S.pendingName = name; await S.B.auth.signUp(name, email, pass); try { await S.B.people.set(name); } catch {} }
    else await S.B.auth.signIn(email, pass);
    $("auth-pass").value = "";
  } catch (x) { err.textContent = authMsg(x); shake("auth-form"); }
  finally { btn.disabled = false; btn.textContent = label; }
};
$("auth-forgot").onclick = async () => {
  const email = $("auth-email").value.trim().toLowerCase();
  if (!EMAIL_RE.test(email)) { $("auth-err").textContent = "Type your email above first, then tap Forgot password."; return; }
  try { await S.B.auth.reset(email); toast("If that email has an account, a reset link is on its way.", 3600); } catch (x) { $("auth-err").textContent = authMsg(x); }
};

function showVerify() {
  $("verify-email").textContent = S.account?.email || "";
  $("verify-err").textContent = "";
  show("verify");
}
$("verify-done").onclick = async () => {
  const btn = $("verify-done"); btn.disabled = true; btn.textContent = "Checking…";
  try {
    const u = await S.B.auth.refresh();
    if (u?.verified) { S.account = u; authBusy = true; try { await afterVerified(); } finally { authBusy = false; } }
    else { $("verify-err").textContent = "Not verified yet. Tap the link in the email (check spam too), then try again."; shake("verify"); }
  } catch { $("verify-err").textContent = "Couldn't check right now. Check your connection."; }
  finally { btn.disabled = false; btn.textContent = "I've verified my email"; }
};
let resendAt = 0;
$("verify-resend").onclick = async () => {
  if (Date.now() < resendAt) return toast("Give it a minute before asking again.");
  resendAt = Date.now() + 60000;
  try { await S.B.auth.sendVerify(); toast("Verification email sent."); } catch (x) { toast(authMsg(x)); }
};
$("verify-out").onclick = async () => { await S.B.auth.signOut(); location.reload(); };

async function afterVerified() {
  show("boot"); $("boot-msg").textContent = "Opening your encrypted space…";
  const db = S.db;
  try { await S.B.lookup.claim(); } catch (e) { console.warn("lookup", e); }
  try {
    const pn = await S.B.people.get([S.me]);
    const want = S.pendingName || S.account.name;
    if (!pn[S.me]?.name && want) await S.B.people.set(want);
  } catch {}
  S.device = deviceId();
  let snaps;
  try { snaps = await Promise.all([fresh(db.doc(P.identity())), fresh(db.doc(P.profile(S.me))), fresh(db.doc(P.settings()))]); }
  catch (e) { console.error(e); return gate("Couldn't reach your messages", `Veil couldn't connect to its server just now (${errCode(e)}). Check your internet connection, then reopen the app.`); }
  const [idSnap, profSnap, setSnap] = snaps;
  S.backup = idSnap.exists ? idSnap.data() : null;
  S.myProfile = profSnap.exists ? profSnap.data() : null;
  S.settings = setSnap.exists ? JSON.parse(JSON.stringify(setSnap.data())) : {}; applyAppearance();
  if (PROF) return openProfileKeys();
  if (!S.backup) { show("create"); setTimeout(() => $("passcode-new").focus(), 60); return; }
  if (!S.settings.lockOnOpen) {
    const k = await idb.get("id:" + S.me);
    if (k && k.privateKey && k.acctKey && k.fp === S.backup.pubFp) { S.keys = { privateKey: k.privateKey, acctKey: k.acctKey, pub: k.pub }; return enter(); }
  }
  $("unlock-sub").textContent = S.settings.lockOnOpen ? "Passcode lock is on. Enter your recovery passcode to open Veil." : "Enter your recovery passcode to unlock your messages on this phone.";
  show("unlock"); setTimeout(() => $("passcode-unlock").focus(), 60);
}

// ---------------- identity: create / unlock / reset ----------------

let resetMode = false;
$("passcode-confirm").oninput = () => { $("create-err").textContent = ""; };
$("passcode-unlock").oninput = () => { $("unlock-err").textContent = ""; };
$("passcode-new").oninput = e => {
  $("create-err").textContent = "";
  const v = e.target.value; let s = Math.min(v.length, 14) / 14;
  if (/[A-Z]/.test(v) && /[a-z]/.test(v)) s += .15; if (/\d/.test(v)) s += .1; if (/[^A-Za-z0-9]/.test(v)) s += .15;
  $("strength").style.width = Math.min(100, s * 75) + "%";
};
$("create-form").onsubmit = async e => {
  e.preventDefault();
  const a = $("passcode-new").value, b = $("passcode-confirm").value, err = $("create-err");
  if (a.length < 6) { err.textContent = "Use at least 6 characters."; return shake("create-form"); }
  if (a !== b) { err.textContent = "Those don't match."; return shake("create-form"); }
  err.textContent = ""; const btn = $("create-go"); btn.disabled = true; btn.textContent = "Generating your keys…";
  try { await createIdentity(a); }
  catch (x) { console.error(x); err.textContent = `Couldn't save your keys (${errCode(x)}). ` + (errCode(x) === "permission-denied" ? "Check the Firestore rules are published." : "Check your connection and try again."); }
  finally { btn.disabled = false; btn.textContent = "Encrypt and continue"; }
};
async function createIdentity(pass) {
  if (!resetMode) {
    const snap = await fresh(S.db.doc(P.identity()));
    if (snap.exists) { S.backup = snap.data(); toast("You already have keys. Enter your passcode."); show("unlock"); return; }
  }
  const bundle = await V.newIdentity();
  const blob = await V.sealBackup(bundle, pass);
  await S.db.doc(P.identity()).set(blob);
  S.backup = blob;
  S.keys = await V.loadIdentity(bundle);
  if (resetMode) { try { await S.db.doc(P.vault()).delete(); } catch {} S.vault = null; S.hidden = new Set(); S.dhidden = new Set(); }
  await publishProfile();
  await rememberKeys();
  $("passcode-new").value = $("passcode-confirm").value = "";
  if (S.entered) { location.reload(); return; }
  enter(true);
}
async function publishProfile() {
  const fp = await V.keyFp(S.keys.pub);
  const cur = S.myProfile;
  if (cur && cur.fp === fp && cur.pub && cur.pub.x === S.keys.pub.x && cur.pub.y === S.keys.pub.y) return;
  const doc = { v: 1, pub: S.keys.pub, fp, at: Date.now() };
  await S.db.doc(P.profile(S.me)).set(doc); S.myProfile = doc;
}
async function rememberKeys() {
  if (S.settings.lockOnOpen && !PROF) return idb.del("id:" + S.me);
  return idb.set("id:" + S.me, { privateKey: S.keys.privateKey, acctKey: S.keys.acctKey, pub: S.keys.pub, fp: S.backup.pubFp });
}
$("unlock-form").onsubmit = async e => {
  e.preventDefault();
  const err = $("unlock-err"), btn = $("unlock-go"), v = $("passcode-unlock").value;
  if (Date.now() < S.passUntil) { err.textContent = `Too many tries. Wait ${Math.ceil((S.passUntil - Date.now()) / 1000)}s.`; return; }
  if (!v) return;
  btn.disabled = true; btn.textContent = "Unlocking…"; err.textContent = "";
  try {
    const bundle = await V.openBackup(S.backup, v);
    S.keys = await V.loadIdentity(bundle);
    $("passcode-unlock").value = "";
    await publishProfile(); await rememberKeys(); enter();
  } catch (x) {
    S.passFails++; if (S.passFails >= 5) S.passUntil = Date.now() + 30000 * 2 ** (S.passFails - 5);
    err.textContent = "That passcode doesn't match."; shake("unlock-form");
  } finally { btn.disabled = false; btn.textContent = "Unlock"; }
};
$("forgot-pass").onclick = () => confirmReset();
$("unlock-out").onclick = async () => { await S.B.auth.signOut(); location.reload(); };
function confirmReset() {
  openSheet(`<h2>Start over with new keys?</h2>
    <p class="muted">Without your passcode, your current keys can't be opened. Resetting creates new ones:</p>
    <div class="facts">
      <div>${ico("alert")}<p><b>Old messages become unreadable</b><span>for you and the people you talked to.</span></p></div>
      <div>${ico("shield")}<p><b>Contacts see a security code change</b><span>They can verify your new code with you.</span></p></div>
      <div>${ico("eyeoff")}<p><b>Hidden chats are turned off</b><span>Those chats return to your list (history won't open).</span></p></div>
    </div>
    <div class="stack"><button class="btn danger" data-act="go">Reset and create new keys</button><button class="btn ghost" data-act="close">Keep trying</button></div>`, {
    go: () => { closeSheet(); resetMode = true; S.keys = null; idb.del("id:" + (S.me || "")); show("create"); },
  });
}

// ---------------- live data ----------------

async function enter(isNew) {
  S.entered = true;
  show("app");
  S.fp = await V.keyFp(S.keys.pub);
  const db = S.db;
  db.collection(P.box(S.me)).onSnapshot(onMine, listenErr);
  db.doc(P.settings()).onSnapshot(s => {
    if (s.metadata.fromCache || s.metadata.hasPendingWrites || wq.get(P.settings())?.busy) return;
    S.settings = s.exists ? JSON.parse(JSON.stringify(s.data())) : {}; S.settingsLoaded = true; applyAppearance();
    setPresence(); applySecure(); render();
  }, listenErr);
  db.doc(P.vault()).onSnapshot(async s => {
    if (s.metadata.fromCache || wq.get(P.vault())?.busy) return;
    S.vault = s.exists ? s.data() : null;
    try { S.hidden = new Set(S.vault?.set ? await V.openSet(S.keys.acctKey, S.vault.set) : []); } catch { S.hidden = new Set(); }
    try { S.dhidden = new Set(S.vault?.dset ? await V.openSet(S.keys.acctKey, S.vault.dset) : []); } catch { S.dhidden = new Set(); }
    for (const id of S.hidden) S.dhidden.delete(id);
    S.vaultLoaded = true;
    render();
  }, listenErr);
  db.doc(P.guard()).onSnapshot(s => { if (!s.metadata.fromCache) S.guard = s.exists ? JSON.parse(JSON.stringify(s.data())) : {}; }, listenErr);
  db.doc(P.reads()).onSnapshot(s => {
    if (s.metadata.fromCache || !s.exists) return;
    const r = s.data().r || {};
    for (const k in r) if (typeof r[k] === "number" && r[k] > (S.reads[k] || 0)) S.reads[k] = r[k];
    render();
  }, listenErr);
  db.doc(P.marks()).onSnapshot(async s => {
    if (s.metadata.fromCache || marksBusy || wq.get(P.marks())?.busy) return;
    let o = null; try { o = s.exists ? JSON.parse((await V.openSet(S.keys.acctKey, s.data().set))[0] || "null") : null; } catch {} // unreadable after a key reset
    if (marksBusy) return;
    S.marks = K.cleanMarks(o); S.marksReady = true; render();
  }, listenErr);
  db.doc(P.face()).onSnapshot(async s => {
    if (s.metadata.fromCache || !s.exists || (s.data().ts || 0) <= (S.face?.ts || 0)) return;
    try { const ts = s.data().ts, a = (await V.openSet(S.keys.acctKey, s.data().set))[0] || ""; if (ts > (S.face?.ts || 0)) { S.face = { ts, a }; render(); shareFaces(); } } catch {} // unreadable after a key reset
  }, listenErr);
  S.B.later.watch(list => { S.laterRaw = list; openLater(); });
  db.doc(P.contacts()).onSnapshot(s => {
    if (s.metadata.fromCache || s.metadata.hasPendingWrites || wq.get(P.contacts())?.busy) return;
    const d = s.exists ? JSON.parse(JSON.stringify(s.data())) : {};
    S.contacts = { c: d.c || {}, blocked: d.blocked || {} };
    S.contactsLoaded = true;
    syncPeers();
  }, listenErr);
  db.collection(P.knockIn()).onSnapshot(s => { S.knocks = new Set(s.docs.map(d => d.id)); syncPeers(); }, listenErr);
  setPresence(); applySecure();
  setInterval(tick, 15000);
  setInterval(() => { refreshNames(); prune(); }, 60000);
  setInterval(() => { if (document.visibilityState === "visible") setPresence(true); }, 30000);
  refreshNames();
  render();
  setupPush();
  native("setActive", S.me);
  D.keepAccount(S.me, PROF);
  syncMore().catch(e => console.warn("profiles", e));
  if (GO !== null && !S.front) failsToast();
  const op = native("takeOpen"); if (op && !S.front) openWhenReady(op);
  if (SD && !D.hasCode()) showSetCode(isNew ? "new" : "update");
  setTimeout(maybeAskNotify, isNew ? 2500 : 1500); nameT = setTimeout(maybeAskName, 3000);
  if (isNew && !PROF) setTimeout(() => toast("Your keys are ready. Tap the pencil to add a friend by email."), 500);
}

// ---------------- push notifications ----------------
// The phone gets a data-only push ("new message from <name>"); content never leaves the app encrypted.

async function savePushToken(t) {
  if (!S.entered || !t || S.settings.notify === false || S.pushSaved === t) return;
  try {
    const snap = await S.db.doc(P.push()).get();
    const cur = snap.exists ? JSON.parse(JSON.stringify(snap.data().devices || {})) : {};
    const now = Date.now();
    for (const k in cur) if (!cur[k] || now - (cur[k].at || 0) > 90 * 864e5 || (cur[k].t === t && k !== S.device)) delete cur[k];
    cur[S.device] = { t, at: now };
    await save(P.push(), () => ({ devices: cur }));
    S.pushSaved = t;
  } catch (e) { console.warn("push token", e); }
}
async function removePushToken() {
  try {
    const snap = await S.db.doc(P.push()).get();
    if (!snap.exists) return;
    const cur = JSON.parse(JSON.stringify(snap.data().devices || {}));
    delete cur[S.device];
    await save(P.push(), () => ({ devices: cur }));
    S.pushSaved = null;
  } catch {}
}
function setupPush() {
  if (native("pushAvailable") !== true) return;
  if (S.settings.notify === false) return removePushToken();
  const t = native("pushToken");
  if (t) savePushToken(t);
}
window.veilPushToken = t => { S.pushSaved = null; savePushToken(t); };
window.veilNotifyState = st => { if (st === "on") { setupPush(); toast("Notifications are on"); } else if (!$("sheet").hidden) settingsSheet(); };
function maybeAskNotify() {
  if (S.front) { S.askNotifyLater = true; return; }
  if (!$("setcode").hidden) return setTimeout(maybeAskNotify, 5000);
  if (native("pushAvailable") !== true || S.settings.notify === false || native("notifyStatus") !== "ask") return;
  if (!$("sheet").hidden) return setTimeout(maybeAskNotify, 5000);
  openSheet(`<span class="mailbox" style="margin:4px 0 12px">${ico("bell")}</span><h2>Know when friends message you</h2>
    <p class="muted">You'll get an alert even when the app is closed. It looks like a Sudoku reminder, “Your daily puzzle is ready”, so it never shows who wrote or what they said. Hidden chats alert the same way.</p>
    <div class="stack"><button class="btn pri" data-act="on">Turn on notifications</button><button class="btn ghost" data-act="close">Not now</button></div>`, {
    on: () => { closeSheet(); native("askNotify"); },
  });
}
// Sends a real alert to this phone through the server, and says which part isn't working if it doesn't go out.
async function tryAlert() {
  const t = native("pushToken");
  if (!t) return toast("This phone isn't ready for alerts yet. Check your internet, then reopen the app.", 6000);
  toast("Sending a test alert…", 15000);
  S.pushSaved = null; await savePushToken(t);
  if (!S.pushSaved) return toast("Couldn't register this phone. Check your internet connection and try again.", 6000);
  let r;
  try { r = await fetch(CONFIG.notifyUrl, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + await S.B.auth.idToken() }, body: JSON.stringify({ to: S.me }) }); }
  catch { return toast("Couldn't reach the alert server. Check your internet connection and try again.", 6000); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) return toast(`The alert server needs an update (${r.status}).`, 6000);
  toast(d.sent ? "Sent. “Your daily puzzle is ready” should show within a few seconds." : `The server couldn't reach this phone${d.why ? ` (${String(d.why).replace("messaging/", "").slice(0, 60)})` : ""}. Reopen the app and try again.`, 6000);
}
// Blocked chats never notify. The phone keeps only salted hashes of these ids. Hidden chats alert like any
// other, with the same Sudoku words. "Unseen" ones are hidden chats that are locked right now: nothing on
// screen would show a new message, so the phone alerts even while Messages is open.
let lastUnseen = null, lastQuiet = null, lastNameFlag = null, lastMuted = null, lastRing = null, lastCallName = null;
function syncNative() {
  if (!NATIVE || !S.vaultLoaded || !S.contactsLoaded) return;
  const q = JSON.stringify(Object.keys(S.contacts.blocked).sort());
  if (q !== lastQuiet) { lastQuiet = q; native("setQuiet", q, S.me); }
  const un = JSON.stringify([...(S.vaultOpen === "real" ? [] : S.hidden), ...(S.vaultOpen === "decoy" ? [] : S.dhidden)].sort());
  if (un !== lastUnseen) { lastUnseen = un; native("setUnseen", un); }
  if (S.marksReady) {
    const now = Date.now(), out = {};
    for (const [id, t] of Object.entries(S.marks.mute)) if (t > now) out[id] = t;
    for (const id of Object.keys(S.marks.arch)) if (!isHid(id)) out[id] = FOREVER; // hiding a chat takes it out of the archive
    const mu = JSON.stringify(out);
    if (mu !== lastMuted) { lastMuted = mu; native("setMuted", mu, S.me); }
  }
  const nm = S.settings.notifyName !== false;
  if (nm !== lastNameFlag) { lastNameFlag = nm; native("setNotifyName", nm); }
  // With a passcode asked at every start, the closed app can't take a call by itself.
  const rm = ringMode() === "phone" && S.settings.lockOnOpen && !PROF ? "puzzle" : ringMode();
  D.keepLook(PROF, { ring: S.settings.ring, callName: S.settings.callName });
  if (rm !== lastRing) { lastRing = rm; native("setRing", rm, S.me); }
  if (shownName() !== lastCallName) { lastCallName = shownName(); native("setCallName", lastCallName, S.me); }
}
const pingT = new Map();
function pingPeer(peer) {
  if (!CONFIG.notifyUrl) return;
  clearTimeout(pingT.get(peer));
  pingT.set(peer, setTimeout(async () => {
    pingT.delete(peer);
    try {
      const tok = await S.B.auth.idToken();
      if (!tok) return;
      await fetch(CONFIG.notifyUrl, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + tok }, body: JSON.stringify({ to: peer }) });
    } catch {}
  }, 1200));
}
function openWhenReady(id, tries = 0) {
  if (S.pairs.has(id)) { if (!isHid(id)) openChat(id); return; }
  if (tries < 20) setTimeout(() => openWhenReady(id, tries + 1), 500);
}
window.veilOpenChat = id => { if (S.front || !S.entered || !S.pairs.has(id) || isHid(id)) return false; if (!$("sheet").hidden) closeSheet(); if (S.inVault) lockVault(true); openChat(id); return true; };

function wanted() {
  const out = new Set([...Object.keys(S.contacts.c), ...S.knocks]);
  out.delete(S.me);
  for (const b of Object.keys(S.contacts.blocked)) out.delete(b);
  return out;
}
function syncPeers() {
  const want = wanted();
  for (const id of want) {
    if (S.profSubs.has(id)) continue;
    if (S.profSubs.size >= MAX_PEERS) break;
    S.profSubs.set(id, S.db.doc(P.profile(id)).onSnapshot(s => { profQ = profQ.then(() => onProfile(id, s)).catch(console.error); }, listenErr));
    S.presSubs.set(id, S.B.presence.watch(id, d => { S.pres[id] = d; computePresence(); }));
  }
  for (const [id, un] of S.profSubs) if (!want.has(id)) {
    un(); S.profSubs.delete(id);
    S.presSubs.get(id)?.(); S.presSubs.delete(id); delete S.pres[id];
    const e = S.pairs.get(id); e?.unsub?.(); S.pairs.delete(id); S.peerDocs.delete(id); S.chats.delete(id);
    if (S.open === id) closeChat();
  }
  refreshNames(); render();
}

let profQ = Promise.resolve();
async function onProfile(id, snap) {
  if (snap.metadata.fromCache && !snap.exists) return;
  if (!S.profSubs.has(id)) return;
  const p = snap.exists ? snap.data() : null;
  if (!p || !p.pub || !(await V.validPub(p.pub))) { render(); return; }
  const fp = await V.keyFp(p.pub);
  const prev = S.pairs.get(id);
  if (prev && prev.fp === fp) return;
  const known = S.settings.known = S.settings.known || {};
  if (known[id] && known[id] !== fp) {
    S.settings.changed = S.settings.changed || {}; S.settings.changed[id] = Date.now();
    if (S.settings.verified) delete S.settings.verified[id];
  }
  if (known[id] !== fp) { known[id] = fp; saveSettings(); }
  const pk = await V.pairKeys(S.keys, S.me, p.pub, id);
  prev?.unsub?.();
  const entry = { ...pk, fp, pub: p.pub, unsub: null };
  S.pairs.set(id, entry);
  S.peerDocs.set(id, new Map());
  entry.unsub = S.db.collection(P.box(id)).where("tag", "==", pk.inn).onSnapshot(s => onPeerBox(id, s), listenErr);
  rebuildSoon(id);
  openLater();
  render();
}

function onMine(snap) {
  const m = new Map();
  for (const d of snap.docs) m.set(d.id, d.data());
  S.myDocs = m;
  if (!S.myReady && !snap.metadata.fromCache) {
    for (const [id, d] of m) if (d.k === "m" && d.dev === S.device) S.local.set(id, JSON.parse(JSON.stringify(d)));
    S.myReady = true; resolveMine();
    prune();
  }
  if (S.call) { const p = S.pairs.get(S.call.peer), d = p && m.get(`${p.out}_c`); if (d) ownNote(S.call.peer, d); }
  S.pairs.forEach((_, id) => rebuildSoon(id));
}
function onPeerBox(id, snap) {
  const m = new Map();
  for (const d of snap.docs) { m.set(d.id, d.data()); if (d.data().k === "c" && !snap.metadata.fromCache) onCallNote(id, d.data()); }
  S.peerDocs.set(id, m);
  rebuildSoon(id);
}

// ---------------- timelines ----------------

const dirty = new Set(); let rebuilding = false;
function rebuildSoon(id) { dirty.add(id); if (!rebuilding) setTimeout(runRebuilds, 20); }
async function runRebuilds() {
  if (rebuilding) return; rebuilding = true;
  try { while (dirty.size) { const id = dirty.values().next().value; dirty.delete(id); await rebuild(id); } }
  finally { rebuilding = false; }
  render();
}
const ck = (tag, r) => `${tag}|${r.id}|${r.iv}|${(r.ct || "").length}`;

async function rebuild(peer) {
  const p = S.pairs.get(peer); if (!p) return;
  const recs = [];
  const mine = new Map();
  for (const [id, d] of S.myDocs) if (d.k === "m" && d.tag === p.out && d.dev !== S.device) mine.set(id, d);
  for (const [id, d] of S.local) if (d.tag === p.out) mine.set(id, d);
  for (const d of mine.values()) for (const m of d.m || []) recs.push([S.me, p.out, m]);
  let peerState = null, theirs = {};
  for (const d of (S.peerDocs.get(peer) || new Map()).values()) {
    if (d.tag !== p.inn) continue;
    if (d.k === "s") peerState = d;
    else if (d.k === "a") await openFace(p, peer, d);
    else if (d.k === "r") theirs = await openReac(p, peer, p.inn, d);
    else if (d.k === "m") for (const m of d.m || []) recs.push([peer, p.inn, m]);
  }
  if (!S.myState.has(peer)) {
    const sd = S.myDocs.get(`${p.out}_s`);
    if (sd) S.myState.set(peer, { dl: sd.dl || 0, rd: sd.rd || 0 });
  }
  const myR = S.myDocs.get(`${p.out}_r`), localR = S.myReac.get(peer);
  const mineRe = localR && localR.ts >= (myR?.ts || 0) ? localR.map : myR ? await openReac(p, S.me, p.out, myR) : {};
  const byId = new Map();
  for (const [from, tag, r] of recs) {
    if (!r || typeof r.id !== "string" || typeof r.ts !== "number") continue;
    if (r.del) { byId.set(from + r.id, { id: r.id, from, ts: r.ts, del: true }); continue; }
    const key = ck(tag, r);
    let body = S.dec.get(key);
    if (body === undefined) {
      try { body = await V.openMsg(p.key, { from, tag, id: r.id, ts: r.ts }, r); } catch { body = null; }
      S.dec.set(key, body);
    }
    byId.set(from + r.id, { id: r.id, from, ts: r.ts, body, bad: body === null });
  }
  const items = [...byId.values()].sort((a, b) => a.ts - b.ts || (a.id < b.id ? -1 : 1));
  let ttl = 0, maxIn = 0;
  for (const it of items) {
    if (it.body?.t === "sys" && it.body.k === "ttl") ttl = Number(it.body.v) || 0;
    if (it.from === peer && it.ts > maxIn) maxIn = it.ts;
  }
  S.chats.set(peer, { peer, items, peerState, ttl, maxIn, mine: mineRe, theirs });
  if (maxIn && S.myReady) {
    const st = S.myState.get(peer) || { dl: 0, rd: 0 };
    if (maxIn > (st.dl || 0)) { st.dl = maxIn; S.myState.set(peer, st); saveState(peer); }
  }
  for (const it of items) {
    if (it.from !== peer || it.ts < S.bootTs || S.seen.has(it.id)) continue;
    S.seen.add(it.id);
    if (it.del || it.body?.t === "sys" || callQuiet(it)) continue;
    const visibleHere = S.open === peer && document.visibilityState === "visible";
    if (!visibleHere && !isHid(peer) && !K.isMuted(S.marks, peer) && !S.marks.arch[peer]) toast(`${it.body?.t === "call" ? "Missed call" : "New message"} from ${nameOf(peer)}`);
  }
  if (S.open === peer) markRead(peer);
  shareFace(peer);
}

function saveState(peer) {
  const p = S.pairs.get(peer); if (!p) return;
  save(P.doc(S.me, `${p.out}_s`), () => {
    const st = S.myState.get(peer) || {};
    const o = { tag: p.out, k: "s", dl: st.dl || 0 };
    if (S.settings.receipts !== false) o.rd = st.rd || 0;
    return o;
  }).catch(() => {});
}
let readsT = 0;
function markRead(peer) {
  const c = S.chats.get(peer); if (!c || !c.maxIn) return;
  if (document.visibilityState !== "visible" || S.front) return;
  if (S.hidden.has(peer) && S.vaultOpen !== "real") return;
  if (S.dhidden.has(peer) && S.vaultOpen !== "decoy") return;
  if (S.marks.un[peer]) { delete S.marks.un[peer]; saveMarks(); }
  if (c.maxIn > (S.reads[peer] || 0)) {
    S.reads[peer] = c.maxIn;
    clearTimeout(readsT); readsT = setTimeout(() => save(P.reads(), () => ({ r: { ...S.reads } })).catch(() => {}), 1200);
  }
  const st = S.myState.get(peer) || { dl: 0, rd: 0 };
  if (S.settings.receipts !== false && c.maxIn > (st.rd || 0)) { st.rd = c.maxIn; S.myState.set(peer, st); saveState(peer); }
}
const keyOf = it => `${it.from}|${it.id}`;
const visibleItems = (c, now = Date.now()) => {
  const cut = S.marks.clear[c?.peer] || 0, gone = S.marks.gone;
  return (c?.items || []).filter(it => !(it.body?.e && it.ts + it.body.e * 1000 <= now) && it.ts > cut && !gone[keyOf(it)]);
};
function unreadOf(peer) {
  const c = S.chats.get(peer); if (!c) return 0;
  const r = S.reads[peer] || 0;
  return visibleItems(c).filter(it => it.from === peer && !it.del && it.body?.t !== "sys" && !callQuiet(it) && it.ts > r).length;
}

// ---------------- sending ----------------

function curBucket(tag) {
  let bid = null, best = null;
  for (const [id, d] of S.local) if (d.tag === tag && d.k === "m" && (!best || d.n > best.n)) { bid = id; best = d; }
  if (!best || best.m.length >= BUCKET_MAX || JSON.stringify(best).length > BUCKET_BYTES) {
    const n = best ? best.n + 1 : 0;
    bid = `${tag}_${S.device}_${n}`; best = { tag, k: "m", dev: S.device, n, ts: Date.now(), m: [] };
    S.local.set(bid, best);
  }
  return [bid, best];
}
let lastTs = 0;
async function send(peer, body) {
  await mineReady;
  const p = S.pairs.get(peer); if (!p) return toast("This contact isn't available.");
  ensureKnock(peer);
  const id = rid(); const ts = lastTs = Math.max(Date.now(), lastTs + 1);
  const rec = { id, ts, ...(await V.sealMsg(p.key, { from: S.me, tag: p.out, id, ts }, body)) };
  S.dec.set(ck(p.out, rec), body);
  const [bid, doc] = curBucket(p.out);
  doc.m.push(rec); doc.ts = ts;
  S.pending.set(id, "sending");
  S.seen.add(id);
  rebuildSoon(peer);
  await flushBucket(bid, [id]);
  if (!S.pending.has(id) && (["text", "img", "voice", "video", "file"].includes(body.t) || (body.t === "call" && body.s === "miss"))) pingPeer(peer);
  rebuildSoon(peer);
}
const knocked = new Set();
function ensureKnock(peer) {
  if (knocked.has(peer) || S.knocks.has(peer)) return;
  knocked.add(peer);
  S.db.doc(P.knockTo(peer)).set({ at: Date.now() }).catch(() => knocked.delete(peer));
}
async function flushBucket(bid, ids = []) {
  try { await save(P.doc(S.me, bid), () => S.local.get(bid) || null); ids.forEach(i => S.pending.delete(i)); }
  catch { ids.forEach(i => S.pending.set(i, "failed")); }
}
function retry(peer, msgId) {
  for (const [bid, d] of S.local) if (d.m.some(m => m.id === msgId)) { S.pending.set(msgId, "sending"); rebuildSoon(peer); flushBucket(bid, [msgId]).then(() => rebuildSoon(peer)); return; }
}
async function unsend(peer, msgId) {
  const p = S.pairs.get(peer); if (!p) return;
  for (const [bid, d] of S.local) {
    const i = d.tag === p.out ? d.m.findIndex(m => m.id === msgId) : -1;
    if (i >= 0) { d.m[i] = { id: msgId, ts: d.m[i].ts, del: 1 }; rebuildSoon(peer); await flushBucket(bid); return; }
  }
  for (const [bid, d0] of S.myDocs) {
    if (d0.k !== "m" || d0.tag !== p.out || d0.dev === S.device) continue;
    const d = JSON.parse(JSON.stringify(d0)); const i = d.m.findIndex(m => m.id === msgId);
    if (i >= 0) { d.m[i] = { id: msgId, ts: d.m[i].ts, del: 1 }; S.myDocs.set(bid, d); rebuildSoon(peer); save(P.doc(S.me, bid), () => d).catch(() => {}); return; }
  }
}
function prune() {
  if (!S.myReady) return;
  const now = Date.now();
  for (const [bid, d] of S.local) {
    const before = d.m.length;
    d.m = d.m.filter(m => { if (m.del) return true; const b = S.dec.get(ck(d.tag, m)); return !(b && b.e && m.ts + b.e * 1000 <= now); });
    if (d.m.length !== before) save(P.doc(S.me, bid), () => S.local.get(bid) || null).catch(() => {});
  }
  // Messages the server sent on schedule sit in entries of their own.
  for (const [bid, d] of S.myDocs) {
    if (d.k !== "m" || !String(d.dev || "").startsWith("s.") || !d.m?.length) continue;
    if (d.m.every(m => { const b = S.dec.get(ck(d.tag, m)); return b && b.e && m.ts + b.e * 1000 <= now; })) { S.myDocs.delete(bid); save(P.doc(S.me, bid), () => null).catch(() => {}); }
  }
}
function tick() { computePresence(); render(); prune(); }

// ---------------- people ----------------

const nameOf = id => (id === S.me ? "You" : (S.names[id]?.name || S.contacts.c[id]?.e || "Someone"));
const avOf = id => (id === S.me ? jpg(S.face?.a) : S.faces.get(id)) || S.names[id]?.avatarUrl || avatarFor(id, nameOf(id));
const isContact = id => !!S.contacts.c[id];
let namesBusy = false;
async function refreshNames() {
  if (!S.B || namesBusy || !S.me) return; namesBusy = true;
  try {
    const ids = [S.me, ...wanted()];
    const ps = await S.B.people.get(ids);
    let changed = false;
    for (const id of ids) {
      const n = ps[id]?.name || ""; const o = S.names[id];
      if (!o || o.name !== n) { S.names[id] = { name: n, avatarUrl: avatarFor(id, n || S.contacts.c[id]?.e || "?") }; changed = true; }
    }
    if (changed) render();
  } catch {} finally { namesBusy = false; }
}
const isVerified = id => S.settings.verified?.[id] && S.settings.verified[id] === S.pairs.get(id)?.fp;
function saveSettings() { return save(P.settings(), () => JSON.parse(JSON.stringify(S.settings))).catch(() => {}); }
function saveContacts() { return save(P.contacts(), () => JSON.parse(JSON.stringify(S.contacts))); }

// ---------------- presence: online + typing ----------------

function setPresence(heartbeat) {
  if (!S.B || !S.entered) return;
  const showMe = S.settings.online !== false && document.visibilityState === "visible" && !S.front;
  S.presAt = Date.now();
  if (showMe) { lastHere = S.presAt; try { localStorage.setItem("veil:ls:" + PROF, lastHere); } catch {} }
  S.B.presence.set({ on: showMe, ty: showMe && S.typingTag ? S.typingTag : null, ls: seenAt() });
}
let lastHere = 0; try { lastHere = Number(localStorage.getItem("veil:ls:" + PROF)) || 0; } catch {}
const seenAt = () => (S.settings.online === false ? null : lastHere || null);
const goOffline = () => S.B.presence.set({ on: false, ty: null, ls: seenAt() });
function lastSeen(peer) {
  const t = S.pres[peer]?.ls;
  if (S.settings.online === false || typeof t !== "number" || S.online.has(peer)) return "";
  return `Last seen ${fmtDay(t).replace(/^(Today|Yesterday)$/, x => x.toLowerCase())} at ${fmtTime(t)}`;
}
function computePresence() {
  const now = Date.now(), on = new Set(), ty = new Map();
  for (const [id, d] of Object.entries(S.pres)) {
    if (!d || typeof d.at !== "number") continue;
    if (d.on && now - d.at < 75000) on.add(id);
    const pair = S.pairs.get(id);
    if (pair && d.ty && d.ty === pair.inn && now - d.at < 9000) ty.set(id, now);
  }
  const changed = [...on].join() !== [...S.online].join() || [...ty.keys()].join() !== [...S.typing.keys()].join();
  S.online = on; S.typing = ty;
  if (changed) render();
}
setInterval(() => { if (S.typing.size) computePresence(); }, 3000);
function typingNow() {
  const p = S.pairs.get(S.open); if (!p || S.settings.online === false) return;
  if (S.typingTag !== p.out || Date.now() - S.presAt > 4000) { S.typingTag = p.out; setPresence(); }
  clearTimeout(S.typingTimer); S.typingTimer = setTimeout(stopTyping, 4000);
}
function stopTyping() { clearTimeout(S.typingTimer); if (S.typingTag) { S.typingTag = null; setPresence(); } }

// Block screenshots (on by default) applies only to hidden chats while they are open. Normal chats and Sudoku
// can always be screenshotted. Android's recent-apps card is blank for messages (normal and hidden) whatever the
// toggle says, and normal for Sudoku. The native side applies the blank card only while the app is in the background.
// Text size (zoom, 80%-140%) and optional text/background colours, chosen in Settings → Appearance.
const clampScale = v => Math.min(1.4, Math.max(0.8, Math.round(v * 10) / 10));
function applyAppearance() {
  const st = S.settings || {}, root = document.documentElement.style;
  const sc = Number.isFinite(st.textScale) ? clampScale(st.textScale) : 1;
  root.zoom = sc === 1 ? "" : String(sc);
  st.textColor ? root.setProperty("--ink", st.textColor) : root.removeProperty("--ink");
  st.bgColor ? root.setProperty("--bg", st.bgColor) : root.removeProperty("--bg");
}
const toHex = c => { const m = String(c).match(/\d+/g); return m && m.length >= 3 ? "#" + m.slice(0, 3).map(n => (+n).toString(16).padStart(2, "0")).join("") : "#000000"; };
function applySecure() { native("setSecure", (!!S.vaultOpen || !!S.drawHid || callSecure) && S.settings.secure !== false); native("setBlankRecents", !S.front || callOverNow); }

// ---------------- formatting ----------------

const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
function fmtTime(ts) { return new Date(ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }); }
function fmtDay(ts) {
  const d = new Date(ts), n = new Date(), y = new Date(); y.setDate(n.getDate() - 1);
  if (sameDay(d, n)) return "Today"; if (sameDay(d, y)) return "Yesterday";
  if (n - d < 6 * 864e5) return d.toLocaleDateString([], { weekday: "long" });
  return d.toLocaleDateString([], { day: "numeric", month: "short", year: d.getFullYear() === n.getFullYear() ? undefined : "numeric" });
}
function fmtList(ts) {
  const d = new Date(ts), n = new Date(), y = new Date(); y.setDate(n.getDate() - 1);
  if (sameDay(d, n)) return fmtTime(ts); if (sameDay(d, y)) return "Yesterday";
  if (n - d < 6 * 864e5) return d.toLocaleDateString([], { weekday: "short" });
  return d.toLocaleDateString([], { day: "numeric", month: "short" });
}
function linkify(text) { return esc(text).replace(/https:\/\/[^\s<]+[^\s<.,;:!?)'"&]/g, u => `<a href="${u}" target="_blank" rel="noopener noreferrer" style="color:inherit;text-decoration:underline">${u}</a>`); }
function sysText(it, peer) {
  const who = it.from === S.me ? "You" : nameOf(peer);
  if (it.body.k === "ttl") return Number(it.body.v) ? `${who} turned on disappearing messages · ${ttlName(Number(it.body.v))}` : `${who} turned off disappearing messages`;
  return "";
}
// What a message says in one line: its text, or what kind of attachment it is.
const bodyText = b => { const c = b?.c ? `: ${b.c}` : ""; return b?.t === "img" ? (b.m === "image/gif" ? "GIF" : "Photo") + c : b?.t === "video" ? "Video" + c : b?.t === "voice" ? "Voice message" : b?.t === "file" ? F.cleanName(b.n) + c : String(b?.x || ""); };
const glance = b => (b?.t === "text" && GI.gifLink(b.x) ? "GIF" : bodyText(b)); // for the chat list and quotes
function preview(it, peer) {
  if (!it) return "";
  if (it.del) return it.from === S.me ? "You deleted a message" : "Message deleted";
  if (it.bad) return "Couldn't decrypt this message";
  if (it.body?.t === "sys") return sysText(it, peer);
  if (it.body?.t === "call") { const d = CA.describe(it.body, it.from === S.me); return d.missed ? d.title : `${d.title}, ${d.line.toLowerCase()}`; }
  return (it.from === S.me ? "You: " : "") + glance(it.body).replace(/\s+/g, " ");
}
function ticks(it, peer) {
  const st = S.pending.get(it.id);
  if (st === "sending") return ico("clock");
  if (st === "failed") return `<span style="color:var(--accent);opacity:1">${ico("alert")}</span>`;
  const ps = S.chats.get(peer)?.peerState;
  if (ps && S.settings.receipts !== false && (ps.rd || 0) >= it.ts) return `<span class="read">${ico("check2")}</span>`;
  if (ps && (ps.dl || 0) >= it.ts) return ico("check2");
  return ico("check");
}

// ---------------- rendering ----------------

let rq = 0;
function render() {
  if (rq) return;
  const run = () => { if (!rq) return; rq = 0; cancelAnimationFrame(raf); clearTimeout(tmo); draw(); };
  rq = 1; const raf = requestAnimationFrame(run), tmo = setTimeout(run, 120);
}
function draw() {
  if ($("app").hidden) return;
  drawList(); if (S.inVault) drawVault(); drawChat(); drawTitle(); syncNative(); if (callUi) drawCall();
}
function chatRows(ids, q) {
  return ids.map(id => {
    const c = S.chats.get(id), vis = visibleItems(c), last = vis[vis.length - 1];
    return { id, last, ts: last?.ts || 0, unread: unreadOf(id) };
  }).map(r => { const cut = S.marks.clear[r.id] || 0; r.ts ||= cut; r.cleared = !!cut; return r; })
    .filter(r => r.last || r.cleared || S.drafts.get(r.id)).filter(r => !q || nameOf(r.id).toLowerCase().includes(q))
    .sort((a, b) => !!S.marks.pin[b.id] - !!S.marks.pin[a.id] || b.ts - a.ts);
}
function rowHtml(r) {
  const typing = S.typing.has(r.id), draft = S.drafts.get(r.id);
  let pv;
  if (typing) pv = `<span style="color:var(--accent)">typing…</span>`;
  else if (draft && S.open !== r.id) pv = `<span style="color:var(--accent)">Draft:</span> ${esc(draft)}`;
  else {
    const mineTick = r.last && r.last.from === S.me && !r.last.del && r.last.body?.t !== "sys" ? ticks(r.last, r.id) : "";
    const tm = r.last?.body?.e ? ico("timer") : "";
    pv = `${mineTick}${tm}<span style="overflow:hidden;text-overflow:ellipsis">${esc(preview(r.last, r.id))}</span>`;
  }
  const un = !r.unread && !!S.marks.un[r.id];
  const marks = (S.marks.pin[r.id] ? ico("pin") : "") + (K.isMuted(S.marks, r.id) ? ico("mute") : "");
  return `<button class="row ${r.unread || un ? "unread" : ""} ${S.open === r.id ? "on" : ""}" data-peer="${esc(r.id)}" role="listitem">
    <img class="av" src="${esc(avOf(r.id))}" alt="">${S.online.has(r.id) ? `<i class="dot-on"></i>` : ""}
    <span><span class="nm">${esc(nameOf(r.id))}${isVerified(r.id) ? `<span class="vbadge" title="Verified">${ico("shield")}</span>` : ""}${!isContact(r.id) ? `<span class="tag">New</span>` : ""}</span><span class="pv">${pv}</span></span>
    <span class="rt"><span>${r.ts ? esc(fmtList(r.ts)) : ""}</span><span class="rm">${marks}${r.unread ? `<span class="badge">${r.unread > 99 ? "99+" : r.unread}</span>` : un ? `<span class="badge" aria-label="Marked as unread"></span>` : ""}</span></span>
  </button>`;
}
function drawList() {
  const q = $("search-pin").value.trim().toLowerCase();
  const all = chatRows([...S.pairs.keys()].filter(id => !isHid(id)), q), arch = all.filter(r => S.marks.arch[r.id]);
  if (S.inArch && (!arch.length || q)) S.inArch = false;
  const rows = q ? all : S.inArch ? arch : all.filter(r => !S.marks.arch[r.id]);
  const hits = q.length > 1 ? searchAll(q) : [];
  const archRow = !q && arch.length ? `<button class="archrow" data-act="arch">${ico(S.inArch ? "back" : "arch")}<span>${S.inArch ? "Back to all chats" : "Archived"}</span><small>${S.inArch ? "" : arch.length}</small></button>` : "";
  let html;
  if (rows.length || hits.length || archRow) html = archRow + rows.map(rowHtml).join("") + (hits.length ? `<h2 class="hd">Messages</h2>${hits.map(hitHtml).join("")}` : "");
  else if (q) html = `<div class="empty"><p>Nothing found.</p></div>`;
  else if (PROF) html = `<div class="empty"><img class="av lg" src="${esc(avOf(S.me))}" alt=""><h2>You're ${esc(myName())} here</h2><p>This profile has no chats yet. Share its invite code and friends can add you with that alone.</p><button class="btn ink" id="empty-code">Get my invite code</button><button class="btn ghost" id="empty-new">Add someone</button></div>`;
  else html = `<div class="empty"><h2>Quiet in here</h2><p>Add a friend by their email or invite code to start an encrypted conversation.</p><button class="btn pri" id="empty-new">${ico("compose")}New chat</button><button class="link" id="empty-invite">Invite a friend to Veil</button></div>`;
  const el = $("list");
  if (el._h !== html) { el.innerHTML = html; el._h = html; const b = $("empty-new"); if (b) b.onclick = newChat; const i = $("empty-invite"); if (i) i.onclick = invite; const c = $("empty-code"); if (c) c.onclick = invitePage; }
}
function drawVault() {
  const ids = [...(S.vaultOpen === "real" ? S.hidden : S.vaultOpen === "decoy" ? S.dhidden : [])].filter(id => S.pairs.has(id));
  const rows = chatRows(ids, "");
  const withEmpty = ids.filter(id => !rows.some(r => r.id === id)).map(id => ({ id, last: null, ts: 0, unread: 0 }));
  const all = [...rows, ...withEmpty];
  const html = all.length ? all.map(rowHtml).join("") : `<div class="empty" style="position:relative;z-index:1"><h2>Nothing hidden</h2><p>Press and hold any chat in your list, then choose Hide.</p></div>`;
  const el = $("vault-list");
  if (el._h !== html) { el.innerHTML = html; el._h = html; }
}
function drawTitle() {
  // The app presents itself as Sudoku: no unread counts in the title or on the launcher icon.
  document.title = "Sudoku";
  native("setBadge", 0);
}

let lastChatHtml = "", lastChatPeer = null;
function drawChat() {
  const peer = S.open, has = !!peer && S.pairs.has(peer);
  $("chat-empty").hidden = has; $("chat-top").hidden = !has; $("msgs").hidden = !has;
  $("composer").hidden = !has; $("readonly").hidden = true;
  $("replybar").hidden = !has || !(S.reply || S.edit) || !!S.sel;
  $("selbar").hidden = $("seltop").hidden = !has || !S.sel; $("findbar").hidden = !has || !S.find; $("findnav").hidden = !has || !S.find;
  if (has && (S.sel || S.find)) $("composer").hidden = true;
  if (has && (S.sel || S.find)) $("chat-top").hidden = true;
  $("recbar").hidden = !has || !rec; if (rec) $("composer").hidden = $("replybar").hidden = true;
  $("reqbar").hidden = !has || isContact(peer);
  $("chat").classList.toggle("vault-mode", has && isHid(peer));
  if (!has) { $("tolast").hidden = true; if (lastChatPeer) { $("msgs").innerHTML = ""; lastChatHtml = ""; } lastChatPeer = null; return; }
  if (!isContact(peer)) $("req-text").textContent = `${nameOf(peer)} isn't in your contacts. Only reply if you know them.`;
  $("chat-call").hidden = $("chat-video").hidden = !isContact(peer);
  $("chat-name").innerHTML = esc(nameOf(peer)) + (isHid(peer) ? ` <span class="vbadge" title="Hidden chat">${ico("eyeoff")}</span>` : "");
  $("chat-av").src = avOf(peer);
  const st = $("chat-status");
  if (S.typing.has(peer)) { st.className = "live"; st.innerHTML = "typing…"; }
  else if (S.online.has(peer)) { st.className = "live"; st.innerHTML = "online"; }
  else if (lastSeen(peer)) { st.className = ""; st.textContent = lastSeen(peer); }
  else if (isVerified(peer)) { st.className = ""; st.innerHTML = `${ico("shield")}Verified · end-to-end encrypted`; }
  else { st.className = ""; st.innerHTML = `${ico("lock")}End-to-end encrypted`; }
  const c = S.chats.get(peer);
  $("ttl-ind").hidden = !c?.ttl;
  if (S.reply) { $("reply-who").textContent = S.reply.from === S.me ? "You" : nameOf(peer); $("reply-text").textContent = S.reply.x; }
  if (S.edit) { $("reply-who").textContent = "Editing message"; $("reply-text").textContent = S.edit.later ? "Changes the message before it's sent" : "For 15 minutes after sending"; }
  const items = visibleItems(c);
  if (S.sel) for (const k of S.sel) if (!items.some(it => keyOf(it) === k)) S.sel.delete(k);
  if (S.find) S.find.hits = findHits(items);
  const out = [`<button class="e2e" data-act="verify">${ico("lock")}<span>Messages are end-to-end encrypted. Only you and ${esc(nameOf(peer))} can read them. Tap to verify.</span></button>`];
  const changedAt = S.settings.changed?.[peer];
  let prev = null, lastDay = "", changedShown = false;
  const pushChanged = () => { out.push(`<button class="sys warn" data-act="verify">${ico("alert")}${esc(nameOf(peer))}'s security code changed. Tap to verify.</button>`); changedShown = true; };
  for (const it of items) {
    if (changedAt && !changedShown && it.ts > changedAt) pushChanged();
    const day = fmtDay(it.ts);
    if (day !== lastDay) { out.push(`<div class="day">${esc(day)}</div>`); lastDay = day; prev = null; }
    if (it.body?.t === "sys") { out.push(`<div class="sys">${ico("timer")}${esc(sysText(it, peer))}</div>`); prev = null; continue; }
    const me = it.from === S.me;
    const cont = prev && prev.from === it.from && it.ts - prev.ts < 180000;
    const cls = ["b", me ? "me" : "them", cont ? "cont" : "", prev && !cont ? "gap" : "", it.del || it.bad ? "del" : "", S.pending.get(it.id) === "failed" ? "fail" : ""].join(" ");
    let inner;
    if (it.del) inner = me ? "You deleted this message" : "This message was deleted";
    else if (it.bad) inner = "Couldn't decrypt this message";
    else {
      const r = it.body.r;
      const q = r ? `<span class="q" data-q="${esc(`${r.w}|${r.id}`)}"><b>${esc(r.w === S.me ? "You" : nameOf(r.w))}</b>${esc(r.x)}</span>` : "";
      const words = t => (S.find?.q ? markText(t, S.find.q) : linkify(t));
      inner = it.body?.t === "call" ? callHtml(it) : ["img", "voice", "video", "file"].includes(it.body?.t) ? mediaHtml(peer, it, words) : !S.find && gifHtml(it.body) || words(it.body.x || "");
      inner = (it.body.fw ? `<span class="fwd">${ico("fwd")}Forwarded</span>` : "") + q + inner;
    }
    const key = keyOf(it), re = it.del ? [] : K.chips(c.mine, c.theirs, key);
    const reHtml = re.length ? `<span class="res">${re.map(x => `<button class="re ${x.mine ? "mine" : ""}" type="button" data-e="${esc(x.e)}" aria-label="${esc(x.e)} ${x.n}${x.mine ? ", yours" : ""}">${esc(x.e)}${x.n > 1 ? `<i>${x.n}</i>` : ""}</button>`).join("")}</span>` : "";
    const meta = `<span class="meta">${it.body?.e ? `<span class="tm">${ico("timer", "width:14px;height:14px")}</span>` : ""}${S.marks.star[key] ? `<span class="stm" aria-label="Starred">${ico("star")}</span>` : ""}${it.body?.ed ? "Edited " : ""}${esc(fmtTime(it.ts))}${me && !it.del ? ticks(it, peer) : ""}</span>`;
    const at = S.find && S.find.hits[S.find.i] === key ? " hit-now" : "";
    const bubble = `<div class="${cls}${re.length ? " has-re" : ""}${at}" data-key="${esc(key)}" data-mid="${esc(it.id)}" data-from="${esc(it.from)}">${inner}${meta}${reHtml}</div>`;
    out.push(S.sel ? `<div class="srow ${S.sel.has(key) ? "on" : ""}"><i class="ck">${S.sel.has(key) ? ico("check") : ""}</i>${bubble}</div>` : bubble);
    prev = it;
  }
  if (changedAt && !changedShown) pushChanged();
  const waiting = S.sel || S.find ? [] : laterList().filter(x => x.to === peer);
  if (waiting.length) out.push(`<div class="sys">Only you can see ${waiting.length === 1 ? "this" : "these"} until ${waiting.length === 1 ? "it's" : "they're"} sent</div>`);
  for (const w of waiting) out.push(`<div class="b me wait" data-later="${esc(w.id)}">${w.bad ? "This message can't be opened any more" : linkify(w.body.x || "")}<span class="meta">${ico("clock")}${esc(L.whenText(w.at))}</span></div>`);
  if (!S.sel && !S.find) for (const j of jobs) if (j.peer === peer) out.push(jobHtml(j));
  if (S.typing.has(peer)) out.push(`<div class="typing" aria-label="typing"><i></i><i></i><i></i></div>`);
  if (S.sel) $("sel-n").textContent = `${S.sel.size} selected`;
  if (S.find) $("find-n").textContent = !S.find.q ? "" : S.find.hits.length ? `${S.find.hits.length - S.find.i} of ${S.find.hits.length}` : "No matches";
  const html = out.join("");
  const box = $("msgs");
  if (html === lastChatHtml && lastChatPeer === peer) return;
  const near = box.scrollHeight - box.scrollTop - box.clientHeight < 140;
  const switched = lastChatPeer !== peer;
  const inc = items.filter(it => it.from === peer).length;
  if (switched || near) S.newBelow = 0; else if (inc > S.lastInc) S.newBelow += inc - S.lastInc;
  S.lastInc = inc;
  // Only a message that just arrived moves in; the rest of the chat stays still.
  const old = switched ? null : new Set([...box.querySelectorAll(".b[data-key]")].map(b => b.dataset.key));
  box.innerHTML = html; lastChatHtml = html; lastChatPeer = peer;
  if (old) for (const b of box.querySelectorAll(".b[data-key]")) if (!old.has(b.dataset.key)) b.classList.add("fresh");
  drawPlay(); drawJobs(); photoWatch.disconnect();
  for (const b of box.querySelectorAll(".ph")) if (!photoFailed.has(b.dataset.photo)) photoWatch.observe(b);
  // A photo that was deleted or has disappeared must not stay on screen.
  if (!$("viewer").hidden && $("viewer").dataset.id !== "face" && !items.some(it => !it.del && (it.body?.f || "gif:" + it.body?.x?.trim()) === $("viewer").dataset.id)) closeViewer();
  if (S.find && !switched) { /* the search decides where to look */ }
  else if (switched || near || S.forceBottom) { box.scrollTop = box.scrollHeight; S.forceBottom = false; S.newBelow = 0; }
  drawToLast();
}
function drawToLast() {
  const b = $("msgs"), far = !b.hidden && !S.sel && !S.find && b.scrollHeight - b.scrollTop - b.clientHeight > 260;
  if (!far) S.newBelow = 0;
  const t = $("tolast"); t.hidden = !far;
  t.lastElementChild.textContent = S.newBelow ? `${S.newBelow} new` : "";
}
$("msgs").addEventListener("scroll", drawToLast, { passive: true });
$("tolast").onclick = () => { const b = $("msgs"); b.scrollTop = b.scrollHeight; S.newBelow = 0; drawToLast(); };

// ---------------- navigation ----------------

function openChat(id) {
  if (!S.pairs.has(id)) return;
  if (S.open && S.open !== id) { stopEdit(); S.drafts.set(S.open, $("draft").value); }
  S.open = id; S.reply = null; S.sel = S.find = null; S.forceBottom = true;
  $("draft").value = S.drafts.get(id) || ""; updateSend();
  $("app").classList.add("in-chat");
  draw(); autosize(); markRead(id); unstashTray(id);
  if (FINE) setTimeout(() => $("draft").focus(), 30);
}
function closeChat() {
  stopEdit(); S.sel = S.find = null;
  if (S.open) { const v = $("draft").value; if (v.trim()) S.drafts.set(S.open, v); else S.drafts.delete(S.open); }
  stopTyping(); cancelVoice(); stopPlay(); closeViewer(); stashTray();
  S.open = null; S.reply = null; $("app").classList.remove("in-chat"); render();
}
$("chat-back").onclick = closeChat;
$("chat-who").onclick = () => S.open && contactPage(S.open);
$("chat-more").onclick = () => S.open && chatMenu(S.open);
$("req-add").onclick = () => S.open && addKnocker(S.open);
$("req-block").onclick = () => S.open && blockSheet(S.open);

function wirePress(container, onTap, onHold, sel) {
  let t = 0, held = false, sx = 0, sy = 0, target = null;
  container.addEventListener("pointerdown", e => {
    target = e.target.closest(sel); if (!target) return;
    held = false; sx = e.clientX; sy = e.clientY;
    clearTimeout(t); t = setTimeout(() => { held = true; navigator.vibrate?.(12); onHold(target); }, 520);
  });
  const cancel = e => { if (e && target && (Math.abs(e.clientX - sx) > 10 || Math.abs(e.clientY - sy) > 10)) clearTimeout(t); };
  container.addEventListener("pointermove", cancel);
  container.addEventListener("pointerup", () => clearTimeout(t));
  container.addEventListener("pointercancel", () => clearTimeout(t));
  container.addEventListener("contextmenu", e => { const el = e.target.closest(sel); if (!el) return; e.preventDefault(); clearTimeout(t); if (!held) { held = true; onHold(el); } });
  container.addEventListener("click", e => { const el = e.target.closest(sel); if (!el) return; if (held) { held = false; e.preventDefault(); return; } onTap(el, e); });
}
wirePress($("list"), el => openChat(el.dataset.peer), el => rowMenu(el.dataset.peer), ".row");
wirePress($("vault-list"), el => openChat(el.dataset.peer), el => rowMenu(el.dataset.peer), ".row");
wirePress($("msgs"), (el, e) => {
  if (S.sel) { // choosing messages: a tap only picks
    e.preventDefault(); if (!el.dataset.key) return;
    S.sel.has(el.dataset.key) ? S.sel.delete(el.dataset.key) : S.sel.add(el.dataset.key);
    if (!S.sel.size) S.sel = null;
    return render();
  }
  if (e.target.closest("a")) return;
  const re = e.target.closest(".re"), q = e.target.closest(".q");
  if (re) { e.preventDefault(); return react(S.open, el.dataset.key, re.dataset.e); }
  if (q) return jumpTo(q.dataset.q);
  if (el.dataset.later) return laterMenu(el.dataset.later);
  if (el.dataset.job) return jobMenu(el.dataset.job);
  if (el.dataset.act === "verify") return verifySheet(S.open);
  if (el.dataset.mid && S.pending.get(el.dataset.mid) === "failed") retry(S.open, el.dataset.mid);
  else if (e.target.closest(".cl.miss")) startCall(S.open, !!S.chats.get(S.open)?.items.find(i => i.id === el.dataset.mid)?.body?.v);
}, el => { if (S.sel) return; if (el.dataset.mid) msgMenu(el); else if (el.dataset.later) laterMenu(el.dataset.later); else if (el.dataset.job) jobMenu(el.dataset.job); }, ".b,.e2e,.sys.warn");
// Links open in the phone's browser.
document.addEventListener("click", e => {
  const a = e.target.closest("a[href^='https://']"); if (!a || e.defaultPrevented) return;
  if (NATIVE && typeof NATIVE.openUrl === "function") { e.preventDefault(); native("openUrl", a.href); }
});

// ---------------- composer ----------------

function autosize() { const t = $("draft"); t.style.height = "auto"; if (t.scrollHeight) t.style.height = Math.min(140, t.scrollHeight) + "px"; }
function updateSend() { $("send").disabled = !$("draft").value.trim(); }
$("draft").addEventListener("input", () => { autosize(); updateSend(); if ($("draft").value) typingNow(); else stopTyping(); });
$("draft").addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey && FINE && !e.isComposing) { e.preventDefault(); $("composer").requestSubmit(); } });
// ---------------- voice messages ----------------
// ms: finished parts; at: when the running part began, 0 while paused; lv: loudness, ten times a second.
let rec = null, recAsking = false;
const recMs = () => (rec ? Math.min(VC.MAX_VOICE_MS, rec.ms + (rec.at ? Date.now() - rec.at : 0)) : 0);
// Disappearing messages apply to attachments too.
const withTimer = (peer, body) => { const ttl = S.chats.get(peer)?.ttl; return ttl ? { ...body, e: ttl } : body; };
$("mic").addEventListener("click", startVoice);
let micAsked = 0;
window.veilMic = ok => {
  endPick();
  const forCall = micWait; micWait = null; forCall?.(ok); if (forCall && ok) return;
  if (ok) return toast("Microphone allowed. Tap the mic to record.");
  // An instant refusal means Android showed no question, so take the person to the setting.
  if (Date.now() - micAsked < 700) {
    picking = 0; stopAway(); // going to Android settings is leaving the app
    if (native("openAppSettings")) return toast("Open Permissions, then allow Microphone.", 4500);
  }
  toast(forCall ? "Calls need the microphone. Allow it to talk." : "Microphone not allowed. Tap the mic to try again.");
};
async function startVoice() {
  if (S.call) return toast("You're on a call. Record after it ends.");
  const peer = S.open; if (rec || recAsking || !peer || !S.pairs.get(peer)) return;
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") return toast("Recording isn't available on this device.");
  // The Android app asks for the permission itself, before the page touches the microphone.
  if (native("micState") === "ask") { startPick(); micAsked = Date.now(); native("askMic"); return; }
  let stream; recAsking = true;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch (err) { return toast(err?.name === "NotAllowedError" ? "Allow the microphone to send voice messages." : "Couldn't start the microphone. Try again."); }
  finally { recAsking = false; }
  const off = () => stream.getTracks().forEach(t => t.stop());
  if (S.open !== peer) return off();
  stopPlay(); stopEdit(); $("draft").blur();
  const mime = VC.pickAudioType(t => MediaRecorder.isTypeSupported(t));
  const r = new MediaRecorder(stream, mime ? { mimeType: mime } : {}), x = { r, off, peer, chunks: [], ms: 0, at: Date.now(), lv: [], ctx: null, an: null };
  r.ondataavailable = e => { if (e.data?.size) x.chunks.push(e.data); };
  try { // only for the moving picture of the sound; recording works without it
    x.ctx = new AudioContext(); x.an = x.ctx.createAnalyser(); x.an.fftSize = 512; x.ctx.createMediaStreamSource(stream).connect(x.an);
  } catch { x.an = null; }
  rec = x; r.start(); x.tick = setInterval(recTick, 100); recDraw(); draw();
}
function recTick() {
  if (!rec) return;
  if (rec.at) {
    let top = 0;
    if (rec.an) { const b = new Uint8Array(rec.an.fftSize); rec.an.getByteTimeDomainData(b); for (const v of b) top = Math.max(top, Math.abs(v - 128) / 128); }
    rec.lv.push(top);
    if (recMs() >= VC.MAX_VOICE_MS) { recPause(true); toast("That's the 2-minute limit. Send it or cancel."); }
  }
  recDraw();
}
const REC_BARS = 58;
$("rec-bars").innerHTML = "<i></i>".repeat(REC_BARS);
function recDraw() {
  $("rec-time").textContent = F.clock(recMs());
  $("recbar").classList.toggle("held", !rec.at);
  const full = recMs() >= VC.MAX_VOICE_MS;
  $("rec-pause").textContent = rec.at ? "Pause" : "Resume"; $("rec-pause").disabled = full;
  const lv = rec.lv.slice(-REC_BARS);
  [...$("rec-bars").children].forEach((b, i) => { b.classList.toggle("on", i < lv.length); b.style.height = i < lv.length ? `${Math.round(12 + 88 * Math.min(1, Math.sqrt(lv[i]) * 1.2))}%` : "12%"; });
}
function recPause(full = false) {
  if (!rec) return;
  if (rec.at) { rec.ms = full ? VC.MAX_VOICE_MS : recMs(); rec.at = 0; try { rec.r.pause(); } catch {} }
  else if (rec.ms < VC.MAX_VOICE_MS) { rec.at = Date.now(); try { rec.r.resume(); } catch {} }
  recDraw();
}
function recEnd() { const x = rec; rec = null; clearInterval(x.tick); x.ctx?.close().catch(() => {}); return x; }
// Leaving the app or the chat throws the recording away and switches the microphone off.
function cancelVoice() { if (!rec) return; const x = recEnd(); x.r.onstop = null; try { x.r.stop(); } catch {} x.off(); }
$("rec-cancel").onclick = () => { cancelVoice(); draw(); };
$("rec-pause").onclick = () => recPause();
$("rec-send").onclick = async () => {
  if (!rec) return; const ms = recMs(), x = recEnd(), mime = x.r.mimeType || "audio/webm";
  await new Promise(res => { x.r.onstop = res; x.r.stop(); }); x.off(); draw();
  const id = rid(); let body;
  try { body = { ...VC.voiceBody({ fileId: id, ms, mime }), w: F.packLevels(x.lv) }; } catch (err) { return toast(err.message); }
  queueJobs([{ id, peer: x.peer, blob: new Blob(x.chunks, { type: mime }), body: takeReply(x.peer, body) }]);
};
// Whatever is sent next answers the message being replied to.
function takeReply(peer, body) {
  if (!S.reply || S.open !== peer) return body;
  const r = { id: S.reply.id, w: S.reply.from, x: S.reply.x.slice(0, 120) }; S.reply = null; return { ...body, r };
}

// Playing: one at a time, and it keeps going when the chat redraws around it.
let play = null, rate = 1;
const voiceHtml = (peer, b) => `<span class="vp" data-voice="${esc(b.f)}" data-peer="${esc(peer)}" data-ms="${Number(b.d) || 0}"><button class="vp-b" type="button" aria-label="Play voice message">${ico("play")}${ico("pause")}</button><span class="wave" aria-hidden="true">${F.levels(b.w).map(n => `<i style="height:${14 + n * 9}%"></i>`).join("")}</span><button class="vp-r" type="button" aria-label="Playback speed">1x</button><span class="vp-t">${F.clock(Number(b.d) || 0)}</span></span>`;
function stopPlay() { const p = play; play = null; if (p?.a) { p.a.onended = p.a.ontimeupdate = null; p.a.pause(); } if (p?.url) URL.revokeObjectURL(p.url); drawPlay(); }
function drawPlay() {
  for (const v of document.querySelectorAll(".vp")) {
    const on = play?.id === v.dataset.voice, ms = Number(v.dataset.ms), at = on && play.a ? play.a.currentTime * 1000 : 0, bars = v.querySelectorAll(".wave i");
    v.classList.toggle("on", on); v.classList.toggle("held", on && !!play.a?.paused);
    bars.forEach((b, i) => b.classList.toggle("past", on && i < bars.length * at / (ms || 1)));
    v.querySelector(".vp-t").textContent = on ? `${F.clock(Math.min(at, ms))} of ${F.clock(ms)}` : F.clock(ms);
    v.querySelector(".vp-r").textContent = `${rate}x`;
    v.querySelector(".vp-b").setAttribute("aria-label", on && !play.a?.paused ? "Pause" : "Play voice message");
  }
}
async function playVoice(v) {
  const id = v.dataset.voice, peer = v.dataset.peer, body = bodyOf(peer, id); if (!body) return;
  if (play?.id === id) { if (!play.a) return; if (play.a.paused) play.a.play().catch(() => {}); else play.a.pause(); return drawPlay(); }
  stopPlay(); const p = play = { id, a: null, url: "" }; drawPlay();
  try {
    const url = URL.createObjectURL(new Blob([await getFile(peer, body)], { type: body.m }));
    if (play !== p) return URL.revokeObjectURL(url);
    p.url = url; p.a = new Audio(url); p.a.playbackRate = rate; p.a.ontimeupdate = drawPlay; p.a.onended = stopPlay;
    await p.a.play(); drawPlay();
  } catch { if (play === p) { stopPlay(); toast("Couldn't play this voice message."); } }
}
// Taps on pictures, videos, files and voice messages, in the chat and on pages alike.
function mediaTap(e) {
  const t = s => e.target.closest(s); let el;
  if ((el = t(".vp"))) {
    if (t(".vp-b")) playVoice(el);
    else if (t(".vp-r")) { rate = { 1: 1.5, 1.5: 2, 2: 1 }[rate]; if (play?.a) play.a.playbackRate = rate; drawPlay(); }
    else if (t(".wave") && play?.id === el.dataset.voice && play.a) { const r = t(".wave").getBoundingClientRect(); play.a.currentTime = Math.min(0.98, Math.max(0, (e.clientX - r.left) / r.width)) * Number(el.dataset.ms) / 1000; drawPlay(); }
  }
  else if ((el = t(".ph"))) loadPhoto(el);
  else if ((el = t(".ph-img"))) openViewer(el);
  else if ((el = t(".vid"))) openVideo(el);
  else if ((el = t(".fo"))) openDoc(el);
  else if ((el = t(".fs"))) { const b = bodyOf(el.dataset.peer, el.dataset.file); if (b) saveFile(el.dataset.peer, b); }
  else return false;
  return true;
}
$("msgs").addEventListener("click", e => { if (!e.defaultPrevented) mediaTap(e); }); // prevented: the end of a long press

// ---------------- picking ----------------
// Choosing something or answering Android's microphone prompt briefly takes the screen away from
// the app, so it isn't treated as leaving straight away. It is as soon as the phone reports Home
// or Recents, or after PICK_MS away. What was picked after that waits in its chat.
const PICK_MS = 60 * 1000;
let picking = 0, awayAt = 0, awayTimer = 0, shrinking = 0;
const stopAway = () => { clearTimeout(awayTimer); awayTimer = 0; awayAt = 0; };
const startPick = () => { stopAway(); picking = Date.now(); };
const endPick = () => { const mine = picking; setTimeout(() => { if (picking === mine) picking = 0; }, 1500); };
const INPUTS = { "photo-file": "", "photo-cam": "", "video-file": "", "any-file": "file" };
function pick(id) {
  if (Date.now() - shrinking < 15000) return toast("Still getting your last video ready.");
  const i = $(id); i._peer = S.open; startPick();
  if (id === "video-file") native("videoPick", S.settings.smaller !== false);
  i.click();
}
for (const [id, asked] of Object.entries(INPUTS)) {
  $(id).addEventListener("cancel", endPick);
  $(id).addEventListener("change", e => { const i = e.target, files = [...i.files], peer = i._peer || S.open; i._peer = null; i.value = ""; shrinking = 0; addPicked(peer, files, asked); });
}
// The phone is making a long video small enough to send.
window.veilShrink = pct => { if (pct < 0) { shrinking = 0; $("toast").classList.remove("on"); return; } shrinking = Date.now(); toast(`Making the video smaller… ${Math.round(pct)}%`, 6000); };
function attachSheet() {
  const tile = (act, icon, t, s) => `<button class="way" type="button" data-act="${act}">${ico(icon)}<b>${t}</b><small>${s}</small></button>`;
  $("draft").blur();
  openSheet(`<h2>Send to ${esc(nameOf(S.open).split(" ")[0])}</h2><div class="ways">${tile("photos", "img", "Photos", `Up to ${F.MAX_PICK} at once`)}${tile("cam", "cam", "Camera", "Take a photo")}${tile("video", "video", "Video", "Up to 25 MB")}${tile("file", "doc", "File", "Up to 25 MB")}</div>
    <p class="muted small" style="margin-top:14px">Videos and files stay on the server for 30 days. Photos stay longer.</p>`,
    Object.fromEntries([["photos", "photo-file"], ["cam", "photo-cam"], ["video", "video-file"], ["file", "any-file"]].map(([a, id]) => [a, () => { closeSheet(); pick(id); }])));
}
$("attach").addEventListener("click", attachSheet);

// ---------------- the preview before sending ----------------
// Nothing leaves the phone until Send. If the app covers itself or the chat closes meanwhile, the
// preview waits (LATE_MS at most) and comes back only when that same chat is opened again.
const LATE_MS = 10 * 60 * 1000, late = new Map();
let tray = null, trayKey = "";
const dropItems = t => { for (const it of t?.items || []) if (it.url) URL.revokeObjectURL(it.url); };
const cleanPicks = () => { if (!tray && !late.size && !jobs.length && Date.now() - shrinking > 15000) native("photoDone"); }; // never while a video is still being made smaller
async function addPicked(peer, files, asked) {
  endPick(); if (!files.length || !peer || !S.pairs.get(peer)) return cleanPicks();
  // Nothing about a chat may show over Sudoku: a problem is reported after unlocking.
  const say = m => { if (S.front) S.lateToast = m; else toast(m, 4500); };
  const t = tray?.peer === peer ? tray : late.get(peer) || { peer, items: [], i: 0 }, room = F.MAX_PICK - t.items.length;
  if (files.length > room) { files = files.slice(0, room); say(`Up to ${F.MAX_PICK} at once. The rest were left out.`); }
  const fresh = [];
  for (const file of files) {
    const kind = F.kindOf(file, asked);
    if (kind !== "img") try { F[kind === "video" ? "videoBody" : "fileBody"]({ name: file.name, bytes: file.size, ms: 0 }); } catch (err) { say(err.message); continue; }
    fresh.push({ kind, file, name: F.cleanName(file.name), cap: "", busy: true });
  }
  if (!fresh.length) return cleanPicks();
  keepCaption(); t.i = t.items.length; t.items.push(...fresh); t.at = Date.now();
  if (!S.front && S.open === peer) { late.delete(peer); tray = t; $("draft").blur(); drawTray(); }
  else { late.set(peer, t); say("What you picked is ready. Open the chat to send it."); }
  for (const it of fresh) {
    try { await prepare(it); it.busy = false; }
    catch (err) { t.items = t.items.filter(x => x !== it); t.i = Math.max(0, Math.min(t.i, t.items.length - 1)); say(/^GIFs/.test(err?.message) ? err.message : it.kind === "img" ? "Couldn't open that photo." : "Couldn't open that file."); if (!t.items.length) { late.delete(peer); if (tray === t) closeTray(); } }
    if (tray === t) drawTray();
  }
}
async function prepare(it) {
  if (it.kind === "img") {
    const img = await createImageBitmap(it.file); let blob = it.file, w = img.width, h = img.height, mime = it.file.type;
    const still = !GI.moves(new Uint8Array(await it.file.slice(0, 32).arrayBuffer())); // redrawing a GIF would freeze it
    if (!still && blob.size > GI.MAX_GIF) throw new Error("GIFs can be up to 15 MB.");
    if (still && (S.settings.smaller !== false || !/^image\/(jpeg|png|webp|gif)$/.test(mime))) {
      // Redrawing the photo on a canvas drops its metadata (including location) and caps its size.
      if (S.settings.smaller !== false) ({ w, h } = PH.fitSize(w, h));
      const c = document.createElement("canvas"); c.width = w; c.height = h;
      const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h); // JPEG has no transparency
      blob = await new Promise(res => c.toBlob(res, "image/jpeg", 0.85)); if (!blob) throw new Error("photo"); mime = "image/jpeg";
    }
    img.close?.(); it.blob = blob; it.url = URL.createObjectURL(blob); it.make = id => PH.photoBody({ fileId: id, mime, w, h, bytes: blob.size });
    return;
  }
  it.blob = it.file;
  if (it.kind === "video") {
    it.url = URL.createObjectURL(it.file);
    const v = await probe(it.url).catch(() => null);
    if (v) { it.poster = v.poster; it.make = id => F.videoBody({ fileId: id, mime: it.file.type, w: v.w, h: v.h, ms: v.ms, bytes: it.file.size, poster: v.poster }); return; }
    it.kind = "file"; URL.revokeObjectURL(it.url); it.url = ""; // this phone can't play it; it still travels as a file
  }
  it.make = id => F.fileBody({ fileId: id, name: it.file.name, mime: it.file.type, bytes: it.file.size });
}
// Size, length and one small picture of a video.
async function probe(url) {
  const v = document.createElement("video"); v.muted = true; v.playsInline = true; v.preload = "auto";
  const on = (name, ms) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error(name)), ms); v.addEventListener(name, () => { clearTimeout(t); res(); }, { once: true }); v.addEventListener("error", () => { clearTimeout(t); rej(new Error("video")); }, { once: true }); });
  try {
    const meta = on("loadeddata", 15000); v.src = url; await meta;
    const w = v.videoWidth, h = v.videoHeight, ms = Number.isFinite(v.duration) ? v.duration * 1000 : 0; if (!w || !h) throw new Error("video");
    let poster = "";
    try {
      const seek = on("seeked", 6000); v.currentTime = Math.min(0.6, ms / 2000); await seek;
      for (const [max, q] of [[320, 0.55], [240, 0.45], [160, 0.4]]) {
        const s = PH.fitSize(w, h, max), c = document.createElement("canvas"); c.width = s.w; c.height = s.h; c.getContext("2d").drawImage(v, 0, 0, s.w, s.h);
        const b = await new Promise(res => c.toBlob(res, "image/jpeg", q)); poster = V.b64e(new Uint8Array(await b.arrayBuffer())); if (poster.length <= 14000) break; poster = "";
      }
    } catch {}
    return { w, h, ms, poster };
  } finally { v.removeAttribute("src"); v.load(); }
}
const docHtml = (name, s) => `<span class="doc"><span class="di">${ico("doc")}</span><span><b>${esc(name)}</b><small>${F.kindText(name)}, ${F.sizeText(s)}</small></span></span>`;
const jpg = p => (/^[A-Za-z0-9_-]{100,60000}$/.test(p || "") ? "data:image/jpeg;base64," + p.replace(/-/g, "+").replace(/_/g, "/") : "");
function drawTray() {
  const t = tray; $("tray").hidden = !t; if (!t) { $("tray-stage").innerHTML = ""; trayKey = ""; return; }
  const it = t.items[t.i], n = t.items.length, key = `${t.items.length}|${t.i}|${it.url || ""}|${it.busy}`;
  $("tray").classList.toggle("vault-mode", isHid(t.peer));
  $("tray-to").textContent = `To ${nameOf(t.peer)}`;
  if (key !== trayKey) {
    trayKey = key;
    $("tray-stage").innerHTML = it.busy ? `<p>Getting it ready…</p>` : it.kind === "img" ? `<img alt="${esc(it.name)}" src="${it.url}">` : it.kind === "video" ? `<video src="${it.url}" controls playsinline disablepictureinpicture controlslist="nodownload nofullscreen noremoteplayback"></video>` : docHtml(it.name, it.file.size);
    $("tray-cap").value = it.cap;
  }
  $("tray-tts").innerHTML = t.items.map((x, i) => `<button class="tt ${i === t.i ? "on" : ""}" type="button" data-i="${i}" aria-label="${esc(x.name)}">${x.busy ? "" : x.kind === "img" ? `<img alt="" src="${x.url}">` : x.kind === "video" ? (x.poster ? `<img alt="" src="${jpg(x.poster)}">` : "") + ico("play") : ico("doc")}</button>`).join("") + (n < F.MAX_PICK ? `<button class="tt add" id="tray-add" type="button" aria-label="Add more">${ico("plus")}</button>` : "");
  $("tray-send").textContent = n > 1 ? `Send ${n}` : "Send"; $("tray-send").disabled = t.items.some(x => x.busy);
}
function keepCaption() { if (tray && trayKey) tray.items[tray.i].cap = $("tray-cap").value; }
function closeTray() { const t = tray; tray = null; dropItems(t); drawTray(); cleanPicks(); }
function stashTray() { if (!tray) return; keepCaption(); tray.at = Date.now(); late.set(tray.peer, tray); tray = null; drawTray(); }
function unstashTray(peer) {
  for (const [id, t] of late) if (Date.now() - t.at > LATE_MS) { late.delete(id); dropItems(t); }
  const t = late.get(peer); if (!t) return; late.delete(peer); tray = t; drawTray();
}
$("tray-cap").addEventListener("input", keepCaption);
$("tray-x").onclick = closeTray;
$("tray-del").onclick = () => { const t = tray; if (!t) return; const [x] = t.items.splice(t.i, 1); if (x.url) URL.revokeObjectURL(x.url); if (!t.items.length) return closeTray(); t.i = Math.min(t.i, t.items.length - 1); drawTray(); };
$("tray-tts").addEventListener("click", e => {
  const b = e.target.closest(".tt"); if (!b || !tray) return; keepCaption();
  if (b.id === "tray-add") return pick("photo-file");
  tray.i = Number(b.dataset.i); drawTray();
});
$("tray-form").onsubmit = e => {
  e.preventDefault(); const t = tray; if (!t || t.items.some(x => x.busy)) return; keepCaption();
  const list = [];
  for (const it of t.items) { const id = rid(); try { list.push({ id, peer: t.peer, blob: it.blob, url: it.url, strip: it.kind === "video" && S.settings.smaller !== false, body: F.withCaption(it.make(id), it.cap) }); } catch (err) { toast(err.message); } }
  if (list.length) list[0].body = takeReply(t.peer, list[0].body);
  tray = null; drawTray(); queueJobs(list);
};

// ---------------- sending pictures, videos, files and recordings ----------------
// One after another, in the order they were sent. Each shows in the chat until it's on its way; one that
// fails stays there and can be sent again.
const jobs = []; let jobsOn = false;
function queueJobs(list) { for (const j of list) jobs.push(Object.assign(j, { state: "wait", pct: 0 })); S.forceBottom = true; render(); runJobs(); }
async function runJobs() {
  if (jobsOn) return; jobsOn = true;
  try { await busySend(async () => { for (let j; (j = jobs.find(x => x.state === "wait"));) await runJob(j); }); } finally { jobsOn = false; cleanPicks(); }
}
const endJob = j => { const i = jobs.indexOf(j); if (i >= 0) jobs.splice(i, 1); };
async function runJob(j) {
  j.state = "up"; j.pct = 0; j.stop = new AbortController(); drawJobs();
  try {
    const p = S.pairs.get(j.peer); if (!p) throw new Error("contact");
    const bytes = new Uint8Array(await j.blob.arrayBuffer()); if (j.strip) F.stripPlace(bytes);
    const sealed = await V.sealBlob(p.key, j.id, bytes);
    await S.B.files.put(j.id, sealed, { temp: F.isTemp(j.body), signal: j.stop.signal, onProgress: f => { j.pct = Math.round(f * 100); drawJobs(); } });
    if (!jobs.includes(j)) return;
    if (j.body.t === "img" && j.url) photoUrls.set(j.id, j.url); else if (j.url) URL.revokeObjectURL(j.url);
    endJob(j); S.forceBottom = true;
    await send(j.peer, withTimer(j.peer, j.body));
  } catch (err) {
    if (!jobs.includes(j)) return; // stopped by the person
    console.warn("send", err); j.state = "fail"; const m = `Couldn't send ${{ img: "that photo", video: "that video", voice: "the voice message" }[j.body.t] || "that file"}. Try again.`;
    if (S.front) S.lateToast = m; else if (S.open !== j.peer) toast(m); // in the chat itself, the bubble says so
    render();
  }
}
const jobHtml = j => {
  const b = j.body, main = b.t === "img" ? `<img class="up-img" alt="Photo" src="${j.url}" style="${photoBox(b)}">` : b.t === "video" ? videoHtml(j.peer, b) : b.t === "voice" ? `<span class="up-v">${ico("mic")}Voice message, ${F.clock(b.d)}</span>` : docHtml(b.n, b.s);
  return `<div class="b me gap up ${j.state === "fail" ? "fail" : ""}" data-job="${esc(j.id)}">${main}${b.c ? `<span class="cap">${esc(b.c)}</span>` : ""}<span class="meta"><span class="pct">${j.state === "fail" ? "Not sent. Tap to try again" : ""}</span></span></div>`;
};
function drawJobs() { for (const el of document.querySelectorAll("#msgs [data-job]")) { const j = jobs.find(x => x.id === el.dataset.job); if (j && j.state !== "fail") el.querySelector(".pct").textContent = j.state === "wait" ? "Waiting" : `Sending ${j.pct}%`; } }
function jobMenu(id) {
  const j = jobs.find(x => x.id === id); if (!j) return; const failed = j.state === "fail";
  openSheet(`<h2>${failed ? "Not sent" : "Sending"}</h2><p class="muted">${failed ? "Check your connection, then try again. It stays here only while the app is open." : "Keep the app open until it's sent."}</p>
    <div class="stack">${failed ? `<button class="btn pri" data-act="again">Try again</button>` : ""}<button class="btn ghost" data-act="drop">${failed ? "Remove" : "Stop sending"}</button></div>`, {
    again: () => { closeSheet(); if (j.state === "fail") j.state = "wait"; render(); runJobs(); },
    drop: () => { closeSheet(); if (!jobs.includes(j)) return toast("It was already sent."); endJob(j); j.stop?.abort(); if (j.url) URL.revokeObjectURL(j.url); render(); cleanPicks(); },
  });
}

// ---------------- photos, videos and files in a chat ----------------
const bodyOf = (peer, f) => S.chats.get(peer)?.items.find(it => !it.del && it.body?.f === f)?.body;
const itemOf = (peer, f) => S.chats.get(peer)?.items.find(it => !it.del && it.body?.f === f);
const getFile = async (peer, body) => V.openBlob(S.pairs.get(peer).key, body.f, await S.B.files.get(body.f, F.isTemp(body)));
const EXPIRED = "Videos and files stay on the server for 30 days, so this one is gone.";
const videoHtml = (peer, b) => `<button class="vid" type="button" data-peer="${esc(peer)}" data-file="${esc(b.f)}" aria-label="Play video" style="${photoBox(b)}">${jpg(b.p) ? `<img alt="" draggable="false" src="${jpg(b.p)}">` : ""}<span class="pl">${ico("play")}</span><span class="vl">${b.d ? `${F.clock(b.d)}, ` : ""}${F.sizeText(Number(b.s) || 0)}</span></button>`;
const fileHtml = (peer, it) => { const b = it.body, gone = F.isGone(it); return `<span class="file"><button class="fo" type="button" data-peer="${esc(peer)}" data-file="${esc(b.f)}">${docHtml(F.cleanName(b.n), Number(b.s) || 0)}</button>${gone ? "" : `<button class="fs" type="button" data-peer="${esc(peer)}" data-file="${esc(b.f)}" aria-label="Save to phone">${ico("down")}</button>`}</span>`; };
function mediaHtml(peer, it, words) {
  const b = it.body, cap = b.c ? `<span class="cap">${words(b.c)}</span>` : "";
  if (b.t === "video") return videoHtml(peer, b) + cap;
  if (b.t === "file") return fileHtml(peer, it) + cap;
  if (b.t === "voice") return voiceHtml(peer, b);
  return (photoUrls.has(b.f)
    ? `<img class="ph-img" alt="Photo" draggable="false" data-id="${esc(b.f)}" src="${photoUrls.get(b.f)}" style="${photoBox(b)}">`
    : `<button class="ph" type="button" data-photo="${esc(b.f)}" data-mime="${esc(b.m)}" style="${photoBox(b)}">${photoFailed.has(b.f) ? "Photo · tap to retry" : "Loading photo…"}</button>`) + cap;
}
const photoUrls = new Map(); // fileId -> object URL of a photo already opened
const photoLoads = new Set(), photoFailed = new Set();
// The last few videos and files opened, so playing one again doesn't download it again.
const recent = new Map();
async function recentFile(peer, body) {
  if (recent.has(body.f)) return recent.get(body.f);
  const bytes = await getFile(peer, body); recent.set(body.f, bytes);
  while (recent.size > 3) recent.delete(recent.keys().next().value);
  return bytes;
}
async function loading(el, fn) {
  if (el.dataset.busy) return; el.dataset.busy = "1"; el.classList.add("busy");
  try { await fn(); } finally { delete el.dataset.busy; el.classList.remove("busy"); for (const x of document.querySelectorAll(`[data-file="${CSS.escape(el.dataset.file)}"]`)) x.classList.remove("busy"); }
}
const openVideo = el => loading(el, async () => {
  const { peer, file: id } = el.dataset, it = itemOf(peer, id); if (!it) return;
  if (F.isGone(it)) return toast(EXPIRED, 4500);
  try {
    const bytes = await recentFile(peer, it.body); if (S.front || S.open !== peer) return;
    stopPlay(); showViewer(id); const v = $("viewer-video"); v.hidden = false; $("viewer-img").hidden = true;
    v.src = URL.createObjectURL(new Blob([bytes], { type: it.body.m })); await v.play().catch(() => {});
  } catch { toast("Couldn't open this video. Check your connection and try again."); }
});
async function writeChunks(id, bytes) {
  for (let i = 0; i < bytes.length; i += 98304) { if (native("saveChunk", id, V.b64e(bytes.subarray(i, i + 98304))) === false) throw new Error("write"); if (i % 1966080 === 0) await sleep(0); }
}
const openDoc = el => loading(el, async () => {
  const { peer, file: id } = el.dataset, it = itemOf(peer, id); if (!it) return;
  if (F.isGone(it)) return toast(EXPIRED, 4500);
  try {
    const bytes = await recentFile(peer, it.body); if (S.front || S.open !== peer) return;
    const w = native("viewOpen", F.cleanName(it.body.n)); if (!w) return toast("Files open in the Android app.");
    await writeChunks(w, bytes); startPick(); // looking at a file briefly isn't leaving
    if (native("viewShow", w, it.body.m) === false) { endPick(); toast("No app on this phone opens this kind of file. You can still save it.", 4500); }
  } catch { toast("Couldn't open this file. Check your connection and try again."); }
});

// Photos show by themselves as they come into view; a failed one waits for a tap.
const photoWatch = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) { photoWatch.unobserve(e.target); loadPhoto(e.target); } }, { rootMargin: "300px" });
const photoButtons = id => [...document.querySelectorAll("#msgs .ph,#page .ph")].filter(b => b.dataset.photo === id);
// The box has the same size before and after loading, so the chat doesn't jump.
function photoBox(body) {
  const w = Number(body.w) || 4, h = Number(body.h) || 3;
  return `width:${Math.max(120, Math.round(Math.min(240, 320 * w / h)))}px;aspect-ratio:${w}/${h}`;
}
async function loadPhoto(b) {
  const id = b.dataset.photo, mime = b.dataset.mime, p = S.pairs.get(b.dataset.peer || S.open);
  if (id.startsWith("gif:")) return loadGif(id);
  if (!p || photoLoads.has(id) || photoUrls.has(id)) return;
  photoLoads.add(id); photoFailed.delete(id);
  for (const x of photoButtons(id)) x.textContent = "Loading photo\u2026";
  try {
    const bytes = await V.openBlob(p.key, id, await S.B.files.get(id));
    photoUrls.set(id, URL.createObjectURL(new Blob([bytes], { type: mime })));
    for (const x of photoButtons(id)) {
      const img = document.createElement("img");
      img.className = "ph-img"; img.alt = "Photo"; img.draggable = false; img.dataset.id = id;
      img.style.cssText = x.style.cssText; img.src = photoUrls.get(id);
      x.replaceWith(img);
    }
  } catch {
    photoFailed.add(id);
    for (const x of photoButtons(id)) x.textContent = "Photo \u00B7 tap to retry";
  } finally { photoLoads.delete(id); }
}

// ---------------- GIFs ----------------
// A message that is only a link from a GIF service shows the GIF. The phone fetches it; the page can't reach other sites.
const gifSize = new Map(); // "gif:" + link -> its width and height
function gifHtml(body) {
  const u = GI.gifLink(body?.x), id = "gif:" + u; if (!u || photoFailed.has(id)) return "";
  return photoUrls.has(id) ? `<img class="ph-img" alt="GIF" draggable="false" data-id="${esc(id)}" src="${photoUrls.get(id)}" style="${photoBox(gifSize.get(id))}">`
    : `<button class="ph" type="button" data-photo="${esc(id)}" style="${photoBox({})}">Loading GIF…</button>`;
}
async function gifBytes(link) {
  const r = await fetch("/gif?u=" + encodeURIComponent(link)); if (!r.ok) throw new Error("gif");
  const blob = await r.blob(); if (!blob.size || !/^image\/(gif|webp)$/.test(blob.type)) throw new Error("gif");
  const img = await createImageBitmap(blob), out = { blob, w: img.width, h: img.height }; img.close?.(); return out;
}
async function loadGif(id) {
  if (photoLoads.has(id) || photoUrls.has(id)) return; photoLoads.add(id);
  try { const g = await gifBytes(id.slice(4)); gifSize.set(id, g); photoUrls.set(id, URL.createObjectURL(g.blob)); }
  catch { photoFailed.add(id); setTimeout(() => photoFailed.delete(id), 60000); } // shows the link; tried again later
  finally { photoLoads.delete(id); render(); }
}
// Sending such a link sends the GIF itself, encrypted like a photo, so the other phone never contacts that site.
async function sendGifLink(peer, link, body) {
  try {
    const g = await gifBytes(link), id = rid(), img = PH.photoBody({ fileId: id, mime: g.blob.type, w: g.w, h: g.h, bytes: g.blob.size });
    queueJobs([{ id, peer, blob: g.blob, url: URL.createObjectURL(g.blob), body: body.r ? { ...img, r: body.r } : img }]);
  } catch { send(peer, body); }
}
// The keyboard handed over a GIF or sticker.
window.veilGif = async (id, type) => {
  const peer = S.open; if (S.front || !S.entered || !peer) return;
  if (!["draft", "tray-cap"].includes(document.activeElement?.id)) return toast("Open a chat to send that.");
  try {
    const r = id ? await fetch("/kbd/" + id) : null; if (!r?.ok) throw new Error("kbd");
    const blob = await r.blob(); if (S.open !== peer) return;
    addPicked(peer, [new File([blob], "keyboard." + type.split("/")[1], { type })], "");
  } catch { toast("Couldn't get that from the keyboard. Try again."); }
};

// ---------------- full-screen photo ----------------
let zoom = 1, panX = 0, panY = 0, lastTap = 0, moved = false, pinch = 0;
const touches = new Map();
const drawZoom = () => { $("viewer-img").style.transform = `translate(${panX}px,${panY}px) scale(${zoom})`; };
function setZoom(z) {
  zoom = Math.min(5, Math.max(1, z));
  const mx = innerWidth * (zoom - 1) / 2, my = innerHeight * (zoom - 1) / 2;
  panX = Math.min(mx, Math.max(-mx, panX)); panY = Math.min(my, Math.max(-my, panY));
  drawZoom();
}
function showViewer(id) {
  $("viewer").dataset.id = id; touches.clear(); panX = panY = 0; setZoom(1);
  $("viewer").hidden = false; $("draft").blur();
}
function openViewer(img) { $("viewer-img").src = img.src; $("viewer-img").hidden = false; showViewer(img.dataset.id || "face"); }
function closeViewer() {
  if ($("viewer").hidden) return; $("viewer").hidden = true; $("viewer-img").removeAttribute("src"); touches.clear();
  const v = $("viewer-video"); v.hidden = true; if (v.getAttribute("src")) { v.pause(); URL.revokeObjectURL(v.src); v.removeAttribute("src"); v.load(); }
}
$("viewer-close").onclick = closeViewer;
const spread = () => { const [a, b] = [...touches.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
$("viewer").addEventListener("pointerdown", e => {
  if (e.target.closest("button,video")) return;
  if (!touches.size) moved = false;
  touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (touches.size === 2) { pinch = spread(); moved = true; }
});
$("viewer").addEventListener("pointermove", e => {
  const t = touches.get(e.pointerId); if (!t) return;
  const dx = e.clientX - t.x, dy = e.clientY - t.y;
  if (touches.size === 1 && zoom === 1 && Math.abs(dx) + Math.abs(dy) < 8) return;
  t.x = e.clientX; t.y = e.clientY;
  if (Math.abs(dx) + Math.abs(dy) > 2) moved = true;
  if (touches.size === 2) { const d = spread(); if (pinch) setZoom(zoom * d / pinch); pinch = d; }
  else { panX += dx; panY += dy; setZoom(zoom); }
});
const liftTouch = e => {
  if (!touches.delete(e.pointerId) || touches.size || moved || e.type === "pointercancel") return;
  if (Date.now() - lastTap < 300) { lastTap = 0; setZoom(zoom > 1 ? 1 : 2.5); }
  else lastTap = Date.now();
};
$("viewer").addEventListener("pointerup", liftTouch);
$("viewer").addEventListener("pointercancel", liftTouch);
$("composer").onsubmit = e => {
  e.preventDefault();
  const peer = S.open, x = $("draft").value.trim(); if (!peer || !x) return;
  if (S.edit) return finishEdit(peer, x);
  const c = S.chats.get(peer);
  const body = { t: "text", x: x.slice(0, 4000) };
  if (S.reply) body.r = { id: S.reply.id, w: S.reply.from, x: S.reply.x.slice(0, 120) };
  if (c?.ttl) body.e = c.ttl;
  $("draft").value = ""; S.drafts.delete(peer); S.reply = null; autosize(); updateSend(); stopTyping();
  S.forceBottom = true;
  const gif = GI.gifLink(x); if (gif) sendGifLink(peer, gif, body); else send(peer, body);
  $("draft").focus();
};
$("reply-x").onclick = () => { stopEdit(); S.reply = null; render(); };

// ---------------- sheets ----------------

let sheetActs = {}, sheetClose = null;
function openSheet(html, acts = {}, onClose = null) {
  const prev = sheetClose; sheetClose = null; prev && prev();
  S.sheetVault = !!(S.inVault || (S.open && isHid(S.open))); // anything opened inside hidden chats closes when they lock
  const sh = $("sheet"); sh.innerHTML = html; sheetActs = acts; sheetClose = onClose;
  sh.hidden = false; $("scrim").hidden = false;
  setTimeout(() => sh.querySelector("[autofocus]")?.focus(), 60);
  return sh;
}
function vaultSheet(...a) { const sh = openSheet(...a); S.sheetVault = true; return sh; }
function closeSheet() { $("sheet").hidden = true; $("scrim").hidden = true; $("sheet").innerHTML = ""; const f = sheetClose; sheetClose = null; sheetActs = {}; f && f(); }
$("scrim").onclick = closeSheet;
$("sheet").addEventListener("input", e => {
  const k = e.target.dataset && e.target.dataset.color; if (!k) return;
  S.settings[k] = e.target.value; saveSettings(); applyAppearance();
});
$("sheet").addEventListener("click", e => {
  const el = e.target.closest("[data-act]"); if (!el) return;
  const a = el.dataset.act;
  if (a === "close") return closeSheet();
  sheetActs[a]?.(el, e);
});
addEventListener("keydown", e => { if (e.key === "Escape" && !$("sheet").hidden) closeSheet(); });

// Android back button: close the top-most thing; returns false when there's nothing to close.
window.veilBack = () => {
  if (S.front && document.body.classList.contains("overcall")) { if (S.call?.keys != null) { S.call.keys = null; drawCall(); return true; } return false; }
  if (S.front) return SD.back();
  if (!$("call").hidden) { if (S.call && S.call.eng.st !== "in") { S.call.min = true; drawCall(); } return true; }
  if (!$("viewer").hidden) { closeViewer(); return true; }
  if (tray) { closeTray(); return true; }
  if (!$("setcode").hidden) { if (SC.mode !== "new" && SC.mode !== "update" && !SC.busy) $("setcode").hidden = true; return true; }
  if (S.inGame) { closeGame(); return true; }
  if (!$("sheet").hidden) { closeSheet(); return true; }
  if (!$("page").hidden) { pageGoBack(); return true; }
  if (rec) { cancelVoice(); draw(); return true; }
  if (S.sel) { S.sel = null; render(); return true; }
  if (S.find) { closeFind(); return true; }
  if (S.edit) { stopEdit(); render(); return true; }
  if (S.open) { closeChat(); return true; }
  if (S.inVault) { lockVault(); return true; }
  if (S.inArch) { S.inArch = false; render(); return true; }
  if (!$("auth").hidden) { show("welcome"); return true; }
  return false;
};
// Minimizing Veil locks hidden chats at once and returns to the main chat list.
window.veilPause = () => {
  if (Date.now() - picking < PICK_MS) { // a picker or permission prompt is on top
    if (!awayAt) { awayAt = Date.now(); awayTimer = setTimeout(() => window.veilLeft(), PICK_MS); }
    return;
  }
  leaveApp();
};
// The phone reported Home or Recents, or too long has passed, while something of ours was on top.
window.veilLeft = () => {
  if (!picking) return;
  picking = 0; stopAway(); leaveApp();
};
function leaveApp() {
  closeViewer();
  cancelVoice(); stopPlay();
  SD?.pause();
  if (coverOn()) return frontOn(true); // leaving the app always returns to Sudoku
  $("shield").hidden = false; ringNow(); camSync();
  if (S.sheetVault && !$("sheet").hidden) closeSheet();
  if (S.vaultOpen || S.inVault) lockVault(true, true);
  else if (S.open && isHid(S.open)) closeChat();
  if (S.inGame) closeGame();
  const q = $("search-pin"); if (q && q.value) { q.value = ""; q.blur(); render(); }
  stopTyping(); setPresence();
}
window.veilResume = () => {
  if (picking) {
    const gone = awayAt ? Date.now() - awayAt : 0;
    if (gone < PICK_MS) { stopAway(); endPick(); applySecure(); return; }
    window.veilLeft();
  }
  if (S.vaultOpen || S.inVault) lockVault(true, true); // safety net if a pause was missed
  applySecure();
  $("shield").hidden = true; ringNow(); camSync(); if (S.open && !S.front) markRead(S.open); setPresence(); if (S.entered) setupPush();
};

function rowMenu(peer) {
  const hidden = isHid(peer), muted = K.isMuted(S.marks, peer), unread = unreadOf(peer) > 0 || !!S.marks.un[peer];
  openSheet(`<div class="who-card" style="flex-direction:row;justify-content:flex-start;text-align:left;margin-bottom:6px"><img class="av sm" src="${esc(avOf(peer))}" alt=""><span class="nm">${esc(nameOf(peer))}</span></div>
    <div class="acts-list">
      ${hidden ? `<button class="act" data-act="unhide">${ico("eye")}<span>Unhide chat<small>Move it back to your chat list</small></span></button>`
               : `<button class="act" data-act="hide">${ico("eyeoff")}<span>Hide chat<small>Only shows up when you type your PIN in search</small></span></button>`}
      <button class="act" data-act="pin">${ico("pin")}<span>${S.marks.pin[peer] ? "Unpin" : "Pin to top"}</span></button>
      <button class="act" data-act="mute">${ico("mute")}<span>${muted ? "Unmute" : "Mute"}<small>${muted ? muteText(peer) : "For 8 hours, a week or always"}</small></span></button>
      ${hidden ? "" : `<button class="act" data-act="arch">${ico("arch")}<span>${S.marks.arch[peer] ? "Take out of archive" : "Archive"}<small>${S.marks.arch[peer] ? "" : "Out of your list, and silent"}</small></span></button>`}
      ${unread ? `<button class="act" data-act="read">${ico("read")}<span>Mark as read</span></button>` : `<button class="act" data-act="unread">${ico("unread")}<span>Mark as unread</span></button>`}
      <button class="act" data-act="clear">${ico("broom")}<span>Clear chat<small>Removes it for you only</small></span></button>
      <button class="act" data-act="verify">${ico("shield")}<span>Verify security code</span></button>
      <button class="act red" data-act="block">${ico("x")}<span>Block ${esc(nameOf(peer))}</span></button>
    </div>`, {
    hide: () => { closeSheet(); hideChat(peer); },
    unhide: () => { closeSheet(); unhideChat(peer); },
    pin: () => { closeSheet(); mark("pin", peer, S.marks.pin[peer] ? null : Date.now()); },
    mute: () => (muted ? (closeSheet(), mark("mute", peer, null)) : muteSheet(peer)),
    arch: () => { closeSheet(); const on = !S.marks.arch[peer]; if (mark("arch", peer, on ? Date.now() : null)) toast(on ? "Chat archived" : `${nameOf(peer)} is back in your chat list`); },
    unread: () => { closeSheet(); mark("un", peer, Date.now()); },
    clear: () => clearSheet(peer),
    read: () => { closeSheet(); if (S.marks.un[peer]) mark("un", peer, null); const c = S.chats.get(peer); if (c?.maxIn) { S.reads[peer] = c.maxIn; save(P.reads(), () => ({ r: { ...S.reads } })).catch(() => {}); render(); } },
    verify: () => verifySheet(peer),
    block: () => blockSheet(peer),
  });
}
function chatMenu(peer) {
  const c = S.chats.get(peer), hidden = isHid(peer);
  openSheet(`<h2>${esc(nameOf(peer))}</h2>${S.contacts.c[peer]?.e ? `<p class="muted small">${esc(S.contacts.c[peer].e)}</p>` : ""}
    <div class="acts-list" style="margin-top:8px">
      <button class="act" data-act="find">${ico("search")}<span>Search in this chat</span></button>
      <button class="act" data-act="media">${ico("img")}<span>Photos, files and links</span></button>
      <button class="act" data-act="verify">${ico("shield")}<span>Verify security code<small>${isVerified(peer) ? "Verified" : "Not verified yet"}</small></span></button>
      <button class="act" data-act="ttl">${ico("timer")}<span>Disappearing messages<small>${esc(ttlName(c?.ttl || 0))}</small></span></button>
      ${hidden ? `<button class="act" data-act="unhide">${ico("eye")}<span>Unhide chat</span></button>` : `<button class="act" data-act="hide">${ico("eyeoff")}<span>Hide chat<small>Protect it with your secret PIN</small></span></button>`}
      <button class="act red" data-act="block">${ico("x")}<span>Block</span></button>
    </div>`, {
    find: () => { closeSheet(); openFind(); },
    media: () => { closeSheet(); mediaPage(peer); },
    verify: () => verifySheet(peer),
    ttl: () => ttlSheet(peer),
    hide: () => { closeSheet(); hideChat(peer); },
    unhide: () => { closeSheet(); unhideChat(peer); },
    block: () => blockSheet(peer),
  });
}
function ttlSheet(peer) {
  const cur = S.chats.get(peer)?.ttl || 0;
  openSheet(`<h2>Disappearing messages</h2><p class="muted">New messages in this chat vanish for both of you after the time you pick. ${esc(nameOf(peer))} will see the change.</p>
    <div class="acts-list" style="margin-top:10px">${TTLS.map(([v, n]) => `<button class="opt ${v === cur ? "on" : ""}" data-act="pick" data-v="${v}"><span>${esc(n)}</span>${v === cur ? ico("check") : ""}</button>`).join("")}</div>`, {
    pick: el => { const v = Number(el.dataset.v); closeSheet(); if (v !== cur) send(peer, { t: "sys", k: "ttl", v }); },
  });
}
function msgMenu(el) {
  const peer = S.open, id = el.dataset.mid, from = el.dataset.from;
  const it = S.chats.get(peer)?.items.find(i => i.id === id && i.from === from); if (!it) return;
  el.classList.add("sel");
  const mine = from === S.me, text = it.body?.c || bodyText(it.body), plain = it.body?.t === "text" || !!it.body?.c;
  const ps = S.chats.get(peer)?.peerState;
  const status = mine ? (S.pending.get(id) === "failed" ? "Not sent" : S.pending.get(id) ? "Sending" : ps && S.settings.receipts !== false && ps.rd >= it.ts ? "Read" : ps && ps.dl >= it.ts ? "Delivered" : "Sent") : "Received";
  const live = !it.del && !it.bad, key = keyOf(it), my = S.chats.get(peer)?.mine?.[key];
  const rx = e => `<button class="rx ${my === e ? "on" : ""}" type="button" data-act="rx" data-e="${e}" aria-label="React with ${e}">${e}</button>`;
  openSheet(`${live ? `<div class="rxs" id="rxs">${K.EMOJI.map(rx).join("")}<button class="rx" type="button" data-act="more" aria-label="More emoji">${ico("plus")}</button></div>` : ""}
    <p class="muted small" style="margin-bottom:6px">${esc(status)} · ${esc(fmtDay(it.ts))}, ${esc(fmtTime(it.ts))}${it.body?.e ? ` · disappears after ${esc(ttlName(it.body.e))}` : ""}</p>
    <div class="acts-list">
      ${!it.del && !it.bad ? `<button class="act" data-act="reply">${ico("reply")}<span>Reply</span></button>` : ""}
      ${live && it.body?.t !== "call" && !S.pending.get(id) ? `<button class="act" data-act="fwd">${ico("fwd")}<span>Forward</span></button>` : ""}
      ${!it.del && !it.bad && plain ? `<button class="act" data-act="copy">${ico("copy")}<span>Copy text</span></button>` : ""}
      ${K.canEdit(it, S.me) && !S.pending.get(id) ? `<button class="act" data-act="edit">${ico("edit")}<span>Edit</span></button>` : ""}
      ${live && ["img", "video", "file"].includes(it.body?.t) && !F.isGone(it) ? `<button class="act" data-act="save">${ico("down")}<span>Save to phone<small>Goes to your ${it.body.t === "file" ? "Downloads" : "gallery"}, outside this app</small></span></button>` : ""}
      ${live ? `<button class="act" data-act="star">${ico("star")}<span>${S.marks.star[key] ? "Remove star" : "Star"}</span></button>` : ""}
      ${live ? `<button class="act" data-act="sel">${ico("sel")}<span>Select more</span></button>` : ""}
      <button class="act red" data-act="delme">${ico("trash")}<span>Delete for me<small>Stays on ${esc(nameOf(peer))}'s phone</small></span></button>
      ${mine && !it.del ? `<button class="act red" data-act="del">${ico("trash")}<span>Delete for everyone</span></button>` : ""}
      ${mine && S.pending.get(id) === "failed" ? `<button class="act" data-act="retry">${ico("send")}<span>Try sending again</span></button>` : ""}
    </div>`, {
    reply: () => { closeSheet(); replyTo(it); },
    rx: b => { closeSheet(); react(peer, key, b.dataset.e); },
    more: () => { $("rxs").classList.add("all"); $("rxs").innerHTML = [...K.EMOJI, ...K.MORE].map(rx).join(""); },
    fwd: () => { closeSheet(); forwardPage(peer, [it]); },
    edit: () => { closeSheet(); startEdit({ id, x: it.body.x || "" }); },
    save: () => { closeSheet(); saveFile(peer, it.body); },
    star: () => { closeSheet(); mark("star", key, S.marks.star[key] ? null : { p: peer, t: it.ts }); },
    sel: () => { closeSheet(); S.reply = null; stopEdit(); S.sel = new Set([key]); render(); },
    delme: () => { closeSheet(); mark("gone", key, Date.now()); },
    copy: () => { copyText(text, "Copied"); closeSheet(); },
    del: () => { closeSheet(); unsend(peer, id); },
    retry: () => { closeSheet(); retry(peer, id); },
  }, () => el.classList.remove("sel"));
}
async function copyText(t, ok) {
  if (native("copy", t) !== undefined) return toast(ok);
  try { await navigator.clipboard.writeText(t); toast(ok); } catch { toast("Couldn't copy here"); }
}

async function verifySheet(peer) {
  const p = S.pairs.get(peer); if (!p) return;
  const num = await V.safetyNumber(S.keys.pub, p.pub);
  const ok = isVerified(peer);
  openSheet(`<div class="who-card"><img class="av lg" src="${esc(avOf(peer))}" alt=""><span class="nm">${esc(nameOf(peer))}</span>
      ${S.contacts.c[peer]?.e ? `<span class="muted small">${esc(S.contacts.c[peer].e)}</span>` : ""}
      <span class="vbadge" style="color:${ok ? "var(--accent)" : "var(--muted)"}">${ico(ok ? "shield" : "lock")}${ok ? "Verified" : "Not verified"}</span></div>
    <div class="safety" aria-label="Security code">${num.map(g => `<span>${g}</span>`).join("")}</div>
    <p class="muted">Compare these numbers with ${esc(nameOf(peer))} in person or on a call. If they match on both phones, nobody is sitting between you.</p>
    <div class="stack"><button class="btn ${ok ? "ghost" : "pri"}" data-act="toggle">${ok ? "Clear verification" : "Numbers match — mark as verified"}</button></div>`, {
    toggle: () => {
      S.settings.verified = S.settings.verified || {};
      if (ok) delete S.settings.verified[peer]; else { S.settings.verified[peer] = p.fp; if (S.settings.changed) delete S.settings.changed[peer]; }
      saveSettings(); closeSheet(); toast(ok ? "Verification cleared" : `${nameOf(peer)} is verified`); render();
    },
  });
}

// ---------------- contacts, requests, blocking, invites ----------------

async function invite() {
  if (PROF) { // no email to hand out: use the invite code
    try { return shareText(inviteText(await myInvite())); } catch { return toast("Couldn't get your invite code. Check your connection."); }
  }
  shareText(`Here's the app I told you about: ${CONFIG.downloadUrl}\n\nInstall it, open it and create your account, then add me with my email: ${S.account?.email || ""}`);
}
const inviteText = c => `Here's the app I told you about: ${CONFIG.downloadUrl}\n\nInstall it and create your account, then tap New chat and add me with this invite code: ${IN.showInvite(c)}`;
function shareText(text) {
  if (native("share", text) !== undefined) return;
  if (navigator.share) { navigator.share({ text }).catch(() => {}); return; }
  copyText(text, "Invite copied. Paste it into any chat app.");
}
function newChat() {
  const ids = Object.keys(S.contacts.c).filter(id => !isHid(id) && !S.contacts.blocked[id]);
  const list = q => ids.filter(id => !q || nameOf(id).toLowerCase().includes(q) || (S.contacts.c[id]?.e || "").includes(q)).sort((a, b) => nameOf(a).localeCompare(nameOf(b)))
    .map(id => { const ready = S.pairs.has(id); return `<button class="row" data-act="pick" data-peer="${esc(id)}"><img class="av" src="${esc(avOf(id))}" alt=""><span><span class="nm">${esc(nameOf(id))}${isVerified(id) ? `<span class="vbadge">${ico("shield")}</span>` : ""}</span><span class="pv">${ready ? (S.online.has(id) ? "online" : esc(S.contacts.c[id]?.e || "On Veil")) : "Hasn't finished setting up Veil yet"}</span></span><span></span></button>`; }).join("")
    || `<div class="empty" style="padding:18px"><p>${q.includes("@") ? "Tap Find to look them up." : IN.readInvite(q) ? "Tap Find to look up this code." : q ? "No contact by that name." : "No contacts yet. Add someone by email or invite code above."}</p></div>`;
  const sh = openSheet(`<h2>New chat</h2>
    <form class="addrow" id="add-form" autocomplete="off" novalidate><input class="field" id="add-email" type="text" inputmode="email" placeholder="Email or invite code" aria-label="Email or invite code" autocomplete="off" autocapitalize="off" spellcheck="false"><button class="btn ghost" id="add-go" type="submit">Find</button></form>
    <p class="err" id="add-err" role="alert"></p>
    <div id="add-found"></div>
    <div class="sect" style="padding-left:6px">Contacts</div>
    <div class="ppl" id="ppl">${list("")}</div>
    <div class="invite" style="margin:12px 0 0"><p>Friend not on Veil yet? Send them the app and your ${PROF ? "invite code" : "email"}.</p><button class="btn ghost" data-act="invite">${ico("share")}Invite a friend</button></div>`, {
    pick: el => { const id = el.dataset.peer; if (!S.pairs.has(id)) return toast(`${nameOf(id)} needs to open Veil and set a passcode first.`); closeSheet(); if (S.inVault) lockVault(true); openChat(id); },
    invite: () => invite(),
    start: () => start(),
  });
  let found = null;
  async function start() {
    if (!found) return;
    const { uid, email } = found, b = sh.querySelector('[data-act="start"]'); found = null; b.disabled = true; b.textContent = "Opening…";
    try {
      if (S.contacts.blocked[uid]) delete S.contacts.blocked[uid];
      S.contacts.c[uid] = { e: email, at: Date.now() };
      await saveContacts();
      ensureKnock(uid);
      syncPeers();
      closeSheet();
      await sleep(600);
      if (S.pairs.has(uid)) openChat(uid); else toast("Added. You can chat once they've finished setting up Veil.", 3600);
    } catch { sh.querySelector("#add-err").textContent = "Couldn't add them. Check your connection."; }
  }
  sh.querySelector("#add-email").oninput = e => { sh.querySelector("#add-err").textContent = ""; found = null; sh.querySelector("#add-found").innerHTML = ""; sh.querySelector("#ppl").innerHTML = list(e.target.value.trim().toLowerCase()); };
  sh.querySelector("#add-form").onsubmit = async e => {
    e.preventDefault();
    const typed = sh.querySelector("#add-email").value.trim(), code = IN.readInvite(typed), email = typed.toLowerCase(), err = sh.querySelector("#add-err"), btn = sh.querySelector("#add-go");
    if (!code && !EMAIL_RE.test(email)) { err.textContent = "Type a full email address, or a 9-character invite code."; return; }
    if (!code && email === S.account.email) { err.textContent = "That's your own email."; return; }
    btn.disabled = true; btn.textContent = "…";
    try {
      const uid = code ? await S.B.invites.find(code) : await S.B.lookup.find(email);
      if (!uid && code) { err.textContent = "No one uses that invite code. Check it with your friend."; return; }
      if (uid === S.me) { err.textContent = "That's your own invite code."; return; }
      if (!uid) { err.innerHTML = `No Veil account uses that email yet. <button class="link" type="button" id="add-inv" style="padding:0;min-height:0">Invite them</button>`; sh.querySelector("#add-inv").onclick = invite; return; }
      const name = (await S.B.people.get([uid]))[uid]?.name || (code ? "Someone" : email);
      if (!$("sheet").contains(btn)) return;
      found = { uid, email: code ? S.contacts.c[uid]?.e || null : email };
      sh.querySelector("#add-found").innerHTML = `<div class="found" id="found"><div><img class="av" src="${esc(avatarFor(uid, name))}" alt=""><p><b>${esc(name)}</b><span class="muted small">${code ? "Found with an invite code" : esc(email)}</span></p></div><button class="btn ink" type="button" data-act="start">Start a chat</button></div>`;
      sh.querySelector("#ppl").innerHTML = list("");
    } catch (x) { err.textContent = "Couldn't look that up. Check your connection."; }
    finally { btn.disabled = false; btn.textContent = "Find"; }
  };
}
$("btn-new").onclick = newChat;
async function addKnocker(peer) {
  S.contacts.c[peer] = { e: null, at: Date.now() };
  try { await saveContacts(); toast(`${nameOf(peer)} added to your contacts`); } catch {}
  render();
}
function blockSheet(peer) {
  openSheet(`<h2>Block ${esc(nameOf(peer))}?</h2><p class="muted">They won't be able to reach you, and this chat disappears from your list. They aren't told. You can unblock them in Settings.</p>
    <div class="stack"><button class="btn danger" data-act="go">Block</button><button class="btn ghost" data-act="close">Cancel</button></div>`, {
    go: async () => {
      closeSheet();
      S.contacts.blocked[peer] = Date.now(); delete S.contacts.c[peer];
      try { await saveContacts(); } catch { return toast("Couldn't block right now. Try again."); }
      S.db.doc(`knock/${S.me}/from/${peer}`).delete().catch(() => {});
      for (const w of laterList(true)) if (w.to === peer) S.B.later.take(w.id).catch(() => {});
      if (isHid(peer)) { const r = new Set(S.hidden), d = new Set(S.dhidden); r.delete(peer); d.delete(peer); storeHidden(r, d).catch(() => {}); }
      if (S.open === peer) closeChat();
      syncPeers(); toast(`${nameOf(peer)} is blocked`);
    },
  });
}
function blockedSheet() {
  const ids = Object.keys(S.contacts.blocked);
  openSheet(`<h2>Blocked people</h2>
    <div class="ppl">${ids.length ? ids.map(id => `<div class="row" style="cursor:default"><img class="av" src="${esc(avOf(id))}" alt=""><span><span class="nm">${esc(nameOf(id))}</span></span><button class="btn ghost" style="height:40px;width:auto" data-act="unblock" data-peer="${esc(id)}">Unblock</button></div>`).join("") : `<div class="empty" style="padding:18px"><p>You haven't blocked anyone.</p></div>`}</div>
    <div class="stack"><button class="btn ghost" data-act="close">Done</button></div>`, {
    unblock: async el => { const id = el.dataset.peer; delete S.contacts.blocked[id]; S.contacts.c[id] = S.contacts.c[id] || { e: null, at: Date.now() }; try { await saveContacts(); } catch {} syncPeers(); blockedSheet(); },
  });
}

// ---------------- hidden chats vault ----------------

const weakPin = p => /^(\d)\1{3}$/.test(p) || "0123456789".includes(p) || "9876543210".includes(p);

function pinPad(o) {
  let pin = "", busy = false, cdT = 0;
  const html = `<h2 style="text-align:center">${esc(o.title)}</h2>${o.sub ? `<p class="muted" style="text-align:center">${esc(o.sub)}</p>` : ""}
    <div class="pin-dots" id="pd"><i></i><i></i><i></i><i></i></div><p class="pin-msg" id="pm"></p>
    <div class="keys">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button class="key" data-act="k" data-k="${n}">${n}</button>`).join("")}
      <button class="key fn" data-act="${o.forgot ? "forgot" : "close"}">${o.forgot ? "Forgot?" : "Cancel"}</button>
      <button class="key" data-act="k" data-k="0">0</button>
      <button class="key fn" data-act="k" data-k="del" aria-label="Delete">${ico("back")}</button></div>`;
  const dots = () => sh.querySelectorAll("#pd i").forEach((d, i) => d.classList.toggle("on", i < pin.length));
  const msg = (t, bad) => { const m = sh.querySelector("#pm"); if (m) { m.textContent = t || ""; m.classList.toggle("bad", !!bad); } };
  const locked = () => o.guard && S.guard.until && Date.now() < S.guard.until;
  const cooldown = () => {
    clearTimeout(cdT);
    if (o.game) return; // the game pad never reveals a lockout
    if (!locked()) { sh.querySelectorAll(".key").forEach(k => k.disabled = false); msg(""); return; }
    sh.querySelectorAll(".key[data-k]").forEach(k => k.disabled = true);
    const s = Math.ceil((S.guard.until - Date.now()) / 1000);
    msg(`Too many tries. Try again in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`, true);
    cdT = setTimeout(cooldown, 1000);
  };
  const press = async k => {
    if (busy || (!o.game && locked())) return;
    if (k === "del") { pin = pin.slice(0, -1); dots(); return; }
    if (pin.length >= 4) return;
    pin += k; dots();
    if (pin.length < 4) return;
    busy = true;
    // Wrong PIN (or any PIN during a lockout) quietly opens a game instead of an error.
    if (o.game && locked()) { pin = ""; await failAttempt(false); closeSheet(); openGame(); return; }
    const res = await o.check(pin);
    if (res) { const p = pin; pin = ""; closeSheet(); o.ok(res, p); return; }
    if (o.game) { pin = ""; await failAttempt(); closeSheet(); openGame(); return; }
    busy = false;
    shake("pd"); pin = ""; setTimeout(dots, 300);
    if (o.guard) { await failAttempt(); cooldown(); if (!locked()) msg("Wrong PIN", true); }
    else msg(o.badMsg || "Wrong PIN", true);
  };
  const sh = vaultSheet(html, {
    k: el => press(el.dataset.k),
    forgot: () => { closeSheet(); forgotPin(); },
  }, () => { removeEventListener("keydown", kb); clearTimeout(cdT); });
  const kb = e => { if ($("sheet").hidden) return; if (/^\d$/.test(e.key)) press(e.key); else if (e.key === "Backspace") press("del"); };
  addEventListener("keydown", kb);
  cooldown();
}
// fails: every try, for the intruder alert. n: wrong PINs actually checked, which drive the lockout.
// Tries during a lockout aren't checked, so they're logged but never make the lockout longer.
async function failAttempt(checked = true) {
  const g = S.guard, now = Date.now();
  const before = typeof g.n === "number" ? g.n : (g.fails || []).filter(t => t > (g.ok || 0)).length;
  g.fails = [...(g.fails || []), now].slice(-20);
  g.n = checked ? before + 1 : before;
  if (checked && g.n >= 5) g.until = now + Math.min(900000, 30000 * 2 ** (g.n - 5));
  await save(P.guard(), () => JSON.parse(JSON.stringify(S.guard))).catch(() => {});
}
const checkAny = pin => V.checkPin(S.keys.acctKey, pin, S.vault);
const isReal = async pin => (await checkAny(pin)) === "real";
const spaceOf = peer => (S.hidden.has(peer) ? "real" : S.dhidden.has(peer) ? "decoy" : null);

// The swipes for hidden chats, both spaces always saved together. An empty one is filled with noise.
const hidSwipes = async () => { try { return await V.openSwipes(S.keys.acctKey, S.vault?.swipes); } catch { return {}; } };
const withSwipes = async change => ({ swipes: await V.sealSwipes(S.keys.acctKey, { real: W.filler(), decoy: W.filler(), ...(await hidSwipes()), ...change }) });
const noDecoySwipe = async () => (S.vault?.swipes ? withSwipes({ decoy: W.filler() }) : {}); // the decoy space ends with its PIN
const gameOn = () => S.settings.pinGame !== false;
function openVaultPad() {
  if (!S.vault?.ver) return setupVault();
  pinPad({ title: "Enter PIN", guard: true, forgot: !gameOn(), game: gameOn(), check: checkAny, ok: r => openVault(r) });
}
function openVault(mode) {
  S.vaultOpen = mode; S.inVault = true; S.lastAct = Date.now(); applySecure();
  $("vault").hidden = false;
  const cur = $("curtain"); cur.hidden = false; setTimeout(() => { cur.hidden = true; }, 950);
  let alert = "";
  if (mode === "real") {
    const fails = (S.guard.fails || []).filter(t => t > (S.guard.ok || 0));
    if (fails.length) alert = `<div class="alert">${ico("alert")}<span><b>${fails.length} failed ${fails.length === 1 ? "attempt" : "attempts"}</b> to open hidden chats since your last visit · last ${esc(fmtDay(fails[fails.length - 1]))}, ${esc(fmtTime(fails[fails.length - 1]))}</span></div>`;
    S.guard = { fails: [], ok: Date.now(), n: 0 };
    save(P.guard(), () => JSON.parse(JSON.stringify(S.guard))).catch(() => {});
  }
  $("vault-alert").innerHTML = alert;
  drawVault(); syncNative(); native("clearNotifications");
  if (S.open && !isHid(S.open)) closeChat();
}
function lockVault(quiet, keepSecure) {
  const wasOpen = S.vaultOpen;
  if (S.pageVault && !$("page").hidden) closePage();
  if (S.sheetVault && !$("sheet").hidden) closeSheet(); // menus opened inside hidden chats go with them
  S.vaultOpen = null; S.inVault = false; $("vault").hidden = true; $("vault-list").innerHTML = ""; $("vault-list")._h = "";
  if (!keepSecure) applySecure(); // when minimizing, screenshot blocking stays on until Veil is back
  if (S.open && isHid(S.open)) closeChat();
  if (wasOpen && !quiet) toast("Hidden chats locked");
  syncNative(); render();
}
$("vault-lock").onclick = () => lockVault();
$("vault-back").onclick = () => lockVault();

// Typing a PIN in search is silent on purpose: a wrong one looks like an ordinary search. Guessing is
// capped at 5 wrong PINs per 10 minutes (kept across restarts) and pauses during a lockout.
// Opening hidden chats clears the count, so the owner can reopen them as often as they like.
const spinKey = () => "veil:spin:" + S.me;
const spinGet = () => { try { const now = Date.now(); return JSON.parse(localStorage.getItem(spinKey()) || "[]").filter(t => typeof t === "number" && Math.abs(now - t) < 600000); } catch { return []; } };
const spinSet = a => { try { localStorage.setItem(spinKey(), JSON.stringify(a)); } catch {} };
$("search-pin").addEventListener("input", async e => {
  render();
  const v = e.target.value.trim();
  if (!/^\d{4}$/.test(v) || !S.vault?.ver) return;
  if (S.guard.until && Date.now() < S.guard.until) return;
  const spin = spinGet(); if (spin.length >= 5) return;
  spin.push(Date.now()); spinSet(spin);
  const r = await checkAny(v);
  if (!r) return;
  spinSet([]);
  if ($("search-pin").value.trim() === v) { $("search-pin").value = ""; $("search-pin").blur(); render(); openVault(r); }
});
// A shape drawn across the chat list opens hidden chats. It has to start sideways: up and down scrolls.
// A wrong one does nothing, and 5 wrong ones pause it for 10 minutes, apart from the count for PINs.
const swpKey = () => "veil:swp:" + S.me;
const swpGet = () => { try { const now = Date.now(); return JSON.parse(localStorage.getItem(swpKey()) || "[]").filter(t => typeof t === "number" && Math.abs(now - t) < 600000); } catch { return []; } };
const swpSet = a => { try { localStorage.setItem(swpKey(), JSON.stringify(a)); } catch {} };
const listOnly = () => !S.front && !S.inVault && !S.inGame && $("sheet").hidden && $("page").hidden;
follow($("list"), () => (S.vault?.sw && listOnly() ? $("list") : null), async (pts, rect) => {
  if (!W.isTry(pts, rect)) return;
  if (S.guard.until && Date.now() < S.guard.until) return;
  const t = swpGet(); if (t.length >= 5) return;
  swpSet([...t, Date.now()]);
  const r = W.pick(W.path(pts), await hidSwipes());
  if (!r) return;
  swpSet([]);
  if (listOnly()) openVault(r);
});
{
  // Tap: back to Sudoku. Press and hold: hidden chats.
  let t = 0, held = false;
  const b = $("brand");
  b.addEventListener("pointerdown", () => { clearTimeout(t); held = false; t = setTimeout(() => { held = true; navigator.vibrate?.(15); openVaultPad(); }, 650); });
  ["pointerup", "pointerleave", "pointercancel"].forEach(ev => b.addEventListener(ev, () => clearTimeout(t)));
  b.addEventListener("click", () => { if (held) { held = false; return; } if (coverOn()) frontOn(); });
  b.addEventListener("contextmenu", e => e.preventDefault());
}

// Both lists are always sealed and saved together, so the stored data never shows whether a decoy is in use.
async function storeHidden(real, decoy = S.dhidden) {
  const [set, dset] = await Promise.all([V.sealSet(S.keys.acctKey, [...real]), V.sealSet(S.keys.acctKey, [...decoy])]);
  S.vault = { ...S.vault, set, dset };
  S.hidden = new Set(real); S.dhidden = new Set(decoy);
  await save(P.vault(), () => ({ ...S.vault }));
}
// The real PIN hides into real hidden chats; the decoy PIN hides into the decoy space. Same screens, same words.
function hideChat(peer) {
  if (!S.vault?.ver) return setupVault(peer);
  pinPad({ title: "Hide this chat", sub: "Enter your PIN to confirm", guard: true, forgot: true, check: checkAny, ok: async mode => {
    const r = new Set(S.hidden), d = new Set(S.dhidden);
    (mode === "decoy" ? d : r).add(peer);
    try { await storeHidden(r, d); } catch { return toast("Couldn't hide the chat. Try again."); }
    if (S.open === peer && !S.inVault) closeChat();
    render(); toast("Chat hidden. Type your PIN in search to see it.", 3600);
  } });
}
async function unhideChat(peer) {
  const mode = spaceOf(peer); if (!mode) return;
  if (S.vaultOpen !== mode) return pinPad({ title: "Unhide chat", sub: "Enter your PIN", guard: true, check: async p => ((await checkAny(p)) === mode ? mode : null), ok: () => doUnhide(peer) });
  doUnhide(peer);
}
async function doUnhide(peer) {
  const r = new Set(S.hidden), d = new Set(S.dhidden); r.delete(peer); d.delete(peer);
  try { await storeHidden(r, d); } catch { return toast("Couldn't update. Try again."); }
  render(); toast(`${nameOf(peer)} is back in your chat list`);
}
function setupVault(pendingPeer) {
  vaultSheet(`<h2>Hidden chats</h2><p class="muted">Keep conversations out of sight. They vanish from your list and search until you enter a secret PIN. New messages still alert you, with the same Sudoku reminder as any other chat.</p>
    <div class="facts">
      <div>${ico("search")}<p><b>Open them secretly</b><span>Type your 4-digit PIN into the search bar, or press and hold the Veil logo.</span></p></div>
      <div>${ico("lock")}<p><b>They lock themselves</b><span>When you leave, switch apps, or after 90 seconds idle. Screenshots are blocked while they're open.</span></p></div>
      <div>${ico("shield")}<p><b>A decoy if you're pressured</b><span>Add a second PIN that opens a separate, harmless space instead.</span></p></div>
      <div>${ico("alert")}<p><b>Intruder alerts</b><span>See failed attempts next time you open them.</span></p></div>
      <div>${ico("x")}<p><b>Wrong PIN? It's just a game</b><span>A wrong PIN on the logo opens Tic-Tac-Toe, so nobody learns what's really there.</span></p></div>
    </div>
    <div class="stack"><button class="btn pri" data-act="go">Choose a PIN</button><button class="btn ghost" data-act="close">Not now</button></div>`, {
    go: () => choosePin({ title: "Choose a 4-digit PIN", onSet: async pin => {
      const salt = V.b64e(V.rand(16));
      const set = new Set(S.hidden); if (pendingPeer) set.add(pendingPeer);
      S.vault = { v: 1, salt, ver: await V.pinVerifier(S.keys.acctKey, pin, salt), dver: V.randomVerifier(), set: await V.sealSet(S.keys.acctKey, [...set]), dset: await V.sealSet(S.keys.acctKey, []) };
      S.hidden = set; S.dhidden = new Set();
      try { await save(P.vault(), () => ({ ...S.vault })); } catch { return toast("Couldn't save your PIN. Try again."); }
      if (pendingPeer && S.open === pendingPeer) closeChat();
      render();
      decoyOffer(pin, true);
    } }),
  });
}
function choosePin({ title, onSet, avoid, reject }) {
  pinPad({ title, sub: "Avoid birthdays and easy patterns", badMsg: "Pick a less obvious PIN", check: async p => (weakPin(p) || p === avoid || (reject && await reject(p))) ? null : p, ok: (_, first) => {
    pinPad({ title: "Enter it again", badMsg: "That didn't match. Try again.", check: async p => p === first ? p : null, ok: p => onSet(p) });
  } });
}
function decoyOffer(realPin, isNew, mode = "real") {
  vaultSheet(`<h2>${isNew ? "PIN set. Add a decoy?" : "Decoy PIN"}</h2>
    <p class="muted">If someone forces you to open hidden chats, enter the decoy PIN instead. It opens a separate hidden space that works just like the real one. Hide a few harmless chats there with the decoy PIN so it looks lived-in. Your real hidden chats stay invisible, and failed attempts are still logged for you.</p>
    <div class="stack"><button class="btn pri" data-act="set">Set a decoy PIN</button><button class="btn ghost" data-act="skip">${isNew ? "Not now" : "Close"}</button></div>`, {
    set: () => choosePin({ title: "Choose a decoy PIN", avoid: realPin, reject: mode === "decoy" ? isReal : null, onSet: async pin => {
      if (mode === "decoy") return vaultReady(); // opened with the decoy PIN: it only looks like it changes anything
      S.vault = { ...S.vault, dver: await V.pinVerifier(S.keys.acctKey, pin, S.vault.salt) };
      try { await save(P.vault(), () => ({ ...S.vault })); } catch { return toast("Couldn't save. Try again."); }
      vaultReady();
    } }),
    skip: () => { closeSheet(); if (isNew) vaultReady(); },
  });
}
function vaultReady() {
  vaultSheet(`<h2>Hidden chats are ready</h2>
    <p class="muted">To hide a chat, press and hold it in your list. To find hidden chats again:</p>
    <div class="facts"><div>${ico("search")}<p><b>Type your PIN in search</b><span>Nothing else will show that hidden chats exist.</span></p></div>
    <div>${ico("eyeoff")}<p><b>Or press and hold the Veil logo</b><span>Opens the PIN pad. A wrong PIN there opens a Tic-Tac-Toe game instead.</span></p></div></div>
    <div class="stack"><button class="btn pri" data-act="close">Got it</button></div>`);
}
function vaultSettings() {
  if (!S.vault?.ver) return setupVault();
  // Settings is the owner's path, so "Forgot?" stays here. The decoy PIN gets the same menu, wired to the decoy space.
  pinPad({ title: "Enter PIN", guard: true, forgot: true, game: gameOn(), check: checkAny, ok: (mode, pin) => vaultMenu(pin, mode) });
}
// Opened with the decoy PIN, this menu looks identical but only ever touches the decoy space and decoy PIN.
function vaultMenu(pin, mode = "real") {
  const decoy = mode === "decoy";
  {
    vaultSheet(`<h2>Hidden chats</h2>
      <div class="acts-list" style="margin-top:10px">
        <button class="act" data-act="open">${ico("eyeoff")}<span>Open hidden chats</span></button>
        <button class="act" data-act="game">${ico("x")}<span>Wrong PIN opens a game<small>${gameOn() ? "On: wrong PINs, and any PIN during a lockout, show Tic-Tac-Toe" : "Off: wrong PINs show an error"}</small></span></button>
        <button class="act" data-act="change">${ico("key")}<span>Change PIN</span></button>
        <button class="act" data-act="decoy">${ico("shield")}<span>Decoy PIN<small>Opens an empty space if you're pressured</small></span></button>
        <button class="act red" data-act="off">${ico("trash")}<span>Turn off hidden chats<small>All hidden chats return to your list</small></span></button>
      </div>`, {
      open: () => { closeSheet(); openVault(mode); },
      game: () => { S.settings.pinGame = !gameOn(); saveSettings(); vaultMenu(pin, mode); },
      change: () => choosePin({ title: "Choose a new PIN", reject: decoy ? isReal : null, onSet: async np => {
        try {
          if (decoy) {
            S.vault = { ...S.vault, dver: await V.pinVerifier(S.keys.acctKey, np, S.vault.salt) };
            await save(P.vault(), () => ({ ...S.vault }));
          } else {
            // A new real PIN means a new salt, so the old decoy PIN can't work; its chats return to the list.
            const salt = V.b64e(V.rand(16));
            S.vault = { ...S.vault, salt, ver: await V.pinVerifier(S.keys.acctKey, np, salt), dver: V.randomVerifier(), ...(await noDecoySwipe()) };
            await storeHidden(S.hidden, new Set());
          }
        } catch { return toast("Couldn't save. Try again."); }
        render(); toast("PIN changed. Set your decoy PIN again if you used one.", 3600);
      } }),
      decoy: () => decoyOffer(pin, false, mode),
      off: async () => {
        closeSheet();
        if (decoy) { // empties the decoy space only; real hidden chats stay put
          try { await storeHidden(S.hidden, new Set()); } catch { return toast("Couldn't turn it off. Try again."); }
          lockVault(true); render(); return toast("Hidden chats turned off");
        }
        try { await save(P.vault(), () => null); } catch { return toast("Couldn't turn it off. Try again."); }
        S.vault = null; S.hidden = new Set(); S.dhidden = new Set(); lockVault(true); toast("Hidden chats turned off");
      },
    });
  }
}
function forgotPin() {
  vaultSheet(`<h2>Forgot your PIN?</h2><p class="muted">Confirm it's you with your recovery passcode, then choose a new PIN. Your hidden chats stay hidden.</p>
    <form class="stack" id="fp-form" novalidate><input class="field" id="passcode-fp" type="password" placeholder="Recovery passcode" autocomplete="current-password" autofocus><p class="err" id="fp-err"></p>
    <button class="btn pri" type="submit">Continue</button></form>`, {});
  $("fp-form").onsubmit = async e => {
    e.preventDefault();
    const b = e.target.querySelector("button"); b.disabled = true; b.textContent = "Checking…";
    try { await V.openBackup(S.backup, $("passcode-fp").value); }
    catch { b.disabled = false; b.textContent = "Continue"; $("fp-err").textContent = "That passcode doesn't match."; return shake("fp-form"); }
    choosePin({ title: "Choose a new PIN", onSet: async np => {
      const salt = V.b64e(V.rand(16));
      S.vault = { ...(S.vault || { v: 1 }), salt, ver: await V.pinVerifier(S.keys.acctKey, np, salt), dver: V.randomVerifier(), ...(await noDecoySwipe()) };
      S.guard = { fails: S.guard.fails || [], ok: S.guard.ok || 0, until: 0, n: 0 }; // keep the alert, clear the lockout
      try { await storeHidden(S.hidden, new Set()); await save(P.guard(), () => ({ ...S.guard })); } catch { return toast("Couldn't save. Try again."); }
      render(); toast("New PIN set");
    } });
  };
}

addEventListener("pointerdown", () => { S.lastAct = Date.now(); }, true);
addEventListener("keydown", () => { S.lastAct = Date.now(); }, true);
setInterval(() => { if (S.vaultOpen && Date.now() - S.lastAct > AUTO_LOCK_MS) lockVault(); }, 5000);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") window.veilPause();
  else window.veilResume();
});

// ---------------- decoy game ----------------
// A real, playable Tic-Tac-Toe. Wrong PINs land here, so an intruder just finds a game.
const G = { b: Array(9).fill(""), over: false, busy: false, last: -1, aiFirst: false, gen: 0, score: { you: 0, ai: 0, draw: 0 } };
const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
function winner(b) {
  for (const l of LINES) if (b[l[0]] && b[l[0]] === b[l[1]] && b[l[0]] === b[l[2]]) return { p: b[l[0]], l };
  return b.every(Boolean) ? { p: "draw", l: [] } : null;
}
function minimax(b, turn) {
  const w = winner(b);
  if (w) return w.p === "O" ? 1 : w.p === "X" ? -1 : 0;
  let best = turn === "O" ? -2 : 2;
  for (let i = 0; i < 9; i++) if (!b[i]) {
    b[i] = turn; const v = minimax(b, turn === "O" ? "X" : "O"); b[i] = "";
    best = turn === "O" ? Math.max(best, v) : Math.min(best, v);
  }
  return best;
}
function aiMove() {
  const free = G.b.map((v, i) => (v ? -1 : i)).filter(i => i >= 0);
  if (Math.random() < 0.3) return free[Math.floor(Math.random() * free.length)]; // beatable now and then
  let pick = free[0], score = -2;
  for (const i of free) { G.b[i] = "O"; const v = minimax(G.b, "X"); G.b[i] = ""; if (v > score) { score = v; pick = i; } }
  return pick;
}
const markSvg = p => (p === "X" ? `<svg viewBox="0 0 40 40" class="mx"><path d="M11 11L29 29M29 11L11 29"/></svg>` : p === "O" ? `<svg viewBox="0 0 40 40" class="mo"><circle cx="20" cy="20" r="11"/></svg>` : "");
function drawGame(line = []) {
  $("ttt-board").innerHTML = G.b.map((p, i) => `<button class="cell ${line.includes(i) ? "win" : ""} ${i === G.last ? "new" : ""}" data-i="${i}" aria-label="${p ? p : "Empty square " + (i + 1)}" ${p || G.over || G.busy ? "disabled" : ""}>${markSvg(p)}</button>`).join("");
  $("ttt-you").textContent = G.score.you; $("ttt-ai").textContent = G.score.ai; $("ttt-draw").textContent = G.score.draw;
}
function gameEnded() {
  const w = winner(G.b); if (!w) return false;
  G.over = true;
  if (w.p === "X") { G.score.you++; $("ttt-msg").textContent = "You win!"; }
  else if (w.p === "O") { G.score.ai++; $("ttt-msg").textContent = "Phone wins this one"; }
  else { G.score.draw++; $("ttt-msg").textContent = "It's a draw"; }
  drawGame(w.l); return true;
}
function phoneTurn() {
  const gen = G.gen;
  G.busy = true; $("ttt-msg").textContent = "Phone is thinking…"; drawGame();
  setTimeout(() => {
    if (!S.inGame || gen !== G.gen) return; // that game was replaced or closed meanwhile
    const i = aiMove(); G.b[i] = "O"; G.last = i; G.busy = false;
    if (!gameEnded()) { $("ttt-msg").textContent = "Your turn"; drawGame(); }
  }, 420);
}
function newGame() {
  G.gen++; G.b = Array(9).fill(""); G.over = false; G.busy = false; G.last = -1;
  $("ttt-msg").textContent = "Your turn"; drawGame();
  if (G.aiFirst) phoneTurn();
  G.aiFirst = !G.aiFirst;
}
function openGame() { $("ttt").hidden = false; S.inGame = true; G.aiFirst = false; newGame(); }
function closeGame() { $("ttt").hidden = true; S.inGame = false; G.busy = false; G.gen++; }
$("ttt-board").addEventListener("click", e => {
  const c = e.target.closest(".cell"); if (!c || G.over || G.busy) return;
  const i = Number(c.dataset.i); if (G.b[i]) return;
  G.b[i] = "X"; G.last = i;
  if (!gameEnded()) phoneTurn();
});
$("ttt-new").onclick = newGame;
$("ttt-x").onclick = closeGame;

// ---------------- settings ----------------

function settingsSheet() {
  const s = S.settings;
  const tog = (on, act, title, sub) => `<button class="set-row" data-act="${act}" role="switch" aria-checked="${on}"><span>${title}<small>${sub}</small></span><i class="tog ${on ? "on" : ""}"></i></button>`;
  const row = (act, icon, title, sub, red) => `<button class="set-row ${red ? "red" : ""}" data-act="${act}">${ico(icon)}<span>${title}${sub ? `<small>${sub}</small>` : ""}</span>${red ? "" : `<svg class="i chev"><use href="#i-chev"/></svg>`}</button>`;
  const fp = (S.fp || "").match(/.{4}/g)?.slice(0, 6).join(" ") || "";
  const ver = native("version") || "";
  const nb = Object.keys(S.contacts.blocked).length;
  const pushOk = native("pushAvailable") === true, nst = pushOk ? native("notifyStatus") : "";
  const notifyRows = pushOk ? `<div class="set-group">
      ${tog(s.notify !== false && nst === "on", "notify", "Notifications", nst === "on" ? "New messages show as “Your daily puzzle is ready”" : "Off in Android settings. Tap to turn on")}
      ${s.notify !== false && nst === "on" ? row("tryalert", "bell", "Send a test alert", "Checks that alerts reach this phone") : ""}
    </div>` : "";
  openSheet(`<div class="who-card"><button class="facebtn" type="button" data-act="face" aria-label="Change profile photo"><img class="av lg" src="${esc(avOf(S.me))}" alt=""><span>${ico("cam")}</span></button><span class="nm">${esc(S.names[S.me]?.name || S.account?.name || "You")}</span>${PROF ? "" : `<span class="muted small">${esc(S.account?.email || "")}</span>`}<span class="muted small">Key fingerprint · ${esc(fp)}</span></div>
    <div class="set-group">
      ${tog(s.receipts !== false, "receipts", "Read receipts", "If off, you won't send or see read ticks")}
      ${tog(s.online !== false, "online", "Online status & last seen", "Let people see when you're here, typing, and when you were last here. If off, you won't see theirs")}
      ${tog(s.secure !== false, "secure", "Block screenshots", "Hidden chats only. Normal chats and Sudoku can always be screenshotted")}
      ${tog(s.smaller !== false, "smaller", "Send smaller copies", "Photos are resized to 1920 px, big videos are made smaller, and both are cleaned of location data. Turn off to send full size")}
      ${PROF ? "" : tog(!!s.lockOnOpen, "lock", "Require passcode to open", "Don't keep your keys on this phone")}
    </div>
    ${notifyRows}
    <div class="set-group">
      ${row("calls", "phone", "Calls", "Your calls, and how they ring")}
      ${row("starred", "star", "Starred messages", "")}
      ${row("scheduled", "clock", "Scheduled messages", "Press and hold Send to schedule one")}
    </div>
    <div class="set-group">
      ${row("invcode", "user", "My invite code", "Friends can add you with it, no email needed")}
      ${SD && D.hasCode() ? row("profile", "compose", "Create another profile", "Its own name, contacts and chats, behind its own code") : ""}
    </div>
    <div class="set-group">
      ${row("fontUp", "eye", "Bigger text", `Now ${Math.round((s.textScale || 1) * 100)}%`)}
      ${row("fontDown", "eye", "Smaller text", "")}
      <div class="set-row"><span>Text color</span><input type="color" data-color="textColor" value="${toHex(getComputedStyle(document.body).color)}"></div>
      <div class="set-row"><span>Background color</span><input type="color" data-color="bgColor" value="${toHex(getComputedStyle(document.body).backgroundColor)}"></div>
      ${row("colorReset", "x", "Reset text and background", "")}
    </div>
    <div class="set-group">
      ${coverOn() ? row("ways", "swipe", "Ways in", "Hold the logo, or swipe a shape") : ""}
      ${SD ? row("code", "lock", "Secret code", "The code you type in Sudoku's search bar") : ""}
      ${row("vault", "eyeoff", "Hidden chats", "PIN-protected and invisible")}
      ${row("blocked", "x", "Blocked people", nb ? `${nb} blocked` : "")}
      ${row("name", "user", "Change your name")}
      ${PROF ? "" : row("pass", "key", "Change recovery passcode")}
      ${row("how", "shield", "How Veil protects you")}
    </div>
    <div class="set-group">
      ${row("invite", "share", "Invite a friend", PROF ? "Send the app and your invite code" : "Send the app and your email")}
      ${row("update", "send", "Get the latest version", ver ? `You have ${esc(ver)}` : "")}
    </div>
    <div class="set-group">
      ${PROF ? row("delprofile", "trash", "Delete this profile", "", true) : `${row("lockNow", "lock", "Lock Veil now", "You'll need your passcode to open it again")}
      ${row("signout", "back", "Sign out")}
      ${row("reset", "alert", "Reset my keys", "", true)}`}
    </div>`, {
    receipts: () => { s.receipts = s.receipts === false; saveSettings(); S.pairs.forEach((_, id) => { if (S.chats.get(id)?.maxIn) saveState(id); }); settingsSheet(); render(); },
    online: () => { s.online = s.online === false; saveSettings(); setPresence(); settingsSheet(); },
    secure: () => { s.secure = s.secure === false; saveSettings(); applySecure(); settingsSheet(); },
    smaller: () => { s.smaller = s.smaller === false; saveSettings(); settingsSheet(); },
    fontUp: () => { s.textScale = clampScale((s.textScale || 1) + 0.1); saveSettings(); applyAppearance(); settingsSheet(); },
    fontDown: () => { s.textScale = clampScale((s.textScale || 1) - 0.1); saveSettings(); applyAppearance(); settingsSheet(); },
    colorReset: () => { delete s.textColor; delete s.bgColor; saveSettings(); applyAppearance(); settingsSheet(); },
    notify: () => {
      if (nst === "ask") { closeSheet(); native("askNotify"); return; }
      if (nst !== "on") { native("openNotifySettings"); return; }
      s.notify = s.notify === false; saveSettings();
      if (s.notify) { S.pushSaved = null; setupPush(); } else removePushToken();
      settingsSheet();
    },
    tryalert: () => { closeSheet(); tryAlert(); },
    notifyName: () => { s.notifyName = s.notifyName === false; saveSettings(); syncNative(); settingsSheet(); },
    lock: async () => { s.lockOnOpen = !s.lockOnOpen; await saveSettings(); await rememberKeys(); settingsSheet(); toast(s.lockOnOpen ? "Veil will ask for your passcode each time" : "Veil will stay unlocked on this phone"); },
    ways: () => { closeSheet(); waysPage(); },
    code: () => { closeSheet(); showSetCode("change"); },
    invcode: () => { closeSheet(); invitePage(); },
    face: faceSheet,
    calls: () => { closeSheet(); callsPage(); },
    starred: () => { closeSheet(); starredPage(); },
    scheduled: () => { closeSheet(); scheduledPage(); },
    profile: () => { closeSheet(); profilePage(); },
    delprofile: deleteProfileSheet,
    vault: () => { closeSheet(); vaultSettings(); },
    blocked: blockedSheet,
    name: nameSheet,
    pass: passSheet,
    how: howSheet,
    invite: () => { closeSheet(); invite(); },
    update: () => { if (native("openUrl", CONFIG.downloadUrl) === undefined) window.open(CONFIG.downloadUrl, "_blank"); },
    lockNow: async () => { await idb.del("id:" + S.me); location.reload(); },
    signout: signOutSheet,
    reset: confirmResetLive,
  });
}
$("btn-settings").onclick = settingsSheet;

function nameSheet() {
  openSheet(`<h2>Your name</h2><p class="muted">This is what friends see.${PROF ? "" : " They also see your email when they add you by email."}</p>
    <form class="stack" id="nm-form" novalidate><input class="field" id="nm-input" maxlength="40" value="${esc(S.names[S.me]?.name || "")}" autofocus><p class="err" id="nm-err"></p><button class="btn pri" type="submit">Save</button></form>`, {});
  $("nm-form").onsubmit = async e => {
    e.preventDefault();
    const n = $("nm-input").value.trim().replace(/\s+/g, " ");
    if (!n) { $("nm-err").textContent = "Add a name."; return; }
    try { await S.B.people.set(n); S.B.auth.setName(n).catch(() => {}); S.names[S.me] = { name: n, avatarUrl: avatarFor(S.me, n) }; closeSheet(); toast("Name updated"); render(); }
    catch { $("nm-err").textContent = "Couldn't save. Check your connection."; }
  };
}
function signOutSheet() {
  openSheet(`<h2>Sign out of Veil?</h2><p class="muted">Your keys are removed from this phone. To sign back in you'll need your email, password and recovery passcode.</p>
    <div class="stack"><button class="btn danger" data-act="go">Sign out</button><button class="btn ghost" data-act="close">Cancel</button></div>`, {
    go: async () => { await goOffline(); await idb.del("id:" + S.me); await S.B.auth.signOut(); location.reload(); },
  });
}
function confirmResetLive() {
  openSheet(`<h2>Reset your keys?</h2><p class="muted">This creates a brand-new identity. Your existing chats can no longer be decrypted by anyone, and your contacts will be told your security code changed.</p>
    <div class="stack"><button class="btn danger" data-act="go">Reset and create new keys</button><button class="btn ghost" data-act="close">Cancel</button></div>`, {
    go: async () => { closeSheet(); resetMode = true; await idb.del("id:" + S.me); show("create"); setTimeout(() => $("passcode-new").focus(), 50); },
  });
}
function passSheet() {
  openSheet(`<h2>Change recovery passcode</h2>
    <form class="stack" id="pc-form" autocomplete="off" novalidate>
      <input class="field" id="passcode-old" type="password" placeholder="Current passcode" autocomplete="current-password" autofocus>
      <input class="field" id="passcode-n1" type="password" placeholder="New passcode (6+ characters)" autocomplete="new-password">
      <input class="field" id="passcode-n2" type="password" placeholder="New passcode again" autocomplete="new-password">
      <p class="err" id="pc-err"></p><button class="btn pri" type="submit">Change passcode</button></form>`, {});
  $("pc-form").onsubmit = async e => {
    e.preventDefault();
    const a = $("passcode-n1").value, b = $("passcode-n2").value, err = $("pc-err"), btn = e.target.querySelector("button");
    if (a.length < 6) return (err.textContent = "Use at least 6 characters.");
    if (a !== b) return (err.textContent = "New passcodes don't match.");
    btn.disabled = true; btn.textContent = "Re-encrypting…";
    try {
      const bundle = await V.openBackup(S.backup, $("passcode-old").value);
      const blob = await V.sealBackup(bundle, a);
      await S.db.doc(P.identity()).set(blob); S.backup = blob;
      await rememberKeys(); closeSheet(); toast("Passcode changed");
    } catch { btn.disabled = false; btn.textContent = "Change passcode"; err.textContent = "Current passcode is wrong, or saving failed."; shake("pc-form"); }
  };
}
function howSheet() {
  openSheet(`<h2>How Veil protects you</h2>
    <div class="facts">
      <div>${ico("lock")}<p><b>Encrypted before it leaves your phone</b><span>Each chat has its own AES-256-GCM key, agreed with ECDH P-256. The server only sees scrambled text.</span></p></div>
      <div>${ico("eyeoff")}<p><b>Who-talks-to-whom is masked</b><span>Each direction of a chat uses a random-looking stream ID that only the two of you can compute.</span></p></div>
      <div>${ico("key")}<p><b>Your private key is passcode-sealed</b><span>It's encrypted with your recovery passcode (600,000 rounds of PBKDF2) before it's backed up. Your account password can't open it.</span></p></div>
      <div>${ico("shield")}<p><b>Impostor checks</b><span>Friends find you by verified email. Compare security codes in person; Veil warns you if a code ever changes.</span></p></div>
      <div>${ico("search")}<p><b>Hidden chats stay secret</b><span>The hidden list is encrypted too, and your PIN is never stored — only a keyed fingerprint of it.</span></p></div>
      <div>${ico("clock")}<p><b>Nothing decrypted is saved</b><span>Readable messages exist only in memory while Veil is open.</span></p></div>
      <div>${ico("bell")}<p><b>Alerts that give nothing away</b><span>A new message shows as a Sudoku reminder, never a name or text. Hidden chats use the same reminder. Blocked ones never alert.</span></p></div>
    </div>
    <p class="muted small" style="margin-top:14px"><b>Current limits:</b> keys don't rotate per message yet. Message times and who knocked first are visible to the server. Install Veil only from its official download link.</p>
    <div class="stack"><button class="btn ghost" data-act="close">Close</button></div>`);
}

// ---------------- Sudoku cover ----------------
// Once a secret code exists on this phone, the app opens as Sudoku and returns to it whenever it's left.
// The messenger keeps running underneath, but counts as unseen and stays silent until the door opens.
const coverOn = () => !!SD && D.hasCode();
function frontOn(pausing = false) {
  if (!SD) return;
  S.front = true; native("setCovered", true); // the app stays quiet behind Sudoku, so the phone sends the alert
  if (!$("sheet").hidden) closeSheet();
  if (S.inGame) closeGame();
  if (S.vaultOpen || S.inVault) lockVault(true, true);
  if (S.open) closeChat();
  if (!SC.busy) $("setcode").hidden = true;
  closePage();
  const q = $("search-pin"); if (q && q.value) { q.value = ""; q.blur(); render(); }
  $("toast").classList.remove("on");
  stopTyping(); setPresence();
  document.body.classList.add("covered");
  SD.show();
  callFront();
  if (!pausing) applySecure(); // when leaving the app, protection stays on until it comes back
}
function frontOff() {
  S.front = false; native("setCovered", false); native("clearNotifications");
  document.body.classList.remove("covered");
  SD.hide(); callFront();
  applySecure(); setPresence(); render();
  if (failsToast()) {}
  else if (S.lateToast) { toast(S.lateToast, 4500); S.lateToast = null; }
  if (S.askNotifyLater) { S.askNotifyLater = false; setTimeout(maybeAskNotify, 1200); }
  if (S.askNameLater) { S.askNameLater = false; clearTimeout(nameT); nameT = setTimeout(maybeAskName, 2000); }
}
function failsToast() {
  const n = D.takeFails();
  if (n) toast(`${n} failed attempt${n === 1 ? "" : "s"} to open since last time`, 4500);
  return n;
}
// One swipe down in Messages: straight to Sudoku. From the bar at the top it always works. Elsewhere only where
// down has nothing to scroll back to, and not in the same go as scrolling up to there. Never on a call.
function quickHide() {
  closeViewer(); cancelVoice(); stopPlay(); if (tray) closeTray();
  frontOn();
}
{
  const BARS = "#callbar,header.top,#chat-top,#seltop,#findbar,#vault header,.ptop", OWN = "#call,#setcode,#sudoku,#composer,.crop,.dgrid,.tts,.zoom,textarea,select,video";
  let pts = null, at = 0, scrolled = 0;
  const xy = e => [e.touches[0].clientX, e.touches[0].clientY];
  // Whether the finger landed somewhere that can't scroll back up from here.
  const still = el => {
    for (let n = el; n && n !== document.body; n = n.parentElement) {
      if (n.scrollHeight <= n.clientHeight + 2 || !/auto|scroll/.test(getComputedStyle(n).overflowY)) continue;
      if (n.id === "msgs" || n.scrollTop > 1 || Date.now() - scrolled < 1000) return false;
    }
    return true;
  };
  addEventListener("scroll", () => { scrolled = Date.now(); }, { capture: true, passive: true });
  // Touches, because the phone keeps those coming where a finger may also scroll.
  addEventListener("touchstart", e => {
    pts = null; const el = e.target;
    if (e.touches.length > 1 || S.front || !coverOn() || $("app").hidden || !$("call").hidden || !el.closest || el.closest(OWN) || (!$("viewer").hidden && zoom > 1)) return;
    if (el.closest(BARS) || still(el)) { pts = [xy(e)]; at = Date.now(); }
  }, { passive: true });
  addEventListener("touchmove", e => { if (!pts) return; if (e.touches.length > 1) pts = null; else if (pts.length < 2000) pts.push(xy(e)); }, { passive: true });
  addEventListener("touchend", () => { const p = pts; pts = null; if (p && !S.front && $("call").hidden && W.isDown(p, Date.now() - at)) quickHide(); });
  addEventListener("touchcancel", () => { pts = null; });
}
// Calls show one name for everyone. Asked for once, on the chat list, by the version that rings like a phone.
function maybeAskName() {
  if (S.front) { S.askNameLater = true; return; }
  if (!["on", "ask"].includes(native("lockScreenCalls")) || ringMode() !== "phone" || S.settings.callName || S.settings.callAsked) return;
  if (!S.settingsLoaded || !D.hasCode() || S.call || S.open || S.inVault || !$("setcode").hidden || !$("sheet").hidden || !$("page").hidden || !$("viewer").hidden) { clearTimeout(nameT); nameT = setTimeout(maybeAskName, 4000); return; }
  openSheet(`<span class="mailbox" style="margin:4px 0 12px">${ico("phone")}</span><h2>Choose a name for calls</h2>
    <p class="muted">Calls look like regular phone calls. Every call shows this name, whoever is calling. The real name stays in your messages.</p>
    <input class="field" id="name-ask" type="text" maxlength="40" autocomplete="off" spellcheck="false" aria-label="Name to show" placeholder="${NO_NAME}">
    <div class="stack"><button class="btn pri" data-act="save">Save name</button><button class="btn ghost" data-act="close">Keep “${NO_NAME}”</button></div>
    <p class="muted small" style="text-align:center">You can change it in Settings, under Calls.</p>`, {
    save: () => { const v = $("name-ask").value.trim(); if (!v) return $("name-ask").focus(); S.settings.callName = v; saveSettings(); syncNative(); closeSheet(); toast("Name saved"); },
  });
  S.settings.callAsked = true; saveSettings();
}
let nameT = 0;
// Called by Sudoku's search bar. A wrong code closes the app as if it crashed: no message, ever.
window.__veilDoor = async text => {
  if (!S.front) return;
  const r = await D.check(text);
  if (r.startsWith("open")) { const id = r.slice(5); return id === PROF ? frontOff() : switchTo(id); }
  if (native("crash") !== true) location.reload();
};

// A shape drawn on the puzzle. A wrong one does nothing: people touch the board while they play.
window.__veilShape = async (pts, rect) => {
  if (!S.front || !D.anySwipe() || !W.isTry(pts, rect)) return;
  const r = D.checkSwipe(W.path(pts)); if (!r) return;
  const id = r.slice(5); return id === PROF ? frontOff() : switchTo(id);
};

const SC = { mode: "new", first: null, cur: "", busy: false, name: "" };
function showSetCode(mode, name = "") {
  Object.assign(SC, { mode, name, first: null, cur: "", busy: false });
  $("sc-eye").textContent = mode === "new" ? "Last step" : mode === "change" ? "Change code" : mode === "profile" ? "Its own code" : "Before you continue";
  $("sc-cancel").hidden = mode !== "change" && mode !== "profile";
  $("sc-help").textContent = mode === "profile" ? "Type this code in Sudoku to open this profile. Your usual code keeps opening the one you're in now."
    : "From now on this app looks and works like Sudoku. To open your messages, press and hold the Sudoku logo, then type this code into the search bar that appears.";
  $("sc-help2").hidden = mode === "profile";
  $("sc-msg").textContent = "";
  scTitle(); scDraw();
  $("setcode").hidden = false;
}
function scTitle() { $("sc-title").textContent = SC.first ? "Enter it again" : SC.mode === "profile" ? `Choose a code for ${SC.name}` : SC.mode === "change" ? "Choose a new secret code" : "Choose your secret code"; }
function scDraw() {
  $("sc-slots").innerHTML = Array.from({ length: 6 }, (_, i) => `<i class="${i < SC.cur.length ? "on" : i === SC.cur.length ? "next" : ""}"></i>`).join("");
  $("sc-slots").setAttribute("aria-label", `${SC.cur.length} of 6 digits entered`);
}
async function scKey(k) {
  if (SC.busy) return;
  if (k === "del") { SC.cur = SC.cur.slice(0, -1); return scDraw(); }
  if (!/^\d$/.test(k) || SC.cur.length >= 6) return;
  SC.cur += k; scDraw();
  if (SC.cur.length < 6) return;
  const c = SC.cur; SC.cur = "";
  if (!SC.first) {
    // A code that opens another profile gets the same answer as an easy one, so it gives nothing away.
    SC.busy = true; const taken = await D.codeTaken(c, SC.mode === "profile" ? "?" : PROF); SC.busy = false;
    if (taken || D.isWeakCode(c)) { $("sc-msg").textContent = "Pick a less obvious code"; shake("sc-slots"); return scDraw(); }
    SC.first = c; $("sc-msg").textContent = ""; scTitle(); return scDraw();
  }
  if (c !== SC.first) { SC.first = null; scTitle(); scDraw(); $("sc-msg").textContent = "That didn't match. Try again."; return shake("sc-slots"); }
  SC.busy = true;
  if (SC.mode === "profile") return createProfile(SC.name, c);
  const ok = await D.setCode(c, PROF);
  SC.busy = false;
  if (!ok) { SC.first = null; scTitle(); scDraw(); $("sc-msg").textContent = "Couldn't save the code. Try again."; return; }
  $("setcode").hidden = true;
  if (SC.mode === "change") return toast("Secret code changed");
  openSheet(`<h2>You're all set</h2>
    <p class="muted">From now on this app opens as Sudoku. To get back to your messages, press and hold the Sudoku logo, then type your code into the search bar that appears. Anything else typed there closes the app.</p>
    <div class="stack"><button class="btn ink" data-act="sudoku">Go to Sudoku</button><button class="btn ghost" data-act="stay">Stay here</button></div>`, {
    sudoku: () => { closeSheet(); frontOn(); },
    stay: () => closeSheet(),
  });
}
$("setcode").addEventListener("click", e => { const b = e.target.closest(".sc-key"); if (b) scKey(b.dataset.k); });
$("sc-cancel").onclick = () => { $("setcode").hidden = true; };
// The loading screen names the messenger, so it starts hidden and only shows when there is no cover.
if (coverOn() && GO === null) { S.front = true; native("setCovered", true); document.body.classList.add("covered"); SD.show(); } else $("boot").hidden = false;

// ---------------- private marks ----------------
// Pins, mutes, archive, stars and "delete for me" are only for this person. They are saved encrypted.
const FOREVER = 9e15;
let marksGen = 0, marksBusy = false;
async function saveMarks() {
  const my = ++marksGen; marksBusy = true; render();
  try {
    const set = await V.sealSet(S.keys.acctKey, [JSON.stringify(S.marks)]);
    if (my === marksGen) await save(P.marks(), () => ({ v: 1, set }));
  } catch {} // save() has already told the person
  finally { if (my === marksGen) marksBusy = false; }
}
function mark(kind, id, v) {
  if (!S.marksReady) { toast("Still loading. Try again in a moment."); return false; }
  if (v === null) delete S.marks[kind][id]; else S.marks[kind][id] = v;
  saveMarks(); return true;
}
const muteText = peer => { const t = S.marks.mute[peer] || 0; return t >= FOREVER ? "Always" : `Until ${L.whenText(t).replace(/^To/, "to")}`; };
function muteSheet(peer, done = null) {
  openSheet(`<h2>Mute ${esc(nameOf(peer))}</h2><p class="muted">No alerts from this chat. Messages still arrive, and they aren't told.</p>
    <div class="acts-list" style="margin-top:10px">${[[288e5, "8 hours"], [6048e5, "1 week"], [FOREVER, "Always"]].map(([v, n]) => `<button class="opt" data-act="pick" data-v="${v}"><span>${n}</span></button>`).join("")}</div>`, {
    pick: el => { const v = Number(el.dataset.v); closeSheet(); mark("mute", peer, v === FOREVER ? v : Date.now() + v); done?.(); },
  });
}
function clearSheet(peer, done = null) {
  openSheet(`<h2>Clear this chat?</h2><p class="muted">Every message with ${esc(nameOf(peer))} so far disappears for you, starred ones too. ${esc(nameOf(peer))} keeps their copy.</p>
    <div class="stack"><button class="btn danger" data-act="go">Clear chat</button><button class="btn ghost" data-act="close">Cancel</button></div>`, {
    go: () => {
      closeSheet(); if (!S.marksReady) return toast("Still loading. Try again in a moment.");
      const last = S.chats.get(peer)?.items.at(-1)?.ts || 0, m = S.marks;
      m.clear[peer] = Math.max(Date.now(), last);
      for (const k in m.star) if (m.star[k].p === peer) delete m.star[k];
      for (const it of S.chats.get(peer)?.items || []) delete m.gone[keyOf(it)]; // already covered by the clear
      saveMarks(); toast("Chat cleared"); done?.();
    },
  });
}

// ---------------- reactions ----------------
// One small encrypted note per chat holds all of this person's reactions, so they aren't messages.
async function openReac(p, from, tag, d) {
  const key = `r|${tag}|${d.iv}`;
  if (!S.dec.has(key)) {
    let map = {};
    try { const b = await V.openMsg(p.key, { from, tag, id: "re", ts: d.ts }, d); if (b?.re && typeof b.re === "object") map = b.re; } catch {}
    S.dec.set(key, map);
  }
  return S.dec.get(key);
}
async function react(peer, key, e) {
  const p = S.pairs.get(peer), c = S.chats.get(peer); if (!p || !c) return;
  const have = new Set(c.items.filter(it => !it.del).map(keyOf)), map = {};
  for (const [k, v] of Object.entries(c.mine || {})) if (have.has(k)) map[k] = v;
  if (map[key] === e) delete map[key]; else map[key] = e;
  const ts = Math.max(Date.now(), (S.myReac.get(peer)?.ts || 0) + 1, (S.myDocs.get(`${p.out}_r`)?.ts || 0) + 1);
  S.myReac.set(peer, { ts, map }); rebuildSoon(peer);
  const doc = { tag: p.out, k: "r", ts, ...(await V.sealMsg(p.key, { from: S.me, tag: p.out, id: "re", ts }, { re: map })) };
  if (S.myReac.get(peer)?.ts !== ts) return; // a newer choice is on its way
  save(P.doc(S.me, `${p.out}_r`), () => doc).catch(() => {});
}

// ---------------- profile photo ----------------
// Each contact gets their own encrypted copy, next to the messages; the server and strangers never see it.
const faceSent = new Map();
async function openFace(p, peer, d) {
  const key = `a|${p.inn}|${d.iv}`;
  if (!S.dec.has(key)) { let a = ""; try { a = (await V.openMsg(p.key, { from: peer, tag: p.inn, id: "face", ts: d.ts }, d))?.a || ""; } catch {} S.dec.set(key, a); }
  const uri = jpg(S.dec.get(key)); if (uri) S.faces.set(peer, uri); else S.faces.delete(peer);
}
async function shareFace(peer) {
  const p = S.pairs.get(peer), f = S.face; if (!f || !p || !S.myReady || !isContact(peer) || S.contacts.blocked[peer]) return;
  if (Math.max(S.myDocs.get(`${p.out}_a`)?.ts || 0, faceSent.get(peer) || 0) >= f.ts) return;
  faceSent.set(peer, f.ts);
  const doc = { tag: p.out, k: "a", ts: f.ts, ...(await V.sealMsg(p.key, { from: S.me, tag: p.out, id: "face", ts: f.ts }, { a: f.a })) };
  if (S.face?.ts === f.ts) save(P.doc(S.me, `${p.out}_a`), () => doc).catch(() => faceSent.delete(peer));
}
const shareFaces = () => S.pairs.forEach((_, id) => shareFace(id));
async function setFace(a) {
  const ts = Math.max(Date.now(), (S.face?.ts || 0) + 1); S.face = { ts, a }; render(); shareFaces();
  try { const set = await V.sealSet(S.keys.acctKey, [a]); if (S.face.ts === ts) await save(P.face(), () => ({ v: 1, ts, set })); } catch {} // save() has already told the person
}
function faceSheet() {
  const has = !!S.face?.a;
  openSheet(`<h2>Profile photo</h2><div class="ct" style="margin:6px 0 10px"><img class="av xl" src="${esc(avOf(S.me))}" alt=""></div><p class="muted" style="text-align:center">Only your contacts see it. It's encrypted for each of them.</p>
    <div class="stack"><button class="btn pri" data-act="pickface">${has ? "Choose another photo" : "Choose a photo"}</button>${has ? `<button class="btn ghost" data-act="noface">Remove photo</button>` : ""}</div>`, {
    pickface: () => { startPick(); $("face-file").click(); }, noface: () => { closeSheet(); setFace(""); toast("Photo removed"); },
  });
}
$("face-file").addEventListener("cancel", endPick);
$("face-file").addEventListener("change", async e => {
  const file = e.target.files[0]; e.target.value = ""; endPick(); if (!file) return;
  if (S.front) { S.lateToast = "Choose your profile photo again."; return; }
  let img; try { img = await createImageBitmap(file); } catch { return toast("Couldn't open that photo."); }
  if (S.front) return; closeSheet(); cropPage(img, file);
});
function cropPage(img, file) {
  const url = URL.createObjectURL(file), side = Math.min(img.width, img.height); let z = 1, cx = img.width / 2, cy = img.height / 2;
  openPage(`<div class="ptop">${pageBack}<h1>Move and zoom</h1></div><div class="crop" id="crop"><img alt="" draggable="false" src="${url}"><span></span></div>
    <label class="zoom"><span class="muted">Zoom</span><input type="range" id="crop-z" min="1" max="4" step="0.01" value="1" aria-label="Zoom"></label>
    <button class="btn pri" type="button" data-act="use">Use this photo</button>`, { use: async () => {
      const c = document.createElement("canvas"), s = side / z; c.width = c.height = 320; const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, 320, 320); g.drawImage(img, cx - s / 2, cy - s / 2, s, s, 0, 0, 320, 320);
      let a = ""; for (const q of [0.85, 0.7, 0.5, 0.3]) { const b = await new Promise(r => c.toBlob(r, "image/jpeg", q)); a = V.b64e(new Uint8Array(await b.arrayBuffer())); if (a.length < 40000) break; }
      closePage(); setFace(a); toast("Your contacts will see your new photo");
    } });
  const box = $("crop"), pic = box.querySelector("img");
  const put = () => {
    const s = side / z / 2; cx = Math.min(img.width - s, Math.max(s, cx)); cy = Math.min(img.height - s, Math.max(s, cy));
    const k = box.clientWidth * z / side; pic.style.width = `${img.width * k}px`; pic.style.height = `${img.height * k}px`; pic.style.transform = `translate(${box.clientWidth / 2 - cx * k}px,${box.clientWidth / 2 - cy * k}px)`;
  };
  let at = null; put();
  box.addEventListener("pointerdown", e => { at = [e.clientX, e.clientY]; box.setPointerCapture(e.pointerId); });
  box.addEventListener("pointermove", e => { if (!at) return; const k = box.clientWidth * z / side; cx -= (e.clientX - at[0]) / k; cy -= (e.clientY - at[1]) / k; at = [e.clientX, e.clientY]; put(); });
  for (const t of ["pointerup", "pointercancel"]) box.addEventListener(t, () => { at = null; });
  $("crop-z").oninput = e => { z = Number(e.target.value); put(); };
}

// ---------------- edit, reply, jump ----------------
function replyTo(it) { stopEdit(); S.reply = { id: it.id, from: it.from, x: glance(it.body).replace(/\s+/g, " ").slice(0, 120) }; render(); $("draft").focus(); }
function startEdit(o) {
  stopEdit(); S.reply = null; S.edit = { ...o, draft: $("draft").value };
  $("draft").value = o.x; autosize(); updateSend(); render(); $("draft").focus();
}
function stopEdit() { if (!S.edit) return; $("draft").value = S.edit.draft; S.edit = null; autosize(); updateSend(); }
async function finishEdit(peer, x) {
  const e = S.edit, same = x === e.x.trim(); stopEdit(); render();
  if (same) return;
  if (e.later) return changeLater(e.later, { x: x.slice(0, 4000) });
  const it = S.chats.get(peer)?.items.find(i => i.id === e.id && i.from === S.me);
  if (!it || !K.canEdit(it, S.me)) return toast("It's too late to edit that message.");
  editMsg(peer, it, x.slice(0, 4000));
}
// The new text takes the old one's place under the same id and time, so there is only ever one message.
async function editMsg(peer, it, x) {
  const p = S.pairs.get(peer); if (!p) return;
  const body = { ...it.body, x, ed: 1 };
  const rec = { id: it.id, ts: it.ts, ...(await V.sealMsg(p.key, { from: S.me, tag: p.out, id: it.id, ts: it.ts }, body)) };
  const put = d => { const i = d.tag === p.out && d.k === "m" ? d.m.findIndex(m => m.id === it.id && !m.del) : -1; if (i >= 0) d.m[i] = rec; return i >= 0; };
  S.dec.set(ck(p.out, rec), body);
  for (const [bid, d] of S.local) if (put(d)) { S.pending.set(it.id, "sending"); rebuildSoon(peer); await flushBucket(bid, [it.id]); return rebuildSoon(peer); }
  for (const [bid, d0] of S.myDocs) {
    if (d0.dev === S.device) continue;
    const d = JSON.parse(JSON.stringify(d0));
    if (put(d)) { S.myDocs.set(bid, d); rebuildSoon(peer); return save(P.doc(S.me, bid), () => d).catch(() => {}); }
  }
}
function jumpTo(key) {
  const el = [...$("msgs").querySelectorAll(".b")].find(b => b.dataset.key === key);
  if (!el) return toast("That message isn't here any more.");
  el.scrollIntoView({ block: "center" }); el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash");
  drawToLast();
}
function openAt(peer, key) {
  if (!S.pairs.has(peer) || !canSee(peer)) return;
  closePage(); openChat(peer);
  jumpTo(key); setTimeout(() => { if (S.open === peer) jumpTo(key); }, 250); // photos above may still be settling
}
// A hidden chat may only show up in lists while its own hidden space is open.
const canSee = peer => { const sp = spaceOf(peer); return S.vaultOpen ? sp === S.vaultOpen : !sp; };

{ // Swipe a message to the right to reply.
  let el = null, sx = 0, sy = 0, dx = 0, on = false;
  const box = $("msgs"), stop = () => { if (el) { el.style.transform = ""; el.classList.remove("swipe"); } el = null; on = false; dx = 0; };
  box.addEventListener("pointerdown", e => { stop(); const b = e.target.closest(".b"); if (!b || !b.dataset.mid || b.classList.contains("del") || S.sel || S.find) return; el = b; sx = e.clientX; sy = e.clientY; });
  box.addEventListener("pointermove", e => {
    if (!el) return; dx = e.clientX - sx; const dy = Math.abs(e.clientY - sy);
    if (!on) { if (dy > 12 && dy > Math.abs(dx)) return stop(); if (dx < 14) return; on = true; el.classList.add("swipe"); }
    if (!el.isConnected) { const k = el.dataset.key; el = [...box.querySelectorAll(".b")].find(b => b.dataset.key === k); if (!el) return stop(); el.classList.add("swipe"); } // the chat was redrawn meanwhile
    el.style.transform = `translateX(${Math.max(0, Math.min(76, dx * 0.7))}px)`;
  });
  box.addEventListener("pointerup", () => {
    const go = on && dx > 70 ? el.dataset.key : null; stop(); if (!go) return;
    const it = S.chats.get(S.open)?.items.find(i => keyOf(i) === go); if (it && !it.del && !it.bad) { navigator.vibrate?.(12); replyTo(it); }
  });
  box.addEventListener("pointercancel", stop);
}

// ---------------- search ----------------
function markText(x, q) {
  const low = x.toLowerCase(); let out = "", i = 0;
  for (;;) { const j = low.indexOf(q, i); if (j < 0) break; out += esc(x.slice(i, j)) + `<mark>${esc(x.slice(j, j + q.length))}</mark>`; i = j + q.length; }
  return out + esc(x.slice(i));
}
const seek = it => (it.del || it.bad ? "" : it.body?.t === "text" ? String(it.body.x || "") : [it.body?.t === "file" ? it.body.n : "", it.body?.c].filter(Boolean).join(" ")).toLowerCase();
const isText = it => !it.del && !it.bad && it.body?.t === "text";
function searchAll(q) {
  const out = [];
  for (const [peer, c] of S.chats) if (S.pairs.has(peer) && !isHid(peer)) for (const it of visibleItems(c)) if (seek(it).includes(q)) out.push({ peer, it, q });
  return out.sort((a, b) => b.it.ts - a.it.ts).slice(0, 40);
}
function hitHtml({ peer, it, q }) {
  const x = bodyText(it.body).replace(/\s+/g, " "), at = q ? Math.max(0, x.toLowerCase().indexOf(q) - 30) : 0;
  return `<button class="hit" type="button" data-peer="${esc(peer)}" data-key="${esc(keyOf(it))}"><img class="av sm" src="${esc(avOf(peer))}" alt=""><span><span class="ht"><b>${it.from === S.me ? "You to " : ""}${esc(nameOf(peer))}</b><small>${esc(fmtList(it.ts))}</small></span><span class="hx">${at ? "…" : ""}${markText(x.slice(at, at + 140), q || "\0")}</span></span></button>`;
}
$("list").addEventListener("click", e => {
  const h = e.target.closest(".hit"); if (h) return openAt(h.dataset.peer, h.dataset.key);
  if (e.target.closest('[data-act="arch"]')) { S.inArch = !S.inArch; render(); }
});
const findHits = items => (S.find.q ? items.filter(it => seek(it).includes(S.find.q)).map(keyOf) : []);
function openFind() { stopEdit(); S.reply = null; S.find = { q: "", hits: [], i: 0 }; $("find-q").value = ""; draw(); $("find-q").focus(); }
function closeFind() { S.find = null; S.forceBottom = true; draw(); $("msgs").scrollTop = $("msgs").scrollHeight; }
const showHit = () => { const h = $("msgs").querySelector(".hit-now"); if (h) h.scrollIntoView({ block: "center" }); };
$("find-q").addEventListener("input", e => {
  S.find.q = e.target.value.trim().toLowerCase();
  S.find.hits = findHits(visibleItems(S.chats.get(S.open))); S.find.i = Math.max(0, S.find.hits.length - 1); // newest first
  draw(); showHit();
});
const moveHit = d => { const n = S.find.hits.length; if (!n) return; S.find.i = (S.find.i + d + n) % n; draw(); showHit(); };
$("find-up").onclick = () => moveHit(-1); $("find-down").onclick = () => moveHit(1); $("find-x").onclick = closeFind;

// ---------------- select several ----------------
$("sel-x").onclick = () => { S.sel = null; render(); };
$("selbar").addEventListener("click", e => {
  const b = e.target.closest("[data-act]"); if (!b || !S.sel) return;
  const peer = S.open, its = visibleItems(S.chats.get(peer)).filter(it => S.sel.has(keyOf(it)) && !it.del && !it.bad), a = b.dataset.act;
  if (!its.length) return;
  const done = () => { S.sel = null; render(); };
  if (a === "fwd") { done(); return forwardPage(peer, its); }
  if (a === "copy") { const t = its.filter(isText).map(it => it.body.x).join("\n"); if (!t) return toast("Only text can be copied."); copyText(t, "Copied"); return done(); }
  if (a === "star") {
    if (!S.marksReady) return toast("Still loading. Try again in a moment.");
    const all = its.every(it => S.marks.star[keyOf(it)]);
    for (const it of its) if (all) delete S.marks.star[keyOf(it)]; else S.marks.star[keyOf(it)] = { p: peer, t: it.ts };
    saveMarks(); return done();
  }
  if (a === "del") {
    const mine = its.every(it => it.from === S.me), n = its.length;
    openSheet(`<h2>Delete ${n} message${n === 1 ? "" : "s"}?</h2><div class="stack"><button class="btn danger" data-act="me">Delete for me</button>${mine ? `<button class="btn danger" data-act="all">Delete for everyone</button>` : ""}<button class="btn ghost" data-act="close">Cancel</button></div>`, {
      me: () => { closeSheet(); if (!S.marksReady) return toast("Still loading. Try again in a moment."); for (const it of its) S.marks.gone[keyOf(it)] = Date.now(); saveMarks(); done(); },
      all: async () => { closeSheet(); done(); for (const it of its) await unsend(peer, it.id); },
    });
  }
});

// ---------------- forward ----------------
function forwardPage(from, items) {
  items = items.filter(it => it.body?.t !== "call"); if (!items.length) return toast("Calls can't be forwarded.");
  const picked = new Set(), space = S.vaultOpen;
  const ids = [...S.pairs.keys()].filter(canSee).concat(space ? [...S.pairs.keys()].filter(id => !isHid(id)) : []);
  const last = id => S.chats.get(id)?.items.at(-1)?.ts || 0; ids.sort((a, b) => last(b) - last(a));
  const what = items.length > 1 ? `${items.length} messages` : glance(items[0].body).replace(/\s+/g, " ").slice(0, 80);
  const rows = q => ids.filter(id => !q || nameOf(id).toLowerCase().includes(q)).map(id => `<button class="pick ${picked.has(id) ? "on" : ""}" type="button" role="checkbox" aria-checked="${picked.has(id)}" data-act="pick" data-id="${esc(id)}"><img class="av" src="${esc(avOf(id))}" alt=""><span>${esc(nameOf(id))}</span><i class="ck">${picked.has(id) ? ico("check") : ""}</i></button>`).join("") || `<p class="muted" style="padding:20px 6px">${q ? "No one by that name." : "No one to forward to yet."}</p>`;
  const names = () => { const n = [...picked].map(nameOf); return n.length < 3 ? n.join(" and ") : `${n.length} chats`; };
  const p = openPage(`<div class="ptop">${pageBack}<h1>Forward to</h1></div>
    <label class="search"><svg class="i"><use href="#i-search"/></svg><input id="fw-q" type="search" placeholder="Search" aria-label="Search people" autocomplete="off"></label>
    <div class="picks" id="fw-list">${rows("")}</div>
    <div class="pfoot"><p><b>${esc(what)}</b><small>Shows as Forwarded in the chat</small></p><button class="btn pri" type="button" data-act="send" disabled>Choose a chat</button></div>`, {
    pick: b => {
      const id = b.dataset.id; if (!picked.delete(id)) { if (picked.size >= 10) return toast("You can forward to 10 chats at a time."); picked.add(id); }
      $("fw-list").innerHTML = rows($("fw-q").value.trim().toLowerCase());
      const s = p.querySelector('[data-act="send"]'); s.disabled = !picked.size; s.textContent = picked.size ? `Send to ${names()}` : "Choose a chat";
    },
    send: () => { const to = [...picked], n = names(); closePage(); busySend(() => forwardAll(from, items, to, n)); },
  });
  p.classList.add("tall");
  $("fw-q").oninput = e => { $("fw-list").innerHTML = rows(e.target.value.trim().toLowerCase()); };
}
async function forwardAll(from, items, to, names) {
  const say = m => { if (S.front) S.lateToast = m; else toast(m); }; let failed = 0;
  if (items.some(it => it.body.f)) toast("Forwarding…");
  if (items.some(it => F.isGone(it))) { items = items.filter(it => !F.isGone(it)); failed++; }
  for (const it of items) {
    let bytes = null;
    // Each chat has its own key, so a photo or voice message is locked again for every person.
    if (it.body.f) { try { bytes = await getFile(from, it.body); } catch { failed++; continue; } }
    for (const peer of to) {
      const p = S.pairs.get(peer); if (!p) { failed++; continue; }
      try {
        let fid = null;
        if (bytes) { fid = rid(); await S.B.files.put(fid, await V.sealBlob(p.key, fid, bytes), { temp: F.isTemp(it.body) }); }
        await send(peer, withTimer(peer, K.forwardBody(it.body, fid)));
      } catch { failed++; }
    }
  }
  say(failed ? "Some messages couldn't be forwarded. Check your connection and try again." : `Forwarded to ${names}`);
}

// ---------------- save to the phone ----------------
async function saveFile(peer, body) {
  let id = "";
  try {
    toast("Saving…"); const bytes = F.isTemp(body) ? await recentFile(peer, body) : await getFile(peer, body);
    const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "");
    const name = body.t === "file" ? F.cleanName(body.n) : body.t === "video" ? `VID_${stamp}.${{ "video/webm": "webm", "video/quicktime": "mov", "video/3gpp": "3gp" }[body.m] || "mp4"}` : `IMG_${stamp}.${{ "image/png": "png", "image/webp": "webp", "image/gif": "gif" }[body.m] || "jpg"}`;
    id = native("saveOpen", name, body.m);
    if (!id) return toast("Saving needs Android 10 or newer.");
    await writeChunks(id, bytes);
    if (native("saveClose", id, true) === false) throw new Error("close");
    toast(body.t === "file" ? "Saved to Downloads" : "Saved to your gallery");
  } catch (e) { console.warn("save", e); if (id) native("saveClose", id, false); toast(`Couldn't save ${{ img: "that photo", video: "that video" }[body.t] || "that file"}. Try again.`); }
}

// ---------------- pages: starred, contact, shared ----------------
function starredPage(peer = null, up = null) {
  const list = Object.entries(S.marks.star).filter(([, s]) => (peer ? s.p === peer : true) && canSee(s.p)).map(([key, s]) => ({ peer: s.p, it: visibleItems(S.chats.get(s.p)).find(i => keyOf(i) === key && !i.del && !i.bad) })).filter(x => x.it).sort((a, b) => b.it.ts - a.it.ts);
  openPage(`<div class="ptop">${pageBack}<h1>Starred</h1></div>
    ${list.length ? `<div class="hits">${list.map(hitHtml).join("")}</div>` : `<div class="empty"><p>Nothing starred yet. Press and hold a message, then tap Star, to find it here later.</p></div>`}`);
  pageUp = up;
}
$("page").addEventListener("click", e => {
  const h = e.target.closest(".hit"); if (h?.dataset.key) return openAt(h.dataset.peer, h.dataset.key);
  if (h?.dataset.later) return laterMenu(h.dataset.later);
  const av = e.target.closest(".av.xl"); if (av && S.faces.has(S.open)) return openViewer(av);
  mediaTap(e);
});
const LINK = /https:\/\/[^\s<]+[^\s<.,;:!?)'"&]/g;
function shared(peer) {
  const its = visibleItems(S.chats.get(peer)).filter(it => !it.del && !it.bad).reverse();
  return { photos: its.filter(it => it.body?.t === "img" || it.body?.t === "video"), files: its.filter(it => it.body?.t === "file"), voice: its.filter(it => it.body?.t === "voice"), links: its.flatMap(it => (String((isText(it) ? it.body.x : it.body?.c) || "").match(LINK) || []).map(u => ({ it, u }))) };
}
const thumb = (peer, b) => (b.t === "video" ? videoHtml(peer, b) : photoUrls.has(b.f) ? `<img class="ph-img" alt="Photo" data-id="${esc(b.f)}" src="${photoUrls.get(b.f)}">` : `<button class="ph" type="button" aria-label="Photo" data-peer="${esc(peer)}" data-photo="${esc(b.f)}" data-mime="${esc(b.m)}"></button>`);
const watchThumbs = () => { for (const b of $("page").querySelectorAll(".ph")) photoWatch.observe(b); };
function contactPage(peer) {
  const sh = shared(peer), n = sh.photos.length + sh.files.length + sh.voice.length + sh.links.length, muted = K.isMuted(S.marks, peer), c = S.chats.get(peer), again = () => { if (S.pairs.has(peer) && S.open === peer) contactPage(peer); };
  const row = (act, icon, t, v, red) => `<button class="set-row ${red ? "red" : ""}" type="button" data-act="${act}">${ico(icon)}<span>${t}</span><small>${v}</small></button>`;
  openPage(`<div class="ptop">${pageBack}</div>
    <div class="ct"><img class="av xl" src="${esc(avOf(peer))}" alt=""><h1 class="ct-name">${esc(nameOf(peer))}</h1><p class="muted">${esc(S.online.has(peer) ? "Online" : lastSeen(peer) || S.contacts.c[peer]?.e || "End-to-end encrypted")}</p></div>
    <div class="quick"><button type="button" data-act="find">${ico("search")}Search</button><button type="button" data-act="mute">${ico("mute")}${muted ? "Unmute" : "Mute"}</button><button type="button" data-act="starred">${ico("star")}Starred</button></div>
    <div class="set-group"><button class="set-row" type="button" data-act="media">${ico("img")}<span>Photos, files and links</span><small>${n || "None"}</small></button>
      ${sh.photos.length ? `<div class="strip grid">${sh.photos.slice(0, 4).map(it => thumb(peer, it.body)).join("")}</div>` : ""}</div>
    <div class="set-group">${row("ttl", "timer", "Disappearing messages", esc(ttlName(c?.ttl || 0)))}${row("verify", "shield", "Security code", isVerified(peer) ? "Verified" : "Not verified")}${row("clear", "broom", "Clear chat", "")}${row("block", "x", `Block ${esc(nameOf(peer))}`, "", true)}</div>`, {
    find: () => { closePage(); openFind(); },
    mute: () => { if (muted) { mark("mute", peer, null); again(); } else muteSheet(peer, again); },
    starred: () => starredPage(peer, again),
    media: () => mediaPage(peer, "photos", again),
    ttl: () => { closePage(); ttlSheet(peer); }, verify: () => { closePage(); verifySheet(peer); },
    clear: () => clearSheet(peer, closePage), block: () => { closePage(); blockSheet(peer); },
  });
  watchThumbs();
}
function mediaPage(peer, tab = "photos", up = null) {
  const sh = shared(peer), months = new Map(), label = ts => new Date(ts).toLocaleDateString([], { month: "long", year: "numeric" });
  for (const it of sh.photos) { const k = label(it.ts); months.set(k, [...(months.get(k) || []), it]); }
  const none = t => `<div class="empty"><p>${t}</p></div>`;
  const body = tab === "photos" ? [...months].map(([m, its]) => `<h2 class="hd">${esc(m)}</h2><div class="grid">${its.map(it => thumb(peer, it.body)).join("")}</div>`).join("") || none("Photos and videos you share here will show up in this list.")
    : tab === "files" ? sh.files.map(it => `<div class="lrow">${fileHtml(peer, it)}<small>${it.from === S.me ? "You" : esc(nameOf(peer))}, ${esc(fmtList(it.ts))}</small></div>`).join("") || none("No files yet.")
    : tab === "voice" ? sh.voice.map(it => `<div class="lrow">${voiceHtml(peer, it.body)}<small>${it.from === S.me ? "You" : esc(nameOf(peer))}, ${esc(fmtList(it.ts))}</small></div>`).join("") || none("No voice messages yet.")
    : sh.links.map(({ it, u }) => `<div class="lrow">${linkify(u)}<small>${it.from === S.me ? "You" : esc(nameOf(peer))}, ${esc(fmtList(it.ts))}</small></div>`).join("") || none("No links yet.");
  openPage(`<div class="ptop">${pageBack}<h1>Shared</h1></div>
    <div class="tabs" role="tablist">${[["photos", "Photos"], ["files", "Files"], ["voice", "Voice"], ["links", "Links"]].map(([k, t]) => `<button role="tab" type="button" aria-selected="${k === tab}" data-act="tab" data-tab="${k}">${t}</button>`).join("")}</div>${body}`, {
    tab: b => mediaPage(peer, b.dataset.tab, up),
  });
  pageUp = up; watchThumbs(); drawPlay();
}

// ---------------- scheduled messages ----------------
// The message is encrypted now and left with the server, which sends it at the chosen time even if this
// phone is off. The server knows who it's for and when, never what it says.
async function openLater() {
  const next = new Map();
  for (const d of S.laterRaw) {
    const p = S.pairs.get(d.to), old = S.later.get(d.id);
    if (old && old.iv === d.rec?.iv && !old.bad) { next.set(d.id, old); continue; }
    let body = null; if (p && d.rec) try { body = await V.openMsg(p.key, { from: S.me, tag: d.tag, id: d.id, ts: d.at }, d.rec); } catch {}
    next.set(d.id, { id: d.id, to: d.to, at: d.at, iv: d.rec?.iv, body: body || {}, bad: !body });
  }
  S.later = next; render(); if ($("page").querySelector("[data-later-page]")) scheduledPage();
}
const laterList = (all = false) => [...S.later.values()].filter(x => all || canSee(x.to) || x.to === S.open).sort((a, b) => a.at - b.at);
const sealLater = async (p, id, at, body) => ({ at, tag: p.out, rec: { id, ts: at, ...(await V.sealMsg(p.key, { from: S.me, tag: p.out, id, ts: at }, body)) } });
async function schedule(peer, body, at) {
  const p = S.pairs.get(peer); if (!p) return false;
  if (L.tooSoon(at)) { toast("Pick a time at least a minute from now."); return false; }
  const id = rid();
  ensureKnock(peer);
  try { await S.B.later.put(id, { uid: S.me, to: peer, ...(await sealLater(p, id, at, body)) }); }
  catch (e) { console.warn("schedule", e); toast("Couldn't schedule it. Check your connection and try again.", 4000); return false; }
  return true;
}
const GONE = "That message has already been sent.";
async function changeLater(id, { x, at }) {
  const w = S.later.get(id), p = w && S.pairs.get(w.to); if (!w) return toast(GONE); if (!p || w.bad) return;
  const when = at || w.at; if (L.tooSoon(when)) return toast(at ? "Pick a time at least a minute from now." : "It's about to be sent, so it can't be changed.");
  try { if (!(await S.B.later.change(id, await sealLater(p, id, when, x === undefined ? w.body : { ...w.body, x })))) return toast(GONE); toast(at ? `Now set for ${L.whenText(at)}` : "Message changed"); }
  catch { toast("Couldn't change it. Check your connection and try again."); }
}
function laterSheet(peer) {
  const x = $("draft").value.trim(); if (!x || S.edit) return;
  const body = { t: "text", x: x.slice(0, 4000) }, ttl = S.chats.get(peer)?.ttl;
  if (S.reply) body.r = { id: S.reply.id, w: S.reply.from, x: S.reply.x.slice(0, 120) };
  if (ttl) body.e = ttl;
  let busy = false;
  const go = async at => {
    if (busy) return; busy = true;
    if (await schedule(peer, body, at)) { if (S.open === peer) { $("draft").value = ""; S.reply = null; autosize(); updateSend(); } S.drafts.delete(peer); S.forceBottom = true; closeSheet(); closePage(); toast(`Scheduled for ${L.whenText(at)}`); render(); }
    busy = false;
  };
  openSheet(`<h2>Send it later</h2><p class="later-x">${esc(x.slice(0, 160))}${x.length > 160 ? "…" : ""}</p>
    <div class="acts-list">${L.quickPicks().map(p => `<button class="act" data-act="at" data-t="${p.at}">${ico("clock")}<span>${p.label}</span><small>${esc(p.label === "Tonight" ? L.timeText(p.at) : L.whenText(p.at).replace(/^Tomorrow, /, ""))}</small></button>`).join("")}
    <button class="act" data-act="cal">${ico("cal")}<span>Pick a date and time</span>${ico("chev")}</button></div>`, {
    at: b => go(Number(b.dataset.t)), cal: () => { closeSheet(); pickTime(null, "Schedule for", go); },
  });
}
function pickTime(start, verb, done) {
  const now = Date.now(), d0 = new Date(start || L.quickPicks()[0].at);
  const sel = { y: d0.getFullYear(), mo: d0.getMonth(), d: d0.getDate(), t: { h: d0.getHours(), m: Math.floor(d0.getMinutes() / 5) * 5 } }; let vy = sel.y, vm = sel.mo;
  const at = () => new Date(sel.y, sel.mo, sel.d, sel.t.h, sel.t.m).getTime();
  const two = n => String(n).padStart(2, "0"), h12 = h => h % 12 || 12;
  const draw = () => {
    const t0 = new Date(); t0.setHours(0, 0, 0, 0); const first = vy === t0.getFullYear() && vm === t0.getMonth(), far = new Date(vy, vm + 1, 1).getTime() > now + L.MAX_AHEAD;
    const wheel = (part, name, f) => `<div class="wheel" role="group" aria-label="${name}"><button type="button" data-act="step" data-p="${part}" data-by="-1" aria-label="${name} earlier">${f(L.stepTime(sel.t, part, -1))}</button><b>${f(sel.t)}</b><button type="button" data-act="step" data-p="${part}" data-by="1" aria-label="${name} later">${f(L.stepTime(sel.t, part, 1))}</button></div>`;
    const bad = L.tooSoon(at()) || at() > now + L.MAX_AHEAD;
    const p = openPage(`<div class="ptop">${pageBack}<h1>Pick a date and time</h1></div>
      <div class="cal"><div class="cal-h"><b>${esc(new Date(vy, vm, 1).toLocaleDateString([], { month: "long", year: "numeric" }))}</b><button class="ibtn" type="button" data-act="prev" aria-label="Previous month" ${first ? "disabled" : ""}>${ico("back")}</button><button class="ibtn" type="button" data-act="next" aria-label="Next month" ${far ? "disabled" : ""}>${ico("chev")}</button></div>
        <div class="cal-g">${["M", "T", "W", "T", "F", "S", "S"].map(x => `<span>${x}</span>`).join("")}${L.monthGrid(vy, vm).map(d => { if (!d) return "<span></span>"; const t = new Date(vy, vm, d).getTime(), on = vy === sel.y && vm === sel.mo && d === sel.d; return `<button type="button" data-act="day" data-d="${d}" class="${on ? "on" : ""} ${t === t0.getTime() ? "today" : ""}" ${t < t0.getTime() || t > now + L.MAX_AHEAD ? "disabled" : ""} aria-pressed="${on}">${d}</button>`; }).join("")}</div></div>
      <div class="time">${wheel("h", "Hour", t => h12(t.h))}<i>:</i>${wheel("m", "Minutes", t => two(t.m))}<div class="ampm">${["AM", "PM"].map((x, i) => `<button type="button" data-act="half" data-h="${i}" aria-pressed="${(sel.t.h >= 12) === !!i}">${x}</button>`).join("")}</div></div>
      <p class="muted small">Uses this phone's time. It's sent within about a minute of the time you pick.</p>
      <button class="btn ink" type="button" data-act="ok" ${bad ? "disabled" : ""}>${bad ? "That time has passed" : `${verb} ${esc(L.whenText(at()))}`}</button>`, {
      prev: () => { vm--; if (vm < 0) { vm = 11; vy--; } draw(); }, next: () => { vm++; if (vm > 11) { vm = 0; vy++; } draw(); },
      day: b => { sel.y = vy; sel.mo = vm; sel.d = Number(b.dataset.d); draw(); },
      step: b => { sel.t = L.stepTime(sel.t, b.dataset.p, Number(b.dataset.by)); draw(); },
      half: b => { sel.t = { h: (sel.t.h % 12) + (Number(b.dataset.h) ? 12 : 0), m: sel.t.m }; draw(); },
      ok: b => { b.disabled = true; Promise.resolve(done(at())).then(() => { if (p.contains(b)) b.disabled = false; }); },
    });
  };
  draw();
}
function laterMenu(id) {
  const w = S.later.get(id); if (!w) return toast(GONE);
  const again = () => { if ($("page").querySelector("[data-later-page]")) scheduledPage(); };
  openSheet(`<h2>Sends ${esc(L.whenText(w.at).replace(/^To/, "to"))}</h2><p class="muted">${w.bad ? `This can't be opened any more, because a security code changed. Delete it and write it again.` : `${esc(nameOf(w.to))} won't know it was scheduled.`}</p>
    <div class="acts-list" style="margin-top:8px">${w.bad ? "" : `<button class="act" data-act="now">${ico("send")}<span>Send now</span></button>
      <button class="act" data-act="time">${ico("clock")}<span>Change the time</span></button>
      <button class="act" data-act="edit">${ico("edit")}<span>Edit message</span></button>`}
      <button class="act red" data-act="del">${ico("trash")}<span>Delete<small>It won't be sent</small></span></button></div>`, {
    now: async () => {
      closeSheet();
      try { if (!(await S.B.later.take(id))) return toast(GONE); } catch { return toast("Couldn't send it. Check your connection and try again."); }
      S.forceBottom = true; send(w.to, w.body);
    },
    time: () => { closeSheet(); pickTime(w.at, "Change to", async at => { if (L.tooSoon(at)) return toast("Pick a time at least a minute from now."); await changeLater(id, { at }); closePage(); }); },
    edit: () => { closeSheet(); closePage(); if (S.open !== w.to) openChat(w.to); startEdit({ later: id, x: w.body.x || "" }); },
    del: async () => { closeSheet(); try { toast((await S.B.later.take(id)) ? "Deleted. It won't be sent." : GONE); } catch { toast("Couldn't delete it. Check your connection and try again."); } again(); },
  });
}
function scheduledPage() {
  const days = new Map(); for (const w of laterList()) { const k = L.dayText(w.at); days.set(k, [...(days.get(k) || []), w]); }
  openPage(`<div class="ptop" data-later-page>${pageBack}<h1>Scheduled</h1></div>
    ${[...days].map(([d, ws]) => `<h2 class="hd">${esc(d)}</h2><div class="hits">${ws.map(w => `<button class="hit" type="button" data-later="${esc(w.id)}"><img class="av sm" src="${esc(avOf(w.to))}" alt=""><span><span class="ht"><b>${esc(nameOf(w.to))}</b><small>${esc(L.timeText(w.at))}</small></span><span class="hx">${w.bad ? "Can't be opened any more" : esc(bodyText(w.body))}</span></span></button>`).join("")}</div>`).join("") || `<div class="empty"><p>Nothing waiting. Type a message, then press and hold Send to choose when it goes.</p></div>`}
    ${days.size ? `<p class="muted small" style="text-align:center">These send on time even if your phone is off.</p>` : ""}`);
}
{ // Press and hold Send to schedule.
  const b = $("send"); let t = 0, held = false;
  b.addEventListener("pointerdown", () => { held = false; clearTimeout(t); if (S.edit) return; t = setTimeout(() => { held = true; navigator.vibrate?.(12); if (S.open) laterSheet(S.open); }, 500); });
  for (const ev of ["pointerup", "pointerleave", "pointercancel"]) b.addEventListener(ev, () => clearTimeout(t));
  b.addEventListener("click", e => { if (held) { held = false; e.preventDefault(); } });
  b.addEventListener("contextmenu", e => e.preventDefault());
}

// ---------------- profiles ----------------
// Every extra profile is an account of its own, with its own keys, contacts and chats. The app makes up its
// sign-in and passcode. They stay on this phone, and in an encrypted copy that only the profile
// that created it can open, so a new phone gets them back.

const myName = () => S.names[S.me]?.name || S.account?.name || "You";
let sending = 0; // photos and voice messages still being sent
async function busySend(fn) { sending++; try { return await fn(); } finally { sending--; } }

async function switchTo(id) {
  for (let i = 0; i < 40 && sending; i++) await sleep(250); // let a photo finish first
  if (S.entered) goOffline();
  if (S.call) { S.call.eng.end(); await sleep(400); }
  await sleep(60);
  D.setLast(id); D.setGo(id); location.reload();
}

function openPage(html, acts = {}) {
  hidDrawn();
  const p = $("page"); p.innerHTML = `<div class="col">${html}</div>`; p._acts = acts;
  // Pages opened inside hidden chats look the same and close when they lock.
  S.pageVault = !!S.vaultOpen; p.classList.toggle("vault-mode", S.pageVault); p.classList.remove("tall");
  p.hidden = false; p.scrollTop = 0;
  setTimeout(() => p.querySelector("[autofocus]")?.focus(), 60);
  return p;
}
let pageUp = null; // where Back goes from a page opened on top of another
function pageGoBack() { const f = pageUp; pageUp = null; f ? f() : closePage(); }
function closePage() { pageUp = null; $("page").hidden = true; $("page").innerHTML = ""; $("page")._acts = {}; hidDrawn(); }
function hidDrawn() { if (S.drawHid) { S.drawHid = false; if (!S.front) applySecure(); } } // the hidden-chats shape is no longer on screen
$("page").addEventListener("click", e => {
  const b = e.target.closest("[data-act]"); if (!b) return;
  if (b.dataset.act === "back") return pageGoBack();
  $("page")._acts?.[b.dataset.act]?.(b);
});
const pageBack = `<button class="ibtn back" type="button" data-act="back" aria-label="Back">${ico("back")}</button>`;

// ---------------- calls ----------------
// The sound goes straight from phone to phone. What the phones need to find each other is sealed with the
// chat's own key and left as one note in the caller's or answerer's outbox (call.js says what's in it).
const ICE = [{ urls: "stun:stun.cloudflare.com:3478" }];
// Some networks don't let two phones reach each other. The server then gives a pass for a relay, which only
// passes on the sealed sound and picture. Asked for when a call starts; a call goes ahead without it if it's slow.
// tight: most of the month's relay data is used, so it's kept for voices.
const relay = { at: 0, ice: [], tight: false, asking: null };
function askRelay() {
  const age = Date.now() - relay.at, have = relay.ice.length && age < 12 * 3600e3;
  if (have && age < 3600e3) return Promise.resolve(relay.ice);
  relay.asking ||= (async () => {
    const r = await fetch(CONFIG.notifyUrl, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + await S.B.auth.idToken() }, body: '{"relay":true}' });
    const d = r.ok ? await r.json() : null;
    if (Array.isArray(d?.ice)) { relay.ice = d.ice; relay.tight = !!d.tight; relay.at = Date.now(); }
    return relay.ice;
  })().catch(() => relay.ice).finally(() => { relay.asking = null; });
  // An older pass still works, so nobody waits for a new one; what's left of the month may have changed.
  return have ? Promise.resolve(relay.ice) : Promise.race([relay.asking, sleep(3000).then(() => relay.ice)]);
}
const findIce = async () => [...ICE, ...(CONFIG.notifyUrl ? await askRelay() : [])];
const callSeen = new Map(), callDone = new Set(), callNote = new Map(); // note last seen / calls that are over / call my note is about
let callDark = false, callOverNow = false, callUi = null, noteQ = Promise.resolve(), postQ = Promise.resolve(), callTs = 0, micWait = null, callTick = 0, ringback = null, camWait = null, callAwake = false, callSecure = false;
// How calls look and ring. "phone", the usual one: like any phone call, under one name the person chose, whoever
// is calling, so it can stay on screen over Sudoku with everything in reach. "puzzle": rings as a puzzle, and
// Sudoku hides the call. With "quiet" and "off" a call that's going on looks like a phone call too.
const ringMode = () => (["puzzle", "quiet", "off"].includes(S.settings.ring) ? S.settings.ring : "phone");
const plain = () => ringMode() !== "puzzle";
const NO_NAME = "Private number";
const shownName = () => String(S.settings.callName || "").trim().slice(0, 40) || NO_NAME;
const callSay = m => toast(m, 2800, true);
// Whether a call shows over Sudoku. In quiet mode one that's still ringing waits for the code.
const onTop = k => plain() && (ringMode() === "phone" || (!!k && k.eng.st !== "in"));
const callAway = () => document.visibilityState !== "visible" || (S.front && !onTop(S.call));
// Someone in a locked hidden chat rings like anyone else, but without a name.
const callPrivate = peer => !S.vaultLoaded || (isHid(peer) && S.vaultOpen !== spaceOf(peer));
const callName = peer => (callPrivate(peer) ? "Private call" : nameOf(peer));

function postCall(peer, body) {
  const p = S.pairs.get(peer); if (!p) return;
  callNote.set(peer, body.c);
  postQ = postQ.then(async () => {
    const ts = callTs = Math.max(Date.now(), callTs + 1);
    const doc = { tag: p.out, k: "c", dev: S.device, ts, r: await V.sealMsg(p.key, { from: S.me, tag: p.out, id: "call", ts }, body) };
    save(P.doc(S.me, `${p.out}_c`), () => doc).catch(() => {});
  }).catch(e => console.warn("call note", e));
}
const openNote = (peer, from, tag, d) => V.openMsg(S.pairs.get(peer).key, { from, tag, id: "call", ts: d.ts }, d.r);
function onCallNote(peer, d) { noteQ = noteQ.then(() => takeNote(peer, d)).catch(() => {}); }
async function takeNote(peer, d) {
  const p = S.pairs.get(peer), was = callSeen.get(peer); if (!p || was?.ts === d.ts) return;
  const b = await openNote(peer, peer, p.inn, d);
  callSeen.set(peer, { c: b.c, ts: d.ts });
  if (S.call?.id === b.c) return S.call.eng.got(b);
  if (b.r !== "a" || b.s !== "ring" || typeof b.c !== "string" || callDone.has(b.c)) return;
  // Turned down on the phone's own call screen while this app was closed: tell the caller now.
  if (native("ringGone", b.c) === "gone") { callDone.add(b.c); return postCall(peer, { c: b.c, r: "b", s: "end", w: "no" }); }
  const mine = answered?.c === b.c; // answered on the phone's own call screen, before the app was ready
  if (mine && answered.no) { answered = null; callDone.add(b.c); return postCall(peer, { c: b.c, r: "b", s: "end", w: "no" }); }
  if (!CA.isLive(d.ts, was?.c === b.c ? was.ts : 0)) return;
  if (!isContact(peer) || ringMode() === "off" || K.isMuted(S.marks, peer) || (S.marks.arch[peer] && !isHid(peer))) return;
  const k = S.call;
  if (!k) return ringIn(peer, b, mine);
  if (k.peer === peer && k.role === "a" && !k.eng.upAt) { // both called at once: one of the two calls goes on
    if (CA.keepsMine(S.me, peer)) return;
    k.eng.leave("swap"); ringIn(peer, b); return answerCall();
  }
  callDone.add(b.c); postCall(peer, { c: b.c, r: "b", s: "end", w: "busy" });
}
// Answered or turned down on my other phone: stop ringing here.
async function ownNote(peer, d) {
  const k = S.call, p = S.pairs.get(peer); if (!k || !p || k.peer !== peer || k.role !== "b" || k.eng.st !== "in" || d.dev === S.device) return;
  const b = await openNote(peer, S.me, p.out, d).catch(() => null);
  if (b?.c === k.id && b.r === "b" && (b.s === "ans" || b.s === "end") && S.call === k) k.eng.leave("else");
}
async function alertCall(peer, kind, id) {
  if (!CONFIG.notifyUrl) return null;
  try {
    const r = await fetch(CONFIG.notifyUrl, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + await S.B.auth.idToken() }, body: JSON.stringify({ to: peer, kind, c: id }) });
    return await r.json();
  } catch { return null; }
}
const getMic = () => navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
// The Android app asks for the permission itself, before the page touches the microphone.
function ensureMic() {
  if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === "undefined") { toast("Calls aren't available on this device."); return Promise.resolve(false); }
  if (native("micState") !== "ask") return Promise.resolve(true);
  startPick(); micAsked = Date.now();
  return new Promise(res => { micWait = res; native("askMic"); });
}
// Phones have one front and usually one back camera.
const getCam = face => navigator.mediaDevices.getUserMedia({ video: { facingMode: face === "environment" ? { exact: face } : face, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } });
function ensureCam() {
  if (native("camState") !== "ask") return Promise.resolve(true);
  startPick(); return new Promise(res => { camWait = res; native("askCam"); });
}
window.veilNoCam = () => callSay("Camera not allowed. You can allow it in your phone's app settings.");
window.veilCam = ok => { endPick(); const r = camWait; camWait = null; if (!ok) callSay("Camera not allowed. You can still talk."); r?.(ok); };
const lessData = () => S.settings.lessData !== false && (navigator.connection?.type === "cellular" || !!navigator.connection?.saveData);
navigator.connection?.addEventListener?.("change", () => S.call?.eng.tune());
// want: this person wants to be seen. The camera itself runs only while the call is on screen: not behind
// Sudoku, not in another app, not while reading messages.
function camSync() {
  const k = S.call; if (!k) return;
  const on = k.want && !k.min && !callAway() && k.eng.st !== "in"; if (on === k.camOn) return;
  k.camOn = on;
  k.eng.setCam(on).then(ok => { if (ok || !on || S.call !== k || !k.camOn) return; k.want = k.camOn = false; callSay("Couldn't start the camera. You can still talk."); drawCall(); });
}
// Video plays aloud, unless a headset is connected or the person chose already.
function goLoud(k) { if (k.loud) return; k.loud = true; k.spk = native("callLoud") !== false; }
function camChanged(k) {
  if (S.call !== k) return;
  if (k.eng.st !== "in" && (k.eng.cam || k.eng.theirCam)) goLoud(k);
  if (k.want && k.eng.relayed && relay.tight) { k.want = false; callSay("Video isn't available on this network right now. You can keep talking."); }
  drawCall();
}
async function toggleCam(k) {
  if (k.want) { k.want = false; return drawCall(); }
  if (k.eng.relayed && relay.tight) return callSay("Video isn't available on this network right now. You can keep talking.");
  if (!(await ensureCam()) || S.call !== k) return;
  k.want = true; drawCall();
}
function newCall(peer, id, role, video = false) {
  const k = { id, peer, role, video, min: false, spk: false, loud: false, keys: null, want: false, camOn: false, them: null, rang: null };
  k.eng = CA.createCall({
    id, role, video, RTC: RTCPeerConnection, ice: findIce, mic: getMic, cam: getCam, lite: lessData, changed: () => camChanged(k),
    post: b => { postCall(peer, b); if (role === "a" && b.s === "ring" && !k.rang) k.rang = alertCall(peer, "ring", id); },
    play: t => { if (t.kind === "video") { k.them = new MediaStream([t]); return drawCall(); } const a = $("call-audio"); a.srcObject = new MediaStream([t]); a.play().catch(() => {}); },
    on: (st, why) => { if (st === "over") return callOver(k, why); toneOn(st === "ringing"); if (st === "up") { native("callUp"); camChanged(k); } drawCall(); },
  });
  S.call = callUi = k; cancelVoice(); stopPlay();
  clearInterval(callTick); callTick = setInterval(callClock, 1000);
  return k;
}
async function startCall(peer, video = false) {
  if (S.call) return toast(S.call.peer === peer ? "You're already calling." : "You're already on a call.");
  if (!S.pairs.has(peer) || !isContact(peer)) return;
  if (!navigator.onLine) return toast("You're offline. Connect to the internet to call.");
  if (!(await ensureMic()) || S.call || S.front) return;
  if (video) { video = await ensureCam(); if (S.call || S.front) return; }
  ensureKnock(peer); stopTyping(); $("draft").blur();
  const k = newCall(peer, rid(), "a", video); native("callStart", false); if (video) { k.want = true; goLoud(k); }
  drawCall(); k.eng.call();
}
function ringIn(peer, b, mine = false) {
  const k = newCall(peer, b.c, "b", !!b.v);
  askRelay(); // ready by the time it's answered
  k.eng.got(b); k.eng.ring();
  if (mine) return answerCall();
  ringNow(); drawCall();
}
// The phone's own call screen was answered while this app was closed, or in the background. It's on screen as
// a call at once, and connects as soon as the caller's note is here. c: the call, to: the account it's for.
let answered = null, answerT = 0;
function answerEnd(no) {
  if (!answered) return;
  clearTimeout(answerT); if (no) { answered.no = true; native("ringNo", answered.c); } else answered = null;
  keepAnswer(null); native("callEnd"); drawCall();
}
const keepAnswer = a => { try { a ? sessionStorage.setItem("veil:ans", JSON.stringify(a)) : sessionStorage.removeItem("veil:ans"); } catch {} };
window.veilAnswer = kept => {
  let a = kept || null; if (!a) { try { a = JSON.parse(native("takeAnswer") || "null"); } catch {} }
  if (!a || typeof a.c !== "string" || typeof a.to !== "string" || Math.abs(Date.now() - a.at) > 90000) return;
  // For another profile on this phone: open that one, still behind Sudoku.
  const who = D.accounts()[a.to];
  if (who !== undefined && who !== PROF && (!who || D.doorOf(who)) && !S.call) { keepAnswer(a); D.setLast(who); return location.reload(); }
  keepAnswer(null);
  if (S.call) return S.call.id === a.c ? answerCall() : undefined;
  if (callDone.has(a.c)) return native("callEnd");
  answered = a; clearTimeout(answerT); answerT = setTimeout(() => answerEnd(false), 25000); drawCall();
};
// While the app is in front it rings itself. Behind Sudoku, or in the background, the phone shows the puzzle alert.
function ringNow() {
  const on = S.call?.eng.st === "in", away = callAway();
  native("ringTone", on && !away && ["phone", "puzzle"].includes(ringMode()));
  // No id: only this alert goes away. Leaving the app while it still rings may start it again.
  if (on && away) native("ring", S.call.id, S.me, S.call.peer); else if (S.call) native("ringStop", "");
}
async function answerCall(seen = false) {
  const k = S.call; if (k?.eng.st !== "in") return;
  if (answered) { answered = null; clearTimeout(answerT); }
  if (!(await ensureMic()) || S.call !== k || k.eng.st !== "in") return;
  const cam = seen && k.video && await ensureCam(); if (S.call !== k || k.eng.st !== "in") return;
  native("ringTone", false); native("ringStop", k.id); native("callStart", false);
  k.want = cam; if (k.video) goLoud(k);
  k.eng.answer(); drawCall();
}
function callOver(k, why) {
  callDone.add(k.id); toneOn(false);
  if (S.call === k) S.call = null;
  native("ringTone", false); native("ringStop", k.id); native("callEnd"); clearInterval(callTick);
  $("call-audio").srcObject = null; k.them = null;
  if (k.role === "b" && why === "no") native("ringNo", k.id);
  if (k.role === "b" && ringMode() === "phone") {
    native("ringHush", k.peer); // the caller's note about this call comes next, and isn't a new message
    if (why === "miss" && (S.front || document.visibilityState !== "visible")) native("ringMissed", k.id, S.me);
  }
  setTimeout(() => { const p = S.pairs.get(k.peer); if (p && callNote.get(k.peer) === k.id) { callNote.delete(k.peer); save(P.doc(S.me, `${p.out}_c`), () => null).catch(() => {}); } }, 20000);
  const secs = k.eng.secs();
  if (why === "mic") toast("Couldn't start the microphone. Try again.");
  if (k.role === "a" && why !== "swap" && why !== "mic") {
    if (!secs) k.rang?.then(r => { if (r?.ring) alertCall(k.peer, "stop", k.id); });
    send(k.peer, withTimer(k.peer, CA.record(k.id, why, secs, k.eng.wasVideo)));
  }
  // Say how it ended for a moment, unless it never got past ringing here.
  const told = why === "swap" || why === "mic" || why === "else" || (k.role === "b" && !secs && why !== "fail");
  k.done = { end: "Call ended", miss: "No answer", no: "Declined", busy: "On another call", fail: secs ? "The connection was lost" : "Couldn't connect" }[why] || "Call ended";
  if (told || k.min || (S.front && !plain())) { if (callUi === k) callUi = null; } else setTimeout(() => { if (callUi === k) { callUi = null; drawCall(); } }, 1600);
  drawCall();
}
window.veilCall = what => {
  const k = S.call; if (!k) { if (what !== "mute") answerEnd(true); return; }
  if (what === "mute") return muteCall(k);
  if (what === "no" ? k.eng.st === "in" : k.eng.st !== "in") k.eng.end();
};
const muteCall = k => { k.eng.mute(!k.eng.muted); drawCall(); };
const loudCall = k => { k.loud = true; k.spk = !k.spk; native("callSpeaker", k.spk); drawCall(); };
addEventListener("pagehide", () => { if (S.call && S.call.eng.st !== "in") S.call.eng.end(); }); // still ringing: the phone goes on ringing
// Sudoku came to the front, or went away.
// A phone call covers Sudoku. Typing the code on its keypad is for reading messages, so then it steps aside.
function callFront() {
  const k = S.call;
  if (k && S.front && plain()) { k.min = false; k.keys = null; }
  if (k && !S.front) { k.min = plain() && k.eng.st !== "in"; k.keys = null; }
  ringNow(); drawCall();
}

const callLine = k => (k.done ? k.done : { calling: "Calling", ringing: "Ringing", joining: "Connecting", again: "Reconnecting", in: plain() ? (k.video ? "Incoming video call" : "Incoming call") : k.video ? "Video call" : "Voice call" }[k.eng.st] || CA.clock(k.eng.secs()));
function callClock() {
  const k = callUi; if (!k) return;
  const t = $("call-line"), b = $("cb-time"); if (t) t.textContent = callLine(k); if (b) b.textContent = k.eng.upAt ? CA.clock(k.eng.secs()) : "";
}
function drawCall() {
  camSync();
  queueMicrotask(() => { const dark = !$("call").hidden && (!S.front || callOverNow); if (dark !== callDark) { callDark = dark; native("callBars", dark); } });
  const wait = !callUi && !!answered && !answered.no, look = plain(), over = S.front && (wait || (!!callUi && onTop(callUi)));
  document.body.classList.toggle("overcall", over); $("call").classList.toggle("plain", look);
  if (over !== callOverNow) { callOverNow = over; applySecure(); }
  if (wait) { $("call").hidden = false; $("call-ui").innerHTML = phoneCall(null); $("call-ui")._h = ""; native("callShown"); return; }
  const k = callUi, el = $("call-ui"), bar = $("callbar"), full = !!k && !k.min, vid = full && !k.done && k.eng.st !== "in" && k.keys === null && (k.eng.cam || k.eng.theirCam);
  $("call").hidden = !full; bar.hidden = !k || full || !!k.done; document.body.classList.toggle("oncall", !bar.hidden); document.body.classList.toggle("incall", full);
  $("call").classList.toggle("vid", vid);
  picture($("cv-them"), vid && k.eng.theirCam && k.them); picture($("cv-me"), vid && k.eng.cam && k.eng.preview); $("cv-me").classList.toggle("flip", k?.eng.face === "user");
  if (S.front && !over) callAwake = false; else if (vid !== callAwake) { callAwake = vid; native("keepScreenOn", vid); }
  const sec = full && isHid(k.peer) && (!look || vid); if (sec !== callSecure) { callSecure = sec; applySecure(); }
  if (!k) { el.innerHTML = ""; el._h = ""; return; }
  if (k.eng.st !== "in" && !k.done) native("callState", k.eng.muted, k.eng.upAt || 0);
  const priv = callPrivate(k.peer), name = esc(callName(k.peer)), incoming = k.eng.st === "in";
  if (!bar.hidden) { bar.innerHTML = `${ico("phone")}<span><b>${name}</b><small>${k.eng.upAt ? "Tap to go back to the call" : callLine(k)}</small></span><time id="cb-time">${k.eng.upAt ? CA.clock(k.eng.secs()) : ""}</time>`; return; }
  const cell = (act, icon, t, on, cls = "") => `<button type="button" class="${cls}" data-act="${act}" ${on === null ? "" : `aria-pressed="${on}"`}>${ico(icon)}${t}</button>`;
  const face = priv ? `<span class="cface">${ico("lock")}</span>` : `<img class="cface" src="${esc(avOf(k.peer))}" alt="">`;
  const b = (act, icon, t, on, cls = "") => `<button type="button" class="${cls}" data-act="${act}" aria-label="${t}" ${on === null ? "" : `aria-pressed="${on}"`}>${ico(icon)}</button>`;
  const html = look ? phoneCall(k, vid) : vid ? `<div class="vtop"><button class="ibtn" type="button" data-act="min" aria-label="Back to messages, the call goes on">${ico("dn")}</button><span><b>${name}</b><small id="call-line" role="status"></small></span></div>
    <div class="cwho">${k.eng.theirCam ? "" : face}</div>
    <div class="vbtns">${k.eng.cam ? b("flip", "flip", "Switch camera", null) : b("spk", "spk", "Speaker", k.spk)}${b("cam", "video", k.want ? "Turn your video off" : "Turn your video on", k.want)}${b("mute", "micoff", "Mute", k.eng.muted)}${b("sudoku", "grid", "Show Sudoku", null)}${b("end", "hang", "End call", null, "no")}</div>`
  : `<div class="ctop">${incoming || k.done ? "" : `<button class="ibtn" type="button" data-act="min" aria-label="Back to messages, the call goes on">${ico("dn")}</button>`}<span>${ico("lock")}Encrypted</span></div>
    <div class="cwho">${face}<h1>${name}</h1><p id="call-line" class="${k.eng.upAt ? "up" : ""}" role="status"></p></div>
    ${k.done ? `<div class="cgap"></div>` : incoming ? `<div class="cin"><button type="button" class="no" data-act="end">${ico("hang")}Decline</button><button type="button" class="yes" data-act="answer">${ico(k.video ? "video" : "phone")}Answer</button>${k.video ? `<button type="button" class="say" data-act="voice">${ico("phone")}Answer without video</button>` : ""}${priv ? "" : `<button type="button" class="say" data-act="say">${ico("chat")}Decline with a message</button>`}</div>`
    : `<div class="ccells">${cell("mute", "micoff", "Mute", k.eng.muted)}${cell("spk", "spk", "Speaker", k.spk)}${cell("cam", "video", "Video", k.want)}${cell("msg", "chat", "Message", null)}${cell("sudoku", "grid", "Sudoku", null)}${cell("end", "hang", "End", null, "no")}</div>`}`;
  if (el._h !== html) { el.innerHTML = html; el._h = html; }
  callClock(); if (look && full) native("callShown");
}
// The screen of an ordinary phone call. k is null while the app is still getting ready to answer.
const KEYS = { 2: "ABC", 3: "DEF", 4: "GHI", 5: "JKL", 6: "MNO", 7: "PQRS", 8: "TUV", 9: "WXYZ", 0: "+" };
function phoneCall(k, vid = false) {
  const name = esc(shownName()), face = `<span class="pface" aria-hidden="true">${esc([...shownName()][0].toUpperCase())}</span>`;
  const rb = (act, icon, t, on = null, cls = "") => `<div class="prb"><button type="button" class="${cls}" data-act="${act}" aria-label="${t}" ${on === null ? "" : `aria-pressed="${on}"`}>${ico(icon)}</button><span aria-hidden="true">${t}</span></div>`;
  const vb = (act, icon, t, on = null, cls = "") => `<button type="button" class="${cls}" data-act="${act}" aria-label="${t}" ${on === null ? "" : `aria-pressed="${on}"`}>${ico(icon)}</button>`;
  const end = `<div class="pend">${vb("end", "hang", "End call", null, "no")}${k?.keys != null ? `<button type="button" class="phide" data-act="keys">Hide</button>` : ""}</div>`;
  const line = `<p id="call-line" role="status">${k ? "" : "Connecting"}</p>`, who = `<div class="pwho">${face}<h1>${name}</h1>${line}</div>`;
  if (!k) return `${who}<div class="pgap"></div>${end}`;
  const st = k.eng.st, home = !S.front; // opened from Messages: there's a way back to them, and no code to type
  const back = home && st !== "in" && !k.done ? `<button class="ibtn pback" type="button" data-act="min" aria-label="Back to messages, the call goes on">${ico("dn")}</button>` : "";
  if (k.done) return `${who}<div class="pgap"></div>`;
  if (st === "in") return `${who}<div class="pgap"></div><div class="ppills">${k.video ? `<button type="button" data-act="voice">${ico("phone")}Answer without video</button>` : ""}${home && !callPrivate(k.peer) ? `<button type="button" data-act="say">${ico("chat")}Reply with a text</button>` : ""}</div>
    <div class="pans">${rb("end", "hang", "Decline", null, "no")}${rb("answer", k.video ? "video" : "phone", "Answer", null, "yes")}</div>`;
  if (k.keys !== null) return `<div class="pwho low"><h1>${name}</h1>${line}</div><div class="pnum"><output aria-label="Typed so far">${esc(k.keys)}</output>${k.keys ? `<button class="ibtn" type="button" data-act="key" data-k="del" aria-label="Delete">${ico("back")}</button>` : ""}</div>
    <div class="pkeys">${[..."123456789*0#"].map(d => `<button type="button" data-act="key" data-k="${d}">${d}${KEYS[d] ? `<small aria-hidden="true">${KEYS[d]}</small>` : ""}</button>`).join("")}</div><div class="pgap"></div>${end}`;
  const pad = home ? ["msg", "chat", "Message"] : ["keys", "keys", "Keypad"];
  if (vid) return `<div class="pvtop">${back}<span><h1>${name}</h1>${line}</span></div><div class="pvmid">${k.eng.theirCam ? "" : face}</div>
    <div class="pvb">${k.eng.cam ? vb("flip", "flip", "Switch camera") : vb("spk", "spk", "Speaker", k.spk)}${vb("cam", "video", k.want ? "Turn your video off" : "Turn your video on", k.want)}${vb("mute", "micoff", "Mute", k.eng.muted)}${vb(...pad)}${vb("end", "hang", "End call", null, "no")}</div>`;
  return `${back}${who}<div class="pgap"></div><div class="prow">${rb(...pad)}${rb("mute", "micoff", "Mute", k.eng.muted)}${rb("spk", "spk", "Speaker", k.spk)}${rb("cam", "video", "Video", k.want)}</div>${end}`;
}
// Six digits on the call's keypad are tried as the secret code. Wrong ones do nothing: it's only dialling.
async function callKey(k, d) {
  k.keys = d === "del" ? k.keys.slice(0, -1) : (k.keys + d).slice(0, 24); drawCall();
  if (d === "del" || !S.front || !/^\d{6}$/.test(k.keys)) return;
  const r = await D.check(k.keys); if (!r.startsWith("open") || !S.front) return;
  const id = r.slice(5); return id === PROF ? frontOff() : switchTo(id);
}
function picture(v, s) { s = s || null; v.hidden = !s; if (v.srcObject !== s) { v.srcObject = s; if (s) v.play().catch(() => {}); } }
function callChat(k) { k.min = true; drawCall(); if (!callPrivate(k.peer)) { closePage(); if (!$("sheet").hidden) closeSheet(); openChat(k.peer); } }
$("call").addEventListener("click", e => {
  const b = e.target.closest("[data-act]"), k = S.call; if (b && !k && b.dataset.act === "end") return answerEnd(true);
  if (!b || !k) return;
  ({
    min: () => { k.min = true; drawCall(); }, end: () => k.eng.end(), answer: () => answerCall(true), voice: () => answerCall(false), cam: () => toggleCam(k),
    flip: async () => { if (!(await k.eng.flip()) && S.call === k) callSay("Couldn't switch the camera."); },
    say: () => { k.eng.end(); if (!callPrivate(k.peer)) { closePage(); openChat(k.peer); setTimeout(() => $("draft").focus(), 60); } },
    mute: () => muteCall(k), spk: () => loudCall(k), keys: () => { k.keys = k.keys === null ? "" : null; drawCall(); }, key: () => callKey(k, b.dataset.k),
    msg: () => callChat(k), sudoku: () => { k.min = true; if (coverOn()) frontOn(); drawCall(); },
  })[b.dataset.act]?.();
});
$("callbar").onclick = () => { if (callUi) { callUi.min = false; drawCall(); } };
$("chat-call").onclick = () => S.open && startCall(S.open);
$("chat-video").onclick = () => S.open && startCall(S.open, true);
// The soft beeps the caller hears while the other phone rings.
function toneOn(on) {
  if (!on) { clearInterval(ringback?.t); try { ringback?.c.close(); } catch {} ringback = null; return; }
  if (ringback) return;
  try {
    const c = new AudioContext(), beep = () => { for (const [f, at] of [[523, 0], [659, .22]]) { const o = c.createOscillator(), g = c.createGain(), t = c.currentTime + at; o.frequency.value = f; g.gain.setValueAtTime(.0001, t); g.gain.linearRampToValueAtTime(.05, t + .03); g.gain.exponentialRampToValueAtTime(.0001, t + .5); o.connect(g).connect(c.destination); o.start(t); o.stop(t + .55); } };
    ringback = { c, t: setInterval(beep, 3000) }; beep();
  } catch {}
}
const callHtml = it => { const d = CA.describe(it.body, it.from === S.me); return `<span class="cl${d.missed ? " miss" : ""}"><i>${ico(it.body.v ? "video" : "phone")}</i><span><b>${esc(d.title)}</b><small>${esc(d.line)}</small></span></span>`; };
const callQuiet = it => it.body?.t === "call" && !CA.describe(it.body, false).missed; // nothing new to look at

function callsPage(missed = false) {
  const all = [...S.pairs.keys()].filter(id => !isHid(id) || S.vaultOpen === spaceOf(id)).flatMap(id => visibleItems(S.chats.get(id)).filter(it => !it.del && it.body?.t === "call").map(it => ({ id, it, d: CA.describe(it.body, it.from === S.me) })))
    .filter(x => !missed || x.d.missed).sort((a, b) => b.it.ts - a.it.ts).slice(0, 200);
  const tab = (act, t, on) => `<button type="button" data-act="${act}" aria-pressed="${on}">${t}</button>`;
  openPage(`<div class="ptop" data-calls>${pageBack}<h1>Calls</h1><button class="ibtn" type="button" data-act="set" aria-label="Call settings">${ico("gear")}</button></div>
    <div class="ctabs">${tab("all", "All", !missed)}${tab("missed", "Missed", missed)}</div>
    <div class="crows">${all.map(({ id, it, d }) => `<div class="crow${d.missed ? " miss" : ""}"><button type="button" data-act="open" data-peer="${esc(id)}"><img class="av sm" src="${esc(avOf(id))}" alt=""><span><b>${esc(nameOf(id))}</b><small>${ico(it.from === S.me ? "cout" : "cin")}${esc(d.missed ? "Missed" : d.line)}, ${esc(fmtList(it.ts))}</small></span></button><button class="ibtn" type="button" data-act="call" data-peer="${esc(id)}" data-v="${it.body.v ? 1 : ""}" aria-label="${it.body.v ? "Video call" : "Call"} ${esc(nameOf(id))}">${ico(it.body.v ? "video" : "phone")}</button></div>`).join("") || `<p class="muted" style="text-align:center;padding:40px 10px">${missed ? "No missed calls." : "No calls yet. Open a chat and tap the phone to make one."}</p>`}</div>
    <p class="muted small" style="text-align:center;margin-top:auto">Calls with hidden chats appear only while they're unlocked.</p>`, {
    all: () => callsPage(false), missed: () => callsPage(true), set: callSettings,
    open: b => { closePage(); openChat(b.dataset.peer); }, call: b => { closePage(); startCall(b.dataset.peer, !!b.dataset.v); },
  });
}
function callSettings() {
  const now = ringMode(), lock = native("lockScreenCalls") === "ask", opt = (id, t, s) => `<button class="set-row wi" type="button" role="radio" aria-checked="${now === id}" data-act="ring" data-id="${id}"><span><b>${t}</b><small>${s}</small></span><i class="rad"></i></button>`;
  openPage(`<div class="ptop">${pageBack}<h1>Call settings</h1></div><h2 class="wih">When someone calls</h2>
    <div class="set-group" role="radiogroup" aria-label="When someone calls">${opt("phone", "Regular phone call", "Rings and looks like a normal call")}${now === "phone" ? `<div class="cname"><label for="call-name">Name to show</label><small>Every call shows this name, whoever is calling</small><input id="call-name" type="text" maxlength="40" autocomplete="off" spellcheck="false" placeholder="${NO_NAME}" value="${esc(S.settings.callName || "")}"></div>` : ""}${opt("puzzle", "Puzzle", "Says a timed puzzle is starting")}${opt("quiet", "Quiet reminder", "One short alert, like a message")}${opt("off", "Don't alert me", "You'll see missed calls in Messages")}</div>${now === "phone" && lock ? `<div class="set-group"><button class="set-row wi" type="button" data-act="lock"><span><b>Show calls on the lock screen</b><small>Your phone has this turned off for this app</small></span><svg class="i chev"><use href="#i-chev"/></svg></button></div>` : ""}
    <h2 class="wih">Data</h2><div class="set-group"><button class="set-row wi" type="button" data-act="less" role="switch" aria-checked="${S.settings.lessData !== false}"><span><b>Use less data</b><small>Lower video quality on mobile data</small></span><i class="tog ${S.settings.lessData !== false ? "on" : ""}"></i></button></div>`, {
    less: () => { S.settings.lessData = S.settings.lessData === false; saveSettings(); S.call?.eng.tune(); callSettings(); },
    ring: b => { keepName(); S.settings.ring = b.dataset.id; saveSettings(); syncNative(); callSettings(); },
    lock: () => native("askLockScreenCalls"),
  });
  const inp = $("call-name"), keepName = () => { const v = inp?.value.trim() ?? null; if (v === null || v === (S.settings.callName || "")) return; S.settings.callName = v; saveSettings(); syncNative(); };
  let wait = 0; if (inp) { inp.onchange = keepName; inp.oninput = () => { clearTimeout(wait); wait = setTimeout(keepName, 600); }; }
  pageUp = () => { keepName(); callsPage(); };
}

// ---------------- ways in: hold the logo, or swipe a shape ----------------
function waysPage() {
  const has = D.hasSwipe(PROF), hid = !!S.vault?.sw;
  const hold = (t, s) => `<div class="set-row wi"><span><b>${t}</b><small>${s}</small></span><em>Always on</em></div>`;
  const tog = (on, act, t, s) => `<button class="set-row wi" type="button" data-act="${act}" role="switch" aria-checked="${on}"><span><b>${t}</b><small>${s}</small></span><i class="tog ${on ? "on" : ""}"></i></button>`;
  const change = act => `<button class="set-row wi" type="button" data-act="${act}"><span>Change this swipe</span><svg class="i chev"><use href="#i-chev"/></svg></button>`;
  const pin = then => {
    if (!S.vault?.ver) return setupVault();
    pinPad({ title: "Enter PIN", guard: true, forgot: true, game: gameOn(), check: checkAny, ok: then });
  };
  const draw = () => drawPage(null), drawHid = () => pin(mode => drawPage(mode));
  pageUp = null;
  openPage(`<div class="ptop" data-ways>${pageBack}<h1>Ways in</h1></div>
    <h2 class="wih">Open messages</h2>
    <div class="set-group">${hold("Hold the Sudoku logo", "Then type your 6-digit code")}${tog(has, "sw", "Swipe on Sudoku", "Draw your shape on Sudoku's home page or a puzzle")}${has ? change("draw") : ""}</div>
    <h2 class="wih">Open hidden chats</h2>
    <div class="set-group">${hold("Hold the Messages logo", "Then type your 4-digit PIN")}${tog(hid, "swHid", "Swipe across your chats", "Draw your shape on the chat list")}${hid ? change("drawHid") : ""}</div>
    <h2 class="wih">Back to Sudoku</h2>
    <div class="set-group">${hold("Swipe down", "One quick swipe from the top bar")}</div>
    <p class="muted small">Forgot a swipe? Hold the logo to get in, then draw a new one here.</p>`, {
    draw, drawHid,
    sw: () => { if (!has) return draw(); D.dropSwipe(PROF); waysPage(); toast("Swipe turned off"); },
    swHid: () => (hid ? pin(async mode => {
      // Turned off with the decoy PIN, this looks the same but only the decoy space loses its swipe.
      const old = S.vault;
      S.vault = { ...old, sw: false, ...(await withSwipes({ decoy: W.filler(), ...(mode === "decoy" ? {} : { real: W.filler() }) })) };
      try { await save(P.vault(), () => ({ ...S.vault })); } catch { S.vault = old; return toast("Couldn't save. Try again."); }
      if (document.querySelector("#page [data-ways]")) waysPage(); toast("Swipe turned off");
    }) : drawHid()),
  });
}
// mode: null for the swipe on the board, otherwise the hidden space ("real" or "decoy") the PIN opened.
function drawPage(mode) {
  const hid = mode !== null, up = () => waysPage(), HINT = "Go through at least 5 boxes without lifting your finger.";
  let first = null, cur = null, busy = false;
  openPage(`${pageBack}<h1 id="dr-title"></h1><p class="muted" id="dr-sub"></p>
    <div class="dgrid" id="dr-grid" role="img" aria-label="Drawing area with nine boxes">${"<i></i>".repeat(9)}<svg aria-hidden="true"></svg></div>
    <p class="dmsg" id="dr-msg" role="status"></p>
    <div class="dbtns"><button class="btn ghost" type="button" data-act="clear" id="dr-clear"></button><button class="btn ink" type="button" data-act="next" id="dr-next">Next</button></div>`, {
    clear: () => { if (busy) return; if (first && !cur) first = null; reset(); },
    next: () => { if (busy || !cur) return; first = cur; reset(); },
  });
  pageUp = up;
  if (hid) { S.drawHid = true; applySecure(); }
  const grid = $("dr-grid");
  const say = (t, bad) => { const m = $("dr-msg"); m.textContent = t; m.classList.toggle("bad", !!bad); };
  const paint = (pts, r) => {
    const s = pts ? W.read(pts, r, .44) : "";
    grid.querySelectorAll("i").forEach((b, i) => b.classList.toggle("on", s.includes(i + 1)));
    const xy = pts ? pts.map(([x, y]) => [((x - r.x) / r.w * 100).toFixed(1), ((y - r.y) / r.h * 100).toFixed(1)]) : [], a = xy[0], z = xy[xy.length - 1];
    grid.querySelector("svg").outerHTML = `<svg viewBox="0 0 100 100" aria-hidden="true">${a ? `<path d="M${xy.map(p => p.join(" ")).join("L")}" fill="none" stroke="#E23B26" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/><circle cx="${a[0]}" cy="${a[1]}" r="3.2" fill="var(--bg)" stroke="#E23B26" stroke-width="1.5"/><circle cx="${z[0]}" cy="${z[1]}" r="7.500" fill="#E23B26" fill-opacity=".22"/><circle cx="${z[0]}" cy="${z[1]}" r="4" fill="#E23B26"/>` : ""}</svg>`;
  };
  const btns = () => {
    $("dr-next").hidden = !!first || !cur; $("dr-clear").hidden = !first && !cur && !$("dr-msg").textContent;
    $("dr-clear").textContent = first ? "Start over" : cur ? "Clear" : "Clear and try again";
  };
  const reset = () => {
    cur = null; paint(null); say("");
    $("dr-title").textContent = first ? "Draw it again" : hid ? "Swipe for hidden chats" : "Draw your swipe";
    $("dr-sub").textContent = first ? "Draw the same shape once more to save it." : hid ? "Start by moving left or right, so it isn't mistaken for scrolling. Use a different shape from your first one." : HINT + " A letter or a symbol is easy to remember.";
    btns();
  };
  const bad = t => { cur = null; say(t, true); btns(); };
  const EASY = "Too easy to guess. Add another turn, or pick a different shape.";
  follow(grid, () => (busy ? null : grid), async (pts, r) => {
    if (!grid.isConnected) return;
    const s = W.read(pts, r, .44), shape = W.path(pts);
    if (!s) return reset();
    if (first) {
      if (!W.isTry(pts, r) || !W.same(shape, first)) return bad("That didn't match. Try again.");
      busy = true; const ok = await keep(first + shape); busy = false;
      if (!grid.isConnected) return;
      if (!ok) { first = null; reset(); return bad("Couldn't save. Try again."); }
      waysPage(); return toast("Swipe saved");
    }
    const p = W.trouble(pts, r);
    if (p) return bad(p === "short" ? HINT : p === "span" ? "Reach the top, bottom, left and right boxes." : EASY);
    if (hid && !W.sideways(s)) return bad("Start by moving left or right.");
    // A shape that opens another profile, or the other hidden space, gets the same answer as an easy one.
    let taken = false;
    if (hid) { busy = true; taken = W.close(shape, (await hidSwipes())[mode === "decoy" ? "real" : "decoy"]); busy = false; if (!grid.isConnected) return; }
    else taken = D.swipeTaken(shape, PROF);
    if (hid && D.isSwipe(shape, PROF)) return bad("Use a different shape from the one that opens messages.");
    if (taken) return bad(EASY);
    const n = W.boxes(s); cur = shape; say(`${n} boxes. Next, you draw it once more.`); btns();
  }, (pts, r) => { if (!cur) say(""); paint(pts, r); });
  const keep = async s => {
    if (!hid) return D.setSwipe(s, PROF);
    const old = S.vault; if (!old?.ver) return false;
    S.vault = { ...old, ...(await withSwipes({ [mode]: s })), sw: true };
    try { await save(P.vault(), () => ({ ...S.vault })); swpSet([]); return true; } catch { S.vault = old; return false; }
  };
  reset();
}

function profilePage() {
  const next = () => {
    const n = $("pf-name").value.trim().replace(/\s+/g, " ");
    if (!n) { $("pf-err").textContent = "Add a name."; return shake("pf-name"); }
    closePage(); showSetCode("profile", n);
  };
  openPage(`${pageBack}
    <svg class="tiles" viewBox="0 0 150 112" aria-hidden="true"><rect x="62" y="4" width="80" height="80" rx="20" fill="var(--accent)"/><path d="M88.700 18v52M115.300 18v52M76 30.700h52M76 57.300h52" stroke="#F6F5F4" stroke-width="2.600" stroke-linecap="round" fill="none"/><rect x="6" y="26" width="80" height="80" rx="20" fill="var(--ink)" stroke="var(--bg)" stroke-width="5"/><path d="M32.700 40v52M59.300 40v52M20 52.700h52M20 79.300h52" stroke="var(--bg)" stroke-width="2.600" stroke-linecap="round" fill="none"/><rect x="60.500" y="41" width="10.500" height="10.500" rx="2.500" fill="var(--accent)"/></svg>
    <h1>Create another profile</h1>
    <p class="muted">It has its own name, contacts and chats, and opens with its own 6-digit code. No second email needed.</p>
    <div><label class="lbl" for="pf-name">Name people will see</label><input class="field" id="pf-name" maxlength="40" autocomplete="off" autofocus><p class="err" id="pf-err" role="alert"></p></div>
    <p class="muted small">Your contacts here won't be told about it, and its contacts won't be told about this profile.</p>
    <button class="btn ink" type="button" data-act="next">Choose its code</button>`, { next });
  $("pf-name").oninput = () => { $("pf-err").textContent = ""; };
  $("pf-name").onkeydown = e => { if (e.key === "Enter") next(); };
}

const secret = n => V.b64e(V.rand(n)).replace(/[^A-Za-z0-9]/g, "x");
async function createProfile(name, code) {
  const id = secret(9).toLowerCase(), cred = {
    id, email: `p${secret(15).toLowerCase()}@profiles.${CONFIG.firebase.projectId}.firebaseapp.com`,
    pass: secret(24), phrase: secret(24), owner: S.me,
  };
  $("sc-msg").textContent = ""; $("sc-title").textContent = `Creating ${name}…`;
  let B2 = null, made = false;
  try {
    B2 = makeBackend(id);
    await B2.auth.signUp(name, cred.email, cred.pass, true); made = true;
    await B2.people.set(name);
    await idb.set("prof:" + id, cred);
    if (!(await D.setCode(code, id))) throw new Error("code");
    await syncMore(cred); // without this copy a new phone couldn't get it back
  } catch (e) {
    console.error(e);
    D.dropDoor(id); await idb.del("prof:" + id);
    if (made) B2.auth.remove(cred.email, cred.pass).catch(() => {});
    SC.busy = false; $("setcode").hidden = true;
    return toast("Couldn't create the profile. Check your connection and try again.", 4500);
  }
  SC.busy = false;
  // If the person left meanwhile, Sudoku stays on screen and the new code opens the profile later.
  if (S.front) { $("setcode").hidden = true; return; }
  switchTo(id);
}

// Keeps the encrypted list of the profiles made from this one up to date, and restores any this phone lacks.
async function syncMore(add = null) {
  const snap = await fresh(S.db.doc(P.more()));
  let list = [];
  try { list = snap.exists ? (await V.openSet(S.keys.acctKey, snap.data().set)).map(x => JSON.parse(x)) : []; } catch { list = []; } // unreadable after a key reset
  const was = JSON.stringify(list), all = new Map();
  for (const c of list) if (c?.id && !D.isGone(c.id)) all.set(c.id, c);
  for (const c of all.values()) if (!D.doorOf(c.id) && c.door?.hash) {
    const { door, ...cred } = c;
    await idb.set("prof:" + c.id, { ...cred, owner: S.me }); D.putDoor(c.id, door);
  }
  for (const id of D.doorIds()) {
    const c = add?.id === id ? add : await idb.get("prof:" + id);
    if (c?.owner === S.me) all.set(id, { id, email: c.email, pass: c.pass, phrase: c.phrase, owner: S.me, door: D.doorOf(id) });
  }
  const now = [...all.values()];
  if (JSON.stringify(now) === was) return;
  const set = await V.sealSet(S.keys.acctKey, now.map(c => JSON.stringify(c)));
  await save(P.more(), () => ({ v: 1, set }));
}

async function signInProfile() {
  const c = S.prof;
  if (!c) return forgetProfile();
  authBusy = true;
  try { await S.B.auth.signIn(c.email, c.pass); authBusy = false; onAuth(S.B.auth.current()); }
  catch (e) {
    authBusy = false;
    if (/invalid-credential|user-not-found|user-disabled|wrong-password|invalid-login/.test(e?.code || "")) return forgetProfile(); // deleted from another phone
    gate("Couldn't reach your messages", "Check your internet connection, then reopen the app.");
  }
}
async function openProfileKeys() {
  const c = S.prof;
  if (!S.backup) {
    if (!c) return gate("Couldn't open this profile", "Its keys aren't on this phone.");
    return createIdentity(c.phrase).catch(e => { console.error(e); gate("Couldn't reach your messages", "Check your internet connection, then reopen the app."); });
  }
  const k = await idb.get("id:" + S.me);
  if (k && k.privateKey && k.acctKey && k.fp === S.backup.pubFp) { S.keys = { privateKey: k.privateKey, acctKey: k.acctKey, pub: k.pub }; return enter(); }
  try { S.keys = await V.loadIdentity(await V.openBackup(S.backup, c.phrase)); await publishProfile(); await rememberKeys(); }
  catch (e) { console.error(e); return gate("Couldn't open this profile", "Its keys couldn't be opened on this phone. Check your internet connection, then reopen the app."); }
  enter();
}
// Removes every trace of the open profile from this phone and goes back to Sudoku.
async function forgetProfile() {
  D.markGone(PROF); D.dropDoor(PROF); D.setLast("");
  await idb.del("prof:" + PROF);
  if (S.me) { await idb.del("id:" + S.me); native("setQuiet", "[]", S.me); native("setUnseen", "[]"); try { localStorage.removeItem("veil:dev:" + PROF); localStorage.removeItem(spinKey()); } catch {} }
  location.reload();
}

function deleteProfileSheet() {
  openSheet(`<h2>Delete ${esc(myName())}?</h2><p class="muted">This profile, its contacts and its chats are deleted for good, here and on the server. Messages you sent from it disappear for the people you wrote to. Its code stops working.</p>
    <p class="err" id="dp-err" role="alert"></p>
    <div class="stack"><button class="btn danger" data-act="go">Delete this profile</button><button class="btn ghost" data-act="close">Keep it</button></div>`, {
    go: async b => {
      b.disabled = true; b.textContent = "Deleting…";
      const db = S.db, me = S.me, c = S.prof;
      try {
        if (!c) throw new Error("no sign-in");
        const inv = await db.doc(P.invite()).get();
        const box = await db.collection(P.box(me)).get();
        S.leaving = true;
        for (const w of S.laterRaw) await S.B.later.take(w.id);
        if (inv.exists && inv.data().code) await S.B.invites.remove(inv.data().code).catch(() => {});
        for (const peer of Object.keys(S.contacts.c)) await db.doc(P.knockTo(peer)).delete().catch(() => {});
        for (const d of box.docs) await db.doc(P.doc(me, d.id)).delete();
        for (const p of [P.push(), P.contacts(), P.settings(), P.vault(), P.guard(), P.reads(), P.invite(), P.more(), P.identity(), P.profile(me), P.marks(), P.face(), `people/${me}`, `presence/${me}`]) await db.doc(p).delete();
        await S.B.auth.remove(c.email, c.pass);
      } catch (e) {
        console.error(e); S.leaving = false; b.disabled = false; b.textContent = "Delete this profile";
        $("dp-err").textContent = "Couldn't finish deleting. Check your connection and try again."; return;
      }
      forgetProfile();
    },
  });
}

// ---------------- invite codes ----------------
let invBusy = null;
function myInvite() {
  if (S.invite) return Promise.resolve(S.invite);
  return invBusy ||= (async () => {
    try {
      const s = await fresh(S.db.doc(P.invite()));
      return (S.invite = s.exists && IN.readInvite(s.data().code) ? s.data().code : await makeInvite());
    } finally { invBusy = null; }
  })();
}
async function makeInvite(old = null) {
  const c = IN.newInvite();
  await S.B.invites.add(c);
  await S.db.doc(P.invite()).set({ code: c, at: Date.now() });
  if (old) await S.B.invites.remove(old);
  return (S.invite = c);
}
async function invitePage() {
  const draw = c => openPage(`${pageBack}<h1>Your invite code</h1>
    <div class="inv-card"><img class="av lg" src="${esc(avOf(S.me))}" alt=""><b>${esc(myName())}</b>
      <div class="inv-grid" role="img" aria-label="Invite code ${c ? c.split("").join(" ") : "loading"}">${(c || "·········").split("").map((x, i) => `<span class="${i === 2 ? "hot" : ""}">${x}</span>`).join("")}</div>
      <small>Read it left to right, row by row.</small></div>
    <div class="two"><button class="btn ghost" type="button" data-act="copy" ${c ? "" : "disabled"}>${ico("copy")}Copy</button><button class="btn ink" type="button" data-act="share" ${c ? "" : "disabled"}>${ico("share")}Share</button></div>
    <p class="muted small">Anyone with this code can send you a message request. You decide whether to add them.</p>
    <button class="link" type="button" data-act="replace" ${c ? "" : "disabled"}>Replace with a new code</button>`, {
    copy: () => copyText(IN.showInvite(c), "Invite code copied"),
    share: () => shareText(inviteText(c)),
    replace: () => openSheet(`<h2>Replace your invite code?</h2><p class="muted">The old code stops working. Your current chats stay.</p>
      <div class="stack"><button class="btn ink" data-act="go">Get a new code</button><button class="btn ghost" data-act="close">Keep this one</button></div>`, {
      go: async b => { b.disabled = true; try { const n = await makeInvite(c); closeSheet(); if (!$("page").hidden) draw(n); } catch { closeSheet(); toast("Couldn't replace it. Check your connection."); } },
    }),
  });
  draw(S.invite || null);
  if (S.invite) return;
  try { const c = await myInvite(); if (!$("page").hidden) draw(c); }
  catch { closePage(); toast("Couldn't get your invite code. Check your connection."); }
}

// ---------------- go ----------------
// How calls look is needed before the settings have arrived, when a call opened the app.
S.settings = { ...D.look(PROF), ...S.settings };
{ let kept = null; try { kept = JSON.parse(sessionStorage.getItem("veil:ans") || "null"); } catch {} if (coverOn()) window.veilAnswer(kept); }
try { boot(); } catch (e) { console.error(e); gate("Something went wrong", "Veil hit an unexpected error while starting. Close it and open it again."); }
}
