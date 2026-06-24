'use strict';

// WS on the same host:port as the HTTP server (Express serves the dashboard).
// Falls back to localhost:8080 only when opened as a local file during dev.
const WS_URL = location.host
  ? `ws://${location.host}`
  : 'ws://localhost:8080';

const LIVE_TRAIL_MAX = 100;

// ── Map ───────────────────────────────────────────────────────────────────

const map = L.map('map').setView([20, 0], 2);

L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  maxZoom: 19,
}).addTo(map);

// ── Per-device live state ─────────────────────────────────────────────────

const devices = {};   // keyed by device name
let hasMovedMap = false;

function makeDeviceIcon(color = '#2196f3') {
  return L.divIcon({
    className: '',
    html: `<div style="width:14px;height:14px;border-radius:50%;background:${color};
                       border:2.5px solid #fff;box-shadow:0 0 8px ${color}99"></div>`,
    iconSize: [14, 14], iconAnchor: [7, 7],
  });
}

function getOrCreate(name) {
  if (devices[name]) return devices[name];
  const marker = L.marker([0, 0], { icon: makeDeviceIcon(), title: name }).addTo(map);
  const trail  = L.polyline([], { color: '#2196f3', weight: 2.5, opacity: 0.65 }).addTo(map);
  devices[name] = { marker, trail, points: [], lat: null, lon: null };
  return devices[name];
}

