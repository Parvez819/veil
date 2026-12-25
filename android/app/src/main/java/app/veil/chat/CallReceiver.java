package app.veil.chat;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** The buttons on the two call notifications. */
public class CallReceiver extends BroadcastReceiver {
    static final String NOT_NOW = "app.veil.chat.NOT_NOW";
    static final String END = "app.veil.chat.END";

    @Override
    public void onReceive(Context c, Intent i) {
        if (NOT_NOW.equals(i.getAction())) {
            Ringer.stop(c, i.getStringExtra("id"));
            MainActivity.tellCall("no"); // if the app is running, the caller hears it was turned down
        } else if (END.equals(i.getAction())) {
            if (!MainActivity.tellCall("end")) c.stopService(new Intent(c, CallService.class));
        }
    }
}
