package com.cinematicaistudio.novelengine.plugins

import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.StatFs
import android.provider.Settings
import androidx.core.content.FileProvider
import com.cinematicaistudio.novelengine.BuildConfig
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.URL
import java.security.KeyFactory
import java.security.MessageDigest
import java.security.Signature
import java.security.spec.X509EncodedKeySpec
import org.bouncycastle.jce.provider.BouncyCastleProvider
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import org.json.JSONObject

/** Optional signed updater, isolated from LocalSessionContext, SQLCipher and NativeAiHttp. */
@CapacitorPlugin(name = "AppUpdater")
class AppUpdaterPlugin : Plugin() {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
  private val client = OkHttpClient.Builder().connectTimeout(12, TimeUnit.SECONDS).readTimeout(45, TimeUnit.SECONDS).followRedirects(false).followSslRedirects(false).build()

  private data class VerifiedManifest(val payload: JSONObject, val apkUrl: String, val sha256: String, val sizeBytes: Long, val buildRun: Long, val versionCode: Long, val versionName: String, val packageName: String, val signingCertSha256: String)
  private data class InstalledAppVersion(val versionName: String, val versionCode: Long) {
    fun toJSObject(): JSObject = JSObject().put("versionName", versionName).put("versionCode", versionCode)
  }

  override fun load() { super.load(); cleanupAfterSuccessfulUpgrade() }
  override fun handleOnResume() {
    super.handleOnResume(); cleanupAfterSuccessfulUpgrade()
    val granted = Build.VERSION.SDK_INT < Build.VERSION_CODES.O || context.packageManager.canRequestPackageInstalls()
    notifyListeners("installPermissionChanged", JSObject().put("granted", granted).put("requiresConfirmation", true))
  }
  override fun handleOnDestroy() { UpdateDownloadForegroundService.cancelRequested = true; scope.cancel(); super.handleOnDestroy() }

  private fun installedAppVersion(): InstalledAppVersion {
    val info = context.packageManager.getPackageInfo(context.packageName, 0)
    val versionCode = if (Build.VERSION.SDK_INT >= P) info.longVersionCode else {
      @Suppress("DEPRECATION")
      info.versionCode.toLong()
    }
    return InstalledAppVersion(info.versionName.orEmpty(), versionCode)
  }

  @PluginMethod fun getInstalledVersion(call: PluginCall) {
    try { call.resolve(installedAppVersion().toJSObject()) }
    catch (error: Exception) { call.reject(error.message ?: "Installed Android version unavailable.", "INSTALLED_VERSION_UNAVAILABLE") }
  }

  private fun trustedUrl(raw: String, allowObjects: Boolean = true): Boolean = try {
    val url = URL(raw); url.protocol == "https" && (url.port == -1 || url.port == 443) && (url.host.equals("github.com", true) || (allowObjects && (url.host.equals("objects.githubusercontent.com", true) || url.host.equals("release-assets.githubusercontent.com", true))))
  } catch (_: Exception) { false }

  private fun executeTrusted(rawUrl: String): Response {
    var current = rawUrl
    repeat(MAX_REDIRECTS + 1) { hop ->
      if (!trustedUrl(current)) throw IOException("Updater URL host is not trusted.")
      val request = Request.Builder().url(current).header("User-Agent", "Chicken-Android-Updater").header("Accept", "application/octet-stream").get().build()
      val response = client.newCall(request).execute()
      if (response.code in 300..399) {
        val location = response.header("Location") ?: run { response.close(); throw IOException("Missing redirect location.") }
        val next = URL(URL(current), location).toString(); response.close()
        if (hop >= MAX_REDIRECTS || !trustedUrl(next)) throw IOException("Updater redirect host is not trusted.")
        current = next
      } else { if (!response.isSuccessful) { val code = response.code; response.close(); throw IOException("Update request failed ($code).") }; return response }
    }
    throw IOException("Too many updater redirects.")
  }

