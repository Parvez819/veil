package app.veil.chat;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

import java.util.Map;

/** Receives Veil's data-only pushes and turns them into notifications. */
public class VeilMessagingService extends FirebaseMessagingService {
    @Override
    public void onNewToken(String token) {
        Notify.prefs(this).edit().putString("token", token).apply();
        MainActivity.deliverToken(token);
    }

    @Override
    public void onMessageReceived(RemoteMessage msg) {
        Map<String, String> d = msg.getData();
        if (d == null) return;
        if ("test".equals(d.get("t"))) { Notify.show(this, "", null); return; } // Settings > Send a test alert
        if (!"msg".equals(d.get("t"))) return;
        String from = d.get("by"); // not "from": Google keeps that word for itself
        if (from == null || from.isEmpty()) return;
        String to = d.get("to");
        // The open messenger shows its own alert. Behind Sudoku it can't, nor for a
        // hidden chat that is locked, so the phone does.
        if (MainActivity.foreground && !MainActivity.covered && Notify.isActive(this, to) && !MainActivity.unseen.contains(from)) return;
        if (Notify.isQuiet(this, from, to)) return;       // blocked chat
        if (Notify.isMuted(this, from, to)) return;       // muted or archived chat
        Notify.show(this, from, d.get("name"));
    }
}
