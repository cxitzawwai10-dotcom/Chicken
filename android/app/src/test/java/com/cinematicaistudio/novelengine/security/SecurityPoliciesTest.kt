package com.cinematicaistudio.novelengine.security

import java.net.InetAddress
import java.util.Collections
import java.util.concurrent.CountDownLatch
import java.util.concurrent.CyclicBarrier
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test

class SecurityPoliciesTest {

  @Before
  fun setUp() {
    ActiveSessionOwnerHolder.clearActiveOwner()
  }

  @After
  fun tearDown() {
    ActiveSessionOwnerHolder.clearActiveOwner()
  }

  @Test
  fun secretBufferTransfer_clearsOnFailureAndTransfersOnlyOnSuccess() {
    val failedBuffer = byteArrayOf(11, 22, 33, 44)
    try {
      withSecretBufferTransferOnSuccess(failedBuffer) {
        throw IllegalStateException("simulated DataStore persistence failure")
      }
      fail("Expected operation failure")
    } catch (_: IllegalStateException) {
      // expected
    }
    assertTrue(failedBuffer.all { it == 0.toByte() })

    val successfulBuffer = byteArrayOf(55, 66, 77)
    val transferred = withSecretBufferTransferOnSuccess(successfulBuffer) { it }
    assertTrue(transferred === successfulBuffer)
    assertTrue(successfulBuffer.contentEquals(byteArrayOf(55, 66, 77)))
    java.util.Arrays.fill(transferred, 0.toByte())
  }

  @Test
  fun activeSessionOwnerHolder_failsClosedWhenUninitializedOrSignedOut() {
    assertNull(ActiveSessionOwnerHolder.getActiveOwner())

    try {
      ActiveSessionOwnerHolder.requireSessionOwner()
      fail("Expected SecurityException when active owner is null")
    } catch (_: SecurityException) {
      // expected fail-closed
    }

    try {
      ActiveSessionOwnerHolder.requireAuthorizedOwner("uid_alice")
      fail("Expected SecurityException when active owner is uninitialized")
    } catch (_: SecurityException) {
      // expected fail-closed
    }
  }

  @Test
  fun activeSessionOwnerHolder_enforcesOwnerIsolationAndLogoutLockout() {
    assertEquals("uid_alice", ActiveSessionOwnerHolder.setActiveOwner("  uid_alice  "))
    assertEquals("uid_alice", ActiveSessionOwnerHolder.requireAuthorizedOwner("uid_alice"))
    assertEquals("uid_alice", ActiveSessionOwnerHolder.requireAuthorizedOwner(" uid_alice "))

    try {
      ActiveSessionOwnerHolder.requireAuthorizedOwner("uid_bob")
      fail("Expected SecurityException for cross-user ownerUid")
    } catch (_: SecurityException) {
      // expected
    }

    try {
      ActiveSessionOwnerHolder.requireAuthorizedOwner("  ")
      fail("Expected SecurityException for blank ownerUid")
    } catch (_: SecurityException) {
      // expected
    }

    // Account switch updates authorized owner atomically
    assertEquals("uid_bob", ActiveSessionOwnerHolder.setActiveOwner("uid_bob"))
    assertEquals("uid_bob", ActiveSessionOwnerHolder.requireAuthorizedOwner("uid_bob"))
    try {
      ActiveSessionOwnerHolder.requireAuthorizedOwner("uid_alice")
      fail("Expected previous account uid_alice to be rejected after account switch")
    } catch (_: SecurityException) {
      // expected
    }

    // Logout locks bridge again
    assertNull(ActiveSessionOwnerHolder.setActiveOwner(null))
    try {
      ActiveSessionOwnerHolder.requireAuthorizedOwner("uid_bob")
      fail("Expected SecurityException after logout")
    } catch (_: SecurityException) {
      // expected
    }
  }


  @Test
  fun activeSessionOwnerHolder_marksAdoptedOwnerAsLocalOnlyAndSeparatesItFromFirebaseAuth() {
    assertEquals("legacy_firebase_uid_123", ActiveSessionOwnerHolder.setActiveLocalOwner("legacy_firebase_uid_123"))
    assertTrue(ActiveSessionOwnerHolder.isActiveLocalSession())
    val localSnapshot = ActiveSessionOwnerHolder.requireAuthorizedSession("legacy_firebase_uid_123")

    // Even when the owner string is identical, switching from local-only to a
    // Firebase-verified account session must advance the epoch and invalidate work.
    ActiveSessionOwnerHolder.setActiveOwner("legacy_firebase_uid_123")
    assertFalse(ActiveSessionOwnerHolder.isActiveLocalSession())
    assertFalse(ActiveSessionOwnerHolder.isSessionValid(localSnapshot))

    ActiveSessionOwnerHolder.setActiveLocalOwner("legacy_firebase_uid_123")
    assertTrue(ActiveSessionOwnerHolder.isActiveLocalSession())
    ActiveSessionOwnerHolder.clearActiveOwner()
    assertFalse(ActiveSessionOwnerHolder.isActiveLocalSession())
  }



