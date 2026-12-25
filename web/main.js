import config from "./config.js";
import { createBackend } from "./backend-firebase.js";
import { start } from "./app.js";
import { mountSudoku } from "./sudoku/ui.js";

const native = (fn, ...a) => { try { const N = window.VeilNative; return N && typeof N[fn] === "function" ? N[fn](...a) : undefined; } catch { return undefined; } };
const sudoku = mountSudoku({ root: document.getElementById("sudoku"), native, onDoor: text => window.__veilDoor?.(text), onShape: (pts, rect) => window.__veilShape?.(pts, rect) });
start(slot => createBackend(config, slot), config, { sudoku });
