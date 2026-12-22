# SelfX Driver — R8 / ProGuard Keep Rules

# Flutter Engine & Plugin Registrant
-keep class io.flutter.app.** { *; }
-keep class io.flutter.plugin.** { *; }
-keep class io.flutter.util.** { *; }
-keep class io.flutter.view.** { *; }
-keep class io.flutter.** { *; }
-keep class io.flutter.plugins.** { *; }
-dontwarn io.flutter.embedding.**

# flutter_local_notifications (Gson serialization & broadcast receivers)
-keep class com.dexterous.** { *; }
-keepattributes Signature, InnerClasses, EnclosingMethod
-keep class com.google.gson.reflect.TypeToken { *; }
-keep class * extends com.google.gson.reflect.TypeToken
-keep class com.dexterous.flutterlocalnotifications.models.** { *; }

# Firebase Core & Cloud Messaging
-keep class com.google.firebase.** { *; }
-keep class com.google.android.gms.** { *; }
-dontwarn com.google.firebase.**

# geolocator (Foreground Location Service & Play Services Location)
-keep class com.baseflow.geolocator.** { *; }
-keep class com.google.android.gms.location.** { *; }

# flutter_secure_storage (Google Tink / Android Keystore)
-keep class com.it_nomads.fluttersecurestorage.** { *; }
-keep class com.google.crypto.tink.** { *; }
-dontwarn com.google.crypto.tink.**

# webview_flutter & image_picker
-keep class io.flutter.plugins.webviewflutter.** { *; }
-keep class io.flutter.plugins.imagepicker.** { *; }
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