  private fun verifyManifest(): VerifiedManifest {
    if (BuildConfig.UPDATER_ED25519_PUBLIC_KEY.isBlank()) throw IOException("Signed updater is not enabled in this build.")
    val envelope = executeTrusted(MANIFEST_URL).use { JSONObject(it.body?.string() ?: throw IOException("Empty update manifest.")) }
    val payloadText = envelope.optString("payload"); val keyId = envelope.optString("keyId"); val signatureText = envelope.optString("signature")
    if (keyId != TRUSTED_KEY_ID || payloadText.isBlank() || signatureText.isBlank()) throw IOException("Update manifest key registry validation failed.")
    val trustedKeys = mapOf(TRUSTED_KEY_ID to BuildConfig.UPDATER_ED25519_PUBLIC_KEY)
    val encodedKey = trustedKeys[keyId]?.takeIf { it.isNotBlank() } ?: throw IOException("Unknown updater signing key ID.")
    val provider = BouncyCastleProvider()
    val publicKeyBytes = android.util.Base64.decode(encodedKey, android.util.Base64.DEFAULT)
    val publicKey = KeyFactory.getInstance("Ed25519", provider).generatePublic(X509EncodedKeySpec(publicKeyBytes))
    val verifier = Signature.getInstance("Ed25519", provider); verifier.initVerify(publicKey); verifier.update(payloadText.toByteArray(Charsets.UTF_8))
    if (!verifier.verify(android.util.Base64.decode(signatureText, android.util.Base64.DEFAULT))) throw IOException("Update manifest signature is invalid.")
    val payload = JSONObject(payloadText)
    if (envelope.optLong("versionCode", -1L) != payload.optLong("versionCode", -2L) ||
      envelope.optString("versionName") != payload.optString("versionName") ||
      envelope.optString("apkUrl") != payload.optString("apkUrl") ||
      envelope.optString("sha256") != payload.optString("sha256") ||
      envelope.optString("releaseNotes") != payload.optString("releaseNotes")) throw IOException("Signed manifest fields do not match the signed payload.")
    val versionCode = payload.optLong("versionCode", -1L); val run = payload.optLong("buildRun", canonicalBuildRunFromVersionCode(versionCode)); val url = payload.optString("apkUrl")
    val digest = payload.optString("sha256").lowercase(); val size = payload.optLong("sizeBytes", -1L)
    val packageName = payload.optString("packageName"); val cert = payload.optString("signingCertSha256").lowercase()
    if (run <= 0L || versionCode <= 0L || url != "$APK_URL_PREFIX$APK_ASSET_NAME" || !trustedUrl(url, false) || !digest.matches(Regex("[0-9a-f]{64}")) || size <= 0L || packageName != BuildConfig.APPLICATION_ID || cert.isBlank()) throw IOException("Update manifest identity or asset validation failed.")
    val installedCert = installedSigningCertificateSha256()
    if (cert != installedCert || (BuildConfig.SIGNING_CERT_SHA256.isNotBlank() && cert != BuildConfig.SIGNING_CERT_SHA256.lowercase())) throw IOException("Update signing certificate does not match this installation.")
    return VerifiedManifest(payload, url, digest, size, run, versionCode, payload.optString("versionName"), packageName, cert)
  }

  private fun installedSigningCertificateSha256(): String {
    val info = if (Build.VERSION.SDK_INT >= P) context.packageManager.getPackageInfo(context.packageName, PackageManager.GET_SIGNING_CERTIFICATES) else { @Suppress("DEPRECATION") context.packageManager.getPackageInfo(context.packageName, PackageManager.GET_SIGNATURES) }
    val signatures = if (Build.VERSION.SDK_INT >= P) info.signingInfo?.apkContentsSigners else { @Suppress("DEPRECATION") info.signatures }
    val cert = signatures?.firstOrNull()?.toByteArray() ?: throw IOException("Installed app certificate unavailable.")
    return sha256(cert)
  }
  private fun sha256(bytes: ByteArray): String = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
  private fun verifiedDirectory(): File = File(context.cacheDir, "updater/verified").apply { mkdirs() }
  private fun requireStorage(size: Long) {
    val free = StatFs(context.cacheDir.absolutePath).availableBytes; val required = maxOf(MIN_FREE_BYTES, size * 2L)
    if (free < required) throw IOException("Update download အတွက် အနည်းဆုံး ${required / (1024 * 1024)} MB နေရာလွတ် လိုအပ်ပါသည်။")
  }

  private fun readHighestSeenRun(prefs: android.content.SharedPreferences, installedVersionCode: Long): Long {
    val baseline = installedBaselineRun(installedVersionCode)
    val stored = prefs.getLong(HIGHEST_RUN, baseline)
    val normalized = normalizeHighestSeenRun(stored, installedVersionCode)
    if (stored != normalized) prefs.edit().putLong(HIGHEST_RUN, normalized).apply()
    return normalized
  }

