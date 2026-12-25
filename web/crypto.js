// Veil — encryption core.
// Everything here runs on the person's own device. The server only ever
// stores what these functions output: ciphertext, salts and public keys.
//
// Identity:   ECDH P-256 key pair per person (public key is published).
// Messages:   per-pair AES-GCM-256 key from ECDH + HKDF, fresh 96-bit IV per
//             message, sender/stream/id/time bound in as additional data.
// Metadata:   each direction of a conversation has its own opaque stream tag
//             (HMAC of the shared secret), so outsiders can't link who talks
//             to whom.
// Backup:     private key + account secret sealed with the recovery passcode
//             (PBKDF2-SHA256, 600k rounds -> AES-GCM).
// Vault PIN:  verifier = HMAC(account secret, PBKDF2(PIN)); hidden-chat list
//             sealed with a key only the account secret can derive.

const C = globalThis.crypto;
const S = C.subtle;
const te = new TextEncoder();
const td = new TextDecoder();

export const PASS_ITER = 600000;
export const PIN_ITER = 150000;

export function rand(n) { return C.getRandomValues(new Uint8Array(n)); }

export function b64e(buf) {
  const u = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function b64d(str) {
  const s = String(str).replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(s + "===".slice((s.length + 3) % 4));
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}
function hex(buf) { return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join(""); }
function cat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
function cmp(a, b) { for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i]; return a.length - b.length; }
function eq(a, b) { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i]; return d === 0; }

const ECDH = { name: "ECDH", namedCurve: "P-256" };

function rawPub(jwk) { return cat(new Uint8Array([4]), b64d(jwk.x), b64d(jwk.y)); }
function cleanPub(jwk) { return { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y }; }

// ---------- identity ----------

export async function newIdentity() {
  const kp = await S.generateKey(ECDH, true, ["deriveBits"]);
  const priv = await S.exportKey("jwk", kp.privateKey);
  const pub = await S.exportKey("jwk", kp.publicKey);
  return {
    v: 1,
    priv: { kty: "EC", crv: "P-256", x: priv.x, y: priv.y, d: priv.d },
    pub: cleanPub(pub),
    acct: b64e(rand(32)),
    made: Date.now(),
  };
}

// Turn a decrypted bundle into working keys that can't be exported again.
export async function loadIdentity(bundle) {
  const privateKey = await S.importKey("jwk", { ...bundle.priv, ext: false, key_ops: ["deriveBits"] }, ECDH, false, ["deriveBits"]);
  const acctKey = await S.importKey("raw", b64d(bundle.acct), "HKDF", false, ["deriveBits", "deriveKey"]);
  return { privateKey, acctKey, pub: cleanPub(bundle.pub) };
}

export async function validPub(jwk) {
  try {
    if (!jwk || jwk.kty !== "EC" || jwk.crv !== "P-256" || typeof jwk.x !== "string" || typeof jwk.y !== "string") return false;
    await S.importKey("jwk", cleanPub(jwk), ECDH, false, []);
    return true;
  } catch { return false; }
}

// ---------- passcode-sealed backup ----------

async function passKey(passcode, salt, iter) {
  const base = await S.importKey("raw", te.encode(passcode.normalize("NFKC")), "PBKDF2", false, ["deriveKey"]);
  return S.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: iter }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export async function sealBackup(bundle, passcode) {
  const salt = rand(16), iv = rand(12);
  const key = await passKey(passcode, salt, PASS_ITER);
  const ct = await S.encrypt({ name: "AES-GCM", iv, additionalData: te.encode("veil/backup/v1") }, key, te.encode(JSON.stringify(bundle)));
  return { v: 1, iter: PASS_ITER, salt: b64e(salt), iv: b64e(iv), ct: b64e(ct), pubFp: await keyFp(bundle.pub) };
}

// Throws on a wrong passcode (AES-GCM tag check fails).
export async function openBackup(blob, passcode) {
  const key = await passKey(passcode, b64d(blob.salt), blob.iter || PASS_ITER);
  const pt = await S.decrypt({ name: "AES-GCM", iv: b64d(blob.iv), additionalData: te.encode("veil/backup/v1") }, key, b64d(blob.ct));
  return JSON.parse(td.decode(pt));
}

// ---------- fingerprints & safety numbers ----------

export async function keyFp(pub) {
  return hex(await S.digest("SHA-256", rawPub(pub))).slice(0, 24);
}

// 60-digit number both people see identically; compare it in person.
export async function safetyNumber(pubA, pubB) {
  const [a, b] = [rawPub(pubA), rawPub(pubB)].sort(cmp);
  const h = new Uint8Array(await S.digest("SHA-512", cat(te.encode("veil/safety/v1"), a, b)));
  const groups = [];
  for (let g = 0; g < 12; g++) {
    let n = 0;
    for (let i = 0; i < 5; i++) n = n * 256 + h[g * 5 + i];
    groups.push(String(n % 100000).padStart(5, "0"));
  }
  return groups;
}

// ---------- per-pair keys ----------

