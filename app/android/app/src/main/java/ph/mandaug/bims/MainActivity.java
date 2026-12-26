package ph.mandaug.bims;

import android.app.DownloadManager;
import android.content.ContentValues;
import android.content.Context;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.URLUtil;
import android.webkit.WebView;
import android.view.ViewGroup;
import android.widget.Toast;

import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;

import com.getcapacitor.BridgeActivity;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

/**
 * BIMS: the barangay website in a native Android app.
 * Adds what a plain web view cannot do on its own:
 *  - printing / saving as PDF (documents, IDs, KP forms, reports) through Android's print service,
 *  - downloads (Excel, CSV, PDF, Word) into the phone's Downloads folder,
 *  - staying signed in (cookies saved when the app goes to the background).
 * Camera (QR scanning, photos, signatures) and file uploads are handled by Capacitor.
 */
public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        WebView web = getBridge().getWebView();

        // Android 15+ draws apps behind the status bar and the navigation buttons. Keep the page
        // between them (and above the keyboard), so the bottom tabs and the Menu are always visible.
        ViewCompat.setOnApplyWindowInsetsListener(web, (v, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
            ViewGroup.LayoutParams lp = v.getLayoutParams();
            if (lp instanceof ViewGroup.MarginLayoutParams) {
                ((ViewGroup.MarginLayoutParams) lp).setMargins(bars.left, bars.top, bars.right, Math.max(bars.bottom, ime.bottom));
                v.setLayoutParams(lp);
            }
            return WindowInsetsCompat.CONSUMED;
        });
        WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView()).setAppearanceLightStatusBars(false);
        getWindow().getDecorView().setBackgroundColor(0xFF0F2942);
        ViewCompat.requestApplyInsets(web);

        web.addJavascriptInterface(new NativeBridge(), "BIMSNative");
        web.getSettings().setSupportZoom(true);
        web.getSettings().setBuiltInZoomControls(true);
        web.getSettings().setDisplayZoomControls(false);

        // Links that download a file (exports): saved with the signed-in session.
        web.setDownloadListener((url, userAgent, contentDisposition, mimeType, contentLength) -> {
            try {
                if (url.startsWith("blob:") || url.startsWith("data:")) return; // handled in the page (saveFile)
                String name = URLUtil.guessFileName(url, contentDisposition, mimeType);
                DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
                String cookies = CookieManager.getInstance().getCookie(url);
                if (cookies != null) req.addRequestHeader("Cookie", cookies);
                req.addRequestHeader("User-Agent", userAgent);
                req.setMimeType(mimeType);
                req.setTitle(name);
                req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
                ((DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE)).enqueue(req);
                toast("Downloading " + name + "…");
            } catch (Exception e) {
                toast("The download could not start: " + e.getMessage());
            }
        });
    }

    @Override
    public void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
    }

    private void toast(String msg) {
        runOnUiThread(() -> Toast.makeText(this, msg, Toast.LENGTH_LONG).show());
    }

    /** Called from the website as window.BIMSNative.* (only the barangay website is loaded in this app). */
    private class NativeBridge {
        @JavascriptInterface
        public boolean isApp() { return true; }

        @JavascriptInterface
        public String version() { return BuildConfig.VERSION_NAME; }

        /** Opens Android's print screen for the current page (print or "Save as PDF"). */
        @JavascriptInterface
        public void print(String jobName) {
            runOnUiThread(() -> {
                try {
                    WebView web = getBridge().getWebView();
                    String name = (jobName == null || jobName.trim().isEmpty()) ? getString(R.string.app_name) : jobName.trim();
                    PrintManager pm = (PrintManager) getSystemService(Context.PRINT_SERVICE);
                    PrintDocumentAdapter adapter = web.createPrintDocumentAdapter(name);
                    pm.print(name, adapter, new PrintAttributes.Builder().build());
                } catch (Exception e) {
                    toast("Printing is not available: " + e.getMessage());
                }
            });
        }

        /** Saves a file made in the page (e.g. "Save as Word") into Downloads. */
        @JavascriptInterface
        public void saveFile(String fileName, String mimeType, String base64) {
            try {
                byte[] data = Base64.decode(base64, Base64.DEFAULT);
                String name = (fileName == null || fileName.trim().isEmpty()) ? "download" : fileName.replaceAll("[\\\\/:*?\"<>|]", "_");
                String mime = (mimeType == null || mimeType.isEmpty()) ? "application/octet-stream" : mimeType;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentValues v = new ContentValues();
                    v.put(MediaStore.Downloads.DISPLAY_NAME, name);
                    v.put(MediaStore.Downloads.MIME_TYPE, mime);
                    v.put(MediaStore.Downloads.IS_PENDING, 1);
                    Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                    if (uri == null) throw new Exception("no storage");
                    try (OutputStream out = getContentResolver().openOutputStream(uri)) { out.write(data); }
                    v.clear();
                    v.put(MediaStore.Downloads.IS_PENDING, 0);
                    getContentResolver().update(uri, v, null, null);
                } else {
                    File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                    if (!dir.exists()) dir.mkdirs();
                    try (FileOutputStream out = new FileOutputStream(new File(dir, name))) { out.write(data); }
                }
                toast("Saved to Downloads: " + name);
            } catch (Exception e) {
                toast("The file could not be saved: " + e.getMessage());
            }
        }
    }
}
