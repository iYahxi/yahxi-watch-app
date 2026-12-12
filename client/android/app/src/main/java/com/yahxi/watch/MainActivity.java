package com.yahxi.watch;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebSettings;
import android.widget.FrameLayout;
import androidx.activity.EdgeToEdge;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends BridgeActivity {

    private static final int PERMISSION_REQUEST_CODE = 1001;
    private static final String CHANNEL_ID = "yahxi_chat";
    private View customView = null;
    private BridgeWebChromeClient.CustomViewCallback customViewCallback = null;
    private int notifCounter = 100;
    private ActivityResultLauncher<Intent> screenCaptureLauncher;
    private int pendingCaptureMaxDim = 720;
    private int pendingCaptureFps = 24;

    private void evalJs(String js) {
        runOnUiThread(() -> {
            if (this.bridge != null && this.bridge.getWebView() != null) {
                this.bridge.getWebView().evaluateJavascript(js, null);
            }
        });
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    "Yahxi Watch Sohbet & Davetler",
                    NotificationManager.IMPORTANCE_HIGH
            );
            channel.setDescription("Sohbet mesajları ve oda bildirimleri");
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) {
                manager.createNotificationChannel(channel);
            }
        }
    }

    private void applyOrientationAndBars(String mode) {
        runOnUiThread(() -> {
            WindowInsetsControllerCompat controller =
                    WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
            if ("landscape".equalsIgnoreCase(mode)) {
                setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
                if (controller != null) {
                    controller.setSystemBarsBehavior(
                            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                    );
                    controller.hide(WindowInsetsCompat.Type.systemBars());
                }
            } else if ("portrait".equalsIgnoreCase(mode)) {
                setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
                if (controller != null) {
                    controller.show(WindowInsetsCompat.Type.systemBars());
                }
            } else {
                setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
                if (controller != null) {
                    controller.show(WindowInsetsCompat.Type.systemBars());
                }
            }
        });
    }

    public class YahxiBridge {
        @JavascriptInterface
        public boolean canCaptureScreen() {
            return true;
        }

        @JavascriptInterface
        public void startScreenCapture(int maxDim, int fps) {
            pendingCaptureMaxDim = Math.max(480, Math.min(1280, maxDim > 0 ? maxDim : 720));
            pendingCaptureFps = Math.max(15, Math.min(30, fps > 0 ? fps : 24));
            runOnUiThread(() -> {
                try {
                    MediaProjectionManager mpm =
                            (MediaProjectionManager) getSystemService(Context.MEDIA_PROJECTION_SERVICE);
                    if (mpm == null || screenCaptureLauncher == null) {
                        evalJs("window.__yahxiNativeScreenResult && window.__yahxiNativeScreenResult({ok:false,error:'Ekran yakalama başlatılamadı.'});");
                        return;
                    }
                    screenCaptureLauncher.launch(mpm.createScreenCaptureIntent());
                } catch (Exception e) {
                    evalJs("window.__yahxiNativeScreenResult && window.__yahxiNativeScreenResult({ok:false,error:'Ekran izni açılamadı.'});");
                }
            });
        }

        @JavascriptInterface
        public void stopScreenCapture() {
            runOnUiThread(() -> {
                Intent stop = new Intent(MainActivity.this, ScreenCaptureService.class);
                stop.setAction(ScreenCaptureService.ACTION_STOP);
                startService(stop);
            });
        }

        @JavascriptInterface
        public void setOrientation(String mode) {
            applyOrientationAndBars(mode != null ? mode : "auto");
        }

        @JavascriptInterface
        public void notify(String title, String body) {
            if (Build.VERSION.SDK_INT >= 33 &&
                    ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.POST_NOTIFICATIONS)
                            != PackageManager.PERMISSION_GRANTED) {
                return;
            }
            Intent intent = new Intent(MainActivity.this, MainActivity.class);
            intent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
            PendingIntent pendingIntent = PendingIntent.getActivity(MainActivity.this, 0, intent, flags);

            NotificationCompat.Builder builder = new NotificationCompat.Builder(MainActivity.this, CHANNEL_ID)
                    .setSmallIcon(R.mipmap.ic_launcher)
                    .setContentTitle(title != null ? title : "Yahxi Watch")
                    .setContentText(body != null ? body : "")
                    .setPriority(NotificationCompat.PRIORITY_HIGH)
                    .setAutoCancel(true)
                    .setContentIntent(pendingIntent);

            NotificationManager manager = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (manager != null) {
                manager.notify(++notifCounter, builder.build());
            }
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        createNotificationChannel();

        ScreenCaptureService.setListener(new ScreenCaptureService.CaptureListener() {
            @Override
            public void onStarted(int port, int width, int height) {
                evalJs("window.__yahxiNativeScreenResult && window.__yahxiNativeScreenResult({ok:true,url:'http://127.0.0.1:"
                        + port + "/screen.mjpg',frameUrl:'http://127.0.0.1:"
                        + port + "/frame.jpg',width:" + width + ",height:" + height + "});");
            }

            @Override
            public void onError(String message) {
                String safe = message == null ? "Ekran paylaşımı başlatılamadı." : message.replace("'", "");
                evalJs("window.__yahxiNativeScreenResult && window.__yahxiNativeScreenResult({ok:false,error:'" + safe + "'});");
            }

            @Override
            public void onStopped() {
                evalJs("window.__yahxiNativeScreenEnded && window.__yahxiNativeScreenEnded();");
            }
        });

        screenCaptureLauncher = registerForActivityResult(
                new ActivityResultContracts.StartActivityForResult(),
                result -> {
                    if (result.getResultCode() == Activity.RESULT_OK && result.getData() != null) {
                        Intent svc = new Intent(MainActivity.this, ScreenCaptureService.class);
                        svc.setAction(ScreenCaptureService.ACTION_START);
                        svc.putExtra(ScreenCaptureService.EXTRA_RESULT_CODE, result.getResultCode());
                        svc.putExtra(ScreenCaptureService.EXTRA_RESULT_DATA, result.getData());
                        svc.putExtra(ScreenCaptureService.EXTRA_MAX_DIM, pendingCaptureMaxDim);
                        svc.putExtra(ScreenCaptureService.EXTRA_FPS, pendingCaptureFps);
                        ContextCompat.startForegroundService(MainActivity.this, svc);
                    } else {
                        evalJs("window.__yahxiNativeScreenResult && window.__yahxiNativeScreenResult({ok:false,error:'Ekran paylaşımı izni iptal edildi.'});");
                    }
                }
        );

        List<String> needed = new ArrayList<>();
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.RECORD_AUDIO);
            needed.add(Manifest.permission.MODIFY_AUDIO_SETTINGS);
        }
        if (Build.VERSION.SDK_INT >= 33 &&
                ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                        != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.POST_NOTIFICATIONS);
        }
        if (!needed.isEmpty()) {
            ActivityCompat.requestPermissions(this, needed.toArray(new String[0]), PERMISSION_REQUEST_CODE);
        }

        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebSettings settings = this.bridge.getWebView().getSettings();
            settings.setMediaPlaybackRequiresUserGesture(false);
            settings.setDomStorageEnabled(true);
            settings.setJavaScriptEnabled(true);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
            settings.setAllowContentAccess(true);

            this.bridge.getWebView().addJavascriptInterface(new YahxiBridge(), "YahxiAndroid");

            this.bridge.getWebView().setWebChromeClient(new BridgeWebChromeClient(this.bridge) {
                @Override
                public void onPermissionRequest(final PermissionRequest request) {
                    runOnUiThread(() -> request.grant(request.getResources()));
                }

                @Override
                public void onShowCustomView(View view, CustomViewCallback callback) {
                    if (customView != null) {
                        onHideCustomView();
                        return;
                    }
                    customView = view;
                    customViewCallback = callback;
                    applyOrientationAndBars("landscape");
                    FrameLayout decor = (FrameLayout) getWindow().getDecorView();
                    decor.addView(
                            customView,
                            new FrameLayout.LayoutParams(
                                    ViewGroup.LayoutParams.MATCH_PARENT,
                                    ViewGroup.LayoutParams.MATCH_PARENT
                            )
                    );
                }

                @Override
                public void onHideCustomView() {
                    if (customView == null) return;
                    applyOrientationAndBars("auto");
                    FrameLayout decor = (FrameLayout) getWindow().getDecorView();
                    decor.removeView(customView);
                    customView = null;
                    if (customViewCallback != null) {
                        customViewCallback.onCustomViewHidden();
                        customViewCallback = null;
                    }
                }
            });
        }
    }
}
