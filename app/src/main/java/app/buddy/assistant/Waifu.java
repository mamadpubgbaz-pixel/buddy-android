package app.buddy.assistant;

import android.annotation.SuppressLint;
import android.content.Context;
import android.graphics.Color;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.util.ArrayList;
import java.util.List;

/**
 * The transparent Live2D waifu layer (assets/waifu): one WebView behind the chat screen, one in the floating bubble.
 * Main thread only; if WebView can't be made, create returns null and the app looks exactly as it did before.
 */
final class Waifu {
    private static final String PAGE = "file:///android_asset/waifu/index.html";
    private static final List<WebView> LIVE = new ArrayList<>();
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static boolean talkingNow;
    private static Runnable talkOff;

    private Waifu() {
    }

    /**
     * A transparent, non-scrolling WebView on the waifu page: bubble=false the full figure for the chat background,
     * bubble=true the head for the floating bubble. Null when WebView is unavailable or we're off the main thread.
     */
    @SuppressLint("SetJavaScriptEnabled")
    @SuppressWarnings("deprecation")
    static WebView create(Context c, boolean bubble) {
        if (Looper.myLooper() != Looper.getMainLooper()) return null;
        try {
            WebView w = new WebView(c);
            w.setBackgroundColor(Color.TRANSPARENT);
            w.setLayerType(View.LAYER_TYPE_HARDWARE, null);
            w.setVerticalScrollBarEnabled(false);
            w.setHorizontalScrollBarEnabled(false);
            w.setOverScrollMode(View.OVER_SCROLL_NEVER);
            w.setFocusable(false);
            w.setFocusableInTouchMode(false);
            w.setLongClickable(false);
            w.setHapticFeedbackEnabled(false);
            WebSettings s = w.getSettings();
            s.setJavaScriptEnabled(true);
            s.setDomStorageEnabled(true);
            s.setAllowFileAccess(true);
            s.setAllowFileAccessFromFileURLs(true);
            s.setAllowUniversalAccessFromFileURLs(true);
            s.setJavaScriptCanOpenWindowsAutomatically(false);
            s.setSupportMultipleWindows(false);
            s.setSupportZoom(false);
            s.setBuiltInZoomControls(false);
            s.setDisplayZoomControls(false);
            s.setMediaPlaybackRequiresUserGesture(false);
            w.setWebViewClient(new WebViewClient() {
                @Override
                public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                    return true; // (stays on the local waifu page: no links, no navigation)
                }

                @Override
                public void onPageFinished(WebView view, String url) {
                    if (talkingNow) eval(view, "window.waifuSetTalking&&window.waifuSetTalking(true)");
                }
            });
            w.loadUrl(PAGE + (bubble ? "?mode=bubble" : ""));
            LIVE.add(w);
            return w;
        } catch (Throwable t) {
            return null;
        }
    }

    /** Takes the WebView out of the page and destroys it (main thread; posts itself if called elsewhere). */
    static void release(final WebView w) {
        if (w == null) return;
        if (Looper.myLooper() != Looper.getMainLooper()) {
            MAIN.post(() -> release(w));
            return;
        }
        LIVE.remove(w);
        try {
            ViewGroup p = (ViewGroup) w.getParent();
            if (p != null) p.removeView(w);
            w.stopLoading();
            w.loadUrl("about:blank");
            w.destroy();
        } catch (Throwable ignored) {
        }
    }

    /** Lip-sync on or off in every live waifu layer; talking(false) also cancels a pending auto-off. */
    static void talking(final boolean on) {
        if (Looper.myLooper() != Looper.getMainLooper()) {
            MAIN.post(() -> talking(on));
            return;
        }
        if (talkOff != null) {
            MAIN.removeCallbacks(talkOff);
            talkOff = null;
        }
        setTalking(on);
    }

    /** Lip-sync on for a reply of this many characters, off by itself once it should have been read. */
    static void talking(boolean on, long chars) {
        if (!on) {
            talking(false);
            return;
        }
        long hold = Math.min(30_000L, Math.max(1_500L, chars * 75L));
        if (Looper.myLooper() != Looper.getMainLooper()) {
            MAIN.post(() -> talking(true, chars));
            return;
        }
        if (talkOff != null) MAIN.removeCallbacks(talkOff);
        setTalking(true);
        talkOff = () -> {
            talkOff = null;
            setTalking(false);
        };
        MAIN.postDelayed(talkOff, hold);
    }

    /** A little reaction (the waifu's tap motion) in every live layer. */
    static void tap() {
        if (Looper.myLooper() != Looper.getMainLooper()) {
            MAIN.post(Waifu::tap);
            return;
        }
        for (int i = LIVE.size() - 1; i >= 0; i--) {
            eval(LIVE.get(i), "window.waifuTap&&window.waifuTap()");
        }
    }

    private static void setTalking(boolean on) {
        talkingNow = on;
        for (int i = LIVE.size() - 1; i >= 0; i--) {
            eval(LIVE.get(i), "window.waifuSetTalking&&window.waifuSetTalking(" + (on ? "true" : "false") + ")");
        }
    }

    private static void eval(WebView w, String js) {
        try {
            w.evaluateJavascript(js, null);
        } catch (Throwable ignored) {
        }
    }
}
