package id.sela.player;

import android.app.Activity;
import android.graphics.Color;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.view.MotionEvent;
import android.view.TextureView;
import android.view.View;
import android.webkit.WebView;
import android.widget.FrameLayout;
import android.widget.TextView;
import org.json.JSONException;
import org.json.JSONObject;
import org.videolan.libvlc.LibVLC;
import org.videolan.libvlc.Media;
import org.videolan.libvlc.MediaPlayer;
import org.videolan.libvlc.interfaces.IMedia;

/** Native decoder for files that Android WebView cannot display. UI and queue remain in the web player. */
final class CodecPlayer {
    private final Activity activity;
    private final FrameLayout frame;
    private final WebView web;
    private final String mediaBase;
    private LibVLC engine;
    private MediaPlayer player;
    private TextureView picture;
    private TextView seekFeedback;
    private final Handler main = new Handler(Looper.getMainLooper());
    private String trackId;
    private long pendingStartMs;
    private boolean startPaused;
    private boolean started;
    private int pictureWidth;
    private int pictureHeight;
    private double left, top, width, height;
    private float downX, downY;
    private long downAt, lastTapAt;
    private int lastTapSide;
    private float lastTapX, lastTapY;

    CodecPlayer(Activity activity, FrameLayout frame, WebView web, String mediaBase) {
        this.activity = activity;
        this.frame = frame;
        this.web = web;
        this.mediaBase = mediaBase;
    }

    boolean open(String id, double position, boolean autoplay) {
        close();
        if (id == null || !id.matches("[A-Za-z0-9_-]{43}") || !Double.isFinite(position)) return false;
        try {
            if (engine == null) engine = new LibVLC(activity);
            picture = new TextureView(activity);
            picture.setOnTouchListener(this::touch);
            frame.addView(picture, new FrameLayout.LayoutParams(1, 1));
            seekFeedback = new TextView(activity);
            seekFeedback.setTextColor(Color.WHITE);
            seekFeedback.setTextSize(15);
            seekFeedback.setBackgroundColor(0xDD202235);
            seekFeedback.setPadding(14, 8, 14, 8);
            seekFeedback.setVisibility(View.GONE);
            frame.addView(seekFeedback, new FrameLayout.LayoutParams(1, 1));
            applyBounds();
            player = new MediaPlayer(engine);
            final MediaPlayer opened = player;
            trackId = id;
            pendingStartMs = Math.max(0L, Math.round(position * 1000));
            startPaused = !autoplay;
            started = false;
            pictureWidth = pictureHeight = 0;
            player.getVLCVout().setVideoView(picture);
            player.getVLCVout().attachViews((vout, width, height, visibleWidth, visibleHeight, sarNum, sarDen) ->
                    activity.runOnUiThread(() -> {
                        if (opened != player) return;
                        pictureWidth = width;
                        pictureHeight = height;
                        emitState();
                    }));
            player.setEventListener(event -> {
                activity.runOnUiThread(() -> {
                    if (opened != player) return;
                    switch (event.type) {
                        case MediaPlayer.Event.Playing:
                            if (!started) {
                                started = true;
                                if (pendingStartMs > 0) opened.setTime(pendingStartMs, true);
                                if (startPaused) opened.pause();
                            }
                            emitState();
                            break;
                        case MediaPlayer.Event.Vout:
                            updatePictureSize();
                            emitState();
                            break;
                        case MediaPlayer.Event.TimeChanged:
                        case MediaPlayer.Event.LengthChanged:
                        case MediaPlayer.Event.Paused:
                            emitState();
                            break;
                        case MediaPlayer.Event.EndReached:
                            emit("ended", null);
                            break;
                        case MediaPlayer.Event.EncounteredError:
                            emit("error", null);
                            break;
                        default: break;
                    }
                });
            });
            Media media = new Media(engine, Uri.parse(mediaBase + "media/" + id));
            media.setHWDecoderEnabled(true, false);
            player.setMedia(media);
            media.release();
            player.play();
            return true;
        } catch (RuntimeException | LinkageError unavailable) {
            close();
            return false;
        }
    }

    boolean command(String action, double value) {
        if ("close".equals(action)) { close(); return true; }
        if (player == null) return false;
        try {
            switch (action) {
                case "play": player.play(); break;
                case "pause": player.pause(); break;
                case "seek":
                    if (!Double.isFinite(value)) return false;
                    player.setTime(Math.max(0L, Math.round(value * 1000)), true);
                    break;
                case "volume":
                    if (!Double.isFinite(value)) return false;
                    player.setVolume((int) Math.round(Math.max(0, Math.min(1, value)) * 100));
                    break;
                default: return false;
            }
            emitState();
            return true;
        } catch (RuntimeException unavailable) {
            return false;
        }
    }

    void setBounds(double x, double y, double width, double height) {
        if (!Double.isFinite(x) || !Double.isFinite(y)
                || !Double.isFinite(width) || !Double.isFinite(height)) return;
        left = x; top = y; this.width = width; this.height = height;
        applyBounds();
    }

