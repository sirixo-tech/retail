# SelfX POS — R8 / ProGuard keep rules (F-14)

# Keep Flutter embedding & generated plugin registrant
-keep class io.flutter.app.** { *; }
-keep class io.flutter.plugin.** { *; }
-keep class io.flutter.util.** { *; }
-keep class io.flutter.view.** { *; }
-keep class io.flutter.** { *; }
-keep class io.flutter.plugins.** { *; }
-keep class com.selfx.pos.pos_app.** { *; }

# Keep flutter_secure_storage & Android Keystore / Tink crypto classes
-keep class com.it_nomads.fluttersecurestorage.** { *; }
-keep class com.google.crypto.tink.** { *; }
-dontwarn com.google.crypto.tink.**

# Keep flutter_local_notifications scheduled receiver & Gson serialization
-keep class com.dexterous.** { *; }
-keepclassmembers class * {
    @com.google.gson.annotations.SerializedName <fields>;
}

# Keep ZXing QR code generation used by CustomerPresentation
-keep class com.google.zxing.** { *; }

# Keep Firebase Messaging / Core entrypoints when google-services is enabled
-keep class com.google.firebase.** { *; }
-dontwarn com.google.firebase.**
-dontwarn com.google.android.gms.**

# Flutter Play Store deferred components stub references optional play-core classes
-dontwarn com.google.android.play.core.**
-dontwarn com.google.mlkit.**

# Preserve Kotlin metadata & reflective annotations
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod,LineNumberTable,SourceFile
-keep class kotlin.Metadata { *; }
