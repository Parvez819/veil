package app.veil.chat;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.net.Uri;
import android.os.Build;
import android.os.VibrationEffect;
import android.os.Vibrator;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

/**
 * Rings for a call without saying it's one: "A timed puzzle is starting", with its own chime. Never a name,
 * never the word call. Two ways to ring: an alert while Sudoku or another app is on screen, and just the
 * sound while the open messenger shows the call itself.
 */
final class Ringer {
    static final String CHANNEL = "timed";
    static final String TITLE = "A timed puzzle is starting";
    static final String TEXT = "Ready to play?";
    static final long RING_MS = 60000;
    private static final long[] BUZZ = {0, 350, 250, 350, 1100};

    private static String rung = "", ended = "";
    private static MediaPlayer player;

    private Ringer() { }

    static Uri sound(Context c) {
        return Uri.parse("android.resource://" + c.getPackageName() + "/" + R.raw.timed);
    }

    // Counts as a ringtone, so the phone's ring volume, silent mode and Do Not Disturb apply.
    static AudioAttributes attributes() {
        return new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build();
    }

    private static void ensureChannel(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL, "Timed puzzles", NotificationManager.IMPORTANCE_HIGH);
        ch.setDescription("When a timed puzzle is starting");
        ch.setSound(sound(c), attributes());
        ch.enableVibration(true);
        ch.setVibrationPattern(BUZZ);
        ch.setShowBadge(false);
        ch.setLockscreenVisibility(android.app.Notification.VISIBILITY_PRIVATE);
        nm.createNotificationChannel(ch);
    }

    /** How one profile wants to be told about calls: "puzzle", "quiet" or "off". */
    static void setMode(Context c, String mode, String me) {
        Notify.prefs(c).edit().putString("ring_" + Notify.hash(c, me), mode).apply();
    }

    /** Starts the alert for one call. The server and the open app may both ask: it rings once. */
    static synchronized void start(Context c, String id, String to) {
        if (id == null || id.isEmpty() || id.equals(rung) || id.equals(ended)) return;
        String mode = to == null ? "puzzle" : Notify.prefs(c).getString("ring_" + Notify.hash(c, to), "puzzle");
        if ("off".equals(mode)) return;
        rung = id;
        if ("quiet".equals(mode)) { Notify.show(c, "", null); return; }
        ensureChannel(c);
        NotificationManagerCompat nm = NotificationManagerCompat.from(c);
        if (!nm.areNotificationsEnabled()) return;

        Intent open = new Intent(c, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent play = PendingIntent.getActivity(c, 2, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Intent no = new Intent(c, CallReceiver.class).setAction(CallReceiver.NOT_NOW).putExtra("id", id);
        PendingIntent notNow = PendingIntent.getBroadcast(c, 3, no, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);

        android.app.Notification n = new NotificationCompat.Builder(c, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_veil)
                .setColor(0xFFE23B26)
                .setContentTitle(TITLE)
                .setContentText(TEXT)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setCategory(NotificationCompat.CATEGORY_REMINDER)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC) // it says nothing private
                .setSound(sound(c), AudioManager.STREAM_RING) // before Android 8; later the channel decides
                .setVibrate(BUZZ)
                .setAutoCancel(true)
                .setOnlyAlertOnce(true)
                .setTimeoutAfter(RING_MS)
                .setContentIntent(play)
                .addAction(0, "Not now", notNow)
                .addAction(0, "Play", play)
                .build();
        n.flags |= android.app.Notification.FLAG_INSISTENT; // keeps going until it's answered, put off or over
        try {
            nm.notify("timed", 2, n);
        } catch (SecurityException ignored) {
            // Notification permission was turned off.
        }
    }

    /** The call was answered, turned down, cancelled or missed. */
    static synchronized void stop(Context c, String id) {
        ended = id == null ? "" : id;
        NotificationManagerCompat.from(c).cancel("timed", 2);
    }

    /** The chime on its own, while the open messenger shows who is calling. */
    static synchronized void tone(Context c, boolean on) {
        Vibrator v = (Vibrator) c.getSystemService(Context.VIBRATOR_SERVICE);
        if (!on) {
            if (player != null) {
                try { player.stop(); } catch (Exception ignored) { }
                player.release();
                player = null;
                if (v != null) v.cancel();
            }
            return;
        }
        if (player != null) return;
        try {
            MediaPlayer p = new MediaPlayer();
            p.setAudioAttributes(attributes());
            p.setDataSource(c, sound(c));
            p.setLooping(true);
            p.prepare();
            p.start();
            player = p;
        } catch (Exception e) {
            player = null;
            return;
        }
        AudioManager am = (AudioManager) c.getSystemService(Context.AUDIO_SERVICE);
        if (v == null || am == null || am.getRingerMode() == AudioManager.RINGER_MODE_SILENT) return;
        if (Build.VERSION.SDK_INT >= 26) v.vibrate(VibrationEffect.createWaveform(BUZZ, 0), attributes());
        else v.vibrate(BUZZ, 0, attributes());
    }
}
