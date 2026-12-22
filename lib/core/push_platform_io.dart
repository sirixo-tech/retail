import 'dart:io' show Platform;

/// Native mobile FCM platform detection (true only on real Android/iOS runtimes,
/// false on Windows/Linux/macOS desktop and VM unit/widget tests).
bool get isNativeMobilePushPlatform => Platform.isAndroid || Platform.isIOS;

/// Backend push-token platform label.
String get nativePushPlatformName {
  if (Platform.isAndroid) return 'android';
  if (Platform.isIOS) return 'ios';
  return 'web';
}
