package app.veil.chat;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.VibrationEffect;
import android.os.Vibrator;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.Person;
import androidx.core.graphics.drawable.IconCompat;

/**
 * Rings for a call, in the way each profile chose. "phone": like any phone call, under the one name the person
 * picked, never the caller's. "puzzle": without saying it's a call, "A timed puzzle is starting", with its own
 * chime. Two ways to ring: an alert while Sudoku or another app is on screen, and just the
 * sound while the open messenger shows the call itself.
 */
final class Ringer {
    static final String CHANNEL = "timed";
    static final String TITLE = "A timed puzzle is starting";
    static final String TEXT = "Ready to play?";
    static final long RING_MS = 60000;
    static final String PHONE = "phonecalls", MISSED = "missedcalls", NO_NAME = "Private number";
    private static final long[] BRR = {0, 1000, 1000};
    private static final long[] BUZZ = {0, 350, 250, 350, 1100};

    private static String rung = "", ended = "", from = "", to = "", missed = "", hushed = "";
    private static long hushUntil;
    private static MediaPlayer player;
    private static Ringtone bell;

    private Ringer() { }

    static Uri sound(Context c) {
        return Uri.parse("android.resource://" + c.getPackageName() + "/" + R.raw.timed);
    }

    // Counts as a ringtone, so the phone's ring volume, silent mode and Do Not Disturb apply.
    static AudioAttributes attributes() {
        return new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build();
    }

    private static Uri bellSound() {
        return RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
    }

