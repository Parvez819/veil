package app.veil.chat;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Set;

/**
 * Notification helper. The app presents itself as Sudoku, so a new message only ever shows
 * "Your daily puzzle is ready": no names, no counts, nothing about messages. Content stays
 * end-to-end encrypted. Blocked chats are kept on a "quiet" list that is stored only as
 * salted hashes on this phone, so they never produce a notification. Hidden chats do alert,
 * with exactly the same words as any other chat.
 */
final class Notify {
    static final String CHANNEL = "messages";
    static final String TITLE = "Your daily puzzle is ready";
    static final String TEXT = "Keep your streak going.";
    private static final String PREFS = "veil_native";

    private Notify() { }

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static void ensureChannel(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null) return;
        // Creating it again with the same id renames an existing channel (older installs called it "Messages").
        NotificationChannel ch = new NotificationChannel(CHANNEL, "Daily puzzles", NotificationManager.IMPORTANCE_HIGH);
        ch.setDescription("Reminders when a new puzzle is ready");
        ch.enableVibration(true);
        ch.setShowBadge(true);
        ch.setLockscreenVisibility(android.app.Notification.VISIBILITY_PRIVATE);
        nm.createNotificationChannel(ch);
    }

    private static String salt(Context c) {
        SharedPreferences p = prefs(c);
        String s = p.getString("salt", null);
        if (s == null) {
            byte[] b = new byte[16];
            new SecureRandom().nextBytes(b);
            s = hex(b);
            p.edit().putString("salt", s).apply();
        }
        return s;
    }

    static String hash(Context c, String id) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            return hex(md.digest((salt(c) + "|" + id).getBytes("UTF-8")));
        } catch (Exception e) {
            return "";
        }
    }

    private static String hex(byte[] b) {
        StringBuilder sb = new StringBuilder();
        for (byte x : b) sb.append(String.format("%02x", x));
        return sb.toString();
    }

    /** Replaces one profile's quiet list (blocked contacts) from a JSON array of ids. */
    static void setQuiet(Context c, String json, String me) {
        Set<String> out = new HashSet<>();
        try {
            JSONArray a = new JSONArray(json);
            for (int i = 0; i < a.length(); i++) out.add(hash(c, a.getString(i)));
        } catch (Exception ignored) { }
        prefs(c).edit().remove("quiet").putStringSet("quiet_" + hash(c, me), out).apply();
    }

    /** "to" is the profile the message is for. Without it (older server) any profile's list counts. */
    static boolean isQuiet(Context c, String id, String to) {
        SharedPreferences p = prefs(c);
        String h = hash(c, id);
        for (String k : p.getAll().keySet()) {
            if (!k.equals("quiet") && !k.startsWith("quiet_")) continue;
            if (to != null && k.startsWith("quiet_") && !k.equals("quiet_" + hash(c, to))) continue;
            Set<String> q = p.getStringSet(k, null);
            if (q != null && q.contains(h)) return true;
        }
        return false;
    }

    /** Muted and archived chats of one profile: a JSON object of id to end time. They fall silent until then. */
    static void setMuted(Context c, String json, String me) {
        Set<String> out = new HashSet<>();
        try {
            JSONObject o = new JSONObject(json);
            for (Iterator<String> it = o.keys(); it.hasNext(); ) {
                String id = it.next();
                out.add(hash(c, id) + ":" + o.getLong(id));
            }
        } catch (Exception ignored) { }
        prefs(c).edit().putStringSet("muted_" + hash(c, me), out).apply();
    }

    static boolean isMuted(Context c, String id, String to) {
        if (to == null) return false;
        Set<String> q = prefs(c).getStringSet("muted_" + hash(c, to), null);
        if (q == null) return false;
        String h = hash(c, id) + ":";
        for (String s : q) {
            if (!s.startsWith(h)) continue;
            try { return Long.parseLong(s.substring(h.length())) > System.currentTimeMillis(); } catch (NumberFormatException e) { return false; }
        }
        return false;
    }

    /** Remembers which profile the app has open, as a salted hash. */
    static void setActive(Context c, String me) {
        prefs(c).edit().putString("active", hash(c, me)).apply();
    }

    static boolean isActive(Context c, String to) {
        return to == null || hash(c, to).equals(prefs(c).getString("active", ""));
    }

    static void show(Context c, String from, String name) {
        ensureChannel(c);
        NotificationManagerCompat nm = NotificationManagerCompat.from(c);
        if (!nm.areNotificationsEnabled()) return;

        Intent open = new Intent(c, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(c, 1, open,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);

        android.app.Notification publicVersion = new NotificationCompat.Builder(c, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_veil)
                .setContentTitle(TITLE)
                .setContentText(TEXT)
                .setColor(0xFFE23B26)
                .build();

        NotificationCompat.Builder b = new NotificationCompat.Builder(c, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_veil)
                .setColor(0xFFE23B26)
                .setContentTitle(TITLE)
                .setContentText(TEXT)
                .setAutoCancel(true)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_REMINDER)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setPublicVersion(publicVersion)
                .setContentIntent(pi);
        try {
            nm.notify("daily", 1, b.build());
        } catch (SecurityException ignored) {
            // Notification permission was turned off.
        }
    }

    static void clearAll(Context c) {
        NotificationManagerCompat.from(c).cancelAll();
        SharedPreferences p = prefs(c);
        SharedPreferences.Editor e = p.edit();
        for (String k : p.getAll().keySet()) if (k.startsWith("c_")) e.remove(k);
        e.apply();
    }
}
