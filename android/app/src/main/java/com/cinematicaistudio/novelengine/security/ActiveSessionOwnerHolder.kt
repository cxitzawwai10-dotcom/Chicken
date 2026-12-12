package com.cinematicaistudio.novelengine.security

import java.util.concurrent.CopyOnWriteArraySet
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

/**
 * Process-scoped holder tracking the active data owner and a monotonic session epoch.
 * Local Mode is separately marked and may use a native-generated device UID or one
 * existing on-device owner adopted for offline access. No remote identity provider is used.
 * A local owner never implies remote/Gateway authentication. Epoch checks prevent races.
 */
object ActiveSessionOwnerHolder {
  data class SessionSnapshot(
    val ownerUid: String,
    val epoch: Long
  )

  fun interface TransitionListener {
    fun onOwnerTransition(previousOwner: String?, nextOwner: String?, newEpoch: Long)
  }

  private val activeOwnerUid = AtomicReference<String?>(null)
  private val activeOwnerIsLocal = AtomicBoolean(false)
  private val sessionEpoch = AtomicLong(0L)
  private val transitionLock = Any()
  private val transitionListeners = CopyOnWriteArraySet<TransitionListener>()

  fun registerTransitionListener(listener: TransitionListener) {
    transitionListeners.add(listener)
  }

  fun unregisterTransitionListener(listener: TransitionListener) {
    transitionListeners.remove(listener)
  }

  fun getSessionEpoch(): Long = sessionEpoch.get()

  /**
   * Invalidates a pending native identity activation even when no owner has been
   * published yet. Used when the device-local session is cleared during asynchronous DB inspection.
   */
  fun invalidatePendingSessionTransitions(): Long = synchronized(transitionLock) {
    sessionEpoch.incrementAndGet()
  }

  fun setActiveOwner(ownerUid: String?): String? =
    setActiveOwnerInternal(ownerUid, isLocalSession = false)

  /**
   * Activates a device-local session. The owner UID may be a newly generated device
   * namespace or a single existing on-device account namespace adopted for offline
   * access. This flag never grants remote/Gateway authentication.
   */
  fun setActiveLocalOwner(ownerUid: String?): String? =
    setActiveOwnerInternal(ownerUid, isLocalSession = true)

  /**
   * Activates Local Mode only if no account/session transition occurred while native
   * storage was being inspected. This closes asynchronous startup races with other native session transitions.
   */
  fun setActiveLocalOwnerIfSessionUnchanged(
    ownerUid: String?,
    expectedEpoch: Long
  ): String? {
    val clean = ownerUid?.trim()?.takeIf { it.isNotEmpty() }
      ?: throw IllegalArgumentException("Local ownerUid is required.")
    val previous: String?
    val newEpoch: Long
    synchronized(transitionLock) {
      if (activeOwnerUid.get() != null || sessionEpoch.get() != expectedEpoch) {
        throw SecurityException("Session changed while Local Mode identity was initializing.")
      }
      previous = activeOwnerUid.get()
      activeOwnerUid.set(clean)
      activeOwnerIsLocal.set(true)
      newEpoch = sessionEpoch.incrementAndGet()
    }
    for (listener in transitionListeners) {
      try {
        listener.onOwnerTransition(previous, clean, newEpoch)
      } catch (_: Exception) {
        // Never allow a listener exception to abort fail-closed owner transition
      }
    }
    return clean
  }

  private fun setActiveOwnerInternal(ownerUid: String?, isLocalSession: Boolean): String? {
    val clean = ownerUid?.trim()?.takeIf { it.isNotEmpty() }
    val nextIsLocal = clean != null && isLocalSession
    val previous: String?
    val newEpoch: Long
    val changed: Boolean
    synchronized(transitionLock) {
      previous = activeOwnerUid.get()
      val previousIsLocal = activeOwnerIsLocal.get()
      changed = previous != clean || previousIsLocal != nextIsLocal
      activeOwnerUid.set(clean)
      activeOwnerIsLocal.set(nextIsLocal)
      newEpoch = if (changed) {
        sessionEpoch.incrementAndGet()
      } else {
        sessionEpoch.get()
      }
    }
    if (changed) {
      for (listener in transitionListeners) {
        try {
          listener.onOwnerTransition(previous, clean, newEpoch)
        } catch (_: Exception) {
          // Never allow a listener exception to abort fail-closed owner transition
        }
      }
    }
    return clean
  }

