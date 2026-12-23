// Veil — app logic (standalone Android build).
// Storage and sign-in come from the backend (Firebase). Every message is
// encrypted in crypto.js before it leaves this device.
import * as V from "./crypto.js";
import * as D from "./door.js";
import * as VC from "./voice.js";
import * as PH from "./photo.js";
import * as IN from "./invite.js";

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
  chats: new Map(), dec: new Map(), pending: new Map(), names: {},
  online: new Set(), typing: new Map(), typingTag: null, typingTimer: 0, presAt: 0,
  open: null, inVault: false, vaultOpen: null, reply: null, drafts: new Map(),
  myReady: false, bootTs: Date.now(), seen: new Set(), lastAct: Date.now(), passFails: 0, passUntil: 0,
  front: false, askNotifyLater: false,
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
function toast(msg, ms = 2800) { if (S.front) return; const t = $("toast"); t.textContent = msg; t.classList.add("on"); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("on"), ms); }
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
    S.settings = s.exists ? JSON.parse(JSON.stringify(s.data())) : {}; applyAppearance();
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
  syncMore().catch(e => console.warn("profiles", e));
  if (GO !== null && !S.front) failsToast();
  const op = native("takeOpen"); if (op && !S.front) openWhenReady(op);
  if (SD && !D.hasCode()) showSetCode(isNew ? "new" : "update");
  setTimeout(maybeAskNotify, isNew ? 2500 : 1500);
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
    <p class="muted">You'll get an alert even when the app is closed. It looks like a Sudoku reminder, “Your daily puzzle is ready”, so it never shows who wrote or what they said. Hidden chats stay silent.</p>
    <div class="stack"><button class="btn pri" data-act="on">Turn on notifications</button><button class="btn ghost" data-act="close">Not now</button></div>`, {
    on: () => { closeSheet(); native("askNotify"); },
  });
}
// Hidden and blocked chats never notify. The phone keeps only salted hashes of these ids.
let lastQuiet = null, lastNameFlag = null;
function syncNative() {
  if (!NATIVE || !S.vaultLoaded || !S.contactsLoaded) return;
  const q = JSON.stringify([...new Set([...S.hidden, ...S.dhidden, ...Object.keys(S.contacts.blocked)])].sort());
  if (q !== lastQuiet) { lastQuiet = q; native("setQuiet", q, S.me); }
  const nm = S.settings.notifyName !== false;
  if (nm !== lastNameFlag) { lastNameFlag = nm; native("setNotifyName", nm); }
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
  S.pairs.forEach((_, id) => rebuildSoon(id));
}
function onPeerBox(id, snap) {
  const m = new Map();
  for (const d of snap.docs) m.set(d.id, d.data());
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
  let peerState = null;
  for (const d of (S.peerDocs.get(peer) || new Map()).values()) {
    if (d.tag !== p.inn) continue;
    if (d.k === "s") peerState = d;
    else if (d.k === "m") for (const m of d.m || []) recs.push([peer, p.inn, m]);
  }
  if (!S.myState.has(peer)) {
    const sd = S.myDocs.get(`${p.out}_s`);
    if (sd) S.myState.set(peer, { dl: sd.dl || 0, rd: sd.rd || 0 });
  }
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
  S.chats.set(peer, { items, peerState, ttl, maxIn });
  if (maxIn && S.myReady) {
    const st = S.myState.get(peer) || { dl: 0, rd: 0 };
    if (maxIn > (st.dl || 0)) { st.dl = maxIn; S.myState.set(peer, st); saveState(peer); }
  }
  for (const it of items) {
    if (it.from !== peer || it.ts < S.bootTs || S.seen.has(it.id)) continue;
    S.seen.add(it.id);
    if (it.del || it.body?.t === "sys") continue;
    const visibleHere = S.open === peer && document.visibilityState === "visible";
    if (!visibleHere && !isHid(peer)) toast(`New message from ${nameOf(peer)}`);
  }
  if (S.open === peer) markRead(peer);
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
  if (c.maxIn > (S.reads[peer] || 0)) {
    S.reads[peer] = c.maxIn;
    clearTimeout(readsT); readsT = setTimeout(() => save(P.reads(), () => ({ r: { ...S.reads } })).catch(() => {}), 1200);
  }
  const st = S.myState.get(peer) || { dl: 0, rd: 0 };
  if (S.settings.receipts !== false && c.maxIn > (st.rd || 0)) { st.rd = c.maxIn; S.myState.set(peer, st); saveState(peer); }
}
const visibleItems = (c, now = Date.now()) => (c?.items || []).filter(it => !(it.body?.e && it.ts + it.body.e * 1000 <= now));
function unreadOf(peer) {
  const c = S.chats.get(peer); if (!c) return 0;
  const r = S.reads[peer] || 0;
  return visibleItems(c).filter(it => it.from === peer && !it.del && it.body?.t !== "sys" && it.ts > r).length;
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
  if (!S.pending.has(id) && ["text", "img", "voice"].includes(body.t)) pingPeer(peer);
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
}
function tick() { computePresence(); render(); prune(); }

// ---------------- people ----------------

const nameOf = id => (id === S.me ? "You" : (S.names[id]?.name || S.contacts.c[id]?.e || "Someone"));
const avOf = id => S.names[id]?.avatarUrl || avatarFor(id, nameOf(id));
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
  S.B.presence.set({ on: showMe, ty: showMe && S.typingTag ? S.typingTag : null });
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
function applySecure() { native("setSecure", !!S.vaultOpen && S.settings.secure !== false); native("setBlankRecents", !S.front); }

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
const bodyText = b => (b?.t === "img" ? "Photo" : b?.t === "voice" ? "Voice message" : String(b?.x || ""));
function preview(it, peer) {
  if (!it) return "";
  if (it.del) return it.from === S.me ? "You deleted a message" : "Message deleted";
  if (it.bad) return "Couldn't decrypt this message";
  if (it.body?.t === "sys") return sysText(it, peer);
  return (it.from === S.me ? "You: " : "") + bodyText(it.body).replace(/\s+/g, " ");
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
  drawList(); if (S.inVault) drawVault(); drawChat(); drawTitle(); syncNative();
}
function chatRows(ids, q) {
  return ids.map(id => {
    const c = S.chats.get(id), vis = visibleItems(c), last = vis[vis.length - 1];
    return { id, last, ts: last?.ts || 0, unread: unreadOf(id) };
  }).filter(r => r.last || S.drafts.get(r.id)).filter(r => !q || nameOf(r.id).toLowerCase().includes(q) || preview(r.last, r.id).toLowerCase().includes(q))
    .sort((a, b) => b.ts - a.ts);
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
  return `<button class="row ${r.unread ? "unread" : ""} ${S.open === r.id ? "on" : ""}" data-peer="${esc(r.id)}" role="listitem">
    <img class="av" src="${esc(avOf(r.id))}" alt="">${S.online.has(r.id) ? `<i class="dot-on"></i>` : ""}
    <span><span class="nm">${esc(nameOf(r.id))}${isVerified(r.id) ? `<span class="vbadge" title="Verified">${ico("shield")}</span>` : ""}${!isContact(r.id) ? `<span class="tag">New</span>` : ""}</span><span class="pv">${pv}</span></span>
    <span class="rt"><span>${r.ts ? esc(fmtList(r.ts)) : ""}</span>${r.unread ? `<span class="badge">${r.unread > 99 ? "99+" : r.unread}</span>` : `<span style="height:22px"></span>`}</span>
  </button>`;
}
function drawList() {
  const q = $("search-pin").value.trim().toLowerCase();
  const ids = [...S.pairs.keys()].filter(id => !isHid(id));
  const rows = chatRows(ids, q);
  let html;
  if (rows.length) html = rows.map(rowHtml).join("");
  else if (q) html = `<div class="empty"><p>No matching chats.</p></div>`;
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
  $("replybar").hidden = !has || !S.reply;
  $("reqbar").hidden = !has || isContact(peer);
  $("chat").classList.toggle("vault-mode", has && isHid(peer));
  if (!has) { if (lastChatPeer) { $("msgs").innerHTML = ""; lastChatHtml = ""; } lastChatPeer = null; return; }
  if (!isContact(peer)) $("req-text").textContent = `${nameOf(peer)} isn't in your contacts. Only reply if you know them.`;
  $("chat-name").innerHTML = esc(nameOf(peer)) + (isHid(peer) ? ` <span class="vbadge" title="Hidden chat">${ico("eyeoff")}</span>` : "");
  $("chat-av").src = avOf(peer);
  const st = $("chat-status");
  if (S.typing.has(peer)) { st.className = "live"; st.innerHTML = "typing…"; }
  else if (S.online.has(peer)) { st.className = "live"; st.innerHTML = "online"; }
  else if (isVerified(peer)) { st.className = ""; st.innerHTML = `${ico("shield")}Verified · end-to-end encrypted`; }
  else { st.className = ""; st.innerHTML = `${ico("lock")}End-to-end encrypted`; }
  const c = S.chats.get(peer);
  $("ttl-ind").hidden = !c?.ttl;
  if (S.reply) { $("reply-who").textContent = S.reply.from === S.me ? "You" : nameOf(peer); $("reply-text").textContent = S.reply.x; }
  const items = visibleItems(c);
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
      const q = r ? `<span class="q"><b>${esc(r.w === S.me ? "You" : nameOf(r.w))}</b>${esc(r.x)}</span>` : "";
      inner = it.body?.t === "img"
        ? photoUrls.has(it.body.f)
          ? `<img class="ph-img" alt="Photo" draggable="false" data-id="${esc(it.body.f)}" src="${photoUrls.get(it.body.f)}" style="${photoBox(it.body)}">`
          : `<button class="ph" type="button" data-photo="${esc(it.body.f)}" data-mime="${esc(it.body.m)}" style="${photoBox(it.body)}">${photoFailed.has(it.body.f) ? "Photo · tap to retry" : "Loading photo…"}</button>`
        : it.body?.t === "voice"
        ? `<button class="vp" type="button" data-voice="${esc(it.body.f)}" data-mime="${esc(it.body.m)}" data-ms="${Number(it.body.d) || 0}">${esc(voiceLabel({ dataset: { ms: it.body.d } }))}</button>`
        : q + linkify(it.body.x || "");
    }
    const meta = `<span class="meta">${it.body?.e ? `<span class="tm">${ico("timer", "width:14px;height:14px")}</span>` : ""}${esc(fmtTime(it.ts))}${me && !it.del ? ticks(it, peer) : ""}</span>`;
    out.push(`<div class="${cls}" data-mid="${esc(it.id)}" data-from="${esc(it.from)}">${inner}${meta}</div>`);
    prev = it;
  }
  if (changedAt && !changedShown) pushChanged();
  if (S.typing.has(peer)) out.push(`<div class="typing" aria-label="typing"><i></i><i></i><i></i></div>`);
  const html = out.join("");
  const box = $("msgs");
  if (html === lastChatHtml && lastChatPeer === peer) return;
  const near = box.scrollHeight - box.scrollTop - box.clientHeight < 140;
  const switched = lastChatPeer !== peer;
  box.innerHTML = html; lastChatHtml = html; lastChatPeer = peer;
  photoWatch.disconnect();
  for (const b of box.querySelectorAll(".ph")) if (!photoFailed.has(b.dataset.photo)) photoWatch.observe(b);
  // A photo that was deleted or has disappeared must not stay on screen.
  if (!$("viewer").hidden && !items.some(it => !it.del && it.body?.f === $("viewer").dataset.id)) closeViewer();
  if (switched || near || S.forceBottom) { box.scrollTop = box.scrollHeight; S.forceBottom = false; }
}

