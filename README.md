# Device Tracker

Self-hosted, real-time location tracker for personal Android devices. No cloud services — everything runs on your own hardware over a private [Tailscale](https://tailscale.com) mesh. Location updates fire only on significant movement (geofence exit), not continuous GPS polling, so battery impact is minimal.

Built for a Samsung Galaxy S25 Ultra. Watch integration is planned for phase 2.

---

## Architecture

```
Android phone (Kotlin app)
        │  MQTT publish  (devices/phone/location)
        ▼
Mosquitto broker — runs on laptop
        │  MQTT subscribe
        ▼
Bridge service — Node.js (SQLite + WebSocket server)
        │  WebSocket
        ▼
Browser dashboard — Leaflet map, live updates + history
```

All components (phone, laptop, any viewer) connect over Tailscale — no public exposure, no port forwarding needed.

---

## Prerequisites

| Tool | Purpose |
|------|---------|
| [Tailscale](https://tailscale.com) | Private mesh VPN — install on laptop and phone, sign in to the same account |
| [Mosquitto](https://mosquitto.org) | MQTT broker — `brew install mosquitto` |
| [Node.js](https://nodejs.org) ≥ 18 | Bridge service runtime |
| [Android Studio](https://developer.android.com/studio) | Build the Android APK |
| ADB (bundled with Android Studio) | Install APK onto the phone |

---

## Configuration

**Before building the Android app**, open `android/app/src/main/java/com/vedant/devicetracker/Config.kt` and set `MQTT_HOST` to your laptop's Tailscale IP:

```bash
tailscale ip -4   # copy the output
```

```kotlin
const val MQTT_HOST = "100.x.x.x"   // ← paste here
```

---

## Setup

### 1. Mosquitto broker (laptop)

```bash
# One-time: make executable
chmod +x broker/start.sh

# Run manually
./broker/start.sh

# Or run as a persistent background service (recommended)
brew services start mosquitto
```

> **Note:** The provided `broker/mosquitto.conf` listens on `0.0.0.0:1883` so the phone can reach it over Tailscale. No authentication is configured — the Tailscale network is the security boundary.

### 2. Bridge service (laptop)

```bash
cd bridge
npm install
node index.js

# Or as a persistent service with pm2
npm install -g pm2
pm2 start index.js --name tracker-bridge
pm2 save && pm2 startup   # survives reboots
```

### 3. Dashboard (browser)

Open `http://localhost:8080` — the bridge serves it automatically.

To access from another Tailscale device (e.g. your phone's browser): `http://<laptop-tailscale-ip>:8080`

### 4. Android app

```bash
cd android
./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

Or use **Run → Run 'app'** in Android Studio (builds + installs in one step, requires USB debugging).

---

## Android permissions (Samsung-specific)

Samsung's background process management requires manual steps beyond the standard permission dialogs:

1. **Fine location** — grant when the app prompts
2. **Background location** — must be set to **"Allow all the time"** (Samsung sends you to Settings for this)
3. **Battery** — Settings → Apps → Device Tracker → Battery → set to **Unrestricted**
4. **Adaptive Battery** — Settings → Battery → More battery settings → Adaptive battery — consider disabling for this app; Samsung will otherwise throttle geofence delivery after a day or two

Without step 3 + 4, the geofence receiver gets killed by Samsung's background manager and location updates stop.

---

## How it works

- Tap **Enable Tracking** in the app → it gets a GPS fix, publishes it immediately, and registers a 150 m geofence around your position.
- When you walk outside the geofence, Android wakes the app briefly (10–15 s): it gets a new fix, publishes it, registers a new geofence at the new position, then goes back to sleep.
- The app does **not** need to be open or in the foreground — geofence delivery is OS-managed.
- Tap **Disable Tracking** to remove the geofence and stop all background activity.

---

## Dashboard

Access at `http://localhost:8080` (or via Tailscale IP from any device on the mesh).

| Feature | How to use |
|---------|-----------|
| Live location | Updates automatically via WebSocket as new positions arrive |
| History trail | Set a From/To range in the sidebar → **Show trail** → amber overlay with start (green) and end (red) pins |
| Center map | Click **Center map on device** to fly to the current position |
| Reset data | Click **Reset all data** → deletes all location history from SQLite and clears the map |

---

## Simulating movement (testing without walking)

```bash
# Send a sequence of coordinates to fake a walk — replace with real coords near you
for coords in "51.5074,-0.1278" "51.5090,-0.1260" "51.5108,-0.1240" "51.5125,-0.1218"; do
  lat="${coords%,*}"; lon="${coords#*,}"
  mosquitto_pub -h 127.0.0.1 -t devices/phone/location \
    -m "{\"lat\":$lat,\"lon\":$lon,\"accuracy\":14,\"battery_pct\":80,\"timestamp\":$(date +%s)}"
  sleep 2
done
```

---

## Phase 2 — Watch integration

Planned: Samsung Galaxy Watch integration via the Wear OS Wearable Data Layer API. The watch will relay location through the phone over Bluetooth when in range, falling back to its own GPS when running without the phone. Same Kotlin toolchain, same MQTT pipeline.
