package com.cinematicaistudio.novelengine.plugins

import com.cinematicaistudio.novelengine.security.ActiveSessionOwnerHolder
import com.cinematicaistudio.novelengine.security.KeystoreMasterKeyManager
import com.cinematicaistudio.novelengine.storage.StudioSqlCipherOpenHelper
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/**
 * Native source of the device-local data namespace for Local Mode.
 *
 * The identity is sealed natively. JavaScript may propose one legacy browser owner only when
 * SQLCipher is empty; an existing SQLCipher owner always takes precedence and mismatches fail closed.
 * It is only a local storage namespace, never proof of identity for a remote server or Gateway.
 * A single existing on-device owner may be adopted unchanged for offline access; multiple owners fail closed.
 */
@CapacitorPlugin(name = "NativeDeviceIdentity")
class NativeDeviceIdentityPlugin : Plugin() {
  private val pluginScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

  @PluginMethod
  fun activateLocalSession(call: PluginCall) {
    pluginScope.launch {
      var activatedOwnerUid: String? = null
      try {
        val expectedSessionEpoch = ActiveSessionOwnerHolder.getSessionEpoch()
        if (ActiveSessionOwnerHolder.getActiveOwner() != null) {
          throw SecurityException(
            "An active account session must be cleared before activating Local Mode."
          )
        }

        val appContext = context.applicationContext
        // Inventory stays inside the native boundary. If exactly one owner namespace
        // already exists on this device, adopt it as local-only instead of moving rows
        // or re-encrypting API keys (whose AAD is bound to the original owner UID).
        val inventory = StudioSqlCipherOpenHelper.getInstance(appContext).inspectOwnerNamespaces()
        val existingOwners = (0 until inventory.length()).mapNotNull { index ->
          inventory.optJSONObject(index)
            ?.optString("owner_uid")
            ?.trim()
            ?.takeIf { it.isNotEmpty() }
        }.distinct()

        if (existingOwners.size > 1) {
          throw IllegalStateException(
            "Multiple existing local data owners were detected. Local Mode remains locked until the owners are safely reconciled."
          )
        }

        val browserOwnerCandidate = call.getString("legacyBrowserOwnerUid")?.trim()
          ?.takeIf { it.isNotEmpty() }
        val databaseOwner = existingOwners.singleOrNull()
        if (
          databaseOwner != null &&
          browserOwnerCandidate != null &&
          databaseOwner != browserOwnerCandidate
        ) {
          throw IllegalStateException(
            "The encrypted database owner does not match the legacy browser cache owner. Local Mode remains locked to protect both data sets."
          )
        }

        // A browser-cache owner can be adopted only when SQLCipher has no existing
        // owner rows. If SQLCipher has data, its native inventory is authoritative.
        val ownerUid = KeystoreMasterKeyManager.getOrCreateLocalDeviceOwnerUid(
          appContext,
          databaseOwner ?: browserOwnerCandidate
        )
        ActiveSessionOwnerHolder.setActiveLocalOwnerIfSessionUnchanged(
          ownerUid,
          expectedSessionEpoch
        )
        activatedOwnerUid = ownerUid
        call.resolve(
          JSObject()
            .put("ownerUid", ownerUid)
            .put("identityType", "device-local")
            .put("gatewayAuthorized", false)
        )
      } catch (err: Exception) {
        if (
          activatedOwnerUid != null &&
          ActiveSessionOwnerHolder.getActiveOwner() == activatedOwnerUid &&
          ActiveSessionOwnerHolder.isActiveLocalSession()
        ) {
          ActiveSessionOwnerHolder.clearActiveOwner()
        }
        call.reject(
          err.message ?: "Unable to initialize the secure local device identity.",
          "LOCAL_IDENTITY_ERROR"
        )
      }
    }
  }

  @PluginMethod
  fun clearLocalSession(call: PluginCall) {
    val activeOwner = ActiveSessionOwnerHolder.getActiveOwner()
    if (activeOwner != null && !ActiveSessionOwnerHolder.isActiveLocalSession()) {
      call.reject(
        "Local Mode cannot clear an active Firebase account session.",
        "OWNER_UNAUTHORIZED"
      )
      return
    }
    if (activeOwner == null) {
      ActiveSessionOwnerHolder.invalidatePendingSessionTransitions()
    } else {
      ActiveSessionOwnerHolder.clearActiveOwner()
    }
    call.resolve(JSObject().put("ownerUid", org.json.JSONObject.NULL))
  }

  override fun handleOnDestroy() {
    pluginScope.cancel()
    super.handleOnDestroy()
  }
}
