package com.vedant.devicetracker

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import android.os.IBinder
import android.util.Log
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import org.json.JSONObject

private const val TAG = "LocationFgService"
private const val CHANNEL_ID = "tracker_fg"
private const val NOTIF_ID = 1

class LocationForegroundService : Service() {

    private val scope = CoroutineScope(Dispatchers.IO)

    override fun onCreate() {
        super.onCreate()
        startForeground(NOTIF_ID, buildNotification())
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        scope.launch {
            try {
                doWork()
            } finally {
                stopSelf(startId)
            }
        }
        return START_NOT_STICKY
    }

    private suspend fun doWork() {
        val location = LocationHelper.getCurrentLocation(this)
        if (location == null) {
            Log.w(TAG, "Location fix failed — keeping old geofence, skipping publish")
            return
        }

        val battery = getBatteryPercent()

        val payload = JSONObject().apply {
            put("lat",         location.latitude)
            put("lon",         location.longitude)
            put("accuracy",    location.accuracy.toDouble())
            put("battery_pct", battery)
            put("timestamp",   System.currentTimeMillis() / 1000)
        }.toString()

        MqttManager.connect()
        MqttManager.publish(payload)

        GeofenceManager.register(this, location.latitude, location.longitude)

        Log.i(TAG, "Done: published + geofence at (%.5f, %.5f)".format(location.latitude, location.longitude))
    }

    private fun getBatteryPercent(): Int {
        val intent = registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED)) ?: return -1
        val level = intent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
        val scale = intent.getIntExtra(BatteryManager.EXTRA_SCALE, -1)
        return if (level >= 0 && scale > 0) (level * 100 / scale) else -1
    }

    private fun buildNotification(): Notification {
        val nm = getSystemService(NotificationManager::class.java)
        if (nm.getNotificationChannel(CHANNEL_ID) == null) {
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_ID, "Location update", NotificationManager.IMPORTANCE_LOW)
            )
        }
        return Notification.Builder(this, CHANNEL_ID)
            .setContentTitle("Updating location…")
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .build()
    }

    override fun onBind(intent: Intent?): IBinder? = null
}
