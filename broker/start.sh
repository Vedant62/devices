#!/bin/bash
set -e

CONF="$(cd "$(dirname "$0")" && pwd)/mosquitto.conf"

if ! command -v mosquitto &>/dev/null; then
  echo "mosquitto not found — run: brew install mosquitto"
  exit 1
fi

mkdir -p /usr/local/var/lib/mosquitto
echo "Starting Mosquitto with $CONF"
exec mosquitto -c "$CONF"
