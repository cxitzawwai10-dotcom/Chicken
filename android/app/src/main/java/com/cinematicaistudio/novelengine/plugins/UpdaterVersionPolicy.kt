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
