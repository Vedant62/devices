package com.vedant.devicetracker

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.Uri
import android.os.BatteryManager
import android.os.Bundle
import android.provider.Settings
import android.util.Log
import android.widget.Button
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import org.json.JSONObject

private const val TAG = "MainActivity"

class MainActivity : AppCompatActivity() {

    private lateinit var btnToggle: Button
    private lateinit var tvStatus: TextView

    private val prefs by lazy { getSharedPreferences(Config.PREFS_NAME, Context.MODE_PRIVATE) }

    // ── Permission launchers ──────────────────────────────────────────────────

    private val requestFineLocation =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            if (granted) checkBackgroundLocation()
            else showStatus("Fine location permission denied. App cannot track.")
        }

    private val requestBackgroundLocation =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            if (granted) updateUi()
            else showStatus("Background location denied. Grant it manually in Settings → App → Permissions.")
        }

    // ── Lifecycle ─────────────────────────────────────────────────────────────

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        btnToggle = findViewById(R.id.btn_toggle)
        tvStatus  = findViewById(R.id.tv_status)

        btnToggle.setOnClickListener { onToggle() }
    }

    override fun onResume() {
        super.onResume()
        updateUi()
    }

    // ── Permission flow ───────────────────────────────────────────────────────

    private fun hasFineLocation() =
        ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) ==
                PackageManager.PERMISSION_GRANTED

    private fun hasBackgroundLocation() =
        ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_BACKGROUND_LOCATION) ==
                PackageManager.PERMISSION_GRANTED

    private fun checkBackgroundLocation() {
        when {
            hasBackgroundLocation() -> updateUi()
            shouldShowRequestPermissionRationale(Manifest.permission.ACCESS_BACKGROUND_LOCATION) -> {
                AlertDialog.Builder(this)
                    .setTitle("Background location needed")
                    .setMessage(
                        "The tracker fires only when you leave a 150 m zone — it does not poll GPS. " +
                        "Android requires you to set location access to \"Allow all the time\" in Settings."
                    )
                    .setPositiveButton("Open Settings") { _, _ -> openAppSettings() }
                    .setNegativeButton("Cancel", null)
                    .show()
            }
            else -> requestBackgroundLocation.launch(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
        }
    }

    private fun openAppSettings() {
        startActivity(
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.fromParts("package", packageName, null))
        )
    }

    // ── Toggle ────────────────────────────────────────────────────────────────

    private fun onToggle() {
        if (!hasFineLocation()) {
            requestFineLocation.launch(Manifest.permission.ACCESS_FINE_LOCATION)
            return
        }
        if (!hasBackgroundLocation()) {
            checkBackgroundLocation()
            return
        }

        val enabled = prefs.getBoolean(Config.PREF_TRACKING_ENABLED, false)
        if (enabled) stopTracking() else startTracking()
    }

    private fun startTracking() {
        showStatus("Getting initial location…")
        btnToggle.isEnabled = false

        CoroutineScope(Dispatchers.Main).launch {
            val location = LocationHelper.getCurrentLocation(this@MainActivity)
            if (location == null) {
                showStatus("Could not get location. Check GPS signal.")
                btnToggle.isEnabled = true
                return@launch
            }

            val payload = buildPayload(location.latitude, location.longitude,
                location.accuracy.toDouble(), getBatteryPercent())

            // Connect and publish the initial fix immediately so the dashboard
            // shows the pin as soon as tracking is enabled, not just after the
            // first geofence exit.
            MqttManager.connect(onConnected = { MqttManager.publish(payload) })

            GeofenceManager.register(this@MainActivity, location.latitude, location.longitude)

            prefs.edit()
                .putBoolean(Config.PREF_TRACKING_ENABLED, true)
                .putFloat(Config.PREF_LAST_LAT, location.latitude.toFloat())
                .putFloat(Config.PREF_LAST_LON, location.longitude.toFloat())
                .apply()

            updateUi()
            showStatus("Tracking active — position published.")
        }
    }

    private fun getBatteryPercent(): Int {
        val intent = registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
            ?: return -1
        val level = intent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
        val scale = intent.getIntExtra(BatteryManager.EXTRA_SCALE, -1)
        return if (level >= 0 && scale > 0) (level * 100 / scale) else -1
    }

    private fun buildPayload(lat: Double, lon: Double, accuracy: Double, battery: Int) =
        JSONObject().apply {
            put("lat",         lat)
            put("lon",         lon)
            put("accuracy",    accuracy)
            put("battery_pct", battery)
            put("timestamp",   System.currentTimeMillis() / 1000)
        }.toString()

    private fun stopTracking() {
        GeofenceManager.remove(this)
        MqttManager.disconnect()
        prefs.edit().putBoolean(Config.PREF_TRACKING_ENABLED, false).apply()
        updateUi()
        showStatus("Tracking stopped.")
    }

    // ── UI helpers ────────────────────────────────────────────────────────────

    private fun updateUi() {
        val enabled = prefs.getBoolean(Config.PREF_TRACKING_ENABLED, false)
        btnToggle.isEnabled = true
        btnToggle.text = if (enabled) "Disable Tracking" else "Enable Tracking"
        if (!hasFineLocation())        showStatus("Location permission required.")
        else if (!hasBackgroundLocation()) showStatus("Background location required — tap Enable to set it up.")
    }

    private fun showStatus(msg: String) {
        Log.i(TAG, msg)
        tvStatus.text = msg
    }
}
