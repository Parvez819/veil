// Veil push notifications.
// The app calls this after sending a message: POST { to: <recipient uid> } with the
// sender's Firebase sign-in token. It wakes the recipient's phones with a data-only
// push saying "new message from <sender>". Message content is end-to-end encrypted
// and never passes through here.
import functions from "@google-cloud/functions-framework";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { getMessaging } from "firebase-admin/messaging";
import { delivery } from "./deliver.js";
import * as relay from "./relay.js";
import { alertData, callData, CALL_ID, isDead } from "./alert.js";

initializeApp();
const db = getFirestore();
const ORIGINS = new Set(["https://appassets.androidplatform.net"]);
const MAX_PER_MINUTE = 30; // per sender
const UID = /^[A-Za-z0-9]{10,128}$/;

// Extra profiles have an address the app made up inside this project, so nobody can verify it by email.
const trusted = (email, verified, project) => !!verified || String(email || "").endsWith(`@profiles.${project}.firebaseapp.com`);

// Alerts one person's phones that "from" wrote to them. Someone alerting themselves is testing their own phone.
// call: { kind: "ring" | "stop", c } when "from" is calling instead.
async function push(from, to, call = null) {
  const test = from === to;
  // Only between people who have already contacted each other (either direction).
  const [k1, k2] = test ? [{ exists: true }, { exists: true }] : await Promise.all([
    db.doc(`knock/${to}/from/${from}`).get(),
    db.doc(`knock/${from}/from/${to}`).get(),
  ]);
  if (!k1.exists && !k2.exists) return { status: 403, error: "no-contact" };

  // Simple per-sender rate limit.
  const allowed = await db.runTransaction(async tx => {
    const ref = db.doc(`rate/${from}`);
    const snap = await tx.get(ref);
    const win = Math.floor(Date.now() / 60000);
    const d = snap.exists ? snap.data() : {};
    const count = d.win === win ? (d.count || 0) + 1 : 1;
    if (count > MAX_PER_MINUTE) return false;
    tx.set(ref, { win, count });
    return true;
  });
  if (!allowed) return { status: 429, error: "rate" };

  const [contacts, phones, person] = await Promise.all([
    db.doc(`data/users/${to}/contacts`).get(),
    db.doc(`data/users/${to}/push`).get(),
    db.doc(`people/${from}`).get(),
  ]);
  const blocked = contacts.exists ? contacts.get("blocked") || {} : {};
  if (blocked[from]) return { sent: 0 };
  if (call && !(contacts.exists && (contacts.get("c") || {})[from])) return { sent: 0 }; // only people they've added can ring

  const devices = phones.exists ? phones.get("devices") || {} : {};
  const targets = Object.entries(devices).filter(([, v]) => v && typeof v.t === "string" && v.t);
  if (!targets.length) return { sent: 0, why: test ? "no-phone" : undefined };

  const name = person.exists ? String(person.get("name") || "").slice(0, 60) : "";
  const result = await getMessaging().sendEach(targets.map(([, v]) => ({
    token: v.t,
    data: call ? callData({ ...call, from, to, at: Date.now() }) : alertData({ from, to, name }), // "to": which profile on that phone
    android: { priority: "high", ttl: call ? 45 * 1000 : 24 * 3600 * 1000 },
  })));

  const dead = {};
  const why = result.responses.find(r => r.error)?.error.code || "";
  if (why) console.error("alert refused", why, result.responses.find(r => r.error).error.message);
  result.responses.forEach((r, i) => { if (r.error && isDead(r.error.code)) dead[`devices.${targets[i][0]}`] = FieldValue.delete(); });
  if (Object.keys(dead).length) await phones.ref.update(dead);
  return { sent: result.successCount, why: test ? why : undefined, ring: call?.kind === "ring" ? true : undefined };
}

