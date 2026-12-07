package com.cinematicaistudio.novelengine

import android.os.Bundle
import androidx.core.view.WindowCompat
import com.cinematicaistudio.novelengine.plugins.NativeAiHttpPlugin
import com.cinematicaistudio.novelengine.plugins.NativeDeviceIdentityPlugin
import com.cinematicaistudio.novelengine.plugins.NativeKeyVaultPlugin
import com.cinematicaistudio.novelengine.plugins.AppUpdaterPlugin
import com.cinematicaistudio.novelengine.plugins.NativeStoragePlugin
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    registerPlugin(AppUpdaterPlugin::class.java)
    registerPlugin(NativeStoragePlugin::class.java)
    registerPlugin(NativeDeviceIdentityPlugin::class.java)
    registerPlugin(NativeKeyVaultPlugin::class.java)
    registerPlugin(NativeAiHttpPlugin::class.java)
    super.onCreate(savedInstanceState)
    WindowCompat.setDecorFitsSystemWindows(window, true)
    bridge?.webView?.settings?.apply {
      setSupportZoom(false)
      builtInZoomControls = false
      displayZoomControls = false
    }
  }
}
