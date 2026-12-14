package com.cinematicaistudio.novelengine.plugins

import com.cinematicaistudio.novelengine.security.ActiveSessionOwnerHolder
import com.cinematicaistudio.novelengine.security.SsrfGuard
import java.io.BufferedReader
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStreamReader
import java.util.Collections
import java.util.concurrent.ConcurrentHashMap
import okhttp3.Call
import okhttp3.Headers
import okhttp3.ResponseBody
import org.json.JSONArray
import org.json.JSONObject

/**
 * Pure JVM-testable validation, model discovery, secret scrubbing, and HTTP policy
 * helpers backing NativeKeyVaultPlugin, NativeAiHttpPlugin, and NativeStoragePlugin.
 */
object NativeKeyVaultPolicy {
  val SUPPORTED_PROVIDERS = setOf("OpenAI", "Gemini", "Claude", "Custom")
  private val CONTROL_CHAR_REGEX = Regex("[\\u0000-\\u001F\\u007F]")
  private val WHITESPACE_REGEX = Regex("\\s")
  private val MULTI_SPACE_REGEX = Regex("\\s+")

  private val SECRET_PATTERN_REGEXES = listOf(
    Regex("sk-ant-[A-Za-z0-9_-]{8,}"),
    Regex("sk-proj-[A-Za-z0-9_-]{8,}"),
    Regex("sk-[A-Za-z0-9_-]{10,}"),
    Regex("AIza[0-9A-Za-z_-]{12,}"),
    Regex("(?i)(Bearer\\s+)[A-Za-z0-9._\\-+/=]{8,}"),
    Regex("(?i)((?:x-api-key|x-goog-api-key|api-key|api_key|apiKey|x-auth-token|x-secret-key)\\s*[:=]\\s*)[^\\s,;}\"']+"),
    Regex("(?i)([?&](?:key|api_key|apikey|token|access_token|secret)=)[^&#\\s]+")
  )

  fun requireSupportedProvider(provider: String?): String {
    val clean = provider?.trim().orEmpty()
    if (!SUPPORTED_PROVIDERS.contains(clean)) {
      throw IllegalArgumentException(
        "Unsupported AI provider \"$clean\". Expected OpenAI, Gemini, Claude, or Custom."
      )
    }
    return clean
  }

  fun validateRawSecret(rawSecret: String?): String {
    val trimmed = rawSecret?.trim().orEmpty()
    if (trimmed.isEmpty()) {
      throw IllegalArgumentException("API Key cannot be empty.")
    }
    if (trimmed.length < 4 || trimmed.length > 2048) {
      throw IllegalArgumentException("API Key must be between 4 and 2048 characters.")
    }
    if (CONTROL_CHAR_REGEX.containsMatchIn(trimmed) || WHITESPACE_REGEX.containsMatchIn(trimmed)) {
      throw IllegalArgumentException(
        "API Key must not contain spaces, line breaks, or control characters."
      )
    }
    return trimmed
  }

  fun validateKeyLabel(rawLabel: String?, provider: String): String {
    val cleaned = rawLabel?.trim()?.replace(MULTI_SPACE_REGEX, " ").orEmpty()
    if (CONTROL_CHAR_REGEX.containsMatchIn(cleaned)) {
      throw IllegalArgumentException("Key label contains invalid control characters.")
    }
    if (cleaned.length > 80) {
      throw IllegalArgumentException("Key label must be 80 characters or fewer.")
    }
    return cleaned.ifEmpty { "$provider Key" }
  }

  fun validateOptionalProviderLabel(rawProviderLabel: String?, provider: String): String? {
    if (provider != "Custom") return null
    val cleaned = rawProviderLabel?.trim()?.replace(MULTI_SPACE_REGEX, " ").orEmpty()
    if (cleaned.isEmpty()) return null
    if (CONTROL_CHAR_REGEX.containsMatchIn(cleaned)) {
      throw IllegalArgumentException("Provider label contains invalid control characters.")
    }
    if (cleaned.length > 80) {
      throw IllegalArgumentException("Provider label must be 80 characters or fewer.")
    }
    return cleaned
  }

  fun maskApiKey(rawSecret: String): String {
    val clean = rawSecret.trim()
    if (clean.length < 8) {
      return "••••••••"
    }
    val prefix = if (clean.length >= 10) clean.take(4) else ""
    val suffix = clean.takeLast(4)
    return "$prefix••••$suffix"
  }