// ---------------- navigation ----------------

function openChat(id) {
  if (!S.pairs.has(id)) return;
  if (S.open && S.open !== id) S.drafts.set(S.open, $("draft").value);
  S.open = id; S.reply = null; S.forceBottom = true;
  $("draft").value = S.drafts.get(id) || ""; updateSend();
  $("app").classList.add("in-chat");
  draw(); autosize(); markRead(id);
  if (FINE) setTimeout(() => $("draft").focus(), 30);
}
function closeChat() {
  if (S.open) { const v = $("draft").value; if (v.trim()) S.drafts.set(S.open, v); else S.drafts.delete(S.open); }
  stopTyping(); cancelVoice(); closeViewer();
  S.open = null; S.reply = null; $("app").classList.remove("in-chat"); render();
}
$("chat-back").onclick = closeChat;
$("chat-who").onclick = () => S.open && verifySheet(S.open);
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
  if (e.target.closest("a")) return;
  if (el.dataset.act === "verify") return verifySheet(S.open);
  if (el.dataset.mid && S.pending.get(el.dataset.mid) === "failed") retry(S.open, el.dataset.mid);
}, el => { if (el.dataset.mid) msgMenu(el); }, ".b,.e2e,.sys.warn");
// Links open in the phone's browser.
document.addEventListener("click", e => {
  const a = e.target.closest("a[href^='https://']"); if (!a) return;
  if (NATIVE && typeof NATIVE.openUrl === "function") { e.preventDefault(); native("openUrl", a.href); }
});

