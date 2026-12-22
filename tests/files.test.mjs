// Encrypted file blobs: a photo sealed on the phone must open only with its own key and file id.
// Run: node --test tests/files.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { sealBlob, openBlob } from "../web/crypto.js";

const key = () => globalThis.crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
const bytes = n => Uint8Array.from({ length: n }, (_, i) => (i * 31 + 7) & 255);

test("sealed bytes open back to the same bytes", async () => {
  const k = await key(); const data = bytes(5000);
  const sealed = await sealBlob(k, "file-1", data);
  const out = await openBlob(k, "file-1", sealed);
  assert.deepEqual([...out], [...data]);
});

test("sealed bytes are not the plaintext", async () => {
  const k = await key(); const data = bytes(256);
  const sealed = await sealBlob(k, "file-1", data);
  assert.notDeepEqual([...sealed.subarray(12, 12 + 256)], [...data]);
});

test("a changed byte is rejected", async () => {
  const k = await key(); const sealed = await sealBlob(k, "file-1", bytes(100));
  sealed[40] ^= 1;
  await assert.rejects(openBlob(k, "file-1", sealed));
});

test("the blob cannot be reused under another file id", async () => {
  const k = await key(); const sealed = await sealBlob(k, "file-1", bytes(100));
  await assert.rejects(openBlob(k, "file-2", sealed));
});

test("a different key cannot open it", async () => {
  const sealed = await sealBlob(await key(), "file-1", bytes(100));
  await assert.rejects(openBlob(await key(), "file-1", sealed));
});