  fun scrubSecretPatterns(
    message: String?,
    extraSecrets: Collection<String> = emptyList()
  ): String {
    var safe = SsrfGuard.scrubSecrets(message, extraSecrets)
    for (pattern in SECRET_PATTERN_REGEXES) {
      safe = pattern.replace(safe) { match ->
        if (match.groupValues.size > 1 && match.groupValues[1].isNotEmpty()) {
          "${match.groupValues[1]}[REDACTED]"
        } else {
          "[REDACTED]"
        }
      }
    }
    return safe
  }
}

object NativeModelCatalog {
  data class CuratedModel(
    val provider: String,
    val modelId: String,
    val displayName: String,
    val isDefault: Boolean = false
  ) {
    fun toJson(): JSONObject = JSONObject().apply {
      put("provider", provider)
      put("modelId", modelId)
      put("displayName", displayName)
      if (isDefault) put("isDefault", true)
    }
  }

  private val RETIRED_OR_DEPRECATED = setOf(
    "o4-mini",
    "gpt-4.1",
    "gpt-4.1-mini",
    "gpt-4.1-nano",
    "gpt-4.1-2025-04-14",
    "gpt-4.1-mini-2025-04-14",
    "gpt-4o",
    "gpt-4o-mini",
    "gpt-4o-2024-05-13",
    "gpt-4o-2024-08-06",
    "gpt-4o-2024-11-20",
    "gpt-4o-mini-2024-07-18",
    "gemini-pro",
    "gemini-1.0-pro",
    "gemini-1.5-flash",
    "gemini-1.5-pro",
    "gemini-2.0-flash",
    "gemini-2.0-flash-lite",
    "gemini-2.0-pro",
    "gemini-2.0-flash-thinking",
    "claude-sonnet-4-20250514",
    "claude-opus-4-20250514",
    "claude-3-7-sonnet-20250219",
    "claude-3-5-haiku-20241022",
    "claude-3-5-sonnet-20241022",
    "claude-3-5-sonnet-20240620",
    "claude-3-opus-20240229",
    "claude-3-sonnet-20240229",
    "claude-3-haiku-20240307"
  )

  const val GEMINI_ONLY_MODEL_ID = "gemini-4-hydrogen"

  private val CURATED_BY_PROVIDER: Map<String, List<CuratedModel>> = mapOf(
    "OpenAI" to listOf(
      CuratedModel("OpenAI", "gpt-6.2-sol", "GPT-6.2 Sol", isDefault = true),
      CuratedModel("OpenAI", "gpt-6.2-astra", "GPT-6.2 Astra"),
      CuratedModel("OpenAI", "gpt-6.1-terra", "GPT-6.1 Terra"),
      CuratedModel("OpenAI", "gpt-6-luna", "GPT-6 Luna"),
      CuratedModel("OpenAI", "gpt-5.4", "GPT-5.4")
    ),
    "Gemini" to listOf(
      CuratedModel("Gemini", GEMINI_ONLY_MODEL_ID, "Gemini 4 Hydrogen", isDefault = true)
    ),
    "Claude" to listOf(
      CuratedModel("Claude", "claude-sonnet-5-5", "Claude Sonnet 5.5", isDefault = true),
      CuratedModel("Claude", "claude-opus-5-5", "Claude Opus 5.5"),
      CuratedModel("Claude", "claude-haiku-5-5", "Claude Haiku 5.5"),
      CuratedModel("Claude", "claude-fable-5-2", "Claude Fable 5.2"),
      CuratedModel("Claude", "claude-sonnet-4-6", "Claude Sonnet 4.6"),
      CuratedModel("Claude", "claude-opus-4-6", "Claude Opus 4.6")
    ),
    "Custom" to listOf(
      CuratedModel("Custom", "default-custom-model", "Custom OpenAI-Compatible Model", isDefault = true)
    )
  )

  fun isRetiredOrDeprecatedModelId(modelId: String): Boolean {
    val norm = modelId.trim().lowercase()
    if (RETIRED_OR_DEPRECATED.contains(norm)) return true
    return norm.startsWith("gemini-1.") ||
      norm.startsWith("gemini-2.0") ||
      norm.startsWith("gpt-4o") ||
      norm.startsWith("gpt-4.1") ||
      norm.startsWith("o4-mini") ||
      norm.startsWith("claude-3-") ||
      norm.startsWith("claude-sonnet-4-2025") ||
      norm.startsWith("claude-opus-4-2025")
  }

