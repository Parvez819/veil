# Sudoku Cover Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Veil looks and works like a full Sudoku game; holding the logo and typing the right 6-digit code in a plain search bar opens the messenger, anything else closes the app like a crash.

**Architecture:** A Sudoku layer (`#sudoku`, fixed, above everything) is mounted in the same WebView as the messenger. Pure game logic (`engine.js`, `game.js`) and the door (`door.js`) are DOM-free and unit-tested in Node; `ui.js` renders the game; `app.js` decides when the layer shows and holds back messaging side effects while it does. Android gets a new name, icon, neutral notifications and a `crash()` bridge.

**Tech Stack:** Vanilla JS (esbuild IIFE), WebCrypto PBKDF2, Playwright browser tests with the mock backend, C for the offline puzzle generator, Java (Android WebView), sharp for icons.

**Spec:** `docs/superpowers/specs/2026-12-20-sudoku-cover-design.md`

## Global Constraints

- App name exactly `Sudoku`; package `app.veil.chat` unchanged.
- Levels in order: Easy, Medium, Hard, Expert, Master, Extreme. 3 hints per game. Mistake limit 3 (setting: 3 or Off).
- Door: placeholder `Search`, no label, normal text keyboard; check at 6 characters or Enter with any text; wrong → crash, never an error message.
- Lockout: 5 wrong within 10 minutes → any code crashes until 10 minutes pass; tries during lockout logged, never extend it.
- Door hash: PBKDF2-SHA256, 100,000 rounds, 16-byte random salt, stored on the phone only.
- Notifications: title `Your daily puzzle is ready`, text `Keep your streak going.`; no names; launcher badge always 0.
- Nothing in the Sudoku layer may say "Veil" or mention messages or codes.
- Release publishes both `veil.apk` and `Sudoku.apk`.

## Review Focus

- One owner typo then the right code: the app crashes once, then the right code opens messages (no lockout below 5). → Task 3 test `typo then right code opens`.
- Autofill or fast typing past 6 characters (`48291699`): only the first 6 are checked. → Task 6 test `long input checks first six`.
- App killed mid-game: reopening resumes the same puzzle, entries, notes, mistakes and time. → Task 4 test `reload resumes game`.
- A message arriving while Sudoku shows: no toast naming anyone, title stays `Sudoku`, no read receipt. → Task 6 test `messages stay silent behind Sudoku`.
- Leaving during first-run sign-up (to read the verification email) before a code exists: the messenger stays put, no Sudoku layer. → Task 6 test `no code, no cover`.

---

### Task 1: Puzzle bank and engine

**Files:**
- Create: `tools/gen-puzzles.c`, `web/sudoku/bank.js`, `web/sudoku/engine.js`
- Test: `tests/sudoku-engine.test.mjs`

**Interfaces:**
- Produces (`engine.js`): `LEVELS` = `[{id:"easy",name:"Easy",mult:1},…,{id:"extreme",name:"Extreme",mult:6}]`; `solve(p: string): string|null` (81 chars, `0` = blank); `countSolutions(p: string, limit=2): number`; `rng(seed: number): () => number` (mulberry32); `seedOf(s: string): number`; `shuffle(p: string, r): string` (relabel digits, swap rows in bands, bands, columns in stacks, stacks, transpose 50%); `newPuzzle(levelId, r = Math.random): {level, puzzle, solution}`; `dailyLevel(dateStr): levelId` (Mon,Tue easy; Wed,Thu medium; Fri,Sat hard; Sun expert); `dailyPuzzle(dateStr): {level, puzzle, solution, date}`.
- Produces (`bank.js`): `BANK = {easy:[…], …, extreme:[…]}`, 40 puzzles per level.

- [ ] **Step 1:** Write `tests/sudoku-engine.test.mjs`: every bank puzzle has exactly one solution (`countSolutions === 1`); clue counts Easy 38–42, Medium 32–35, Hard 28–31, Expert 25–27, Master 23–24, Extreme ≤22; `shuffle` keeps clue count and uniqueness and its solution is a valid grid; `dailyPuzzle("2026-12-20")` equals itself on a second call and is `expert` (Sunday); `newPuzzle("hard").solution === solve(puzzle)`.
- [ ] **Step 2:** Run `node tests/sudoku-engine.test.mjs` → fails (modules missing).
- [ ] **Step 3:** `gen-puzzles.c`: random full grid, remove cells in random order keeping uniqueness, grade with a singles solver and a "medium" solver (singles + locked candidates + naked pairs). Easy/Medium: stop at a random target in range, must be singles-solvable. Hard: target 28–31, not singles-solvable, medium-solvable. Expert: target 25–27, not singles-solvable. Master: minimal 23–24, not medium-solvable. Extreme: minimal ≤22, not medium-solvable. Print 40 per level; write `bank.js` from the output. Implement `engine.js` with a bitmask backtracking solver.
- [ ] **Step 4:** Run the test → all pass.
- [ ] **Step 5:** Commit.

