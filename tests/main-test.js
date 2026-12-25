import { createMockBackend } from "./backend-mock.js";
import { start } from "../web/app.js";
import { mountSudoku } from "../web/sudoku/ui.js";

// Several test "phones" share one browser: give each page its own phone storage space.
globalThis.__veilNS = sessionStorage.getItem("veil:ns") || (() => { const v = "p" + Math.random().toString(36).slice(2, 8) + ":"; sessionStorage.setItem("veil:ns", v); return v; })();
const native = (fn, ...a) => { try { const N = window.VeilNative; return N && typeof N[fn] === "function" ? N[fn](...a) : undefined; } catch { return undefined; } };
const sudoku = mountSudoku({ root: document.getElementById("sudoku"), native, onDoor: text => window.__veilDoor?.(text), onShape: (pts, rect) => window.__veilShape?.(pts, rect) });
window.__sudoku = sudoku;

start(slot => createMockBackend(slot), {
  firebase: { apiKey: "test-key", projectId: "veil-test" },
  notifyUrl: "https://notify.test/notify",
  downloadUrl: "https://github.com/owner/veil/releases/latest/download/veil.apk",
}, { sudoku });
