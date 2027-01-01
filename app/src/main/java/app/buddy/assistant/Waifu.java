package app.buddy.assistant;

import android.annotation.SuppressLint;
import android.content.Context;
import android.graphics.Color;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.ValueCallback;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * The transparent interactive anime companion layer (assets/waifu): one WebView behind the chat screen, one in the
 * floating bubble. Main thread only; if WebView can't be made, create returns null and the app looks exactly as it
 * did before.
 */
final class Waifu {
    private static final String PAGE = "file:///android_asset/waifu/index.html";
    private static final List<WebView> LIVE = new ArrayList<>();
    /** The floating bubble's layer: it stays full-body at its own framing, never scaled with the chat's. */
    private static final List<WebView> BUBBLE = new ArrayList<>();
    private static final Map<WebView, List<ValueCallback<String>>> PENDING = new HashMap<>();
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static boolean talkingNow;
    private static Runnable talkOff;
    private static String currentMood = "idle";
    private static float currentScale;

    // reactions and the automatic fallback (one message -> one reaction, coalesced)
    private static final long COALESCE_MS = 700L;
    private static final long AGENT_GRACE_MS = 2000L;
    private static String lastMsgKey;
    private static long lastReactAt;
    private static String lastReaction = "";
    private static String strongest = "";
    private static String pending = "";
    private static Runnable pendingRun;
    private static String pendingReaction = "";
    private static long pendingReactionAt;
    private static long agentReactAt;

    private Waifu() {
    }

    static String sizeName(int idx) {
        switch (idx) {
            case 0:
                return "small";
            case 2:
                return "large";
            case 3:
                return "full";
            case 1:
            default:
                return "medium";
        }
    }

    static float sizeFactor(int idx) {
        switch (idx) {
            case 0:
                return 0.55f;
            case 2:
                return 0.92f;
            case 3:
                return 1.0f;
            case 1:
            default:
                return 0.75f;
        }
    }

    static WebView create(Context c, boolean bubble) {
        return create(c, bubble, sizeName(Prefs.waifuSize(c)));
    }

