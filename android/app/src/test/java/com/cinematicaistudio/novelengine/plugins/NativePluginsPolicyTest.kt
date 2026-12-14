package com.cinematicaistudio.novelengine.plugins

import com.cinematicaistudio.novelengine.security.ActiveSessionOwnerHolder
import com.cinematicaistudio.novelengine.storage.ProjectVersionConflictException
import java.io.IOException
import java.net.ServerSocket
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference
import java.io.BufferedReader
import java.io.InputStreamReader
import okhttp3.Headers
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test

class NativePluginsPolicyTest {

  @Before
  fun setUp() {
    ActiveSessionOwnerHolder.clearActiveOwner()
  }

  @After
  fun tearDown() {
    ActiveSessionOwnerHolder.clearActiveOwner()
  }

  @Test
  fun keyVaultPolicy_validatesMasksAndScrubsSecrets() {
    assertEquals("sk-test-secret-1234", NativeKeyVaultPolicy.validateRawSecret("  sk-test-secret-1234 "))
    assertEquals("sk-t••••1234", NativeKeyVaultPolicy.maskApiKey("sk-test-secret-1234"))
    assertEquals("••••5678", NativeKeyVaultPolicy.maskApiKey("12345678"))
    assertEquals("••••••••", NativeKeyVaultPolicy.maskApiKey("1234"))

    val invalidKeys = listOf("", "   ", "abc", "sk with space", "sk\nnewline")
    for (bad in invalidKeys) {
      try {
        NativeKeyVaultPolicy.validateRawSecret(bad)
        fail("Expected rejection for invalid key: '$bad'")
      } catch (_: IllegalArgumentException) {
        // expected
      }
    }

    val leaked =
      "Auth failed for Bearer sk-proj-secretValue123456 and AIzaSyGoogleSecretKey99999 and custom-secret-token https://api.example.com/v1/models?key=secretQ123&access_token=tokSecret99 x-auth-token: headerSecret88"
    val scrubbed = NativeKeyVaultPolicy.scrubSecretPatterns(leaked, listOf("custom-secret-token"))
    assertFalse(scrubbed.contains("sk-proj-secretValue123456"))
    assertFalse(scrubbed.contains("AIzaSyGoogleSecretKey99999"))
    assertFalse(scrubbed.contains("custom-secret-token"))
    assertFalse(scrubbed.contains("secretQ123"))
    assertFalse(scrubbed.contains("tokSecret99"))
    assertFalse(scrubbed.contains("headerSecret88"))
    assertTrue(scrubbed.contains("[REDACTED]"))
  }

