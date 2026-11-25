# Runs the signal/place/route server (live_ped_nav/server) for the RUBIK field app.
#
#   powershell -ExecutionPolicy Bypass -File rubik_pi\server\run_server.ps1          # real APIs
#   powershell -ExecutionPolicy Bypass -File rubik_pi\server\run_server.ps1 --mock   # no API calls
#
# The server listens on 127.0.0.1:8000. Tailscale Serve on this PC forwards
# tailnet port 8000 to it (tailnet only), so phones on the same tailnet reach
# http://<this PC's Tailscale IP>:8000. Keys are read from live_ped_nav/.env.
$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..\..')
Set-Location $root
if (-not ($args -contains '--mock') -and -not (Test-Path '.env')) {
    throw "live_ped_nav\.env is missing. Add TDATA_SIGNAL_API_KEY, NAVER_SEARCH_CLIENT_ID and NAVER_SEARCH_CLIENT_SECRET."
}
# The server reads JSON with the default encoding; force UTF-8 on Korean Windows (cp949).
$env:PYTHONUTF8 = '1'
python -m server.signals @args
