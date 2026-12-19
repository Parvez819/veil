# Veil

A private, end-to-end encrypted messenger for Android. Messages are encrypted on the phone before they're sent; the server (your own Firebase project) only ever stores scrambled text.

**Download the latest app:** `https://github.com/Parvez819/veil/releases/latest/download/veil.apk`

## What it does

- **Real-time chat**: instant delivery, typing indicator, replies, sent / delivered / read ticks
- **End-to-end encryption**: per-chat AES-256-GCM keys agreed with ECDH P-256; who-talks-to-whom is masked with opaque stream IDs
- **Find friends by verified email**, with message requests from people who aren't in your contacts, and blocking
- **Disappearing messages** (5 minutes to 7 days) and **delete for everyone**
- **Security codes** to verify contacts, with a warning if a contact's code changes
- **Hidden chats** behind a secret 4-digit PIN (typed into search, or press and hold the Veil logo). They lock when you leave the app or after 90 seconds idle. A decoy PIN opens its own separate space, wrong PINs on the logo open a Tic-Tac-Toe game, and you get intruder alerts and lockouts
- **Screenshot blocking** (always on while hidden chats are open; optional everywhere)
- **Recovery passcode**: your private key is backed up encrypted with a passcode only you know, so you can move to a new phone

## Install it on a phone

1. Open the download link above on an Android phone.
2. Tap the downloaded `veil.apk`. If Android asks, allow installing apps from your browser or file manager.
3. Open Veil, create an account, verify your email, and set a recovery passcode.

To update, download and install the new `veil.apk` the same way; your account and chats stay.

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
| `functions/` | The notification sender (deploy with `functions/deploy.sh`) |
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

Alerts say who wrote, never what they wrote. Hidden and blocked chats never alert.

1. Firebase console: upgrade the project to the **Blaze** plan (needed for the small server function; normal personal use stays inside the free monthly allowance) and set a **budget alert**.
2. **Project Overview > Add app > Android**, package name `app.veil.chat`. Download `google-services.json` and put it at `android/app/google-services.json`. The next build includes notifications.
3. Deploy the notifier: open [Google Cloud Shell](https://shell.cloud.google.com) (signed in with the same Google account) and run:
   ```
   git clone https://github.com/Parvez819/veil && bash veil/functions/deploy.sh
   ```
   Run it again whenever `functions/` changes.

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