  fun isActiveLocalSession(): Boolean =
    activeOwnerUid.get() != null && activeOwnerIsLocal.get()

  fun clearActiveOwner() {
    setActiveOwner(null)
  }

  fun getActiveOwner(): String? = activeOwnerUid.get()

  /**
   * Returns the active session owner or throws SecurityException
   * when no session is active (fail-closed).
   */
  fun requireSessionOwner(): String {
    return activeOwnerUid.get()
      ?: throw SecurityException(
        "Active session owner is not initialized or has signed out."
      )
  }

  /**
   * Validates that requestedOwnerUid is present AND matches the initialized
   * active session owner (fail-closed when activeOwner is null).
   */
  fun requireAuthorizedOwner(requestedOwnerUid: String?): String {
    val cleanRequested = requestedOwnerUid?.trim()?.takeIf { it.isNotEmpty() }
      ?: throw SecurityException("Active session ownerUid is required.")
    val active = activeOwnerUid.get()
      ?: throw SecurityException(
        "Active session owner is required; native bridge is locked."
      )
    if (active != cleanRequested) {
      throw SecurityException(
        "Requested ownerUid does not match the active authenticated session owner."
      )
    }
    return cleanRequested
  }

  /**
   * Captures both the validated ownerUid and the current monotonic sessionEpoch
   * so long-running native operations can abort if an account switch or logout occurs.
   */
  fun requireAuthorizedSession(requestedOwnerUid: String?): SessionSnapshot {
    val cleanRequested = requestedOwnerUid?.trim()?.takeIf { it.isNotEmpty() }
      ?: throw SecurityException("Active session ownerUid is required.")
    synchronized(transitionLock) {
      val active = activeOwnerUid.get()
        ?: throw SecurityException(
          "Active session owner is required; native bridge is locked."
        )
      if (active != cleanRequested) {
        throw SecurityException(
          "Requested ownerUid does not match the active authenticated session owner."
        )
      }
      return SessionSnapshot(ownerUid = active, epoch = sessionEpoch.get())
    }
  }

  fun isSessionValid(snapshot: SessionSnapshot?): Boolean {
    if (snapshot == null) return false
    synchronized(transitionLock) {
      return activeOwnerUid.get() == snapshot.ownerUid && sessionEpoch.get() == snapshot.epoch
    }
  }

  fun requireSessionStillValid(snapshot: SessionSnapshot) {
    if (!isSessionValid(snapshot)) {
      throw SecurityException(
        "Active session changed or signed out before operation completed."
      )
    }
  }

  /**
   * Serializes a short, already-authorized persistence commit against every native
   * session transition. The captured owner and epoch are revalidated while holding
   * transitionLock; the callback must contain storage commit work only (no AI or I/O).
   *
   * Lock order is always transitionLock -> SQLCipher dbLock. Session transitions
   * acquire only transitionLock and notify listeners after releasing it. The SQLCipher
   * repository never calls back into this holder while dbLock is held, so there is no
   * reverse dbLock -> transitionLock acquisition path.
   */
  fun <T> withAuthorizedSessionCommit(
    snapshot: SessionSnapshot,
    commit: () -> T
  ): T = synchronized(transitionLock) {
    val activeOwner = activeOwnerUid.get()
    if (activeOwner != snapshot.ownerUid || sessionEpoch.get() != snapshot.epoch) {
      throw SecurityException(
        "Active session changed or signed out before persistence commit."
      )
    }
    commit()
  }

  /**
   * Serializes delivery of a short session-bound native result/event against logout
   * and account transitions. The callback must only dispatch an already-computed
   * result to the Capacitor bridge; it must not perform network or storage I/O.
   */
  fun <T> withAuthorizedSessionDispatch(
    snapshot: SessionSnapshot,
    dispatch: () -> T
  ): T = synchronized(transitionLock) {
    val activeOwner = activeOwnerUid.get()
    if (activeOwner != snapshot.ownerUid || sessionEpoch.get() != snapshot.epoch) {
      throw SecurityException(
        "Active session changed or signed out before result delivery."
      )
    }
    dispatch()
  }
}
