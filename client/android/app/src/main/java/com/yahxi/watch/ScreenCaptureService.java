package com.yahxi.watch;

import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.PixelFormat;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.Image;
import android.media.ImageReader;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.util.DisplayMetrics;
import android.view.WindowManager;
import androidx.core.app.NotificationCompat;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.ByteBuffer;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class ScreenCaptureService extends Service {
    public static final String ACTION_START = "com.yahxi.watch.ACTION_START_CAPTURE";
    public static final String ACTION_STOP = "com.yahxi.watch.ACTION_STOP_CAPTURE";
    public static final String EXTRA_RESULT_CODE = "resultCode";
    public static final String EXTRA_RESULT_DATA = "resultData";
    public static final String EXTRA_MAX_DIM = "maxDim";
    public static final String EXTRA_FPS = "fps";

    private static final String CHANNEL_ID = "yahxi_screen_share";
    private static final int NOTIF_ID = 4201;

    public interface CaptureListener {
        void onStarted(int port, int width, int height);
        void onError(String message);
        void onStopped();
    }

    private static volatile CaptureListener listener;

    public static void setListener(CaptureListener l) {
        listener = l;
    }

    private MediaProjection mediaProjection;
    private VirtualDisplay virtualDisplay;
    private ImageReader imageReader;
    private HandlerThread captureThread;
    private Handler captureHandler;
    private ServerSocket serverSocket;
    private ExecutorService serverExecutor;
    private volatile boolean running = false;

    private final Object frameLock = new Object();
    private volatile byte[] latestJpeg = null;
    private volatile long frameSeq = 0;
    private long lastEncodeMs = 0;
    private int minFrameIntervalMs = 33;
    private Bitmap reusableBitmap = null;

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(
                    CHANNEL_ID,
                    "Yahxi Watch Ekran Paylaşımı",
                    NotificationManager.IMPORTANCE_LOW
            );
            ch.setDescription("Telefon ekran paylaşımı aktifken gösterilir");
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) nm.createNotificationChannel(ch);
        }
    }

    private Notification buildNotification() {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent openPi = PendingIntent.getActivity(
                this, 0, openIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Intent stopIntent = new Intent(this, ScreenCaptureService.class);
        stopIntent.setAction(ACTION_STOP);
        PendingIntent stopPi = PendingIntent.getService(
                this, 1, stopIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        return new NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle("Yahxi Watch Ekran Paylaşımı")
                .setContentText("Telefon ekranın odaya canlı yayınlanıyor")
                .setOngoing(true)
                .setContentIntent(openPi)
                .addAction(0, "Durdur", stopPi)
                .build();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || ACTION_STOP.equals(intent.getAction())) {
            cleanup(true);
            stopSelf();
            return START_NOT_STICKY;
        }

        if (ACTION_START.equals(intent.getAction())) {
            cleanup(false);
            createChannel();
            Notification notif = buildNotification();
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION);
                } else {
                    startForeground(NOTIF_ID, notif);
                }
            } catch (Exception e) {
                if (listener != null) listener.onError("Ön plan servisi başlatılamadı: " + e.getMessage());
                stopSelf();
                return START_NOT_STICKY;
            }

            int resultCode = intent.getIntExtra(EXTRA_RESULT_CODE, Activity.RESULT_CANCELED);
            Intent resultData = intent.getParcelableExtra(EXTRA_RESULT_DATA);
            int maxDim = Math.max(480, Math.min(1280, intent.getIntExtra(EXTRA_MAX_DIM, 720)));
            int fps = Math.max(15, Math.min(30, intent.getIntExtra(EXTRA_FPS, 24)));
            minFrameIntervalMs = Math.max(30, 1000 / fps);

            if (resultCode != Activity.RESULT_OK || resultData == null) {
                if (listener != null) listener.onError("Ekran paylaşımı izni alınamadı.");
                stopSelf();
                return START_NOT_STICKY;
            }

            startProjection(resultCode, resultData, maxDim);
        }

        return START_NOT_STICKY;
    }

    private void startProjection(int resultCode, Intent resultData, int maxDim) {
        try {
            MediaProjectionManager mpm = (MediaProjectionManager) getSystemService(Context.MEDIA_PROJECTION_SERVICE);
            mediaProjection = mpm.getMediaProjection(resultCode, resultData);
            if (mediaProjection == null) {
                if (listener != null) listener.onError("MediaProjection başlatılamadı.");
                stopSelf();
                return;
            }

            captureThread = new HandlerThread("YahxiScreenCapture");
            captureThread.start();
            captureHandler = new Handler(captureThread.getLooper());

            mediaProjection.registerCallback(new MediaProjection.Callback() {
                @Override
                public void onStop() {
                    cleanup(true);
                    stopSelf();
                }
            }, captureHandler);

            DisplayMetrics metrics = new DisplayMetrics();
            WindowManager wm = (WindowManager) getSystemService(Context.WINDOW_SERVICE);
            if (wm != null && wm.getDefaultDisplay() != null) {
                wm.getDefaultDisplay().getRealMetrics(metrics);
            } else {
                metrics = getResources().getDisplayMetrics();
            }

            int screenW = Math.max(360, metrics.widthPixels);
            int screenH = Math.max(360, metrics.heightPixels);
            int dpi = Math.max(120, metrics.densityDpi);

            float scale = Math.min(1f, (float) maxDim / (float) Math.max(screenW, screenH));
            final int width = Math.max(320, (Math.round(screenW * scale) / 2) * 2);
            final int height = Math.max(320, (Math.round(screenH * scale) / 2) * 2);

            imageReader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2);
            imageReader.setOnImageAvailableListener(reader -> {
                Image img = null;
                try {
                    img = reader.acquireLatestImage();
                    if (img == null) return;
                    long now = System.currentTimeMillis();
                    if (now - lastEncodeMs < minFrameIntervalMs) return;
                    lastEncodeMs = now;

                    Image.Plane[] planes = img.getPlanes();
                    ByteBuffer buffer = planes[0].getBuffer();
                    int pixelStride = planes[0].getPixelStride();
                    int rowStride = planes[0].getRowStride();
                    int rowPadding = rowStride - pixelStride * width;
                    int bmpWidth = width + rowPadding / pixelStride;

                    if (reusableBitmap == null || reusableBitmap.getWidth() != bmpWidth || reusableBitmap.getHeight() != height) {
                        if (reusableBitmap != null) reusableBitmap.recycle();
                        reusableBitmap = Bitmap.createBitmap(bmpWidth, height, Bitmap.Config.ARGB_8888);
                    }
                    reusableBitmap.copyPixelsFromBuffer(buffer);

                    Bitmap output = (bmpWidth == width)
                            ? reusableBitmap
                            : Bitmap.createBitmap(reusableBitmap, 0, 0, width, height);

                    ByteArrayOutputStream baos = new ByteArrayOutputStream(65536);
                    output.compress(Bitmap.CompressFormat.JPEG, 72, baos);
                    if (output != reusableBitmap) output.recycle();

                    byte[] jpeg = baos.toByteArray();
                    synchronized (frameLock) {
                        latestJpeg = jpeg;
                        frameSeq++;
                        frameLock.notifyAll();
                    }
                } catch (Throwable ignored) {
                } finally {
                    if (img != null) {
                        try { img.close(); } catch (Throwable ignored) {}
                    }
                }
            }, captureHandler);

            virtualDisplay = mediaProjection.createVirtualDisplay(
                    "YahxiScreen",
                    width,
                    height,
                    dpi,
                    DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                    imageReader.getSurface(),
                    null,
                    captureHandler
            );

            serverSocket = new ServerSocket(0, 8, InetAddress.getByName("127.0.0.1"));
            int port = serverSocket.getLocalPort();
            running = true;
            serverExecutor = Executors.newCachedThreadPool();
            serverExecutor.execute(this::acceptLoop);

            if (listener != null) {
                listener.onStarted(port, width, height);
            }
        } catch (Exception e) {
            if (listener != null) listener.onError("Ekran yakalama hatası: " + e.getMessage());
            cleanup(false);
            stopSelf();
        }
    }

    private void acceptLoop() {
        while (running && serverSocket != null && !serverSocket.isClosed()) {
            try {
                Socket client = serverSocket.accept();
                if (serverExecutor != null && running) {
                    serverExecutor.execute(() -> handleClient(client));
                } else {
                    client.close();
                }
            } catch (Exception ignored) {
                break;
            }
        }
    }

    private void handleClient(Socket socket) {
        try {
            socket.setTcpNoDelay(true);
            BufferedReader reader = new BufferedReader(new InputStreamReader(socket.getInputStream()));
            String reqLine = reader.readLine();
            String path = "/screen.mjpg";
            if (reqLine != null) {
                String[] parts = reqLine.split(" ");
                if (parts.length >= 2) path = parts[1];
            }
            String line;
            while ((line = reader.readLine()) != null && !line.isEmpty()) {
                // drain headers
            }

            OutputStream out = socket.getOutputStream();
            if (path.startsWith("/frame.jpg")) {
                byte[] frame = waitForFrame(-1);
                if (frame == null) {
                    out.write("HTTP/1.1 503 Service Unavailable\r\nAccess-Control-Allow-Origin: *\r\nContent-Length: 0\r\n\r\n".getBytes());
                    out.flush();
                    return;
                }
                String headers = "HTTP/1.1 200 OK\r\n"
                        + "Access-Control-Allow-Origin: *\r\n"
                        + "Cache-Control: no-store, no-cache\r\n"
                        + "Content-Type: image/jpeg\r\n"
                        + "Content-Length: " + frame.length + "\r\n\r\n";
                out.write(headers.getBytes());
                out.write(frame);
                out.flush();
                return;
            }

            String mjpegHeaders = "HTTP/1.1 200 OK\r\n"
                    + "Access-Control-Allow-Origin: *\r\n"
                    + "Cache-Control: no-store, no-cache\r\n"
                    + "Connection: close\r\n"
                    + "Content-Type: multipart/x-mixed-replace; boundary=yahxiframe\r\n\r\n";
            out.write(mjpegHeaders.getBytes());
            out.flush();

            long lastSent = -1;
            while (running && !socket.isClosed()) {
                byte[] frame = waitForFrame(lastSent);
                if (frame == null) break;
                lastSent = frameSeq;
                String partHeader = "--yahxiframe\r\nContent-Type: image/jpeg\r\nContent-Length: "
                        + frame.length + "\r\n\r\n";
                out.write(partHeader.getBytes());
                out.write(frame);
                out.write("\r\n".getBytes());
                out.flush();
            }
        } catch (Exception ignored) {
        } finally {
            try { socket.close(); } catch (Exception ignored) {}
        }
    }

    private byte[] waitForFrame(long lastSeq) {
        synchronized (frameLock) {
            long deadline = System.currentTimeMillis() + 2000;
            while (running && (latestJpeg == null || frameSeq == lastSeq)) {
                long remaining = deadline - System.currentTimeMillis();
                if (remaining <= 0) break;
                try {
                    frameLock.wait(remaining);
                } catch (InterruptedException e) {
                    return null;
                }
            }
            return latestJpeg;
        }
    }

    private void cleanup(boolean notifyStop) {
        running = false;
        synchronized (frameLock) {
            frameLock.notifyAll();
        }
        if (serverSocket != null) {
            try { serverSocket.close(); } catch (Exception ignored) {}
            serverSocket = null;
        }
        if (serverExecutor != null) {
            serverExecutor.shutdownNow();
            serverExecutor = null;
        }
        if (virtualDisplay != null) {
            try { virtualDisplay.release(); } catch (Exception ignored) {}
            virtualDisplay = null;
        }
        if (imageReader != null) {
            try { imageReader.close(); } catch (Exception ignored) {}
            imageReader = null;
        }
        if (mediaProjection != null) {
            try { mediaProjection.stop(); } catch (Exception ignored) {}
            mediaProjection = null;
        }
        if (captureThread != null) {
            try { captureThread.quitSafely(); } catch (Exception ignored) {}
            captureThread = null;
            captureHandler = null;
        }
        if (reusableBitmap != null) {
            try { reusableBitmap.recycle(); } catch (Exception ignored) {}
            reusableBitmap = null;
        }
        latestJpeg = null;
        try {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } catch (Exception ignored) {}
        if (notifyStop && listener != null) {
            listener.onStopped();
        }
    }

    @Override
    public void onDestroy() {
        cleanup(true);
        super.onDestroy();
    }
}