  private fun isExcludedOpenAiModelId(id: String): Boolean {
    val lower = id.lowercase()
    if (isRetiredOrDeprecatedModelId(lower)) return true
    return lower.contains("embedding") ||
      lower.contains("whisper") ||
      lower.contains("tts") ||
      lower.contains("dall-e") ||
      lower.contains("gpt-image") ||
      lower.contains("moderation") ||
      lower.contains("realtime") ||
      lower.contains("transcribe") ||
      lower.contains("audio") ||
      lower.contains("sora") ||
      lower.contains("search") ||
      lower.startsWith("babbage") ||
      lower.startsWith("davinci") ||
      lower.startsWith("ft:")
  }

  private fun isExcludedGeminiModelId(id: String): Boolean {
    val lower = id.lowercase()
    if (isRetiredOrDeprecatedModelId(lower)) return true
    return lower.contains("embedding") ||
      lower.contains("imagen") ||
      lower.contains("veo") ||
      lower.contains("lyria") ||
      lower.contains("aqa") ||
      lower.contains("tts") ||
      lower.contains("transcribe") ||
      lower.contains("live") ||
      lower.contains("genie") ||
      lower.contains("decision") ||
      lower.contains("omni")
  }

  fun curatedFallbackModelsJson(provider: String): JSONArray {
    val list = CURATED_BY_PROVIDER[provider] ?: emptyList()
    return JSONArray().apply {
      list.forEach { put(it.toJson()) }
    }
  }

  fun buildDiscoveryEndpoint(provider: String, customBaseUrl: String?): String {
    return when (provider) {
      "OpenAI" -> {
        val safeBase = SsrfGuard.validateHttpsBaseUrl(customBaseUrl, required = false) ?: "https://api.openai.com/v1"
        "${safeBase.trimEnd('/')}/models"
      }
      "Gemini" -> "https://generativelanguage.googleapis.com/v1beta/models"
      "Claude" -> "https://api.anthropic.com/v1/models"
      "Custom" -> {
        val safeBase = SsrfGuard.validateHttpsBaseUrl(customBaseUrl, required = true)
          ?: throw IllegalArgumentException("Custom provider requires a valid HTTPS apiBaseUrl.")
        val normalized = safeBase.trimEnd('/').removeSuffix("/chat/completions")
        "$normalized/models"
      }
      else -> throw IllegalArgumentException("Unsupported provider: $provider")
    }
  }

  private fun mergeWithCurated(
    provider: String,
    discovered: List<CuratedModel>
  ): JSONArray {
    val curated = CURATED_BY_PROVIDER[provider] ?: emptyList()
    val byId = LinkedHashMap<String, CuratedModel>()
    for (item in discovered) {
      byId[item.modelId] = item
    }
    for (c in curated) {
      if (!byId.containsKey(c.modelId)) {
        byId[c.modelId] = c
      }
    }
    val defaultId = curated.firstOrNull { it.isDefault }?.modelId ?: curated.firstOrNull()?.modelId
    val curatedOrder = curated.mapIndexed { idx, m -> m.modelId to idx }.toMap()

    val sorted = byId.values
      .map { it.copy(isDefault = it.modelId == defaultId) }
      .sortedWith { a, b ->
        when {
          a.isDefault && !b.isDefault -> -1
          !a.isDefault && b.isDefault -> 1
          else -> {
            val idxA = curatedOrder[a.modelId]
            val idxB = curatedOrder[b.modelId]
            when {
              idxA != null && idxB != null -> idxA - idxB
              idxA != null -> -1
              idxB != null -> 1
              else -> a.modelId.compareTo(b.modelId)
            }
          }
        }
      }

    return JSONArray().apply {
      sorted.forEach { put(it.toJson()) }
    }
  }

