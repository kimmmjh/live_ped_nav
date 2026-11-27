#!/usr/bin/env bash
# RUBIK Pi 3 현장 촬영 서비스 설치·갱신 스크립트
#
# 기본 Ubuntu 24.04와 Tailscale만 설치된 보드에서 실행한다. 설치 묶음을 푼 폴더에서:
#   sudo ./install.sh                     # 설치 또는 갱신
#   sudo ./install.sh --check             # 바꾸지 않고 준비 상태만 확인
#   sudo ./install.sh --board-id rubik-02 --hotspot 'S24U'
# 다시 실행하면 코드와 런타임만 갱신하고 연결 키·보드 ID·모델 설정은 유지한다.
set -euo pipefail

APP_ROOT=/opt/rubik-field-capture
ORT_NAME=onnxruntime-qnn-1.23.0
ORT_PATH="$APP_ROOT/runtime/$ORT_NAME"
ENV_FILE=/etc/rubik-field-capture.env
UNIT_NAME=rubik-field-capture.service
UNIT_FILE=/etc/systemd/system/$UNIT_NAME
PORT=8765
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

CHECK_ONLY=0
APP_RESULT=0
NEW_KEY=0
BOARD_ID=""
DEVICE=""
YAW=""
HOTSPOT=""

usage() {
  sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//'
  cat <<'EOF'
옵션:
  --board-id ID      보드 이름 (기본: 기존 값, 없으면 호스트 이름)
  --device PATH      카메라 장치 (기본: C922 자동 검색)
  --yaw DEG          진행 방향 기준 카메라 방향 (기본: 90, 오른쪽)
  --hotspot SSID     휴대폰 핫스팟을 자동 연결 프로필로 등록 (비밀번호를 물어본다)
  --new-key          앱 연결 키를 새로 만든다 (기존 앱 연결은 다시 입력해야 한다)
  --check            설치하지 않고 준비 상태만 확인한다
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --check) CHECK_ONLY=1 ;;
    --new-key) NEW_KEY=1 ;;
    --app-result) APP_RESULT=1 ;;  # 휴대폰 앱 설치용: 마지막 줄에 결과를 기계가 읽는 형식으로 출력
    --board-id) BOARD_ID="${2:?보드 이름이 필요합니다}"; shift ;;
    --device) DEVICE="${2:?카메라 장치가 필요합니다}"; shift ;;
    --yaw) YAW="${2:?카메라 방향이 필요합니다}"; shift ;;
    --hotspot) HOTSPOT="${2:?핫스팟 이름이 필요합니다}"; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "알 수 없는 옵션: $1" >&2; usage >&2; exit 2 ;;
  esac
  shift
done

step() { printf '\n== %s\n' "$*"; }
ok() { printf '  [확인] %s\n' "$*"; }
warn() { printf '  [주의] %s\n' "$*"; }
fail() { printf '  [실패] %s\n' "$*" >&2; exit 1; }

PROBLEMS=0
need() {  # need <설명> <명령...>: --check에서는 결과만 기록한다
  local label="$1"; shift
  if "$@" >/dev/null 2>&1; then ok "$label"; else
    if [ "$CHECK_ONLY" = 1 ]; then warn "$label 없음"; PROBLEMS=$((PROBLEMS + 1)); else fail "$label 없음"; fi
  fi
}

[ "$(id -u)" = 0 ] || fail "sudo로 실행해 주세요: sudo $0 $*"
for item in src/field_capture/board.py "runtime/$ORT_NAME/onnxruntime" rubik-field-capture.service; do
  [ -e "$HERE/$item" ] || fail "설치 묶음에 $item 이(가) 없습니다. 묶음을 푼 폴더에서 실행해 주세요."
done

step "1. 운영체제"
. /etc/os-release
[ "$(uname -m)" = aarch64 ] && ok "aarch64" || warn "aarch64가 아닙니다: $(uname -m)"
[ "${VERSION_ID:-}" = "24.04" ] && ok "Ubuntu 24.04" || warn "검증한 버전은 Ubuntu 24.04입니다 (현재 ${PRETTY_NAME:-알 수 없음})"
command -v tailscale >/dev/null && ok "Tailscale $(tailscale version 2>/dev/null | head -1)" || warn "Tailscale이 없습니다. 같은 Wi-Fi·핫스팟에서는 없어도 됩니다."

