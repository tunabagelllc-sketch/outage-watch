package com.outagewatch.app;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * Outage Watch for Android.
 * Downloads the latest website (index.html) from GitHub every time it opens, so site updates arrive
 * without a new APK. Falls back to the last downloaded copy, then to the copy built into the app.
 * The page runs with this origin and talks to the Apps Script server with plain HTTPS calls,
 * so no Google account is involved (no multiple-accounts problem).
 */
public class MainActivity extends Activity {
    private static final String SRC = "https://raw.githubusercontent.com/tunabagelllc-sketch/outage-watch/main/index.html";
    private static final String BASE = "https://tunabagelllc-sketch.github.io/outage-watch/";
    private static final String CACHE = "index.html";
    private WebView web;
    private long loadedAt = 0;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        Window w = getWindow();
        w.setStatusBarColor(Color.parseColor("#0b5d63"));
        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#f4f5f2"));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);           // keeps the login on this phone
        s.setDatabaseEnabled(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setSupportZoom(false);
        s.setUserAgentString(s.getUserAgentString() + " OutageWatchApp/1");
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setWebChromeClient(new WebChromeClient());
        web.addJavascriptInterface(new Object() {
            @android.webkit.JavascriptInterface
            public void share(String text) {            // "More apps" in the page's share sheet
                Intent send = new Intent(Intent.ACTION_SEND);
                send.setType("text/plain");
                send.putExtra(Intent.EXTRA_TEXT, text);
                runOnUiThread(() -> startActivity(Intent.createChooser(send, "Share")));
            }
        }, "OutageWatchApp");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (u.toString().startsWith(BASE)) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) {}
                return true;                     // links like the JCP&L map open in the phone's browser
            }
        });
        setContentView(web);
        if (state != null) web.restoreState(state);
        else load();
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onResume() {
        super.onResume();
        // pick up a new website version after the app sat in the background for a while
        if (loadedAt > 0 && System.currentTimeMillis() - loadedAt > 6 * 3600 * 1000L) load();
    }

    @Override
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack(); else super.onBackPressed();
    }

    private void load() {
        new Thread(() -> {
            String html = download();
            if (html != null) write(html);
            else html = readCache();
            if (html == null) html = readAsset();
            final String page = html;
            runOnUiThread(() -> {
                web.loadDataWithBaseURL(BASE, page, "text/html", "utf-8", null);
                loadedAt = System.currentTimeMillis();
            });
        }).start();
    }

    private String download() {
        try {
            HttpURLConnection c = (HttpURLConnection) new URL(SRC + "?t=" + System.currentTimeMillis()).openConnection();
            c.setConnectTimeout(8000);
            c.setReadTimeout(10000);
            c.setUseCaches(false);
            if (c.getResponseCode() != 200) return null;
            String s = readAll(c.getInputStream());
            return s.contains("Outage Watch") ? s : null;
        } catch (Exception e) {
            return null;
        }
    }

    private void write(String html) {
        try (FileOutputStream o = new FileOutputStream(new File(getFilesDir(), CACHE))) {
            o.write(html.getBytes(StandardCharsets.UTF_8));
        } catch (Exception ignored) {}
    }

    private String readCache() {
        try (FileInputStream i = new FileInputStream(new File(getFilesDir(), CACHE))) { return readAll(i); }
        catch (Exception e) { return null; }
    }

    private String readAsset() {
        try (InputStream i = getAssets().open("index.html")) { return readAll(i); }
        catch (Exception e) { return "<p>Outage Watch could not load. Check your internet connection.</p>"; }
    }

    private static String readAll(InputStream in) throws Exception {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) > 0) b.write(buf, 0, n);
        in.close();
        return b.toString("UTF-8");
    }
}