function applyPoint(name, { lat, lon, accuracy, battery_pct, timestamp }) {
  const dev = getOrCreate(name);
  dev.lat = lat; dev.lon = lon;

  dev.marker.setLatLng([lat, lon]);
  dev.marker.bindPopup(
    `<b>${name}</b><br>${lat.toFixed(5)}, ${lon.toFixed(5)}<br>` +
    `Updated: ${fmtTime(timestamp)}`
  );

  dev.points.push([lat, lon]);
  if (dev.points.length > LIVE_TRAIL_MAX) dev.points.shift();
  dev.trail.setLatLngs(dev.points);

  // Status bar always reflects the most recently updated device.
  el('s-device').textContent   = name;
  el('s-battery').textContent  = battery_pct != null ? `${battery_pct}%`       : '—';
  el('s-accuracy').textContent = accuracy    != null ? `±${Math.round(accuracy)} m` : '—';
  el('s-updated').textContent  = timestamp           ? fmtTime(timestamp)       : '—';
  el('s-coords').textContent   = `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
}

function centerOnDevice() {
  const devs = Object.values(devices).filter(d => d.lat !== null);
  if (!devs.length) return;
  // If only one device, fly to it; otherwise fit bounds.
  if (devs.length === 1) {
    map.flyTo([devs[0].lat, devs[0].lon], Math.max(map.getZoom(), 14));
  } else {
    map.flyToBounds(devs.map(d => [d.lat, d.lon]), { padding: [40, 40] });
  }
}

// ── History trail — smooth gradient overlay ───────────────────────────────
//
// Color encodes time: blue (earliest) → purple (midway) → red (latest).
// Overlapping to/fro paths get distinct colors automatically because they
// happen at different times within the selected window.

let histSegments = [];   // one L.polyline per GPS segment
let histMarkers  = [];

// Interpolate blue→purple→red based on progress t ∈ [0,1].
function trailColor(t) {
  const stops = [
    [0.0,  [33,  150, 243]],  // #2196f3 blue
    [0.5,  [142, 36,  170]],  // #8e24aa purple
    [1.0,  [244, 67,  54 ]],  // #f44336 red
  ];
  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, c0] = stops[i];
    const [t1, c1] = stops[i + 1];
    if (t <= t1) {
      const s = (t - t0) / (t1 - t0);
      const r = Math.round(c0[0] + (c1[0] - c0[0]) * s);
      const g = Math.round(c0[1] + (c1[1] - c0[1]) * s);
      const b = Math.round(c0[2] + (c1[2] - c0[2]) * s);
      return `rgb(${r},${g},${b})`;
    }
  }
  return 'rgb(244,67,54)';
}

// Catmull-Rom spline: smooth interpolated points for the segment p1→p2,
// using p0 and p3 as neighbouring control points.
function catmullRomSegment(p0, p1, p2, p3, steps = 24) {
  const pts = [];
  for (let k = 0; k <= steps; k++) {
    const t = k / steps, t2 = t * t, t3 = t2 * t;
    pts.push([
      0.5 * ((2*p1[0]) + (-p0[0]+p2[0])*t + (2*p0[0]-5*p1[0]+4*p2[0]-p3[0])*t2 + (-p0[0]+3*p1[0]-3*p2[0]+p3[0])*t3),
      0.5 * ((2*p1[1]) + (-p0[1]+p2[1])*t + (2*p0[1]-5*p1[1]+4*p2[1]-p3[1])*t2 + (-p0[1]+3*p1[1]-3*p2[1]+p3[1])*t3),
    ]);
  }
  return pts;
}

function clearTrail() {
  histSegments.forEach(s => map.removeLayer(s));
  histSegments = [];
  histMarkers.forEach(m => map.removeLayer(m));
  histMarkers = [];
  el('hist-status').textContent = '';
  el('hist-legend').style.display = 'none';
  el('btn-clear-trail').disabled = true;
}

async function showTrail() {
  const device = el('hist-device').value.trim();
  const from   = el('hist-from').value;
  const to     = el('hist-to').value;

  if (!device || !from || !to) {
    el('hist-status').textContent = 'Fill in device, from, and to.';
    return;
  }

  const fromEpoch = Math.floor(new Date(from).getTime() / 1000);
  const toEpoch   = Math.floor(new Date(to).getTime()   / 1000);

  if (fromEpoch >= toEpoch) {
    el('hist-status').textContent = '"From" must be before "To".';
    return;
  }

  el('hist-status').textContent = 'Loading…';
  el('btn-show-trail').disabled = true;

  try {
    const res = await fetch(
      `/api/history?device=${encodeURIComponent(device)}&from=${fromEpoch}&to=${toEpoch}`
    );
    const points = await res.json();

    clearTrail();

    if (!points.length) {
      el('hist-status').textContent = 'No data in this range.';
      return;
    }

    const ll = points.map(p => [p.lat, p.lon]);
    const n  = ll.length;

    // ── Road snapping via OSRM map-matching ──────────────────────────────────
    // Coordinates are sent to OSRM's public server. Falls back to Catmull-Rom
    // if OSRM is unreachable, returns an error, or there are >100 points.
    let pathCoords;
    let matchLabel = '· raw GPS';

    if (n <= 100) {
      try {
        const coordStr = points.map(p => `${p.lon},${p.lat}`).join(';');
        const tsStr    = points.map(p => p.timestamp).join(';');
        const osrmRes  = await fetch(
          `https://router.project-osrm.org/match/v1/driving/${coordStr}` +
          `?timestamps=${tsStr}&overview=full&geometries=geojson`,
          { signal: AbortSignal.timeout(8000) }
        );
        const osrm = await osrmRes.json();
        if (osrm.code === 'Ok' && osrm.matchings?.length) {
          // Concatenate all matched segments (OSRM may split on gaps).
          pathCoords = osrm.matchings.flatMap(m =>
            m.geometry.coordinates.map(([lon, lat]) => [lat, lon])
          );
          matchLabel = '· road-matched';
        }
      } catch { /* timeout or offline — fall through to Catmull-Rom */ }
    }

    // Catmull-Rom fallback: smooth curves through raw GPS points.
    if (!pathCoords) {
      pathCoords = [];
      for (let i = 0; i < n - 1; i++) {
        const p0 = ll[Math.max(0, i - 1)], p1 = ll[i];
        const p2 = ll[i + 1], p3 = ll[Math.min(n - 1, i + 2)];
        catmullRomSegment(p0, p1, p2, p3).forEach(pt => pathCoords.push(pt));
      }
      pathCoords.push(ll[n - 1]);
    }

    // ── Draw gradient in 20 equal-sized chunks ────────────────────────────────
    const NUM_CHUNKS = 20;
    const chunkSize  = Math.ceil(pathCoords.length / NUM_CHUNKS);
    for (let i = 0; i < NUM_CHUNKS; i++) {
      const slice = pathCoords.slice(i * chunkSize, (i + 1) * chunkSize + 1);
      if (slice.length < 2) continue;
      histSegments.push(
        L.polyline(slice, {
          color: trailColor(i / (NUM_CHUNKS - 1)),
          weight: 4, opacity: 0.92, lineJoin: 'round', lineCap: 'round',
        }).addTo(map)
      );
    }

    // ── Start / end pins ──────────────────────────────────────────────────────
    const pinIcon = (color, label, ts) => L.marker(
      [points[label === 'Start' ? 0 : n - 1].lat,
       points[label === 'Start' ? 0 : n - 1].lon],
      { icon: L.divIcon({
          className: '',
          html: `<div style="width:13px;height:13px;border-radius:50%;background:${color};
                             border:2.5px solid #fff;box-shadow:0 0 7px ${color}bb"></div>`,
          iconSize: [13,13], iconAnchor: [6.5,6.5],
        }),
      }
    ).bindPopup(`<b>${label}</b><br>${fmtTime(ts)}`).addTo(map);

    histMarkers = [
      pinIcon(trailColor(0), 'Start', points[0].timestamp),
      pinIcon(trailColor(1), 'End',   points[n - 1].timestamp),
    ];

    map.flyToBounds(L.latLngBounds(pathCoords), { padding: [40, 40], maxZoom: 16 });

    el('hist-status').textContent = `${n} point${n !== 1 ? 's' : ''} ${matchLabel}`;
    el('hist-legend').style.display = 'block';
    el('btn-clear-trail').disabled = false;
  } catch (err) {
    el('hist-status').textContent = `Error: ${err.message}`;
  } finally {
    el('btn-show-trail').disabled = false;
  }
}

