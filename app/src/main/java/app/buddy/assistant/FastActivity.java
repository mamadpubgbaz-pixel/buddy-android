package app.buddy.assistant;

import android.app.Activity;
import android.os.Bundle;
import android.widget.*;
import java.io.*;
import java.net.*;
import org.json.*;

/** Fast mode (the idea of DroidAgent): a tiny prompt and one JSON action per step. Stops when you come back. */
public final class FastActivity extends Activity {
    private static final String RULES = "You operate an Android phone to do the task. Reply with one JSON action. "
            + "tool: tap(element), type_text(element,text), scroll(direction: up|down), press(button: back|home), "
            + "open_app(app), done(text). Element numbers come from the screen.";
    private volatile boolean stop;
    private boolean left;
    private Thread run;
    private TextView log;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(48, 120, 48, 48);
        EditText task = new EditText(this);
        task.setHint("Task, e.g. open Settings");
        Button go = new Button(this);
        go.setText("Run (come back here to stop)");
        log = new TextView(this);
        go.setOnClickListener(v -> {
            String t = task.getText().toString().trim();
            if (t.isEmpty() || run != null && run.isAlive()) return;
            stop = false;
            left = false;
            log.setText("Loading model…\n");
            run = new Thread(() -> loop(t));
            run.start();
        });
        box.addView(task);
        box.addView(go);
        box.addView(log);
        ScrollView s = new ScrollView(this);
        s.addView(box);
        setContentView(s);
    }

    @Override protected void onStop() { super.onStop(); left = true; }
    @Override protected void onResume() { super.onResume(); if (left) stop = true; }
    @Override protected void onDestroy() { stop = true; super.onDestroy(); }

    private void say(String s) { runOnUiThread(() -> log.append(s + "\n")); }

    private static String text(JSONObject r) throws JSONException {
        String t = r.getJSONArray("content").getJSONObject(0).optString("text");
        return t.length() > 3000 ? t.substring(0, 3000) : t;
    }

    private void loop(String task) {
        try {
            java.util.List<OnPhone.Model> have = OnPhone.downloaded(this);
            if (have.isEmpty()) { say("Import or download a model first."); return; }
            String id = have.get(have.size() - 1).id; // the newest: imported ones come last
            String err = OnPhone.ensure(this, id);
            if (err != null) { say(err); return; }
            try {
                String last = "none";
                for (int step = 1; step <= 20 && !stop; step++) {
                    Tools tools = BuddyCore.get().tools;
                    String screen = text(tools.call("read_screen", new JSONObject()));
                    JSONObject a = ask(id, "Task: " + task + "\nLast action: " + last + "\nScreen:\n" + screen);
                    if (stop) break;
                    String tool = a.getString("tool");
                    say(step + ". " + a);
                    if (tool.equals("done")) return;
                    a.remove("tool");
                    last = tool + " " + a + " -> " + text(tools.call(tool, a)).split("\n")[0];
                    Thread.sleep(700);
                }
                say("Stopped.");
            } finally {
                OnPhone.endIfBegun();
            }
        } catch (Exception e) {
            say("Error: " + e.getMessage());
        }
    }

    private JSONObject ask(String id, String user) throws Exception {
        JSONObject props = new JSONObject()
                .put("tool", new JSONObject().put("enum", new JSONArray("[\"tap\",\"type_text\",\"scroll\",\"press\",\"open_app\",\"done\"]")));
        for (String k : new String[]{"text", "direction", "button", "app"}) props.put(k, new JSONObject().put("type", "string"));
        props.put("element", new JSONObject().put("type", "integer"));
        JSONObject body = new JSONObject().put("model", id).put("temperature", 0.15).put("max_tokens", 96)
                .put("chat_template_kwargs", new JSONObject().put("enable_thinking", false))
                .put("response_format", new JSONObject().put("type", "json_object").put("schema",
                        new JSONObject().put("type", "object").put("properties", props).put("required", new JSONArray().put("tool"))))
                .put("messages", new JSONArray().put(new JSONObject().put("role", "system").put("content", RULES))
                        .put(new JSONObject().put("role", "user").put("content", user)));
        HttpURLConnection c = (HttpURLConnection) new URL("http://127.0.0.1:" + OnPhone.PORT + "/v1/chat/completions").openConnection();
        c.setRequestProperty("Content-Type", "application/json");
        c.setReadTimeout(600_000);
        c.setDoOutput(true);
        try (OutputStream o = c.getOutputStream()) { o.write(body.toString().getBytes("UTF-8")); }
        if (c.getResponseCode() != 200) throw new IOException("Model answered " + c.getResponseCode());
        try (InputStream in = c.getInputStream()) {
            String r = new String(in.readAllBytes(), "UTF-8");
            return new JSONObject(new JSONObject(r).getJSONArray("choices").getJSONObject(0).getJSONObject("message").getString("content"));
        }
    }
}
