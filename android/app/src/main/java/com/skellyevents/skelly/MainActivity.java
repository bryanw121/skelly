package com.skellyevents.skelly;

import android.Manifest;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.core.splashscreen.SplashScreen;
import com.getcapacitor.BridgeActivity;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;

/** The site in a web view, plus the three things a web view doesn't do by itself: Back, calendar files, and remembering that location was allowed. */
public class MainActivity extends BridgeActivity {

    /** An open sheet closes first; the page answers "closed" when it had one. */
    private static final String CLOSE_SHEET =
        "(function(){var d=[].slice.call(document.querySelectorAll('dialog[open]')).pop();if(!d)return 'none';" +
        "if(d.dispatchEvent(new Event('cancel',{cancelable:true})))d.close();return 'closed'})()";
    private static final String CALENDAR = "data:text/calendar";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        SplashScreen.installSplashScreen(this);
        super.onCreate(savedInstanceState);
        if (bridge == null) return; // no web view on this phone: Capacitor says so on screen
        WebView web = bridge.getWebView();
        web.addJavascriptInterface(new Phone(), "SkellyAndroid");
        web.setDownloadListener((url, agent, disposition, type, length) -> openDownload(url));
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                web.evaluateJavascript(CLOSE_SHEET, (answer) -> {
                    if ("\"closed\"".equals(answer)) return;
                    if (web.canGoBack()) web.goBack();
                    else moveTaskToBack(true);
                });
            }
        });
    }

    /** "Apple Calendar / other" hands over an .ics file: it opens in the phone's calendar. Anything else opens in the browser. */
    private void openDownload(String url) {
        try {
            if (!url.startsWith(CALENDAR)) {
                if (url.startsWith("https:")) startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
                return;
            }
            File dir = new File(getCacheDir(), "calendar");
            if (!dir.isDirectory() && !dir.mkdirs()) return;
            File file = new File(dir, "event.ics");
            try (FileOutputStream out = new FileOutputStream(file)) {
                out.write(Uri.decode(url.substring(url.indexOf(',') + 1)).getBytes(StandardCharsets.UTF_8));
            }
            Uri shared = FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", file);
            startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(shared, "text/calendar").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
        } catch (IOException | ActivityNotFoundException e) {
            android.widget.Toast.makeText(this, "No calendar app could open this", android.widget.Toast.LENGTH_LONG).show();
        }
    }

    /** What the page may ask the phone (web/app-location.ts). Only a yes or a "not yet": never where it is. */
    private final class Phone {

        @JavascriptInterface
        public String locationStatus() {
            return allowed(Manifest.permission.ACCESS_COARSE_LOCATION) || allowed(Manifest.permission.ACCESS_FINE_LOCATION) ? "granted" : "prompt";
        }

        private boolean allowed(String permission) {
            return ContextCompat.checkSelfPermission(MainActivity.this, permission) == PackageManager.PERMISSION_GRANTED;
        }
    }
}