  @Test
  fun modelCatalog_parsesAndFiltersDiscoveryResponsesAcrossProviders() {
    val openAiJson = """
      {
        "data": [
          {"id": "gpt-4o"},
          {"id": "whisper-1"},
          {"id": "text-embedding-3-large"},
          {"id": "gpt-6.2-sol"},
          {"id": "gpt-6.3-experimental"}
        ]
      }
    """.trimIndent()
    val openAiModels = NativeModelCatalog.parseDiscoveredModels("OpenAI", openAiJson)
    val openAiIds = (0 until openAiModels.length()).map { openAiModels.getJSONObject(it).getString("modelId") }
    assertTrue(openAiIds.contains("gpt-6.2-sol"))
    assertTrue(openAiIds.contains("gpt-6.3-experimental"))
    assertFalse(openAiIds.contains("gpt-4o"))
    assertFalse(openAiIds.contains("whisper-1"))
    assertFalse(openAiIds.contains("text-embedding-3-large"))

    val geminiCurated = NativeModelCatalog.curatedFallbackModelsJson("Gemini")
    assertEquals(1, geminiCurated.length())
    assertEquals("gemini-4-hydrogen", geminiCurated.getJSONObject(0).getString("modelId"))

    val geminiJson = """
      {
        "models": [
          {"name": "models/gemini-2.0-flash", "supportedGenerationMethods": ["generateContent"]},
          {"name": "models/gemini-3.5-flash-lite", "supportedGenerationMethods": ["generateContent"]},
          {"name": "models/imagen-3.0", "supportedGenerationMethods": ["predict"]},
          {"name": "models/gemini-4-hydrogen", "displayName": "Gemini 4 Hydrogen", "supportedGenerationMethods": ["generateContent"]}
        ]
      }
    """.trimIndent()
    val geminiModels = NativeModelCatalog.parseDiscoveredModels("Gemini", geminiJson)
    val geminiIds = (0 until geminiModels.length()).map { geminiModels.getJSONObject(it).getString("modelId") }
    assertEquals(listOf("gemini-4-hydrogen"), geminiIds)
    assertFalse(geminiIds.contains("gemini-2.0-flash"))
    assertFalse(geminiIds.contains("gemini-3.5-flash-lite"))
    assertFalse(geminiIds.contains("imagen-3.0"))

    val claudeJson = """
      {
        "data": [
          {"id": "claude-3-5-sonnet-20241022", "display_name": "Old"},
          {"id": "claude-sonnet-5-5", "display_name": "Claude Sonnet 5.5"}
        ]
      }
    """.trimIndent()
    val claudeModels = NativeModelCatalog.parseDiscoveredModels("Claude", claudeJson)
    val claudeIds = (0 until claudeModels.length()).map { claudeModels.getJSONObject(it).getString("modelId") }
    assertTrue(claudeIds.contains("claude-sonnet-5-5"))
    assertFalse(claudeIds.contains("claude-3-5-sonnet-20241022"))

    val customModels = NativeModelCatalog.parseDiscoveredModels(
      "Custom",
      """{"data":[{"id":"qwen/qwen-3-72b","name":"Qwen 3 72B"}]}"""
    )
    assertEquals(1, customModels.length())
    assertEquals("qwen/qwen-3-72b", customModels.getJSONObject(0).getString("modelId"))
    assertEquals(
      "https://openrouter.ai/api/v1/models",
      NativeModelCatalog.buildDiscoveryEndpoint("Custom", "https://openrouter.ai/api/v1/chat/completions")
    )
  }

  @Test
  fun httpSecurityPolicy_stripsCallerSecretsInjectsProviderAuthAndCapsResponseSize() {
    val callerHeaders = mapOf(
      "Content-Type" to "application/json",
      "Authorization" to "Bearer caller-forged-token",
      "x-api-key" to "forged-key",
      "x-goog-api-key" to "forged-goog",
      "Host" to "127.0.0.1"
    )

    val openAiHeaders = NativeHttpSecurityPolicy.buildOutboundHeaders("OpenAI", "real-secret-123", callerHeaders)
    assertEquals("Bearer real-secret-123", openAiHeaders["Authorization"])
    assertEquals("application/json", openAiHeaders["Content-Type"])
    assertFalse(openAiHeaders.containsKey("x-api-key"))
    assertFalse(openAiHeaders.containsKey("Host"))

    val geminiHeaders = NativeHttpSecurityPolicy.buildOutboundHeaders("Gemini", "real-gem-123", callerHeaders)
    assertEquals("real-gem-123", geminiHeaders["x-goog-api-key"])
    assertFalse(geminiHeaders.containsKey("Authorization"))

    val claudeHeaders = NativeHttpSecurityPolicy.buildOutboundHeaders("Claude", "real-claude-123", callerHeaders)
    assertEquals("real-claude-123", claudeHeaders["x-api-key"])
    assertEquals(NativeHttpSecurityPolicy.DEFAULT_ANTHROPIC_VERSION, claudeHeaders["anthropic-version"])

    val rawRespHeaders = Headers.Builder()
      .add("Content-Type", "application/json")
      .add("Set-Cookie", "session=bad")
      .add("X-Debug-Leak", "key real-secret-123")
      .build()
    val safeRespHeaders = NativeHttpSecurityPolicy.sanitizeResponseHeaders(rawRespHeaders, listOf("real-secret-123"))
    assertFalse(safeRespHeaders.containsKey("set-cookie"))
    assertEquals("key [REDACTED]", safeRespHeaders["x-debug-leak"])

    // Burmese UTF-8 body decodes cleanly within bounds
    val burmeseBody = "မင်္ဂလာပါ ဇာတ်လမ်းအစ".toByteArray(Charsets.UTF_8)
      .toResponseBody("application/json".toMediaType())
    assertEquals("မင်္ဂလာပါ ဇာတ်လမ်းအစ", NativeHttpSecurityPolicy.readBoundedBody(burmeseBody, 1024))

    // Oversized body fails cleanly
    val hugeBody = ByteArray(2048) { 'A'.code.toByte() }
      .toResponseBody("application/json".toMediaType())
    try {
      NativeHttpSecurityPolicy.readBoundedBody(hugeBody, 1024)
      fail("Expected IOException when response exceeds maxBytes")
    } catch (_: IOException) {
      // expected
    }
  }