  fun parseDiscoveredModels(provider: String, responseBody: String): JSONArray {
    val root = JSONObject(responseBody)
    val curated = CURATED_BY_PROVIDER[provider] ?: emptyList()
    val curatedMap = curated.associateBy { it.modelId }

    return when (provider) {
      "OpenAI" -> {
        val data = root.optJSONArray("data") ?: JSONArray()
        val found = mutableListOf<CuratedModel>()
        for (i in 0 until data.length()) {
          val item = data.optJSONObject(i) ?: continue
          val modelId = item.optString("id", "").trim()
          if (modelId.isEmpty() || isExcludedOpenAiModelId(modelId)) continue
          val likelyChat =
            curatedMap.containsKey(modelId) ||
              modelId.startsWith("gpt-") ||
              Regex("^o\\d").containsMatchIn(modelId) ||
              modelId.startsWith("chatgpt-")
          if (!likelyChat) continue
          val display = curatedMap[modelId]?.displayName ?: formatOpenAiDisplayName(modelId)
          found.add(CuratedModel("OpenAI", modelId, display, curatedMap[modelId]?.isDefault == true))
        }
        if (found.isEmpty()) {
          throw IllegalStateException("OpenAI model discovery returned no compatible chat models.")
        }
        mergeWithCurated("OpenAI", found)
      }
      "Claude" -> {
        val data = root.optJSONArray("data") ?: JSONArray()
        val found = mutableListOf<CuratedModel>()
        for (i in 0 until data.length()) {
          val item = data.optJSONObject(i) ?: continue
          val modelId = item.optString("id", "").trim()
          if (modelId.isEmpty() || isRetiredOrDeprecatedModelId(modelId)) continue
          val display = item.optString("display_name", "").trim()
            .ifEmpty { curatedMap[modelId]?.displayName ?: modelId }
          found.add(CuratedModel("Claude", modelId, display, curatedMap[modelId]?.isDefault == true))
        }
        if (found.isEmpty()) {
          throw IllegalStateException("Anthropic model discovery returned no active Claude models.")
        }
        mergeWithCurated("Claude", found)
      }
      "Gemini" -> {
        val models = root.optJSONArray("models") ?: JSONArray()
        var hasCompatibleModel = false
        for (i in 0 until models.length()) {
          val item = models.optJSONObject(i) ?: continue
          val rawName = item.optString("baseModelId", "").trim()
            .ifEmpty { item.optString("name", "").trim() }
          val modelId = rawName.removePrefix("models/")
          if (modelId.isEmpty() || isExcludedGeminiModelId(modelId)) continue
          val methods = item.optJSONArray("supportedGenerationMethods")
            ?: item.optJSONArray("supportedActions")
          if (methods != null && methods.length() > 0) {
            var supportsGenerate = false
            for (j in 0 until methods.length()) {
              if (methods.optString(j) == "generateContent") {
                supportsGenerate = true
                break
              }
            }
            if (!supportsGenerate) continue
          }
          hasCompatibleModel = true
          break
        }
        if (!hasCompatibleModel) {
          throw IllegalStateException("Gemini model discovery returned no compatible models.")
        }
        curatedFallbackModelsJson("Gemini")
      }
      "Custom" -> {
        val data = root.optJSONArray("data") ?: JSONArray()
        val found = mutableListOf<CuratedModel>()
        for (i in 0 until data.length()) {
          val item = data.optJSONObject(i) ?: continue
          val modelId = item.optString("id", "").trim()
          if (modelId.isEmpty()) continue
          val display = item.optString("display_name", "").trim()
            .ifEmpty { item.optString("name", "").trim() }
            .ifEmpty { "Custom ($modelId)" }
          found.add(CuratedModel("Custom", modelId, display, isDefault = found.isEmpty()))
        }
        if (found.isEmpty()) {
          throw IllegalStateException("Custom provider /models endpoint returned no models.")
        }
        JSONArray().apply { found.forEach { put(it.toJson()) } }
      }
      else -> throw IllegalArgumentException("Unsupported provider: $provider")
    }
  }

  private fun formatOpenAiDisplayName(modelId: String): String {
    if (!modelId.startsWith("gpt-")) return modelId
    val suffix = modelId.removePrefix("gpt-")
    val parts = suffix.split('-').map { part ->
      if (part.isNotEmpty() && part[0].isDigit()) part
      else part.replaceFirstChar { ch -> ch.uppercaseChar() }
    }
    return "GPT-${parts.joinToString(" ")}"
  }
}

