package app.buddy.assistant;

import android.content.Context;
import android.content.pm.PackageManager;
import java.io.*;
import rikka.shizuku.Shizuku;

/** Runs the AI's phone commands (phone_shell) through Shizuku, without setting up background mode. */
final class ShizukuShell {
    static boolean on(Context c) {
        return c.getSharedPreferences("shizuku", Context.MODE_PRIVATE).getBoolean("on", false);
    }

    static void set(Context c, boolean on) {
        c.getSharedPreferences("shizuku", Context.MODE_PRIVATE).edit().putBoolean("on", on).apply();
    }

    /** Null when ready, else what the user has to do. Asks for the permission if it's missing. */
    static String ready() {
        try {
            if (!Shizuku.pingBinder()) return "Open the Shizuku app and start it first.";
            if (Shizuku.checkSelfPermission() == PackageManager.PERMISSION_GRANTED) return null;
            Shizuku.requestPermission(1);
            return "Allow Buddy Local in the Shizuku popup, then try again.";
        } catch (Throwable t) {
            return "Shizuku isn't available: open the Shizuku app and start it first.";
        }
    }

    /** {exit code, output}, like Background.exec; "-1" when it ran out of time. */
    static String[] exec(String command, int seconds) throws Exception {
        java.lang.reflect.Method m = Shizuku.class.getDeclaredMethod("newProcess", String[].class, String[].class, String.class);
        m.setAccessible(true);
        Process p = (Process) m.invoke(null,
                new String[]{"timeout", String.valueOf(seconds), "sh", "-c", "exec 2>&1\n" + command}, null, null);
        try (InputStream in = p.getInputStream()) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] b = new byte[8192];
            for (int n; (n = in.read(b)) > 0; ) {
                out.write(b, 0, n);
                if (out.size() > 200_000) { // only the end is returned
                    byte[] all = out.toByteArray();
                    out.reset();
                    out.write(all, all.length - 50_000, 50_000);
                }
            }
            int code = p.waitFor();
            return new String[]{code == 124 ? "-1" : String.valueOf(code), out.toString("UTF-8")};
        } finally {
            p.destroy();
        }
    }
}