  @Test
  fun httpSecurityPolicy_rejectsMalformedMethodsHeadersBodiesAndTimeouts() {
    assertEquals("POST", NativeHttpSecurityPolicy.validateRequestMethod("POST"))
    assertEquals("GET", NativeHttpSecurityPolicy.validateRequestMethod("GET"))

    for (method in listOf("", "PATCH", "DELETE", "post")) {
      try {
        NativeHttpSecurityPolicy.validateRequestMethod(method)
        fail("Expected rejection for unsupported method: $method")
      } catch (_: IllegalArgumentException) {
        // expected
      }
    }

    assertEquals("{\"ok\":true}", NativeHttpSecurityPolicy.validateRequestBody("POST", "{\"ok\":true}"))
    assertEquals("{}", NativeHttpSecurityPolicy.validateRequestBody("POST", null))
    assertEquals(null, NativeHttpSecurityPolicy.validateRequestBody("GET", null))

    for ((method, body) in listOf("GET" to "{\"unexpected\":true}", "POST" to "not-json")) {
      try {
        NativeHttpSecurityPolicy.validateRequestBody(method, body)
        fail("Expected rejection for invalid $method body")
      } catch (_: IllegalArgumentException) {
        // expected
      }
    }

    try {
      NativeHttpSecurityPolicy.validateRequestBody(
        "POST",
        " ".repeat(NativeHttpSecurityPolicy.MAX_REQUEST_BODY_BYTES + 1)
      )
      fail("Expected request body size limit to be enforced")
    } catch (_: IllegalArgumentException) {
      // expected
    }

    val safeHeaders = NativeHttpSecurityPolicy.sanitizeCallerHeaders(
      mapOf("Content-Type" to "application/json", "Authorization" to "caller-secret")
    )
    assertEquals(mapOf("Content-Type" to "application/json"), safeHeaders)

    val invalidHeaderSets = listOf(
      mapOf("Bad Header" to "value"),
      mapOf("X-Test" to "value\r\nInjected: yes"),
      mapOf("X-Test" to "x".repeat(NativeHttpSecurityPolicy.MAX_HEADER_VALUE_BYTES + 1)),
      mapOf("X-Test" to "one", "x-test" to "two"),
      (0..NativeHttpSecurityPolicy.MAX_CALLER_HEADERS).associate { "X-Test-$it" to "v" }
    )
    for (headers in invalidHeaderSets) {
      try {
        NativeHttpSecurityPolicy.sanitizeCallerHeaders(headers)
        fail("Expected malformed or oversized caller headers to be rejected")
      } catch (_: IllegalArgumentException) {
        // expected
      }
    }

    assertEquals(
      10_000L,
      NativeHttpSecurityPolicy.validateTimeout("responseStartTimeoutMs", 10_000L, 1_000L, 120_000L)
    )
    for (timeout in listOf(0L, 999L, 120_001L)) {
      try {
        NativeHttpSecurityPolicy.validateTimeout("responseStartTimeoutMs", timeout, 1_000L, 120_000L)
        fail("Expected invalid timeout to be rejected: $timeout")
      } catch (_: IllegalArgumentException) {
        // expected
      }
    }
  }

