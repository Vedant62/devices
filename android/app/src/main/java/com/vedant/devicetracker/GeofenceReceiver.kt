package com.vedant.devicetracker

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import androidx.core.content.ContextCompat
import com.google.android.gms.location.GeofenceStatusCodes
import com.google.android.gms.location.GeofencingEvent
import com.google.android.gms.location.Geofence

private const val TAG = "GeofenceReceiver"

class GeofenceReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val event = GeofencingEvent.fromIntent(intent) ?: return

        if (event.hasError()) {
            Log.e(TAG, "Geofence error: ${GeofenceStatusCodes.getStatusCodeString(event.errorCode)}")
            return
        }

        if (event.geofenceTransition != Geofence.GEOFENCE_TRANSITION_EXIT) return

        Log.i(TAG, "Geofence exit — starting location foreground service")

        // Delegate all async work to the foreground service, which can safely call
        // getCurrentLocation() on Android 12+ without background execution limits.
        val serviceIntent = Intent(context, LocationForegroundService::class.java)
        ContextCompat.startForegroundService(context, serviceIntent)
    }
}
