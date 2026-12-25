// The Sudoku app people see. Renders into #sudoku and keeps its own state on the phone.
// The only link to the messenger is onDoor(text), called from the search bar that appears
// after pressing and holding the logo, and onShape(points, area), a finger dragged over the home page or the board. Nothing here mentions messages or codes.
import { LEVELS, levelOf, newPuzzle, dailyPuzzle, PEERS } from "./engine.js";
import { Game } from "./game.js";
import { load, save } from "./store.js";
import { follow } from "../swipe.js";

const DEFAULTS = { sound: true, vibrate: true, timer: true, showMistakes: true, autoNotes: true, hlArea: true, hlSame: true, hideDone: true, keepOn: false, limit: 3, theme: "system" };
const TOGGLES = [["sound", "Sound"], ["vibrate", "Vibration"], ["timer", "Show timer"], ["showMistakes", "Show mistakes as you play"], ["autoNotes", "Remove notes automatically"],
  ["hlArea", "Highlight row, column and box"], ["hlSame", "Highlight same numbers"], ["hideDone", "Hide numbers you have finished"], ["keepOn", "Keep screen on"]];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const p2 = n => String(n).padStart(2, "0");
const clock = s => (s >= 3600 ? `${Math.floor(s / 3600)}:${p2(Math.floor(s / 60) % 60)}:${p2(s % 60)}` : `${p2(Math.floor(s / 60))}:${p2(s % 60)}`);
const ymd = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const fromYmd = s => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const dayMonth = s => { const d = fromYmd(s); return `${d.getDate()} ${MONTHS[d.getMonth()]}`; };
const num = n => Number(n).toLocaleString("en-US");
const freshStats = () => ({ started: 0, won: 0, perfect: 0, best: null, total: 0, streak: 0, bestStreak: 0 });
const svg = (d, w = 24, extra = "") => `<svg class="sd-i" width="${w}" height="${w}" viewBox="0 0 24 24" aria-hidden="true" ${extra}>${d}</svg>`;
const I = {
  logo: `<svg width="36" height="36" viewBox="0 0 36 36" aria-hidden="true"><rect width="36" height="36" rx="10" class="sd-logo-bg"/><path d="M14 7v22M22 7v22M7 14h22M7 22h22" class="sd-logo-ln" stroke-width="1.6" stroke-linecap="round"/><rect x="22.8" y="7.8" width="5.4" height="5.4" rx="1.4" fill="#E23B26"/></svg>`,
  gear: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
  back: svg('<path d="M15 5l-7 7 7 7"/>'),
  next: svg('<path d="M9 5l7 7-7 7"/>', 20),
  prev: svg('<path d="M15 5l-7 7 7 7"/>', 20),
  pause: '<svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1.5" class="sd-fill"/><rect x="14" y="5" width="4" height="14" rx="1.5" class="sd-fill"/></svg>',
  undo: svg('<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>', 25),
  erase: svg('<path d="M20 20H9L4.5 15.5a2 2 0 0 1 0-2.8l8.2-8.2a2 2 0 0 1 2.8 0l4 4a2 2 0 0 1 0 2.8L12 18.8"/><path d="M8.5 9l6.5 6.5"/>', 25),
  pencil: svg('<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4z"/><path d="M13.5 6.5l4 4"/>', 25),
  bulb: svg('<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.6 10.8c.7.5 1.1 1.3 1.1 2.2h5c0-.9.4-1.7 1.1-2.2A6 6 0 0 0 12 3z"/>', 25),
  grid: svg('<rect x="3.5" y="3.5" width="17" height="17" rx="4"/><path d="M9.5 3.5v17M14.5 3.5v17M3.5 9.5h17M3.5 14.5h17"/>'),
  cal: svg('<rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/>'),
  chart: svg('<path d="M5 20V11M12 20V4M19 20v-6"/>'),
  search: svg('<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>', 18),
  x: svg('<path d="M6 6l12 12M18 6L6 18"/>', 22),
  share: svg('<path d="M12 3v13M7 8l5-5 5 5M5 14v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5"/>', 18),
  trophy: '<svg width="44" height="44" viewBox="0 0 44 44" fill="none" aria-hidden="true"><path d="M14 9h16v8a8 8 0 0 1-16 0V9z" stroke="#E23B26" stroke-width="2"/><path d="M14 12H9.5a4.5 4.5 0 0 0 4.7 6.2M30 12h4.5a4.5 4.5 0 0 1-4.7 6.2M22 25v6M16 35h12M18 31h8" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
};

