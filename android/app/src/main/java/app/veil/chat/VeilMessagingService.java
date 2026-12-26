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
        if ("ring".equals(d.get("t")) || "stop".equals(d.get("t"))) { call(d); return; }
        if (!"msg".equals(d.get("t"))) return;
        String from = d.get("by"); // not "from": Google keeps that word for itself
        if (from == null || from.isEmpty()) return;
        String to = d.get("to");
        // The open messenger shows its own alert. Behind Sudoku it can't, nor for a
        // hidden chat that is locked, so the phone does.
        if (MainActivity.foreground && !MainActivity.covered && Notify.isActive(this, to) && !MainActivity.unseen.contains(from)) return;
        if (Notify.isQuiet(this, from, to)) return;       // blocked chat
        if (Notify.isMuted(this, from, to)) return;       // muted or archived chat
        if (Ringer.isHushed(this, from, to)) return;      // the note a call leaves behind
        Notify.show(this, from, d.get("name"));
    }

    /** Someone is calling, or stopped. */
    private void call(Map<String, String> d) {
        String id = d.get("c"), from = d.get("by"), to = d.get("to");
        if ("stop".equals(d.get("t"))) { Ringer.cancelled(this, id, from, to); return; }
        if (from == null || from.isEmpty()) return;
        // The open messenger shows the call and rings by itself, for hidden chats too.
        // One that looks like a phone call covers Sudoku too.
        if (MainActivity.foreground && Notify.isActive(this, to) && (!MainActivity.covered || "phone".equals(Ringer.modeFor(this, to)))) return;
        if (Notify.isQuiet(this, from, to) || Notify.isMuted(this, from, to)) return;
        try {
            long late = System.currentTimeMillis() - Long.parseLong(d.get("at"));
            if (late > Ringer.RING_MS && late < 24 * 3600 * 1000L) return; // it's over by now
        } catch (NumberFormatException ignored) { }
        Ringer.start(this, id, to, from);
    }
}