object NativeHttpSecurityPolicy {
  const val DEFAULT_ANTHROPIC_VERSION = "2023-06-01"
  const val MAX_REQUEST_BODY_BYTES = 16 * 1024 * 1024
  const val MAX_CALLER_HEADERS = 32
  const val MAX_HEADER_NAME_LENGTH = 128
  const val MAX_HEADER_VALUE_BYTES = 8 * 1024
  const val MAX_TOTAL_HEADER_BYTES = 32 * 1024
  const val MAX_REQUEST_ID_LENGTH = 128
  const val MAX_RESPONSE_BODY_BYTES = 16L * 1024L * 1024L
  private val HEADER_NAME_PATTERN = Regex("^[!#$%&'*+.^_\\x60|~0-9A-Za-z-]+$")
  private val HEADER_VALUE_CONTROL_PATTERN = Regex("[\\u0000-\\u0008\\u000A-\\u001F\\u007F]")
  const val MAX_DISCOVERY_BODY_BYTES = 4L * 1024L * 1024L
  const val DEFAULT_RESPONSE_START_TIMEOUT_MS = 10_000L
  const val DEFAULT_CUSTOM_RESPONSE_START_TIMEOUT_MS = 60_000L
  const val DEFAULT_STANDARD_OVERALL_TIMEOUT_MS = 60_000L
  const val DEFAULT_OVERALL_TIMEOUT_MS = 150_000L

  val DISALLOWED_CALLER_HEADERS = setOf(
    "authorization",
    "proxy-authorization",
    "x-api-key",
    "x-goog-api-key",
    "api-key",
    "x-auth-token",
    "x-secret-key",
    "host",
    "content-length",
    "connection",
    "keep-alive",
    "proxy-connection",
    "transfer-encoding",
    "upgrade",
    "te",
    "trailer",
    "expect",
    "cookie",
    "cookie2"
  )

  val DISALLOWED_RESPONSE_HEADERS = setOf(
    "set-cookie",
    "set-cookie2",
    "authorization",
    "proxy-authorization",
    "x-api-key",
    "x-goog-api-key",
    "api-key",
    "x-auth-token",
    "x-secret-key"
  )

  fun validateRequestMethod(method: String): String {
    if (method != "GET" && method != "POST") {
      throw IllegalArgumentException("Unsupported HTTP method. Expected GET or POST.")
    }
    return method
  }

  fun validateRequestBody(method: String, bodyJson: String?): String? {
    validateRequestMethod(method)
    if (method == "GET") {
      if (!bodyJson.isNullOrEmpty()) {
        throw IllegalArgumentException("GET requests must not include a request body.")
      }
      return null
    }
    val body = bodyJson ?: "{}"
    if (body.toByteArray(Charsets.UTF_8).size > MAX_REQUEST_BODY_BYTES) {
      throw IllegalArgumentException("Native AI request body exceeds the 16 MiB limit.")
    }
    try {
      JSONObject(body)
    } catch (_: Exception) {
      throw IllegalArgumentException("POST request body must be a valid JSON object.")
    }
    return body
  }

  fun validateTimeout(name: String, value: Long, minMs: Long, maxMs: Long): Long {
    if (value !in minMs..maxMs) {
      throw IllegalArgumentException(name + " must be between " + minMs + " and " + maxMs + " milliseconds.")
    }
    return value
  }

  fun sanitizeCallerHeaders(callerHeaders: Map<String, String>): Map<String, String> {
    if (callerHeaders.size > MAX_CALLER_HEADERS) {
      throw IllegalArgumentException("Native AI request contains too many headers.")
    }
    val safe = LinkedHashMap<String, String>()
    val seenNames = HashSet<String>()
    var totalBytes = 0
    for ((rawKey, rawValue) in callerHeaders) {
      val cleanKey = rawKey.trim()
      if (
        cleanKey.isEmpty() ||
        cleanKey != rawKey ||
        cleanKey.length > MAX_HEADER_NAME_LENGTH ||
        !HEADER_NAME_PATTERN.matches(cleanKey)
      ) {
        throw IllegalArgumentException("Native AI request contains an invalid header name.")
      }
      if (HEADER_VALUE_CONTROL_PATTERN.containsMatchIn(rawValue)) {
        throw IllegalArgumentException("Native AI request contains an invalid header value.")
      }
      val valueBytes = rawValue.toByteArray(Charsets.UTF_8).size
      if (valueBytes > MAX_HEADER_VALUE_BYTES) {
        throw IllegalArgumentException("Native AI request header value exceeds the allowed size.")
      }
      totalBytes += cleanKey.toByteArray(Charsets.UTF_8).size + valueBytes
      if (totalBytes > MAX_TOTAL_HEADER_BYTES) {
        throw IllegalArgumentException("Native AI request headers exceed the allowed total size.")
      }
      if (!seenNames.add(cleanKey.lowercase())) {
        throw IllegalArgumentException("Native AI request contains duplicate header names.")
      }
      if (DISALLOWED_CALLER_HEADERS.contains(cleanKey.lowercase())) continue
      safe[cleanKey] = rawValue
    }
    return safe
  }