async function hmacKey(bits) {
  return S.importKey("raw", bits, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
}

export async function pairKeys(me, myId, theirPub, theirId) {
  const peerKey = await S.importKey("jwk", cleanPub(theirPub), ECDH, false, []);
  const shared = await S.deriveBits({ name: "ECDH", public: peerKey }, me.privateKey, 256);
  const ikm = await S.importKey("raw", shared, "HKDF", false, ["deriveKey", "deriveBits"]);
  const [a, b] = [rawPub(me.pub), rawPub(theirPub)].sort(cmp);
  const salt = new Uint8Array(await S.digest("SHA-256", cat(a, b)));
  const key = await S.deriveKey({ name: "HKDF", hash: "SHA-256", salt, info: te.encode("veil/msg/v1") }, ikm, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const tagBits = await S.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info: te.encode("veil/tag/v1") }, ikm, 256);
  const tk = await hmacKey(tagBits);
  const tag = async (from, to) => hex(await S.sign("HMAC", tk, te.encode(`veil/stream/v1|${from}>${to}`))).slice(0, 32);
  return { key, out: await tag(myId, theirId), inn: await tag(theirId, myId) };
}

function aadFor(m) { return te.encode(`veil/m/v1|${m.from}|${m.tag}|${m.id}|${m.ts}`); }

export async function sealMsg(key, meta, body) {
  const iv = rand(12);
  const ct = await S.encrypt({ name: "AES-GCM", iv, additionalData: aadFor(meta) }, key, te.encode(JSON.stringify(body)));
  return { iv: b64e(iv), ct: b64e(ct) };
}

// Throws if the message was altered, moved to another stream, or re-dated.
export async function openMsg(key, meta, rec) {
  const pt = await S.decrypt({ name: "AES-GCM", iv: b64d(rec.iv), additionalData: aadFor(meta) }, key, b64d(rec.ct));
  return JSON.parse(td.decode(pt));
}

// ---------- encrypted files (photos and other attachments) ----------
// Output is IV (12 bytes) followed by AES-GCM ciphertext. The file id is bound in as
// additional data, so a blob can't be moved under another id.
function fileAad(fileId) { return te.encode(`veil/f/v1|${fileId}`); }

export async function sealBlob(key, fileId, bytes) {
  const iv = rand(12);
  const ct = new Uint8Array(await S.encrypt({ name: "AES-GCM", iv, additionalData: fileAad(fileId) }, key, bytes));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv, 0); out.set(ct, 12);
  return out;
}

// Throws if the bytes were altered or the file id doesn't match.
export async function openBlob(key, fileId, sealed) {
  const iv = sealed.subarray(0, 12);
  const pt = await S.decrypt({ name: "AES-GCM", iv, additionalData: fileAad(fileId) }, key, sealed.subarray(12));
  return new Uint8Array(pt);
}

// ---------- hidden-chat vault ----------

async function pinBits(pin, salt) {
  const base = await S.importKey("raw", te.encode("veil-pin:" + pin), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await S.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: PIN_ITER }, base, 256));
}

async function pinMacKey(acctKey) {
  const bits = await S.deriveBits({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: te.encode("veil/pin/v1") }, acctKey, 256);
  return hmacKey(bits);
}

export async function pinVerifier(acctKey, pin, saltB64) {
  const mk = await pinMacKey(acctKey);
  return b64e(await S.sign("HMAC", mk, await pinBits(pin, b64d(saltB64))));
}

// "real" | "decoy" | null — one PBKDF2 run checks both.
export async function checkPin(acctKey, pin, vault) {
  if (!vault || !vault.salt) return null;
  const v = b64d(await pinVerifier(acctKey, pin, vault.salt));
  if (vault.ver && eq(v, b64d(vault.ver))) return "real";
  if (vault.dver && eq(v, b64d(vault.dver))) return "decoy";
  return null;
}

// Swipes that open hidden chats, sealed with a key only the account secret can derive. Both places are
// always filled and the same size, so what's stored never shows whether the decoy space has one.
const swipeKey = acctKey => S.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: te.encode("veil/swipe/v1") }, acctKey, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
export async function sealSwipes(acctKey, { real, decoy }) {
  const iv = rand(12);
  const ct = await S.encrypt({ name: "AES-GCM", iv, additionalData: te.encode("veil/swipe/v1") }, await swipeKey(acctKey), te.encode(JSON.stringify([real, decoy])));
  return { iv: b64e(iv), ct: b64e(ct) };
}
export async function openSwipes(acctKey, rec) {
  if (!rec?.ct) return {};
  const pt = await S.decrypt({ name: "AES-GCM", iv: b64d(rec.iv), additionalData: te.encode("veil/swipe/v1") }, await swipeKey(acctKey), b64d(rec.ct));
  const [real, decoy] = JSON.parse(td.decode(pt));
  return { real, decoy };
}

async function setKey(acctKey) {
  return S.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: te.encode("veil/hidden-set/v1") }, acctKey, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export async function sealSet(acctKey, ids) {
  const iv = rand(12);
  const pad = "x".repeat(Math.max(0, 48 - ids.length) * 2); // blur the count a little
  const ct = await S.encrypt({ name: "AES-GCM", iv, additionalData: te.encode("veil/hidden-set/v1") }, await setKey(acctKey), te.encode(JSON.stringify({ ids, pad })));
  return { iv: b64e(iv), ct: b64e(ct) };
}

export async function openSet(acctKey, rec) {
  if (!rec || !rec.ct) return [];
  const pt = await S.decrypt({ name: "AES-GCM", iv: b64d(rec.iv), additionalData: te.encode("veil/hidden-set/v1") }, await setKey(acctKey), b64d(rec.ct));
  const o = JSON.parse(td.decode(pt));
  return Array.isArray(o.ids) ? o.ids.filter(x => typeof x === "string") : [];
}

export function randomVerifier() { return b64e(rand(32)); }