### Task 2: Game logic

**Files:**
- Create: `web/sudoku/game.js`
- Test: `tests/sudoku-engine.test.mjs` (game section)

**Interfaces:**
- Consumes: `newPuzzle`, `LEVELS` (Task 1).
- Produces: `class Game` with `static create({level, puzzle, solution, daily=null})`, `static from(json)`, `toJSON()`; fields `level, puzzle, solution, values: number[81], notes: number[81]` (bitmask), `given: boolean[81]`, `sel, mistakes, hints (left, starts 3), seconds, score, secondChance (bool used), daily, done, lost`; methods `select(i)`, `input(d, {notesMode, autoNotes=true, checkMistakes=true, limit=3}) → "placed"|"wrong"|"note"|"ignored"`, `erase()`, `undo()`, `hint() → index|-1`, `tick(sec=1)`, `filled(d) → count of correct d`, `isSolved()`, `useSecondChance()` (sets mistakes to limit-1 once).
- Scoring: correct placement `+ 50 * mult`; on solve add `max(0, 600*mult - seconds)`.

- [ ] **Step 1:** Tests: wrong entry counts a mistake and stays red-flagged; reaching 3 mistakes sets `lost`; `useSecondChance` once only; notes toggle bits and are cleared from peers when a correct number is placed (autoNotes); `undo` restores values, notes, and does not undo mistakes; `hint` fills the selected wrong or empty cell (else first one) with the solution and decrements hints, no points; `erase` never touches givens; solving sets `done`; `from(toJSON())` round-trips; `checkMistakes:false` records no mistakes and no `lost`.
- [ ] **Step 2:** Run → fails.
- [ ] **Step 3:** Implement `game.js`; history entries store `{values, notes}` snapshots, capped at 100.
- [ ] **Step 4:** Run → pass. **Step 5:** Commit.

### Task 3: The door

**Files:**
- Create: `web/door.js`, `web/sudoku/store.js`
- Test: `tests/door.test.mjs`

**Interfaces:**
- Produces (`store.js`): `ns()` (returns `globalThis.__veilNS || ""`), `load(key, fallback)`, `save(key, value)`, `drop(key)` over localStorage with the prefix.
- Produces (`door.js`): `hasCode(): boolean`; `isWeakCode(c): boolean`; `async setCode(c)` (stores `{v:1,salt,hash}` under `door`); `async check(text, now=Date.now()) → "open"|"crash"`; `failsSinceOpen(): number` (and resets after reading via `takeFails()`); keys `door`, `door:fails` (timestamps), `door:opened`.

- [ ] **Step 1:** Tests (Node with WebCrypto, in-memory localStorage shim): weak codes `000000 111111 123456 654321 012345 121212 123123` refused, `482916` accepted; right code → `open`; wrong → `crash`; **typo then right code opens**; 5 wrongs within 10 min then right → `crash`; at +10 min + 1 s right → `open`; tries during lockout don't extend it; `takeFails()` reports wrongs since last open then 0.
- [ ] **Step 2:** Run → fails. **Step 3:** Implement. **Step 4:** Run → pass. **Step 5:** Commit.

### Task 4: Sudoku screens: home, new game, play, pause, solved, game over

**Files:**
- Create: `web/sudoku/ui.js`, `web/sudoku.css`
- Modify: `web/index.html` (link `sudoku.css`, `<div id="sudoku" hidden>`, `<title>Sudoku</title>`), `build.mjs` (copy `sudoku.css`), `web/main.js`, `tests/main-test.js`
- Test: `tests/sudoku-ui.mjs`

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces: `mountSudoku({ root, native, onDoor(text) })` → `{ show(), hide(), shown(), back(): boolean, pause() }`. `onDoor` is called by the search bar (Task 6 wires it). Element ids used by tests: `#sd-logo`, `#sd-new`, `#sd-continue`, `.sd-cell[data-i]`, `.sd-key[data-d]`, `#sd-undo #sd-erase #sd-notes #sd-hint #sd-pause`, `#sd-timer`, `#sd-mistakes`, `#sd-score`, sheet `#sd-sheet`.
- Look: as the approved canvas (paper `#F6F5F4`, ink `#141117`, accent `#E23B26`, entered digits `#2B59C3`, Instrument Serif headings, Geist body).

- [ ] **Step 1:** Browser tests: home shows `Sudoku`, New game sheet lists the 6 levels; picking Medium opens a board with 81 cells and Medium title; tapping a cell then a key fills it; a wrong key shows red and `#sd-mistakes` reads `1/3`; notes mode puts small digits; pause hides the board and stops the timer; filling from the stored solution reaches the Solved screen with time and score; 3 mistakes shows Game over with "Second chance" once; **reload resumes game** (same entries, mistakes, time ±2 s).
- [ ] **Step 2:** Run → fails. **Step 3:** Implement. **Step 4:** Run → pass. **Step 5:** Commit.