  fun buildOutboundHeaders(
    provider: String,
    secret: String,
    callerHeaders: Map<String, String>
  ): Map<String, String> {
    val headers = LinkedHashMap(sanitizeCallerHeaders(callerHeaders))
    when (provider) {
      "OpenAI", "Custom" -> {
        headers["Authorization"] = "Bearer $secret"
      }
      "Gemini" -> {
        headers["x-goog-api-key"] = secret
      }
      "Claude" -> {
        headers["x-api-key"] = secret
        if (headers.keys.none { it.equals("anthropic-version", ignoreCase = true) }) {
          headers["anthropic-version"] = DEFAULT_ANTHROPIC_VERSION
        }
      }
      else -> throw IllegalArgumentException("Unsupported AI provider: $provider")
    }
    return headers
  }

  fun sanitizeResponseHeaders(
    headers: Headers,
    secretsToScrub: Collection<String>
  ): Map<String, String> {
    val out = LinkedHashMap<String, String>()
    for (i in 0 until headers.size) {
      val name = headers.name(i)
      val lower = name.lowercase()
      if (DISALLOWED_RESPONSE_HEADERS.contains(lower)) continue
      val value = NativeKeyVaultPolicy.scrubSecretPatterns(headers.value(i), secretsToScrub)
      out[lower] = value
    }
    return out
  }

  fun readBoundedBody(
    body: ResponseBody?,
    maxBytes: Long = MAX_RESPONSE_BODY_BYTES
  ): String {
    if (body == null) return ""
    val declaredLength = body.contentLength()
    if (declaredLength > maxBytes) {
      throw IOException("Provider response exceeded maximum allowed size ($maxBytes bytes).")
    }
    body.byteStream().use { input ->
      val buffer = ByteArray(8192)
      val out = ByteArrayOutputStream()
      var totalRead = 0L
      while (true) {
        val read = input.read(buffer)
        if (read == -1) break
        totalRead += read
        if (totalRead > maxBytes) {
          throw IOException("Provider response exceeded maximum allowed size ($maxBytes bytes).")
        }
        out.write(buffer, 0, read)
      }
      return out.toString(Charsets.UTF_8.name())
    }
  }

  /**
   * Streams an SSE/text ResponseBody line-by-line without buffering the full body in memory.
   * Scrubs secrets from each emitted line, enforces maxBytes, and stops on cancellation.
   */
  fun streamBoundedLines(
    body: ResponseBody?,
    secretsToScrub: Collection<String>,
    maxBytes: Long = MAX_RESPONSE_BODY_BYTES,
    isCancelled: () -> Boolean = { false },
    onLine: (String) -> Unit
  ) {
    if (body == null) return
    val declaredLength = body.contentLength()
    if (declaredLength > maxBytes) {
      throw IOException("Provider response exceeded maximum allowed size ($maxBytes bytes).")
    }
    BufferedReader(InputStreamReader(body.byteStream(), Charsets.UTF_8), 8192).use { reader ->
      var totalBytes = 0L
      while (true) {
        if (isCancelled()) {
          throw IOException("Streaming request cancelled.")
        }
        val line = reader.readLine() ?: break
        totalBytes += line.toByteArray(Charsets.UTF_8).size + 1L
        if (totalBytes > maxBytes) {
          throw IOException("Provider streaming response exceeded maximum allowed size ($maxBytes bytes).")
        }
        val scrubbed = NativeKeyVaultPolicy.scrubSecretPatterns(line, secretsToScrub)
        onLine("$scrubbed\n")
      }
    }
  }
}

/**
 * Thread-safe registry tracking in-flight OkHttp calls by requestId and handling
 * pre-registration cancellations so AbortSignal aborts cleanly without races.
 */
class ActiveHttpCallRegistry {
  private val activeCalls = ConcurrentHashMap<String, Call>()
  private val preCancelledIds = Collections.synchronizedSet(
    object : LinkedHashSet<String>() {}
  )
  private val registrationLock = Any()
  private var closed = false

