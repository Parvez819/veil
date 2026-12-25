package app.veil.chat;

import android.net.Uri;
import android.webkit.WebResourceResponse;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * GIFs for the page: ones the keyboard hands over, and ones that arrive as a link to a GIF service.
 * Nothing is written to the phone's storage.
 */
final class Gifs {
    private static final String[] SITES = {"klipy.com", "tenor.com", "giphy.com"}; // same list as web/gif.js
    static final String[] TYPES = {"image/gif", "image/webp", "image/png", "image/jpeg"};
    private static final int MAX = 15 * 1024 * 1024;

    private static final class Item {
        final byte[] bytes;
        final String type;
        Item(byte[] b, String t) { bytes = b; type = t; }
    }

    private static final Map<String, Item> waiting = new ConcurrentHashMap<>();

    private Gifs() { }

    /** Keeps what the keyboard handed over until the page collects it, once. */
    static String keep(InputStream in, String type) throws IOException {
        waiting.clear();
        String id = UUID.randomUUID().toString();
        waiting.put(id, new Item(read(in), type));
        return id;
    }

    /** /kbd/{id}: the picture from the keyboard. */
    static WebResourceResponse fromKeyboard(String id) {
        Item i = waiting.remove(id);
        return i == null ? null : answer(i);
    }

    /** /gif?u=...: a GIF from one of the services above, and nowhere else. */
    static WebResourceResponse fromLink(String link) {
        HttpURLConnection c = null;
        try {
            for (int hop = 0; hop < 4; hop++) {
                if (!allowed(link)) return null; // checked again after every redirect
                c = (HttpURLConnection) new URL(link).openConnection();
                c.setInstanceFollowRedirects(false);
                c.setConnectTimeout(10_000);
                c.setReadTimeout(15_000);
                c.setUseCaches(false);
                c.setRequestProperty("Accept", "image/gif,image/webp");
                c.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android)");
                int code = c.getResponseCode();
                if (code >= 300 && code < 400) {
                    String to = c.getHeaderField("Location");
                    c.disconnect();
                    if (to == null) return null;
                    link = new URL(new URL(link), to).toString();
                    continue;
                }
                String type = c.getContentType();
                type = type == null ? "" : type.split(";")[0].trim().toLowerCase(java.util.Locale.ROOT);
                if (code != 200 || !(type.equals("image/gif") || type.equals("image/webp"))) return null;
                try (InputStream in = c.getInputStream()) { return answer(new Item(read(in), type)); }
            }
        } catch (Exception ignored) {
        } finally {
            if (c != null) c.disconnect();
        }
        return null;
    }

    private static boolean allowed(String link) {
        if (link == null) return false;
        Uri u = Uri.parse(link);
        String host = u.getHost();
        if (!"https".equals(u.getScheme()) || host == null || u.getUserInfo() != null || u.getPort() != -1) return false;
        for (String s : SITES) if (host.equals(s) || host.endsWith("." + s)) return true;
        return false;
    }

    private static byte[] read(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] b = new byte[32768];
        for (int n; (n = in.read(b)) > 0; ) {
            if (out.size() + n > MAX) throw new IOException("too big");
            out.write(b, 0, n);
        }
        return out.toByteArray();
    }

    private static WebResourceResponse answer(Item i) {
        WebResourceResponse r = new WebResourceResponse(i.type, null, new ByteArrayInputStream(i.bytes));
        Map<String, String> h = new HashMap<>();
        h.put("Cache-Control", "no-store");
        h.put("X-Content-Type-Options", "nosniff");
        r.setResponseHeaders(h);
        return r;
    }
}