  @Test
  fun activeHttpCallRegistry_handlesCancellationPreCancelRaceAndDuplicates() {
    val client = OkHttpClient()
    val registry = ActiveHttpCallRegistry()
    val req = Request.Builder().url("https://api.openai.com/v1/models").build()

    val call1 = client.newCall(req)
    registry.registerAndCheckPreCancelled("req_1", call1)
    assertEquals(1, registry.activeCount())

    // Duplicate in-flight requestId is rejected
    val dupCall = client.newCall(req)
    try {
      registry.registerAndCheckPreCancelled("req_1", dupCall)
      fail("Expected IllegalStateException on duplicate requestId")
    } catch (_: IllegalStateException) {
      assertTrue(dupCall.isCanceled())
    }

    assertTrue(registry.cancel("req_1"))
    assertTrue(call1.isCanceled())
    assertEquals(0, registry.activeCount())

    // Pre-cancellation before registration aborts cleanly before dispatch
    assertFalse(registry.cancel("req_early"))
    val earlyCall = client.newCall(req)
    try {
      registry.registerAndCheckPreCancelled("req_early", earlyCall)
      fail("Expected IOException for pre-cancelled requestId")
    } catch (_: IOException) {
      assertTrue(earlyCall.isCanceled())
    }
  }

  @Test
  fun activeHttpCallRegistry_logoutCancelsAnInFlightHttpRequest() {
    ActiveSessionOwnerHolder.setActiveOwner("uid_alice")
    val registry = ActiveHttpCallRegistry()
    val requestReceived = CountDownLatch(1)
    val allowServerResponse = CountDownLatch(1)
    val requestFinished = CountDownLatch(1)
    val requestFailure = AtomicReference<Throwable?>(null)
    val server = ServerSocket(0)
    val serverThread = Thread {
      try {
        server.accept().use { socket ->
          socket.soTimeout = 5_000
          val reader = BufferedReader(InputStreamReader(socket.getInputStream()))
          while (reader.readLine()?.isNotEmpty() == true) {
            // Consume request headers before holding the response open.
          }
          requestReceived.countDown()
          allowServerResponse.await(5, TimeUnit.SECONDS)
          socket.getOutputStream().write(
            "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok".toByteArray()
          )
          socket.getOutputStream().flush()
        }
      } catch (_: Exception) {
        // Client cancellation closes the accepted socket before a response is released.
      }
    }
    val listener = ActiveSessionOwnerHolder.TransitionListener { _, _, _ ->
      registry.cancelAll()
    }
    ActiveSessionOwnerHolder.registerTransitionListener(listener)

    val httpCall = OkHttpClient().newCall(
      Request.Builder().url("http://127.0.0.1:${server.localPort}/active").build()
    )
    try {
      registry.registerAndCheckPreCancelled("logout-active-request", httpCall)
      serverThread.start()
      val requestThread = Thread {
        try {
          httpCall.execute().use { response ->
            if (!response.isSuccessful) throw IOException("Unexpected HTTP status ${response.code}")
          }
        } catch (error: Throwable) {
          requestFailure.set(error)
        } finally {
          requestFinished.countDown()
        }
      }
      requestThread.start()

      assertTrue("HTTP request never reached the local test server.", requestReceived.await(5, TimeUnit.SECONDS))
      ActiveSessionOwnerHolder.clearActiveOwner()

      assertTrue("Logout must cancel the registered OkHttp call.", httpCall.isCanceled())
      assertTrue("Cancelled HTTP request did not finish.", requestFinished.await(5, TimeUnit.SECONDS))
      assertTrue("Cancelled HTTP request must fail with IOException.", requestFailure.get() is IOException)
      assertEquals(0, registry.activeCount())
      requestThread.join(5_000)
      assertFalse("HTTP request thread did not terminate.", requestThread.isAlive)
    } finally {
      allowServerResponse.countDown()
      ActiveSessionOwnerHolder.unregisterTransitionListener(listener)
      server.close()
      if (serverThread.isAlive) serverThread.join(5_000)
    }
  }

