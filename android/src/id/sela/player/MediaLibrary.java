package id.sela.player;

import android.content.ContentResolver;
import android.content.res.AssetFileDescriptor;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;
import android.webkit.MimeTypeMap;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

final class MediaLibrary {
    static final class Folder {
        final JSONObject info;
        final Map<String, LocalServer.Entry> entries = new HashMap<>();
        final Map<String, Uri> documentUris = new HashMap<>();
        Folder(String id, String name) throws JSONException {
            info = new JSONObject().put("id", id).put("name", name);
        }
    }

    private static final String[] COLUMNS = {
        Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE, Document.COLUMN_SIZE
    };
    private final ContentResolver resolver;

    MediaLibrary(ContentResolver resolver) { this.resolver = resolver; }

    Folder scan(Uri tree, String base) throws IOException, JSONException {
        String rootId = DocumentsContract.getTreeDocumentId(tree);
        String rootName;
        Uri root = DocumentsContract.buildDocumentUriUsingTree(tree, rootId);
        try (Cursor row = resolver.query(root, new String[]{Document.COLUMN_DISPLAY_NAME}, null, null, null)) {
            if (row == null || !row.moveToFirst()) throw new IOException("Folder tidak tersedia.");
            rootName = row.getString(0);
        }
        String folderId = key(tree.toString());
        Folder folder = new Folder(folderId, rootName == null ? "Folder" : rootName);
        ArrayDeque<String[]> directories = new ArrayDeque<>();
        directories.add(new String[]{rootId, ""});
        Set<String> visited = new HashSet<>();
        ArrayList<JSONObject> tracks = new ArrayList<>();
        while (!directories.isEmpty()) {
            if (Thread.currentThread().isInterrupted()) throw new IOException("Pemindaian dibatalkan.");
            String[] directory = directories.removeFirst();
            if (!visited.add(directory[0])) continue;
            Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, directory[0]);
            try (Cursor rows = resolver.query(children, COLUMNS, null, null, null)) {
                if (rows == null && directory[0].equals(rootId)) throw new IOException("Folder tidak tersedia.");
                if (rows == null) continue;
                while (rows.moveToNext()) {
                    String id = rows.getString(0), name = rows.getString(1), declared = rows.getString(2);
                    if (id == null || name == null) continue;
                    String path = directory[1] + name;
                    if (Document.MIME_TYPE_DIR.equals(declared)) {
                        directories.add(new String[]{id, path + "/"});
                        continue;
                    }
                    String mime = mediaType(name, declared);
                    if (mime == null) continue;
                    Uri uri = DocumentsContract.buildDocumentUriUsingTree(tree, id);
                    String trackId = key(folderId + "\n" + id);
                    long size = rows.isNull(3) ? -1 : rows.getLong(3);
                    if (size < 0) size = descriptorSize(uri);
                    folder.entries.put(trackId, new LocalServer.Entry(mime, size, () -> openDocument(uri)));
                    folder.documentUris.put(trackId, uri);
                    JSONObject track = new JSONObject().put("id", trackId).put("name", name)
                            .put("relativePath", path).put("type", mime.startsWith("video/") ? "video" : "audio")
                            .put("url", base + "media/" + trackId);
                    if (size >= 0) track.put("size", size);
                    tracks.add(track);
                }
            } catch (SecurityException access) {
                if (directory[0].equals(rootId)) throw access;
            }
        }
        tracks.sort((a, b) -> a.optString("relativePath").compareToIgnoreCase(b.optString("relativePath")));
        folder.info.put("tracks", new JSONArray(tracks));
        return folder;
    }

    private long descriptorSize(Uri uri) {
        try (AssetFileDescriptor descriptor = resolver.openAssetFileDescriptor(uri, "r")) {
            return descriptor == null ? -1 : descriptor.getLength();
        } catch (IOException | SecurityException unavailable) {
            return -1;
        }
    }

    static void addLyricMatches(Folder folder, Set<String> requested, JSONArray matches) throws JSONException {
        JSONArray tracks = folder.info.getJSONArray("tracks");
        for (int i = 0; i < tracks.length() && !requested.isEmpty(); i++) {
            JSONObject track = tracks.getJSONObject(i);
            String id = track.getString("id");
            if (!requested.remove(id)) continue;
            JSONObject match = new JSONObject().put("id", id).put("name", track.getString("name"))
                    .put("size", track.opt("size"));
            try (InputStream input = folder.entries.get(id).opener.open()) {
                match.put("sample", sample(input));
            } catch (IOException | SecurityException inaccessible) {
                // SAF access can disappear after a folder is scanned. The old lyric ID is still valid.
            }
            matches.put(match);
        }
    }

    static String sample(InputStream input) throws IOException {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] buffer = new byte[8192];
            for (int remain = 65536; remain > 0;) {
                int count = input.read(buffer, 0, Math.min(remain, buffer.length));
                if (count <= 0) break;
                digest.update(buffer, 0, count);
                remain -= count;
            }
            StringBuilder hex = new StringBuilder(64);
            for (byte value : digest.digest()) {
                hex.append(Character.forDigit((value & 0xff) >>> 4, 16)).append(Character.forDigit(value & 15, 16));
            }
            return hex.toString();
        } catch (NoSuchAlgorithmException impossible) {
            throw new AssertionError(impossible);
        }
    }

    private InputStream openDocument(Uri uri) throws IOException {
        AssetFileDescriptor descriptor = resolver.openAssetFileDescriptor(uri, "r");
        if (descriptor == null) throw new FileNotFoundException();
        try {
            return descriptor.createInputStream();
        } catch (IOException | RuntimeException error) {
            descriptor.close();
            throw error;
        }
    }

    private static String mediaType(String name, String declared) {
        String ext = name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
        if ("mp3".equals(ext)) return "audio/mpeg";
        String mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
        if (mime != null && (mime.startsWith("video/") || mime.startsWith("audio/"))) return mime;
        switch (ext) {
            case "mkv": return "video/x-matroska";
            case "mov": return "video/quicktime";
            case "m4v": return "video/mp4";
            case "m4a": return "audio/mp4";
            case "opus": return "audio/ogg";
            case "flac": return "audio/flac";
            case "ogg": case "oga": return "audio/ogg";
            default: return declared != null && declared.matches("(audio|video)/[a-zA-Z0-9.+_-]+") ? declared : null;
        }
    }

    static String key(String value) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
            return Base64.getUrlEncoder().withoutPadding().encodeToString(digest);
        } catch (NoSuchAlgorithmException impossible) {
            throw new AssertionError(impossible);
        }
    }
}
