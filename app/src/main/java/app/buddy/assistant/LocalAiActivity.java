package app.buddy.assistant;

import android.app.Activity;
import android.content.*;
import android.database.Cursor;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.widget.*;
import java.io.*;
import java.util.*;

/** GGUF import from phone storage, and llama-server settings. An empty field keeps the default. */
public final class LocalAiActivity extends Activity {
    private static final String[][] OPTS = {
            {"-c", "Context window (tokens)"}, {"-n", "Max answer tokens"}, {"-t", "CPU threads"},
            {"-tb", "Prompt threads"}, {"-b", "Batch size"}, {"-ub", "Micro batch size"},
            {"--temp", "Temperature"}, {"--top-k", "Top K"}, {"--top-p", "Top P"}, {"--min-p", "Min P"},
            {"--repeat-penalty", "Repeat penalty"}, {"--repeat-last-n", "Repeat last N"},
            {"--presence-penalty", "Presence penalty"}, {"--frequency-penalty", "Frequency penalty"},
            {"--seed", "Seed"}, {"--keep", "Keep first N tokens"}, {"--cache-reuse", "Cache reuse"},
            {"-fa", "Flash attention (on / off / auto)"}, {"-ctk", "KV cache K (f16, q8_0, q4_0)"},
            {"-ctv", "KV cache V (f16, q8_0, q4_0; needs flash attention)"},
            {"--reasoning-budget", "Thinking budget (tokens)"}};
    private static final String[][] FLAGS = {{"--mlock", "Lock model in RAM"}, {"--no-mmap", "Don't memory-map the file"}};

    private static SharedPreferences sp(Context c) {
        return c.getSharedPreferences("localai", MODE_PRIVATE);
    }

    /** Recommended for a phone with 4 big cores and 8 GB (POCO X3 GT): written once, then yours to change. */
    static void preset(Context c) {
        if (sp(c).getBoolean("preset_v1", false)) return;
        sp(c).edit().putString("-c", "32768").putString("-t", "4").putString("-fa", "on")
                .putString("-ctk", "q8_0").putString("-ctv", "q8_0")
                .putBoolean("--mlock", false).putBoolean("--no-mmap", false).putBoolean("preset_v1", true).apply();
        OnPhone.setThink(c, true);
    }

    static List<String> args(Context c) {
        List<String> out = new ArrayList<>();
        for (String[] o : OPTS) {
            String v = sp(c).getString(o[0], "");
            if (!v.isEmpty()) Collections.addAll(out, o[0], v);
        }
        for (String[] f : FLAGS) if (sp(c).getBoolean(f[0], false)) out.add(f[0]);
        String extra = sp(c).getString("extra", "");
        if (!extra.isEmpty()) Collections.addAll(out, extra.split("\\s+"));
        return out;
    }

    static int context(Context c, OnPhone.Model m) {
        try {
            int n = Integer.parseInt(sp(c).getString("-c", ""));
            return n > 0 ? n : m.context;
        } catch (NumberFormatException e) {
            return m.context;
        }
    }

