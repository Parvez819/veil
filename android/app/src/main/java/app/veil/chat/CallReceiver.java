package app.veil.chat;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** The buttons on the two call notifications. */
public class CallReceiver extends BroadcastReceiver {
    static final String NOT_NOW = "app.veil.chat.NOT_NOW";
    static final String END = "app.veil.chat.END";
    static final String MUTE = "app.veil.chat.MUTE";
    static final String SPEAKER = "app.veil.chat.SPEAKER";

    @Override
    public void onReceive(Context c, Intent i) {
        if (NOT_NOW.equals(i.getAction())) {
            Ringer.decline(c, i.getStringExtra("id")); // if the app is running, the caller hears it was turned down
        } else if (MUTE.equals(i.getAction())) {
            MainActivity.tellCall("mute");
        } else if (SPEAKER.equals(i.getAction())) {
            MainActivity.tellCall("spk");
        } else if (END.equals(i.getAction())) {
            if (!MainActivity.tellCall("end")) c.stopService(new Intent(c, CallService.class));
        }
    }
}