### Task 5: Daily, statistics, settings, how to play

**Files:**
- Modify: `web/sudoku/ui.js`, `web/sudoku.css`
- Test: `tests/sudoku-ui.mjs`

**Interfaces:**
- Produces stored keys `sd:stats` (per level: `started, won, perfect, best, total, streak, bestStreak`), `sd:daily` (`{solved:{"YYYY-MM-DD":true}}`), `sd:settings` (`sound, vibrate, timer, showMistakes, autoNotes, hlArea, hlSame, hideDone, keepOn, limit(3|0), theme("light"|"dark"|"system")`).

- [ ] **Step 1:** Tests: Daily shows the current month, today ringed, future days disabled, Play opens today's daily (same puzzle twice); solving it marks the day solved and counts toward "N of M solved"; Stats tabs switch levels and a win updates Started/Won/Win rate/Best; Reset statistics clears after confirm; each setting persists across reload; Theme Dark adds `.sd-dark`; Hide finished numbers hides a completed key; Show mistakes off records no mistakes; Keep screen on calls `native.keepScreenOn(true)`.
- [ ] **Step 2–5:** Run → fail, implement, pass, commit.

### Task 6: The cover over the messenger

**Files:**
- Modify: `web/app.js`, `web/index.html` (set-code screen `#setcode`, messenger header logo), `web/main.js`, `tests/main-test.js`, `tests/e2e.mjs`, `tests/hidden.mjs`
- Test: `tests/cover.mjs`

**Interfaces:**
- Consumes: `mountSudoku`, `door.*`.
- Produces in `app.js`: `S.front`; `frontOn()` (shows Sudoku, closes sheets/chat/game, locks hidden chats, presence off); `frontOff()` (hides Sudoku, toasts failed attempts from `takeFails()`, runs deferred notification prompt); `seen()` = visible && !S.front, used by read receipts and presence; `toast()` no-ops while `S.front`; title `Sudoku`, badge 0.
- Door UI (in `ui.js`): long press ≥650 ms on `#sd-logo` shows `#sd-search` (input `#sd-q`, Cancel); on 6 characters or Enter with text → `onDoor(text.slice(0,6))`; `onDoor` → `door.check` → `"open"` → `frontOff()`, `"crash"` → `native.crash()` or `location.reload()`.
- First run: after `enter()` with no code → `#setcode` (keypad, enter twice, weak refused) → confirmation sheet ("Go to Sudoku" / "Stay here"). Messenger Settings gets "Secret code" row to change it.
- Messenger header logo: tap → `frontOn()`; hold 650 ms → hidden-chats PIN pad (unchanged).

- [ ] **Step 1:** Tests in `tests/cover.mjs`: first run shows sign-up, then `#setcode`; weak code refused; after setting, pause → Sudoku shows; hold logo → search bar with placeholder `Search` and no other text; tap logo → nothing; right code → messenger; wrong 6 → `crash` recorded; Enter with `abc` → crash; **long input checks first six**; 5 wrongs → right code crashes; after opening, toast "5 failed attempts to open"; **messages stay silent behind Sudoku**; **no code, no cover**; messenger logo tap → Sudoku, hold → hidden PIN pad; Android back in Sudoku game → home → returns false; reload with a code → Sudoku first. Update `e2e.mjs` and `hidden.mjs` helpers to set a code at sign-up and open the door after pauses/reloads.
- [ ] **Step 2:** Run → fails. **Step 3:** Implement. **Step 4:** Run `cover.mjs`, `e2e.mjs`, `hidden.mjs` → all pass. **Step 5:** Commit.

### Task 7: Android name, icon, alerts and release

**Files:**
- Modify: `android/app/src/main/AndroidManifest.xml` (labels `Sudoku`), `MainActivity.java` (bridge `crash()` → `finishAndRemoveTask()` on UI thread; `keepScreenOn(boolean)` → `FLAG_KEEP_SCREEN_ON`), `Notify.java` (fixed title/text from Global Constraints, one notification id, channel name `Daily puzzles`, ignore names), `res/drawable/ic_stat_veil.xml` (grid glyph), `tools/icons.mjs` + regenerated mipmaps, `.github/workflows/build-apk.yml` (also upload `Sudoku.apk`), `web/config.js` (`downloadUrl` → `Sudoku.apk`), invite text in `app.js`, `README.md`.

- [ ] **Step 1:** Grep checks: no `New message from` left in `Notify.java`; manifest has `android:label="Sudoku"`; workflow uploads both names.
- [ ] **Step 2:** Push; GitHub build succeeds; downloaded APK is signed with the release key (SHA-256 starts `8229AA963BB5DBEE`) and contains `#sudoku` and `Your daily puzzle is ready`.
- [ ] **Step 3:** Commit, deliver the APK.
