#!/usr/bin/env bash
# Deploy the API server from this working tree to the project VM.
# Run from the repository root in WSL, Linux or macOS (not Git Bash: it cannot protect the key file):
#   bash rubik_pi/server/deploy.sh             # upload code, restart, check /health
#   bash rubik_pi/server/deploy.sh --with-db   # also upload mobile/assets/walk_network_seoul_v2.db (64 MB)
#   bash rubik_pi/server/deploy.sh --setup     # first time on a fresh Debian VM: venv, facilities, systemd service
# Secrets never leave the VM: ~/live-ped-nav/app/.env (API keys) and ~/live-ped-nav/field-upload.env (board token).
# Settings (environment variables): DEPLOY_HOST, DEPLOY_KEY, DEPLOY_KNOWN_HOSTS, DEPLOY_FACILITIES.
set -euo pipefail

HOST=${DEPLOY_HOST:-sw518221@35.216.101.6}
KEY=${DEPLOY_KEY:-server_key/vm-claude-2026-12-01.key}
KNOWN=${DEPLOY_KNOWN_HOSTS:-server_key/gcp-known-hosts}
FACILITIES=${DEPLOY_FACILITIES:-rubik_pi/server/facilities}   # OA-21210.json and OA-21213.json, needed for --setup only
WITH_DB=0; SETUP=0
for arg in "$@"; do
  case $arg in
    --with-db) WITH_DB=1 ;;
    --setup) SETUP=1; WITH_DB=1 ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done
[ -f server/signals.py ] || { echo "run from the live_ped_nav repository root" >&2; exit 2; }

work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
cp "$KEY" "$work/key"; chmod 600 "$work/key"
ssh_vm() { ssh -i "$work/key" -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes \
  -o UserKnownHostsFile="$KNOWN" "$HOST" "$@"; }

# Same layout as on the VM: ~/live-ped-nav/app/{server,demos,mobile/assets,facilities,run_budgeted_signals.py}
app="$work/stage/app"; mkdir -p "$app/server" "$app/demos" "$app/mobile/assets"
for file in server/*.py; do case $(basename "$file") in test_*) ;; *) cp "$file" "$app/server/" ;; esac; done
cp demos/live_signal_map.py demos/live_ped_signal_demo.py "$app/demos/"
cp rubik_pi/server/run_budgeted_signals.py "$app/"
cp mobile/assets/intersections.json "$app/mobile/assets/"
# Surveyed crosswalk links; server/routing.py reads it at start-up next to the default walking network.
cp mobile/assets/crosswalk_axes.json "$app/mobile/assets/"
[ $WITH_DB = 1 ] && cp mobile/assets/walk_network_seoul_v2.db "$app/mobile/assets/"
if [ $SETUP = 1 ]; then
  mkdir -p "$app/facilities"
  cp "$FACILITIES/OA-21210.json" "$FACILITIES/OA-21213.json" "$app/facilities/"
fi
echo "uploading $(du -sh "$work/stage" | cut -f1) to $HOST"
tar -C "$work/stage" -cf - app | ssh_vm 'umask 077; mkdir -p ~/live-ped-nav && tar -xf - -C ~/live-ped-nav'

ssh_vm "SETUP=$SETUP bash -s" <<'REMOTE'
set -euo pipefail
base=$HOME/live-ped-nav
if [ "$SETUP" = 1 ]; then
  [ -d "$base/venv" ] || python3 -m venv "$base/venv"
  "$base/venv/bin/pip" install --quiet --disable-pip-version-check requests python-dotenv pillow
  [ -f "$base/app/.env" ] || echo "WARNING: create $base/app/.env (TDATA_SIGNAL_API_KEY, NAVER_SEARCH_CLIENT_ID, NAVER_SEARCH_CLIENT_SECRET, SEOUL_SUBWAY_API_KEY)"
  [ -f "$base/field-upload.env" ] || { echo "RUBIK_FIELD_UPLOAD_TOKEN=" > "$base/field-upload.env"; echo "WARNING: set RUBIK_FIELD_UPLOAD_TOKEN in $base/field-upload.env (same value as the board)"; }
  sudo tee /etc/systemd/system/live-ped-nav.service >/dev/null <<UNIT
[Unit]
Description=Live Ped Nav API (routes, signals, places, subway, field observations)
After=network-online.target
Wants=network-online.target

[Service]
Type=exec
User=$(id -un)
Group=$(id -gn)
WorkingDirectory=$base/app
EnvironmentFile=$base/field-upload.env
Environment=PYTHONUTF8=1 PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
ExecStart=$base/venv/bin/python $base/app/run_budgeted_signals.py --host 0.0.0.0 --port 80 --walkability-db $base/walkability-events.sqlite3 --walkability-footbridges $base/app/facilities/OA-21210.json --walkability-underpasses $base/app/facilities/OA-21213.json
AmbientCapabilities=CAP_NET_BIND_SERVICE
CapabilityBoundingSet=CAP_NET_BIND_SERVICE
NoNewPrivileges=yes
UMask=0077
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
UNIT
  sudo systemctl daemon-reload
  sudo systemctl enable live-ped-nav.service
fi
sudo systemctl restart live-ped-nav.service
for i in $(seq 1 60); do
  if curl -fs -o /dev/null http://127.0.0.1/health; then
    echo "server is up: $(curl -s http://127.0.0.1/health)"
    exit 0
  fi
  sleep 1
done
echo "server did not answer; last log lines:"
sudo journalctl -u live-ped-nav.service -n 20 --no-pager
exit 1
REMOTE
