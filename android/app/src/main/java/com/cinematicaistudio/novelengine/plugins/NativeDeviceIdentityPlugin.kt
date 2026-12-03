package com.cinematicaistudio.novelengine.plugins

import com.cinematicaistudio.novelengine.security.ActiveSessionOwnerHolder
import com.cinematicaistudio.novelengine.security.KeystoreMasterKeyManager
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Native source of the device-local data namespace for Local Mode.
 *
 * The identity is generated and sealed natively; JavaScript cannot choose an owner UID.
 * It is only a local storage namespace, never proof of identity for a remote server or Gateway.
 * Firebase-backed identities remain separate until an explicit, tested data migration exists.
 */
@CapacitorPlugin(name = "NativeDeviceIdentity")
class NativeDeviceIdentityPlugin : Plugin() {
  @PluginMethod
  fun activateLocalSession(call: PluginCall) {
    try {
      val ownerUid = KeystoreMasterKeyManager.getOrCreateLocalDeviceOwnerUid(
        context.applicationContext
      )
      ActiveSessionOwnerHolder.setActiveOwner(ownerUid)
      call.resolve(
        JSObject()
          .put("ownerUid", ownerUid)
          .put("identityType", "device-local")
          .put("gatewayAuthorized", false)
      )
    } catch (err: Exception) {
      ActiveSessionOwnerHolder.clearActiveOwner()
      call.reject(
        err.message ?: "Unable to initialize the secure local device identity.",
        "LOCAL_IDENTITY_ERROR"
      )
    }
  }

  @PluginMethod
  fun clearLocalSession(call: PluginCall) {
    ActiveSessionOwnerHolder.clearActiveOwner()
    call.resolve(JSObject().put("ownerUid", org.json.JSONObject.NULL))
  }
}
