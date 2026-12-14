package com.cinematicaistudio.novelengine.security

import java.io.IOException
import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Proxy
import java.net.URI
import java.net.UnknownHostException
import java.util.concurrent.TimeUnit
import okhttp3.Call
import okhttp3.Dns
import okhttp3.EventListener
import okhttp3.OkHttpClient

/**
 * SSRF & Transport Security Guard for native Android direct HTTPS requests.
 *
 * Enforces:
 * - HTTPS only (no cleartext http://, file://, etc.)
 * - No embedded URL credentials, query params, or fragments on Custom Base URLs
 * - Blocks localhost, internal domains, private IPv4/IPv6 ranges, link-local metadata,
 *   CGNAT, multicast, obfuscated hex/octal/integer IPv4 forms, and IPv4-mapped IPv6 addresses
 * - Validates resolved IPs in both Dns.lookup AND EventListener.connectStart (anti-DNS-rebinding)
 * - Bypasses system HTTP proxies (Proxy.NO_PROXY) and disables automatic HTTP / SSL redirects
 */
object SsrfGuard {
  private val CONTROL_CHARS = Regex("[\\u0000-\\u001F\\u007F]")
  private val IPV4_LITERAL = Regex("^\\d+\\.\\d+\\.\\d+\\.\\d+$")
  private val SINGLE_INT_OR_HEX_HOST = Regex("^(?:\\d+|0x[0-9a-f]+)$")
  private val LDH_HOST_LABEL = Regex("^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$")

  private fun validateSafePathSegments(rawPath: String) {
    for (segment in rawPath.split('/')) {
      val decoded = try {
        java.net.URLDecoder.decode(segment, Charsets.UTF_8.name())
      } catch (_: IllegalArgumentException) {
        throw SecurityException("Outbound AI request contains a malformed URL path.")
      }
      if (decoded == "." || decoded == ".." || decoded.contains('/') || decoded.contains('\\') || decoded.contains('%')) {
        throw SecurityException("Outbound AI request contains an unsafe URL path segment.")
      }
    }
  }

  fun validateHttpsBaseUrl(rawUrl: String?, required: Boolean = false): String? {
    val trimmed = rawUrl?.trim().orEmpty()
    if (trimmed.isEmpty()) {
      if (required) {
        throw IllegalArgumentException(
          "API Base URL is required for Custom providers (e.g. https://openrouter.ai/api/v1)."
        )
      }
      return null
    }
    if (trimmed.length > 500 || CONTROL_CHARS.containsMatchIn(trimmed)) {
      throw IllegalArgumentException("API Base URL is invalid or exceeds 500 characters.")
    }

    val uri = try {
      URI(trimmed)
    } catch (err: Exception) {
      throw IllegalArgumentException("Enter a valid HTTPS URL (e.g. https://openrouter.ai/api/v1).", err)
    }

    if (!uri.scheme.equals("https", ignoreCase = true)) {
      throw IllegalArgumentException("API Base URL must start with https://.")
    }
    if (!uri.rawUserInfo.isNullOrEmpty()) {
      throw IllegalArgumentException(
        "API Base URL must not contain embedded username or password credentials."
      )
    }
    if (uri.rawQuery != null || uri.rawFragment != null) {
      throw IllegalArgumentException(
        "API Base URL must not include query parameters or hash fragments."
      )
    }

    validateSafePathSegments(uri.rawPath.orEmpty())
    val host = uri.host?.trim().orEmpty()
    if (host.isEmpty() || isDisallowedHostOrIp(host)) {
      throw IllegalArgumentException(
        "Localhost, internal, and private network API Base URLs are not allowed."
      )
    }

    return trimmed.trimEnd('/')
  }

  fun validateOutboundHttpsUrl(rawUrl: String): URI {
    val trimmed = rawUrl.trim()
    if (trimmed.isEmpty() || trimmed.length > 2048 || CONTROL_CHARS.containsMatchIn(trimmed)) {
      throw IllegalArgumentException("Outbound AI provider URL is invalid.")
    }

    val uri = try {
      URI(trimmed)
    } catch (err: Exception) {
      throw IllegalArgumentException("Outbound AI provider URL is malformed.", err)
    }

    if (!uri.scheme.equals("https", ignoreCase = true)) {
      throw IllegalArgumentException("Only HTTPS outbound requests are permitted.")
    }
    if (!uri.rawUserInfo.isNullOrEmpty()) {
      throw IllegalArgumentException("Outbound URLs must not contain embedded credentials.")
    }
    validateSafePathSegments(uri.rawPath.orEmpty())
    val host = uri.host?.trim().orEmpty()
    if (host.isEmpty() || isDisallowedHostOrIp(host)) {
      throw SecurityException("Blocked outbound connection to private or internal host.")
    }
    return uri
  }

