# SelfX Shop (`user_app`) — Secrets & Store Provisioning Guide

The app builds cleanly in CI **without** secrets today and activates Firebase Push, release signing, Google Sign-In, and Sign in with Apple automatically as soon as the files below are dropped in.

> **Never commit** keystores, `key.properties`, `google-services.json`, `GoogleService-Info.plist`, or `.p8` / `.p12` certificates to Git.

---

## 1. Android Release Signing

Drop a local `user_app/android/key.properties` file **OR** provide CI environment variables:

### Option A: `user_app/android/key.properties`
```properties
storeFile=/absolute/path/to/selfx-shop-upload.jks
storePassword=<keystore-password>
keyAlias=<key-alias>
keyPassword=<key-password>
```

### Option B: CI Environment Variables
| Env Variable | Description |
|---|---|
| `KEYSTORE_PATH` | Path to the `.jks` / `.keystore` file |
| `KEYSTORE_PASSWORD` | Keystore password |
| `KEY_ALIAS` | Signing key alias |
| `KEY_PASSWORD` | Signing key password |
| `REQUIRE_RELEASE_SIGNING` | Set to `true` in release CI pipelines to fail closed if signing credentials are missing |

> When neither `key.properties` nor `KEYSTORE_PATH` is present and `REQUIRE_RELEASE_SIGNING` is not `true`, Gradle falls back to debug signing so pre-key CI verification builds cleanly.

---

## 2. Firebase Cloud Messaging (Android & iOS)

### Android
- Drop the Firebase config file at:
  ```
  user_app/android/app/google-services.json
  ```
  *(For multi-flavor builds, Firebase supports per-flavor files under `android/app/src/{dev,staging,prod}/google-services.json`.)*
- `android/app/build.gradle.kts` automatically detects `google-services.json` and applies `com.google.gms.google-services`.
- Package IDs:
  - `prod`: `com.selfx.shop.user_app`
  - `staging`: `com.selfx.shop.user_app.staging`
  - `dev`: `com.selfx.shop.user_app.dev`

### iOS
- Drop the Firebase config file at:
  ```
  user_app/ios/Runner/GoogleService-Info.plist
  ```
- Add `GoogleService-Info.plist` to the `Runner` target in Xcode (`ios/Runner.xcworkspace`).
- Upload your APNs Authentication Key (`.p8`) to Firebase Console → Project Settings → Cloud Messaging.
- Ensure `ios/Runner/Runner.entitlements` is linked in Xcode Build Settings (`CODE_SIGN_ENTITLEMENTS = Runner/Runner.entitlements`) with `aps-environment` set to `production` for Release / App Store archives.

---

## 3. Google Sign-In & Sign in with Apple (iOS App Store §4.8)

### Google Sign-In (iOS URL Scheme)
1. Copy `REVERSED_CLIENT_ID` from `ios/Runner/GoogleService-Info.plist` (format: `com.googleusercontent.apps.<id>`).
2. Replace `com.googleusercontent.apps.REPLACE_WITH_REVERSED_CLIENT_ID` in `user_app/ios/Runner/Info.plist` (`CFBundleURLTypes`).
3. Configure matching Web, Android (SHA-1/SHA-256 of upload & Play App Signing certs), and iOS Client IDs in the SelfX Super Admin Google Auth settings.

### Sign in with Apple (Required on iOS whenever Google Sign-In is enabled)
1. In Apple Developer Portal → Certificates, Identifiers & Profiles → Identifiers → `com.selfx.shop.userApp`:
   - Enable **Sign in with Apple** and **Push Notifications**.
2. Create an Apple Services ID / Key (`.p8`) if validating tokens server-side on `POST /api/v1/public/shopper/auth/apple`.
3. `user_app/ios/Runner/Runner.entitlements` already includes:
   ```xml
   <key>com.apple.developer.applesignin</key>
   <array>
     <string>Default</string>
   </array>
   ```
4. In Xcode, link `Runner.entitlements` and `PrivacyInfo.xcprivacy` to the `Runner` target, run `cd ios && pod install`, and archive with Xcode 26+ / iOS 26 SDK.

---

## 4. App Store & Google Play Compliance Notes

- **Android Auto Backup:** Disabled (`android:allowBackup="false"`) to protect `FlutterSecureStorage` Keystore-backed auth tokens.
- **iOS Privacy Manifest:** `user_app/ios/Runner/PrivacyInfo.xcprivacy` declares Required Reason APIs (`UserDefaults`, `FileTimestamp`, `DiskSpace`, `SystemBootTime`).
- **Export Compliance:** `ITSAppUsesNonExemptEncryption = false` is set in `Info.plist`.
- **Voice Assistant Permissions:** Android declares `RECORD_AUDIO` + `android.speech.RecognitionService` query; iOS declares `NSMicrophoneUsageDescription` + `NSSpeechRecognitionUsageDescription` + CocoaPods permission macros.
- **In-App Account Deletion:** Available under **Account → Account Privacy** (`POST /api/v1/public/shopper/deletion-request`).
