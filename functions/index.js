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

initializeApp();
const db = getFirestore();
const ORIGINS = new Set(["https://appassets.androidplatform.net"]);
const MAX_PER_MINUTE = 30; // per sender
const UID = /^[A-Za-z0-9]{10,128}$/;
const DEAD_TOKEN = new Set([
  "messaging/registration-token-not-registered",
  "messaging/invalid-registration-token",
  "messaging/invalid-argument",
]);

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
  // Extra profiles have an address the app made up inside this project, so nobody can verify it by email.
  const extra = String(user.email || "").endsWith(`@profiles.${user.aud}.firebaseapp.com`);
  if (!user.email_verified && !extra) return res.status(403).json({ error: "unverified" });

  try {
    const from = user.uid;
    const to = typeof req.body?.to === "string" ? req.body.to : "";
    if (!UID.test(to) || to === from) return res.status(400).json({ error: "to" });

    // Only between people who have already contacted each other (either direction).
    const [k1, k2] = await Promise.all([
      db.doc(`knock/${to}/from/${from}`).get(),
      db.doc(`knock/${from}/from/${to}`).get(),
    ]);
    if (!k1.exists && !k2.exists) return res.status(403).json({ error: "no-contact" });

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
    if (!allowed) return res.status(429).json({ error: "rate" });

    const [contacts, push, person] = await Promise.all([
      db.doc(`data/users/${to}/contacts`).get(),
      db.doc(`data/users/${to}/push`).get(),
      db.doc(`people/${from}`).get(),
    ]);
    const blocked = contacts.exists ? contacts.get("blocked") || {} : {};
    if (blocked[from]) return res.json({ ok: true, sent: 0 });

    const devices = push.exists ? push.get("devices") || {} : {};
    const targets = Object.entries(devices).filter(([, v]) => v && typeof v.t === "string" && v.t);
    if (!targets.length) return res.json({ ok: true, sent: 0 });

    const name = person.exists ? String(person.get("name") || "").slice(0, 60) : "";
    const result = await getMessaging().sendEach(targets.map(([, v]) => ({
      token: v.t,
      data: { t: "msg", from, to, name }, // "to": which profile on that phone
      android: { priority: "high", ttl: 24 * 3600 * 1000 },
    })));

    const dead = {};
    result.responses.forEach((r, i) => { if (r.error && DEAD_TOKEN.has(r.error.code)) dead[`devices.${targets[i][0]}`] = FieldValue.delete(); });
    if (Object.keys(dead).length) await push.ref.update(dead);

    return res.json({ ok: true, sent: result.successCount });
  } catch (e) {
    console.error("notify failed", e);
    return res.status(500).json({ error: "server" });
  }
});
