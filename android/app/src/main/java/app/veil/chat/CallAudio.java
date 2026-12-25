package app.veil.chat;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;

/** Sound during a call: earpiece, speaker or headset, and the screen going dark at the ear. */
final class CallAudio {
    private final AudioManager am;
    private final PowerManager.WakeLock near;
    private final Handler later = new Handler(Looper.getMainLooper());
    private AudioFocusRequest focus;
    private boolean on, speaker;

    CallAudio(Context c) {
        am = (AudioManager) c.getSystemService(Context.AUDIO_SERVICE);
        PowerManager pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
        near = pm != null && pm.isWakeLockLevelSupported(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK)
                ? pm.newWakeLock(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK, "sudoku:near") : null;
    }

    boolean active() { return on; }

    void start(boolean loud) {
        speaker = loud;
        if (!on) {
            on = true;
            if (Build.VERSION.SDK_INT >= 26) {
                focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                        .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()).build();
                am.requestAudioFocus(focus);
            }
            am.setMode(AudioManager.MODE_IN_COMMUNICATION);
        }
        settle();
    }

    /** Video plays aloud, unless a headset is connected. Tells whether the speaker is on now. */
    boolean loud() {
        boolean headset = false;
        for (AudioDeviceInfo d : am.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
            int t = d.getType();
            if (t == AudioDeviceInfo.TYPE_WIRED_HEADSET || t == AudioDeviceInfo.TYPE_WIRED_HEADPHONES || t == AudioDeviceInfo.TYPE_USB_HEADSET
                    || t == AudioDeviceInfo.TYPE_BLUETOOTH_SCO || t == 26 /* Bluetooth LE headset, Android 12 */) headset = true;
        }
        final boolean on = !headset;
        later.post(() -> speaker(on));
        return on;
    }

    void speaker(boolean loud) {
        speaker = loud;
        if (on) settle();
    }

    // The web view picks a sound output of its own a moment after a call starts, so ours is set again after it.
    void settle() {
        later.removeCallbacksAndMessages(null);
        route();
        for (long ms : new long[]{400, 1200, 3000}) later.postDelayed(this::route, ms);
        if (near == null) return;
        boolean ear = on && !speaker;
        if (ear && !near.isHeld()) near.acquire(4 * 3600 * 1000L);
        if (!ear && near.isHeld()) near.release();
    }

    @SuppressWarnings("deprecation")
    private void route() {
        if (!on) return;
        if (Build.VERSION.SDK_INT >= 31) {
            AudioDeviceInfo best = null;
            int rank = 0;
            for (AudioDeviceInfo d : am.getAvailableCommunicationDevices()) {
                int r;
                switch (d.getType()) {
                    case AudioDeviceInfo.TYPE_BUILTIN_SPEAKER: r = speaker ? 9 : 1; break;
                    case AudioDeviceInfo.TYPE_BUILTIN_EARPIECE: r = 2; break;
                    default: r = 5; // a headset, wired or Bluetooth
                }
                if (r > rank) { rank = r; best = d; }
            }
            AudioDeviceInfo now = am.getCommunicationDevice();
            if (best != null && (now == null || now.getId() != best.getId())) am.setCommunicationDevice(best);
        } else if (am.isSpeakerphoneOn() != speaker) {
            am.setSpeakerphoneOn(speaker);
        }
    }

    @SuppressWarnings("deprecation")
    void end() {
        if (!on) return;
        on = false;
        later.removeCallbacksAndMessages(null);
        if (near != null && near.isHeld()) near.release();
        if (Build.VERSION.SDK_INT >= 31) am.clearCommunicationDevice(); else am.setSpeakerphoneOn(false);
        am.setMode(AudioManager.MODE_NORMAL);
        if (Build.VERSION.SDK_INT >= 26 && focus != null) am.abandonAudioFocusRequest(focus);
        focus = null;
    }
}
