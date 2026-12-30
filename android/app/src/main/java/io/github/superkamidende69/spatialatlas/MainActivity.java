package io.github.superkamidende69.spatialatlas;

import android.app.Activity;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.util.Log;
import android.view.Gravity;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.TextView;

import com.chaquo.python.PyObject;
import com.chaquo.python.Python;
import com.chaquo.python.android.AndroidPlatform;

import java.io.ByteArrayInputStream;

public final class MainActivity extends Activity {
    private WebView webView;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        showMessage("Opening Spatial Atlas…");
        new Thread(this::startBackend, "atlas-startup").start();
    }

    private void startBackend() {
        try {
            synchronized (Python.class) {
                if (!Python.isStarted()) {
                    Python.start(new AndroidPlatform(getApplicationContext()));
                }
            }
            var preferences = getSharedPreferences("atlas", MODE_PRIVATE);
            var backend = Python.getInstance().getModule("atlas_android").callAttr(
                    "start", getFilesDir().getAbsolutePath(), preferences.getInt("backend_port", 0),
                    new DatabaseLoginStore(getApplicationContext())).asMap();
            int port = backend.get(PyObject.fromJava("port")).toInt();
            String accessCookie = backend.get(PyObject.fromJava("cookie")).toString();
            preferences.edit().putInt("backend_port", port).apply();
            runOnUiThread(() -> openAtlas(port, accessCookie));
        } catch (Exception error) {
            Log.e("SpatialAtlas", "Could not start the local Atlas backend", error);
            runOnUiThread(() -> {
                if (!isFinishing() && !isDestroyed()) {
                    showMessage("Spatial Atlas could not start. Close the app and try again.");
                }
            });
        }
    }

    private void showMessage(String message) {
        TextView view = new TextView(this);
        view.setBackgroundColor(Color.rgb(8, 13, 21));
        view.setTextColor(Color.rgb(231, 238, 245));
        view.setTextSize(16);
        view.setGravity(Gravity.CENTER);
        view.setPadding(32, 24, 32, 24);
        view.setText(message);
        setContentView(view);
    }

    private void openAtlas(int port, String accessCookie) {
        if (isFinishing() || isDestroyed()) return;

        String home = "http://127.0.0.1:" + port + "/";
        webView = new WebView(this);
        webView.setBackgroundColor(Color.rgb(8, 13, 21));
        var settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        webView.setWebChromeClient(new WebChromeClient());
        webView.setWebViewClient(new WebViewClient() {
            private boolean isAtlas(Uri url) {
                return "http".equals(url.getScheme()) && "127.0.0.1".equals(url.getHost())
                        && url.getPort() == port;
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !isAtlas(request.getUrl());
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (isAtlas(request.getUrl())) return null;
                return new WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden",
                        java.util.Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
            }
        });
        CookieManager.getInstance().setCookie(home, "atlas_app=" + accessCookie
                + "; Path=/; HttpOnly; SameSite=Strict", accepted -> {
            if (isFinishing() || isDestroyed()) return;
            if (accepted) {
                setContentView(webView);
                webView.loadUrl(home + "?android=1");
            } else {
                showMessage("Spatial Atlas could not open its local session.");
            }
        });
    }

    @Override
    public void onBackPressed() {
        if (webView == null) {
            super.onBackPressed();
            return;
        }
        webView.evaluateJavascript("""
                (() => {
                  const close = document.querySelector('.modal:not(.hidden) .modal-close');
                  if (close) { close.click(); return true; }
                  const back = document.getElementById('backToMap');
                  if (back && back.getClientRects().length) { back.click(); return true; }
                  return false;
                })()
                """, handled -> {
            if (!"true".equals(handled)) finish();
        });
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            if (webView.getParent() instanceof android.view.ViewGroup parent) {
                parent.removeView(webView);
            }
            webView.destroy();
        }
        super.onDestroy();
    }
}