  @Test
  fun activeHttpCallRegistry_closeCancelsExistingCallsAndRejectsLateRegistration() {
    val registry = ActiveHttpCallRegistry()
    val client = OkHttpClient()
    val request = Request.Builder().url("https://api.openai.com/v1/models").build()
    val activeCall = client.newCall(request)

    registry.registerAndCheckPreCancelled("teardown-active", activeCall)
    assertEquals(1, registry.activeCount())

    registry.close()
    assertTrue(activeCall.isCanceled())
    assertEquals(0, registry.activeCount())

    val lateCall = client.newCall(request)
    try {
      registry.registerAndCheckPreCancelled("teardown-late", lateCall)
      fail("Expected closed registry to reject a late request registration")
    } catch (_: IOException) {
      assertTrue(lateCall.isCanceled())
    }
    assertEquals(0, registry.activeCount())
  }

  @Test
  fun storageAuthorizationPolicy_enforcesActiveOwnerAndPayloadOwnership() {
    try {
      NativeStorageAuthorizationPolicy.requireAuthorizedObjectOwner("uid_alpha")
      fail("Expected fail-closed rejection before active owner is set")
    } catch (_: SecurityException) {
      // expected
    }

    ActiveSessionOwnerHolder.setActiveOwner("uid_alpha")
    assertEquals("uid_alpha", NativeStorageAuthorizationPolicy.requireAuthorizedObjectOwner("uid_alpha"))
    assertEquals(
      "uid_alpha",
      NativeStorageAuthorizationPolicy.requireAuthorizedPayloadOwner("uid_alpha", "uid_alpha")
    )

    try {
      NativeStorageAuthorizationPolicy.requireAuthorizedPayloadOwner("uid_alpha", "uid_beta")
      fail("Expected SecurityException when payload owner_uid mismatches active owner")
    } catch (_: SecurityException) {
      // expected
    }

    val session = NativeStorageAuthorizationPolicy.requireAuthorizedSessionOwner("uid_alpha")
    assertEquals("uid_alpha", session.ownerUid)
    val payloadSession = NativeStorageAuthorizationPolicy.requireAuthorizedSessionPayload("uid_alpha", "uid_alpha")
    assertEquals(session.epoch, payloadSession.epoch)

    ActiveSessionOwnerHolder.setActiveOwner("uid_beta")
    try {
      ActiveSessionOwnerHolder.requireSessionStillValid(session)
      fail("Expected SecurityException when storage session snapshot becomes stale after account switch")
    } catch (_: SecurityException) {
      // expected
    }
  }

  @Test
  fun httpSecurityPolicy_streamsSseLinesIncrementallyWithScrubbingAndCancellation() {
    assertEquals(10_000L, NativeHttpSecurityPolicy.DEFAULT_RESPONSE_START_TIMEOUT_MS)
    assertEquals(60_000L, NativeHttpSecurityPolicy.DEFAULT_CUSTOM_RESPONSE_START_TIMEOUT_MS)
    assertEquals(60_000L, NativeHttpSecurityPolicy.DEFAULT_STANDARD_OVERALL_TIMEOUT_MS)
    assertEquals(150_000L, NativeHttpSecurityPolicy.DEFAULT_OVERALL_TIMEOUT_MS)

    val ssePayload = (
      "data: {\"delta\":\"မင်္ဂလာပါ\"}\n\n" +
      "data: {\"error\":\"bad sk-ant-secretToken123456\"}\n\n"
    ).toByteArray(Charsets.UTF_8).toResponseBody("text/event-stream".toMediaType())

    val emitted = mutableListOf<String>()
    NativeHttpSecurityPolicy.streamBoundedLines(
      body = ssePayload,
      secretsToScrub = listOf("sk-ant-secretToken123456"),
      maxBytes = 4096L,
      onLine = { line -> emitted.add(line) }
    )

    assertEquals(4, emitted.size)
    assertTrue(emitted[0].contains("မင်္ဂလာပါ"))
    assertFalse(emitted[2].contains("sk-ant-secretToken123456"))
    assertTrue(emitted[2].contains("[REDACTED]"))

    val cancelBody = "data: chunk1\ndata: chunk2\n".toByteArray(Charsets.UTF_8)
      .toResponseBody("text/event-stream".toMediaType())
    val partial = mutableListOf<String>()
    var cancelled = false
    try {
      NativeHttpSecurityPolicy.streamBoundedLines(
        body = cancelBody,
        secretsToScrub = emptyList(),
        isCancelled = { cancelled },
        onLine = { line ->
          partial.add(line)
          cancelled = true
        }
      )
      fail("Expected IOException when stream cancelled mid-read")
    } catch (_: IOException) {
      assertEquals(1, partial.size)
    }
  }

