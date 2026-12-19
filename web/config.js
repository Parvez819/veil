// Veil settings. The Firebase web config is a public identifier, not a secret:
// access is protected by the rules in firestore.rules.
export default {
  firebase: {
    apiKey: "AIzaSyATpq3Lkqt0GAsxvlJgEM5OgpTko4-0Evk",
    authDomain: "veil-2246e.firebaseapp.com",
    projectId: "veil-2246e",
    storageBucket: "veil-2246e.firebasestorage.app",
    messagingSenderId: "665031021289",
    appId: "1:665031021289:web:10be513b6aa358a0875678",
  },
  // Sends "new message" push alerts (deployed from functions/ with deploy.sh).
  notifyUrl: "https://asia-south1-veil-2246e.cloudfunctions.net/notify",
  // Where friends download the latest APK (GitHub Releases).
  downloadUrl: "https://github.com/Parvez819/veil/releases/latest/download/Sudoku.apk",
};
