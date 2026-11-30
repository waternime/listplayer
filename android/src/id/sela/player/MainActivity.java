package id.sela.player;

import android.app.Activity;
import android.app.AlertDialog;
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
import org.json.JSONException;
import org.json.JSONObject;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    private static final int PICK_FOLDER = 19;
    private static final int READ = Intent.FLAG_GRANT_READ_URI_PERMISSION;
    private final ExecutorService scans = Executors.newSingleThreadExecutor();
    private SharedPreferences preferences;
    private MediaLibrary library;
    private volatile MediaLibrary.Folder active;
    private LocalServer local;
    private FrameLayout frame;
    private WebView web;
    private int picker = -1;
    private boolean activateSelection = true;
    private View fullScreen;
    private WebChromeClient.CustomViewCallback fullScreenCallback;
    private volatile boolean closed;

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        if (saved != null) activateSelection = saved.getBoolean("activateSelection", true);
        preferences = getSharedPreferences("library", Context.MODE_PRIVATE);
        library = new MediaLibrary(getContentResolver());
        setVolumeControlStream(AudioManager.STREAM_MUSIC);
        int background = Color.rgb(12, 14, 23);
        getWindow().setStatusBarColor(background);
        getWindow().setNavigationBarColor(background);
        try {
            local = new LocalServer(this::findEntry);
        } catch (IOException error) {
            new AlertDialog.Builder(this).setMessage("Pemutar lokal gagal dibuka. Coba buka kembali Waternime.")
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
                getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
            }
            @Override public void onHideCustomView() { leaveFullScreen(); }
        });
        frame.addView(web, -1, -1);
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
        @JavascriptInterface public String getState() { return preferences.getString("state", "{}"); }
        @JavascriptInterface public boolean saveState(String state) {
            try {
                new JSONObject(state);
                return preferences.edit().putString("state", state).commit();
            } catch (JSONException invalid) {
                return false;
            }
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
    }

    private FolderCatalog catalog() throws JSONException {
        return new FolderCatalog(preferences.getString("folders", "[]"), preferences.getString("folder", null));
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        state.putBoolean("activateSelection", activateSelection);
        super.onSaveInstanceState(state);
    }

    @Override protected void onActivityResult(int which, int result, Intent data) {
        super.onActivityResult(which, result, data);
        if (which != PICK_FOLDER) return;
        int request = picker;
        picker = -1;
        if (result != RESULT_OK || data == null || data.getData() == null) {
            reply(request, null, null);
            return;
        }
        Uri selected = data.getData();
        boolean activate = activateSelection;
        scans.execute(() -> loadFolder(request, selected, true, activate));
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
        String script = "window.selaFolderResult(" + request + "," + (result == null ? "null" : result.toString())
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
