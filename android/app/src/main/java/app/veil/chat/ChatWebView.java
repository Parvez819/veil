package app.veil.chat;

import android.content.ClipDescription;
import android.content.Context;
import android.net.Uri;
import android.os.Build;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputConnection;
import android.webkit.WebView;

import androidx.core.view.inputmethod.EditorInfoCompat;
import androidx.core.view.inputmethod.InputConnectionCompat;

import java.io.InputStream;

/** A web view that tells the keyboard it takes pictures, so GIFs and stickers arrive as pictures and not as links. */
final class ChatWebView extends WebView {
    ChatWebView(Context c) { super(c); }

    @Override
    @SuppressWarnings("deprecation") // the newer way needs a View listener that web views don't pass on
    public InputConnection onCreateInputConnection(EditorInfo info) {
        InputConnection plain = super.onCreateInputConnection(info);
        if (plain == null) return null;
        EditorInfoCompat.setContentMimeTypes(info, Gifs.TYPES);
        return InputConnectionCompat.createWrapper(plain, info, (content, flags, opts) -> {
            String type = typeOf(content.getDescription());
            if (type == null) return false;
            boolean ask = Build.VERSION.SDK_INT >= 25 && (flags & InputConnectionCompat.INPUT_CONTENT_GRANT_READ_URI_PERMISSION) != 0;
            if (ask) try { content.requestPermission(); } catch (Exception e) { return false; }
            Uri uri = content.getContentUri();
            new Thread(() -> {
                String id = "";
                try (InputStream in = getContext().getContentResolver().openInputStream(uri)) {
                    if (in != null) id = Gifs.keep(in, type);
                } catch (Exception ignored) {
                } finally {
                    if (ask) try { content.releasePermission(); } catch (Exception ignored) { }
                }
                String js = "window.veilGif&&veilGif('" + id + "','" + type + "')";
                post(() -> evaluateJavascript(js, null));
            }).start();
            return true;
        });
    }

    private static String typeOf(ClipDescription d) {
        for (String t : Gifs.TYPES) if (d.hasMimeType(t)) return t;
        return null;
    }
}