  @Test
  fun invalidatingPendingSessionTransitionsAdvancesEpochWithoutAnActiveOwner() {
    assertNull(ActiveSessionOwnerHolder.getActiveOwner())
    val before = ActiveSessionOwnerHolder.getSessionEpoch()
    val after = ActiveSessionOwnerHolder.invalidatePendingSessionTransitions()
    assertTrue(after > before)
    assertNull(ActiveSessionOwnerHolder.getActiveOwner())
  }

  @Test
  fun localOwnerActivationFailsClosedIfFirebaseSessionChangesDuringInspection() {
    val expectedEpoch = ActiveSessionOwnerHolder.getSessionEpoch()
    ActiveSessionOwnerHolder.setActiveOwner("firebase_account_uid")

    try {
      ActiveSessionOwnerHolder.setActiveLocalOwnerIfSessionUnchanged(
        "device_12345678-1234-1234-1234-123456789abc",
        expectedEpoch
      )
      fail("Expected Local Mode activation to reject a changed session epoch")
    } catch (_: SecurityException) {
      // expected
    }

    assertEquals("firebase_account_uid", ActiveSessionOwnerHolder.getActiveOwner())
    assertFalse(ActiveSessionOwnerHolder.isActiveLocalSession())
  }

  @Test
  fun localOwnerActivationSucceedsOnlyWhenSessionEpochRemainsUnchanged() {
    val expectedEpoch = ActiveSessionOwnerHolder.getSessionEpoch()
    val owner = "device_12345678-1234-1234-1234-123456789abc"
    assertEquals(
      owner,
      ActiveSessionOwnerHolder.setActiveLocalOwnerIfSessionUnchanged(owner, expectedEpoch)
    )
    assertEquals(owner, ActiveSessionOwnerHolder.getActiveOwner())
    assertTrue(ActiveSessionOwnerHolder.isActiveLocalSession())
  }

  @Test
  fun ssrfGuard_blocksPrivateLocalMetadataAndObfuscatedAddresses() {
    val blockedHosts = listOf(
      "localhost",
      "api.localhost",
      "printer.local",
      "db.internal",
      "metadata.google.internal",
      "singlelabel",
      "127.0.0.1",
      "10.0.0.8",
      "172.16.0.5",
      "192.168.1.10",
      "169.254.169.254",
      "100.64.0.1",
      "0177.0.0.1",
      "0.0.0.0",
      "224.0.0.1",
      "::1",
      "::",
      "fc00::1",
      "fd12:3456::1",
      "fe80::1",
      "::ffff:127.0.0.1",
      "::ffff:169.254.169.254",
      "2001:db8::1",
      "2002:0a00:0001::1",
      "64:ff9b::1"
    )

    for (host in blockedHosts) {
      assertTrue("Expected blocked host/IP: $host", SsrfGuard.isDisallowedHostOrIp(host))
    }

    assertFalse(SsrfGuard.isDisallowedHostOrIp("api.openai.com"))
    assertFalse(SsrfGuard.isDisallowedHostOrIp("openrouter.ai"))
    // Construct literal addresses directly so offline JVM tests never depend on DNS behavior.
    assertFalse(SsrfGuard.isDisallowedInetAddress(InetAddress.getByAddress(
      byteArrayOf(0x20, 0x01, 0x48, 0x60, 0x48, 0x60, 0, 0, 0, 0, 0, 0, 0, 0, 0x88.toByte(), 0x88.toByte())
    )))
    assertTrue(SsrfGuard.isDisallowedInetAddress(InetAddress.getByAddress(byteArrayOf(127, 0, 0, 1))))
    assertTrue(SsrfGuard.isDisallowedInetAddress(InetAddress.getByAddress(byteArrayOf(169.toByte(), 254.toByte(), 169.toByte(), 254.toByte()))))

    // Step 5: Obfuscated dotted hex, single integer, and single hex hostnames must be blocked
    val obfuscatedHosts = listOf(
      "0x7f.0.0.1",
      "127.0x0.0.1",
      "2130706433",
      "0x7f000001",
      "198.51.100.42",
      "203.0.113.99"
    )
    for (obfuscated in obfuscatedHosts) {
      assertTrue("Expected blocked obfuscated/reserved host: $obfuscated", SsrfGuard.isDisallowedHostOrIp(obfuscated))
    }
  }