  @PluginMethod fun checkForUpdate(call: PluginCall) { scope.launch {
    try {
      val force = call.getBoolean("force", false) ?: false; val prefs = context.getSharedPreferences(PREFS, 0); val now = System.currentTimeMillis()
      val installed = installedAppVersion()
      val cached = prefs.getString(CHECK_RESULT, null)
      if (!force && cached != null && now - prefs.getLong(CHECK_AT, 0L) < CACHE_MILLIS) {
        val cachedResult = JSObject(cached)
        if (cachedResult.optString("currentVersionName") == installed.versionName && cachedResult.optLong("currentVersionCode", -1L) == installed.versionCode && cachedResult.optLong("currentBuildRun", -1L) == installedBaselineRun(installed.versionCode)) {
          call.resolve(cachedResult); return@launch
        }
      }
      if (BuildConfig.UPDATER_ED25519_PUBLIC_KEY.isBlank()) {
        val currentRun = installedBaselineRun(installed.versionCode)
        val disabled = JSObject().put("available", false).put("updaterConfigured", false).put("currentBuildRun", currentRun).put("currentCommitSha", BuildConfig.BUILD_COMMIT_SHA).put("currentVersionName", installed.versionName).put("currentVersionCode", installed.versionCode).put("latestBuildRun", currentRun).put("latestCommitSha", BuildConfig.BUILD_COMMIT_SHA).put("latestVersionName", installed.versionName).put("latestVersionCode", installed.versionCode).put("sizeBytes", 0L).put("downloaded", false)
        prefs.edit().putLong(CHECK_AT, now).putString(CHECK_RESULT, disabled.toString()).apply(); call.resolve(disabled); return@launch
      }
      val update = verifyManifest()
      val available = shouldOfferUpdate(update.versionName, update.versionCode, installed.versionName, installed.versionCode)
      val highestSeen = readHighestSeenRun(prefs, installed.versionCode)
      if (available && !isBuildRunAllowed(update.buildRun, highestSeen)) throw IOException("Update rejected by monotonic anti-replay guard.")
      if (available) prefs.edit().putLong(HIGHEST_RUN, maxOf(highestSeen, update.buildRun)).apply()
      val result = JSObject().put("available", available).put("updaterConfigured", true).put("currentBuildRun", installedBaselineRun(installed.versionCode)).put("currentCommitSha", BuildConfig.BUILD_COMMIT_SHA).put("currentVersionName", installed.versionName).put("currentVersionCode", installed.versionCode).put("latestBuildRun", update.buildRun).put("latestCommitSha", update.payload.optString("commitSha")).put("latestVersionName", update.versionName).put("latestVersionCode", update.versionCode).put("sizeBytes", update.sizeBytes).put("downloaded", File(verifiedDirectory(), APK_FILE).exists())
      prefs.edit().putLong(CHECK_AT, now).putString(CHECK_RESULT, result.toString()).apply(); call.resolve(result)
    } catch (error: Exception) { call.reject(error.message ?: "Update check unavailable.", "UPDATE_CHECK_FAILED") }
  } }

  @PluginMethod fun downloadUpdate(call: PluginCall) { scope.launch {
    val temp = File(verifiedDirectory(), "$APK_FILE.part")
    try {
      val update = verifyManifest()
      val installed = installedAppVersion()
      if (!shouldOfferUpdate(update.versionName, update.versionCode, installed.versionName, installed.versionCode)) throw IOException("လက်ရှိအသုံးပြုနေသော Version သည် နောက်ဆုံးဖြစ်သည်။")
      val prefs = context.getSharedPreferences(PREFS, 0)
      val highestSeen = readHighestSeenRun(prefs, installed.versionCode)
      if (!isBuildRunAllowed(update.buildRun, highestSeen)) throw IOException("Update rejected by monotonic anti-replay guard.")
      prefs.edit().putLong(HIGHEST_RUN, maxOf(highestSeen, update.buildRun)).apply()
      requireStorage(update.sizeBytes); UpdateDownloadForegroundService.cancelRequested = false
      val service = Intent(context, UpdateDownloadForegroundService::class.java)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(service) else context.startService(service)
      val digest = MessageDigest.getInstance("SHA-256")
      executeTrusted(update.apkUrl).use { response ->
        val body = response.body ?: throw IOException("APK download body is empty.")
        if (body.contentLength() > 0L && body.contentLength() != update.sizeBytes) throw IOException("APK size does not match the signed manifest.")
        var received = 0L
        body.byteStream().use { input -> FileOutputStream(temp).use { output ->
          val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
          while (true) {
            if (UpdateDownloadForegroundService.cancelRequested) throw IOException("DOWNLOAD_CANCELED")
            val count = input.read(buffer); if (count < 0) break
            output.write(buffer, 0, count); digest.update(buffer, 0, count); received += count
            val progress = ((received * 100L) / update.sizeBytes).toInt().coerceIn(0, 100)
            UpdateDownloadForegroundService.update(context, progress)
            notifyListeners("downloadProgress", JSObject().put("receivedBytes", received).put("totalBytes", update.sizeBytes).put("progress", progress))
          }; output.fd.sync()
        } }
      }
      if (temp.length() != update.sizeBytes || digest.digest().joinToString("") { "%02x".format(it) } != update.sha256) throw IOException("APK SHA-256 verification failed.")
      val apkInfo = if (Build.VERSION.SDK_INT >= P) context.packageManager.getPackageArchiveInfo(temp.absolutePath, PackageManager.GET_SIGNING_CERTIFICATES) else { @Suppress("DEPRECATION") context.packageManager.getPackageArchiveInfo(temp.absolutePath, PackageManager.GET_SIGNATURES) } ?: throw IOException("Downloaded file is not a valid Android APK.")
      apkInfo.applicationInfo?.sourceDir = temp.absolutePath; apkInfo.applicationInfo?.publicSourceDir = temp.absolutePath
      if (apkInfo.packageName != update.packageName) throw IOException("APK package ID mismatch.")
      val apkSignatures = if (Build.VERSION.SDK_INT >= P) apkInfo.signingInfo?.apkContentsSigners else { @Suppress("DEPRECATION") apkInfo.signatures }
      val apkCert = apkSignatures?.firstOrNull()?.toByteArray() ?: throw IOException("APK signing certificate unavailable.")
      if (sha256(apkCert) != update.signingCertSha256) throw IOException("APK signing certificate verification failed.")
      val verified = File(verifiedDirectory(), APK_FILE); if (verified.exists()) verified.delete()
      if (!temp.renameTo(verified)) throw IOException("Could not finalize verified APK cache.")
      context.getSharedPreferences(PREFS, 0).edit().putLong(PENDING_RUN, update.buildRun).putString(PENDING_CERT, update.signingCertSha256).apply()
      UpdateDownloadForegroundService.stop(context); notifyListeners("downloadComplete", JSObject().put("ready", true).put("buildRun", update.buildRun))
      call.resolve(JSObject().put("downloaded", true).put("buildRun", update.buildRun))
    } catch (error: Exception) {
      temp.delete(); UpdateDownloadForegroundService.stop(context)
      if (error.message == "DOWNLOAD_CANCELED") { notifyListeners("downloadCanceled", JSObject().put("canceled", true)); call.resolve(JSObject().put("canceled", true)) }
      else call.reject(error.message ?: "Update download failed.", "UPDATE_DOWNLOAD_FAILED")
    }
  } }

