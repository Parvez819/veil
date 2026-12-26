package app.veil.chat;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import android.app.KeyguardManager;
import android.app.Notification;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.service.notification.StatusBarNotification;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.uiautomator.By;
import androidx.test.uiautomator.UiDevice;
import androidx.test.uiautomator.UiObject2;
import androidx.test.uiautomator.Until;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.File;
import java.io.FileOutputStream;

/** Calls that look like phone calls, on a real Android: the banner, the lock screen, and the buttons while talking. */
@RunWith(AndroidJUnit4.class)
public class PhoneCallTest {
    private static final String ME = "me1", PEER = "peer1", NAME = "Suresh Plumber";
    private static int n = 0;
    private Context c;
    private UiDevice d;

    @Before
    public void ready() throws Exception {
        c = InstrumentationRegistry.getInstrumentation().getTargetContext();
        d = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation());
        for (String p : new String[]{"POST_NOTIFICATIONS", "RECORD_AUDIO", "CAMERA"}) d.executeShellCommand("pm grant app.veil.chat android.permission." + p);
        Notify.setActive(c, ME);
        Ringer.setMode(c, "phone", ME);
        Ringer.setName(c, NAME, ME);
        d.wakeUp();
        d.executeShellCommand("wm dismiss-keyguard");
        d.pressHome();
        d.waitForIdle();
    }

    @After
    public void tidy() throws Exception {
        if (locked()) {
            d.wakeUp();
            d.executeShellCommand("wm dismiss-keyguard");
            Thread.sleep(1500);
            d.executeShellCommand("input text 4826");
            d.pressEnter();
            for (int i = 0; i < 40 && locked(); i++) Thread.sleep(200);
        }
        d.executeShellCommand("locksettings clear --old 4826");
        Ringer.stop(c, "");
        CallService.stop(c);
        c.getSystemService(NotificationManager.class).cancelAll();
    }

    private String ring() {
        String id = "call-test-" + (++n) + "-" + System.currentTimeMillis();
        Ringer.start(c, id, ME, PEER);
        return id;
    }

    private void shot(String name) throws Exception {
        Thread.sleep(900);
        Bitmap b = InstrumentationRegistry.getInstrumentation().getUiAutomation().takeScreenshot();
        assertNotNull(b);
        File dir = new File(c.getFilesDir(), "shots");
        dir.mkdirs();
        try (FileOutputStream o = new FileOutputStream(new File(dir, name + ".jpg"))) {
            Bitmap.createScaledBitmap(b.copy(Bitmap.Config.ARGB_8888, false), 300, 300 * b.getHeight() / b.getWidth(), true).compress(Bitmap.CompressFormat.JPEG, 70, o);
        }
    }

    private Notification find(String tag, int id) {
        for (StatusBarNotification s : c.getSystemService(NotificationManager.class).getActiveNotifications())
            if (s.getId() == id && (tag == null ? s.getTag() == null : tag.equals(s.getTag()))) return s.getNotification();
        return null;
    }

    private boolean locked() {
        return c.getSystemService(KeyguardManager.class).isKeyguardLocked();
    }

    private void lock() throws Exception {
        d.executeShellCommand("locksettings set-pin 4826");
        d.sleep();
        for (int i = 0; i < 40 && !locked(); i++) Thread.sleep(200);
        assertTrue("the phone is locked", locked());
    }

    @Test
    public void aBannerWhileThePhoneIsInUse() throws Exception {
        String id = ring();
        assertTrue("the banner shows the chosen name", d.wait(Until.hasObject(By.text(NAME)), 8000));
        UiObject2 no = d.wait(Until.findObject(By.textContains("ecline")), 4000);
        assertNotNull("Decline", no);
        assertTrue("Answer", d.hasObject(By.textContains("nswer")));
        shot("1-banner");
        no.click();
        for (int i = 0; i < 30 && find("timed", 2) != null; i++) Thread.sleep(100);
        assertEquals("the alert is gone", null, find("timed", 2));
        assertTrue("the app will tell the caller", Ringer.gone(c, id));
        Ringer.start(c, id, ME, PEER);
        Thread.sleep(500);
        assertEquals("a declined call doesn't ring again", null, find("timed", 2));
    }

    @Test
    public void theWholeScreenWhenLocked() throws Exception {
        lock();
        ring();
        assertTrue("the call covers the lock screen", d.wait(Until.hasObject(By.desc("Answer")), 10000));
        assertTrue("with the name", d.hasObject(By.text(NAME)));
        assertTrue("still locked", locked());
        shot("2-lock-ringing");
        d.findObject(By.desc("Answer")).click();
        assertTrue("answered: connecting, over the lock screen", d.wait(Until.hasObject(By.text("Connecting")), 10000));
        assertTrue("without unlocking the phone", locked());
        shot("3-lock-connecting");
        d.findObject(By.desc("End call")).click();
        Thread.sleep(2500);
        assertFalse("ended: nothing of the app is left over the lock screen", d.hasObject(By.pkg("app.veil.chat")));
        shot("4-lock-after");
    }

    @Test
    public void cancelledAndMissed() throws Exception {
        lock();
        String id = ring();
        assertTrue(d.wait(Until.hasObject(By.desc("Answer")), 10000));
        Ringer.cancelled(c, id, PEER, ME);
        assertTrue("the call screen closes", d.wait(Until.gone(By.desc("Answer")), 5000));
        Notification m = find("missed", 4);
        assertNotNull("a missed call", m);
        assertEquals(NAME, String.valueOf(m.extras.getCharSequence(Notification.EXTRA_TEXT)));
        assertTrue("the note about it in the chat doesn't alert as a puzzle", Ringer.isHushed(c, PEER, ME));
        assertFalse("other people's messages do", Ringer.isHushed(c, "peer2", ME));
        shot("5-lock-missed");
    }

    @Test
    public void buttonsWhileTalking() throws Exception {
        c.startActivity(new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        d.wait(Until.hasObject(By.pkg("app.veil.chat")), 10000);
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> CallService.start(c));
        for (int i = 0; i < 50 && find(null, 3) == null; i++) Thread.sleep(100);
        CallService.state(c, true, System.currentTimeMillis() - 65000);
        Thread.sleep(500);
        d.pressHome();
        d.openNotification();
        assertTrue("the chosen name", d.wait(Until.hasObject(By.text(NAME)), 6000));
        shot("6-talking");
        if (!d.hasObject(By.textContains("nmute"))) { // older Android folds it up
            UiObject2 more = d.findObject(By.desc("Expand"));
            if (more != null) more.click();
        }
        assertTrue("Unmute, since it's muted", d.wait(Until.hasObject(By.text(java.util.regex.Pattern.compile("unmute", java.util.regex.Pattern.CASE_INSENSITIVE))), 4000));
        assertTrue("Hang up", d.hasObject(By.text(java.util.regex.Pattern.compile("hang up", java.util.regex.Pattern.CASE_INSENSITIVE))));
        shot("7-talking-open");
    }
}
