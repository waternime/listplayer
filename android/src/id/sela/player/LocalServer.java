package id.sela.player;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.Closeable;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/** Serves the UI and seekable media on a per-launch, loopback-only capability URL. */
final class LocalServer implements Closeable {
    interface Opener { InputStream open() throws IOException; }
    interface Source { Entry find(String path) throws IOException; }

    static final class Entry {
        final String mime;
        final long size;
        final Opener opener;
        Entry(String mime, long size, Opener opener) {
            this.mime = mime;
            this.size = size;
            this.opener = opener;
        }
    }

    private final Source source;
    private final ServerSocket server;
    private final String host;
    private final String prefix = "/" + UUID.randomUUID() + "/";
    private final Set<Socket> clients = new HashSet<>();
    private final ThreadPoolExecutor pool = new ThreadPoolExecutor(
            8, 12, 30, TimeUnit.SECONDS, new ArrayBlockingQueue<>(16));

    LocalServer(Source source) throws IOException {
        this.source = source;
        server = new ServerSocket(0, 16, InetAddress.getByName("127.0.0.1"));
        host = "127.0.0.1:" + server.getLocalPort();
        Thread listener = new Thread(this::acceptClients, "Sela-local-media");
        listener.start();
    }

    String base() { return "http://" + host + prefix; }

    private void acceptClients() {
        while (!server.isClosed()) {
            try {
                Socket socket = server.accept();
                synchronized (clients) { clients.add(socket); }
                try {
                    pool.execute(() -> {
                        try (Socket client = socket) {
                            client.setSoTimeout(10000);
                            serve(client);
                        } catch (IOException | RuntimeException ignored) {
                            // The media element drops its previous connection when skipping or seeking.
                        } finally {
                            synchronized (clients) { clients.remove(socket); }
                        }
                    });
                } catch (RejectedExecutionException busy) {
                    synchronized (clients) { clients.remove(socket); }
                    socket.close();
                }
            } catch (IOException e) {
                if (server.isClosed()) return;
            }
        }
    }

    private void serve(Socket client) throws IOException {
        InputStream input = new BufferedInputStream(client.getInputStream());
        OutputStream output = new BufferedOutputStream(client.getOutputStream());
        String[] request = line(input).split(" ", 3);
        if (request.length != 3) return;
        String authority = "", range = "";
        for (int n = 0; n < 80; n++) {
            String header = line(input);
            if (header.isEmpty()) break;
            int colon = header.indexOf(':');
            if (colon <= 0 || n == 79) return;
            String key = header.substring(0, colon).toLowerCase(Locale.ROOT);
            if (key.equals("host")) authority = header.substring(colon + 1).trim();
            if (key.equals("range")) range = header.substring(colon + 1).trim();
        }
        boolean head = "HEAD".equals(request[0]);
        String path = URI.create(request[1]).getPath();
        if ((!head && !"GET".equals(request[0])) || !host.equals(authority)
                || path == null || !path.startsWith(prefix)) {
            empty(output, "403 Forbidden", "");
            return;
        }
        String relative = path.substring(prefix.length());
        if (relative.isEmpty() || relative.startsWith("/") || relative.contains("..") || relative.contains("\\")) {
            empty(output, "404 Not Found", "");
            return;
        }
        Entry entry;
        try {
            entry = source.find(relative);
        } catch (IOException | SecurityException inaccessible) {
            entry = null;
        }
        if (entry == null) {
            empty(output, "404 Not Found", "");
            return;
        }
        long start = 0, end = entry.size - 1;
        boolean partial = !range.isEmpty() && entry.size >= 0;
        if (partial) {
            try {
                if (!range.matches("bytes=[0-9]*-[0-9]*") || entry.size == 0) throw new NumberFormatException();
                String[] parts = range.substring(6).split("-", -1);
                if (parts[0].isEmpty()) {
                    long suffix = Long.parseLong(parts[1]);
                    if (suffix <= 0) throw new NumberFormatException();
                    start = Math.max(0, entry.size - suffix);
                } else {
                    start = Long.parseLong(parts[0]);
                    if (!parts[1].isEmpty()) end = Math.min(end, Long.parseLong(parts[1]));
                }
                if (start > end) throw new NumberFormatException();
            } catch (NumberFormatException invalidRange) {
                empty(output, "416 Range Not Satisfiable", "Content-Range: bytes */" + entry.size + "\r\n");
                return;
            }
        }
        long length = entry.size < 0 ? -1 : end - start + 1;
        String headers = "HTTP/1.1 " + (partial ? "206 Partial Content" : "200 OK")
                + "\r\nConnection: close\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n"
                + "Referrer-Policy: no-referrer\r\nContent-Type: " + entry.mime + "\r\n";
        if (entry.size >= 0) headers += "Accept-Ranges: bytes\r\nContent-Length: " + length + "\r\n";
        if (partial) headers += "Content-Range: bytes " + start + "-" + end + "/" + entry.size + "\r\n";
        if (entry.mime.startsWith("text/html")) {
            headers += "Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
                    + "img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data:; "
                    + "connect-src 'self'; frame-src 'none'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'\r\n";
        }
        if (head) {
            ascii(output, headers + "\r\n");
            output.flush();
            return;
        }
        try (InputStream data = entry.opener.open()) {
            skip(data, start);
            ascii(output, headers + "\r\n");
            byte[] buffer = new byte[64 * 1024];
            while (length != 0) {
                int count = data.read(buffer, 0, length < 0 ? buffer.length : (int)Math.min(length, buffer.length));
                if (count < 0) break;
                output.write(buffer, 0, count);
                if (length > 0) length -= count;
            }
            output.flush();
        }
    }

    private static void skip(InputStream data, long bytes) throws IOException {
        while (bytes > 0) {
            long skipped = data.skip(bytes);
            if (skipped == 0) {
                if (data.read() < 0) throw new EOFException();
                skipped = 1;
            }
            bytes -= skipped;
        }
    }

    private static String line(InputStream input) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        while (bytes.size() < 8192) {
            int value = input.read();
            if (value < 0) throw new EOFException();
            if (value == '\n') return bytes.toString("US-ASCII");
            if (value != '\r') bytes.write(value);
        }
        throw new IOException("Header too long");
    }

    private static void empty(OutputStream out, String status, String extra) throws IOException {
        ascii(out, "HTTP/1.1 " + status + "\r\nConnection: close\r\n" + extra + "Content-Length: 0\r\n\r\n");
        out.flush();
    }

    private static void ascii(OutputStream out, String text) throws IOException {
        out.write(text.getBytes(StandardCharsets.US_ASCII));
    }

    @Override public void close() throws IOException {
        server.close();
        pool.shutdownNow();
        synchronized (clients) {
            for (Socket client : clients) client.close();
            clients.clear();
        }
    }
}
