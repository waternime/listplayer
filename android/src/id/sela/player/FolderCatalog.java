package id.sela.player;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.net.URI;
import java.util.ArrayList;
import java.util.List;
import java.util.LinkedHashMap;
import java.util.Map;

/** Catalog order is the order folders were first imported. State and lyrics use the original stable IDs. */
final class FolderCatalog {
    private final Map<String, String> folders = new LinkedHashMap<>();

    FolderCatalog(String stored, String activeUri) throws JSONException {
        JSONArray entries = new JSONArray(stored);
        for (int index = 0; index < entries.length(); index++) {
            JSONObject item = entries.getJSONObject(index);
            remember(item.getString("uri"), item.getString("name"));
        }
        if (activeUri != null && !contains(activeUri)) {
            String path = URI.create(activeUri).getPath();
            String name = path == null ? "" : path.substring(Math.max(path.lastIndexOf('/'), path.lastIndexOf(':')) + 1);
            remember(activeUri, name.isEmpty() ? "Folder" : name);
        }
    }

    void remember(String uri, String name) { folders.put(uri, name); }

    void forget(String uri) { folders.remove(uri); }

    boolean contains(String uri) { return folders.containsKey(uri); }

    List<String> addresses() { return new ArrayList<>(folders.keySet()); }

    String uriForId(String id) {
        for (String uri : folders.keySet()) {
            if (MediaLibrary.key(uri).equals(id)) return uri;
        }
        return null;
    }

    JSONArray summaries() throws JSONException {
        JSONArray result = new JSONArray();
        for (Map.Entry<String, String> item : folders.entrySet()) {
            result.put(new JSONObject().put("id", MediaLibrary.key(item.getKey())).put("name", item.getValue())
                    .put("location", storageLocation(item.getKey())));
        }
        return result;
    }

    String serialize() throws JSONException {
        JSONArray result = new JSONArray();
        for (Map.Entry<String, String> item : folders.entrySet()) {
            result.put(new JSONObject().put("uri", item.getKey()).put("name", item.getValue()));
        }
        return result.toString();
    }

    private static String storageLocation(String address) {
        URI uri = URI.create(address);
        String path = uri.getPath();
        if (!"com.android.externalstorage.documents".equals(uri.getAuthority())
                || path == null || !path.startsWith("/tree/")) return null;
        String document = path.substring("/tree/".length());
        int colon = document.indexOf(':');
        if (colon < 1) return null;
        String volume = document.substring(0, colon);
        if ("primary".equalsIgnoreCase(volume)) volume = "Penyimpanan internal";
        String relative = document.substring(colon + 1).replace("/", " / ");
        return relative.isEmpty() ? volume : volume + " / " + relative;
    }
}
