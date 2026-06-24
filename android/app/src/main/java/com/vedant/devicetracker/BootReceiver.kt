package com.vedant.devicetracker

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log

private const val TAG = "BootReceiver"

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED) return

        val prefs = context.getSharedPreferences(Config.PREFS_NAME, Context.MODE_PRIVATE)
        val enabled = prefs.getBoolean(Config.PREF_TRACKING_ENABLED, false)
        if (!enabled) return

        val lat = prefs.getFloat(Config.PREF_LAST_LAT, 0f).toDouble()
        val lon = prefs.getFloat(Config.PREF_LAST_LON, 0f).toDouble()

        if (lat == 0.0 && lon == 0.0) {
            Log.w(TAG, "No saved position — cannot re-register geofence after boot")
            return
        }

        Log.i(TAG, "Boot complete — re-registering geofence at ($lat, $lon)")
        MqttManager.connect()
        GeofenceManager.register(context, lat, lon)
    }
}