  fun registerAndCheckPreCancelled(requestId: String, call: Call) {
    synchronized(registrationLock) {
      if (closed) {
        call.cancel()
        throw IOException("Native HTTP call registry is closed.")
      }

      val cleanId = requestId.trim()
      require(cleanId.isNotEmpty()) { "requestId is required." }

      synchronized(preCancelledIds) {
        if (preCancelledIds.remove(cleanId)) {
          call.cancel()
          throw IOException("Request $cleanId was cancelled before dispatch.")
        }
      }

      val existing = activeCalls.putIfAbsent(cleanId, call)
      if (existing != null) {
        call.cancel()
        throw IllegalStateException("Duplicate in-flight requestId: $cleanId")
      }

      // Re-check in case cancel() arrived concurrently right after putIfAbsent.
      val cancelledNow = synchronized(preCancelledIds) { preCancelledIds.remove(cleanId) }
      if (cancelledNow) {
        activeCalls.remove(cleanId, call)
        call.cancel()
        throw IOException("Request $cleanId was cancelled.")
      }
    }
  }

  fun unregister(requestId: String, call: Call? = null) {
    val cleanId = requestId.trim()
    if (cleanId.isEmpty()) return
    if (call != null) {
      activeCalls.remove(cleanId, call)
    } else {
      activeCalls.remove(cleanId)
    }
    synchronized(preCancelledIds) {
      preCancelledIds.remove(cleanId)
    }
  }

  fun cancel(requestId: String): Boolean {
    val cleanId = requestId.trim()
    if (cleanId.isEmpty()) return false
    val active = activeCalls.remove(cleanId)
    if (active != null) {
      active.cancel()
      return true
    }
    synchronized(preCancelledIds) {
      if (preCancelledIds.size >= 256) {
        val it = preCancelledIds.iterator()
        if (it.hasNext()) {
          it.next()
          it.remove()
        }
      }
      preCancelledIds.add(cleanId)
    }
    return false
  }

  fun cancelAll() {
    val snapshot = activeCalls.entries.toList()
    for ((id, call) in snapshot) {
      if (activeCalls.remove(id, call)) {
        call.cancel()
      }
    }
    synchronized(preCancelledIds) {
      preCancelledIds.clear()
    }
  }

  /**
   * Permanently closes this plugin-scoped registry. Registration and close share
   * a lock so a request cannot be registered after teardown has cancelled all calls.
   */
  fun close() {
    synchronized(registrationLock) {
      closed = true
      cancelAll()
    }
  }

  fun activeCount(): Int = activeCalls.size
}

object NativeStorageAuthorizationPolicy {
  fun requireAuthorizedObjectOwner(requestedOwnerUid: String?): String {
    return ActiveSessionOwnerHolder.requireAuthorizedOwner(requestedOwnerUid)
  }

  fun requireAuthorizedPayloadOwner(
    requestedOwnerUid: String?,
    embeddedOwnerUid: String?
  ): String {
    val authorizedUid = ActiveSessionOwnerHolder.requireAuthorizedOwner(requestedOwnerUid)
    val cleanEmbedded = embeddedOwnerUid?.trim().orEmpty()
    if (cleanEmbedded.isNotEmpty() && cleanEmbedded != authorizedUid) {
      throw SecurityException(
        "Payload owner_uid does not match the active authenticated session owner."
      )
    }
    return authorizedUid
  }

  fun requireAuthorizedSessionOwner(
    requestedOwnerUid: String?
  ): ActiveSessionOwnerHolder.SessionSnapshot {
    return ActiveSessionOwnerHolder.requireAuthorizedSession(requestedOwnerUid)
  }

  fun requireAuthorizedSessionPayload(
    requestedOwnerUid: String?,
    embeddedOwnerUid: String?
  ): ActiveSessionOwnerHolder.SessionSnapshot {
    val session = ActiveSessionOwnerHolder.requireAuthorizedSession(requestedOwnerUid)
    val cleanEmbedded = embeddedOwnerUid?.trim().orEmpty()
    if (cleanEmbedded.isNotEmpty() && cleanEmbedded != session.ownerUid) {
      throw SecurityException(
        "Payload owner_uid does not match the active authenticated session owner."
      )
    }
    return session
  }
}