    private void applyBounds() {
        if (picture == null) return;
        if (width <= 0 || height <= 0) { picture.setVisibility(View.INVISIBLE); return; }
        float scale = web.getResources().getDisplayMetrics().density;
        FrameLayout.LayoutParams box = new FrameLayout.LayoutParams(
                Math.max(1, Math.round((float) width * scale)),
                Math.max(1, Math.round((float) height * scale)));
        box.leftMargin = Math.round(web.getX() + (float) left * scale);
        box.topMargin = Math.round(web.getY() + (float) top * scale);
        picture.setLayoutParams(box);
        picture.setVisibility(View.VISIBLE);
        if (seekFeedback != null) positionFeedback(lastTapSide);
    }

    void bringToFront() {
        if (picture != null) picture.bringToFront();
        if (seekFeedback != null) seekFeedback.bringToFront();
    }

    private void positionFeedback(int side) {
        if (seekFeedback == null || picture == null) return;
        float scale = web.getResources().getDisplayMetrics().density;
        FrameLayout.LayoutParams box = new FrameLayout.LayoutParams(
                Math.round(90 * scale), Math.round(38 * scale));
        FrameLayout.LayoutParams video = (FrameLayout.LayoutParams) picture.getLayoutParams();
        box.leftMargin = video.leftMargin + Math.round((float) width * scale * (side < 0 ? .12f : .68f));
        box.topMargin = video.topMargin + Math.round((float) height * scale * .45f);
        seekFeedback.setLayoutParams(box);
    }

    void close() {
        trackId = null;
        MediaPlayer old = player;
        player = null;
        if (old != null) {
            try { old.setEventListener(null); } catch (RuntimeException ignored) { }
            try { old.stop(); } catch (RuntimeException | LinkageError ignored) { }
            try { old.getVLCVout().detachViews(); } catch (RuntimeException | LinkageError ignored) { }
            try { old.release(); } catch (RuntimeException | LinkageError ignored) { }
        }
        if (picture != null) {
            frame.removeView(picture);
            picture = null;
        }
        if (seekFeedback != null) {
            frame.removeView(seekFeedback);
            seekFeedback = null;
        }
        main.removeCallbacksAndMessages(null);
        lastTapAt = 0;
        pictureWidth = pictureHeight = 0;
    }

    void destroy() {
        close();
        if (engine != null) {
            try { engine.release(); } catch (RuntimeException | LinkageError ignored) { }
            engine = null;
        }
    }

    private void updatePictureSize() {
        if (player == null) return;
        try {
            IMedia.VideoTrack video = player.getCurrentVideoTrack();
            if (video != null) { pictureWidth = video.width; pictureHeight = video.height; }
        } catch (RuntimeException unavailable) { /* Dimensions can arrive after playback starts. */ }
    }

    private void emitState() {
        if (player == null || trackId == null) return;
        JSONObject values = new JSONObject();
        try {
            values.put("currentTime", Math.max(0, player.getTime()) / 1000.0);
            values.put("duration", Math.max(0, player.getLength()) / 1000.0);
            values.put("paused", !player.isPlaying());
            values.put("videoWidth", pictureWidth);
            values.put("videoHeight", pictureHeight);
        } catch (JSONException | RuntimeException ignored) { return; }
        emit("state", values);
    }

    private void emit(String type, JSONObject values) {
        if (trackId == null) return;
        try {
            JSONObject payload = values == null ? new JSONObject() : values;
            payload.put("type", type).put("trackId", trackId);
            web.evaluateJavascript("window.listPlayerCodecEvent(" + payload + ")", null);
        } catch (JSONException ignored) { /* Static event keys cannot fail. */ }
    }

    private boolean touch(View target, MotionEvent event) {
        switch (event.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                downX = event.getX(); downY = event.getY(); downAt = event.getEventTime();
                return true;
            case MotionEvent.ACTION_UP:
                float x = event.getX(), y = event.getY();
                long now = event.getEventTime();
                if (now - downAt > 360 || Math.hypot(x - downX, y - downY) > 16 * target.getResources().getDisplayMetrics().density) {
                    lastTapAt = 0;
                    return true;
                }
                int side = x < target.getWidth() / 2f ? -1 : 1;
                if (lastTapAt != 0 && now - lastTapAt <= 380 && side == lastTapSide
                        && Math.hypot(x - lastTapX, y - lastTapY) < 44 * target.getResources().getDisplayMetrics().density) {
                    lastTapAt = 0;
                    if (seekFeedback != null) {
                        seekFeedback.setText(side < 0 ? "−10 dtk" : "+10 dtk");
                        positionFeedback(side);
                        seekFeedback.setVisibility(View.VISIBLE);
                        main.removeCallbacksAndMessages(null);
                        main.postDelayed(() -> { if (seekFeedback != null) seekFeedback.setVisibility(View.GONE); }, 750);
                    }
                    try { emit("seek", new JSONObject().put("direction", side)); }
                    catch (JSONException ignored) { }
                } else {
                    lastTapAt = now; lastTapSide = side; lastTapX = x; lastTapY = y;
                    emit("reveal", null);
                }
                return true;
            case MotionEvent.ACTION_CANCEL:
                lastTapAt = 0;
                return true;
            default: return true;
        }
    }
}
