import java.io.FileInputStream
import java.util.Properties
import org.gradle.api.GradleException

plugins {
    id("com.android.application")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

// Load Android release signing credentials from android/key.properties OR CI environment variables.
// Falls back to debug signing only when credentials are absent AND REQUIRE_RELEASE_SIGNING != "true"
// so pre-key CI builds succeed while production release pipelines can fail closed.
val keystoreProperties = Properties()
val keystorePropertiesFile = rootProject.file("key.properties")
if (keystorePropertiesFile.exists()) {
    FileInputStream(keystorePropertiesFile).use { keystoreProperties.load(it) }
}

val resolvedStoreFilePath = (
    keystoreProperties.getProperty("storeFile")
        ?: System.getenv("KEYSTORE_PATH")
)?.trim().orEmpty()
val resolvedStorePassword = (
    keystoreProperties.getProperty("storePassword")
        ?: System.getenv("KEYSTORE_PASSWORD")
)?.trim().orEmpty()
val resolvedKeyAlias = (
    keystoreProperties.getProperty("keyAlias")
        ?: System.getenv("KEY_ALIAS")
)?.trim().orEmpty()
val resolvedKeyPassword = (
    keystoreProperties.getProperty("keyPassword")
        ?: System.getenv("KEY_PASSWORD")
)?.trim().orEmpty()

val resolvedKeystoreFile = if (resolvedStoreFilePath.isNotEmpty()) {
    val f = file(resolvedStoreFilePath)
    if (f.exists()) f else rootProject.file(resolvedStoreFilePath)
} else {
    null
}

val hasReleaseSigning = resolvedKeystoreFile != null &&
    resolvedKeystoreFile.exists() &&
    resolvedStorePassword.isNotEmpty() &&
    resolvedKeyAlias.isNotEmpty() &&
    resolvedKeyPassword.isNotEmpty()

val requireReleaseSigning = System.getenv("REQUIRE_RELEASE_SIGNING")?.equals("true", ignoreCase = true) == true
if (requireReleaseSigning && !hasReleaseSigning) {
    throw GradleException(
        "REQUIRE_RELEASE_SIGNING=true, but Android release keystore credentials were not found. " +
            "Provide android/key.properties or set KEYSTORE_PATH, KEYSTORE_PASSWORD, KEY_ALIAS, and KEY_PASSWORD. " +
            "See user_app/SECRETS_SETUP.md."
    )
}

android {
    namespace = "com.selfx.shop.user_app"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        isCoreLibraryDesugaringEnabled = true
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        applicationId = "com.selfx.shop.user_app"
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    flavorDimensions += "env"
    productFlavors {
        create("dev") {
            dimension = "env"
            applicationIdSuffix = ".dev"
            versionNameSuffix = "-dev"
        }
        create("staging") {
            dimension = "env"
            applicationIdSuffix = ".staging"
            versionNameSuffix = "-staging"
        }
        create("prod") {
            dimension = "env"
        }
    }

    signingConfigs {
        if (hasReleaseSigning) {
            create("release") {
                storeFile = resolvedKeystoreFile
                storePassword = resolvedStorePassword
                keyAlias = resolvedKeyAlias
                keyPassword = resolvedKeyPassword
            }
        }
    }

    buildTypes {
        release {
            signingConfig = if (hasReleaseSigning) {
                signingConfigs.getByName("release")
            } else {
                signingConfigs.getByName("debug")
            }
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro",
            )
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

dependencies {
    coreLibraryDesugaring("com.android.tools:desugar_jdk_libs:2.1.4")
}

flutter {
    source = "../.."
}

// Automatically activate Firebase Google Services once google-services.json is dropped into android/app/.
if (file("google-services.json").exists()) {
    apply(plugin = "com.google.gms.google-services")
}
