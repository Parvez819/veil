// What an alert carries, kept apart so it can be tested without Google.
// Google refuses an alert that uses one of its own words as a key ("from", "message_type",
// anything starting with "google" or "gcm"), so the writer is called "by".
export const alertData = ({ from, to, name }) => ({ t: from === to ? "test" : "msg", by: from, to, name: String(name || "") });
// Only these mean the phone is gone. "invalid-argument" can also mean that our own alert was wrong.
const DEAD = new Set(["messaging/registration-token-not-registered", "messaging/invalid-registration-token"]);
export const isDead = code => DEAD.has(code);
