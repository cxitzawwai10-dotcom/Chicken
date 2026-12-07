# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# If your project uses WebView with JS, uncomment the following
# and specify the fully qualified class name to the JavaScript interface
# class:
#-keepclassmembers class fqcn.of.javascript.interface.for.webview {
#   public *;
#}

# Uncomment this to preserve the line number information for
# debugging stack traces.
#-keepattributes SourceFile,LineNumberTable

# If you keep the line number information, uncomment this to
# hide the original source file name.
#-renamesourcefileattribute SourceFile

# Preserve Capacitor Bridge plugins and @PluginMethod reflection entrypoints
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keepclassmembers class * extends com.getcapacitor.Plugin {
    @com.getcapacitor.PluginMethod <methods>;
}
-keep class com.cinematicaistudio.novelengine.plugins.** { *; }
-keep class com.cinematicaistudio.novelengine.security.** { *; }
-keep class com.cinematicaistudio.novelengine.storage.** { *; }

# Preserve SQLCipher Android native JNI bindings
-keep class net.zetetic.** { *; }
-keepclassmembers class net.zetetic.** { *; }

# Suppress optional OkHttp Conscrypt / BouncyCastle compile warnings under R8
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**