  fun isDisallowedHostOrIp(hostname: String): Boolean {
    val clean = hostname
      .trim()
      .lowercase()
      .removePrefix("[")
      .removeSuffix("]")
      .trimEnd('.')

    if (clean.isEmpty()) return true
    if (
      clean == "localhost" ||
      clean.endsWith(".localhost") ||
      clean.endsWith(".local") ||
      clean.endsWith(".internal") ||
      clean.endsWith(".arpa") ||
      clean == "metadata.google.internal" ||
      clean == "metadata" ||
      clean == "instance-data"
    ) {
      return true
    }

    if (IPV4_LITERAL.matches(clean)) {
      val parts = clean.split('.')
      if (parts.size != 4) return true
      // Reject leading-zero (octal-ambiguous) IPv4 segments such as 0177.0.0.1
      if (parts.any { it.length > 1 && it.startsWith('0') }) return true
      val octets = parts.map { it.toIntOrNull() ?: return true }
      if (octets.any { it < 0 || it > 255 }) return true
      return isDisallowedIpv4Bytes(
        byteArrayOf(
          octets[0].toByte(),
          octets[1].toByte(),
          octets[2].toByte(),
          octets[3].toByte()
        )
      )
    }

    if (clean.contains(':')) {
      return try {
        val addr = InetAddress.getByName(clean)
        isDisallowedInetAddress(addr)
      } catch (_: Exception) {
        true
      }
    }

    if (SINGLE_INT_OR_HEX_HOST.matches(clean) || !clean.contains('.')) {
      return true
    }

    // Reject obfuscated dotted hex/octal IPv4 labels (e.g. 0x7f.0.0.1 or 127.0x0.0.1)
    val labels = clean.split('.')
    if (labels.any { it.isEmpty() || it.startsWith("0x") || !LDH_HOST_LABEL.matches(it) }) {
      return true
    }
    if (labels.all { it.all(Char::isDigit) || it.startsWith("0x") }) {
      return true
    }

    return false
  }

  fun isDisallowedInetAddress(address: InetAddress): Boolean {
    if (
      address.isAnyLocalAddress ||
      address.isLoopbackAddress ||
      address.isLinkLocalAddress ||
      address.isSiteLocalAddress ||
      address.isMulticastAddress
    ) {
      return true
    }

    if (address is Inet4Address) {
      return isDisallowedIpv4Bytes(address.address)
    }

    if (address is Inet6Address) {
      val bytes = address.address
      if (bytes.size != 16) return true

      // Unspecified :: or loopback ::1
      val first15Zero = (0 until 15).all { bytes[it].toInt() == 0 }
      if (first15Zero && (bytes[15].toInt() == 0 || bytes[15].toInt() == 1)) {
        return true
      }

      // Unique Local Addresses fc00::/7
      val b0 = bytes[0].toInt() and 0xFF
      val b1 = bytes[1].toInt() and 0xFF
      val b2 = bytes[2].toInt() and 0xFF
      val b3 = bytes[3].toInt() and 0xFF
      if ((b0 and 0xFE) == 0xFC) return true

      // Link-local fe80::/10
      if (b0 == 0xFE && (b1 and 0xC0) == 0x80) return true

      // Multicast ff00::/8
      if (b0 == 0xFF) return true

      // IPv4-mapped IPv6 ::ffff:0:0/96 or IPv4-compatible ::/96
      val first10Zero = (0 until 10).all { bytes[it].toInt() == 0 }
      val b10 = bytes[10].toInt() and 0xFF
      val b11 = bytes[11].toInt() and 0xFF
      if (first10Zero && ((b10 == 0xFF && b11 == 0xFF) || (b10 == 0x00 && b11 == 0x00))) {
        return isDisallowedIpv4Bytes(bytes.copyOfRange(12, 16))
      }

      // 6to4 2002::/16 — check embedded IPv4 bytes 2..5
      if (b0 == 0x20 && b1 == 0x02) {
        return isDisallowedIpv4Bytes(bytes.copyOfRange(2, 6))
      }

      // Teredo 2001:0000::/32 and Documentation 2001:0db8::/32
      if (b0 == 0x20 && b1 == 0x01 && ((b2 == 0x00 && b3 == 0x00) || (b2 == 0x0D && b3 == 0xB8))) {
        return true
      }

      // NAT64 64:ff9b::/96
      if (b0 == 0x00 && b1 == 0x64 && b2 == 0xFF && b3 == 0x9B) {
        return true
      }

      return false
    }

    return true
  }