step "2. 패키지"
APT_PACKAGES=(python3-opencv python3-numpy python3-pil curl openssl network-manager)
QNN_PACKAGES=(qairt-libs qairt-dsp-binaries qcom-fastrpc1)
missing=()
for pkg in "${APT_PACKAGES[@]}" "${QNN_PACKAGES[@]}"; do
  dpkg-query -W -f='${Status}' "$pkg" 2>/dev/null | grep -q "install ok installed" || missing+=("$pkg")
done
if [ ${#missing[@]} -eq 0 ]; then ok "필요한 패키지가 모두 설치되어 있습니다"
elif [ "$CHECK_ONLY" = 1 ]; then warn "설치할 패키지: ${missing[*]}"; PROBLEMS=$((PROBLEMS + 1))
else
  apt-get update
  if ! apt-cache policy qairt-libs 2>/dev/null | grep -q "Candidate: [0-9]"; then
    echo "  Qualcomm PPA를 등록합니다 (ppa:ubuntu-qcom-iot/qcom-ppa)"
    DEBIAN_FRONTEND=noninteractive apt-get install -y software-properties-common
    add-apt-repository -y ppa:ubuntu-qcom-iot/qcom-ppa
    apt-get update
  fi
  DEBIAN_FRONTEND=noninteractive apt-get install -y "${missing[@]}"
  ok "설치: ${missing[*]}"
fi
need "QNN HTP 라이브러리 (/usr/lib/libQnnHtp.so)" test -e /usr/lib/libQnnHtp.so
if [ -e /dev/fastrpc-cdsp ]; then ok "DSP 장치 (/dev/fastrpc-cdsp)"; else
  warn "/dev/fastrpc-cdsp가 없습니다. 패키지 설치 직후라면 재부팅 후 다시 실행해 주세요."; PROBLEMS=$((PROBLEMS + 1))
fi

step "3. 카메라"
if [ -z "$DEVICE" ] && [ -f "$ENV_FILE" ]; then
  DEVICE="$(sed -n 's/^RUBIK_FIELD_DEVICE=//p' "$ENV_FILE" | tail -1)"
  [ -n "$DEVICE" ] && [ ! -e "$DEVICE" ] && { warn "기존 설정의 카메라($DEVICE)가 없어 다시 찾습니다"; DEVICE=""; }
fi
if [ -z "$DEVICE" ]; then
  DEVICE="$(ls /dev/v4l/by-id/*C922*video-index0 2>/dev/null | head -1 || true)"
  [ -n "$DEVICE" ] || DEVICE="$(ls /dev/v4l/by-id/*video-index0 2>/dev/null | head -1 || true)"
fi
if [ -n "$DEVICE" ] && [ -e "$DEVICE" ]; then ok "카메라: $DEVICE"
else
  warn "USB 카메라를 찾지 못했습니다. C922를 연결한 뒤 다시 실행하거나 --device로 지정해 주세요."
  [ "$CHECK_ONLY" = 1 ] && PROBLEMS=$((PROBLEMS + 1)) || DEVICE=/dev/video0
fi

if [ "$CHECK_ONLY" = 1 ]; then
  step "4. 기존 설치"
  [ -f "$APP_ROOT/src/field_capture/board.py" ] && ok "보드 코드: $APP_ROOT/src/field_capture" || warn "보드 코드 미설치"
  [ -d "$ORT_PATH/onnxruntime" ] && ok "ONNX Runtime QNN: $ORT_PATH" || warn "ONNX Runtime QNN 미설치"
  [ -f "$ENV_FILE" ] && ok "환경 파일: $ENV_FILE" || warn "환경 파일 없음"
  systemctl is-active --quiet "$UNIT_NAME" && ok "서비스 실행 중" || warn "서비스가 실행 중이 아닙니다"
  printf '\n점검 완료: 조치할 항목 %d개. 설치하려면 --check 없이 실행해 주세요.\n' "$PROBLEMS"
  exit 0
fi

step "4. 보드 코드와 런타임"
stamp="$(date +%Y%m%d-%H%M%S)"
if [ -d "$APP_ROOT/src/field_capture" ]; then
  backup="$APP_ROOT/backup/$stamp-before-setup"
  install -d -m 0755 "$backup"
  cp -a "$APP_ROOT/src/field_capture" "$backup/"
  [ -f "$ENV_FILE" ] && cp -a "$ENV_FILE" "$backup/"
  [ -f "$UNIT_FILE" ] && cp -a "$UNIT_FILE" "$backup/"
  ok "기존 코드·설정 백업: $backup"
fi
install -d -m 0755 "$APP_ROOT/src/field_capture" "$APP_ROOT/runtime"
install -m 0644 "$HERE"/src/field_capture/*.py "$APP_ROOT/src/field_capture/"
if [ ! -d "$ORT_PATH" ] || ! diff -rq "$HERE/runtime/$ORT_NAME" "$ORT_PATH" >/dev/null 2>&1; then
  rm -rf "$ORT_PATH.new"
  cp -r "$HERE/runtime/$ORT_NAME" "$ORT_PATH.new"
  rm -rf "$ORT_PATH"
  mv "$ORT_PATH.new" "$ORT_PATH"
  chmod -R a+rX "$ORT_PATH"
fi
ok "코드: $APP_ROOT/src/field_capture, 런타임: $ORT_PATH"
cd "$APP_ROOT"
PYTHONPATH="$ORT_PATH" python3 -B - <<'PY' || fail "Python 모듈 확인에 실패했습니다"
import cv2, numpy, PIL, onnxruntime as ort
providers = ort.get_available_providers()
assert "QNNExecutionProvider" in providers, providers
import src.field_capture.board  # noqa: F401  (코드 문법·의존성 확인)
print(f"  [확인] OpenCV {cv2.__version__}, NumPy {numpy.__version__}, Pillow {PIL.__version__}, ONNX Runtime {ort.__version__} QNN")
PY

step "5. 환경 파일과 앱 연결 키"
# 기존 값: 환경 파일을 먼저 보고, 없으면 설치된 서비스의 Environment= 기본값을 본다.
existing() {
  local value=""
  [ -f "$ENV_FILE" ] && value="$(sed -n "s/^$1=//p" "$ENV_FILE" | tail -1)"
  if [ -z "$value" ] && [ -f "$UNIT_FILE" ]; then
    value="$(systemctl show -p Environment --value "$UNIT_NAME" 2>/dev/null | tr ' ' '\n' | sed -n "s/^$1=//p" | tail -1)"
  fi
  printf '%s' "$value"
}
TOKEN="$(existing RUBIK_FIELD_CONTROL_TOKEN)"
if [ -z "$TOKEN" ] || [ "$NEW_KEY" = 1 ]; then TOKEN="$(openssl rand -hex 32)"; KEY_STATE="새로 만듦"; else KEY_STATE="기존 키 유지"; fi
[ -n "$BOARD_ID" ] || BOARD_ID="$(existing RUBIK_FIELD_BOARD_ID)"
[ -n "$BOARD_ID" ] || BOARD_ID="$(hostname -s)"
[[ "$BOARD_ID" =~ ^[A-Za-z0-9._-]{1,64}$ ]] || fail "보드 이름은 영문·숫자·._- 64자 이내여야 합니다: $BOARD_ID"
[ -n "$YAW" ] || YAW="$(existing RUBIK_FIELD_CAMERA_YAW_DEG)"
[ -n "$YAW" ] || YAW=90
EXTRA="$(existing RUBIK_FIELD_EXTRA_ARGS)"
[ -n "$EXTRA" ] || EXTRA='"--phone-model"'
case "$EXTRA" in *--phone-model*) ;; *) EXTRA="\"--phone-model ${EXTRA//\"/}\"" ;; esac
tmp="$(mktemp)"
chmod 0600 "$tmp"
{
  echo "RUBIK_FIELD_BOARD_ID=$BOARD_ID"
  echo "RUBIK_FIELD_DEVICE=$DEVICE"
  echo "RUBIK_FIELD_CAMERA_YAW_DEG=$YAW"
  echo "RUBIK_FIELD_CONTROL_TOKEN=$TOKEN"
  echo "PYTHONPATH=$ORT_PATH"
  echo "RUBIK_FIELD_EXTRA_ARGS=$EXTRA"
  # 수신 서버 토큰 등 그 밖의 항목은 그대로 둔다.
  [ -f "$ENV_FILE" ] && grep -vE '^(RUBIK_FIELD_BOARD_ID|RUBIK_FIELD_DEVICE|RUBIK_FIELD_CAMERA_YAW_DEG|RUBIK_FIELD_CONTROL_TOKEN|PYTHONPATH|RUBIK_FIELD_EXTRA_ARGS)=' "$ENV_FILE" || true
} > "$tmp"
install -o root -g root -m 0600 "$tmp" "$ENV_FILE"
rm -f "$tmp"
ok "보드 이름 $BOARD_ID, 카메라 방향 ${YAW}°, 연결 키 $KEY_STATE"

step "6. 서비스"
install -o root -g root -m 0644 "$HERE/rubik-field-capture.service" "$UNIT_FILE"
systemctl daemon-reload
systemctl enable "$UNIT_NAME" >/dev/null
systemctl restart "$UNIT_NAME"
status=""
for _ in $(seq 1 30); do
  status="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/v1/status" || true)"
  [ "$status" = 401 ] && break
  sleep 1
done
[ "$status" = 401 ] || { journalctl -u "$UNIT_NAME" -n 30 --no-pager; fail "서비스가 응답하지 않습니다 (HTTP ${status:-없음})"; }
printf 'header = "Authorization: Bearer %s"\n' "$TOKEN" |
  curl -fsS --config - "http://127.0.0.1:$PORT/v1/status" |
  python3 -c "import json, sys; d = json.load(sys.stdin); m = d.get('phone_model') or {}; print('  [확인] 서비스 응답:', d['board_id'], '/ 상태', d['state'], '/ 앱 모델', m.get('phase', '미사용'))"

if [ -n "$HOTSPOT" ]; then
  step "7. 휴대폰 핫스팟 등록"
  wifi="$(nmcli -t -f DEVICE,TYPE device status | awk -F: '$2=="wifi"{print $1; exit}')"
  [ -n "$wifi" ] || fail "Wi-Fi 장치를 찾지 못했습니다"
  nmcli connection delete field-hotspot >/dev/null 2>&1 || true
  nmcli device wifi rescan ifname "$wifi" >/dev/null 2>&1 || true
  nmcli --ask device wifi connect "$HOTSPOT" ifname "$wifi" name field-hotspot
  nmcli connection modify field-hotspot connection.autoconnect yes connection.autoconnect-priority 10
  ok "핫스팟 '$HOTSPOT'을 자동 연결로 등록했습니다"
fi

step "완료: 앱에 아래 정보를 입력하세요"
addresses=()
if command -v tailscale >/dev/null; then
  ts="$(tailscale ip -4 2>/dev/null | head -1 || true)"
  [ -n "$ts" ] && addresses+=("$ts:$PORT  (Tailscale)")
fi
while read -r name _ addr _; do
  [ -n "$addr" ] && addresses+=("${addr%%/*}:$PORT  ($name)")
done < <(ip -4 -br address | awk '$1!="lo" && $1!~/^tailscale/')
printf '  보드 주소:\n'
for a in "${addresses[@]}"; do printf '    %s\n' "$a"; done
printf '  연결 키:\n    %s\n' "$TOKEN"
if command -v qrencode >/dev/null && [ "$APP_RESULT" = 0 ]; then qrencode -t ANSIUTF8 "$TOKEN"; fi
cat <<EOF

  앱의 설정 → 현장 촬영에서 보드 주소와 연결 키를 입력하면
  앱이 내장 모델을 보드로 보내고 설치까지 진행합니다 (첫 설치는 약 10분).
  연결 키는 나중에 'sudo grep ^RUBIK_FIELD_CONTROL_TOKEN= $ENV_FILE'로 다시 볼 수 있습니다.
EOF
[ "$APP_RESULT" = 1 ] && echo "RUBIK_FIELD_SETUP_RESULT board_id=$BOARD_ID port=$PORT token=$TOKEN"
exit 0