export function mountSudoku({ root, native = () => undefined, onDoor = () => {}, onShape = () => {}, today = () => new Date() }) {
  const st = {
    view: "home", slot: "game", notes: false, paused: false, sheet: null, shown: false, searching: false,
    settings: { ...DEFAULTS, ...load("settings", {}) }, stats: load("stats", {}), daily: load("daily", { solved: {} }),
    games: { game: Game.from(load("game", null)), dgame: Game.from(load("dgame", null)) },
    month: null, daySel: null, tab: "medium", result: null,
  };
  if (!st.daily.solved) st.daily.solved = {};
  const cur = () => st.games[st.slot];
  const statOf = lv => (st.stats[lv] = { ...freshStats(), ...(st.stats[lv] || {}) });
  const saveGame = () => { const g = cur(); if (g) save(st.slot, g.toJSON()); };
  const dark = () => st.settings.theme === "dark" || (st.settings.theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  const opts = () => ({ notesMode: st.notes, autoNotes: st.settings.autoNotes, checkMistakes: st.settings.showMistakes, limit: st.settings.showMistakes ? st.settings.limit : 0 });

  // ---------- sound and touch feedback ----------
  let ac = null;
  function tone(freq, dur, when = 0, type = "sine", vol = 0.05) {
    if (!st.settings.sound) return;
    try {
      ac = ac || new (window.AudioContext || window.webkitAudioContext)();
      const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + when;
      o.type = type; o.frequency.value = freq;
      g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(ac.destination); o.start(t); o.stop(t + dur + 0.02);
    } catch {}
  }
  const buzz = ms => { if (st.settings.vibrate) try { navigator.vibrate?.(ms); } catch {} };

  // ---------- screens ----------
  function home() {
    const now = today(), t = ymd(now), m = monthProgress(now.getFullYear(), now.getMonth());
    const g = st.games.game, live = g && !g.over();
    const lv = (g && g.level) || "medium", s = statOf(lv);
    let ring = "";
    if (live) {
      const blanks = g.given.filter(x => !x).length, done = g.values.filter((v, i) => !g.given[i] && v === g.answer(i)).length;
      const pct = blanks ? Math.round((done / blanks) * 100) : 0, off = 144.5 * (1 - pct / 100);
      ring = `<button id="sd-continue" class="sd-card sd-cont" data-a="continue">
        <svg width="54" height="54" viewBox="0 0 54 54" aria-hidden="true"><circle cx="27" cy="27" r="23" fill="none" class="sd-ring-bg" stroke-width="5"/><circle cx="27" cy="27" r="23" fill="none" class="sd-ring" stroke-width="5" stroke-linecap="round" stroke-dasharray="144.5" stroke-dashoffset="${off.toFixed(1)}" transform="rotate(-90 27 27)"/><text x="27" y="31.5" text-anchor="middle" font-size="13" font-weight="600" class="sd-fill">${pct}%</text></svg>
        <span class="sd-cont-t"><b>Continue game</b><span>${esc(levelOf(g.level).name)} · ${clock(g.seconds)} · ${g.mistakes} mistake${g.mistakes === 1 ? "" : "s"}</span></span>${I.next}</button>`;
    }
    return `<section class="sd-home${st.searching ? " sd-searching" : ""}">
      <header class="sd-top">
        <button id="sd-logo" class="sd-logo" aria-label="Sudoku">${I.logo}</button>
        <form id="sd-search" class="sd-search" ${st.searching ? "" : "hidden"} autocomplete="off"><label class="sd-field">${I.search}<input id="sd-q" type="text" placeholder="Search" aria-label="Search" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="search"></label><button type="button" class="sd-cancel" data-a="search-cancel">Cancel</button></form>
        <button class="sd-ibtn" data-a="settings" aria-label="Settings">${I.gear}</button>
      </header>
      <div class="sd-dim">
        <p class="sd-eyebrow">${WEEKDAYS[now.getDay()]}, ${now.getDate()} ${MONTHS[now.getMonth()]}</p>
        <h1 class="sd-title">Sudoku</h1>
        <button class="sd-dcard" data-a="daily">
          <span class="sd-dcard-top"><span><span class="sd-dcard-l">Daily challenge</span><span class="sd-dcard-d">${esc(dayMonth(t))}</span></span>${I.trophy}</span>
          <span class="sd-bar"><i style="width:${m.pct}%"></i></span>
          <span class="sd-dcard-b"><span>${m.done} of ${m.days} solved for the ${MONTHS[now.getMonth()]} trophy</span><b>${st.daily.solved[t] ? "Solved" : "Play"}</b></span>
        </button>
        ${ring}
        <div class="sd-two">
          <button class="sd-card sd-mini" data-a="stats"><span>Win streak</span><b>${s.streak}</b></button>
          <button class="sd-card sd-mini" data-a="stats"><span>Best · ${esc(levelOf(lv).name)}</span><b>${s.best == null ? "—" : clock(s.best)}</b></button>
        </div>
      </div>
      <div class="sd-grow"></div>
      <button id="sd-new" class="sd-btn sd-ink" data-a="new">New game</button>
      ${tabs("play")}
    </section>`;
  }
  function tabs(on) {
    const t = (id, label, icon) => `<button data-a="${id}" ${on === id ? 'aria-current="page" class="on"' : ""}>${icon}${label}</button>`;
    return `<nav class="sd-tabs" aria-label="Sections">${t("play", "Play", I.grid)}${t("daily", "Daily", I.cal)}${t("stats", "Stats", I.chart)}</nav>`;
  }
  function board() {
    const g = cur(), sel = g.sel, sv = sel >= 0 ? g.values[sel] : 0, peers = sel >= 0 ? new Set(PEERS[sel]) : new Set(), s = st.settings;
    let cells = "";
    for (let i = 0; i < 81; i++) {
      const v = g.values[i], r = Math.floor(i / 9), c = i % 9, cls = ["sd-cell", g.given[i] ? "sd-given" : "sd-user"];
      if (c === 2 || c === 5) cls.push("sd-c3"); if (r === 2 || r === 5) cls.push("sd-r3"); if (c === 8) cls.push("sd-cl"); if (r === 8) cls.push("sd-rl");
      if (s.showMistakes && g.wrong(i)) cls.push("sd-wrong");
      if (i === sel) cls.push("sd-sel"); else if (s.hlSame && sv && v === sv) cls.push("sd-same"); else if (s.hlArea && peers.has(i)) cls.push("sd-peer");
      let inner = v ? String(v) : "";
      if (!v && g.notes[i]) { inner = '<span class="sd-notes">'; for (let d = 1; d <= 9; d++) inner += `<span class="sd-note">${g.notes[i] & (1 << d) ? d : ""}</span>`; inner += "</span>"; }
      cells += `<button class="${cls.join(" ")}" data-i="${i}" role="gridcell" aria-label="Row ${r + 1}, column ${c + 1}, ${v || "empty"}">${inner}</button>`;
    }
    return `<div class="sd-board${st.paused ? " sd-hidden" : ""}" role="grid" aria-label="Sudoku board">${cells}</div>`;
  }
  function game() {
    const g = cur(), s = st.settings, lv = levelOf(g.level).name;
    let keys = "";
    for (let d = 1; d <= 9; d++) {
      const left = 9 - g.filled(d), gone = s.hideDone && !left;
      keys += `<button class="sd-key${gone ? " sd-done" : ""}" data-d="${d}" aria-label="Number ${d}, ${left} left" ${gone ? 'tabindex="-1"' : ""}><b>${d}</b><small>${left || ""}</small></button>`;
    }
    const mistakes = !s.showMistakes ? "–" : s.limit ? `${g.mistakes}/${s.limit}` : String(g.mistakes);
    return `<section class="sd-game">
      <header class="sd-gtop"><button class="sd-ibtn" data-a="home" aria-label="Back">${I.back}</button><h1 class="sd-gtitle">${esc(g.daily ? `${lv} · ${dayMonth(g.daily)}` : lv)}</h1><button id="sd-pause" class="sd-ibtn" data-a="pause" aria-label="Pause">${I.pause}</button></header>
      <div class="sd-three"><div>Mistakes<b id="sd-mistakes" class="${s.showMistakes && g.mistakes ? "sd-red" : ""}">${mistakes}</b></div><div>Score<b id="sd-score">${num(g.score)}</b></div><div ${s.timer ? "" : "hidden"}>Time<b id="sd-timer">${clock(g.seconds)}</b></div></div>
      <div class="sd-grow sd-g1"></div>
      ${board()}
      <div class="sd-grow"></div>
      <div class="sd-tools">
        <button id="sd-undo" data-a="undo"><span>${I.undo}</span>Undo</button>
        <button id="sd-erase" data-a="erase"><span>${I.erase}</span>Erase</button>
        <button id="sd-notes" data-a="notes" aria-pressed="${st.notes}"><span>${I.pencil}</span>Notes<em class="sd-badge${st.notes ? " on" : ""}">${st.notes ? "ON" : "OFF"}</em></button>
        <button id="sd-hint" data-a="hint" ${g.hints ? "" : 'aria-disabled="true"'}><span>${I.bulb}</span>Hint<em class="sd-badge sd-count">${g.hints}</em></button>
      </div>
      <div class="sd-pad">${keys}</div>
    </section>`;
  }
  function solved() {
    const r = st.result || {}, tiles = (r.tiles || "249356781").split("").map((d, i) => `<span${i === 4 ? ' class="on"' : ""}>${d}</span>`).join("");
    return `<section class="sd-solved">
      <header class="sd-stop"><button class="sd-ibtn" data-a="home" aria-label="Close">${I.x}</button></header>
      <div class="sd-tiles" aria-hidden="true">${tiles}</div>
      <h1>Solved</h1>
      <p class="sd-sub">${esc(r.label || "")}</p>
      <div class="sd-res">
        <div><span>Time</span><b id="sd-res-time">${clock(r.seconds || 0)}</b>${r.best ? '<em class="sd-chip">New best</em>' : ""}</div>
        <div><span>Score</span><b id="sd-res-score">${num(r.score || 0)}</b><small>${r.hints ? `${r.hints} hint${r.hints === 1 ? "" : "s"} used` : "No hints used"}</small></div>
        <div><span>Mistakes</span><b>${r.mistakes || 0}</b></div>
        <div><span>Win streak</span><b>${r.streak || 0}</b></div>
      </div>
      <div class="sd-grow"></div>
      <button class="sd-btn sd-light" data-a="new">New game</button>
      <div class="sd-pair"><button class="sd-btn sd-deep" data-a="home">Home</button><button class="sd-btn sd-deep" data-a="share">${I.share}Share</button></div>
    </section>`;
  }
  function monthProgress(y, m) {
    const days = new Date(y, m + 1, 0).getDate(); let done = 0;
    for (let d = 1; d <= days; d++) if (st.daily.solved[`${y}-${p2(m + 1)}-${p2(d)}`]) done++;
    return { days, done, pct: Math.round((done / days) * 100) };
  }
  function daily() {
    const now = today(), t = ymd(now);
    const month = st.month || new Date(now.getFullYear(), now.getMonth(), 1), y = month.getFullYear(), m = month.getMonth();
    const sel = st.daySel || t, prog = monthProgress(y, m), lead = (new Date(y, m, 1).getDay() + 6) % 7;
    const isThis = y === now.getFullYear() && m === now.getMonth();
    const minMonth = new Date(now.getFullYear(), now.getMonth() - 12, 1), canPrev = month > minMonth;
    let cells = "";
    for (let k = 0; k < lead; k++) cells += "<span></span>";
    for (let d = 1; d <= prog.days; d++) {
      const key = `${y}-${p2(m + 1)}-${p2(d)}`, future = key > t, done = !!st.daily.solved[key];
      const cls = ["sd-day", done ? "done" : "", key === t ? "today" : "", key === sel ? "sel" : "", future ? "future" : ""].filter(Boolean).join(" ");
      cells += `<button class="${cls}" ${future ? "disabled" : `data-day="${key}"`} aria-label="${d} ${MONTHS[m]}${done ? ", solved" : future ? ", not yet available" : ", not solved"}"><span>${d}</span></button>`;
    }
    const dg = st.games.dgame, going = dg && dg.daily === sel && !dg.over();
    const cta = going ? `Continue ${dayMonth(sel)}` : st.daily.solved[sel] ? `Play again: ${dayMonth(sel)}` : `Play ${dayMonth(sel)}`;
    return `<section class="sd-daily">
      <header class="sd-ptop"><h1 class="sd-h">Daily challenges</h1><p class="sd-lead">A new puzzle every day. Solve them all to earn the month's trophy.</p></header>
      <div class="sd-trophy">${I.trophy}<div><span>${MONTHS[m]} trophy</span><b>${prog.done === prog.days ? "Trophy earned" : `${prog.done} of ${prog.days} solved`}</b><span class="sd-bar"><i style="width:${prog.pct}%"></i></span></div></div>
      <div class="sd-cal">
        <div class="sd-cal-top"><button class="sd-ibtn" data-a="month-prev" aria-label="Previous month" ${canPrev ? "" : "disabled"}>${I.prev}</button><b>${MONTHS[m]} ${y}</b><button class="sd-ibtn" data-a="month-next" aria-label="Next month" ${isThis ? "disabled" : ""}>${I.next}</button></div>
        <div class="sd-wk"><span>M</span><span>T</span><span>W</span><span>T</span><span>F</span><span>S</span><span>S</span></div>
        <div class="sd-days">${cells}</div>
      </div>
      <div class="sd-grow"></div>
      <button id="sd-daily-play" class="sd-btn sd-ink" data-a="daily-play">${esc(cta)}</button>
      ${tabs("daily")}
    </section>`;
  }
  function stats() {
    const s = statOf(st.tab), rate = s.started ? Math.round((s.won / s.started) * 100) + "%" : "—";
    const rows = list => list.map(([k, v]) => `<div class="sd-row"><span>${k}</span><b>${v}</b></div>`).join("");
    return `<section class="sd-stats">
      <header class="sd-ptop"><h1 class="sd-h">Statistics</h1></header>
      <div class="sd-chips" role="tablist" aria-label="Level">${LEVELS.map(l => `<button role="tab" data-tab="${l.id}" aria-selected="${l.id === st.tab}" class="${l.id === st.tab ? "on" : ""}">${l.name}</button>`).join("")}</div>
      <div class="sd-scroll">
        <section class="sd-group"><h2>Games</h2>${rows([["Started", s.started], ["Won", s.won], ["Win rate", rate], ["Wins with no mistakes", s.perfect]])}</section>
        <section class="sd-group"><h2>Time</h2>${rows([["Best time", s.best == null ? "—" : clock(s.best)], ["Average time", s.won ? clock(Math.round(s.total / s.won)) : "—"]])}</section>
        <section class="sd-group"><h2>Streaks</h2>${rows([["Current win streak", s.streak], ["Best win streak", s.bestStreak]])}</section>
        <button class="sd-link" data-a="reset-stats">Reset statistics</button>
      </div>
      ${tabs("stats")}
    </section>`;
  }
  function settings() {
    const s = st.settings;
    const sw = ([k, label]) => `<div class="sd-row"><span>${label}</span><button class="sd-switch" role="switch" aria-checked="${!!s[k]}" aria-label="${label}" data-set="${k}"><span></span></button></div>`;
    const th = [["light", "Light"], ["dark", "Dark"], ["system", "Match phone"]].map(([k, n]) => `<button role="radio" aria-checked="${s.theme === k}" data-theme="${k}" class="${s.theme === k ? "on" : ""}">${n}</button>`).join("");
    return `<section class="sd-settings">
      <header class="sd-gtop sd-left"><button class="sd-ibtn" data-a="home" aria-label="Back">${I.back}</button><h1 class="sd-h2">Settings</h1></header>
      <div class="sd-scroll">
        <section class="sd-group">${TOGGLES.map(sw).join("")}<button class="sd-row sd-rowbtn" data-a="limit"><span>Mistake limit</span><span class="sd-muted">${s.limit ? `${s.limit} mistakes` : "Off"} ›</span></button></section>
        <section class="sd-group"><div class="sd-row sd-col"><span>Theme</span><div class="sd-seg" role="radiogroup" aria-label="Theme">${th}</div></div></section>
        <section class="sd-group"><button class="sd-row sd-rowbtn" data-a="how"><span>How to play</span><span class="sd-muted">›</span></button><div class="sd-row"><span>About Sudoku</span><span class="sd-muted">Version ${esc(native("version") || "2.0")}</span></div></section>
      </div>
    </section>`;
  }
  function sheet() {
    const g = cur();
    switch (st.sheet) {
      case "new": return `<h2>New game</h2><p class="sd-lead">Pick how hard the puzzle should be.</p>
        ${LEVELS.map((l, i) => `<button class="sd-lv" data-level="${l.id}"><span class="sd-bars" aria-hidden="true">${[0, 1, 2, 3, 4, 5].map(k => `<i class="${k <= i ? (i >= 4 ? "hot" : "on") : ""}"></i>`).join("")}</span><span class="sd-lv-t"><b class="sd-lv-name">${l.name}</b><span>${["Warm up", "A little thinking", "Needs notes", "Advanced tricks", "Very few clues", "The toughest we make"][i]}</span></span><span class="sd-lv-best">Best<b>${statOf(l.id).best == null ? "—" : clock(statOf(l.id).best)}</b></span></button>`).join("")}
        <button class="sd-btn sd-soft" data-a="close">Cancel</button>`;
      case "pause": return `<h2>Paused</h2><p class="sd-lead">The board is hidden while the clock is stopped.</p>
        <div class="sd-three sd-in"><div>Time<b>${clock(g.seconds)}</b></div><div>Mistakes<b>${st.settings.limit && st.settings.showMistakes ? `${g.mistakes}/${st.settings.limit}` : g.mistakes}</b></div><div>Score<b>${num(g.score)}</b></div></div>
        <button class="sd-btn sd-ink" data-a="resume">Resume</button><div class="sd-pair"><button class="sd-btn sd-soft" data-a="restart">Restart</button><button class="sd-btn sd-soft" data-a="new">New game</button></div>`;
      case "over": return `<h2>Game over</h2><p class="sd-lead">You made ${g.mistakes} mistakes.${g.secondChance ? "" : " You can keep going once with a second chance."}</p>
        ${g.secondChance ? "" : '<button class="sd-btn sd-ink" data-a="second">Second chance</button>'}<button class="sd-btn ${g.secondChance ? "sd-ink" : "sd-soft"}" data-a="new">New game</button>`;
      case "reset": return `<h2>Reset statistics?</h2><p class="sd-lead">This clears your games, times and streaks for every level. Daily progress stays.</p>
        <button class="sd-btn sd-ink" data-a="reset-yes">Reset</button><button class="sd-btn sd-soft" data-a="close">Cancel</button>`;
      case "how": return `<h2>How to play</h2>
        <p class="sd-lead">Fill the grid so every row, every column and every 3 × 3 box has the numbers 1 to 9, each exactly once.</p>
        <ul class="sd-how"><li>Tap a square, then tap a number to place it.</li><li>Turn on Notes to jot down numbers that might fit.</li><li>A wrong number counts as a mistake. With the mistake limit on, three mistakes end the game.</li><li>Stuck? A hint fills in one square. You get 3 per game.</li><li>Undo takes back your last move. Erase clears a square.</li><li>A new daily puzzle arrives every day. Solve a whole month to earn its trophy.</li></ul>
        <button class="sd-btn sd-ink" data-a="close">Got it</button>`;
      default: return "";
    }
  }
  function render() {
    const view = st.view === "game" && cur() ? game() : st.view === "solved" ? solved() : st.view === "daily" ? daily() : st.view === "stats" ? stats() : st.view === "settings" ? settings() : home();
    root.innerHTML = `<div class="sd${dark() ? " sd-dark" : ""}"><div class="sd-view">${view}</div><div class="sd-scrim" ${st.sheet ? "" : "hidden"} data-a="scrim"></div><div id="sd-sheet" class="sd-sheet" role="dialog" aria-modal="true" ${st.sheet ? "" : "hidden"}>${sheet()}</div></div>`;
    bindLogo();
    if (st.searching) bindSearch();
    keepOn();
  }
  function keepOn() { native("keepScreenOn", !!(st.shown && st.view === "game" && st.settings.keepOn && !st.paused && !st.sheet)); }

  // ---------- the search bar behind the logo ----------
  function bindLogo() {
    const b = root.querySelector("#sd-logo");
    if (!b) return;
    let t = 0, at = null;
    b.addEventListener("pointermove", e => { if (at && Math.hypot(e.clientX - at[0], e.clientY - at[1]) > 12) clearTimeout(t); }); // moving isn't holding
    b.addEventListener("pointerdown", e => { at = [e.clientX, e.clientY]; clearTimeout(t); t = setTimeout(() => { buzz(15); openSearch(); }, 650); });
    ["pointerup", "pointerleave", "pointercancel"].forEach(ev => b.addEventListener(ev, () => clearTimeout(t)));
    b.addEventListener("contextmenu", e => e.preventDefault());
  }
  function openSearch() {
    if (st.view !== "home" || st.sheet) return;
    st.searching = true; render();
    setTimeout(() => root.querySelector("#sd-q")?.focus(), 30);
  }
  function closeSearch() { if (!st.searching) return; st.searching = false; render(); }
  function bindSearch() {
    const f = root.querySelector("#sd-search"), q = root.querySelector("#sd-q");
    if (!f || !q) return;
    const submit = v => { q.value = ""; q.blur(); st.searching = false; render(); onDoor(v); };
    q.addEventListener("input", () => { if (q.value.length >= 6) submit(q.value.slice(0, 6)); });
    f.addEventListener("submit", e => { e.preventDefault(); if (q.value) submit(q.value.slice(0, 6)); });
  }

  // ---------- playing ----------
  function startGame(level) {
    const prev = st.games.game;
    if (prev && !prev.done) statOf(prev.level).streak = 0; // leaving a game unfinished breaks the streak
    const p = newPuzzle(level);
    st.games.game = Game.create(p); st.slot = "game";
    statOf(level).started++; save("stats", st.stats);
    open("game");
  }
  function startDaily(date) {
    const dg = st.games.dgame;
    st.slot = "dgame";
    if (!(dg && dg.daily === date && !dg.over())) {
      if (dg && !dg.done) statOf(dg.level).streak = 0;
      const p = dailyPuzzle(date);
      st.games.dgame = Game.create({ level: p.level, puzzle: p.puzzle, solution: p.solution, daily: date });
      statOf(p.level).started++; save("stats", st.stats);
    }
    open("game");
  }
  function open(view) { st.view = view; st.sheet = null; st.paused = false; st.notes = false; st.searching = false; saveGame(); render(); }
  function act(fn) {
    const g = cur(); if (!g) return;
    const wasDone = g.done, wasLost = g.lost;
    const r = fn(g);
    if (r === "wrong") { tone(180, 0.14, 0, "square", 0.03); buzz(40); }
    else if (r === "placed") tone(660, 0.05);
    saveGame();
    if (g.done && !wasDone) return win(g);
    if (g.lost && !wasLost) { tone(140, 0.3, 0, "square", 0.03); buzz([40, 60, 40]); st.sheet = "over"; }
    render();
  }
  function win(g) {
    const s = statOf(g.level);
    const best = s.best == null || g.seconds < s.best;
    s.won++; s.total += g.seconds; if (!g.mistakes) s.perfect++;
    if (best) s.best = g.seconds;
    s.streak++; s.bestStreak = Math.max(s.bestStreak, s.streak);
    save("stats", st.stats);
    if (g.daily) { st.daily.solved[g.daily] = true; save("daily", st.daily); }
    const box = [0, 1, 2, 9, 10, 11, 18, 19, 20].map(i => g.solution[i]).join("");
    st.result = { seconds: g.seconds, score: g.score, mistakes: g.mistakes, hints: 3 - g.hints, best, streak: s.streak, tiles: box,
      label: `${levelOf(g.level).name} · ${dayMonth(g.daily || ymd(today()))}` };
    [523, 659, 784, 1047].forEach((f, k) => tone(f, 0.18, k * 0.11));
    buzz([30, 50, 30]);
    st.view = "solved"; st.sheet = null; render();
  }
  function share() {
    const r = st.result || {};
    const text = `I solved a ${r.label ? r.label.split(" · ")[0] : ""} Sudoku in ${clock(r.seconds || 0)}.`;
    if (native("share", text) === true) return;
    try { navigator.share?.({ text }); } catch {}
  }

  // ---------- taps ----------
  root.addEventListener("click", e => {
    const el = e.target.closest("[data-a],[data-i],[data-d],[data-level],[data-day],[data-tab],[data-set],[data-theme]");
    if (!el || !root.contains(el) || el.disabled) return;
    const d = el.dataset;
    if (d.i != null) { const g = cur(); if (g && !g.over() && !st.paused) { g.select(+d.i); saveGame(); render(); } return; }
    if (d.d != null) return act(g => g.input(+d.d, opts()));
    if (d.level) return startGame(d.level);
    if (d.day) { st.daySel = d.day; return render(); }
    if (d.tab) { st.tab = d.tab; return render(); }
    if (d.set) { st.settings[d.set] = !st.settings[d.set]; save("settings", st.settings); return render(); }
    if (d.theme) { st.settings.theme = d.theme; save("settings", st.settings); return render(); }
    const g = cur();
    switch (d.a) {
      case "new": st.view = "home"; st.paused = false; st.sheet = "new"; return render();
      case "continue": st.slot = "game"; return open("game");
      case "play": case "home": st.view = "home"; st.sheet = null; st.paused = false; saveGame(); return render();
      case "daily": st.view = "daily"; st.month = null; st.daySel = null; return render();
      case "stats": st.view = "stats"; st.tab = (st.games.game && st.games.game.level) || st.tab; return render();
      case "settings": st.view = "settings"; return render();
      case "close": case "scrim": if (st.sheet === "pause") st.paused = false; if (st.sheet === "over") return; st.sheet = null; return render();
      case "pause": if (g && !g.over()) { st.paused = true; st.sheet = "pause"; saveGame(); render(); } return;
      case "resume": st.paused = false; st.sheet = null; return render();
      case "restart": if (g) { st.games[st.slot] = Game.create({ level: g.level, puzzle: g.puzzle, solution: g.solution, daily: g.daily }); } return open("game");
      case "undo": return act(x => x.undo());
      case "erase": return act(x => x.erase({ checkMistakes: st.settings.showMistakes }));
      case "notes": st.notes = !st.notes; return render();
      case "hint": return act(x => { const i = x.hint(); return i >= 0 ? "placed" : "ignored"; });
      case "second": if (g && g.useSecondChance(st.settings.limit || 3)) { st.sheet = null; saveGame(); } return render();
      case "share": return share();
      case "month-prev": case "month-next": {
        const now = today(), m = st.month || new Date(now.getFullYear(), now.getMonth(), 1);
        st.month = new Date(m.getFullYear(), m.getMonth() + (d.a === "month-next" ? 1 : -1), 1);
        const t = ymd(now), last = ymd(new Date(st.month.getFullYear(), st.month.getMonth() + 1, 0));
        st.daySel = last < t ? last : t; return render();
      }
      case "daily-play": return startDaily(st.daySel || ymd(today()));
      case "reset-stats": st.sheet = "reset"; return render();
      case "reset-yes": st.stats = {}; save("stats", st.stats); st.sheet = null; return render();
      case "limit": st.settings.limit = st.settings.limit ? 0 : 3; save("settings", st.settings); return render();
      case "how": st.sheet = "how"; return render();
      case "search-cancel": return closeSearch();
    }
  });

  // A finger dragged over the board or the home page selects nothing and shows nothing.
  follow(root, e => (st.sheet || st.searching ? null : st.view === "home" ? e.target.closest(".sd-home") : st.view === "game" && !st.paused ? e.target.closest(".sd-board") : null), onShape);

  // ---------- clock ----------
  setInterval(() => {
    const g = cur();
    if (!st.shown || st.view !== "game" || st.paused || st.sheet || !g || g.over() || document.visibilityState !== "visible") return;
    g.tick(); saveGame();
    const t = root.querySelector("#sd-timer"); if (t) t.textContent = clock(g.seconds);
  }, 1000);
  try { matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { if (st.settings.theme === "system" && st.shown) render(); }); } catch {}

  return {
    show() { root.hidden = false; st.shown = true; render(); },
    hide() { st.shown = false; st.searching = false; root.hidden = true; native("keepScreenOn", false); },
    shown: () => st.shown,
    // Android back button: sheet, then search bar, then back to home. False when there is nothing to close.
    back() {
      if (st.searching) { closeSearch(); return true; }
      if (st.sheet) { if (st.sheet === "pause") st.paused = false; if (st.sheet === "over") { st.view = "home"; } st.sheet = null; render(); return true; }
      if (st.view !== "home") { st.view = "home"; st.paused = false; saveGame(); render(); return true; }
      return false;
    },
    // The app went to the background: stop the clock behind a pause sheet and close the search bar.
    pause() {
      st.searching = false;
      const g = cur();
      if (st.view === "game" && g && !g.over() && !st.sheet) { st.paused = true; st.sheet = "pause"; }
      saveGame();
      if (st.shown) render();
    },
  };
}
