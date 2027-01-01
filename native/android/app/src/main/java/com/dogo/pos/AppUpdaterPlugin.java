package com.dogo.pos;

import android.app.DownloadManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.Settings;
import android.widget.Toast;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.util.Arrays;

@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {
    private static final String RELEASE = "https://github.com/Allen-Otty/mini-pos/releases/download/latest/Dogo-POS.apk";
    private static final String APK = "application/vnd.android.package-archive";
    private DownloadManager downloads;
    private SharedPreferences prefs;
    private boolean awaitingPermission;

    @Override
    public void load() {
        downloads = (DownloadManager) getContext().getSystemService(Context.DOWNLOAD_SERVICE);
        prefs = getContext().getSharedPreferences("dogo_updater", Context.MODE_PRIVATE);
    }

    // Persist the system download ID across navigation and process restarts. A broadcast
    // can arrive while no WebView is open, or while Android blocks background activities.
    private long id() { return prefs.getLong("download", -1); }

    private JSObject status(String state) {
        JSObject result = new JSObject();
        result.put("state", state);
        return result;
    }

    private JSObject readStatus() throws Exception {
        if (id() < 0) return status("idle");
        try (Cursor c = downloads.query(new DownloadManager.Query().setFilterById(id()))) {
            if (c == null || !c.moveToFirst()) return status("idle");
            if (!RELEASE.equals(c.getString(c.getColumnIndexOrThrow(DownloadManager.COLUMN_URI)))) return status("idle");
            int state = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
            if (state == DownloadManager.STATUS_FAILED) return status("failed");
            if (state != DownloadManager.STATUS_SUCCESSFUL) {
                JSObject result = status(state == DownloadManager.STATUS_PAUSED ? "paused" : "downloading");
                long total = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES));
                long bytes = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR));
                if (total > 0 && bytes >= 0) result.put("percent", 100 * bytes / total);
                return result;
            }
            File dir = getContext().getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
            String filename = prefs.getString("filename", "");
            if (dir == null || !filename.matches("Dogo-POS-[0-9]+[.]apk")) return status("failed");
            File apk = new File(dir, filename).getCanonicalFile();
            if (!dir.getCanonicalFile().equals(apk.getParentFile())) return status("failed");
            PackageManager pm = getContext().getPackageManager();
            PackageInfo installed = pm.getPackageInfo(getContext().getPackageName(), PackageManager.GET_SIGNATURES);
            PackageInfo update = pm.getPackageArchiveInfo(apk.getPath(), PackageManager.GET_SIGNATURES);
            if (update == null || !installed.packageName.equals(update.packageName)
                    || installed.signatures == null || installed.signatures.length == 0
                    || !Arrays.equals(installed.signatures, update.signatures)) return status("failed");
            return status(update.versionCode > installed.versionCode ? "ready" : "current");
        }
    }

    @PluginMethod
    public void getUpdateStatus(PluginCall call) {
        try { call.resolve(readStatus()); }
        catch (Exception e) { call.reject("Could not check the download. Try again."); }
    }

    @PluginMethod
    public synchronized void downloadUpdate(PluginCall call) {
        try {
            JSObject current = readStatus();
            String state = current.getString("state");
            if ("ready".equals(state) || "downloading".equals(state) || "paused".equals(state)) {
                call.resolve(current);
                return;
            }
            // Only discard the previous app-managed installer. Never touch user downloads.
            if (!"idle".equals(state)) downloads.remove(id());
            DownloadManager.Request request = new DownloadManager.Request(Uri.parse(RELEASE));
            request.setTitle("Dogo POS update");
            request.setDescription("Return to Dogo POS to install after download");
            request.setMimeType(APK);
            request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE);
            String filename = "Dogo-POS-" + System.currentTimeMillis() + ".apk";
            request.setDestinationInExternalFilesDir(getContext(), Environment.DIRECTORY_DOWNLOADS, filename);
            prefs.edit().putString("filename", filename).putLong("download", downloads.enqueue(request)).apply();
            call.resolve(status("downloading"));
        } catch (Exception e) {
            call.reject("Could not download the update. Check your connection and storage.");
        }
    }

    private boolean permitted() {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.O || getContext().getPackageManager().canRequestPackageInstalls();
    }

    private void openInstaller() throws Exception {
        if (!"ready".equals(readStatus().getString("state"))) throw new IllegalStateException();
        Uri uri = downloads.getUriForDownloadedFile(id());
        if (uri == null) throw new IllegalStateException();
        Intent install = new Intent(Intent.ACTION_VIEW).setDataAndType(uri, APK);
        install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        getActivity().startActivity(install);
    }

    @PluginMethod
    public void installUpdate(PluginCall call) {
        try {
            if (!permitted()) {
                if (!"ready".equals(readStatus().getString("state"))) throw new IllegalStateException();
                Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getContext().getPackageName()));
                awaitingPermission = true;
                getActivity().startActivity(settings);
                call.resolve(status("permission"));
                return;
            }
            openInstaller();
            call.resolve(status("installer"));
        } catch (Exception e) {
            awaitingPermission = false;
            call.reject("Android could not open the installer. Check install permissions and try again.");
        }
    }

    @Override
    public void handleOnResume() {
        super.handleOnResume();
        if (!awaitingPermission) return;
        awaitingPermission = false;
        if (permitted()) {
            try { openInstaller(); }
            catch (Exception e) {
                Toast.makeText(getContext(), "Return to Dogo POS and tap Install update again.", Toast.LENGTH_LONG).show();
            }
        }
    }
}