    /** The categories that name calls only exist once a call has used them. */
    private static void phoneChannels(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null) return;
        NotificationChannel ch = new NotificationChannel(PHONE, "Calls", NotificationManager.IMPORTANCE_HIGH);
        ch.setSound(bellSound(), attributes());
        ch.enableVibration(true);
        ch.setVibrationPattern(BRR);
        ch.setShowBadge(false);
        ch.setLockscreenVisibility(android.app.Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(ch);
        NotificationChannel mi = new NotificationChannel(MISSED, "Missed calls", NotificationManager.IMPORTANCE_DEFAULT);
        mi.setSound(null, null);
        mi.setLockscreenVisibility(android.app.Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(mi);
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

    /** How one profile wants to be told about calls: "phone", "puzzle", "quiet" or "off". */
    static void setMode(Context c, String mode, String me) {
        Notify.prefs(c).edit().putString("ring_" + Notify.hash(c, me), mode).apply();
    }

    static String modeFor(Context c, String who) {
        return who == null ? "phone" : Notify.prefs(c).getString("ring_" + Notify.hash(c, who), "phone");
    }

    /** The name every call shows, for one profile. */
    static void setName(Context c, String name, String me) {
        Notify.prefs(c).edit().putString("callname_" + Notify.hash(c, me), name).apply();
    }

    static String nameFor(Context c, String who) {
        String n = who == null ? "" : Notify.prefs(c).getString("callname_" + Notify.hash(c, who), "");
        return n.isEmpty() ? NO_NAME : n;
    }

    /** The same two for the profile that's open. */
    static boolean looksLikePhone(Context c) {
        return !"puzzle".equals(Notify.prefs(c).getString("ring_" + Notify.prefs(c).getString("active", ""), "phone"));
    }

    static String activeName(Context c) {
        String n = Notify.prefs(c).getString("callname_" + Notify.prefs(c).getString("active", ""), "");
        return n.isEmpty() ? NO_NAME : n;
    }

    static synchronized boolean isRinging(String id) {
        return id != null && id.equals(rung) && !id.equals(ended);
    }

    /** Starts the alert for one call. The server and the open app may both ask: it rings once. */
    static synchronized void start(Context c, String id, String who, String caller) {
        if (id == null || id.isEmpty() || id.equals(rung) || id.equals(ended) || gone(c, id)) return;
        String mode = modeFor(c, who);
        if ("off".equals(mode)) return;
        rung = id;
        from = caller == null ? "" : caller;
        to = who == null ? "" : who;
        if ("phone".equals(mode)) { phone(c, id); return; }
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

    /** An incoming phone call: a banner while the phone is in use, the whole screen when it isn't. */
    private static void phone(Context c, String id) {
        phoneChannels(c);
        NotificationManagerCompat nm = NotificationManagerCompat.from(c);
        if (!nm.areNotificationsEnabled()) return;
        String name = nameFor(c, to);
        int now = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;
        PendingIntent show = PendingIntent.getActivity(c, 6, RingActivity.intent(c, id, to), now);
        PendingIntent yes = PendingIntent.getActivity(c, 7, RingActivity.intent(c, id, to).setAction(RingActivity.ANSWER), now);
        PendingIntent no = PendingIntent.getBroadcast(c, 8, new Intent(c, CallReceiver.class).setAction(CallReceiver.NOT_NOW).putExtra("id", id), now);
        Person who = new Person.Builder().setName(name).setIcon(IconCompat.createWithBitmap(CallFace.avatar(c, name))).setImportant(true).build();
        android.app.Notification n = new NotificationCompat.Builder(c, PHONE)
                .setSmallIcon(R.drawable.ic_call)
                .setContentTitle(name)
                .setContentText("Incoming call")
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setSound(bellSound(), AudioManager.STREAM_RING)
                .setVibrate(BRR)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setTimeoutAfter(RING_MS)
                .setContentIntent(show)
                .setFullScreenIntent(show, true)
                .setStyle(NotificationCompat.CallStyle.forIncomingCall(who, no, yes))
                .build();
        n.flags |= android.app.Notification.FLAG_INSISTENT;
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
        RingActivity.close(ended.isEmpty() ? rung : ended);
        if (ended.isEmpty()) rung = ""; // only put away: leaving the app while it still rings starts it again
    }

    /** Turned down here. Kept, so that the app can tell the caller even if it's closed right now. */
    static void decline(Context c, String id) {
        stop(c, id);
        markGone(c, id);
        MainActivity.tellCall("no");
    }

    static void markGone(Context c, String id) {
        if (id != null) Notify.prefs(c).edit().putString("declined", id).apply();
    }

    static boolean gone(Context c, String id) {
        return id != null && id.equals(Notify.prefs(c).getString("declined", ""));
    }

    /** The caller gave up. Says so like a phone does, once, if this phone was ringing for it. */
    static void cancelled(Context c, String id, String caller, String who) {
        boolean was = isRinging(id);
        stop(c, id);
        if (caller != null) hush(caller);
        if (was) missed(c, id, who);
    }

    static synchronized void missed(Context c, String id, String who) {
        if (id == null || id.equals(missed) || !"phone".equals(modeFor(c, who))) return;
        missed = id;
        phoneChannels(c);
        Intent open = new Intent(c, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        String name = nameFor(c, who);
        try {
            NotificationManagerCompat.from(c).notify("missed", 4, new NotificationCompat.Builder(c, MISSED)
                    .setSmallIcon(R.drawable.ic_call)
                    .setLargeIcon(CallFace.avatar(c, name))
                    .setContentTitle("Missed call")
                    .setContentText(name)
                    .setCategory(NotificationCompat.CATEGORY_MISSED_CALL)
                    .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                    .setAutoCancel(true)
                    .setContentIntent(PendingIntent.getActivity(c, 9, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT))
                    .build());
        } catch (SecurityException ignored) { }
    }

    // After a call its caller leaves a note about it in the chat. That isn't a new message, so it doesn't alert.
    static synchronized void hush(String caller) {
        hushed = caller == null ? "" : caller;
        hushUntil = System.currentTimeMillis() + 8000;
    }

    static synchronized boolean isHushed(Context c, String caller, String who) {
        if (caller == null || !"phone".equals(modeFor(c, who))) return false;
        return (caller.equals(hushed) && System.currentTimeMillis() < hushUntil) || (caller.equals(from) && isRinging(rung));
    }

    /** The chime on its own, while the open messenger shows who is calling. */
    static synchronized void tone(Context c, boolean on) {
        Vibrator v = (Vibrator) c.getSystemService(Context.VIBRATOR_SERVICE);
        if (!on) {
            if (bell != null) {
                bell.stop();
                bell = null;
                if (v != null) v.cancel();
            }
            if (player != null) {
                try { player.stop(); } catch (Exception ignored) { }
                player.release();
                player = null;
                if (v != null) v.cancel();
            }
            return;
        }
        if (player != null || bell != null) return;
        if (looksLikePhone(c)) {
            bell = RingtoneManager.getRingtone(c, bellSound());
            if (bell != null) {
                bell.setAudioAttributes(attributes());
                if (Build.VERSION.SDK_INT >= 28) bell.setLooping(true);
                bell.play();
            }
            buzz(c, v, BRR);
            return;
        }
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
        buzz(c, v, BUZZ);
    }

    private static void buzz(Context c, Vibrator v, long[] how) {
        AudioManager am = (AudioManager) c.getSystemService(Context.AUDIO_SERVICE);
        if (v == null || am == null || am.getRingerMode() == AudioManager.RINGER_MODE_SILENT) return;
        if (Build.VERSION.SDK_INT >= 26) v.vibrate(VibrationEffect.createWaveform(how, 0), attributes());
        else v.vibrate(how, 0, attributes());
    }
}
