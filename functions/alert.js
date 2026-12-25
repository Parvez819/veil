// What an alert carries, kept apart so it can be tested without Google.
// Google refuses an alert that uses one of its own words as a key ("from", "message_type",
// anything starting with "google" or "gcm"), so the writer is called "by".
export const alertData = ({ from, to, name }) => ({ t: from === to ? "test" : "msg", by: from, to, name: String(name || "") });
// A call: "ring" starts the puzzle-style ring, "stop" ends it. c is the call's random id, at is when it was sent,
// so a phone that was off doesn't ring for a call that's long over.
export const CALL_ID = /^[A-Za-z0-9_-]{6,64}$/;
export const callData = ({ kind, from, to, c, at }) => ({ t: kind, by: from, to, c, at: String(at) });
// Only these mean the phone is gone. "invalid-argument" can also mean that our own alert was wrong.
const DEAD = new Set(["messaging/registration-token-not-registered", "messaging/invalid-registration-token"]);
export const isDead = code => DEAD.has(code);
