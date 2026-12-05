package com.cinematicaistudio.novelengine.plugins

import android.content.Intent
import android.net.Uri
import android.os.Build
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
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject

/**
 * Optional GitHub-release updater. It is deliberately isolated from LocalSessionContext,
 * SQLCipher, and the Native Direct AI transport; network or API failures never affect startup.
 */
@CapacitorPlugin(name = "AppUpdater")
class AppUpdaterPlugin : Plugin() {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
  private val client = OkHttpClient.Builder()
    .connectTimeout(10, TimeUnit.SECONDS)
    .readTimeout(30, TimeUnit.SECONDS)
    .followRedirects(true)
    .build()

  override fun handleOnDestroy() {
    scope.cancel()
    super.handleOnDestroy()
  }

  private data class ReleaseInfo(
    val buildRun: Long,
    val commitSha: String,
    val assetUrl: String,
  )

  private fun fetchRelease(): ReleaseInfo {
    val request = Request.Builder()
      .url(RELEASE_API)
      .header("Accept", "application/vnd.github+json")
      .header("X-GitHub-Api-Version", "2022-11-28")
      .header("User-Agent", "Chicken-Android-Updater")
      .get()
      .build()

    client.newCall(request).execute().use { response ->
      if (!response.isSuccessful) throw IOException("GitHub release check unavailable (${response.code}).")
      val release = JSONObject(response.body?.string() ?: throw IOException("Empty GitHub release response."))
      if (release.optString("tag_name") != RELEASE_TAG) throw IOException("Unexpected updater release tag.")
      val metadata = release.optString("body") + "\n" + release.optString("name")
      val runMatch = BUILD_RUN_REGEX.find(metadata)
        ?: throw IOException("Release build metadata is missing.")
      val shaMatch = COMMIT_SHA_REGEX.find(metadata)
        ?: throw IOException("Release commit metadata is missing.")
      val assets = release.optJSONArray("assets") ?: throw IOException("Release APK is missing.")
      val apk = (0 until assets.length())
        .mapNotNull { assets.optJSONObject(it) }
        .firstOrNull { it.optString("name") == APK_NAME }
        ?: throw IOException("Release APK is missing.")
      val assetUrl = apk.optString("browser_download_url")
      if (!assetUrl.startsWith("https://github.com/") && !assetUrl.startsWith("https://release-assets.githubusercontent.com/")) {
        throw IOException("Release APK URL is not trusted.")
      }
      return ReleaseInfo(runMatch.groupValues[1].toLong(), shaMatch.groupValues[1], assetUrl)
    }
  }

  @PluginMethod
  fun checkForUpdate(call: PluginCall) {
    scope.launch {
      try {
        val release = fetchRelease()
        val currentRun = BuildConfig.BUILD_RUN_NUMBER.toLongOrNull() ?: 0L
        val currentSha = BuildConfig.BUILD_COMMIT_SHA
        call.resolve(
          JSObject()
            .put("available", release.buildRun > currentRun)
            .put("currentBuildRun", currentRun)
            .put("currentCommitSha", currentSha)
            .put("latestBuildRun", release.buildRun)
            .put("latestCommitSha", release.commitSha)
        )
      } catch (error: Exception) {
        call.reject(error.message ?: "Update check unavailable.", "UPDATE_CHECK_FAILED")
      }
    }
  }

  @PluginMethod
  fun installUpdate(call: PluginCall) {
    scope.launch {
      var temporaryFile: File? = null
      try {
        val release = fetchRelease()
        val currentRun = BuildConfig.BUILD_RUN_NUMBER.toLongOrNull() ?: 0L
        if (release.buildRun <= currentRun) throw IOException("လက်ရှိအသုံးပြုနေသော Version သည် နောက်ဆုံးဖြစ်သည်။")

        val updateDirectory = File(context.cacheDir, "updater").apply { mkdirs() }
        val apkFile = File(updateDirectory, APK_NAME)
        val downloadFile = File(updateDirectory, "$APK_NAME.download")
        temporaryFile = downloadFile
        val request = Request.Builder()
          .url(release.assetUrl)
          .header("Accept", "application/octet-stream")
          .header("User-Agent", "Chicken-Android-Updater")
          .get()
          .build()

        client.newCall(request).execute().use { response ->
          if (!response.isSuccessful) throw IOException("APK download failed (${response.code}).")
          val body = response.body ?: throw IOException("APK download was empty.")
          val total = body.contentLength()
          var received = 0L
          body.byteStream().use { input ->
            FileOutputStream(downloadFile).use { output ->
              val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
              while (true) {
                val count = input.read(buffer)
                if (count < 0) break
                output.write(buffer, 0, count)
                received += count
                val percent = if (total > 0L) ((received * 100L) / total).toInt() else -1
                notifyListeners(
                  "downloadProgress",
                  JSObject()
                    .put("receivedBytes", received)
                    .put("totalBytes", total)
                    .put("progress", percent)
                )
              }
              output.flush()
            }
          }
        }

        if (!downloadFile.renameTo(apkFile)) {
          downloadFile.copyTo(apkFile, overwrite = true)
          downloadFile.delete()
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !context.packageManager.canRequestPackageInstalls()) {
          val settingsIntent = Intent(
            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
            Uri.parse("package:${context.packageName}")
          ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          activity.runOnUiThread { activity.startActivity(settingsIntent) }
          throw IOException("APK တင်ရန် Android Settings တွင် Allow from this source ကို ဖွင့်ပြီး Update ကို ထပ်နှိပ်ပါ။")
        }

        val apkUri = FileProvider.getUriForFile(
          context,
          "${context.packageName}.fileprovider",
          apkFile
        )
        val installerIntent = Intent(Intent.ACTION_VIEW).apply {
          setDataAndType(apkUri, APK_MIME_TYPE)
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        activity.runOnUiThread { activity.startActivity(installerIntent) }
        call.resolve(JSObject().put("started", true))
      } catch (error: Exception) {
        temporaryFile?.delete()
        call.reject(error.message ?: "Update installation failed.", "UPDATE_INSTALL_FAILED")
      }
    }
  }

  companion object {
    private const val RELEASE_API = "https://api.github.com/repos/cxitzawwai10-dotcom/Chicken/releases/tags/latest-debug"
    private const val RELEASE_TAG = "latest-debug"
    private const val APK_NAME = "app-debug.apk"
    private const val APK_MIME_TYPE = "application/vnd.android.package-archive"
    private val BUILD_RUN_REGEX = Regex("Build(?:\\s+run)?(?:\\s+number)?\\s*#?\\s*:?\\s*(\\d+)", RegexOption.IGNORE_CASE)
    private val COMMIT_SHA_REGEX = Regex("Commit(?:\\s+SHA)?\\s*:?\\s*([0-9a-f]{7,40})", RegexOption.IGNORE_CASE)
  }
}