  @PluginMethod fun cancelDownload(call: PluginCall) { UpdateDownloadForegroundService.cancelRequested = true; call.resolve(JSObject().put("canceled", true)) }

  @PluginMethod fun installUpdate(call: PluginCall) { try {
    val apk = File(verifiedDirectory(), APK_FILE); if (!apk.exists()) throw IOException("အတည်ပြုပြီးသော Update မရှိသေးပါ။ Download ကို အရင်လုပ်ပါ။")
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !context.packageManager.canRequestPackageInstalls()) {
      val settings = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      activity.startActivity(settings); call.resolve(JSObject().put("started", false).put("permissionRequired", true)); return
    }
    val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", apk)
    val intent = Intent(Intent.ACTION_VIEW).apply { setDataAndType(uri, APK_MIME_TYPE); addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK) }
    activity.startActivity(intent); call.resolve(JSObject().put("started", true))
  } catch (error: Exception) { call.reject(error.message ?: "Update installation failed.", "UPDATE_INSTALL_FAILED") } }

  private fun cleanupAfterSuccessfulUpgrade() { try {
    val prefs = context.getSharedPreferences(PREFS, 0); val pendingRun = prefs.getLong(PENDING_RUN, -1L); val pendingCert = prefs.getString(PENDING_CERT, null)
    val currentRun = installedAppVersion().versionCode
    if (pendingRun > 0 && currentRun >= pendingRun && pendingCert == installedSigningCertificateSha256()) { File(verifiedDirectory(), APK_FILE).delete(); prefs.edit().remove(PENDING_RUN).remove(PENDING_CERT).apply() }
  } catch (_: Exception) { /* Best-effort cleanup must not affect app startup. */ } }

  companion object {
    private const val P = Build.VERSION_CODES.P
    private const val TRUSTED_KEY_ID = "chicken-ed25519-v1"
    private const val MANIFEST_URL = "https://github.com/cxitzawwai10-dotcom/Chicken/releases/download/latest/latest.json"
    private const val APK_URL_PREFIX = "https://github.com/cxitzawwai10-dotcom/Chicken/releases/download/latest/"
    private const val APK_ASSET_NAME = "app-release.apk"
    private const val APK_FILE = "app-update.apk"; private const val APK_MIME_TYPE = "application/vnd.android.package-archive"
    private const val PREFS = "chicken_signed_updater"; private const val CHECK_AT = "check_at"; private const val CHECK_RESULT = "check_result"
    private const val HIGHEST_RUN = "highest_seen_run"; private const val PENDING_RUN = "pending_install_run"; private const val PENDING_CERT = "pending_install_cert"
    private const val CACHE_MILLIS = 24L * 60L * 60L * 1000L; private const val MIN_FREE_BYTES = 200L * 1024L * 1024L; private const val MAX_REDIRECTS = 5
  }
}
