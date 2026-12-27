package app.buddy.assistant;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.util.DisplayMetrics;
import java.io.*;
import java.util.*;
import javax.xml.parsers.DocumentBuilderFactory;
import org.json.*;
import org.w3c.dom.*;
import rikka.shizuku.Shizuku;

/** Fast mode's eyes and hands through Shizuku: a few fixed shell commands, no accessibility service. */
final class ShizukuShell {
    /** Null when ready, else what the user has to do. */
    static String ready() {
        if (!Shizuku.pingBinder()) return "Open the Shizuku app and start it first.";
        if (Shizuku.checkSelfPermission() == PackageManager.PERMISSION_GRANTED) return null;
        Shizuku.requestPermission(1);
        return "Allow Buddy Local in the Shizuku popup, then tap Start again.";
    }

    /** Arguments are passed as they are, never through a shell, unless the command itself is "sh". */
    private static String run(String... cmd) throws Exception {
        java.lang.reflect.Method m = Shizuku.class.getDeclaredMethod("newProcess", String[].class, String[].class, String.class);
        m.setAccessible(true);
        Process p = (Process) m.invoke(null, cmd, null, null);
        try (Scanner s = new Scanner(p.getInputStream(), "UTF-8").useDelimiter("\\A")) {
            String out = s.hasNext() ? s.next() : "";
            if (p.waitFor() != 0) throw new IOException(cmd[0] + " was refused (on MIUI turn on USB debugging (Security settings))");
            return out;
        } finally {
            p.destroy();
        }
    }

    /** The same numbered list as the accessibility walk; points get each item's center. */
    static void screen(List<int[]> points, StringBuilder s) throws Exception {
        String xml = run("sh", "-c", "f=/data/local/tmp/buddy-ui.xml; uiautomator dump $f >/dev/null && cat $f; rm -f $f");
        NodeList all = DocumentBuilderFactory.newInstance().newDocumentBuilder()
                .parse(new ByteArrayInputStream(xml.getBytes("UTF-8"))).getElementsByTagName("node");
        for (int i = 0; i < all.getLength() && points.size() < 40; i++) {
            Element n = (Element) all.item(i);
            boolean input = n.getAttribute("class").endsWith("EditText");
            String label = n.getAttribute("text").isEmpty() ? n.getAttribute("content-desc") : n.getAttribute("text");
            if ("true".equals(n.getAttribute("password")) || label.isEmpty() && !input && !"true".equals(n.getAttribute("clickable"))) continue;
            String[] b = n.getAttribute("bounds").split("[\\[\\],]+"); // "", x1, y1, x2, y2
            if (b.length < 5) continue;
            if (label.isEmpty()) label = n.getAttribute("class").replaceAll(".*\\.", "");
            label = label.replace('\n', ' ');
            s.append(points.size()).append(input ? " [input] " : " ").append(label, 0, Math.min(label.length(), 40)).append('\n');
            points.add(new int[]{(Integer.parseInt(b[1]) + Integer.parseInt(b[3])) / 2,
                    (Integer.parseInt(b[2]) + Integer.parseInt(b[4])) / 2});
        }
    }

    static boolean act(Context c, JSONObject a, List<int[]> points) throws Exception {
        String tool = a.getString("tool");
        if ("back".equals(tool) || "home".equals(tool)) {
            run("input", "keyevent", "back".equals(tool) ? "4" : "3");
            return true;
        }
        if ("open".equals(tool)) {
            String want = a.getString("app").toLowerCase(Locale.ROOT);
            PackageManager pm = c.getPackageManager();
            for (ResolveInfo r : pm.queryIntentActivities(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0))
                if (r.loadLabel(pm).toString().toLowerCase(Locale.ROOT).contains(want)) {
                    run("am", "start", "-n", r.activityInfo.packageName + "/" + r.activityInfo.name);
                    return true;
                }
            return false;
        }
        if ("swipe".equals(tool)) {
            DisplayMetrics d = c.getResources().getDisplayMetrics();
            int x = d.widthPixels / 2, y = d.heightPixels / 2;
            String dir = a.getString("dir");
            int x2 = x + ("left".equals(dir) ? -x * 7 / 10 : "right".equals(dir) ? x * 7 / 10 : 0);
            int y2 = y + ("up".equals(dir) ? -y / 2 : "down".equals(dir) ? y / 2 : 0);
            run("input", "swipe", "" + x, "" + y, "" + x2, "" + y2, "300");
            return true;
        }
        int i = a.optInt("i", -1);
        if (i < 0 || i >= points.size()) return false;
        String text = "type".equals(tool) ? a.getString("text") : "";
        if (!text.matches("\\p{ASCII}*")) return false; // Android's "input text" can't type Persian
        run("input", "tap", "" + points.get(i)[0], "" + points.get(i)[1]);
        if (!text.isEmpty()) {
            Thread.sleep(300);
            run("input", "text", text.replace(" ", "%s"));
        }
        return true;
    }
}