  @Test
  fun activeSessionOwnerHolder_tracksMonotonicEpochAndInvokesTransitionListeners() {
    val transitions = mutableListOf<Triple<String?, String?, Long>>()
    val listener = ActiveSessionOwnerHolder.TransitionListener { prev, next, epoch ->
      transitions.add(Triple(prev, next, epoch))
    }
    ActiveSessionOwnerHolder.registerTransitionListener(listener)
    try {
      ActiveSessionOwnerHolder.setActiveOwner("uid_one")
      val snapOne = ActiveSessionOwnerHolder.requireAuthorizedSession("uid_one")
      assertTrue(ActiveSessionOwnerHolder.isSessionValid(snapOne))
      ActiveSessionOwnerHolder.requireSessionStillValid(snapOne)

      // Account switch bumps epoch and invalidates snapOne
      ActiveSessionOwnerHolder.setActiveOwner("uid_two")
      assertFalse(ActiveSessionOwnerHolder.isSessionValid(snapOne))
      assertTrue(ActiveSessionOwnerHolder.getSessionEpoch() > snapOne.epoch)
      try {
        ActiveSessionOwnerHolder.requireSessionStillValid(snapOne)
        fail("Expected SecurityException for stale session snapshot after account switch")
      } catch (_: SecurityException) {
        // expected
      }

      val snapTwo = ActiveSessionOwnerHolder.requireAuthorizedSession("uid_two")
      assertTrue(ActiveSessionOwnerHolder.isSessionValid(snapTwo))

      // Sign-out clears owner, bumps epoch, and invalidates snapTwo
      ActiveSessionOwnerHolder.clearActiveOwner()
      assertFalse(ActiveSessionOwnerHolder.isSessionValid(snapTwo))
      assertTrue(ActiveSessionOwnerHolder.getSessionEpoch() > snapTwo.epoch)
      assertTrue(transitions.size >= 3)
      assertEquals(Pair(null, "uid_one"), Pair(transitions[0].first, transitions[0].second))
      assertEquals(Pair("uid_one", "uid_two"), Pair(transitions[1].first, transitions[1].second))
      assertEquals(Pair("uid_two", null), Pair(transitions[2].first, transitions[2].second))
    } finally {
      ActiveSessionOwnerHolder.unregisterTransitionListener(listener)
    }
  }

