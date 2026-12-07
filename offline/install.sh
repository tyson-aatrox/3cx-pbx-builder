#!/usr/bin/env bash
set -euo pipefail

SRC="$(cd "$(dirname "$0")" && pwd)"
APP="${APP_DIR:-/opt/threecx-configuration-generator}"
SERVICE="${SERVICE_NAME:-threecx-configuration-generator.service}"
LEGACY_APP="${LEGACY_APP_DIR:-/opt/threecx-generator}"

if [[ $EUID -ne 0 ]]; then
  echo "ERROR: run with sudo/root." >&2
  exit 1
fi

for cmd in node npm python3 rsync; do
  command -v "$cmd" >/dev/null 2>&1 || {
    echo "ERROR: required command not found: $cmd" >&2
    exit 1
  }
done

if [[ ! -f "$SRC/server.js" || ! -f "$SRC/package.json" || ! -d "$SRC/public" ]]; then
  echo "ERROR: repository does not contain the standalone 3CX PBX Builder source." >&2
  exit 1
fi

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/templates"

for asset in backup_1_clean.zip reference-objects.xml; do
  if [[ -f "$APP/templates/$asset" ]]; then
    cp -a "$APP/templates/$asset" "$TMP/templates/$asset"
  elif [[ -f "$LEGACY_APP/templates/$asset" ]]; then
    echo "Importing $asset from legacy deployment."
    cp -a "$LEGACY_APP/templates/$asset" "$TMP/templates/$asset"
  fi
done

mkdir -p "$APP"
rsync -a --delete   --exclude '.git/'   --exclude '.github/'   --exclude 'node_modules/'   --exclude 'templates/backup_1_clean.zip'   --exclude 'templates/reference-objects.xml'   "$SRC/" "$APP/"

mkdir -p "$APP/templates"
for asset in backup_1_clean.zip reference-objects.xml; do
  [[ -f "$TMP/templates/$asset" ]] && cp -a "$TMP/templates/$asset" "$APP/templates/$asset"
done

cd "$APP"
npm ci --omit=dev
chown -R www-data:www-data "$APP"

install -m 0644 "$SRC/deploy/threecx-configuration-generator.service" "/etc/systemd/system/$SERVICE"
systemctl daemon-reload
systemctl enable "$SERVICE" >/dev/null
systemctl restart "$SERVICE"

echo
echo "3CX PBX Builder deployed."
echo "Application: $APP"
echo "Service:     $SERVICE"
echo "Listener:    127.0.0.1:4187"
echo
for asset in backup_1_clean.zip reference-objects.xml; do
  if [[ ! -f "$APP/templates/$asset" ]]; then
    echo "WARNING: missing runtime template: $APP/templates/$asset"
  fi
done
systemctl --no-pager --full status "$SERVICE" | sed -n '1,14p' || true
