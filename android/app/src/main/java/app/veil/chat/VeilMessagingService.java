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
        if (d == null || !"msg".equals(d.get("t"))) return;
        String from = d.get("from");
        if (from == null || from.isEmpty()) return;
        String to = d.get("to");
        if (MainActivity.foreground && Notify.isActive(this, to)) return; // the open app shows its own alert
        if (Notify.isQuiet(this, from, to)) return;       // hidden or blocked chat
        if (Notify.isMuted(this, from, to)) return;       // muted or archived chat
        Notify.show(this, from, d.get("name"));
    }
}
