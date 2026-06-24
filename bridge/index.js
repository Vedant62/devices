'use strict';

const path = require('path');
const express = require('express');
const { WebSocketServer } = require('ws');
const mqtt = require('mqtt');
const db = require('./db');

const PORT     = parseInt(process.env.PORT     || '8080', 10);
const MQTT_URL = process.env.MQTT_URL           || 'mqtt://127.0.0.1:1883';

// ── Express ────────────────────────────────────────────────────────────────

const app = express();
app.use(express.json());

// Serve the dashboard from the sibling directory so there are no file:// issues.
app.use(express.static(path.join(__dirname, '../dashboard')));

app.get('/api/devices', (_req, res) => {
  res.json(db.getLastForAllDevices());
});

app.get('/api/history', (req, res) => {
  const { device, from, to } = req.query;
  if (!device || !from || !to) {
    return res.status(400).json({ error: 'device, from, and to are required' });
  }
  res.json(db.getRange(device, parseInt(from, 10), parseInt(to, 10)));
});

app.post('/api/reset', (_req, res) => {
  db.reset();
  broadcast({ type: 'reset' });
  console.log('Database reset');
  res.json({ ok: true });
});

// ── HTTP + WebSocket on the same port ──────────────────────────────────────

const server = app.listen(PORT, () =>
  console.log(`Bridge → http://localhost:${PORT}  (dashboard + API + WebSocket)`)
);

const wss = new WebSocketServer({ server });

function broadcast(msg) {
  const text = JSON.stringify(msg);
  for (const client of wss.clients) {
    if (client.readyState === 1 /* OPEN */) client.send(text);
  }
}

wss.on('connection', (ws) => {
  // Send recent history for every known device so the dashboard has an
  // immediate trail without waiting for the next live event.
  for (const row of db.getLastForAllDevices()) {
    const points = db.getHistory(row.device, 50);
    ws.send(JSON.stringify({ type: 'history', device: row.device, points }));
  }
});

// ── MQTT ────────────────────────────────────────────────────────────────────

const mqttClient = mqtt.connect(MQTT_URL, {
  clientId: 'device-tracker-bridge',
  clean: true,
  reconnectPeriod: 3000,
});

mqttClient.on('connect', () => {
  console.log(`MQTT connected to ${MQTT_URL}`);
  mqttClient.subscribe('devices/+/location', { qos: 1 }, (err) => {
    if (err) console.error('Subscribe error:', err.message);
  });
});

mqttClient.on('error', (err) => console.error('MQTT error:', err.message));

mqttClient.on('message', (topic, payload) => {
  const device = topic.split('/')[1];

  let data;
  try {
    data = JSON.parse(payload.toString());
  } catch {
    console.warn(`Malformed payload on ${topic}`);
    return;
  }

  const record = {
    device,
    lat:         data.lat,
    lon:         data.lon,
    accuracy:    data.accuracy    ?? null,
    battery_pct: data.battery_pct ?? null,
    timestamp:   data.timestamp   ?? Math.floor(Date.now() / 1000),
  };

  db.insert(record);
  broadcast({ type: 'location', ...record });
  console.log(`[${device}] lat=${record.lat} lon=${record.lon} bat=${record.battery_pct}%`);
});
