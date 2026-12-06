package com.cinematicaistudio.novelengine.plugins
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat

/** Foreground notification owner for signed APK streaming downloads. */
class UpdateDownloadForegroundService : Service() {
  override fun onCreate() { super.onCreate(); if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel(CHANNEL_ID, "App updates", NotificationManager.IMPORTANCE_LOW)) }
  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_CANCEL) { cancelRequested = true; return START_NOT_STICKY }
    val notification = buildNotification(0)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC) else startForeground(NOTIFICATION_ID, notification)
    return START_NOT_STICKY
  }
  override fun onBind(intent: Intent?): IBinder? = null
  private fun buildNotification(progress: Int): Notification = NotificationCompat.Builder(this, CHANNEL_ID)
    .setSmallIcon(android.R.drawable.stat_sys_download).setContentTitle("Chicken app update")
    .setContentText("Downloading update: $progress%").setProgress(100, progress, false).setOngoing(true)
    .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Cancel", cancelPendingIntent(this)).build()
  companion object {
    private const val CHANNEL_ID = "chicken_app_updates"; private const val NOTIFICATION_ID = 4817
    private const val ACTION_CANCEL = "com.cinematicaistudio.novelengine.CANCEL_UPDATE_DOWNLOAD"
    @Volatile var cancelRequested: Boolean = false
    private fun cancelPendingIntent(context: Context) = PendingIntent.getService(context, 0, Intent(context, UpdateDownloadForegroundService::class.java).setAction(ACTION_CANCEL), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    fun update(context: Context, progress: Int) { context.getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, NotificationCompat.Builder(context, CHANNEL_ID).setSmallIcon(android.R.drawable.stat_sys_download).setContentTitle("Chicken app update").setContentText("Downloading update: $progress%").setProgress(100, progress, false).setOngoing(true).addAction(android.R.drawable.ic_menu_close_clear_cancel, "Cancel", cancelPendingIntent(context)).build()) }
    fun stop(context: Context) { context.stopService(Intent(context, UpdateDownloadForegroundService::class.java)); context.getSystemService(NotificationManager::class.java).cancel(NOTIFICATION_ID) }
  }
}