functions.http("notify", async (req, res) => {
  const origin = req.get("origin");
  if (origin && ORIGINS.has(origin)) { res.set("Access-Control-Allow-Origin", origin); res.set("Vary", "Origin"); }
  if (req.method === "OPTIONS") {
    res.set("Access-Control-Allow-Methods", "POST");
    res.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
    res.set("Access-Control-Max-Age", "3600");
    return res.status(204).send("");
  }
  if (req.method !== "POST") return res.status(405).json({ error: "method" });

  let user;
  try {
    const m = /^Bearer (.+)$/.exec(req.get("authorization") || "");
    if (!m) return res.status(401).json({ error: "auth" });
    user = await getAuth().verifyIdToken(m[1]);
  } catch {
    return res.status(401).json({ error: "auth" });
  }
  if (!trusted(user.email, user.email_verified, user.aud)) return res.status(403).json({ error: "unverified" });

  try {
    const from = user.uid;
    if (req.body?.relay === true) { // a phone about to call, or being called
      const s = await db.doc("relay/now").get();
      const d = s.exists ? s.data() : null;
      return res.json({ ok: true, ice: relay.current(d, Date.now()), tight: (d?.used || 0) > relay.TIGHT });
    }
    const to = typeof req.body?.to === "string" ? req.body.to : "";
    if (!UID.test(to)) return res.status(400).json({ error: "to" });

    // What the app understands as a call. Anything else, and every older app, is a plain message alert.
    const kind = req.body?.kind, c = req.body?.c;
    if (kind !== undefined && (!["ring", "stop"].includes(kind) || typeof c !== "string" || !CALL_ID.test(c) || to === from)) return res.status(400).json({ error: "call" });
    const r = await push(from, to, kind ? { kind, c } : null);
    return res.status(r.status || 200).json(r.error ? { error: r.error } : { ok: true, sent: r.sent, why: r.why, ring: r.ring });
  } catch (e) {
    console.error("notify failed", e);
    return res.status(500).json({ error: "server" });
  }
});

// Keeps a working pass for the call relay ready. Without the two settings, calls simply go without a relay.
async function keepRelay() {
  const app = process.env.METERED_APP, key = process.env.METERED_SECRET, now = Date.now();
  if (!app || !key) return;
  const ref = db.doc("relay/now"), snap = await ref.get(), state = snap.exists ? snap.data() : {};
  if (relay.lookDue(state, now)) {
    state.usedAt = now;
    try { state.used = await relay.usedShare({ app, key }); } finally { await ref.set(state); }
  }
  if (!relay.due(state, now)) return;
  await ref.set({ ...state, tried: now });
  const pass = await relay.newPass({ app, key, now });
  await ref.set({ ...state, list: [pass, ...(state.list || [])].slice(0, 2), tried: now });
}

// Sends scheduled messages that are due. Google Cloud Scheduler calls this once a minute; nobody else can.
// Each message is moved in one transaction, so it can't be sent twice or sent after its writer cancelled it.
functions.http("later", async (req, res) => {
  const project = process.env.PROJECT || "";
  const due = await db.collection("later").where("at", "<=", Date.now()).orderBy("at").limit(200).get();
  let sent = 0;
  for (const snap of due.docs) {
    try {
      const user = await getAuth().getUser(snap.get("uid")).catch(e => { if (e?.code === "auth/user-not-found" || e?.code === "auth/invalid-uid") return null; throw e; });
      const mine = user && await db.doc(`data/users/${user.uid}/contacts`).get();
      const to = snap.get("to"), drop = !user || user.disabled || !!(mine.exists && (mine.get("blocked") || {})[to]);
      const moved = await db.runTransaction(async tx => {
        const cur = await tx.get(snap.ref);
        if (!cur.exists) return false;             // cancelled, or already sent
        if (cur.get("at") > Date.now()) return false; // moved to a later time
        const d = drop ? null : delivery(cur.id, cur.data());
        if (d) tx.set(db.doc(d.path), d.data);
        tx.delete(cur.ref);
        return !!d;
      });
      if (!moved) continue;
      sent++;
      if (trusted(user.email, user.emailVerified, project)) await push(user.uid, to).catch(e => console.warn("alert failed", e?.code || e));
    } catch (e) { console.error("scheduled message failed", e?.code || e); } // stays in place for the next minute
  }
  await keepRelay().catch(e => console.error("relay", String(e?.message || e).slice(0, 80)));
  return res.json({ ok: true, sent });
});