  @Test
  fun storageAuthorizationPolicy_rejectsForeignEmbeddedOwnerForSessionPayloads() {
    ActiveSessionOwnerHolder.setActiveOwner("uid_alpha")

    val valid = NativeStorageAuthorizationPolicy.requireAuthorizedSessionPayload(
      "uid_alpha",
      "uid_alpha"
    )
    assertEquals("uid_alpha", valid.ownerUid)

    val ownerOmitted = NativeStorageAuthorizationPolicy.requireAuthorizedSessionPayload(
      "uid_alpha",
      ""
    )
    assertEquals("uid_alpha", ownerOmitted.ownerUid)

    try {
      NativeStorageAuthorizationPolicy.requireAuthorizedSessionPayload(
        "uid_alpha",
        "uid_beta"
      )
      fail("Expected foreign embedded owner_uid to be rejected before commit.")
    } catch (_: SecurityException) {
      // expected
    }
    assertEquals("uid_alpha", ActiveSessionOwnerHolder.requireSessionOwner())
  }

  @Test
  fun nativeProjectCommitFence_ownerSwitchKeepsAAndBNamespacesIsolated() {
    ActiveSessionOwnerHolder.setActiveOwner("uid_alice")
    val aliceSnapshot = ActiveSessionOwnerHolder.requireAuthorizedSession("uid_alice")
    ActiveSessionOwnerHolder.setActiveOwner("uid_bob")
    val writesByOwner = mutableMapOf<String, Int>()

    try {
      ActiveSessionOwnerHolder.withAuthorizedSessionCommit(aliceSnapshot) {
        writesByOwner[aliceSnapshot.ownerUid] = 1
      }
      fail("Expected owner A's stale commit to be rejected after switch to B")
    } catch (_: SecurityException) {
      // expected
    }

    val bobSnapshot = ActiveSessionOwnerHolder.requireAuthorizedSession("uid_bob")
    ActiveSessionOwnerHolder.withAuthorizedSessionCommit(bobSnapshot) {
      writesByOwner[bobSnapshot.ownerUid] = (writesByOwner[bobSnapshot.ownerUid] ?: 0) + 1
    }

    assertFalse(writesByOwner.containsKey("uid_alice"))
    assertEquals(1, writesByOwner["uid_bob"])
    assertEquals("uid_bob", ActiveSessionOwnerHolder.requireAuthorizedOwner("uid_bob"))
  }

  @Test
  fun nativeProjectCommitFence_preservesVersionConflictWithoutRetry() {
    ActiveSessionOwnerHolder.setActiveOwner("uid_alice")
    val snapshot = ActiveSessionOwnerHolder.requireAuthorizedSession("uid_alice")
    val attempts = AtomicInteger(0)
    val conflict = ProjectVersionConflictException("project-1", "version-1", "version-2")

    try {
      ActiveSessionOwnerHolder.withAuthorizedSessionCommit(snapshot) {
        attempts.incrementAndGet()
        throw conflict
      }
      fail("Expected VERSION_CONFLICT to propagate")
    } catch (actual: ProjectVersionConflictException) {
      assertTrue(actual === conflict)
    }

    assertEquals("VERSION_CONFLICT path must not retry", 1, attempts.get())
    assertTrue(ActiveSessionOwnerHolder.isSessionValid(snapshot))
  }

}
