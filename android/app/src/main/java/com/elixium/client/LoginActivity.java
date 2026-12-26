package com.elixium.client;

import android.annotation.SuppressLint;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.webkit.CookieManager;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.activity.OnBackPressedCallback;
import androidx.appcompat.app.AppCompatActivity;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Signing in to Deezer, on Deezer's own page.
 *
 * What the engine needs is the ARL, a cookie Deezer sets once somebody is
 * signed in — and there is no way to read a cookie out of a phone's browser at
 * all. This shows the real login page and picks the cookie up when it appears.
 *
 * The password is typed into Deezer's page and goes to Deezer; the app never
 * sees it. Cookies are cleared on the way in and on the way out, so the only
 * thing that remains of the visit is the ARL handed back.
 */
public class LoginActivity extends AppCompatActivity {

  static final String EXTRA_ARL = "arl";

  private static final String TAG = "ElixiumLogin";
  private static final String HOME = "https://www.deezer.com/";
  private static final String LOGIN = HOME + "login";
  private static final String GATEWAY = HOME + "ajax/gw-light.php";
  private static final long POLL_MS = 1200;
  private static final Pattern ARL_COOKIE = Pattern.compile("(?:^|;\\s*)arl=([0-9a-zA-Z]{192})(?:;|$)");
  private static final Pattern ARL = Pattern.compile("[0-9a-zA-Z]{192}");

  private final Handler ui = new Handler(Looper.getMainLooper());
  private WebView page;
  private volatile String userAgent = "";
  private volatile boolean checking = false;
  private volatile boolean finished = false;

  static boolean isArl(String value) {
    return value != null && ARL.matcher(value).matches();
  }

  @Override
  @SuppressLint("SetJavaScriptEnabled")
  protected void onCreate(Bundle savedInstanceState) {
    super.onCreate(savedInstanceState);
    setTitle(R.string.deezer_login);
    if (getSupportActionBar() != null) getSupportActionBar().setDisplayHomeAsUpEnabled(true);

    page = new WebView(this);
    page.setBackgroundColor(Color.WHITE);
    page.setFitsSystemWindows(true);
    setContentView(page);

    WebSettings settings = page.getSettings();
    settings.setJavaScriptEnabled(true);
    settings.setDomStorageEnabled(true);
    // Some sign-in pages turn away anything that says it is embedded.
    userAgent = settings.getUserAgentString().replace("; wv", "").replace("Version/4.0 ", "");
    settings.setUserAgentString(userAgent);
    CookieManager.getInstance().setAcceptThirdPartyCookies(page, true);

    page.setWebViewClient(
        new WebViewClient() {
          @Override
          public boolean shouldOverrideUrlLoading(WebView view, android.webkit.WebResourceRequest request) {
            // Deezer's page offers its own app; following that would leave the login behind.
            return !"https".equals(request.getUrl().getScheme());
          }

          @Override
          public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) {
            // Whose page this is, since there is no address bar to say so.
            setTitle(Uri.parse(url).getHost());
          }
        });

    getOnBackPressedDispatcher()
        .addCallback(
            this,
            new OnBackPressedCallback(true) {
              @Override
              public void handleOnBackPressed() {
                if (page.canGoBack()) page.goBack();
                else finish();
              }
            });

    CookieManager.getInstance().removeAllCookies(done -> page.loadUrl(LOGIN));
    ui.postDelayed(this::poll, POLL_MS);
  }

  /** The arrow in the title bar gives up; Back walks through the pages first. */
  @Override
  public boolean onSupportNavigateUp() {
    finish();
    return true;
  }

  @Override
  protected void onDestroy() {
    finished = true;
    ui.removeCallbacksAndMessages(null);
    CookieManager.getInstance().removeAllCookies(null);
    page.destroy();
    super.onDestroy();
  }

  private void poll() {
    if (finished) return;
    ui.postDelayed(this::poll, POLL_MS);
    if (checking) return;
    checking = true;
    String cookies = CookieManager.getInstance().getCookie(HOME);
    new Thread(
            () -> {
              String arl = null;
              try {
                arl = findArl(cookies);
              } catch (Exception e) {
                // Offline for a moment, or a page still changing over; asked again shortly.
                Log.i(TAG, "not signed in yet: " + e.getClass().getSimpleName());
              }
              String found = arl;
              ui.post(
                  () -> {
                    checking = false;
                    if (found != null) deliver(found);
                  });
            },
            "elixium-login")
        .start();
  }

  private void deliver(String arl) {
    if (finished) return;
    finished = true;
    setResult(RESULT_OK, new Intent().putExtra(EXTRA_ARL, arl));
    finish();
  }

  /**
   * The ARL, once there is one.
   *
   * The cookie is enough when it is there. It is not always: getting past the
   * security check can sign somebody in without it being set. Deezer hands it
   * to a signed-in caller that asks, so that is the second way.
   */
  private String findArl(String cookies) throws Exception {
    if (cookies == null) return null;
    Matcher cookie = ARL_COOKIE.matcher(cookies);
    if (cookie.find()) return cookie.group(1);

    JSONObject user = new JSONObject(ask("deezer.getUserData", "", cookies)).getJSONObject("results");
    if (user.getJSONObject("USER").optLong("USER_ID", 0) <= 0) return null;
    String arl = new JSONObject(ask("user.getArl", user.optString("checkForm"), cookies)).optString("results");
    return isArl(arl) ? arl : null;
  }

  private String ask(String method, String token, String cookies) throws Exception {
    HttpURLConnection connection =
        (HttpURLConnection)
            new URL(GATEWAY + "?method=" + method + "&input=3&api_version=1.0&api_token=" + Uri.encode(token))
                .openConnection();
    try {
      connection.setConnectTimeout(8000);
      connection.setReadTimeout(8000);
      connection.setRequestProperty("Cookie", cookies);
      connection.setRequestProperty("User-Agent", userAgent);
      try (InputStream in = connection.getInputStream()) {
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        byte[] chunk = new byte[8192];
        for (int read; (read = in.read(chunk)) != -1; ) body.write(chunk, 0, read);
        return new String(body.toByteArray(), StandardCharsets.UTF_8);
      }
    } finally {
      connection.disconnect();
    }
  }
}
