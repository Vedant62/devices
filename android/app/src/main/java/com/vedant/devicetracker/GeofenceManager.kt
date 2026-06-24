package com.vedant.devicetracker

import android.Manifest
import android.annotation.SuppressLint
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.util.Log
import androidx.core.content.ContextCompat
import com.google.android.gms.location.Geofence
import com.google.android.gms.location.GeofencingRequest
import com.google.android.gms.location.LocationServices

private const val TAG = "GeofenceManager"

object GeofenceManager {

    private fun pendingIntent(context: Context): PendingIntent {
        val intent = Intent(context, GeofenceReceiver::class.java).apply {
            action = "com.vedant.devicetracker.ACTION_GEOFENCE_EVENT"
        }
        return PendingIntent.getBroadcast(
            context, 0, intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
        )
    }

    @SuppressLint("MissingPermission")
    fun register(context: Context, lat: Double, lon: Double) {
        if (!hasPermissions(context)) {
            Log.e(TAG, "Missing location permissions — cannot register geofence")
            return
        }

        val geofence = Geofence.Builder()
            .setRequestId(Config.GEOFENCE_ID)
            .setCircularRegion(lat, lon, Config.GEOFENCE_RADIUS_METERS)
            .setExpirationDuration(Geofence.NEVER_EXPIRE)
            .setTransitionTypes(Geofence.GEOFENCE_TRANSITION_EXIT)
            .build()

        val request = GeofencingRequest.Builder()
            .setInitialTrigger(0) // don't fire immediately on register
            .addGeofence(geofence)
            .build()

        LocationServices.getGeofencingClient(context)
            .addGeofences(request, pendingIntent(context))
            .addOnSuccessListener { Log.i(TAG, "Geofence registered at ($lat, $lon)") }
            .addOnFailureListener { Log.e(TAG, "Geofence registration failed: ${it.message}") }

        context.getSharedPreferences(Config.PREFS_NAME, Context.MODE_PRIVATE).edit()
            .putFloat(Config.PREF_LAST_LAT, lat.toFloat())
            .putFloat(Config.PREF_LAST_LON, lon.toFloat())
            .apply()
    }

    fun remove(context: Context) {
        LocationServices.getGeofencingClient(context)
            .removeGeofences(pendingIntent(context))
            .addOnSuccessListener { Log.i(TAG, "Geofence removed") }
    }

    private fun hasPermissions(context: Context): Boolean =
        ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) ==
                PackageManager.PERMISSION_GRANTED &&
        ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_BACKGROUND_LOCATION) ==
                PackageManager.PERMISSION_GRANTED
}
