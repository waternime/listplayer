package id.sela.player;

import android.content.SharedPreferences;
import android.util.JsonReader;
import android.util.JsonToken;
import org.json.JSONException;
import org.json.JSONObject;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.Iterator;

final class LyricsStore {
    private static final String FORMAT = "waternime-lyrics";
    private final Path file;
    private final SharedPreferences preferences;
    private JSONObject lyrics;

    LyricsStore(File filesDir, SharedPreferences preferences) {
        this.file = filesDir.toPath().resolve("Lirik").resolve("lirik.json");
        this.preferences = preferences;
    }

    synchronized String getState() throws IOException, JSONException {
        JSONObject state = new JSONObject(preferences.getString("state", "{}"));
        JSONObject old = state.optJSONObject("lyrics");
        try {
            load(old);
        } catch (IOException unavailable) {
            // If migration cannot write its first copy, the previous state remains usable.
            if (Files.exists(file)) throw unavailable;
            return state.put("lyrics", old == null ? new JSONObject() : old).toString();
        }
        if (state.has("lyrics")) {
            state.remove("lyrics");
            preferences.edit().putString("state", state.toString()).commit();
        }
        return state.put("lyrics", lyrics).toString();
    }

    synchronized boolean saveState(String raw) throws IOException, JSONException {
        JSONObject state = new JSONObject(raw);
        if (lyrics == null) load(new JSONObject(preferences.getString("state", "{}")).optJSONObject("lyrics"));
        if (state.has("lyrics")) {
            JSONObject updated = validate(state.getJSONObject("lyrics"));
            if (!equal(lyrics, updated)) {
                writeFile(updated);
                lyrics = updated;
            }
            state.remove("lyrics");
        }
        return preferences.edit().putString("state", state.toString()).commit();
    }

    private void load(JSONObject old) throws IOException, JSONException {
        if (lyrics != null) return;
        if (Files.exists(file)) {
            try (InputStream input = Files.newInputStream(file)) { lyrics = readDocument(input); }
        } else {
            JSONObject migrated = old == null ? new JSONObject() : validate(old);
            writeFile(migrated);
            lyrics = migrated;
        }
    }

    private void writeFile(JSONObject map) throws IOException, JSONException {
        Path directory = Files.createDirectories(file.getParent());
        Path temp = Files.createTempFile(directory, ".lirik-", ".tmp");
        try {
            try (FileOutputStream out = new FileOutputStream(temp.toFile())) {
                out.write(document(map));
                out.getFD().sync();
            }
            Files.move(temp, file, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } finally { Files.deleteIfExists(temp); }
    }

    static byte[] document(JSONObject map) throws JSONException {
        JSONObject document = new JSONObject().put("format", FORMAT).put("version", 1).put("lyrics", validate(map));
        return (document.toString(2) + "\n").getBytes(StandardCharsets.UTF_8);
    }

    static JSONObject readDocument(InputStream input) throws IOException, JSONException {
        try (JsonReader reader = new JsonReader(new InputStreamReader(input, StandardCharsets.UTF_8.newDecoder()))) {
            boolean format = false, version = false;
            JSONObject map = null;
            reader.beginObject();
            while (reader.hasNext()) {
                String name = reader.nextName();
                switch (name) {
                    case "format":
                        if (format || reader.peek() != JsonToken.STRING || !FORMAT.equals(reader.nextString())) throw invalid();
                        format = true;
                        break;
                    case "version":
                        if (version || reader.peek() != JsonToken.NUMBER || reader.nextDouble() != 1) throw invalid();
                        version = true;
                        break;
                    case "lyrics":
                        if (map != null) throw invalid();
                        map = new JSONObject();
                        reader.beginObject();
                        while (reader.hasNext()) {
                            String key = reader.nextName();
                            if (map.has(key) || reader.peek() != JsonToken.STRING) throw invalid();
                            map.put(key, reader.nextString());
                        }
                        reader.endObject();
                        break;
                    default: reader.skipValue();
                }
            }
            reader.endObject();
            if (!format || !version || map == null || reader.peek() != JsonToken.END_DOCUMENT) throw invalid();
            return map;
        } catch (IllegalStateException | NumberFormatException wrongType) {
            throw invalid();
        }
    }

    private static IOException invalid() { return new IOException("Format file lirik tidak sesuai."); }

    private static JSONObject validate(JSONObject map) throws JSONException {
        for (Iterator<String> keys = map.keys(); keys.hasNext();) {
            if (!(map.get(keys.next()) instanceof String)) throw new JSONException("Lirik harus berupa teks.");
        }
        return map;
    }

    private static boolean equal(JSONObject a, JSONObject b) throws JSONException {
        if (a.length() != b.length()) return false;
        for (Iterator<String> keys = a.keys(); keys.hasNext();) {
            String key = keys.next();
            if (!a.get(key).equals(b.opt(key))) return false;
        }
        return true;
    }
}
