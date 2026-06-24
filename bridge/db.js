'use strict';

const Database = require('better-sqlite3');
const path = require('path');

const db = new Database(path.join(__dirname, 'locations.db'));

db.exec(`
  CREATE TABLE IF NOT EXISTS locations (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    device      TEXT    NOT NULL,
    lat         REAL    NOT NULL,
    lon         REAL    NOT NULL,
    accuracy    REAL,
    battery_pct INTEGER,
    timestamp   INTEGER NOT NULL,
    received_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_device_ts ON locations(device, timestamp DESC);
`);

const stmtInsert = db.prepare(`
  INSERT INTO locations (device, lat, lon, accuracy, battery_pct, timestamp, received_at)
  VALUES (@device, @lat, @lon, @accuracy, @battery_pct, @timestamp, @received_at)
`);

const stmtHistory = db.prepare(`
  SELECT lat, lon, accuracy, battery_pct, timestamp
  FROM locations
  WHERE device = ?
  ORDER BY timestamp DESC
  LIMIT ?
`);

const stmtLastAll = db.prepare(`
  SELECT device, lat, lon, accuracy, battery_pct, timestamp
  FROM locations
  WHERE id IN (
    SELECT MAX(id) FROM locations GROUP BY device
  )
`);

const stmtRange = db.prepare(`
  SELECT lat, lon, accuracy, battery_pct, timestamp
  FROM locations
  WHERE device = ? AND timestamp >= ? AND timestamp <= ?
  ORDER BY timestamp ASC
`);

function insert(record) {
  stmtInsert.run({ ...record, received_at: Math.floor(Date.now() / 1000) });
}

function getHistory(device, limit = 50) {
  return stmtHistory.all(device, limit).reverse();
}

function getLastForAllDevices() {
  return stmtLastAll.all();
}

function getRange(device, fromTs, toTs) {
  return stmtRange.all(device, fromTs, toTs);
}

function reset() {
  db.exec('DELETE FROM locations');
}

module.exports = { insert, getHistory, getLastForAllDevices, getRange, reset };
