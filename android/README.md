# Cinematic AI Studio — Android Build & Toolchain Requirements

This directory contains the Capacitor 8 Android shell for **Cinematic AI Studio** (`com.cinematicaistudio.novelengine`).

## Required Toolchain Versions

| Component | Required Version | Configured In |
|---|---|---|
| **JDK** | **21** (LTS) | `android/app/build.gradle`, `android/app/capacitor.build.gradle`, `:capacitor-filesystem` (`jvmToolchain(21)`) |
| **Gradle Wrapper** | **8.14.3** (`./gradlew`) | `android/gradle/wrapper/gradle-wrapper.properties` |
| **Android Gradle Plugin (AGP)** | **8.13.2** | `android/build.gradle` |
| **Kotlin Gradle Plugin** | **2.3.20** | `android/build.gradle`, `android/variables.gradle` |
| **Kotlinx Coroutines** | **1.9.0** | `android/variables.gradle`, `android/app/build.gradle` |
| **Capacitor Android** | **8.6.3** | `package.json`, `android/capacitor.settings.gradle` |
| **Android `compileSdkVersion`** | **36** (Android 16) | `android/variables.gradle` |
| **Android `targetSdkVersion`** | **36** | `android/variables.gradle` |
| **Android `minSdkVersion`** | **24** (Android 7.0) | `android/variables.gradle` (`coreLibraryDesugaring` enabled for `java.time.*`) |
| **Android SDK Build-Tools** | **35.0.0+** / **36.0.0** | Required by AGP `8.13.0` + `compileSdk 36` |

## Preserved Application Identity & Architecture

- **Application ID & Namespace:** `com.cinematicaistudio.novelengine`
- **Permissions:** `android.permission.INTERNET` only (`android:allowBackup="false"`, `android:usesCleartextTraffic="false"`).
- **Access:** No account, login, Google provider, or Firebase service is required. Android starts directly in Keystore-backed Local Mode and scopes SQLCipher/API-key storage to the device identity.
- **Native Direct by default:** SQLCipher (`net.zetetic:sqlcipher-android:4.20.0`), AndroidX DataStore (`1.1.1`), Android Keystore, and OkHttp (`5.5.1`) keep API keys device-local and send AI requests directly to providers. **Optional Server Gateway:** when explicitly enabled in API Manager, API keys are stored in the backend encrypted vault and AI generation is routed through the Chicken backend; this requires a configured backend origin and `BYOK_MASTER_KEY`.

## Account-Free Local Operation

The Android APK opens directly into Studio. No Firebase project, Google Sign-In, email/password account, or backend login is used. The native Device Identity plugin creates or safely adopts one local owner namespace using Android Keystore. SQLCipher projects, checkpoints, backups, and encrypted API keys remain on the device.

Native Direct sends provider requests from Android to the selected AI provider. A backend origin is not required for the local project workspace or Native Direct generation.

## Server Gateway Status

Server Gateway is unavailable in this account-free build. The server middleware rejects requests until a secure device-key challenge/registration verifier is implemented. A device UID by itself is not authentication. The saved Gateway preference may remain stored, but Local Mode always uses Native Direct and does not upload API keys or project data to the server.

## Local Verification Commands (Run with JDK 21 + Android SDK Configured)

1. Sync web build assets into Android:
   ```bash
   npm run build
   npx cap sync android
   ```
2. Validate Gradle wrapper & configuration:
   ```bash
   cd android
   ./gradlew --version
   ./gradlew projects tasks --all
   ```
3. Verify resource merging, Kotlin/Java compilation, and JVM unit tests (without packaging a release APK):
   ```bash
   cd android
   ./gradlew processDebugResources compileDebugKotlin testDebugUnitTest
   ```
4. Run instrumented tests on a connected device/emulator:
   ```bash
   cd android
   ./gradlew connectedDebugAndroidTest
   ```
