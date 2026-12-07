package com.cinematicaistudio.novelengine.plugins

/**
 * Compares dotted numeric Android version names without lexicographic string ordering.
 * Invalid or non-numeric versions fail closed and never advertise an update.
 */
internal fun isRemoteVersionNewer(remoteVersion: String, currentVersion: String): Boolean {
  fun parts(value: String): List<java.math.BigInteger>? {
    val normalized = value.trim()
    if (!normalized.matches(Regex("[0-9]+(?:\\.[0-9]+)*"))) return null
    return normalized.split(".").map { it.toBigIntegerOrNull() ?: return null }
  }

  val remote = parts(remoteVersion) ?: return false
  val current = parts(currentVersion) ?: return false
  val count = maxOf(remote.size, current.size)
  for (index in 0 until count) {
    val remotePart = remote.getOrElse(index) { java.math.BigInteger.ZERO }
    val currentPart = current.getOrElse(index) { java.math.BigInteger.ZERO }
    val comparison = remotePart.compareTo(currentPart)
    if (comparison != 0) return comparison > 0
  }
  return false
}

/** Both signed manifest fields must advance beyond the installed Android package. */
internal fun shouldOfferUpdate(
  remoteVersion: String,
  remoteVersionCode: Long,
  installedVersion: String,
  installedVersionCode: Long
): Boolean = isRemoteVersionNewer(remoteVersion, installedVersion) &&
  remoteVersionCode > installedVersionCode


/** Convert Android package versionCode (10000 + canonical run) to CI run coordinates. */
internal fun installedBaselineRun(versionCode: Long): Long =
  if (versionCode >= 10_000L && versionCode < 1_000_000_000L) versionCode - 10_000L else 0L

/** Legacy Unix timestamp watermarks are not canonical CI run numbers. */
internal fun normalizeHighestSeenRun(storedRun: Long, installedVersionCode: Long): Long {
  val baseline = installedBaselineRun(installedVersionCode)
  return if (storedRun >= 1_000_000_000L) baseline else maxOf(storedRun.coerceAtLeast(0L), baseline)
}

/** Old manifests without buildRun use the canonical run encoded by versionCode when possible. */
internal fun canonicalBuildRunFromVersionCode(versionCode: Long): Long =
  if (versionCode >= 10_000L && versionCode < 1_000_000_000L) versionCode - 10_000L else versionCode

internal fun isBuildRunAllowed(buildRun: Long, highestSeenRun: Long): Boolean =
  buildRun > 0L && buildRun >= highestSeenRun
