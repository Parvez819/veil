# Sudoku cover for Veil: design

Approved screens: https://claude.ai/artifact/T33iwiEiTi2ogsfMfLhfLK (canvas "Sudoku app screens").

## Intent and why

Veil must look and work like an ordinary Sudoku game, so someone picking up the phone sees a game, not a messenger.
Messages are reachable only through a secret door: press and hold the Sudoku logo, a plain search bar appears, and the
right 6-digit code opens messages. Anything else typed there closes the app as if it crashed.

## Goals

- A complete Sudoku game: 6 levels (Easy, Medium, Hard, Expert, Master, Extreme), notes, undo, erase, 3 hints,
  mistake limit (3 or off), score, timer, pause that hides the board, solved screen, game over with one second chance,
  daily challenge calendar with a monthly trophy, statistics per level, settings (sound, vibration, timer, show mistakes,
  remove notes automatically, highlight row/column/box, highlight same numbers, hide finished numbers, keep screen on,
  mistake limit, theme light/dark/match phone), how to play, about.
- App name "Sudoku" with a Sudoku icon. Notifications say "Your daily puzzle is ready" / "Keep your streak going." with
  no names, and the launcher shows no unread count.
- The door as above. The code is checked as soon as 6 characters are typed, or on Enter with any text. Normal text
  keyboard, placeholder "Search", no label. A short tap on the logo does nothing.
- Guessing limit: 5 wrong codes within 10 minutes means even the right code closes the app until 10 minutes pass.
  Wrong tries are counted and shown inside messages after the next successful open ("3 failed attempts to open").
- Inside messages: tapping the logo goes back to Sudoku; pressing and holding it still opens the hidden-chats PIN pad.
  Leaving the app always returns to Sudoku.
- First run on a phone with no code: Veil opens straight to its own sign-up / sign-in. Once in, it asks for a 6-digit
  code (twice). Existing installs get the same prompt the first time they open after updating. The code can be changed in
  messages Settings. Forgotten code: clear the app's storage, sign in again, choose a new code.
- Same app underneath: package `app.veil.chat` unchanged, so it installs over Veil as an update and keeps the account,
  chats and notifications. The release also publishes `Sudoku.apk` (keeping `veil.apk` so old links work).

## Non-goals

- No change to encryption, the backend, hidden chats, the decoy PIN or the wrong-PIN Tic-Tac-Toe.
- No online game features (leaderboards, game accounts). Game data stays on the phone.
- Phase 2 (file sharing) and phase 3 (video calling).

## Anti-goals (a failure even if it works)

- Anything in the Sudoku layer that hints at messaging: labels about codes, unread dots or counts, message toasts,
  the word "Veil", names in notifications, message-related prompts while Sudoku is showing.
- A wrong code showing any error message.

## Constraints

- Android WebView app. Android can't be built here; GitHub Actions builds the APK, so Java changes stay small.
- Browser tests use a mock backend where several test "phones" share one browser storage, so device-level storage needs a
  per-page namespace hook in test builds.

## Approaches

1. **Sudoku layer over the existing messenger in the same WebView (chosen).** Messaging keeps running hidden underneath;
   the door shows or hides the Sudoku layer. Smallest change to working messaging code, state is kept, push keeps working.
   Cost: messaging side effects (toasts, prompts, read receipts, presence, title, badge) must be held back while Sudoku
   shows.
2. Separate native Sudoku activity plus the messaging activity. More Java, can't be tested here, more risk.
3. Rebuild the app as a Sudoku app that loads messaging on demand. Large rewrite with risk to working messaging.

## Design details

- **Door code storage:** on the phone only, as a PBKDF2-SHA256 hash (100,000 rounds, random salt) in local storage.
  Never sent to the server. Weak codes (all one digit, straight runs, short repeats like 121212 or 123123) are refused.
- **Crash:** native `finishAndRemoveTask()` (the app disappears from recent apps); in a plain browser, reload.
- **Lockout:** tries during a lockout are logged but don't extend it (same rule as hidden chats).
- **When the Sudoku layer shows:** at launch whenever a code exists, and on every pause. While it shows, messaging
  counts as not visible (no read receipts, presence offline), message toasts are suppressed, the page title is "Sudoku",
  the launcher badge is 0, the notification prompt waits until messages are opened, and notification taps open Sudoku.
- **Android back button in Sudoku:** closes a sheet, then leaves a game for the home screen, then minimizes the app.
- **Puzzles:** a built-in bank of graded puzzles per level, reshuffled on every new game (digit relabelling, row and column
  swaps inside bands and stacks, band and stack swaps, transpose), so the same puzzle never looks repeated. The daily
  puzzle is seeded by the date, with the level set by weekday.
- **Game data:** current game, statistics, daily progress and game settings in local storage.

## Left to the builder

Puzzle grading thresholds, the scoring formula, sound design, the How to play copy and the weak-code list.
