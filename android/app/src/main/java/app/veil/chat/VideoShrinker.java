package app.veil.chat;

import android.content.Context;
import android.content.res.AssetFileDescriptor;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;

import androidx.annotation.OptIn;
import androidx.media3.common.Effect;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.effect.Presentation;
import androidx.media3.transformer.Composition;
import androidx.media3.transformer.DefaultEncoderFactory;
import androidx.media3.transformer.EditedMediaItem;
import androidx.media3.transformer.EditedMediaItemSequence;
import androidx.media3.transformer.Effects;
import androidx.media3.transformer.ExportException;
import androidx.media3.transformer.ExportResult;
import androidx.media3.transformer.ProgressHolder;
import androidx.media3.transformer.Transformer;
import androidx.media3.transformer.VideoEncoderSettings;

import com.google.common.collect.ImmutableList;

import java.io.File;

/**
 * Makes a smaller copy of a video so it fits the 25 MB sending limit. Runs entirely on the phone.
 * Whatever goes wrong, the answer is "no" and the original is used: picking a video never fails here.
 */
@OptIn(markerClass = UnstableApi.class)
final class VideoShrinker {
    interface Progress { void at(int percent); }
    interface Done { void done(boolean madeSmaller); }

    private static final long MB = 1024 * 1024, LIMIT = 25 * MB, AIM = 22 * MB, SMALL = 8 * MB;
    private static final int SOUND = 128_000, STUCK_MS = 45_000;

    private VideoShrinker() { }

    /** Call on the main thread; both callbacks arrive there too. */
    static void run(Context c, Uri in, File out, boolean smaller, Progress progress, Done done) {
        int w, h;
        long ms;
        try (Reader r = new Reader()) {
            long size = sizeOf(c, in);
            // With "Send smaller copies" on, anything sizeable shrinks; otherwise only what couldn't be sent at all.
            if (size > 0 && size <= (smaller ? SMALL : LIMIT)) { done.done(false); return; }
            r.setDataSource(c, in);
            w = number(r, MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH);
            h = number(r, MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT);
            ms = number(r, MediaMetadataRetriever.METADATA_KEY_DURATION);
            if (number(r, MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION) % 180 != 0) { int t = w; w = h; h = t; }
        } catch (Exception e) {
            done.done(false);
            return;
        }
        if (w <= 0 || h <= 0 || ms <= 0) { done.done(false); return; }

        long room = AIM * 8 * 1000 / ms - SOUND; // bits per second left for the picture
        if (room < 250_000) { done.done(false); return; } // too long; the page explains the limit
        int bitrate = (int) Math.min(2_500_000, room), side = bitrate > 1_400_000 ? 720 : bitrate > 600_000 ? 480 : 360;
        double k = Math.min(1.0, side / (double) Math.min(w, h));
        int tw = even(w * k), th = even(h * k);

        Handler main = new Handler(Looper.getMainLooper());
        boolean[] over = {false};
        Transformer[] job = {null};
        long[] last = {0, System.currentTimeMillis()}; // progress seen, and when it last moved
        java.util.function.Consumer<Boolean> end = ok -> {
            if (over[0]) return;
            over[0] = true;
            main.removeCallbacksAndMessages(null);
            boolean good = ok && out.length() > 0 && out.length() <= LIMIT;
            if (!good) out.delete();
            done.done(good);
        };
        try {
            Effect fit = Presentation.createForWidthAndHeight(tw, th, Presentation.LAYOUT_SCALE_TO_FIT);
            EditedMediaItem item = new EditedMediaItem.Builder(MediaItem.fromUri(in))
                    .setEffects(new Effects(ImmutableList.of(), ImmutableList.of(fit))).build();
            Composition.Builder film = new Composition.Builder(new EditedMediaItemSequence(item));
            if (Build.VERSION.SDK_INT >= 29) film.setHdrMode(Composition.HDR_MODE_TONE_MAP_HDR_TO_SDR_USING_OPEN_GL);
            job[0] = new Transformer.Builder(c)
                    .setVideoMimeType(MimeTypes.VIDEO_H264)
                    .setAudioMimeType(MimeTypes.AUDIO_AAC)
                    .setEncoderFactory(new DefaultEncoderFactory.Builder(c)
                            .setRequestedVideoEncoderSettings(new VideoEncoderSettings.Builder().setBitrate(bitrate).build()).build())
                    .addListener(new Transformer.Listener() {
                        @Override public void onCompleted(Composition x, ExportResult r) { end.accept(true); }
                        @Override public void onError(Composition x, ExportResult r, ExportException e) { end.accept(false); }
                    }).build();
            job[0].start(film.build(), out.getAbsolutePath());
        } catch (Exception e) {
            end.accept(false);
            return;
        }
        progress.at(0);
        main.postDelayed(new Runnable() {
            @Override public void run() {
                if (over[0]) return;
                ProgressHolder p = new ProgressHolder();
                try {
                    if (job[0].getProgress(p) == Transformer.PROGRESS_STATE_AVAILABLE && p.progress != last[0]) { last[0] = p.progress; last[1] = System.currentTimeMillis(); }
                    if (System.currentTimeMillis() - last[1] > STUCK_MS) { job[0].cancel(); end.accept(false); return; }
                } catch (Exception ignored) { }
                progress.at((int) last[0]);
                main.postDelayed(this, 700);
            }
        }, 700);
    }

    /** MediaMetadataRetriever only became closeable in Android 10. */
    private static final class Reader extends MediaMetadataRetriever {
        @Override public void close() { try { release(); } catch (Exception ignored) { } }
    }

    private static int number(MediaMetadataRetriever r, int key) {
        String s = r.extractMetadata(key);
        try { return s == null ? 0 : Integer.parseInt(s); } catch (NumberFormatException e) { return 0; }
    }

    private static int even(double v) { return Math.max(2, (int) Math.round(v / 2) * 2); }

    private static long sizeOf(Context c, Uri u) {
        try (AssetFileDescriptor f = c.getContentResolver().openAssetFileDescriptor(u, "r")) {
            return f == null ? -1 : f.getLength();
        } catch (Exception e) {
            return -1;
        }
    }
}
