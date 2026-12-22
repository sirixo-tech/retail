# SelfX Shop (`user_app`)

SelfX Shop — multi-store quick-commerce customer application for Android and iOS (Doorstep Delivery Only).

## Quick Start

```bash
cd user_app
flutter pub get
flutter analyze
flutter test
```

## Build Flavors & Release Commands

The Android project defines `dev`, `staging`, and `prod` product flavors (`flavorDimensions += "env"`).

```bash
# Development run
flutter run --flavor dev --dart-define=API_BASE_URL=http://10.0.2.2:8000 --dart-define=ALLOW_SERVER_SWITCH=true

# Staging APK
flutter build apk --release --flavor staging \
  --obfuscate --split-debug-info=build/symbols/staging \
  --dart-define=API_BASE_URL=https://staging.retail.sirixo.com \
  --dart-define=ALLOW_SERVER_SWITCH=true

# Production Play Store App Bundle (.aab)
REQUIRE_RELEASE_SIGNING=true flutter build appbundle --release --flavor prod \
  --obfuscate --split-debug-info=build/symbols/prod \
  --dart-define=API_BASE_URL=https://retail.sirixo.com \
  --dart-define=SENTRY_DSN=https://<key>@<host>/<projectId> \
  --dart-define=APP_RELEASE=user-app@1.0.0+1

# iOS Archive (requires macOS + Xcode 26+ / iOS 26 SDK)
cd ios && pod install && cd ..
flutter build ipa --release \
  --obfuscate --split-debug-info=build/symbols/ios \
  --dart-define=API_BASE_URL=https://retail.sirixo.com
```

## Supported `--dart-define` Flags

| Flag | Default | Purpose |
|---|---|---|
| `API_BASE_URL` | `https://retail.sirixo.com` | Backend origin (must be `https://` in release builds) |
| `STORE_SLUG` | *(empty)* | Optional single-store storefront lock |
| `ALLOW_SERVER_SWITCH` | `false` (always `true` in debug) | Reveals Server Settings in Account tab for QA/staging builds |
| `SENTRY_DSN` | *(empty)* | Enables PII-scrubbed crash telemetry |
| `SENTRY_ENVIRONMENT` | `production` / `development` | Crash telemetry environment tag |
| `APP_RELEASE` | `user-app@1.0.0` | Crash telemetry release tag |

## Secrets & Store Release Provisioning

See [SECRETS_SETUP.md](./SECRETS_SETUP.md) for exact drop-in paths for:
- Firebase (`google-services.json`, `GoogleService-Info.plist`)
- Android release keystore (`android/key.properties` or CI env vars)
- Apple Sign-In, Push Notifications (`Runner.entitlements`), and Google OAuth `REVERSED_CLIENT_ID`