  private fun isDisallowedIpv4Bytes(bytes: ByteArray): Boolean {
    if (bytes.size != 4) return true
    val a = bytes[0].toInt() and 0xFF
    val b = bytes[1].toInt() and 0xFF
    val c = bytes[2].toInt() and 0xFF

    if (a == 0 || a == 10 || a == 127) return true
    if (a == 169 && b == 254) return true
    if (a == 172 && b in 16..31) return true
    if (a == 192 && b == 168) return true
    if (a == 100 && b in 64..127) return true // CGNAT 100.64.0.0/10
    if (a == 192 && b == 0 && (c == 0 || c == 2)) return true
    if (a == 198 && (b == 18 || b == 19)) return true
    if (a == 198 && b == 51 && c == 100) return true // TEST-NET-2
    if (a == 203 && b == 0 && c == 113) return true // TEST-NET-3
    if (a >= 224) return true
    return false
  }

  private val DISALLOWED_SECRET_QUERY_PARAMS = setOf(
    "key",
    "api_key",
    "apikey",
    "token",
    "access_token",
    "secret"
  )

  fun rejectSecretQueryParams(uri: URI) {
    val rawQuery = uri.rawQuery ?: return
    val pairs = rawQuery.split('&')
    for (pair in pairs) {
      if (pair.isEmpty()) continue
      val rawKey = pair.substringBefore('=').trim()
      val key = try {
        java.net.URLDecoder.decode(rawKey, Charsets.UTF_8.name()).lowercase()
      } catch (_: IllegalArgumentException) {
        throw SecurityException("Outbound AI request contains a malformed query parameter.")
      }
      if (key.contains('%')) {
        throw SecurityException("Outbound AI request contains a multiply encoded query parameter.")
      }
      if (DISALLOWED_SECRET_QUERY_PARAMS.contains(key)) {
        throw SecurityException(
          "Outbound AI requests must never pass API credentials in query parameters."
        )
      }
    }
  }

  fun validateProviderRequestUrl(
    provider: String,
    rawUrl: String,
    customBaseUrl: String? = null
  ): URI {
    val uri = validateOutboundHttpsUrl(rawUrl)
    rejectSecretQueryParams(uri)

    val host = uri.host?.trim()?.lowercase().orEmpty()
    val path = uri.rawPath.orEmpty()
    val effectivePort = if (uri.port == -1) 443 else uri.port

    when (provider) {
      "OpenAI" -> {
        val safeBase = if (customBaseUrl.isNullOrBlank()) "https://api.openai.com/v1"
          else validateHttpsBaseUrl(customBaseUrl, required = true)
            ?: throw IllegalArgumentException("OpenAI requires a valid HTTPS API Base URL.")
        val baseUri = URI(safeBase)
        val baseHost = baseUri.host?.trim()?.lowercase().orEmpty()
        val basePort = if (baseUri.port == -1) 443 else baseUri.port
        val basePath = baseUri.rawPath.orEmpty().trimEnd('/')
        if (host != baseHost || effectivePort != basePort ||
          (basePath.isNotEmpty() && path != basePath && !path.startsWith("$basePath/"))) {
          throw SecurityException("OpenAI request host/path must match the configured HTTPS API Base URL.")
        }
      }
      "Gemini" -> {
        val allowedPath =
          path == "/v1beta/models" ||
            path == "/v1beta/models/gemini-4-hydrogen:generateContent" ||
            path == "/v1beta/models/gemini-4-hydrogen:streamGenerateContent"
        if (
          host != "generativelanguage.googleapis.com" ||
          effectivePort != 443 ||
          !allowedPath
        ) {
          throw SecurityException(
            "Gemini requests must target https://generativelanguage.googleapis.com/v1beta/models or gemini-4-hydrogen endpoints."
          )
        }
      }
      "Claude" -> {
        if (host != "api.anthropic.com" || effectivePort != 443 || !path.startsWith("/v1/")) {
          throw SecurityException("Claude requests must target https://api.anthropic.com/v1/*.")
        }
      }
      "Custom" -> {
        val safeBase = validateHttpsBaseUrl(customBaseUrl, required = true)
          ?: throw IllegalArgumentException("Custom provider requires an HTTPS API Base URL.")
        val baseUri = URI(safeBase)
        val baseHost = baseUri.host?.trim()?.lowercase().orEmpty()
        val baseEffectivePort = if (baseUri.port == -1) 443 else baseUri.port
        if (host != baseHost || effectivePort != baseEffectivePort) {
          throw SecurityException("Custom provider request host does not match saved API Base URL.")
        }
        val basePath = baseUri.rawPath.orEmpty().trimEnd('/')
        val matchesPrefix =
          path == basePath ||
            path.startsWith("$basePath/") ||
            basePath.isEmpty()
        if (!matchesPrefix) {
          throw SecurityException("Custom provider request path is outside the saved API Base URL.")
        }
      }
      else -> throw IllegalArgumentException("Unsupported AI provider: $provider")
    }

    return uri
  }

