# Veil (shows as "Sudoku")

A private, end-to-end encrypted messenger for Android that looks and works like an ordinary Sudoku game. Messages are encrypted on the phone before they're sent; the server (your own Firebase project) only ever stores scrambled text.

**Download the latest app:** `https://github.com/Parvez819/veil/releases/latest/download/Sudoku.apk` (the old `veil.apk` link still works)

## The Sudoku cover

- On the phone the app is called **Sudoku**, with a Sudoku icon, and it opens as a full Sudoku game: 6 levels, notes, undo, hints, mistakes, daily puzzles with monthly trophies, statistics and settings.
- **To open your messages:** press and hold the Sudoku logo (top left) for about a second. A plain search bar appears. Type your 6-digit secret code. Anything else typed there (or pressing Enter) closes the app as if it had crashed.
- 5 wrong codes within 10 minutes lock the door for 10 minutes, even for the right code. Wrong tries are counted and shown inside messages the next time you open them.
- Leaving the app always returns it to Sudoku. Inside messages, tapping the logo goes back to Sudoku; pressing and holding it opens hidden chats.
- New-message alerts say "Your daily puzzle is ready" and never show a name.
- The first time the app runs on a phone, it opens straight to sign-up / sign-in, then asks you to choose the 6-digit code (change it later in messages Settings). The code is stored only on the phone, as a salted hash.
- **Forgot the code?** Clear the app's storage (Android Settings → Apps → Sudoku → Storage → Clear storage), open it, sign in again with your email, password and recovery passcode, and choose a new code. Your chats come back.

## What it does

- **Real-time chat**: instant delivery, typing indicator, replies, sent / delivered / read ticks
- **End-to-end encryption**: per-chat AES-256-GCM keys agreed with ECDH P-256; who-talks-to-whom is masked with opaque stream IDs
- **Find friends by verified email**, with message requests from people who aren't in your contacts, and blocking
- **Disappearing messages** (5 minutes to 7 days) and **delete for everyone**
- **Security codes** to verify contacts, with a warning if a contact's code changes
- **Hidden chats** behind a secret 4-digit PIN (typed into the messages search, or press and hold the logo inside messages). They lock when you leave the app or after 90 seconds idle. A decoy PIN opens its own separate space, wrong PINs on the logo open a Tic-Tac-Toe game, and you get intruder alerts and lockouts
- **Screenshots and recent apps:** Block screenshots (on by default) stops screenshots of hidden chats while they are open; it has no effect elsewhere. Normal chats and Sudoku can always be screenshotted. Android's recent-apps card is blank for normal and hidden chats, and normal for Sudoku.
- **Recovery passcode**: your private key is backed up encrypted with a passcode only you know, so you can move to a new phone

## Install it on a phone

1. Open the download link above on an Android phone.
2. Tap the downloaded `Sudoku.apk`. If Android asks, allow installing apps from your browser or file manager.
3. Open Veil, create an account, verify your email, and set a recovery passcode.

To update, download and install the new `Sudoku.apk` the same way; your account and chats stay.

## Invite people

In the app: **Settings > Invite a friend** (or **New chat > Invite a friend**). It opens Android's share sheet with the download link and your email, ready to send over WhatsApp, SMS or anything else. Friends add you with **New chat > Add by email**.

## Make changes

Every change pushed to the `main` branch automatically builds a new signed APK and publishes it as the latest release (see the **Actions** tab for progress; it takes about 5 minutes).

- **Small edits** (text, colors): open a file on github.com, tap the pencil icon, edit, then **Commit changes**.
- **Bigger changes**: on a computer, press `.` on the repo page to open a full editor in the browser, or clone the repo and use any editor or AI coding assistant.

Where things live:

| Path | What it is |
|---|---|
| `web/index.html` | Screens, layout and styles |
| `web/app.js` | App behavior: chats, contacts, hidden chats, settings |
| `web/crypto.js` | All encryption (change with great care) |
| `web/backend-firebase.js` | Talks to Firebase (sign-in + database) |
| `web/config.js` | Your Firebase settings and the download link |
| `firestore.rules` | Server security rules (paste into Firebase after changing) |
| `functions/` | The notification sender (deploy with `deploy.sh`) |
| `android/` | The Android app shell (Java WebView, icons, permissions) |
| `.github/workflows/build-apk.yml` | The automatic APK build |
| `tests/` | Local browser tests with a mock server |

Build locally (optional): `npm ci && npm run build`, then open `android/` in Android Studio.

## Firebase setup (one time)

1. Create a project at console.firebase.google.com.
2. **Authentication** > Sign-in method > enable **Email/Password**.
3. **Firestore Database** > create database in **production mode**.
4. **Firestore Database > Rules**: replace everything with the contents of `firestore.rules`, then **Publish**.
5. **Project settings > Your apps > Web**: register an app and copy its config into `web/config.js`.

The Firebase web config is a public identifier, not a secret. Access is controlled by `firestore.rules`.

## Push notifications (one time)

Alerts look like a Sudoku reminder ("Your daily puzzle is ready"): no names, no message text. Hidden chats alert with the same words; blocked, muted and archived chats never alert.

1. Firebase console: upgrade the project to the **Blaze** plan (needed for the small server function; normal personal use stays inside the free monthly allowance) and set a **budget alert**.
2. **Project Overview > Add app > Android**, package name `app.veil.chat`. Download `google-services.json` and put it at `android/app/google-services.json`. The next build includes notifications.
3. Deploy the notifier: open [Google Cloud Shell](https://shell.cloud.google.com) (signed in with the same Google account) and run:
   ```
   git clone https://github.com/Parvez819/veil && bash veil/deploy.sh
   ```
   It publishes the database rules, the file rules and the notifier.
4. Optional, once: let GitHub do step 3 by itself after every publish that changes the server:
   ```
   git clone https://github.com/Parvez819/veil && bash veil/setup-auto-deploy.sh
   ```
   No key is stored anywhere. Google accepts only this repository's `deploy-server.yml` running on `main`. To switch it off, run `bash veil/setup-auto-deploy.sh off`.

## Signing key

The build signs every APK with the same key so phones accept updates. It's stored as four GitHub Actions secrets: `VEIL_KEYSTORE_BASE64`, `VEIL_STORE_PASSWORD`, `VEIL_KEY_ALIAS`, `VEIL_KEY_PASSWORD`. Keep your backup copy of the key file somewhere safe. If it's lost, a new key works, but everyone has to uninstall and reinstall once.

## Security model and current limits

- The server sees: ciphertext, public keys, opaque stream tags, display names, timestamps, and who first contacted whom.
- Decrypted messages exist only in memory while the app is open; app data is excluded from Android backups.
- Notifications are content-free pushes via Firebase Cloud Messaging; the notifier sees who messaged whom, never what.
- Keys don't rotate per message yet (forward secrecy, as in Signal's Double Ratchet, is planned).
- Only install Veil from your own release link: anyone who changes the code could change how it behaves.

## Roadmap

- Phase 2: encrypted photo and file sharing
- Phase 3: voice and video calls (WebRTC with a TURN server)