  @Test
  fun ssrfGuard_validatesHttpsCustomBaseUrlAndProviderPinning() {
    assertEquals(
      "https://openrouter.ai/api/v1",
      SsrfGuard.validateHttpsBaseUrl(" https://openrouter.ai/api/v1/ ", required = true)
    )

    val invalidBaseUrls = listOf(
      "http://openrouter.ai/api/v1",
      "https://user:pass@openrouter.ai/api/v1",
      "https://openrouter.ai/api/v1?token=123",
      "https://127.0.0.1/v1",
      "https://169.254.169.254/latest/meta-data"
    )
    for (bad in invalidBaseUrls) {
      try {
        SsrfGuard.validateHttpsBaseUrl(bad, required = true)
        fail("Expected rejection for unsafe base URL: $bad")
      } catch (_: Exception) {
        // expected
      }
    }

    // Allowed official endpoints
    SsrfGuard.validateProviderRequestUrl(
      "OpenAI",
      "https://api.openai.com/v1/chat/completions"
    )
    SsrfGuard.validateProviderRequestUrl(
      "Gemini",
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent"
    )
    SsrfGuard.validateProviderRequestUrl(
      "Gemini",
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:streamGenerateContent?alt=sse"
    )
    SsrfGuard.validateProviderRequestUrl(
      "Claude",
      "https://api.anthropic.com/v1/messages"
    )
    SsrfGuard.validateProviderRequestUrl(
      "Custom",
      "https://openrouter.ai/api/v1/chat/completions",
      "https://openrouter.ai/api/v1"
    )

    // Reject URL path traversal, including percent-encoded dot segments and encoded separators.
    val unsafePaths = listOf(
      "https://openrouter.ai/api/v1/../admin",
      "https://openrouter.ai/api/v1/%2e%2e/admin",
      "https://openrouter.ai/api/v1/%2Fadmin",
      "https://openrouter.ai/api/v1/%255cadmin"
    )
    for (unsafeUrl in unsafePaths) {
      try {
        SsrfGuard.validateProviderRequestUrl("Custom", unsafeUrl, "https://openrouter.ai/api/v1")
        fail("Expected rejection for unsafe URL path: $unsafeUrl")
      } catch (_: SecurityException) {
        // expected
      }
    }

    // Reject encoded and multiply encoded credential query parameter names.
    for (unsafeQuery in listOf("api%5Fkey=secret", "api%255Fkey=secret")) {
      try {
        SsrfGuard.validateProviderRequestUrl(
          "Gemini",
          "https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent?$unsafeQuery"
        )
        fail("Expected rejection for encoded secret query parameter: $unsafeQuery")
      } catch (_: SecurityException) {
        // expected
      }
    }

    // Reject credential query param
    try {
      SsrfGuard.validateProviderRequestUrl(
        "Gemini",
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent?key=AIzaSecret123456"
      )
      fail("Expected SecurityException when API key is in query params")
    } catch (_: SecurityException) {
      // expected
    }

    SsrfGuard.validateProviderRequestUrl(
      "Gemini",
      "https://generativelanguage.googleapis.com/v1beta/models"
    )
    // Reject non-hydrogen Gemini model endpoint
    try {
      SsrfGuard.validateProviderRequestUrl(
        "Gemini",
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent"
      )
      fail("Expected SecurityException for non-hydrogen Gemini model URL")
    } catch (_: SecurityException) {
      // expected
    }

    // Reject host mismatch on OpenAI
    try {
      SsrfGuard.validateProviderRequestUrl("OpenAI", "https://evil.example.com/v1/chat/completions")
      fail("Expected SecurityException for mismatched OpenAI host")
    } catch (_: SecurityException) {
      // expected
    }

    // Reject Custom host or path escape
    try {
      SsrfGuard.validateProviderRequestUrl(
        "Custom",
        "https://other.example.com/api/v1/chat/completions",
        "https://openrouter.ai/api/v1"
      )
      fail("Expected SecurityException for mismatched Custom host")
    } catch (_: SecurityException) {
      // expected
    }
  }

  @Test
  fun ssrfGuard_blocksRedirectsAndPinsOkHttpClient() {
    val client = SsrfGuard.createPinnedOkHttpClient(30_000L)
    assertFalse(client.followRedirects)
    assertFalse(client.followSslRedirects)
    assertEquals(java.net.Proxy.NO_PROXY, client.proxy)

    // Verify connectStart socket guard blocks private/loopback IPs and non-DIRECT proxies
    val dummyCall = client.newCall(
      okhttp3.Request.Builder().url("https://api.openai.com/v1/models").build()
    )
    val eventListener = client.eventListenerFactory.create(dummyCall)
    try {
      eventListener.connectStart(
        dummyCall,
        java.net.InetSocketAddress(InetAddress.getByName("127.0.0.1"), 443),
        java.net.Proxy.NO_PROXY
      )
      fail("Expected IOException when connectStart hits loopback address (DNS rebinding protection)")
    } catch (_: java.io.IOException) {
      // expected
    }
    try {
      eventListener.connectStart(
        dummyCall,
        java.net.InetSocketAddress(InetAddress.getByName("8.8.8.8"), 443),
        java.net.Proxy(java.net.Proxy.Type.HTTP, java.net.InetSocketAddress("127.0.0.1", 8080))
      )
      fail("Expected IOException when connectStart uses non-DIRECT proxy")
    } catch (_: java.io.IOException) {
      // expected
    }

    for (code in listOf(301, 302, 303, 307, 308)) {
      try {
        SsrfGuard.ensureNoRedirectStatus(code)
        fail("Expected SecurityException for HTTP $code redirect")
      } catch (_: SecurityException) {
        // expected
      }
    }
    SsrfGuard.ensureNoRedirectStatus(200)
    SsrfGuard.ensureNoRedirectStatus(401)
  }