    /** Adds the imported files (models/my-*.gguf) to the model list. */
    static synchronized void load(Context c) {
        File[] files = new File(OnPhone.dir(c), "models").listFiles();
        if (files == null) return;
        List<OnPhone.Model> all = new ArrayList<>(Arrays.asList(OnPhone.MODELS));
        all.removeIf(m -> m.id.startsWith("my-") && !new File(OnPhone.dir(c), "models/" + m.file).isFile());
        for (File f : files) {
            String n = f.getName();
            if (!n.startsWith("my-") || !n.endsWith(".gguf")) continue;
            String id = n.substring(0, n.length() - 5);
            if (all.stream().noneMatch(m -> m.id.equals(id)))
                all.add(new OnPhone.Model(id, id.substring(3), "http://127.0.0.1:0", "", n, f.length(), "", "",
                        R.string.onphone_imported, 32768));
        }
        OnPhone.MODELS = all.toArray(new OnPhone.Model[0]);
    }

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(48, 120, 48, 120);
        Button pick = new Button(this);
        pick.setText("Import GGUF from phone storage");
        pick.setOnClickListener(v -> startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), 1));
        box.addView(pick);
        Switch sz = new Switch(this);
        sz.setText("Let the AI use Shizuku (phone commands)");
        sz.setChecked(ShizukuShell.on(this));
        sz.setOnCheckedChangeListener((v, on) -> {
            sp(this).edit().putBoolean("shizuku", on).apply();
            String need = on ? ShizukuShell.ready() : null;
            if (need != null) Toast.makeText(this, need, Toast.LENGTH_LONG).show();
        });
        box.addView(sz);
        List<Runnable> saves = new ArrayList<>();
        SharedPreferences.Editor ed = sp(this).edit();
        for (String[] o : OPTS) saves.add(field(box, o[0], o[1], ed));
        saves.add(field(box, "extra", "Extra llama-server arguments (any other option)", ed));
        for (String[] f : FLAGS) {
            Switch s = new Switch(this);
            s.setText(f[1]);
            s.setChecked(sp(this).getBoolean(f[0], false));
            box.addView(s);
            saves.add(() -> ed.putBoolean(f[0], s.isChecked()));
        }
        Button save = new Button(this);
        save.setText("Save");
        save.setOnClickListener(v -> {
            for (Runnable r : saves) r.run();
            ed.apply();
            OnPhone.sync(this);
            Toast.makeText(this, "Saved. Force stop and reopen Buddy to apply.", Toast.LENGTH_LONG).show();
            finish();
        });
        box.addView(save);
        ScrollView scroll = new ScrollView(this);
        scroll.addView(box);
        setContentView(scroll);
    }

    private Runnable field(LinearLayout box, String key, String label, SharedPreferences.Editor ed) {
        TextView t = new TextView(this);
        t.setText(label);
        EditText e = new EditText(this);
        e.setSingleLine();
        e.setHint("default");
        e.setText(sp(this).getString(key, ""));
        box.addView(t);
        box.addView(e);
        return () -> ed.putString(key, e.getText().toString().trim());
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        if (result != RESULT_OK || data == null || data.getData() == null) return;
        android.net.Uri uri = data.getData();
        String name = "model.gguf";
        try (Cursor q = getContentResolver().query(uri, null, null, null, null)) {
            if (q != null && q.moveToFirst()) name = q.getString(q.getColumnIndexOrThrow(OpenableColumns.DISPLAY_NAME));
        }
        if (!name.toLowerCase(Locale.ROOT).endsWith(".gguf")) {
            Toast.makeText(this, "Pick a .gguf file", Toast.LENGTH_LONG).show();
            return;
        }
        String id = "my-" + name.substring(0, name.length() - 5).replaceAll("[^A-Za-z0-9._-]", "_");
        Context app = getApplicationContext();
        Toast.makeText(app, "Copying model, keep Buddy open…", Toast.LENGTH_LONG).show();
        new Thread(() -> {
            File dir = new File(OnPhone.dir(app), "models");
            File part = new File(dir, id + ".part");
            String msg = "Model imported";
            dir.mkdirs();
            try (InputStream in = app.getContentResolver().openInputStream(uri);
                 OutputStream out = new FileOutputStream(part)) {
                byte[] b = new byte[1 << 20];
                for (int n; (n = in.read(b)) > 0; ) out.write(b, 0, n);
            } catch (Exception e) {
                msg = "Import failed: " + e.getMessage();
                part.delete();
            }
            if (part.isFile() && !part.renameTo(new File(dir, id + ".gguf"))) msg = "Import failed";
            String done = msg;
            runOnUiThread(() -> {
                Toast.makeText(app, done, Toast.LENGTH_LONG).show();
                load(app);
                OnPhone.Model m = OnPhone.model(id);
                if (m != null) OnPhonePanel.begin(app, m, () -> OnPhone.sync(app)); // fetches the engine if missing
            });
        }).start();
    }
}
