#!/usr/bin/env bash
# Point an installed RUBIK Pi board at a new observation receiver (http or https) in one step.
# Copy this script and rubik_pi/board_local_code/src/field_capture/board.py to the board, then on the board:
#   sudo ./use_receiver.sh http://35.216.101.6/v1/observations
# It replaces board.py when one is next to this script (needed once for plain-HTTP receivers),
# rewrites the receiver URL in the existing upload settings, restarts the service and rolls back on failure.
# The upload token is kept; it must match RUBIK_FIELD_UPLOAD_TOKEN on the server.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run with sudo." >&2; exit 1; }
url=${1:-}
case $url in
  http://*/v1/observations|https://*/v1/observations) ;;
  *) echo "Usage: sudo $0 http://SERVER/v1/observations" >&2; exit 1 ;;
esac

app=/opt/rubik-field-capture
service=rubik-field-capture.service
here=$(cd "$(dirname "$0")" && pwd)
backup=$app/backup/receiver-$(date +%Y%m%d-%H%M%S)
mkdir -p "$backup"
cp -p "$app/src/field_capture/board.py" "$backup/board.py"

mapfile -t files < <(grep -lE "https?://[^ \"']*/v1/observations" \
  /etc/systemd/system/$service.d/*.conf /etc/rubik-field-observation-upload.env /etc/rubik-field-capture.env 2>/dev/null || true)
[ ${#files[@]} -gt 0 ] || { echo "No existing upload setting (…/v1/observations) was found on this board." >&2; exit 1; }
for file in "${files[@]}"; do
  cp -p "$file" "$backup/"
  sed -i -E "s#https?://[^ \"']*/v1/observations#$url#g" "$file"
  echo "receiver updated in $file"
done
if [ -f "$here/board.py" ]; then
  install -m 0644 "$here/board.py" "$app/src/field_capture/board.py"
  echo "board.py updated"
fi

restore() {
  echo "Service did not start; restoring the previous settings." >&2
  cp -p "$backup/board.py" "$app/src/field_capture/board.py"
  for file in "${files[@]}"; do cp -p "$backup/$(basename "$file")" "$file"; done
  systemctl daemon-reload
  systemctl restart $service
  exit 1
}
systemctl daemon-reload
systemctl restart $service || restore
sleep 5
systemctl is-active --quiet $service || restore
echo "Done. Uploads now go to $url (backup: $backup)"
