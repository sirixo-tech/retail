# SelfX Driver App — Release Secrets & Store Setup Guide

This app builds cleanly in CI **without** release secrets today and activates Firebase Push, Android Release Signing, and Apple APNs automatically as soon as the files below are provisioned.

> **Never commit** keystores, `key.properties`, `google-services.json`, `GoogleService-Info.plist`, or `.p12`/`.mobileprovision` files to version control.

---

## 1. Android Release Signing (Play Store `.aab` / `.apk`)

### Option A — Local `android/key.properties`
1. Generate an upload keystore (keep a secure offline backup):
   ```bash
   keytool -genkey -v -keystore ~/selfx-driver-upload.jks \
     -keyalg RSA -keysize 2048 -validity 10000 -alias selfx-driver
   ```
2. Create `driver_app/android/key.properties`:
   ```properties
   storeFile=/absolute/path/to/selfx-driver-upload.jks
   storePassword=YOUR_STORE_PASSWORD
   keyAlias=selfx-driver
   keyPassword=YOUR_KEY_PASSWORD
   ```

### Option B — CI Environment Variables
Set the following encrypted CI secrets:
- `ANDROID_KEYSTORE_PATH` — path to decoded `.jks` file in runner workspace
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`
- `REQUIRE_RELEASE_SIGNING=true` — fails the Gradle build if release signing credentials are missing (recommended for production release workflows)

---

## 2. Firebase Cloud Messaging (Android & iOS)

1. **Android:** Download `google-services.json` from Firebase Console and place at:
   - `driver_app/android/app/google-services.json` (shared), OR
   - Flavor-specific:
     - `driver_app/android/app/src/prod/google-services.json` (`com.selfx.retail.driver_app`)
     - `driver_app/android/app/src/staging/google-services.json` (`com.selfx.retail.driver_app.staging`)
     - `driver_app/android/app/src/dev/google-services.json` (`com.selfx.retail.driver_app.dev`)
   - `android/app/build.gradle.kts` automatically detects `google-services.json` and applies `com.google.gms.google-services`.
2. **iOS:** Download `GoogleService-Info.plist` for bundle ID `com.selfx.retail.driverApp` and add it to `driver_app/ios/Runner/GoogleService-Info.plist` (and include in Xcode's `Runner` target Copy Bundle Resources).
   - Upload your APNs Authentication Key (`.p8`) to Firebase Console → Project Settings → Cloud Messaging → Apple app configuration.

---

## 3. iOS Code Signing & Capabilities

- **Bundle ID:** `com.selfx.retail.driverApp`
- **Development Team:** `6CDZAGS37C`
- **Entitlements:** `driver_app/ios/Runner/Runner.entitlements` (`aps-environment`, automatically set to `production` by Xcode Archive with App Store distribution profile).
- **Privacy Manifest:** `driver_app/ios/Runner/PrivacyInfo.xcprivacy` (already included).
- **Capabilities enabled in `Info.plist`:**
  - Background Modes: `Location updates` (`location`), `Remote notifications` (`remote-notification`)
  - Push Notifications (`aps-environment`)
- **CocoaPods setup on macOS (Xcode 26+ / iOS 26 SDK):**
  ```bash
  cd driver_app
  flutter pub get
  cd ios && pod install --repo-update
  ```

---

## 4. Production Release Build Commands

### Android (Play Store App Bundle — R8 + Obfuscation + Symbol Split)
```bash
cd driver_app
REQUIRE_RELEASE_SIGNING=true flutter build appbundle \
  --flavor prod \
  --release \
  --obfuscate \
  --split-debug-info=build/symbols/android-prod \
  --dart-define=API_BASE_URL=https://retail.sirixo.com \
  --dart-define=SENTRY_DSN=https://<key>@<host>/<projectId>
```

### Android Staging / QA Build (Optional Server Switcher Enabled)
```bash
cd driver_app
flutter build apk \
  --flavor staging \
  --release \
  --dart-define=ALLOW_SERVER_SWITCH=true \
  --dart-define=API_BASE_URL=https://staging.sirixo.com
```

### iOS (App Store `.ipa` — Requires macOS + Xcode 26+)
```bash
cd driver_app
flutter build ipa \
  --release \
  --obfuscate \
  --split-debug-info=build/symbols/ios-prod \
  --dart-define=API_BASE_URL=https://retail.sirixo.com \
  --dart-define=SENTRY_DSN=https://<key>@<host>/<projectId>
```

---

## 5. Google Play Console Declarations Checklist
- **Foreground Service (`location`):** Record a short screen demo showing the rider toggling **ONLINE** on duty, seeing the persistent `"SelfX Driver Active — Sharing live delivery location while on duty"` notification, and live tracking updating while navigating in Google Maps.
- **Data Safety Form:** Declare Precise Location (App Functionality), Name/Phone/Email (Account & Delivery Dispatch), Photos (Proof of Delivery), Device/Push Token (Order Alerts), encrypted in transit (HTTPS-only in release).