    /**
     * A transparent, non-scrolling WebView on the waifu page: bubble=false the full figure for the chat background at
     * the chosen size (small/medium/large/full), bubble=true the small full body in the floating bubble. Null when
     * WebView is unavailable or we're off the main thread.
     */
    @SuppressLint("SetJavaScriptEnabled")
    @SuppressWarnings("deprecation")
    static WebView create(Context c, final boolean bubble, String size) {
        if (Looper.myLooper() != Looper.getMainLooper()) return null;
        final String sz = "small".equals(size) || "large".equals(size) || "full".equals(size) ? size : "medium";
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
                    replay(view);
                }
            });
            w.loadUrl(PAGE + (bubble ? "?mode=bubble" : "?size=" + sz));
            LIVE.add(w);
            if (bubble) BUBBLE.add(w);
            return w;
        } catch (Throwable t) {
            return null;
        }
    }

    /** A newly loaded page catches up with the shared state: lip-sync, mood, scale and the last reaction. */
    private static void replay(WebView view) {
        StringBuilder js = new StringBuilder();
        if (talkingNow) js.append("window.waifuSetTalking&&window.waifuSetTalking(true);");
        if (!"idle".equals(currentMood)) {
            js.append("window.waifuSetMood&&window.waifuSetMood(\"").append(currentMood).append("\");");
        }
        if (currentScale > 0f && !BUBBLE.contains(view)) {
            js.append(String.format(Locale.US, "window.waifuSetScale&&window.waifuSetScale(%.3f);", currentScale));
        }
        long now = SystemClock.uptimeMillis();
        String r = !pending.isEmpty() ? pending : (now - pendingReactionAt < 8000L ? pendingReaction : "");
        if (!r.isEmpty()) {
            js.append("window.waifuReact&&window.waifuReact(\"").append(r).append("\");");
        }
        if (js.length() > 0) eval(view, js.toString());
    }

    /** Takes the WebView out of the page and destroys it (main thread; posts itself if called elsewhere). */
    static void release(final WebView w) {
        if (w == null) return;
        if (Looper.myLooper() != Looper.getMainLooper()) {
            MAIN.post(() -> release(w));
            return;
        }
        PENDING.remove(w);
        LIVE.remove(w);
        BUBBLE.remove(w);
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

    /** Plays a named reaction in every live layer (not counted as the agent's own choice). */
    static void react(String action) {
        postReact(action, false);
    }

    /** Plays a named reaction and records that the agent chose it, so the heuristic stays quiet this turn. */
    static void react(String chatId, String action) {
        postReact(action, true);
    }

    private static void postReact(String action, final boolean agent) {
        final String a = sanitise(action);
        if (a.isEmpty()) return;
        if (Looper.myLooper() != Looper.getMainLooper()) {
            MAIN.post(() -> applyReact(a, agent));
            return;
        }
        applyReact(a, agent);
    }

    private static void applyReact(String action, boolean agent) {
        long now = SystemClock.uptimeMillis();
        if (agent) agentReactAt = now;
        if (pendingRun != null) {
            MAIN.removeCallbacks(pendingRun);
            pendingRun = null;
        }
        pending = "";
        strongest = action;
        deliver(action);
    }

    private static void deliver(String action) {
        long now = SystemClock.uptimeMillis();
        lastReactAt = now;
        lastReaction = action;
        pendingReaction = action;
        pendingReactionAt = now;
        broadcast("window.waifuReact&&window.waifuReact(\"" + action + "\")");
    }

    /** Only a short lower-case action name ever reaches JavaScript. */
    private static String sanitise(String action) {
        if (action == null) return "";
        String s = action.trim().toLowerCase(Locale.ROOT);
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < s.length() && b.length() < 24; i++) {
            char c = s.charAt(i);
            if ((c >= 'a' && c <= 'z') || c == '_') b.append(c);
        }
        return b.toString();
    }

    /** Body mood loop: thinking, listening or idle. */
    static void setMood(final String mood) {
        final String m = "thinking".equals(mood) || "listening".equals(mood) ? mood : "idle";
        if (Looper.myLooper() != Looper.getMainLooper()) {
            MAIN.post(() -> setMood(m));
            return;
        }
        currentMood = m;
        broadcast("window.waifuSetMood&&window.waifuSetMood(\"" + m + "\")");
    }

    /** Applies the size chosen in chat options (0 small .. 3 full). */
    static void setScale(Context c) {
        setScale(sizeFactor(Prefs.waifuSize(c)));
    }

    /** Applies a scale factor directly (pinch); kept in range so head and shoes stay in frame. */
    static void setScale(final float f) {
        if (Float.isNaN(f) || Float.isInfinite(f)) return;
        final float v = Math.max(0.35f, Math.min(1.25f, f));
        if (Looper.myLooper() != Looper.getMainLooper()) {
            MAIN.post(() -> setScale(v));
            return;
        }
        currentScale = v;
        String js = String.format(Locale.US, "window.waifuSetScale&&window.waifuSetScale(%.3f)", v);
        for (int i = LIVE.size() - 1; i >= 0; i--) {
            WebView w = LIVE.get(i);
            if (!BUBBLE.contains(w)) eval(w, js);
        }
    }

    /** Tells the page a finger was tapped at (x, y) in its own pixels; the callback gets the body zone, or "none". */
    static void touch(final WebView w, final float x, final float y, final ValueCallback<String> cb) {
        if (w == null) return;
        if (Looper.myLooper() != Looper.getMainLooper()) {
            MAIN.post(() -> touch(w, x, y, cb));
            return;
        }
        final ValueCallback<String> done = new ValueCallback<String>() {
            @Override
            public void onReceiveValue(String v) {
                List<ValueCallback<String>> list = PENDING.get(w);
                if (list != null) {
                    list.remove(this);
                    if (list.isEmpty()) PENDING.remove(w);
                }
                if (!LIVE.contains(w)) return; // (released while the page was answering)
                if (cb != null) cb.onReceiveValue(cleanZone(v));
            }
        };
        List<ValueCallback<String>> list = PENDING.get(w);
        if (list == null) {
            list = new ArrayList<>();
            PENDING.put(w, list);
        }
        list.add(done);
        try {
            w.evaluateJavascript(String.format(Locale.US, "window.waifuTouch&&window.waifuTouch(%.2f,%.2f)", x, y), done);
        } catch (Throwable t) {
            list.remove(done);
            if (list.isEmpty()) PENDING.remove(w);
        }
    }

    private static String cleanZone(String v) {
        if (v == null) return "none";
        String s = v.trim();
        if (s.length() >= 2 && s.startsWith("\"") && s.endsWith("\"")) s = s.substring(1, s.length() - 1);
        s = s.replace("\\\"", "\"").replace("\\\\", "\\");
        if (s.isEmpty() || "null".equals(s) || "undefined".equals(s)) return "none";
        return s;
    }

    /* ------------------------------------------------------------------ automatic reactions from chat */

    /**
     * Watches a chat message (the user's or Buddy's reply) and plays a fitting reaction when the agent did not just
     * pick one itself. Keyed so the same stored message never reacts twice; close reactions keep only the stronger.
     */
    static void onMessage(String key, Kind kind, String text) {
        if (text == null || text.trim().isEmpty()) return;
        if (kind != Kind.USER && kind != Kind.BUDDY) return;
        if (Looper.myLooper() != Looper.getMainLooper()) {
            MAIN.post(() -> onMessage(key, kind, text));
            return;
        }
        if (key != null && key.equals(lastMsgKey)) return;
        lastMsgKey = key;
        long now = SystemClock.uptimeMillis();
        if (now - agentReactAt < AGENT_GRACE_MS) return; // (the agent already showed a reaction for this turn)
        String action = pick(kind, text);
        if (action == null) return;
        scheduleReaction(action, now);
    }

    private static void scheduleReaction(final String action, long now) {
        long since = now - lastReactAt;
        if (lastReactAt != 0 && since >= 0 && since < COALESCE_MS) {
            String held = strongest.isEmpty() ? lastReaction : strongest;
            if (strength(action) <= strength(held)) return; // (only the stronger one in the short window)
            strongest = action;
            pending = action;
            if (pendingRun != null) MAIN.removeCallbacks(pendingRun);
            pendingRun = () -> {
                pendingRun = null;
                String a = pending;
                pending = "";
                if (!a.isEmpty()) deliver(a);
            };
            MAIN.postDelayed(pendingRun, Math.max(1L, COALESCE_MS - since));
            return;
        }
        strongest = action;
        deliver(action);
    }

    private static int strength(String r) {
        if ("hug".equals(r) || "kiss".equals(r)) return 5;
        if ("blush".equals(r) || "shy".equals(r)) return 4;
        if ("laugh".equals(r) || "smile".equals(r)) return 3;
        if ("tilt".equals(r) || "nod".equals(r)) return 2;
        return 3;
    }

    private static String pick(Kind kind, String raw) {
        String t = cleanText(raw);
        if (t.isEmpty()) return null;
        boolean buddy = kind == Kind.BUDDY;
        if (any(t, "hug me", "hug", "hold me", "cuddle", "embrace", "🫂",
                "بغلم کن", "بغل کن", "آغوش", "در آغوشم بگیر")) return "hug";
        if (any(t, "kiss me", "kiss", "smooch", "peck", "💋", "😘",
                "بوسم کن", "بوس", "بوسه", "ماچ", "ماچم کن")) return "kiss";
        if (any(t, "hate", "stupid", "idiot", "dumb", "ugly", "annoying", "shut up", "stop it", "terrible",
                "awful", "sucks", "mad", "angry", "😡", "💢",
                "احمق", "خر", "زشت", "آزارم میده", "بسه", "عصبانی", "نفرت", "افتضاح", "مزخرف")) {
            return buddy ? "pout" : "angry";
        }
        if (any(t, "whatever", "meh", "boring", "not interested", "leave me alone", "😐", "😒",
                "مهم نیست", "بی‌تفاوت", "حوصلم نیست", "حوصله‌ام نیست", "خسته کننده", "ولم کن")) return "unimpressed";
        if (t.contains("?!") || t.contains("؟!") || any(t, "wow", "omg", "whoa", "seriously", "shock", "😮", "😲", "🤯",
                "وای", "واو", "جدی", "باورم نمیشه", "شوک")) return "surprised";
        if (any(t, "haha", "lol", "lmao", "funny", "joke", "hilarious", "😂", "🤣", "😆",
                "خند", "جوک", "مضحک")) return "laugh";
        if (any(t, "dance", "celebrate", "party", "we won", "yay", "🎉", "🎊",
                "برقص", "جشن", "بردیم")) return "dance";
        if (any(t, "beautiful", "pretty", "cute", "gorgeous", "lovely", "adorable", "amazing", "perfect", "sweet",
                "smart", "clever", "good job", "proud of you", "love you", "miss you", "my star", "kitty", "darling",
                "sweetheart", "best", "😍", "🥰", "❤️", "❤", "💖", "🩷",
                "زیبا", "قشنگ", "جذاب", "دلپسند", "ناز", "عالی", "عزیزم", "جونم", "دوستت دارم",
                "دلم برات تنگه", "بهترین", "باهوش")) return "blush";
        if (any(t, "sad", "sorry", "tired", "exhausted", "lonely", "cry", "hurt", "bad day", "😢", "😭", "🥺",
                "غمگین", "ناراحت", "خسته", "تنها", "گریه", "دلم شکست")) return "sad";
        if (any(t, "hi", "hello", "hey", "good morning", "good night", "salam", "👋",
                "سلام", "درود", "صبح بخیر", "شب بخیر", "خوبی")) return "wave";
        if (t.contains("?") || t.contains("؟") || any(t, "what", "why", "how", "who", "where", "when",
                "can you", "could you", "do you",
                "چی", "چرا", "چطور", "چگونه", "کی", "کجا", "آیا", "میشه")) return "tilt";
        if (any(t, "thanks", "thank you", "thx", "phew", "done", "fixed", "worked", "nice", "✅", "🙏",
                "ممنون", "تشکر", "سپاس", "درست شد")) return "relieved";
        return buddy ? "smile" : "tilt";
    }

    private static String cleanText(String s) {
        if (s == null) return "";
        String t = s;
        t = t.replaceAll("(?s)```.*?```", " "); // code fences
        t = t.replaceAll("`[^`]*`", " ");
        t = t.replaceAll("https?://\\S+", " "); // links
        t = t.replaceAll("\\[([^\\]]*)\\]\\([^)]*\\)", "$1"); // markdown link label
        t = t.toLowerCase(Locale.ROOT);
        t = t.replace('ي', 'ی').replace('ك', 'ک'); // Persian normalise
        t = t.replace("\u0640", ""); // tatweel
        t = t.replaceAll("[*_#>~|]+", " ");
        t = t.replaceAll("\\s+", " ").trim();
        return t;
    }

    private static boolean any(String text, String... words) {
        for (String w : words) {
            if (w == null || w.isEmpty()) continue;
            if (hasWord(text, w)) return true;
        }
        return false;
    }

    private static boolean hasWord(String text, String w) {
        String q = Pattern.quote(w);
        return Pattern.compile("(?<![\\p{L}\\p{N}])" + q + "(?![\\p{L}\\p{N}])").matcher(text).find();
    }

    private static void setTalking(boolean on) {
        talkingNow = on;
        for (int i = LIVE.size() - 1; i >= 0; i--) {
            eval(LIVE.get(i), "window.waifuSetTalking&&window.waifuSetTalking(" + (on ? "true" : "false") + ")");
        }
    }

    private static void broadcast(String js) {
        for (int i = LIVE.size() - 1; i >= 0; i--) {
            eval(LIVE.get(i), js);
        }
    }

    private static void eval(WebView w, String js) {
        try {
            w.evaluateJavascript(js, null);
        } catch (Throwable ignored) {
        }
    }
}
