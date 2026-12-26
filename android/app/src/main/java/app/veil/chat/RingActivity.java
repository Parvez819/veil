package app.veil.chat;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowManager;

import java.lang.ref.WeakReference;

/**
 * An incoming call over the lock screen, like any phone call. Android opens it when a call rings while the
 * phone isn't being used, and also when Answer is tapped on the banner.
 */
public class RingActivity extends Activity {
    static final String ANSWER = "app.veil.chat.ANSWER";
    private static WeakReference<RingActivity> current = new WeakReference<>(null);
    private String id = "", to = "";

    static Intent intent(Context c, String id, String to) {
        return new Intent(c, RingActivity.class).putExtra("id", id).putExtra("to", to)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_USER_ACTION);
    }

    @Override
    @SuppressWarnings("deprecation")
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().setStatusBarColor(CallFace.BACK);
        getWindow().setNavigationBarColor(CallFace.BACK);
        take(getIntent());
    }

    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        take(i);
    }

    private void take(Intent i) {
        id = String.valueOf(i.getStringExtra("id"));
        to = String.valueOf(i.getStringExtra("to"));
        current = new WeakReference<>(this);
        if (ANSWER.equals(i.getAction())) { answer(); return; }
        if (!Ringer.isRinging(id)) { finish(); return; } // it stopped just before this opened
        setContentView(CallFace.ringing(this, Ringer.nameFor(this, to), this::decline, this::answer));
    }

    private void answer() {
        Ringer.stop(this, id);
        startActivity(MainActivity.answerIntent(this, id, to));
        finish();
        overridePendingTransition(0, 0);
    }

    private void decline() {
        Ringer.decline(this, id);
        finish();
    }

    /** The ringing is over: answered elsewhere, cancelled or missed. */
    static void close(String id) {
        RingActivity a = current.get();
        if (a == null || a.isFinishing() || !a.id.equals(id)) return;
        a.runOnUiThread(a::finish);
    }

    static boolean locked(Context c) {
        KeyguardManager k = (KeyguardManager) c.getSystemService(Context.KEYGUARD_SERVICE);
        return k != null && k.isKeyguardLocked();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        moveTaskToBack(true); // it goes on ringing, as a banner
    }
}