// ── Reset ─────────────────────────────────────────────────────────────────

async function resetDB() {
  if (!confirm('Delete all location history? This cannot be undone.')) return;
  try {
    await fetch('/api/reset', { method: 'POST' });
    // The server will broadcast { type:'reset' } — handleReset() clears visuals.
  } catch (err) {
    alert(`Reset failed: ${err.message}`);
  }
}

function handleReset() {
  clearTrail();
  for (const dev of Object.values(devices)) {
    map.removeLayer(dev.marker);
    map.removeLayer(dev.trail);
  }
  Object.keys(devices).forEach(k => delete devices[k]);
  hasMovedMap = false;
  ['s-device','s-battery','s-accuracy','s-updated','s-coords'].forEach(id => {
    el(id).textContent = '—';
  });
}

// ── Device selector population ────────────────────────────────────────────

async function populateDeviceSelector() {
  try {
    const devs = await fetch('/api/devices').then(r => r.json());
    const sel  = el('hist-device');
    sel.innerHTML = '';
    if (!devs.length) {
      sel.innerHTML = '<option value="">No devices yet</option>';
      return;
    }
    for (const d of devs) {
      const opt = document.createElement('option');
      opt.value = opt.textContent = d.device;
      sel.appendChild(opt);
    }
  } catch { /* bridge not up yet; leave default */ }
}

// ── WebSocket ─────────────────────────────────────────────────────────────

let ws, reconnectDelay = 1000;

function connect() {
  setConn('reconnecting', 'Connecting…');
  ws = new WebSocket(WS_URL);

  ws.onopen = () => {
    reconnectDelay = 1000;
    setConn('connected', 'Connected');
    populateDeviceSelector();
  };

  ws.onmessage = ({ data }) => {
    let msg;
    try { msg = JSON.parse(data); } catch { return; }

    if (msg.type === 'history') {
      for (const p of msg.points) applyPoint(msg.device, p);
      if (!hasMovedMap && msg.points.length) {
        const last = msg.points[msg.points.length - 1];
        map.setView([last.lat, last.lon], 14);
        hasMovedMap = true;
      }
    } else if (msg.type === 'location') {
      applyPoint(msg.device, msg);
      if (!hasMovedMap) {
        map.setView([msg.lat, msg.lon], 14);
        hasMovedMap = true;
      }
    } else if (msg.type === 'reset') {
      handleReset();
    }
  };

  ws.onclose = () => {
    setConn('disconnected', 'Disconnected — retrying…');
    setTimeout(connect, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 2, 30_000);
  };

  ws.onerror = () => ws.close();
}

function setConn(cls, label) {
  el('conn-dot').className   = cls;
  el('conn-label').textContent = label;
}

// ── Init ──────────────────────────────────────────────────────────────────

function el(id) { return document.getElementById(id); }

function fmtTime(epoch) {
  if (!epoch) return '—';
  return new Date(epoch * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function toInputValue(date) {
  const pad = n => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

// Sensible defaults: last 24 h.
const now = new Date();
el('hist-to').value   = toInputValue(now);
el('hist-from').value = toInputValue(new Date(now - 24 * 60 * 60 * 1000));

// Expose functions called from inline onclick handlers.
window.centerOnDevice = centerOnDevice;
window.showTrail      = showTrail;
window.clearTrail     = clearTrail;
window.resetDB        = resetDB;

connect();
