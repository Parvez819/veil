package app.veil.chat;

import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.res.Configuration;
import android.net.Uri;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.provider.Settings;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.content.ContentValues;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.MimeTypeMap;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;

import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.FirebaseMessaging;

import org.json.JSONObject;

import java.io.FileOutputStream;
import java.io.OutputStream;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.lang.ref.WeakReference;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/**
 * The Android shell (shown as "Sudoku"): a locked-down WebView that serves the bundled app from
 * the APK's assets on a private https origin and talks to Firebase directly.
 * Small native bridge: share sheet, screenshot blocking, copy, open links.
 */
public class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String START = "https://" + HOST + "/www/index.html";
    private WebView web;
    static volatile boolean foreground = false;
    /** True while the Sudoku screen hides the messenger. */
    static volatile boolean covered = false;
    /** Hidden chats that are locked right now, so the open messenger can't show their messages. Never stored. */
    static volatile java.util.Set<String> unseen = java.util.Collections.emptySet();
    // Screenshots inside the app: blocked only while a hidden chat is open (set by the web side).
    private volatile boolean inAppSecure = false;
    // Recent-apps card: blank while messages are the screen (normal and hidden chats), normal for Sudoku.
    private volatile boolean blankRecents = false;
    private volatile boolean paused = false;
    private static WeakReference<MainActivity> current = new WeakReference<>(null);
    private volatile String pendingOpen = null;
    private static final int REQ_NOTIFY = 7;
    private static final int REQ_MIC = 8;
    private PermissionRequest pendingMic;
    private static final int REQ_MIC_ASK = 10;
    private static final int REQ_CAM_ASK = 11;
    private static final int REQ_CAM_PHOTO = 12;
    // Home or Recents pressed. The web side only acts on it while a picker or prompt is on top.
    private final BroadcastReceiver homeKey = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            String why = intent.getStringExtra("reason");
            if ("homekey".equals(why) || "recentapps".equals(why)) tellLeft();
        }
    };
    private static final int REQ_FILE = 9;
    private ValueCallback<Uri[]> pendingFile;
    private boolean pendingCamera, pendingVideo;
    private volatile boolean smallerVideos = true;
    private CallAudio callAudio;
    // A call answered on RingActivity or the banner, until the page takes it over.
    private volatile JSONObject answer;
    private boolean waiting;
    private View cover;
    private final android.os.Handler later = new android.os.Handler(android.os.Looper.getMainLooper());

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        clear("camera");
        clear("open");
        boolean debuggable = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        WebView.setWebContentsDebuggingEnabled(debuggable);

        web = new ChatWebView(this);
        boolean night = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        web.setBackgroundColor(night ? 0xFF0E0C11 : 0xFFF6F5F4);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true); // lets the page read the photo the person picks or takes
        s.setSupportMultipleWindows(false);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setTextZoom(100);
        s.setMediaPlaybackRequiresUserGesture(false); // the other person's voice starts by itself
        if (Build.VERSION.SDK_INT >= 26) s.setSafeBrowsingEnabled(true);

        web.addJavascriptInterface(new Bridge(), "VeilNative");
        web.setWebChromeClient(new WebChromeClient() {
            // The page asks for the microphone for voice messages and calls, and for the camera for video
            // calls. Only those two are granted, and only after the person agreed to Android's prompt.
            @Override
            public void onPermissionRequest(PermissionRequest req) {
                boolean mic = false, cam = false;
                for (String r : req.getResources()) if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r)) cam = true;
                if (cam) { // asked for on its own; the page asks for Android's permission first (askCam)
                    if (allowed("android.permission.CAMERA")) req.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE}); else req.deny();
                    return;
                }
                for (String r : req.getResources()) if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r)) mic = true;
                if (!mic) { req.deny(); return; }
                if (checkSelfPermission("android.permission.RECORD_AUDIO") == PackageManager.PERMISSION_GRANTED) {
                    req.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
                    return;
                }
                pendingMic = req;
                requestPermissions(new String[]{"android.permission.RECORD_AUDIO"}, REQ_MIC);
            }

            // Without this the page's photo and camera buttons do nothing on Android.
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (pendingFile != null) pendingFile.onReceiveValue(null);
                pendingFile = callback;
                pendingCamera = params.isCaptureEnabled();
                String[] types = params.getAcceptTypes();
                pendingVideo = types != null && types.length > 0 && types[0] != null && types[0].startsWith("video/");
                // Android wants the camera permission before another app may take the photo, because this app has video calls.
                if (pendingCamera && !allowed("android.permission.CAMERA")) {
                    requestPermissions(new String[]{"android.permission.CAMERA"}, REQ_CAM_PHOTO);
                    return true;
                }
                try {
                    Intent i;
                    if (pendingCamera) {
                        i = photoIntent();
                    } else {
                        i = params.createIntent();
                        if (params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                    }
                    startActivityForResult(i, REQ_FILE);
                } catch (Exception e) {
                    pendingFile = null;
                    return false;
                }
                return true;
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (!"https".equals(u.getScheme()) || !HOST.equals(u.getHost())) return null; // Firebase etc. go to the network
                String path = u.getPath() == null ? "" : u.getPath();
                if (path.equals("/gif") || path.startsWith("/kbd/")) {
                    WebResourceResponse r = path.equals("/gif") ? Gifs.fromLink(u.getQueryParameter("u")) : Gifs.fromKeyboard(path.substring(5));
                    return r == null ? notFound() : r;
                }
                return asset(path);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (HOST.equals(u.getHost())) return false;
                openExternal(u.toString());
                return true;
            }
        });

        if (state != null) web.restoreState(state);
        if (web.getUrl() == null) web.loadUrl(START);

        callAudio = new CallAudio(this);
        current = new WeakReference<>(this);
        ContextCompat.registerReceiver(this, homeKey, new IntentFilter(Intent.ACTION_CLOSE_SYSTEM_DIALOGS), ContextCompat.RECEIVER_EXPORTED);
        Notify.ensureChannel(this);
        fetchPushToken();
        takeOpenExtra(getIntent());
        if (state == null) takeAnswerExtra(getIntent());
    }

    // ---- push notifications ----

    private boolean pushReady() {
        try { return !FirebaseApp.getApps(this).isEmpty(); } catch (Throwable t) { return false; }
    }

    private void fetchPushToken() {
        if (!pushReady()) return;
        try {
            FirebaseMessaging.getInstance().getToken().addOnCompleteListener(t -> {
                if (t.isSuccessful() && t.getResult() != null) {
                    Notify.prefs(this).edit().putString("token", t.getResult()).apply();
                    deliverToken(t.getResult());
                }
            });
        } catch (Throwable ignored) { }
    }

    static void deliverToken(String token) {
        MainActivity a = current.get();
        if (a == null || a.web == null) return;
        a.runOnUiThread(() -> a.web.evaluateJavascript("window.veilPushToken && window.veilPushToken(" + JSONObject.quote(token) + ")", null));
    }

    /** A button on a call notification. False when the app isn't running. */
    static boolean tellCall(String what) {
        MainActivity a = current.get();
        if (a == null || a.web == null || a.isDestroyed()) return false;
        a.runOnUiThread(() -> a.web.evaluateJavascript("window.veilCall && window.veilCall('" + what + "')", null));
        return true;
    }

    static Intent answerIntent(Context c, String id, String to) {
        return new Intent(c, MainActivity.class).putExtra("answer", id).putExtra("to", to).putExtra("at", System.currentTimeMillis())
                .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
    }

    /** Shows the call at once; the page connects it as soon as it's ready. */
    private void takeAnswerExtra(Intent i) {
        String id = i == null ? null : i.getStringExtra("answer");
        if (id == null || !id.matches("[A-Za-z0-9_-]{6,64}")) return;
        String to = i.getStringExtra("to");
        i.removeExtra("answer");
        if (Math.abs(System.currentTimeMillis() - i.getLongExtra("at", 0)) > 90000) return; // opened again from recent apps
        try { answer = new JSONObject().put("c", id).put("to", to).put("at", System.currentTimeMillis()); } catch (Exception e) { return; }
        uncover();
        waiting = true;
        cover = CallFace.connecting(this, Ringer.nameFor(this, to), () -> { answer = null; Ringer.markGone(this, id); tellCall("end"); giveUp.run(); });
        addContentView(cover, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        cover.requestApplyInsets();
        bars(true);
        later.removeCallbacks(giveUp);
        later.postDelayed(giveUp, 30000);
        overLock();
    }

    private final Runnable giveUp = () -> { waiting = false; uncover(); bars(false); overLock(); };

    private Runnable barsBack;

    /** Dark strips above and below while a call fills the screen, and what was there before afterwards. */
    @SuppressWarnings("deprecation")
    private void bars(boolean call) {
        if (call == (barsBack != null)) return;
        if (!call) { barsBack.run(); barsBack = null; return; }
        final android.view.Window w = getWindow();
        final int top = w.getStatusBarColor(), low = w.getNavigationBarColor(), ui = w.getDecorView().getSystemUiVisibility();
        barsBack = () -> { w.setStatusBarColor(top); w.setNavigationBarColor(low); w.getDecorView().setSystemUiVisibility(ui); };
        CallFace.bars(w);
    }

    private void uncover() {
        if (cover != null && cover.getParent() != null) ((ViewGroup) cover.getParent()).removeView(cover);
        cover = null;
    }

    private boolean overNow;

    /** A phone-like call stays usable over the lock screen. Nothing else of the app ever does. */
    @SuppressWarnings("deprecation")
    private void overLock() {
        boolean want = waiting || (callAudio.active() && covered && Ringer.looksLikePhone(this));
        if (want == overNow) return;
        overNow = want;
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(want);
            setTurnScreenOn(want);
        } else {
            int f = WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON;
            if (want) getWindow().addFlags(f); else getWindow().clearFlags(f);
        }
        if (want || !RingActivity.locked(this)) return;
        // Opened messages from the call's keypad: Android asks for the phone's own lock first. Otherwise, away.
        if (!covered && callAudio.active() && Build.VERSION.SDK_INT >= 26) ((android.app.KeyguardManager) getSystemService(KEYGUARD_SERVICE)).requestDismissKeyguard(this, null);
        else moveTaskToBack(true);
    }

    private void endCall() {
        callAudio.end();
        waiting = false;
        later.removeCallbacks(giveUp);
        CallService.stop(this);
        // The page says "Call ended" for a moment. A new call may have started by then.
        later.postDelayed(this::overLock, 1700);
        setVolumeControlStream(android.media.AudioManager.USE_DEFAULT_STREAM_TYPE);
    }

    private boolean allowed(String permission) {
        return checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    /** Opens the phone's camera app for one photo. */
    private Intent photoIntent() {
        File photo = cameraFile();
        photo.getParentFile().mkdirs();
        photo.delete();
        Uri out = FileProvider.getUriForFile(this, getPackageName() + ".camera", photo);
        Intent i = new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, out);
        i.setClipData(ClipData.newRawUri("", out));
        i.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
        return i;
    }

    private String notifyState() {
        boolean on = NotificationManagerCompat.from(this).areNotificationsEnabled();
        if (on) return "on";
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED
                && !Notify.prefs(this).getBoolean("asked", false)) return "ask";
        return "off";
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        super.onRequestPermissionsResult(code, perms, results);
        if (code == REQ_MIC) {
            PermissionRequest req = pendingMic; pendingMic = null;
            if (req == null) return;
            boolean ok = results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED;
            if (ok) req.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE}); else req.deny();
            return;
        }
        if (code == REQ_MIC_ASK) {
            boolean ok = results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED;
            web.evaluateJavascript("window.veilMic && window.veilMic(" + ok + ")", null);
            return;
        }
        if (code == REQ_CAM_ASK) {
            web.evaluateJavascript("window.veilCam && window.veilCam(" + allowed("android.permission.CAMERA") + ")", null);
            return;
        }
        if (code == REQ_CAM_PHOTO) {
            if (pendingFile == null) return;
            try {
                if (allowed("android.permission.CAMERA")) { startActivityForResult(photoIntent(), REQ_FILE); return; }
                web.evaluateJavascript("window.veilNoCam && window.veilNoCam()", null);
            } catch (Exception ignored) { }
            pendingFile.onReceiveValue(null);
            pendingFile = null;
            return;
        }
        if (code != REQ_NOTIFY) return;
        final String st = notifyState();
        web.evaluateJavascript("window.veilNotifyState && window.veilNotifyState('" + st + "')", null);
        if ("on".equals(st)) fetchPushToken();
    }

    private void tellLeft() {
        if (web != null) web.evaluateJavascript("window.veilLeft && window.veilLeft()", null);
    }

    private void takeOpenExtra(Intent i) {
        if (i == null) return;
        String from = i.getStringExtra("from");
        i.removeExtra("from");
        if (from != null && from.matches("[A-Za-z0-9]{1,128}")) pendingOpen = from;
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        // Opening the app again from its icon closes any picker on top: that counts as having left.
        tellLeft();
        setIntent(intent);
        takeOpenExtra(intent);
        takeAnswerExtra(intent);
        if (pendingOpen != null) {
            String f = pendingOpen;
            web.evaluateJavascript("(window.veilOpenChat && window.veilOpenChat('" + f + "')) ? 1 : 0", v -> { if ("1".equals(v)) pendingOpen = null; });
        }
    }

    private static final Map<String, String> MIME = new HashMap<>();
    static {
        MIME.put("html", "text/html");
        MIME.put("js", "text/javascript");
        MIME.put("css", "text/css");
        MIME.put("woff2", "font/woff2");
        MIME.put("svg", "image/svg+xml");
        MIME.put("png", "image/png");
        MIME.put("json", "application/json");
    }

    /** Where the camera writes a photo for sending; removed as soon as the app has read it. */
    private File cameraFile() {
        return new File(getCacheDir(), "camera/photo.jpg");
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        if (code != REQ_FILE || pendingFile == null) return;
        Uri[] picked = null;
        if (pendingCamera) {
            File photo = cameraFile();
            if (result == RESULT_OK && photo.length() > 0) {
                picked = new Uri[]{FileProvider.getUriForFile(this, getPackageName() + ".camera", photo)};
            }
        } else {
            picked = pickedFrom(result, data);
        }
        ValueCallback<Uri[]> page = pendingFile;
        pendingFile = null;
        if (pendingVideo && picked != null && picked.length == 1) {
            Uri original = picked[0];
            File small = new File(getCacheDir(), "camera/video" + System.currentTimeMillis() + ".mp4");
            small.getParentFile().mkdirs();
            // Hands the page a smaller copy when that worked, otherwise the video as it was picked.
            VideoShrinker.run(this, original, small, smallerVideos, pct -> tellShrink(pct), ok -> {
                tellShrink(-1);
                page.onReceiveValue(new Uri[]{ok ? FileProvider.getUriForFile(this, getPackageName() + ".camera", small) : original});
            });
            return;
        }
        page.onReceiveValue(picked);
    }

    /** Everything that was picked: one item, or several at once. */
    private static Uri[] pickedFrom(int result, Intent data) {
        if (result != RESULT_OK || data == null) return null;
        ClipData many = data.getClipData();
        if (many != null && many.getItemCount() > 0) {
            Uri[] out = new Uri[many.getItemCount()];
            for (int i = 0; i < out.length; i++) out[i] = many.getItemAt(i).getUri();
            return out;
        }
        return data.getData() == null ? null : new Uri[]{data.getData()};
    }

    private void tellShrink(int pct) {
        if (web != null) web.evaluateJavascript("window.veilShrink&&veilShrink(" + pct + ")", null);
    }

    /** Empties one of the app's own temporary folders. */
    private void clear(String folder) {
        File[] all = new File(getCacheDir(), folder).listFiles();
        if (all != null) for (File f : all) f.delete();
    }

    private WebResourceResponse asset(String path) {
        if (path == null || path.contains("..")) return notFound();
        String p = path.startsWith("/") ? path.substring(1) : path;
        String ext = p.contains(".") ? p.substring(p.lastIndexOf('.') + 1) : "";
        String mime = MIME.containsKey(ext) ? MIME.get(ext) : "application/octet-stream";
        try {
            InputStream in = getAssets().open(p);
            boolean text = mime.startsWith("text/") || mime.equals("application/json") || mime.equals("image/svg+xml");
            WebResourceResponse r = new WebResourceResponse(mime, text ? "utf-8" : null, in);
            Map<String, String> h = new HashMap<>();
            h.put("Cache-Control", "no-cache");
            h.put("X-Content-Type-Options", "nosniff");
            if (mime.equals("text/html")) {
                h.put("Content-Security-Policy",
                        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self'; " +
                        "connect-src 'self' https://*.googleapis.com https://*.firebaseio.com wss://*.firebaseio.com https://*.cloudfunctions.net https://*.run.app; frame-src 'none'; object-src 'none'; base-uri 'none'");
            }
            r.setResponseHeaders(h);
            return r;
        } catch (IOException e) {
            return notFound();
        }
    }

    private static WebResourceResponse notFound() {
        WebResourceResponse r = new WebResourceResponse("text/plain", "utf-8", new ByteArrayInputStream(new byte[0]));
        r.setStatusCodeAndReasonPhrase(404, "Not Found");
        return r;
    }

    private void openExternal(String url) {
        if (url == null || !url.startsWith("https://")) return;
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
        } catch (Exception ignored) {
        }
    }

    /** Methods the web app can call as window.VeilNative.*  */
    private class Bridge {
        @JavascriptInterface
        public boolean share(final String text) {
            runOnUiThread(() -> {
                Intent send = new Intent(Intent.ACTION_SEND);
                send.setType("text/plain");
                send.putExtra(Intent.EXTRA_TEXT, text);
                send.putExtra(Intent.EXTRA_SUBJECT, "Sudoku");
                try { startActivity(Intent.createChooser(send, "Share with")); } catch (Exception ignored) { }
            });
            return true;
        }

        @JavascriptInterface
        public boolean setSecure(final boolean on) {
            inAppSecure = on;
            applySecureFlag();
            return true;
        }

        @JavascriptInterface
        public boolean setBlankRecents(final boolean on) {
            blankRecents = on;
            runOnUiThread(() -> {
                // Android 13+: turn off the recent-apps picture for this app while messages are showing.
                if (Build.VERSION.SDK_INT >= 33) setRecentsScreenshotEnabled(!on);
            });
            applySecureFlag();
            return true;
        }

        @JavascriptInterface
        public boolean copy(String text) {
            ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm == null) return false;
            cm.setPrimaryClip(ClipData.newPlainText("Sudoku", text));
            return true;
        }

        @JavascriptInterface
        public boolean openUrl(final String url) {
            runOnUiThread(() -> openExternal(url));
            return true;
        }

        @JavascriptInterface
        public String version() {
            try {
                PackageInfo pi = getPackageManager().getPackageInfo(getPackageName(), 0);
                return pi.versionName;
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public boolean setBadge(int n) {
            return true;
        }

        /** A wrong code in Sudoku's search bar: close at once and leave recent apps, like a crash. */
        @JavascriptInterface
        public boolean crash() {
            runOnUiThread(() -> {
                if (callAudio.active()) moveTaskToBack(true); // a typo must not cut off the call behind Sudoku
                else finishAndRemoveTask();
            });
            return true;
        }

        /** Sudoku's "Keep screen on" setting, while a game is open. */
        @JavascriptInterface
        public boolean keepScreenOn(final boolean on) {
            runOnUiThread(() -> {
                if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            });
            return true;
        }

        /** Rings for a call while the messenger isn't on screen. */
        @JavascriptInterface
        public boolean ring(String id, String me, String from) {
            Ringer.start(MainActivity.this, id, me, from);
            return true;
        }

        @JavascriptInterface
        public boolean ringStop(String id) {
            Ringer.stop(MainActivity.this, id);
            return true;
        }

        @JavascriptInterface
        public boolean ringTone(boolean on) {
            Ringer.tone(MainActivity.this, on);
            return true;
        }

        /** This phone was ringing and nobody answered. */
        @JavascriptInterface
        public boolean ringMissed(String id, String me) {
            Ringer.missed(MainActivity.this, id, me);
            return true;
        }

        @JavascriptInterface
        public boolean ringHush(String from) {
            Ringer.hush(from);
            return true;
        }

        @JavascriptInterface
        public boolean ringNo(String id) {
            Ringer.markGone(MainActivity.this, id);
            return true;
        }

        /** "gone" for a call that was already turned down on this phone. */
        @JavascriptInterface
        public String ringGone(String id) {
            return Ringer.gone(MainActivity.this, id) ? "gone" : "";
        }

        @JavascriptInterface
        public boolean setCallName(String name, String me) {
            Ringer.setName(MainActivity.this, name, me);
            return true;
        }

        /** The call that was answered before the page was ready, once. */
        @JavascriptInterface
        public String takeAnswer() {
            JSONObject a = answer;
            answer = null;
            return a == null ? "" : a.toString();
        }

        /** The page is showing the call now. */
        @JavascriptInterface
        public boolean callShown() {
            runOnUiThread(() -> uncover());
            return true;
        }

        /** A call fills the screen, or no longer does. */
        @JavascriptInterface
        public boolean callBars(boolean on) {
            runOnUiThread(() -> { if (on || !waiting) bars(on); });
            return true;
        }

        @JavascriptInterface
        public boolean callState(boolean muted, double since) {
            CallService.state(MainActivity.this, muted, (long) since);
            return true;
        }

        /** Android 14 has a switch for this. */
        @JavascriptInterface
        public String lockScreenCalls() {
            if (Build.VERSION.SDK_INT < 34) return "on";
            return getSystemService(android.app.NotificationManager.class).canUseFullScreenIntent() ? "on" : "ask";
        }

        @JavascriptInterface
        public boolean askLockScreenCalls() {
            runOnUiThread(() -> {
                try {
                    startActivity(new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.fromParts("package", getPackageName(), null)));
                } catch (Exception ignored) { }
            });
            return true;
        }

        @JavascriptInterface
        public boolean setRing(String mode, String me) {
            Ringer.setMode(MainActivity.this, mode, me);
            return true;
        }

        /** A call begins: call sound, and the service that keeps it going in the background. */
        @JavascriptInterface
        public boolean callStart(final boolean speaker) {
            runOnUiThread(() -> {
                callAudio.start(speaker);
                waiting = false;
                later.removeCallbacks(giveUp);
                CallService.start(MainActivity.this);
                overLock();
                setVolumeControlStream(android.media.AudioManager.STREAM_VOICE_CALL);
            });
            return true;
        }

        /** The two phones are connected. */
        @JavascriptInterface
        public boolean callUp() {
            runOnUiThread(() -> { if (callAudio.active()) callAudio.settle(); });
            return true;
        }

        @JavascriptInterface
        public boolean callSpeaker(final boolean on) {
            runOnUiThread(() -> callAudio.speaker(on));
            return true;
        }

        @JavascriptInterface
        public boolean callEnd() {
            runOnUiThread(() -> endCall());
            return true;
        }

        @JavascriptInterface
        public String pushToken() {
            return pushReady() ? Notify.prefs(MainActivity.this).getString("token", "") : "";
        }

        @JavascriptInterface
        public boolean pushAvailable() {
            return pushReady();
        }

        @JavascriptInterface
        public String notifyStatus() {
            return notifyState();
        }

        @JavascriptInterface
        public String micState() {
            return checkSelfPermission("android.permission.RECORD_AUDIO") == PackageManager.PERMISSION_GRANTED ? "granted" : "ask";
        }

        @JavascriptInterface
        public String camState() {
            return allowed("android.permission.CAMERA") ? "granted" : "ask";
        }

        @JavascriptInterface
        public boolean askCam() {
            runOnUiThread(() -> requestPermissions(new String[]{"android.permission.CAMERA"}, REQ_CAM_ASK));
            return true;
        }

        /** Video started: use the speaker unless a headset is connected. */
        @JavascriptInterface
        public boolean callLoud() {
            return callAudio.loud();
        }

        @JavascriptInterface
        public boolean askMic() {
            runOnUiThread(() -> requestPermissions(new String[]{"android.permission.RECORD_AUDIO"}, REQ_MIC_ASK));
            return true;
        }

        /** This app's page in Android settings, where permissions can be switched on. */
        @JavascriptInterface
        public boolean openAppSettings() {
            runOnUiThread(() -> {
                try {
                    startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getPackageName(), null)));
                } catch (Exception ignored) { }
            });
            return true;
        }

        /** The page has finished with a camera photo: remove it from the phone. */
        @JavascriptInterface
        public void photoDone() {
            clear("camera");
        }

        /** Said just before a video is picked: whether big ones should be made smaller. */
        @JavascriptInterface
        public boolean videoPick(boolean smaller) {
            smallerVideos = smaller;
            return true;
        }

        /** Starts writing a temporary copy of a received file, so another app can show it. */
        @JavascriptInterface
        public synchronized String viewOpen(String name) {
            dropSave();
            try {
                clear("open");
                File f = new File(getCacheDir(), "open/" + safeName(name));
                f.getParentFile().mkdirs();
                savingTo = new FileOutputStream(f);
                saving = FileProvider.getUriForFile(MainActivity.this, getPackageName() + ".camera", f);
                return saving.toString();
            } catch (Exception e) {
                dropSave();
                return "";
            }
        }

        /** Shows that copy in whichever app opens its kind. The copy is deleted when the person comes back. */
        @JavascriptInterface
        public synchronized boolean viewShow(String id, String mime) {
            if (saving == null || !saving.toString().equals(id)) return false;
            Uri f = saving;
            try {
                savingTo.close();
                savingTo = null;
                saving = null;
                String name = f.getLastPathSegment(), type = null;
                int dot = name == null ? -1 : name.lastIndexOf('.');
                if (dot >= 0) type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substring(dot + 1).toLowerCase(Locale.ROOT));
                if (type == null) type = mime;
                startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(f, type).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
                return true;
            } catch (Exception e) {
                clear("open");
                return false;
            }
        }

        private String safeName(String name) {
            String s = name == null ? "" : name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").replaceAll("^[._\\s]+", "");
            return s.isEmpty() ? "file" : s;
        }

        /** Shows Android's notification permission prompt once (Android 13+). */
        @JavascriptInterface
        public String askNotify() {
            String st = notifyState();
            if ("ask".equals(st) && Build.VERSION.SDK_INT >= 33) {
                Notify.prefs(MainActivity.this).edit().putBoolean("asked", true).apply();
                runOnUiThread(() -> requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, REQ_NOTIFY));
            }
            return st;
        }

        @JavascriptInterface
        public boolean openNotifySettings() {
            runOnUiThread(() -> {
                try {
                    Intent i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                    i.putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName());
                    startActivity(i);
                } catch (Exception ignored) { }
            });
            return true;
        }

        @JavascriptInterface
        public boolean setQuiet(String json, String me) {
            Notify.setQuiet(MainActivity.this, json, me);
            return true;
        }

        @JavascriptInterface
        public boolean setMuted(String json, String me) {
            Notify.setMuted(MainActivity.this, json, me);
            return true;
        }

        private Uri saving;
        private OutputStream savingTo;

        /** Starts saving a photo or video to the gallery, or a file to Downloads. Gives "" if this phone can't. */
        @JavascriptInterface
        public synchronized String saveOpen(String name, String mime) {
            if (Build.VERSION.SDK_INT < 29 || mime == null) return "";
            boolean photo = mime.matches("image/(jpeg|png|webp|gif)"), video = mime.startsWith("video/");
            dropSave();
            try {
                ContentValues v = new ContentValues();
                v.put(MediaStore.MediaColumns.DISPLAY_NAME, safeName(name));
                v.put(MediaStore.MediaColumns.MIME_TYPE, mime);
                v.put(MediaStore.MediaColumns.RELATIVE_PATH, photo ? "Pictures/Sudoku" : video ? "Movies/Sudoku" : "Download/Sudoku");
                v.put(MediaStore.MediaColumns.IS_PENDING, 1);
                saving = getContentResolver().insert(photo ? MediaStore.Images.Media.EXTERNAL_CONTENT_URI : video ? MediaStore.Video.Media.EXTERNAL_CONTENT_URI : MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                savingTo = saving == null ? null : getContentResolver().openOutputStream(saving);
                if (savingTo == null) { dropSave(); return ""; }
                return saving.toString();
            } catch (Exception e) {
                dropSave();
                return "";
            }
        }

        @JavascriptInterface
        public synchronized boolean saveChunk(String id, String b64) {
            if (saving == null || savingTo == null || !saving.toString().equals(id)) return false;
            try {
                savingTo.write(Base64.decode(b64, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP));
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public synchronized boolean saveClose(String id, boolean ok) {
            if (saving == null || !saving.toString().equals(id)) return false;
            if (!ok) { dropSave(); return true; }
            try {
                savingTo.close();
                savingTo = null;
                ContentValues v = new ContentValues();
                v.put(MediaStore.MediaColumns.IS_PENDING, 0);
                getContentResolver().update(saving, v, null, null);
                saving = null;
                return true;
            } catch (Exception e) {
                dropSave();
                return false;
            }
        }

        /** Throws away a half-written photo. */
        private void dropSave() {
            try { if (savingTo != null) savingTo.close(); } catch (Exception ignored) { }
            try { if (saving != null) getContentResolver().delete(saving, null, null); } catch (Exception ignored) { }
            savingTo = null;
            saving = null;
        }

        @JavascriptInterface
        public boolean setUnseen(String json) {
            java.util.Set<String> out = new java.util.HashSet<>();
            try {
                org.json.JSONArray a = new org.json.JSONArray(json);
                for (int i = 0; i < a.length(); i++) out.add(a.getString(i));
            } catch (Exception ignored) { }
            unseen = out;
            return true;
        }

        @JavascriptInterface
        public boolean setCovered(boolean on) {
            covered = on;
            runOnUiThread(MainActivity.this::overLock);
            return true;
        }

        @JavascriptInterface
        public boolean setActive(String me) {
            Notify.setActive(MainActivity.this, me);
            return true;
        }

        @JavascriptInterface
        public boolean setNotifyName(boolean show) {
            Notify.prefs(MainActivity.this).edit().putBoolean("showName", show).apply();
            return true;
        }

        @JavascriptInterface
        public boolean clearNotifications() {
            Notify.clearAll(MainActivity.this);
            return true;
        }

        /** The chat a tapped notification asked to open, once. */
        @JavascriptInterface
        public String takeOpen() {
            String f = pendingOpen;
            pendingOpen = null;
            return f == null ? "" : f;
        }
    }

    @Override
    public void onBackPressed() {
        web.evaluateJavascript("(window.veilBack && window.veilBack()) ? 'y' : 'n'", v -> {
            if (v == null || !v.contains("y")) moveTaskToBack(true);
        });
    }

    // FLAG_SECURE blocks screenshots and blanks the recent-apps card. Hidden chats need both; normal chats
    // need only the card, so the flag is set for the background and for hidden chats, and cleared otherwise.
    private void applySecureFlag() {
        runOnUiThread(() -> {
            if (inAppSecure || (paused && blankRecents)) getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
            else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
        });
    }

    @Override
    protected void onPause() {
        foreground = false;
        paused = true;
        applySecureFlag();
        web.evaluateJavascript("window.veilPause && window.veilPause()", null);
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        clear("open"); // a file shown in another app has been looked at
        paused = false;
        applySecureFlag();
        foreground = true;
        current = new WeakReference<>(this);
        Notify.clearAll(this);
        web.evaluateJavascript("window.veilResume && window.veilResume()", null);
        if (answer != null) web.evaluateJavascript("window.veilAnswer && window.veilAnswer()", null);
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onDestroy() {
        try { unregisterReceiver(homeKey); } catch (Exception ignored) { }
        later.removeCallbacksAndMessages(null);
        Ringer.tone(this, false);
        endCall();
        later.removeCallbacksAndMessages(null);
        if (web != null) web.destroy();
        super.onDestroy();
    }
}
