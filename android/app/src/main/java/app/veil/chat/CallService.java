package app.veil.chat;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

import androidx.core.app.NotificationCompat;
import androidx.core.app.Person;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.drawable.IconCompat;

/**
 * Keeps a call going while another app or Sudoku is on screen. Android requires a notification for that,
 * so it reads like a game that's still open, or like any phone call with Mute, Speaker and End, as chosen.
 */
public class CallService extends Service {
    private static final String CHANNEL = "playing", TALK = "talking";
    private static boolean on, muted, loud;
    private static long since;

    /** What the notification of a phone-like call shows. */
    static void state(Context c, boolean mute, boolean speaker, long up) {
        if (mute == muted && speaker == loud && up == since) return;
        muted = mute;
        loud = speaker;
        since = up;
        if (!on || !Ringer.looksLikePhone(c)) return;
        try { androidx.core.app.NotificationManagerCompat.from(c).notify(3, talking(c)); } catch (SecurityException ignored) { }
    }

    private static android.app.Notification talking(Context c) {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager nm = c.getSystemService(NotificationManager.class);
            NotificationChannel ch = new NotificationChannel(TALK, "Calls in progress", NotificationManager.IMPORTANCE_LOW);
            ch.setShowBadge(false);
            ch.setLockscreenVisibility(android.app.Notification.VISIBILITY_PUBLIC);
            if (nm != null) nm.createNotificationChannel(ch);
        }
        String name = Ringer.activeName(c);
        Person who = new Person.Builder().setName(name).setIcon(IconCompat.createWithBitmap(CallFace.avatar(c, name))).setImportant(true).build();
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, TALK)
                .setSmallIcon(R.drawable.ic_call)
                .setContentTitle(name)
                .setContentText("Call in progress")
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setContentIntent(open(c))
                .setStyle(NotificationCompat.CallStyle.forOngoingCall(who, button(c, 5, CallReceiver.END)))
                .addAction(R.drawable.ic_mic_off, muted ? "Unmute" : "Mute", button(c, 10, CallReceiver.MUTE))
                .addAction(R.drawable.ic_speaker, loud ? "Speaker off" : "Speaker", button(c, 11, CallReceiver.SPEAKER));
        if (since > 0) b.setWhen(since).setShowWhen(true).setUsesChronometer(true); else b.setShowWhen(false);
        return b.build();
    }

    private static PendingIntent open(Context c) {
        Intent open = new Intent(c, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(c, 4, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private static PendingIntent button(Context c, int code, String what) {
        return PendingIntent.getBroadcast(c, code, new Intent(c, CallReceiver.class).setAction(what), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }


    static void start(Context c) {
        muted = loud = false;
        since = 0;
        try { ContextCompat.startForegroundService(c, new Intent(c, CallService.class)); } catch (Exception ignored) { }
    }

    static void stop(Context c) {
        on = false;
        c.stopService(new Intent(c, CallService.class));
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int id) {
        on = true;
        if (Ringer.looksLikePhone(this)) return show(talking(this));
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager nm = getSystemService(NotificationManager.class);
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Game in progress", NotificationManager.IMPORTANCE_LOW);
            ch.setShowBadge(false);
            if (nm != null) nm.createNotificationChannel(ch);
        }
        android.app.Notification n = new NotificationCompat.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_veil)
                .setColor(0xFFE23B26)
                .setContentTitle("Puzzle in progress")
                .setContentText("Tap to go back to your game")
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setOngoing(true)
                .setShowWhen(false)
                .setContentIntent(open(this))
                .addAction(0, "End", button(this, 5, CallReceiver.END))
                .build();
        return show(n);
    }

    private int show(android.app.Notification n) {
        try {
            if (Build.VERSION.SDK_INT >= 30) startForeground(3, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
            else startForeground(3, n);
        } catch (Exception e) {
            stopSelf(); // the call still works while the app is on screen
        }
        return START_NOT_STICKY;
    }

    /** The app was swiped away: the call went with it. */
    @Override
    public void onTaskRemoved(Intent root) {
        stopSelf();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
