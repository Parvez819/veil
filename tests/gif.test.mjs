// GIFs: which links are shown as pictures, and which files keep moving. Run: node --test tests/gif.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { gifLink, moves, GIF_SITES } from "../web/gif.js";

const KLIPY = "https://static.klipy.com/ii/4e7bea9f7a3371424e6c16ebc93252fe/79/82/LLPIOaT8cgZ9Yx9Vhm6.gif";
test("a message that is only a link from a GIF service is a GIF", () => {
  assert.equal(gifLink(KLIPY), KLIPY); assert.equal(gifLink(`  ${KLIPY}\n`), KLIPY);
  for (const u of ["https://media.tenor.com/abc/cat.gif", "https://media1.tenor.com/m/abc/cat.gif", "https://media2.giphy.com/media/v1.Y2/xyz/giphy.gif?cid=1&ep=v1", "https://i.giphy.com/xyz.webp"]) assert.equal(gifLink(u), u);
});
test("anything else stays a link: a stranger's site could use a picture to learn who opened it", () => {
  for (const u of ["https://evil.com/a.gif", "https://klipy.com.evil.com/a.gif", "https://evilklipy.com/a.gif", "https://evil.com/static.klipy.com/a.gif", "https://user@static.klipy.com/a.gif", "https://static.klipy.com:8443/a.gif", "http://static.klipy.com/a.gif", "https://static.klipy.com/page", "https://static.klipy.com/a.gif.exe", `look ${KLIPY}`, `${KLIPY} ${KLIPY}`, "", null, 5]) assert.equal(gifLink(u), "", String(u));
});
test("the phone fetches from the same services as the app", () => {
  const java = fs.readFileSync("android/app/src/main/java/app/veil/chat/Gifs.java", "utf8");
  assert.deepEqual([...java.match(/SITES = \{([^}]*)\}/)[1].matchAll(/"([^"]+)"/g)].map(m => m[1]), GIF_SITES);
});
test("moving pictures are recognised, still ones are not", () => {
  const f = n => new Uint8Array(fs.readFileSync(`tests/fixtures/${n}`));
  assert.equal(moves(f("ball.gif")), true); assert.equal(moves(f("ball.webp")), true); assert.equal(moves(f("still.webp")), false); assert.equal(moves(new Uint8Array([0xff, 0xd8, 0xff])), false); assert.equal(moves(new Uint8Array(0)), false);
});
