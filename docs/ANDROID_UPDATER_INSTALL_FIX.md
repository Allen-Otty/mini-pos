# Android updater installation flow

## What changed

- The Android updater now calls a native Capacitor plugin instead of navigating the app WebView to a raw APK URL.
- The native plugin downloads the APK with Android DownloadManager, verifies the completed download, and opens Android's package installer.
- On Android 8 and newer, the plugin sends the user to the per-app "Install unknown apps" permission screen when required, then resumes the installer when the user returns.
- The update workflow now refuses to publish a debug-signed APK as the `latest` release if any permanent Android signing secret is missing.
- `DOGO_BUILD` is incremented so installed builds can detect this updater release.

## Required GitHub Actions secrets

Configure all four secrets in the repository's Actions secrets:

- `ANDROID_KEYSTORE_B64`: base64-encoded permanent release keystore
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`

The keystore must be the same signing identity used for the APK currently installed by customers. Android will reject an in-place update signed with a different certificate. Do not generate a replacement keystore for an existing production app.

## Android user flow

1. The app detects a higher `DOGO_BUILD`.
2. The user taps **Update**.
3. Android DownloadManager downloads the APK and shows its download notification.
4. Dogo POS opens Android's package installer.
5. If prompted, the user enables **Allow from this source** for Dogo POS and returns to the app.
6. Android displays its install confirmation. The user taps **Install**; Android does not permit silent installation for a normally distributed APK.

If the installer still reports "App not installed" or "Package conflicts with an existing package", verify that the downloaded APK has the same application ID (`com.dogo.pos`), a higher versionCode, and the same signing certificate as the installed app.

## Validation still required

A real Android device test is required after the APK is built from the merged branch. Test both:
- an existing production installation updating in place, preserving local app data; and
- a clean installation on a device without Dogo POS.

The GitHub code change alone does not prove that the configured signing key matches the certificate on the APK currently installed on customer devices.
