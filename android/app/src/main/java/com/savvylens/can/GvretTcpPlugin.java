package com.savvylens.can;

import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import org.json.JSONException;

@CapacitorPlugin(name = "GvretTcp")
public class GvretTcpPlugin extends Plugin {

    private static final int DEFAULT_PORT = 23;
    private static final int DEFAULT_TIMEOUT_MS = 5000;
    private static final int READ_BUFFER_SIZE = 4096;

    private final Object socketLock = new Object();
    private final Object writeLock = new Object();
    private final AtomicInteger sessionCounter = new AtomicInteger(0);
    private final ExecutorService writeExecutor = Executors.newSingleThreadExecutor();

    private volatile Socket socket;
    private volatile OutputStream out;
    private volatile InputStream in;
    private volatile boolean isConnected = false;

    @PluginMethod
    public void connect(PluginCall call) {
        final String ip = call.getString("ip");
        final int port = call.getInt("port", DEFAULT_PORT);
        final int timeoutMs = call.getInt("timeoutMs", DEFAULT_TIMEOUT_MS);

        if (ip == null || ip.trim().isEmpty()) {
            call.reject("IP address is required");
            return;
        }
        if (port < 1 || port > 65535) {
            call.reject("Invalid TCP port: " + port);
            return;
        }

        final String trimmedIp = ip.trim();
        final int sessionId = sessionCounter.incrementAndGet();
        closeActiveSocket();

        Thread readThread = new Thread(
            () -> {
                boolean resolved = false;
                Socket localSocket = null;
                try {
                    localSocket = new Socket();
                    localSocket.setTcpNoDelay(true);
                    localSocket.setKeepAlive(true);
                    localSocket.connect(new InetSocketAddress(trimmedIp, port), timeoutMs);

                    OutputStream localOut = localSocket.getOutputStream();
                    InputStream localIn = localSocket.getInputStream();

                    // If disconnect() or a newer connect() raced us while connecting, abort cleanly.
                    if (sessionCounter.get() != sessionId) {
                        safeClose(localSocket);
                        call.reject("Connection superseded");
                        return;
                    }

                    synchronized (socketLock) {
                        socket = localSocket;
                        out = localOut;
                        in = localIn;
                        isConnected = true;
                    }

                    JSObject connectResult = new JSObject();
                    connectResult.put("ip", trimmedIp);
                    connectResult.put("port", port);
                    connectResult.put("connected", true);
                    resolved = true;
                    call.resolve(connectResult);

                    JSObject statusEvent = new JSObject();
                    statusEvent.put("status", "connected");
                    statusEvent.put("ip", trimmedIp);
                    statusEvent.put("port", port);
                    notifyListeners("onTcpStatus", statusEvent);

                    byte[] buffer = new byte[READ_BUFFER_SIZE];
                    int bytesRead;
                    while (isConnected && sessionCounter.get() == sessionId && (bytesRead = localIn.read(buffer)) != -1) {
                        if (bytesRead <= 0) {
                            continue;
                        }
                        String encoded = Base64.encodeToString(buffer, 0, bytesRead, Base64.NO_WRAP);
                        JSObject ret = new JSObject();
                        ret.put("data", encoded);
                        ret.put("encoding", "base64");
                        ret.put("length", bytesRead);
                        notifyListeners("onTcpData", ret);
                    }

                    if (sessionCounter.get() == sessionId) {
                        closeSocketIfCurrent(sessionId);
                        emitDisconnected("Remote host closed connection");
                    }
                } catch (Exception e) {
                    boolean isCurrent = sessionCounter.get() == sessionId;
                    if (isCurrent) {
                        closeSocketIfCurrent(sessionId);
                    } else {
                        safeClose(localSocket);
                    }

                    String message = e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName();
                    if (!resolved) {
                        call.reject("Connection failed: " + message);
                    } else if (isCurrent) {
                        emitDisconnected("Socket error: " + message);
                    }
                }
            },
            "GvretTcpRead-" + sessionId
        );
        readThread.setDaemon(true);
        readThread.start();
    }