  @Test
  fun sessionCommitFence_saveWinsTransitionAndTransitionWaitsForCommit() {
    ActiveSessionOwnerHolder.setActiveOwner("uid_alice")
    val snapshot = ActiveSessionOwnerHolder.requireAuthorizedSession("uid_alice")
    val saveEntered = CountDownLatch(1)
    val allowCommit = CountDownLatch(1)
    val transitionAttempted = CountDownLatch(1)
    val events = Collections.synchronizedList(mutableListOf<String>())
    val failure = AtomicReference<Throwable?>(null)

    val saveThread = Thread {
      try {
        ActiveSessionOwnerHolder.withAuthorizedSessionCommit(snapshot) {
          saveEntered.countDown()
          check(allowCommit.await(5, TimeUnit.SECONDS)) { "Timed out waiting to finish commit" }
          events.add("save-committed")
        }
      } catch (error: Throwable) {
        failure.set(error)
      }
    }
    val transitionThread = Thread {
      try {
        check(saveEntered.await(5, TimeUnit.SECONDS)) { "Save did not enter commit fence" }
        transitionAttempted.countDown()
        ActiveSessionOwnerHolder.setActiveOwner("uid_bob")
        events.add("transition-effective")
      } catch (error: Throwable) {
        failure.set(error)
      }
    }

    saveThread.start()
    assertTrue(saveEntered.await(5, TimeUnit.SECONDS))
    transitionThread.start()
    assertTrue(transitionAttempted.await(5, TimeUnit.SECONDS))

    // The transition has attempted setActiveOwner and must be BLOCKED on the
    // same transitionLock until the authorized commit callback is released.
    val blockedDeadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5)
    try {
      while (transitionThread.isAlive &&
        transitionThread.state != Thread.State.BLOCKED &&
        System.nanoTime() < blockedDeadline
      ) {
        Thread.yield()
      }
      assertEquals(
        "Session transition must be blocked waiting for the commit fence.",
        Thread.State.BLOCKED,
        transitionThread.state
      )
      assertFalse("Transition must not become effective while commit is held.", events.contains("transition-effective"))
    } finally {
      allowCommit.countDown()
    }
    saveThread.join(5_000)
    transitionThread.join(5_000)

