package id.sela.player;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.Files;
import java.util.Collections;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    private static final int PICK_FOLDER = 19;
    private static final int EXPORT_LYRICS = 20;
    private static final int IMPORT_LYRICS = 21;
    private static final int VLC_PLAYBACK = 22;
    private static final int READ = Intent.FLAG_GRANT_READ_URI_PERMISSION;
    private final ExecutorService scans = Executors.newSingleThreadExecutor();
    private SharedPreferences preferences;
    private MediaLibrary library;
    private LyricsStore lyrics;
    private volatile MediaLibrary.Folder active;
    private LocalServer local;
    private FrameLayout frame;
    private WebView web;
    private CodecPlayer codec;
    private int picker = -1;
    private boolean activateSelection = true;
    private File pendingExport;
    private String externalTrackId;
    private View fullScreen;
    private WebChromeClient.CustomViewCallback fullScreenCallback;
    private volatile boolean closed;

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        if (saved != null) {
            activateSelection = saved.getBoolean("activateSelection", true);
            String name = saved.getString("exportFile");
            if (name != null && name.matches("lirik-[a-zA-Z0-9-]+\\.json")) pendingExport = new File(getCacheDir(), name);
            externalTrackId = saved.getString("externalTrackId");
        }
        preferences = getSharedPreferences("library", Context.MODE_PRIVATE);
        library = new MediaLibrary(getContentResolver());
        lyrics = new LyricsStore(getFilesDir(), preferences);
        scans.execute(this::finishRemovedGrants);
        setVolumeControlStream(AudioManager.STREAM_MUSIC);
        int background = Color.rgb(12, 14, 23);
        getWindow().setStatusBarColor(background);
        getWindow().setNavigationBarColor(background);
        try {
            local = new LocalServer(this::findEntry);
        } catch (IOException error) {
            new AlertDialog.Builder(this).setMessage("Pemutar lokal gagal dibuka. Coba buka kembali ListPlayer.")
                    .setPositiveButton("Tutup", (dialog, which) -> finish()).show();
            return;
        }
        frame = new FrameLayout(this);
        frame.setBackgroundColor(background);
        frame.setFitsSystemWindows(true);
        web = new WebView(this);
        web.setBackgroundColor(background);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        web.addJavascriptInterface(new Bridge(), "AndroidBridge");
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !request.getUrl().toString().equals(local.base() + "index.html");
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (request.getUrl().toString().startsWith(local.base())) return null;
                return new WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden",
                        null, new ByteArrayInputStream(new byte[0]));
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onShowCustomView(View view, CustomViewCallback callback) {
                if (fullScreen != null) { callback.onCustomViewHidden(); return; }
                fullScreen = view;
                fullScreenCallback = callback;
                frame.addView(view, -1, -1);
                web.setVisibility(View.GONE);
                if (codec != null) codec.bringToFront();
                getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
            }
            @Override public void onHideCustomView() { leaveFullScreen(); }
        });
        frame.addView(web, -1, -1);
        codec = new CodecPlayer(this, frame, web, local.base());
        setContentView(frame);
        web.loadUrl(local.base() + "index.html");
    }

    private LocalServer.Entry findEntry(String path) {
        if (path.startsWith("media/")) {
            MediaLibrary.Folder snapshot = active;
            return snapshot == null ? null : snapshot.entries.get(path.substring(6));
        }
        String ext = path.substring(path.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
        String mime;
        switch (ext) {
            case "html": mime = "text/html; charset=utf-8"; break;
            case "js": case "mjs": mime = "application/javascript; charset=utf-8"; break;
            case "css": mime = "text/css; charset=utf-8"; break;
            case "json": mime = "application/json"; break;
            case "svg": mime = "image/svg+xml"; break;
            case "jpg": case "jpeg": mime = "image/jpeg"; break;
            case "png": mime = "image/png"; break;
            case "webp": mime = "image/webp"; break;
            case "avif": mime = "image/avif"; break;
            case "woff": mime = "font/woff"; break;
            case "woff2": mime = "font/woff2"; break;
            case "ttf": mime = "font/ttf"; break;
            case "mp4": mime = "video/mp4"; break;
            case "webm": mime = "video/webm"; break;
            case "wav": mime = "audio/wav"; break;
            case "mp3": mime = "audio/mpeg"; break;
            default: return null;
        }
        // Android's AssetInputStream reports the number of bytes left in this specific asset.
        try (java.io.InputStream asset = getAssets().open(path)) {
            return new LocalServer.Entry(mime, asset.available(), () -> getAssets().open(path));
        } catch (IOException missing) {
            return null;
        }
    }

    private final class Bridge {
        @JavascriptInterface public String getState() {
            try { return lyrics.getState(); }
            catch (IOException | JSONException | RuntimeException unreadable) { return null; }
        }
        @JavascriptInterface public boolean saveState(String state) {
            try { return lyrics.saveState(state); }
            catch (IOException | JSONException | RuntimeException invalid) { return false; }
        }
        @JavascriptInterface public void importLyrics(int request) { openLyricsPicker(request, null); }
        @JavascriptInterface public void exportLyrics(int request, String raw) {
            File snapshot = null;
            try {
                byte[] bytes = LyricsStore.document(new JSONObject(raw));
                snapshot = File.createTempFile("lirik-", ".json", getCacheDir());
                Files.write(snapshot.toPath(), bytes);
                openLyricsPicker(request, snapshot);
            } catch (IOException | JSONException | RuntimeException unavailable) {
                if (snapshot != null) snapshot.delete();
                reply(request, null, "Ekspor lirik tidak dapat disiapkan.");
            }
        }
        @JavascriptInterface public void resolveLyricsTracks(int request, String raw) {
            if (closed) return;
            scans.execute(() -> {
                try {
                    JSONArray ids = new JSONArray(raw), matches = new JSONArray();
                    Set<String> requested = new HashSet<>();
                    for (int i = 0; i < ids.length(); i++) requested.add(ids.getString(i));
                    MediaLibrary.Folder current = active;
                    if (current != null) MediaLibrary.addLyricMatches(current, requested, matches);
                    for (String address : catalog().addresses()) {
                        if (requested.isEmpty() || closed) break;
                        if (current != null && current.info.getString("id").equals(MediaLibrary.key(address))) continue;
                        try {
                            MediaLibrary.Folder folder = library.scan(Uri.parse(address), local.base());
                            MediaLibrary.addLyricMatches(folder, requested, matches);
                        } catch (IOException | SecurityException unavailable) {
                            // Detached storage remains in the catalog and its original lyrics remain in the backup.
                        }
                    }
                    reply(request, matches, null);
                } catch (JSONException | RuntimeException invalid) {
                    reply(request, null, "Media untuk lirik lama tidak dapat diperiksa.");
                }
            });
        }
        @JavascriptInterface public void pickFolder(int request, boolean activate) {
            runOnUiThread(() -> {
                if (closed) return;
                if (picker != -1) { reply(request, null, "Pemilih folder sudah terbuka."); return; }
                picker = request;
                activateSelection = activate;
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
                intent.addFlags(READ | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION);
                intent.putExtra(Intent.EXTRA_LOCAL_ONLY, true);
                try {
                    startActivityForResult(intent, PICK_FOLDER);
                } catch (RuntimeException unavailable) {
                    picker = -1;
                    reply(request, null, "Pemilih folder di perangkat tidak tersedia.");
                }
            });
        }
        @JavascriptInterface public void restoreFolder(int request) {
            if (closed) return;
            scans.execute(() -> {
                String previous = preferences.getString("folder", null);
                if (previous == null) reply(request, null, null);
                else loadFolder(request, Uri.parse(previous), false, true);
            });
        }
        @JavascriptInterface public void listFolders(int request) {
            if (closed) return;
            scans.execute(() -> {
                try {
                    reply(request, catalog().summaries(), null);
                } catch (JSONException | IllegalArgumentException invalid) {
                    reply(request, null, "Daftar folder tidak dapat dibaca.");
                }
            });
        }
        @JavascriptInterface public void openFolder(int request, String id) {
            if (closed) return;
            scans.execute(() -> {
                try {
                    String uri = catalog().uriForId(id);
                    if (uri == null) reply(request, null, "Folder tidak ada di koleksi.");
                    else loadFolder(request, Uri.parse(uri), false, true);
                } catch (JSONException | IllegalArgumentException invalid) {
                    reply(request, null, "Daftar folder tidak dapat dibaca.");
                }
            });
        }
        @JavascriptInterface public void removeFolder(int request, String id) {
            if (closed) return;
            scans.execute(() -> {
                try {
                    reply(request, forgetFolder(id), null);
                } catch (IOException | JSONException | RuntimeException error) {
                    reply(request, null, "Folder belum dapat dihapus dari koleksi.");
                }
            });
        }
        @JavascriptInterface public void codecOpen(int request, String id, double position, boolean autoplay) {
            runOnUiThread(() -> {
                MediaLibrary.Folder selected = active;
                boolean known = selected != null && selected.entries.containsKey(id);
                reply(request, known && codec != null && codec.open(id, position, autoplay),
                        known ? null : "Media tidak ada di folder aktif.");
            });
        }
        @JavascriptInterface public void codecCommand(int request, String action, double value) {
            runOnUiThread(() -> reply(request, codec != null && codec.command(action, value), null));
        }
        @JavascriptInterface public void codecBounds(double x, double y, double width, double height) {
            runOnUiThread(() -> { if (codec != null && !closed) codec.setBounds(x, y, width, height); });
        }
        @JavascriptInterface public void openInVlc(int request, String id, double positionSeconds) {
            runOnUiThread(() -> {
                MediaLibrary.Folder selected = active;
                Uri uri = selected == null ? null : selected.documentUris.get(id);
                LocalServer.Entry entry = selected == null ? null : selected.entries.get(id);
                if (uri == null || entry == null || !entry.mime.startsWith("video/")) {
                    reply(request, null, "Video tidak ada di folder aktif.");
                    return;
                }
                Intent intent = new Intent(Intent.ACTION_VIEW);
                intent.setPackage("org.videolan.vlc");
                intent.setDataAndType(uri, entry.mime);
                intent.setClipData(ClipData.newRawUri("ListPlayer video", uri));
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                intent.putExtra("position", Double.isFinite(positionSeconds)
                        ? Math.max(0L, Math.round(positionSeconds * 1000)) : 0L);
                try {
                    externalTrackId = id;
                    startActivityForResult(intent, VLC_PLAYBACK);
                    if (codec != null) codec.close();
                    reply(request, true, null);
                } catch (RuntimeException unavailable) {
                    externalTrackId = null;
                    reply(request, null, "VLC untuk Android belum terpasang atau video tidak dapat dibuka.");
                }
            });
        }
    }

    private FolderCatalog catalog() throws JSONException {
        return new FolderCatalog(preferences.getString("folders", "[]"), preferences.getString("folder", null));
    }

    private JSONObject forgetFolder(String id) throws IOException, JSONException {
        String savedFolders = preferences.getString("folders", null);
        String savedActive = preferences.getString("folder", null);
        FolderCatalog catalog = new FolderCatalog(savedFolders == null ? "[]" : savedFolders, savedActive);
        String address = catalog.uriForId(id);
        boolean wasPlaying = active != null && active.info.getString("id").equals(id);
        boolean wasSelected = address != null && address.equals(savedActive);
        if (address != null) {
            catalog.forget(address);
            Set<String> priorReleases = preferences.getStringSet("removedGrants", Collections.emptySet());
            Set<String> pending = new HashSet<>(priorReleases);
            pending.add(address);
            SharedPreferences.Editor write = preferences.edit().putString("folders", catalog.serialize())
                    .putStringSet("removedGrants", pending);
            if (wasSelected) write.remove("folder");
            if (!write.commit()) {
                // SharedPreferences can update its in-memory map even when the disk write fails.
                preferences.edit().putString("folders", savedFolders).putString("folder", savedActive)
                        .putStringSet("removedGrants", priorReleases).commit();
                throw new IOException("Koleksi belum tersimpan.");
            }
            if (wasPlaying) active = null;
            finishRemovedGrants();
        }
        return new JSONObject().put("removed", address != null).put("activeRemoved", address != null && (wasSelected || wasPlaying));
    }

    private void finishRemovedGrants() {
        Set<String> pending = preferences.getStringSet("removedGrants", Collections.emptySet());
        if (pending.isEmpty()) return;
        try {
            FolderCatalog current = catalog();
            Set<String> remaining = new HashSet<>(pending);
            for (String address : pending) {
                try {
                    if (!current.contains(address)) release(Uri.parse(address));
                    remaining.remove(address);
                } catch (RuntimeException unavailable) {
                    // Retry this specific grant after the next catalog change or restart.
                }
            }
            if (remaining.size() != pending.size()) preferences.edit().putStringSet("removedGrants", remaining).commit();
        } catch (JSONException | IllegalArgumentException unreadable) {
            // Keep the grants until catalog membership can be checked.
        }
    }

    private void openLyricsPicker(int request, File snapshot) {
        runOnUiThread(() -> {
            if (closed || picker != -1) {
                if (snapshot != null) snapshot.delete();
                reply(request, null, "Pemilih file sudah terbuka.");
                return;
            }
            boolean exporting = snapshot != null;
            Intent intent = new Intent(exporting ? Intent.ACTION_CREATE_DOCUMENT : Intent.ACTION_OPEN_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.putExtra(Intent.EXTRA_LOCAL_ONLY, true);
            if (exporting) {
                intent.setType("application/json");
                intent.putExtra(Intent.EXTRA_TITLE, "ListPlayer-lirik.json");
            } else {
                intent.setType("*/*");
                intent.putExtra(Intent.EXTRA_MIME_TYPES,
                        new String[]{"application/json", "text/json", "text/plain", "application/octet-stream"});
            }
            picker = request;
            pendingExport = snapshot;
            try {
                startActivityForResult(intent, exporting ? EXPORT_LYRICS : IMPORT_LYRICS);
            } catch (RuntimeException unavailable) {
                picker = -1;
                pendingExport = null;
                if (snapshot != null) snapshot.delete();
                reply(request, null, "Pemilih file di perangkat tidak tersedia.");
            }
        });
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        state.putBoolean("activateSelection", activateSelection);
        if (pendingExport != null) state.putString("exportFile", pendingExport.getName());
        if (externalTrackId != null) state.putString("externalTrackId", externalTrackId);
        super.onSaveInstanceState(state);
    }

    @Override protected void onActivityResult(int which, int result, Intent data) {
        super.onActivityResult(which, result, data);
        if (which == VLC_PLAYBACK) {
            String id = externalTrackId;
            externalTrackId = null;
            if (id != null && data != null && data.hasExtra("extra_position")) {
                long millis = data.getLongExtra("extra_position", -1L);
                if (millis >= 0) {
                    try {
                        JSONObject payload = new JSONObject().put("trackId", id).put("currentTime", millis / 1000.0);
                        web.evaluateJavascript("window.listPlayerExternalResult(" + payload + ")", null);
                    } catch (JSONException ignored) { }
                }
            }
            return;
        }
        if (which != PICK_FOLDER && which != IMPORT_LYRICS && which != EXPORT_LYRICS) return;
        int request = picker;
        picker = -1;
        File snapshot = pendingExport;
        pendingExport = null;
        if (result != RESULT_OK || data == null || data.getData() == null) {
            if (snapshot != null) snapshot.delete();
            reply(request, which == EXPORT_LYRICS ? Boolean.FALSE : null, null);
            return;
        }
        Uri selected = data.getData();
        if (which == IMPORT_LYRICS || which == EXPORT_LYRICS) {
            scans.execute(() -> finishLyricsPicker(request, which, selected, snapshot));
            return;
        }
        boolean activate = activateSelection;
        scans.execute(() -> loadFolder(request, selected, true, activate));
    }

    private void finishLyricsPicker(int request, int operation, Uri uri, File snapshot) {
        try {
            if (operation == EXPORT_LYRICS) {
                if (snapshot == null || !snapshot.isFile()) throw new IOException("Ekspor tertunda tidak tersedia.");
                try (OutputStream output = getContentResolver().openOutputStream(uri, "wt")) {
                    if (output == null) throw new IOException("File tidak dapat ditulis.");
                    Files.copy(snapshot.toPath(), output);
                }
                reply(request, true, null);
            } else if (request != -1) {
                try (InputStream input = getContentResolver().openInputStream(uri)) {
                    if (input == null) throw new IOException("File tidak dapat dibaca.");
                    reply(request, LyricsStore.readDocument(input), null);
                }
            }
        } catch (IOException | JSONException | RuntimeException error) {
            reply(request, null, operation == EXPORT_LYRICS ? "File ekspor lirik tidak dapat ditulis."
                    : "File tidak dapat dibaca. Pilih file JSON cadangan lirik yang sesuai.");
        } finally {
            if (snapshot != null) snapshot.delete();
        }
    }

    private void loadFolder(int request, Uri uri, boolean selected, boolean activate) {
        String address = uri.toString();
        boolean addedGrant = false;
        try {
            FolderCatalog catalog = catalog();
            if (selected) {
                getContentResolver().takePersistableUriPermission(uri, READ);
                addedGrant = !catalog.contains(address);
            }
            MediaLibrary.Folder result = library.scan(uri, local.base());
            if (closed) return;
            catalog.remember(address, result.info.getString("name"));
            SharedPreferences.Editor write = preferences.edit().putString("folders", catalog.serialize());
            if (activate) write.putString("folder", address);
            if (!write.commit()) throw new IOException("Folder belum tersimpan.");
            addedGrant = false;
            if (activate) active = result;
            if (request != -1) reply(request, result.info, null);
            else runOnUiThread(() -> { if (!closed) web.reload(); });
        } catch (Exception inaccessible) {
            reply(request, null, "Folder tidak dapat dibaca. Pilih lagi folder video atau musik di perangkat.");
        } finally {
            if (addedGrant) release(uri);
        }
    }

    private void release(Uri uri) {
        try { getContentResolver().releasePersistableUriPermission(uri, READ); }
        catch (SecurityException alreadyRevoked) { /* The user can revoke a stored grant. */ }
    }

    private void reply(int request, Object result, String error) {
        if (request == -1 || closed) return;
        String payload = result == null ? "null" : "JSON.parse(" + JSONObject.quote(result.toString()) + ")";
        String script = "window.selaFolderResult(" + request + "," + payload
                + "," + (error == null ? "null" : JSONObject.quote(error)) + ")";
        runOnUiThread(() -> { if (!closed) web.evaluateJavascript(script, null); });
    }

    private void leaveFullScreen() {
        if (fullScreen == null) return;
        frame.removeView(fullScreen);
        fullScreen = null;
        web.setVisibility(View.VISIBLE);
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_VISIBLE);
        WebChromeClient.CustomViewCallback oldCallback = fullScreenCallback;
        fullScreenCallback = null;
        oldCallback.onCustomViewHidden();
    }

    @Override public void onBackPressed() {
        if (fullScreen != null) { leaveFullScreen(); return; }
        super.onBackPressed();
    }

    @Override protected void onPause() {
        if (web != null) {
            web.evaluateJavascript("window.dispatchEvent(new Event('listplayercheckpoint'))", null);
            web.onPause();
        }
        super.onPause();
    }

    @Override protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
    }

    @Override protected void onDestroy() {
        closed = true;
        scans.shutdownNow();
        if (codec != null) { codec.destroy(); codec = null; }
        if (web != null) {
            web.removeJavascriptInterface("AndroidBridge");
            ((ViewGroup) web.getParent()).removeView(web);
            web.destroy();
        }
        if (local != null) {
            try { local.close(); } catch (IOException ignored) { }
        }
        super.onDestroy();
    }
}
