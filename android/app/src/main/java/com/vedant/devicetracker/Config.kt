package com.vedant.devicetracker

object Config {
    // ── MQTT ──────────────────────────────────────────────────────────────────
    // Set this to your laptop's Tailscale IP: run `tailscale ip -4` on the laptop.
    const val MQTT_HOST = "YOUR_LAPTOP_TAILSCALE_IP"  // run: tailscale ip -4
    const val MQTT_PORT = 1883
    const val MQTT_CLIENT_ID = "phone"
    const val MQTT_TOPIC_LOCATION = "devices/phone/location"
    const val MQTT_TOPIC_STATUS   = "devices/phone/status"

    // ── Geofencing ────────────────────────────────────────────────────────────
    const val GEOFENCE_RADIUS_METERS = 150f
    const val GEOFENCE_ID = "phone-home"

    // ── Location fix ─────────────────────────────────────────────────────────
    const val LOCATION_TIMEOUT_MS = 10_000L

    // ── SharedPreferences ────────────────────────────────────────────────────
    const val PREFS_NAME = "tracker_prefs"
    const val PREF_TRACKING_ENABLED = "tracking_enabled"
    const val PREF_LAST_LAT  = "last_lat"
    const val PREF_LAST_LON  = "last_lon"
}
