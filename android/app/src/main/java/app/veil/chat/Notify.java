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

import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.HashSet;
import java.util.Set;

/**
 * Notification helper. Pushes only ever say "new message from <name>"; content stays
 * end-to-end encrypted. Hidden and blocked chats are kept on a "quiet" list that is
 * stored only as salted hashes on this phone, so they never produce a notification.
 */
final class Notify {
    static final String CHANNEL = "messages";
    private static final String PREFS = "veil_native";

    private Notify() { }

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static void ensureChannel(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null || nm.getNotificationChannel(CHANNEL) != null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL, "Messages", NotificationManager.IMPORTANCE_HIGH);
        ch.setDescription("New messages from your contacts");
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

    /** Replaces the quiet list (hidden + blocked contacts) from a JSON array of ids. */
    static void setQuiet(Context c, String json) {
        Set<String> out = new HashSet<>();
        try {
            JSONArray a = new JSONArray(json);
            for (int i = 0; i < a.length(); i++) out.add(hash(c, a.getString(i)));
        } catch (Exception ignored) { }
        prefs(c).edit().putStringSet("quiet", out).apply();
    }

    static boolean isQuiet(Context c, String id) {
        Set<String> q = prefs(c).getStringSet("quiet", null);
        return q != null && q.contains(hash(c, id));
    }

    static void show(Context c, String from, String name) {
        ensureChannel(c);
        NotificationManagerCompat nm = NotificationManagerCompat.from(c);
        if (!nm.areNotificationsEnabled()) return;
        SharedPreferences p = prefs(c);
        boolean showName = p.getBoolean("showName", true);
        String tag = showName ? "c_" + hash(c, from).substring(0, 16) : "c_all";
        int count = p.getInt(tag, 0) + 1;
        p.edit().putInt(tag, count).apply();

        String title = showName && name != null && !name.trim().isEmpty() ? name.trim() : "Veil";
        String text = count > 1 ? count + " new messages" : "New message";

        Intent open = new Intent(c, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        if (showName) open.putExtra("from", from);
        PendingIntent pi = PendingIntent.getActivity(c, tag.hashCode(), open,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);

        // What the lock screen shows when the phone is locked and private content is hidden.
        android.app.Notification publicVersion = new NotificationCompat.Builder(c, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_veil)
                .setContentTitle("Veil")
                .setContentText("New message")
                .setColor(0xFFE23B26)
                .build();

        NotificationCompat.Builder b = new NotificationCompat.Builder(c, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_veil)
                .setColor(0xFFE23B26)
                .setContentTitle(title)
                .setContentText(text)
                .setNumber(count)
                .setAutoCancel(true)
                .setOnlyAlertOnce(false)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setPublicVersion(publicVersion)
                .setContentIntent(pi);
        try {
            nm.notify(tag, 1, b.build());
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
