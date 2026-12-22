// Voice messages: the rules a recording must meet before it is sent.
// Recording itself (MediaRecorder) lives in app.js; the audio is sealed like a photo (crypto.js).

export const MAX_VOICE_MS = 2 * 60 * 1000;

// First audio type the device can record, in order of preference. `can` is
// MediaRecorder.isTypeSupported in the app, or a stand-in in tests.
export function pickAudioType(can) {
  for (const t of ["audio/webm;codecs=opus", "audio/mp4"]) if (can(t)) return t;
  return "";
}

// The message body stored (encrypted) with the sealed audio file.
export function voiceBody({ fileId, ms, mime }) {
  if (!(ms > 0)) throw new Error("This recording is empty.");
  if (ms > MAX_VOICE_MS) throw new Error("Voice messages can be up to 2 minutes.");
  return { t: "voice", f: fileId, d: Math.round(ms), m: mime };
}
