// SPDX-FileCopyrightText: 2026 object not found
// SPDX-License-Identifier: MIT

package org.onfenergy.rounds;

import android.app.Activity;
import android.os.Bundle;
import android.net.Uri;
import android.view.WindowInsets;
import android.view.ViewGroup;
import android.webkit.*;
import android.widget.FrameLayout;
import java.io.*;
import java.util.HashMap;
import java.util.Map;

/** 只加载签名包内的代码，不开放脚本桥和外部跳转。 */
public final class RoundsActivity extends Activity {
    private static final String HOST = "app.onfenergy.invalid";
    private WebView view;
    private boolean resumed;
    private boolean restartOnResume;

    private static boolean local(Uri url) {
        return "https".equals(url.getScheme()) && HOST.equals(url.getEncodedAuthority());
    }

    private static WebResourceResponse reject() {
        return new WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden",
                new HashMap<>(), new ByteArrayInputStream(new byte[0]));
    }

    private static String mime(String name) {
        if (name.endsWith(".js")) return "text/javascript";
        if (name.endsWith(".css")) return "text/css";
        if (name.endsWith(".png")) return "image/png";
        if (name.endsWith(".svg")) return "image/svg+xml";
        if (name.endsWith(".webmanifest")) return "application/manifest+json";
        if (name.endsWith(".json")) return "application/json";
        if (name.endsWith(".woff2")) return "font/woff2";
        return "text/html";
    }

    private WebResourceResponse asset(Uri url) {
        String path = url.getPath();
        if (path==null || !path.matches("/[a-zA-Z0-9_./-]*") || path.contains("..")) return reject();
        String file = path.equals("/") ? "index.html" : path.substring(1);
        Map<String,String> headers = new HashMap<>();
        headers.put("X-Content-Type-Options", "nosniff");
        headers.put("Referrer-Policy", "no-referrer");
        headers.put("Content-Security-Policy", "default-src 'self'; script-src 'self'; connect-src 'self' https:; " +
                "style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; frame-src 'none'; base-uri 'none'");
        try {
            return new WebResourceResponse(mime(file), "UTF-8", 200, "OK", headers, getAssets().open(file));
        } catch (IOException missing) { return reject(); }
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        FrameLayout root = new FrameLayout(this);
        view = new WebView(this);
        root.addView(view);
        if (android.os.Build.VERSION.SDK_INT >= 35) {
            root.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets gap = insets.getInsets(WindowInsets.Type.systemBars()
                    | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(gap.left, gap.top, gap.right, gap.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        setContentView(root);
        WebSettings config = view.getSettings();
        config.setAllowContentAccess(false);
        config.setAllowFileAccess(false);
        config.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        config.setJavaScriptEnabled(true);
        config.setDomStorageEnabled(true);
        config.setCacheMode(WebSettings.LOAD_NO_CACHE);
        CookieManager.getInstance().setAcceptCookie(false);
        view.setWebChromeClient(new WebChromeClient());
        view.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                return !local(r.getUrl());
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                Uri url = r.getUrl();
                if (local(url)) return asset(url);
                return r.isForMainFrame() || !"https".equals(url.getScheme()) ? reject() : null;
            }
            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail detail) {
                if (v != view) return true;
                releaseView();
                // 仅内存回收后在前台重建离线会话，崩溃时不循环重启。

                if (detail.didCrash()) finish();
                else if (resumed) recreate();
                else restartOnResume = true;
                return true;
            }
        });
        view.loadUrl("https://"+HOST+"/");
    }

    @Override public void onBackPressed() {
        if (view != null && view.canGoBack()) view.goBack();
        else super.onBackPressed();
    }

    private void setPaused(boolean paused) {
        view.evaluateJavascript("window.roundsPaused=" + paused
                + ";window.dispatchEvent(new Event('rounds-visibility'))", null);
    }

    @Override protected void onPause() {
        resumed = false;
        if (view != null) {
            setPaused(true);
            view.onPause();
        }
        super.onPause();
    }

    @Override protected void onResume() {
        super.onResume();
        resumed = true;
        if (restartOnResume) {
            restartOnResume = false;
            recreate();
        } else if (view != null) {
            view.onResume();
            setPaused(false);
        }
    }

    private void releaseView() {
        if (view == null) return;
        if (view.getParent() instanceof ViewGroup) ((ViewGroup) view.getParent()).removeView(view);
        view.destroy();
        view = null;
    }

    @Override protected void onDestroy() {
        releaseView();
        super.onDestroy();
    }
}
