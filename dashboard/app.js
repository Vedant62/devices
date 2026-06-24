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

// ── History trail (separate amber overlay) ────────────────────────────────

let histTrail   = null;
let histMarkers = [];

function clearTrail() {
  if (histTrail)   { map.removeLayer(histTrail); histTrail = null; }
  histMarkers.forEach(m => map.removeLayer(m));
  histMarkers = [];
  el('hist-status').textContent = '';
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

    const latlngs = points.map(p => [p.lat, p.lon]);

    histTrail = L.polyline(latlngs, { color: '#ff9800', weight: 3, opacity: 0.85 }).addTo(map);

    const pinIcon = (color, label) => L.divIcon({
      className: '',
      html: `<div style="width:12px;height:12px;border-radius:50%;background:${color};
                         border:2px solid #fff;box-shadow:0 0 6px ${color}99"
                  title="${label}"></div>`,
      iconSize: [12, 12], iconAnchor: [6, 6],
    });

    const first = points[0], last = points[points.length - 1];

    const mStart = L.marker([first.lat, first.lon], { icon: pinIcon('#4caf50', 'Start') })
      .bindPopup(`<b>Start</b><br>${fmtTime(first.timestamp)}`)
      .addTo(map);

    const mEnd = L.marker([last.lat, last.lon], { icon: pinIcon('#f44336', 'End') })
      .bindPopup(`<b>End</b><br>${fmtTime(last.timestamp)}`)
      .addTo(map);

    histMarkers = [mStart, mEnd];

    map.flyToBounds(histTrail.getBounds(), { padding: [40, 40], maxZoom: 16 });

    el('hist-status').textContent = `${points.length} point${points.length !== 1 ? 's' : ''}`;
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