// ---------------- composer ----------------

function autosize() { const t = $("draft"); t.style.height = "auto"; if (t.scrollHeight) t.style.height = Math.min(140, t.scrollHeight) + "px"; }
function updateSend() { $("send").disabled = !$("draft").value.trim(); }
$("draft").addEventListener("input", () => { autosize(); updateSend(); if ($("draft").value) typingNow(); else stopTyping(); });
$("draft").addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey && FINE && !e.isComposing) { e.preventDefault(); $("composer").requestSubmit(); } });
// ---------------- voice messages ----------------
let rec = null, recChunks = [], recStart = 0, recPeer = null, recStream = null, recTimer = 0, recAsking = false;
// Disappearing messages apply to attachments too.
const withTimer = (peer, body) => { const ttl = S.chats.get(peer)?.ttl; return ttl ? { ...body, e: ttl } : body; };
$("mic").addEventListener("click", () => (rec ? stopVoice() : startVoice()));
let micAsked = 0;
window.veilMic = ok => {
  endPick();
  if (ok) return toast("Microphone allowed. Tap the mic to record.");
  // An instant refusal means Android showed no question, so take the person to the setting.
  if (Date.now() - micAsked < 700) {
    picking = 0; stopAway(); // going to Android settings is leaving the app
    if (native("openAppSettings")) return toast("Open Permissions, then allow Microphone.", 4500);
  }
  toast("Microphone not allowed. Tap the mic to try again.");
};
async function startVoice() {
  const peer = S.open; if (recAsking || !peer || !S.pairs.get(peer)) return;
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") return toast("Recording isn't available on this device.");
  // The Android app asks for the permission itself, before the page touches the microphone.
  if (native("micState") === "ask") { startPick(); micAsked = Date.now(); native("askMic"); return; }
  recAsking = true;
  try { recStream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch (err) {
    return toast(err?.name === "NotAllowedError" ? "Allow the microphone to send voice messages." : "Couldn't start the microphone. Try again.");
  }
  finally { recAsking = false; }
  if (S.open !== peer) return stopMic();
  const mime = VC.pickAudioType(t => MediaRecorder.isTypeSupported(t));
  const r = new MediaRecorder(recStream, mime ? { mimeType: mime } : {});
  rec = r; recChunks = []; recPeer = peer; recStart = Date.now();
  r.ondataavailable = e => { if (e.data?.size) recChunks.push(e.data); };
  r.start();
  $("mic").classList.add("rec");
  recTimer = setTimeout(stopVoice, VC.MAX_VOICE_MS); // longest allowed recording
}
function stopMic() { recStream?.getTracks().forEach(t => t.stop()); recStream = null; }
// Leaving the app or the chat throws the recording away and switches the microphone off.
function cancelVoice() {
  const r = rec; if (!r) return; rec = null;
  clearTimeout(recTimer); $("mic").classList.remove("rec");
  r.onstop = null; r.stop(); stopMic();
}
const stopVoice = () => busySend(stopVoiceNow);
async function stopVoiceNow() {
  const r = rec; if (!r) return; rec = null;
  clearTimeout(recTimer); $("mic").classList.remove("rec");
  const peer = recPeer, ms = Math.min(Date.now() - recStart, VC.MAX_VOICE_MS), mime = r.mimeType || "audio/webm";
  await new Promise(res => { r.onstop = res; r.stop(); });
  stopMic();
  const fileId = rid();
  let body;
  try { body = VC.voiceBody({ fileId, ms, mime }); } catch (err) { return toast(err.message); }
  const p = S.pairs.get(peer); if (!p) return;
  const bytes = new Uint8Array(await new Blob(recChunks, { type: mime }).arrayBuffer());
  try { await S.B.files.put(fileId, await V.sealBlob(p.key, fileId, bytes)); }
  catch { return toast("Couldn't send the voice message. Try again."); }
  S.forceBottom = true;
  await send(peer, withTimer(peer, body));
}
const voiceLabel = b => `\u25B6 Voice message \u00B7 ${Math.max(1, Math.round(Number(b.dataset.ms) / 1000))}s`;
$("msgs").addEventListener("click", e => {
  if (e.defaultPrevented) return; // the end of a long press
  const b = e.target.closest(".vp"); if (b) playVoice(b);
  const ph = e.target.closest(".ph"); if (ph) loadPhoto(ph);
  const img = e.target.closest(".ph-img"); if (img) openViewer(img);
});
async function playVoice(b) {
  if (b.dataset.busy) return; b.dataset.busy = "1";
  try {
    const p = S.pairs.get(S.open); if (!p) return;
    if (!b.dataset.url) {
      const bytes = await V.openBlob(p.key, b.dataset.voice, await S.B.files.get(b.dataset.voice));
      b.dataset.url = URL.createObjectURL(new Blob([bytes], { type: b.dataset.mime }));
    }
    const a = new Audio(b.dataset.url);
    b.textContent = "\u25B6 Playing\u2026";
    a.onended = () => { b.textContent = voiceLabel(b); };
    await a.play();
  } catch { toast("Couldn't play this voice message."); b.textContent = voiceLabel(b); }
  finally { delete b.dataset.busy; }
}

// ---------------- photos ----------------
// Choosing a photo or answering Android's microphone prompt briefly takes the screen away from
// the app, so it isn't treated as leaving straight away. It is as soon as the phone reports Home
// or Recents, or after PICK_MS away. A photo chosen after that is still sent, from behind Sudoku.
const PICK_MS = 20 * 1000;
let picking = 0, pickPeer = null, awayAt = 0, awayTimer = 0;
const stopAway = () => { clearTimeout(awayTimer); awayTimer = 0; awayAt = 0; };
const startPick = () => { stopAway(); picking = Date.now(); };
const endPick = () => { const mine = picking; setTimeout(() => { if (picking === mine) picking = 0; }, 1500); };
const photoUrls = new Map(); // fileId -> object URL of a photo already opened
const photoLoads = new Set(), photoFailed = new Set();
$("attach").addEventListener("click", () => { pickPeer = S.open; startPick(); $("photo-file").click(); });
$("camera").addEventListener("click", () => { pickPeer = S.open; startPick(); $("photo-cam").click(); });
for (const i of ["photo-file", "photo-cam"]) $(i).addEventListener("cancel", endPick);
$("photo-file").addEventListener("change", e => sendPhoto(e.target.files[0], e.target));
$("photo-cam").addEventListener("change", e => sendPhoto(e.target.files[0], e.target));
const sendPhoto = (file, input) => busySend(() => sendPhotoNow(file, input));
async function sendPhotoNow(file, input) {
  input.value = "";
  const peer = pickPeer || S.open, p = peer && S.pairs.get(peer); pickPeer = null; endPick(); if (!p || !file) return;
  // Nothing about a chat may show over Sudoku: a problem is reported after unlocking.
  const fail = msg => { if (S.front) S.lateToast = msg; else toast(msg); };
  try {
    const smaller = S.settings.smaller !== false;
    let bytes, mime = file.type, w, h;
    if (smaller) {
      // Redrawing the photo on a canvas drops its metadata (including location) and caps its size.
      const img = await createImageBitmap(file);
      const size = PH.fitSize(img.width, img.height);
      const c = document.createElement("canvas"); c.width = size.w; c.height = size.h;
      const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, size.w, size.h); // JPEG has no transparency
      g.drawImage(img, 0, 0, size.w, size.h);
      img.close?.();
      const blob = await new Promise(res => c.toBlob(res, "image/jpeg", 0.85));
      if (!blob) throw new Error("Couldn't prepare that photo.");
      bytes = new Uint8Array(await blob.arrayBuffer()); mime = "image/jpeg"; w = size.w; h = size.h;
    } else {
      bytes = new Uint8Array(await file.arrayBuffer());
      const img = await createImageBitmap(file); w = img.width; h = img.height; img.close?.();
    }
    const fileId = rid();
    const body = PH.photoBody({ fileId, mime, w, h, bytes: bytes.length });
    await S.B.files.put(fileId, await V.sealBlob(p.key, fileId, bytes));
    S.forceBottom = true;
    await send(peer, withTimer(peer, body));
  } catch (err) {
    fail(err && err.message && /^(Only image|Files over|Couldn't prepare)/.test(err.message) ? err.message : "Couldn't send that photo. Try again.");
  } finally { native("photoDone"); }
}
// Photos show by themselves as they come into view; a failed one waits for a tap.
const photoWatch = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) { photoWatch.unobserve(e.target); loadPhoto(e.target); } }, { rootMargin: "300px" });
const photoButtons = id => [...$("msgs").querySelectorAll(".ph")].filter(b => b.dataset.photo === id);
// The box has the same size before and after loading, so the chat doesn't jump.
function photoBox(body) {
  const w = Number(body.w) || 4, h = Number(body.h) || 3;
  return `width:${Math.max(120, Math.round(Math.min(240, 320 * w / h)))}px;aspect-ratio:${w}/${h}`;
}
async function loadPhoto(b) {
  const id = b.dataset.photo, mime = b.dataset.mime, p = S.pairs.get(S.open);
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
function openViewer(img) {
  $("viewer-img").src = img.src; $("viewer").dataset.id = img.dataset.id;
  touches.clear(); panX = panY = 0; setZoom(1);
  $("viewer").hidden = false; $("draft").blur();
}
function closeViewer() { if ($("viewer").hidden) return; $("viewer").hidden = true; $("viewer-img").removeAttribute("src"); touches.clear(); }
$("viewer-close").onclick = closeViewer;
const spread = () => { const [a, b] = [...touches.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
$("viewer").addEventListener("pointerdown", e => {
  if (e.target.closest("button")) return;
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
  const c = S.chats.get(peer);
  const body = { t: "text", x: x.slice(0, 4000) };
  if (S.reply) body.r = { id: S.reply.id, w: S.reply.from, x: S.reply.x.slice(0, 120) };
  if (c?.ttl) body.e = c.ttl;
  $("draft").value = ""; S.drafts.delete(peer); S.reply = null; autosize(); updateSend(); stopTyping();
  S.forceBottom = true;
  send(peer, body);
  $("draft").focus();
};
$("reply-x").onclick = () => { S.reply = null; render(); };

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
  if (S.front) return SD.back();
  if (!$("viewer").hidden) { closeViewer(); return true; }
  if (!$("setcode").hidden) { if (SC.mode !== "new" && SC.mode !== "update" && !SC.busy) $("setcode").hidden = true; return true; }
  if (S.inGame) { closeGame(); return true; }
  if (!$("sheet").hidden) { closeSheet(); return true; }
  if (!$("page").hidden) { closePage(); return true; }
  if (S.open) { closeChat(); return true; }
  if (S.inVault) { lockVault(); return true; }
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
  cancelVoice();
  SD?.pause();
  if (coverOn()) return frontOn(true); // leaving the app always returns to Sudoku
  $("shield").hidden = false;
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
  $("shield").hidden = true; if (S.open && !S.front) markRead(S.open); setPresence(); if (S.entered) setupPush();
};

function rowMenu(peer) {
  const hidden = isHid(peer);
  openSheet(`<div class="who-card" style="flex-direction:row;justify-content:flex-start;text-align:left;margin-bottom:6px"><img class="av sm" src="${esc(avOf(peer))}" alt=""><span class="nm">${esc(nameOf(peer))}</span></div>
    <div class="acts-list">
      ${hidden ? `<button class="act" data-act="unhide">${ico("eye")}<span>Unhide chat<small>Move it back to your chat list</small></span></button>`
               : `<button class="act" data-act="hide">${ico("eyeoff")}<span>Hide chat<small>Only shows up when you type your PIN in search</small></span></button>`}
      <button class="act" data-act="read">${ico("read")}<span>Mark as read</span></button>
      <button class="act" data-act="verify">${ico("shield")}<span>Verify security code</span></button>
      <button class="act red" data-act="block">${ico("x")}<span>Block ${esc(nameOf(peer))}</span></button>
    </div>`, {
    hide: () => { closeSheet(); hideChat(peer); },
    unhide: () => { closeSheet(); unhideChat(peer); },
    read: () => { closeSheet(); const c = S.chats.get(peer); if (c?.maxIn) { S.reads[peer] = c.maxIn; save(P.reads(), () => ({ r: { ...S.reads } })).catch(() => {}); render(); } },
    verify: () => verifySheet(peer),
    block: () => blockSheet(peer),
  });
}
function chatMenu(peer) {
  const c = S.chats.get(peer), hidden = isHid(peer);
  openSheet(`<h2>${esc(nameOf(peer))}</h2>${S.contacts.c[peer]?.e ? `<p class="muted small">${esc(S.contacts.c[peer].e)}</p>` : ""}
    <div class="acts-list" style="margin-top:8px">
      <button class="act" data-act="verify">${ico("shield")}<span>Verify security code<small>${isVerified(peer) ? "Verified" : "Not verified yet"}</small></span></button>
      <button class="act" data-act="ttl">${ico("timer")}<span>Disappearing messages<small>${esc(ttlName(c?.ttl || 0))}</small></span></button>
      ${hidden ? `<button class="act" data-act="unhide">${ico("eye")}<span>Unhide chat</span></button>` : `<button class="act" data-act="hide">${ico("eyeoff")}<span>Hide chat<small>Protect it with your secret PIN</small></span></button>`}
      <button class="act red" data-act="block">${ico("x")}<span>Block</span></button>
    </div>`, {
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
  const mine = from === S.me, text = bodyText(it.body), plain = !["img", "voice"].includes(it.body?.t);
  const ps = S.chats.get(peer)?.peerState;
  const status = mine ? (S.pending.get(id) === "failed" ? "Not sent" : S.pending.get(id) ? "Sending" : ps && S.settings.receipts !== false && ps.rd >= it.ts ? "Read" : ps && ps.dl >= it.ts ? "Delivered" : "Sent") : "Received";
  openSheet(`<p class="muted small" style="margin-bottom:6px">${esc(status)} · ${esc(fmtDay(it.ts))}, ${esc(fmtTime(it.ts))}${it.body?.e ? ` · disappears after ${esc(ttlName(it.body.e))}` : ""}</p>
    <div class="acts-list">
      ${!it.del && !it.bad ? `<button class="act" data-act="reply">${ico("reply")}<span>Reply</span></button>` : ""}
      ${!it.del && !it.bad && plain ? `<button class="act" data-act="copy">${ico("copy")}<span>Copy text</span></button>` : ""}
      ${mine && !it.del ? `<button class="act red" data-act="del">${ico("trash")}<span>Delete for everyone</span></button>` : ""}
      ${mine && S.pending.get(id) === "failed" ? `<button class="act" data-act="retry">${ico("send")}<span>Try sending again</span></button>` : ""}
    </div>`, {
    reply: () => { closeSheet(); S.reply = { id, from, x: text.replace(/\s+/g, " ").slice(0, 120) }; render(); $("draft").focus(); },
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
  drawVault();
  if (S.open && !isHid(S.open)) closeChat();
}
function lockVault(quiet, keepSecure) {
  const wasOpen = S.vaultOpen;
  if (S.sheetVault && !$("sheet").hidden) closeSheet(); // menus opened inside hidden chats go with them
  S.vaultOpen = null; S.inVault = false; $("vault").hidden = true; $("vault-list").innerHTML = ""; $("vault-list")._h = "";
  if (!keepSecure) applySecure(); // when minimizing, screenshot blocking stays on until Veil is back
  if (S.open && isHid(S.open)) closeChat();
  if (wasOpen && !quiet) toast("Hidden chats locked");
  render();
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
  vaultSheet(`<h2>Hidden chats</h2><p class="muted">Keep conversations out of sight. They vanish from your list, search and alerts until you enter a secret PIN.</p>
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
            S.vault = { ...S.vault, salt, ver: await V.pinVerifier(S.keys.acctKey, np, salt), dver: V.randomVerifier() };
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
      S.vault = { ...(S.vault || { v: 1 }), salt, ver: await V.pinVerifier(S.keys.acctKey, np, salt), dver: V.randomVerifier() };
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
    </div>` : "";
  openSheet(`<div class="who-card"><img class="av lg" src="${esc(avOf(S.me))}" alt=""><span class="nm">${esc(S.names[S.me]?.name || S.account?.name || "You")}</span>${PROF ? "" : `<span class="muted small">${esc(S.account?.email || "")}</span>`}<span class="muted small">Key fingerprint · ${esc(fp)}</span></div>
    <div class="set-group">
      ${tog(s.receipts !== false, "receipts", "Read receipts", "If off, you won't send or see read ticks")}
      ${tog(s.online !== false, "online", "Online status & typing", "Let people see when you're here")}
      ${tog(s.secure !== false, "secure", "Block screenshots", "Hidden chats only. Normal chats and Sudoku can always be screenshotted")}
      ${tog(s.smaller !== false, "smaller", "Send smaller copies", "Photos are resized to 1920 px and cleaned of location data before sending. Turn off to send full size")}
      ${PROF ? "" : tog(!!s.lockOnOpen, "lock", "Require passcode to open", "Don't keep your keys on this phone")}
    </div>
    ${notifyRows}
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
    notifyName: () => { s.notifyName = s.notifyName === false; saveSettings(); syncNative(); settingsSheet(); },
    lock: async () => { s.lockOnOpen = !s.lockOnOpen; await saveSettings(); await rememberKeys(); settingsSheet(); toast(s.lockOnOpen ? "Veil will ask for your passcode each time" : "Veil will stay unlocked on this phone"); },
    code: () => { closeSheet(); showSetCode("change"); },
    invcode: () => { closeSheet(); invitePage(); },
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
    go: async () => { await S.B.presence.set({ on: false, ty: null }); await idb.del("id:" + S.me); await S.B.auth.signOut(); location.reload(); },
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
      <div>${ico("bell")}<p><b>Alerts that give nothing away</b><span>A new message shows as a Sudoku reminder, never a name or text. Hidden and blocked chats never alert.</span></p></div>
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
  S.front = true;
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
  if (!pausing) applySecure(); // when leaving the app, protection stays on until it comes back
}
function frontOff() {
  S.front = false;
  document.body.classList.remove("covered");
  SD.hide();
  applySecure(); setPresence(); render();
  if (failsToast()) {}
  else if (S.lateToast) { toast(S.lateToast, 4500); S.lateToast = null; }
  if (S.askNotifyLater) { S.askNotifyLater = false; setTimeout(maybeAskNotify, 1200); }
}
function failsToast() {
  const n = D.takeFails();
  if (n) toast(`${n} failed attempt${n === 1 ? "" : "s"} to open since last time`, 4500);
  return n;
}
// Called by Sudoku's search bar. A wrong code closes the app as if it crashed: no message, ever.
window.__veilDoor = async text => {
  if (!S.front) return;
  const r = await D.check(text);
  if (r.startsWith("open")) { const id = r.slice(5); return id === PROF ? frontOff() : switchTo(id); }
  if (native("crash") !== true) location.reload();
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
if (coverOn() && GO === null) { S.front = true; document.body.classList.add("covered"); SD.show(); } else $("boot").hidden = false;

// ---------------- profiles ----------------
// Every extra profile is an account of its own, with its own keys, contacts and chats. The app makes up its
// sign-in and passcode. They stay on this phone, and in an encrypted copy that only the profile
// that created it can open, so a new phone gets them back.

const myName = () => S.names[S.me]?.name || S.account?.name || "You";
let sending = 0; // photos and voice messages still being sent
async function busySend(fn) { sending++; try { return await fn(); } finally { sending--; } }

async function switchTo(id) {
  for (let i = 0; i < 40 && sending; i++) await sleep(250); // let a photo finish first
  if (S.entered) S.B.presence.set({ on: false, ty: null });
  await sleep(60);
  D.setLast(id); D.setGo(id); location.reload();
}

function openPage(html, acts = {}) {
  const p = $("page"); p.innerHTML = `<div class="col">${html}</div>`; p._acts = acts; p.hidden = false; p.scrollTop = 0;
  setTimeout(() => p.querySelector("[autofocus]")?.focus(), 60);
  return p;
}
function closePage() { $("page").hidden = true; $("page").innerHTML = ""; $("page")._acts = {}; }
$("page").addEventListener("click", e => {
  const b = e.target.closest("[data-act]"); if (!b) return;
  if (b.dataset.act === "back") return closePage();
  $("page")._acts?.[b.dataset.act]?.(b);
});
const pageBack = `<button class="ibtn back" type="button" data-act="back" aria-label="Back">${ico("back")}</button>`;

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
  if (S.me) { await idb.del("id:" + S.me); native("setQuiet", "[]", S.me); try { localStorage.removeItem("veil:dev:" + PROF); localStorage.removeItem(spinKey()); } catch {} }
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
        if (inv.exists && inv.data().code) await S.B.invites.remove(inv.data().code).catch(() => {});
        for (const peer of Object.keys(S.contacts.c)) await db.doc(P.knockTo(peer)).delete().catch(() => {});
        for (const d of box.docs) await db.doc(P.doc(me, d.id)).delete();
        for (const p of [P.push(), P.contacts(), P.settings(), P.vault(), P.guard(), P.reads(), P.invite(), P.more(), P.identity(), P.profile(me), `people/${me}`, `presence/${me}`]) await db.doc(p).delete();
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
try { boot(); } catch (e) { console.error(e); gate("Something went wrong", "Veil hit an unexpected error while starting. Close it and open it again."); }
}
