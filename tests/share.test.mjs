// Videos, documents, captions and voice levels: the rules. Run: node --test tests/share.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import * as F from "../web/files.js";

test("sizes read like a person would say them", () => {
  assert.equal(F.sizeText(900), "1 KB"); assert.equal(F.sizeText(245760), "240 KB");
  assert.equal(F.sizeText(14.2 * 1048576), "14 MB"); assert.equal(F.sizeText(1.46 * 1048576), "1.5 MB");
});
test("the file kind comes from its name, or a plain word", () => {
  assert.equal(F.kindText("Shop bill.pdf"), "PDF"); assert.equal(F.kindText("a.b.DocX"), "DOCX");
  assert.equal(F.kindText("README"), "File"); assert.equal(F.kindText("x.averylongending"), "File");
});
test("a file name can't point somewhere else or hide itself", () => {
  assert.equal(F.cleanName("../../etc/pass:wd.txt"), "etc_pass_wd.txt"); assert.equal(F.cleanName(".."), "file");
  assert.equal(F.cleanName("बिल दिसंबर.pdf"), "बिल दिसंबर.pdf"); assert.equal(F.cleanName("bill\u202Efdp.exe"), "billfdp.exe");
  const long = F.cleanName("a".repeat(300) + ".pdf"); assert.ok(long.length <= 100 && long.endsWith(".pdf"));
});
test("over 25 MB is refused in plain words, empty too", () => {
  assert.equal(F.MAX_FILE, 25 * 1048576);
  assert.throws(() => F.fileBody({ fileId: "f", name: "a.zip", mime: "", bytes: F.MAX_FILE + 1 }), /up to 25 MB/);
  assert.throws(() => F.fileBody({ fileId: "f", name: "a.zip", mime: "", bytes: 0 }), /empty/);
  assert.throws(() => F.videoBody({ fileId: "f", mime: "video/mp4", w: 1, h: 1, ms: 1, bytes: F.MAX_FILE + 1 }), /up to 25 MB/);
});
test("a file message carries what's needed, and words an older app can show", () => {
  const b = F.fileBody({ fileId: "f1", name: "Bill.pdf", mime: "application/pdf", bytes: 2048 });
  assert.deepEqual({ ...b, x: "" }, { t: "file", f: "f1", n: "Bill.pdf", m: "application/pdf", s: 2048, x: "" });
  assert.match(b.x, /Bill\.pdf/); assert.match(b.x, /[Uu]pdate the app/);
  assert.equal(F.fileBody({ fileId: "f1", name: "x", mime: "text/html\"><b>", bytes: 1 }).m, "application/octet-stream");
});
test("a video message keeps its size, length and small picture", () => {
  const b = F.videoBody({ fileId: "v1", mime: "video/mp4", w: 720, h: 1280, ms: 32400.6, bytes: 5000, poster: "abc" });
  assert.deepEqual({ ...b, x: "" }, { t: "video", f: "v1", m: "video/mp4", w: 720, h: 1280, d: 32401, s: 5000, p: "abc", x: "" });
  assert.equal(F.videoBody({ fileId: "v1", mime: "video/mp4", w: 7, h: 1, ms: 1, bytes: 5, poster: "a".repeat(20000) }).p, undefined);
});
test("captions are trimmed, capped and only added when there is one", () => {
  assert.deepEqual(F.withCaption({ t: "img" }, "  hi  "), { t: "img", c: "hi" }); assert.deepEqual(F.withCaption({ t: "img" }, "  "), { t: "img" });
  assert.equal(F.withCaption({}, "a".repeat(2000)).c.length, 1000);
});
test("videos and files are gone from the server after 30 days; photos and voice stay", () => {
  const now = 1e12, day = 864e5;
  assert.equal(F.isTemp({ t: "file" }) && F.isTemp({ t: "video" }), true); assert.equal(F.isTemp({ t: "img" }) || F.isTemp({ t: "voice" }), false);
  assert.equal(F.isGone({ body: { t: "file" }, ts: now - 31 * day }, now), true);
  assert.equal(F.isGone({ body: { t: "file" }, ts: now - 29 * day }, now), false);
  assert.equal(F.isGone({ body: { t: "img" }, ts: now - 90 * day }, now), false);
});
test("the sound picture is 40 short bars, loudest reaching the top", () => {
  const w = F.packLevels([...Array(400)].map((_, i) => (i === 200 ? 0.5 : 0.1)));
  assert.match(w, /^[0-9]{40}$/); assert.ok(w.includes("9"));
  assert.equal(F.levels(w).length, 40); assert.equal(F.levels(undefined).length, 40); assert.equal(F.levels("<b>").length, 40);
  assert.match(F.packLevels([]), /^[0-9]{40}$/); assert.match(F.packLevels([0, 0]), /^0{40}$/);
});
test("clock text", () => { assert.equal(F.clock(0), "0:00"); assert.equal(F.clock(9400), "0:09"); assert.equal(F.clock(125000), "2:05"); });
test("what someone picked is sorted into photo, video or file", () => {
  assert.equal(F.kindOf({ type: "image/jpeg", name: "a.jpg" }), "img"); assert.equal(F.kindOf({ type: "video/mp4", name: "a.mp4" }), "video");
  assert.equal(F.kindOf({ type: "image/svg+xml", name: "a.svg" }), "file"); assert.equal(F.kindOf({ type: "", name: "a.zip" }), "file");
  assert.equal(F.kindOf({ type: "image/jpeg", name: "a.jpg" }, "file"), "file");
});
const box = (type, ...kids) => { const body = Buffer.concat(kids.map(k => (Buffer.isBuffer(k) ? k : Buffer.from(k, "latin1")))); const h = Buffer.alloc(8); h.writeUInt32BE(body.length + 8); h.write(type, 4, "latin1"); return Buffer.concat([h, body]); };
test("the place a video was filmed is taken out, and nothing else moves", () => {
  const v = box("moov", box("mvhd", "12345678"), box("trak", "tttt"), box("udta", box("\xa9xyz", "+17.3850+078.4867/"), box("auth", "me")), box("meta", "com.apple.quicktime.location.ISO6709 +17.3850"));
  const film = Buffer.concat([box("ftyp", "isom"), box("mdat", "\xa9xyz stays, it is picture data"), v]), out = new Uint8Array(film);
  assert.equal(F.stripPlace(out), true); const s = Buffer.from(out).toString("latin1");
  assert.equal(out.length, film.length); assert.ok(!s.includes("17.3850")); assert.ok(s.includes("tttt") && s.includes("12345678") && s.includes("\xa9xyz stays"));
});
test("broken or unknown videos are left alone", () => {
  for (const b of [Buffer.from("not a video at all"), box("moov", "\xff\xff\xff\xffudta"), Buffer.alloc(3), Buffer.alloc(40)]) { const u = new Uint8Array(b), was = Buffer.from(u); assert.equal(F.stripPlace(u), false); assert.ok(Buffer.from(u).equals(was)); }
});
