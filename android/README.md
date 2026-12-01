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
- **Authentication:** Firebase Authentication preserved (`@capacitor-firebase/authentication` `8.6.0` with `skipNativeAuth: true` in `capacitor.config.ts`). `google-services.json` is optional and applied conditionally in `android/app/build.gradle` only when present.
- **Native Direct by default:** SQLCipher (`net.zetetic:sqlcipher-android:4.20.0`), AndroidX DataStore (`1.1.1`), Android Keystore, and OkHttp (`5.5.1`) keep API keys device-local and send AI requests directly to providers. **Optional Server Gateway:** when explicitly enabled in API Manager, API keys are stored in the backend encrypted vault and AI generation is routed through the Chicken backend; this requires a configured backend origin and `BYOK_MASTER_KEY`.

## Backend Origin Required for Standalone APK

The APK bundles the frontend on a local Capacitor origin. Before building a device APK, set `VITE_API_BASE_URL` to the deployed Chicken backend HTTPS origin (or provide `APP_URL` at build time). For GitHub Actions APK artifacts, configure the repository Actions variable `VITE_API_BASE_URL` or `APP_URL` (a repository secret named `APP_URL` is also accepted). The Vite build embeds this origin and `apiFetch` uses it for authenticated `/api/*` requests. The backend allowlists Capacitor localhost origins and `APP_URL`; add any extra web origins to `CORS_ALLOWED_ORIGINS`. Without it, Firebase sign-in may work but backend-backed project/account APIs and optional Server Gateway requests cannot reach the hosted server. Native Direct provider generation remains device-to-provider, but project persistence and account services still require the backend.

When Server Gateway is ON, API Manager reads/writes keys in the backend encrypted vault. Android-local Keystore keys are a separate store and are not copied automatically; add the key while Gateway is ON to make it available to the server. When OFF, API Manager uses the Android-local Keystore vault and Native Direct transport.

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