    @PluginMethod
    public void probe(PluginCall call) {
        final String ip = call.getString("ip");
        final int port = call.getInt("port", DEFAULT_PORT);
        final int timeoutMs = call.getInt("timeoutMs", 800);

        if (ip == null || ip.trim().isEmpty()) {
            call.reject("IP address is required");
            return;
        }
        if (port < 1 || port > 65535) {
            call.reject("Invalid TCP port: " + port);
            return;
        }

        final String trimmedIp = ip.trim();
        final int budgetMs = Math.max(50, timeoutMs);

        Thread probeThread = new Thread(() -> {
            Socket probeSocket = new Socket();
            long startedAt = System.nanoTime();
            try {
                probeSocket.connect(new InetSocketAddress(trimmedIp, port), budgetMs);
                long elapsedMs = Math.round((System.nanoTime() - startedAt) / 1_000_000.0);
                JSObject result = new JSObject();
                result.put("reachable", true);
                result.put("latencyMs", elapsedMs);
                call.resolve(result);
            } catch (Exception e) {
                String message = e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName();
                JSObject result = new JSObject();
                result.put("reachable", false);
                result.put("error", message);
                call.resolve(result);
            } finally {
                safeClose(probeSocket);
            }
        }, "GvretTcpProbe");
        probeThread.setDaemon(true);
        probeThread.start();
    }

    @PluginMethod
    public void send(PluginCall call) {
        final byte[] payload;
        try {
            payload = extractPayloadBytes(call);
        } catch (IllegalArgumentException e) {
            call.reject(e.getMessage());
            return;
        }

        if (payload == null || payload.length == 0) {
            call.resolve();
            return;
        }

        final int activeSession = sessionCounter.get();
        writeExecutor.execute(() -> {
            OutputStream targetOut;
            synchronized (socketLock) {
                if (!isConnected || out == null || sessionCounter.get() != activeSession) {
                    call.reject("TCP socket is not connected");
                    return;
                }
                targetOut = out;
            }

            try {
                synchronized (writeLock) {
                    targetOut.write(payload);
                    targetOut.flush();
                }
                JSObject result = new JSObject();
                result.put("bytesWritten", payload.length);
                call.resolve(result);
            } catch (IOException e) {
                String message = e.getMessage() != null ? e.getMessage() : "Write error";
                call.reject("Send failed: " + message);
            }
        });
    }

    @PluginMethod
    public void disconnect(PluginCall call) {
        sessionCounter.incrementAndGet();
        closeActiveSocket();
        call.resolve();
    }

    @PluginMethod
    public void isConnected(PluginCall call) {
        JSObject result = new JSObject();
        synchronized (socketLock) {
            result.put("connected", isConnected && socket != null && !socket.isClosed());
        }
        call.resolve(result);
    }

    @Override
    protected void handleOnDestroy() {
        sessionCounter.incrementAndGet();
        closeActiveSocket();
        writeExecutor.shutdownNow();
        super.handleOnDestroy();
    }

    private byte[] extractPayloadBytes(PluginCall call) {
        String base64Data = call.getString("data");
        if (base64Data != null) {
            return Base64.decode(base64Data, Base64.DEFAULT);
        }

        JSArray bytesArray = call.getArray("bytes");
        if (bytesArray != null) {
            byte[] outBytes = new byte[bytesArray.length()];
            for (int i = 0; i < bytesArray.length(); i++) {
                try {
                    outBytes[i] = (byte) (bytesArray.getInt(i) & 0xFF);
                } catch (JSONException e) {
                    throw new IllegalArgumentException("Invalid byte value at index " + i);
                }
            }
            return outBytes;
        }

        throw new IllegalArgumentException("Either base64 'data' or numeric 'bytes' array is required");
    }

    private void emitDisconnected(String reason) {
        JSObject event = new JSObject();
        event.put("reason", reason);
        notifyListeners("onTcpDisconnected", event);
    }

    private void closeSocketIfCurrent(int sessionId) {
        if (sessionCounter.get() == sessionId) {
            closeActiveSocket();
        }
    }

    private void closeActiveSocket() {
        Socket toClose;
        synchronized (socketLock) {
            isConnected = false;
            toClose = socket;
            socket = null;
            out = null;
            in = null;
        }
        safeClose(toClose);
    }

    private void safeClose(Socket target) {
        if (target != null) {
            try {
                target.close();
            } catch (IOException ignored) {
                // Ignore close errors on teardown
            }
        }
    }
}
