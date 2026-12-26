package app.veil.chat;

import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.view.Window;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * The screen of an ordinary phone call, drawn by the phone itself so it's there at once, before the web page
 * has loaded. The page draws the same thing (phoneCall in app.js) and takes over from it. Only ever shows
 * the name the person chose, never who is calling.
 */
final class CallFace {
    static final int BACK = 0xFF17191C, SOFT = 0xFFC3C8CE, RED = 0xFFD0342A, GREEN = 0xFF23804A, AVATAR = 0xFF46607A;

    private CallFace() { }

    static View ringing(Context c, String name, Runnable no, Runnable yes) {
        LinearLayout page = page(c, name, "Incoming call");
        LinearLayout row = new LinearLayout(c);
        row.setPadding(dp(c, 34), 0, dp(c, 34), 0);
        row.addView(button(c, R.drawable.ic_call_end, "Decline", RED, 78, true, no), new LinearLayout.LayoutParams(0, -2, 1));
        row.addView(button(c, R.drawable.ic_call, "Answer", GREEN, 78, true, yes), new LinearLayout.LayoutParams(0, -2, 1));
        page.addView(row, new LinearLayout.LayoutParams(-1, -2));
        return page;
    }

    static View connecting(Context c, String name, Runnable end) {
        LinearLayout page = page(c, name, "Connecting");
        page.addView(button(c, R.drawable.ic_call_end, "End call", RED, 76, false, end), new LinearLayout.LayoutParams(-1, -2));
        return page;
    }

    private static LinearLayout page(Context c, String name, String line) {
        LinearLayout l = new LinearLayout(c);
        l.setOrientation(LinearLayout.VERTICAL);
        l.setGravity(Gravity.CENTER_HORIZONTAL);
        l.setBackgroundColor(BACK);
        l.setClickable(true); // nothing underneath can be touched
        l.setPadding(0, dp(c, 90), 0, dp(c, 34));
        // Room for the status and navigation bars.
        l.setOnApplyWindowInsetsListener((v, in) -> {
            v.setPadding(0, dp(c, 78) + in.getSystemWindowInsetTop(), 0, dp(c, 34) + in.getSystemWindowInsetBottom());
            return in;
        });

        TextView face = text(c, letter(name), 47, Color.WHITE);
        face.setGravity(Gravity.CENTER);
        face.setBackground(oval(AVATAR));
        face.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        l.addView(face, new LinearLayout.LayoutParams(dp(c, 112), dp(c, 112)));

        TextView title = text(c, name, 34, Color.WHITE);
        title.setGravity(Gravity.CENTER);
        title.setMaxLines(3);
        title.setEllipsize(TextUtils.TruncateAt.END);
        title.setPadding(dp(c, 24), dp(c, 22), dp(c, 24), 0);
        l.addView(title, new LinearLayout.LayoutParams(-1, -2));

        TextView sub = text(c, line, 17, SOFT);
        sub.setPadding(0, dp(c, 6), 0, 0);
        l.addView(sub, new LinearLayout.LayoutParams(-2, -2));
        l.addView(new View(c), new LinearLayout.LayoutParams(1, 0, 1));
        return l;
    }

    private static View button(Context c, int icon, String label, int color, int size, boolean named, Runnable tap) {
        LinearLayout l = new LinearLayout(c);
        l.setOrientation(LinearLayout.VERTICAL);
        l.setGravity(Gravity.CENTER_HORIZONTAL);
        ImageButton b = new ImageButton(c);
        b.setImageResource(icon);
        b.setContentDescription(label);
        b.setScaleType(ImageButton.ScaleType.FIT_CENTER);
        int in = dp(c, (size - 30) / 2);
        b.setPadding(in, in, in, in);
        b.setBackground(new RippleDrawable(ColorStateList.valueOf(0x55FFFFFF), oval(color), null));
        b.setOnClickListener(v -> tap.run());
        l.addView(b, new LinearLayout.LayoutParams(dp(c, size), dp(c, size)));
        if (named) {
            TextView t = text(c, label, 14, SOFT);
            t.setPadding(0, dp(c, 8), 0, 0);
            t.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
            l.addView(t, new LinearLayout.LayoutParams(-2, -2));
        }
        return l;
    }

    private static TextView text(Context c, String s, int sp, int color) {
        TextView t = new TextView(c);
        t.setText(s);
        t.setTextSize(sp);
        t.setTextColor(color);
        return t;
    }

    private static GradientDrawable oval(int color) {
        GradientDrawable d = new GradientDrawable();
        d.setShape(GradientDrawable.OVAL);
        d.setColor(color);
        return d;
    }

    static String letter(String name) {
        return name.isEmpty() ? "" : name.substring(0, name.offsetByCodePoints(0, 1)).toUpperCase(java.util.Locale.ROOT);
    }

    /** The same round letter as a picture, for the notifications. */
    static Bitmap avatar(Context c, String name) {
        int s = dp(c, 48);
        Bitmap b = Bitmap.createBitmap(s, s, Bitmap.Config.ARGB_8888);
        Canvas g = new Canvas(b);
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
        p.setColor(AVATAR);
        g.drawCircle(s / 2f, s / 2f, s / 2f, p);
        p.setColor(Color.WHITE);
        p.setTextSize(s * .42f);
        p.setTextAlign(Paint.Align.CENTER);
        g.drawText(letter(name), s / 2f, s / 2f - (p.ascent() + p.descent()) / 2, p);
        return b;
    }

    /** The phone's own strips above and below, in the call's colour with light icons. */
    @SuppressWarnings("deprecation")
    static void bars(Window w) {
        w.setStatusBarColor(BACK);
        w.setNavigationBarColor(BACK);
        View d = w.getDecorView();
        d.setSystemUiVisibility(d.getSystemUiVisibility() & ~(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | (android.os.Build.VERSION.SDK_INT >= 26 ? View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR : 0)));
    }

    static int dp(Context c, int n) {
        return Math.round(n * c.getResources().getDisplayMetrics().density);
    }
}