  fun ensureNoRedirectStatus(statusCode: Int) {
    if (statusCode in 300..399) {
      throw SecurityException(
        "Blocked HTTP redirect ($statusCode) on direct outbound AI provider request."
      )
    }
  }

  object SsrfSafeDns : Dns {
    override fun lookup(hostname: String): List<InetAddress> {
      if (isDisallowedHostOrIp(hostname)) {
        throw UnknownHostException("Blocked outbound connection to disallowed host: $hostname")
      }
      val resolved = Dns.SYSTEM.lookup(hostname)
      if (resolved.isEmpty() || resolved.any { isDisallowedInetAddress(it) }) {
        throw UnknownHostException(
          "Blocked outbound connection resolving to a private, loopback, or reserved IP address."
        )
      }
      return resolved
    }
  }

  private class SsrfSocketGuardEventListener : EventListener() {
    override fun connectStart(
      call: Call,
      inetSocketAddress: InetSocketAddress,
      proxy: Proxy
    ) {
      if (proxy.type() != Proxy.Type.DIRECT) {
        throw IOException("Blocked outbound connection through non-direct proxy.")
      }
      val address = inetSocketAddress.address
        ?: throw IOException("Blocked outbound connection with unresolved socket address.")
      if (isDisallowedInetAddress(address)) {
        throw IOException(
          "Blocked outbound socket connection to a private, loopback, or reserved IP address."
        )
      }
    }
  }

  private val basePinnedClient: OkHttpClient by lazy {
    OkHttpClient.Builder()
      .proxy(Proxy.NO_PROXY)
      .dns(SsrfSafeDns)
      .eventListenerFactory { SsrfSocketGuardEventListener() }
      .followRedirects(false)
      .followSslRedirects(false)
      .build()
  }

  fun createPinnedOkHttpClient(timeoutMs: Long = 120_000L): OkHttpClient {
    val safeTimeout = timeoutMs.coerceIn(5_000L, 300_000L)
    return basePinnedClient.newBuilder()
      .connectTimeout(minOf(30_000L, safeTimeout), TimeUnit.MILLISECONDS)
      .readTimeout(safeTimeout, TimeUnit.MILLISECONDS)
      .writeTimeout(minOf(60_000L, safeTimeout), TimeUnit.MILLISECONDS)
      .callTimeout(safeTimeout, TimeUnit.MILLISECONDS)
      .build()
  }

  /**
   * Creates a pinned OkHttpClient configured for two-phase workflow timeouts:
   * - responseStartTimeoutMs (default 10s) for TCP/TLS connect + write + initial response
   * - overallTimeoutMs (default 60s) enforced by plugin timers after response begins
   */
  fun createTwoPhasePinnedOkHttpClient(
    responseStartTimeoutMs: Long = 10_000L,
    overallTimeoutMs: Long = 60_000L
  ): OkHttpClient {
    val safeStart = responseStartTimeoutMs.coerceIn(1_000L, 120_000L)
    val safeOverall = overallTimeoutMs.coerceIn(5_000L, 300_000L)
    return basePinnedClient.newBuilder()
      .connectTimeout(safeStart, TimeUnit.MILLISECONDS)
      .writeTimeout(safeStart, TimeUnit.MILLISECONDS)
      .readTimeout(maxOf(safeStart, safeOverall, 160_000L), TimeUnit.MILLISECONDS)
      .callTimeout(0L, TimeUnit.MILLISECONDS)
      .build()
  }

  fun scrubSecrets(message: String?, secrets: Collection<String>): String {
    var safe = message?.takeIf { it.isNotBlank() } ?: "Request failed."
    for (secret in secrets) {
      if (secret.length >= 4 && safe.contains(secret)) {
        safe = safe.replace(secret, "[REDACTED]")
      }
    }
    return safe
  }
}