    assertFalse("Save thread deadlocked", saveThread.isAlive)
    assertFalse("Transition thread deadlocked", transitionThread.isAlive)
    failure.get()?.let { throw AssertionError("Concurrent fence operation failed", it) }
    assertEquals(listOf("save-committed", "transition-effective"), events.toList())
    assertEquals("uid_bob", ActiveSessionOwnerHolder.requireSessionOwner())
  }

  @Test
  fun sessionCommitFence_transitionWinsAndRejectsStaleSaveBeforeWrite() {
    ActiveSessionOwnerHolder.setActiveOwner("uid_alice")
    val staleSnapshot = ActiveSessionOwnerHolder.requireAuthorizedSession("uid_alice")
    ActiveSessionOwnerHolder.setActiveOwner("uid_bob")
    val writes = AtomicInteger(0)

    try {
      ActiveSessionOwnerHolder.withAuthorizedSessionCommit(staleSnapshot) {
        writes.incrementAndGet()
      }
      fail("Expected stale session commit to be rejected")
    } catch (_: SecurityException) {
      // expected: transition won before commit fence acquisition
    }

    assertEquals(0, writes.get())
    assertEquals("uid_bob", ActiveSessionOwnerHolder.requireSessionOwner())
  }

  @Test
  fun sessionCommitFence_logoutWinsAndRejectsPendingStorageCommitBeforeWrite() {
    ActiveSessionOwnerHolder.setActiveOwner("uid_alice")
    val staleSnapshot = ActiveSessionOwnerHolder.requireAuthorizedSession("uid_alice")
    ActiveSessionOwnerHolder.clearActiveOwner()
    val writes = AtomicInteger(0)

    try {
      ActiveSessionOwnerHolder.withAuthorizedSessionCommit(staleSnapshot) {
        writes.incrementAndGet()
      }
      fail("Expected a pending storage commit to be rejected after logout")
    } catch (_: SecurityException) {
      // expected: logout invalidated the captured owner and epoch
    }

    assertEquals(0, writes.get())
    assertNull(ActiveSessionOwnerHolder.getActiveOwner())
  }

  @Test
  fun sessionDispatchFence_logoutWinsAndRejectsPendingResultDelivery() {
    ActiveSessionOwnerHolder.setActiveOwner("uid_alice")
    val staleSnapshot = ActiveSessionOwnerHolder.requireAuthorizedSession("uid_alice")
    ActiveSessionOwnerHolder.clearActiveOwner()
    val deliveries = AtomicInteger(0)

    try {
      ActiveSessionOwnerHolder.withAuthorizedSessionDispatch(staleSnapshot) {
        deliveries.incrementAndGet()
      }
      fail("Expected result delivery to be rejected after logout")
    } catch (_: SecurityException) {
      // expected: logout invalidated the captured owner and epoch
    }

    assertEquals(0, deliveries.get())
    assertNull(ActiveSessionOwnerHolder.getActiveOwner())
  }

  @Test
  fun sessionDispatchFence_logoutWaitsForAlreadyStartedResultDelivery() {
    ActiveSessionOwnerHolder.setActiveOwner("uid_alice")
    val snapshot = ActiveSessionOwnerHolder.requireAuthorizedSession("uid_alice")
    val dispatchEntered = CountDownLatch(1)
    val allowDispatch = CountDownLatch(1)
    val logoutAttempted = CountDownLatch(1)
    val delivered = AtomicInteger(0)
    val failure = AtomicReference<Throwable?>(null)

    val dispatchThread = Thread {
      try {
        ActiveSessionOwnerHolder.withAuthorizedSessionDispatch(snapshot) {
          dispatchEntered.countDown()
          check(allowDispatch.await(5, TimeUnit.SECONDS)) { "Timed out waiting to dispatch result" }
          delivered.incrementAndGet()
        }
      } catch (error: Throwable) {
        failure.set(error)
      }
    }
    val logoutThread = Thread {
      try {
        check(dispatchEntered.await(5, TimeUnit.SECONDS)) { "Result dispatch did not start" }
        logoutAttempted.countDown()
        ActiveSessionOwnerHolder.clearActiveOwner()
      } catch (error: Throwable) {
        failure.set(error)
      }
    }

    dispatchThread.start()
    assertTrue(dispatchEntered.await(5, TimeUnit.SECONDS))
    logoutThread.start()
    assertTrue(logoutAttempted.await(5, TimeUnit.SECONDS))

    try {
      val blockedDeadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5)
      while (logoutThread.isAlive &&
        logoutThread.state != Thread.State.BLOCKED &&
        System.nanoTime() < blockedDeadline
      ) {
        Thread.yield()
      }
      assertEquals(
        "Logout must wait until an in-progress bridge result dispatch finishes.",
        Thread.State.BLOCKED,
        logoutThread.state
      )
    } finally {
      allowDispatch.countDown()
    }

    dispatchThread.join(5_000)
    logoutThread.join(5_000)
    assertFalse("Result dispatch thread deadlocked", dispatchThread.isAlive)
    assertFalse("Logout thread deadlocked", logoutThread.isAlive)
    failure.get()?.let { throw AssertionError("Session dispatch fence failed", it) }
    assertEquals(1, delivered.get())
    assertNull(ActiveSessionOwnerHolder.getActiveOwner())
  }

  @Test
  fun sessionCommitFence_repeatedTransitionsAndSavesCompleteWithoutDeadlock() {
    ActiveSessionOwnerHolder.setActiveOwner("uid_alice")
    val barrier = CyclicBarrier(2)
    val writes = AtomicInteger(0)
    val failure = AtomicReference<Throwable?>(null)

    val saveThread = Thread {
      try {
        repeat(40) {
          barrier.await(5, TimeUnit.SECONDS)
          val owner = ActiveSessionOwnerHolder.getActiveOwner()
          if (owner != null) {
            try {
              val snapshot = ActiveSessionOwnerHolder.requireAuthorizedSession(owner)
              ActiveSessionOwnerHolder.withAuthorizedSessionCommit(snapshot) {
                writes.incrementAndGet()
              }
            } catch (_: SecurityException) {
              // A concurrent transition may invalidate the captured snapshot.
            }
          }
        }
      } catch (error: Throwable) {
        failure.set(error)
      }
    }
    val transitionThread = Thread {
      try {
        repeat(40) { index ->
          barrier.await(5, TimeUnit.SECONDS)
          ActiveSessionOwnerHolder.setActiveOwner(if (index % 2 == 0) "uid_bob" else "uid_alice")
        }
      } catch (error: Throwable) {
        failure.set(error)
      }
    }

    saveThread.start()
    transitionThread.start()
    saveThread.join(5_000)
    transitionThread.join(5_000)

    assertFalse("Repeated save thread deadlocked", saveThread.isAlive)
    assertFalse("Repeated transition thread deadlocked", transitionThread.isAlive)
    failure.get()?.let { throw AssertionError("Repeated fence operation failed", it) }
    assertTrue("Expected at least one authorized save", writes.get() > 0)
    assertTrue(ActiveSessionOwnerHolder.getActiveOwner() == "uid_alice" ||
      ActiveSessionOwnerHolder.getActiveOwner() == "uid_bob")
  }

}
