# SelfX POS — Release Secrets & Signing Setup

The SelfX POS app builds cleanly **without secrets** for local development and CI PR verification. When production keys/certificates are provided below, release signing, Firebase Cloud Messaging (FCM), and Windows Authenticode signing activate **automatically** with zero code changes.

---

## 1. Android Release Signing (`F-14`)

### Option A — Local `android/key.properties` (gitignored)

Generate an upload keystore once:

```bash
keytool -genkey -v -keystore android/upload-keystore.jks \
  -keyalg RSA -keysize 2048 -validity 10000 -alias selfx-pos
```

Create `pos_app/android/key.properties`:

```properties
storeFile=upload-keystore.jks
storePassword=YOUR_STORE_PASSWORD
keyAlias=selfx-pos
keyPassword=YOUR_KEY_PASSWORD
```

### Option B — CI Environment Variables

Set these repository secrets in GitHub Actions (and set `REQUIRE_RELEASE_SIGNING=true` on release workflows so unsigned builds fail fast):

| Variable | Description |
| --- | --- |
| `ANDROID_KEYSTORE_PATH` | Path to decoded `.jks` / `.keystore` file on the CI runner |
| `ANDROID_KEYSTORE_PASSWORD` | Keystore password |
| `ANDROID_KEY_ALIAS` | Key alias (e.g. `selfx-pos`) |
| `ANDROID_KEY_PASSWORD` | Key password |
| `REQUIRE_RELEASE_SIGNING` | Set to `"true"` in production release CI to block debug-key fallback |

Build a release APK/AAB per flavor (`dev`, `staging`, `prod`):

```bash
flutter build appbundle --release --flavor prod \
  --obfuscate --split-debug-info=build/symbols/android-prod \
  --dart-define=API_BASE_URL=https://api.selfx.in
```

---

## 2. Firebase Cloud Messaging (`F-15`)

`android/app/build.gradle.kts` checks `file("google-services.json").exists()` and automatically applies `com.google.gms.google-services` when present.

1. Download `google-services.json` from Firebase Console containing clients for:
   - `com.selfx.pos.pos_app` (`prod`)
   - `com.selfx.pos.pos_app.staging` (`staging`)
   - `com.selfx.pos.pos_app.dev` (`dev`)
2. Place it at `pos_app/android/app/google-services.json` (gitignored) or decode from `ANDROID_GOOGLE_SERVICES_JSON_B64` in CI.
3. Without `google-services.json`, the app compiles cleanly and gracefully falls back to local notifications + WebSocket order alerts.

---

## 3. Windows Inno Setup `.exe` Installer & Authenticode Signing (`F-26`)

Installer script: `pos_app/windows/installer/selfx_pos_setup.iss`

### Unsigned CI / Local Build (Windows)

```powershell
flutter build windows --release --dart-define=API_BASE_URL=https://api.selfx.in
iscc /DAppVersion=2.0.0 windows\installer\selfx_pos_setup.iss
```

Produces `pos_app/windows/installer/Output/SelfX-POS-Setup-2.0.0.exe`.

### Signed Production Build (Authenticode / Azure Trusted Signing / DigiCert)

Pass `/S` and `/DSignToolCmd` to Inno Setup (`iscc.exe`):

```powershell
iscc /DAppVersion=2.0.0 /DSignToolCmd="signtool" ^
  "/Ssigntool=signtool.exe sign /fd sha256 /tr http://timestamp.digicert.com /td sha256 /f $env:WINDOWS_CERT_PFX /p $env:WINDOWS_CERT_PASSWORD $f" ^
  windows\installer\selfx_pos_setup.iss
```

Publish the resulting installer `.exe` and its exact SHA-256 checksum (`(Get-FileHash SelfX-POS-Setup-2.0.0.exe -Algorithm SHA256).Hash.ToLower()`) in the POS update manifest (`sha256` field is mandatory for OTA verification in `PosAppUpdateService`).

---

## 4. Runtime Defines & Observability

| `--dart-define` | Default | Purpose |
| --- | --- | --- |
| `API_BASE_URL` | `https://api.selfx.in` | Production backend origin (HTTPS enforced in release) |
| `ALLOW_SERVER_SWITCH` | `false` (`true` in debug) | Opt-in flag to unlock Server URL switcher on staging builds |
| `SENTRY_DSN` | *(empty)* | Enables Sentry crash & error reporting |
| `APP_ENV` | `production` | Environment tag for Sentry / telemetry |
