# 새 RUBIK Pi 3 현장 촬영 설치·연결 인계

구성은 **RUBIK Pi 3(QCS6490, ARM64) + Logitech C922 USB 카메라 + Android 또는 iOS 현장 촬영 앱**이다. 새 보드는 `sidewalk_cascade_full_labels_20261124` 원본으로 설정한다. 기준 보드에서 검증한 운영 환경은 Ubuntu 24.04.5, Python 3.12.3, OpenCV 4.6.0, ONNX Runtime QNN 1.23.0, QAIRT 2.46.0이다. 설치한 모델과 휴대폰 조합은 마지막 인수 시험에서 확인한다.

휴대폰은 위치와 촬영 명령을 보내고 보드의 상태와 보관함을 읽는다. 촬영과 모델 판독은 보드에서 실행한다. 최신 앱에는 `sidewalk_cascade_photo_human_test_20261125` 모델 번들(1차 DINOv3 Small 768×432, 2차 DINOv3 Base 672×384)이 포함되며, 같은 번들 ID의 보드 코드가 설치된 새 보드에 앱으로 전달할 수 있다. 아래 수동 설치 절차는 이전 full-labels 원본 기준이다. **작업실 Wi-Fi에서 첫 촬영을 성공시킨 뒤 핫스팟과 Tailscale을 시험**한다. 아래의 IP, 계정, 보드 이름은 새 장치의 실제 값으로 바꾼다.

## 1. 장비와 배포 파일 준비

- 보드, Logitech C922, 제조사 규격에 맞는 **USB-C PD 3.0 12V/3A** 전원. 초기 접속용 HDMI·USB 키보드 또는 USB 디버그 UART, 가능하면 임시 이더넷 케이블을 준비한다. [Thundercomm 장치 설정](https://www.thundercomm.com/rubik-pi-3/en/docs/rubik-pi-3-user-manual/1.0.0-u/set-up-your-device/)
- 앱 개발 PC와 ARM64 Android 휴대폰 또는 iPhone. iOS 빌드를 맡는 사람은 Expo 프로젝트와 Apple Developer 팀 권한도 확인한다. 외부 접속을 쓸 경우 Tailscale 테일넷을 준비한다.
- 아래 전달물을 PC에 모은다. 보드 소스는 앱 저장소와 나란히 있는 `Rubik_Pi_3`에 있고 APK는 Git 제외 대상이다. 보드 코드를 받을 때 버전에 맞는 앱 작업 사본도 확보한다.

| 전달물 | 용도 |
| --- | --- |
| `field-code.tar` | 보드 Python 모듈, systemd 유닛과 회귀 시험. [로컬 보드 서비스 묶음](../mobile/dist/rubik-field-phone-model-service-20261125.tar)을 받았다면 이름을 `field-code.tar`로 바꿔 사용한다. |
| `sidewalk_cascade_full_labels_20261124.tar.gz`와 `.sha256` | 원본 파일로 수동 설치할 때 사용한다. 1·2차 ONNX, `pipeline.json`, 두 단계의 `deployment.json`과 보드 서비스용 `field.json`이 들어 있다. |
| `onnxruntime-qnn-1.23.0/` | Linux ARM64·Python 3.12용 QNN 런타임. `onnxruntime/`과 `onnxruntime_qnn-1.23.0.dist-info/`가 들어 있다. |
| Android APK 또는 서명된 iOS 빌드 | Android는 앱 모델 공급 기능이 들어 있는 APK를 사용한다. iOS는 8절 방식으로 팀이 서명한 빌드를 준비한다. [Android APK](../mobile/dist/live-ped-nav-phone-model-20261125-arm64.apk) |

### 기준 작업 환경에서 배포 파일 모으기

전달 폴더를 이미 받았다면 2절로 이동한다. 기존 작업 PC에서 `live_ped_nav`와 `Rubik_Pi_3`가 나란히 있는 폴더를 열고 아래 PowerShell 명령을 실행한다. `$reference`에는 기준 보드의 SSH 계정과 IP를 넣는다.

```powershell
$handoff = Join-Path (Get-Location).Path 'rubik-field-handoff'
New-Item -ItemType Directory -Force -Path $handoff | Out-Null
tar.exe -cf "$handoff/field-code.tar" --exclude=__pycache__ -C Rubik_Pi_3 src/field_capture configs/rubik-field-capture.service tests/test_field_capture.py

$reference = 'ubuntu@192.168.10.21'
scp -r "${reference}:/opt/rubik-field-capture/runtime/onnxruntime-qnn-1.23.0" "$handoff"

$apkName = 'live-ped-nav-phone-model-20261125-arm64.apk'
Copy-Item -LiteralPath "live_ped_nav/mobile/dist/$apkName" -Destination $handoff
Get-FileHash -Algorithm SHA256 -LiteralPath "$handoff/$apkName"
```

위 Android APK의 SHA-256은 `a02d4d484cab5213344cf59b4c387bceec6fe1bdaef305675bd153325a8adf30`다. 연결 키와 Tailscale 장치 등록은 새 보드에서 다시 설정한다.

### GitHub에서 모델 원본 받기

저장소 접근 권한이 있는 계정으로 GitHub CLI에 로그인한 뒤 지정한 릴리스 자산을 받는다. 다운로드한 압축 파일의 해시와 옆의 `.sha256`에 적힌 첫 값을 대조한다. [모델 릴리스](https://github.com/kimmmjh/live_ped_nav/releases/tag/rubik-field-models-full-labels-20261124) · [GitHub CLI 릴리스 다운로드](https://cli.github.com/manual/gh_release_download)

```powershell
gh release download rubik-field-models-full-labels-20261124 --repo kimmmjh/live_ped_nav --pattern 'sidewalk_cascade_full_labels_20261124.tar.gz*' --dir "$handoff"
$modelTar = Join-Path $handoff 'sidewalk_cascade_full_labels_20261124.tar.gz'
$expected = ((Get-Content -LiteralPath "$modelTar.sha256" -Raw).Trim() -split '\s+')[0]
if ((Get-FileHash -Algorithm SHA256 -LiteralPath $modelTar).Hash -ne $expected) {
  throw '모델 압축 파일 SHA-256 불일치'
}
```

이 릴리스의 압축 파일 SHA-256은 `74abd63eab8bba479e08e6c955a8e54026a4cc698993659c36e1103d7cbed18b`다. 압축을 풀면 원본 파이프라인과 단계별 모델, 서비스용 설정, 파일별 체크섬이 들어 있다.

### 보드에서 모델을 추출해 새 버전을 올리기

모델이 있는 보드에서 아래 디렉터리 구조를 유지해 추출한다. 두 `deployment.json`은 각 모델의 해시·전처리·클래스 순서·임계값을 담으므로 함께 보관한다. `field.json`은 해당 값으로 만든 보드 서비스 설정이다. 이 버전의 1차 보류 확률 임계값은 `0.6027632355690004`, 2차 불가 확률 임계값은 `0.6757646203041078`이다.

| 용도 | 기준 보드의 경로 |
| --- | --- |
| 1차 · 평가 가능 / 보류 | `/home/ubuntu/rubik-ai-benchmark/models/sidewalk_cascade_full_labels_20261124/stage1/stage1_w8a16_mixed.onnx` |
| 2차 · 원활 / 불가 | `/home/ubuntu/rubik-ai-benchmark/models/sidewalk_cascade_full_labels_20261124/stage2/stage2_w8a16_mixed.onnx` |
| 결합 설정 | `/home/ubuntu/rubik-ai-benchmark/models/sidewalk_cascade_full_labels_20261124/pipeline.json` |

```powershell
$modelRoot = '/home/ubuntu/rubik-ai-benchmark/models/sidewalk_cascade_full_labels_20261124'
$modelDir = Join-Path $handoff 'sidewalk_cascade_full_labels_20261124'
New-Item -ItemType Directory -Force -Path $modelDir | Out-Null
scp -r "${reference}:$modelRoot/stage1" "${reference}:$modelRoot/stage2" "${reference}:$modelRoot/pipeline.json" "$modelDir"
Copy-Item -LiteralPath 'Rubik_Pi_3/configs/rubik-field-sidewalk-cascade-full-labels-20261124.json' -Destination "$modelDir/field.json"
```

새 배포를 만들 때는 `deployment.json`의 SHA-256과 실제 ONNX를 대조한다. `field.json`도 두 단계의 경로·클래스 순서·전처리·임계값과 일치하는지 확인한다. 파일별 체크섬과 DINOv3 라이선스 사본을 넣고 압축한다. [DINOv3 라이선스](https://github.com/facebookresearch/dinov3/blob/main/LICENSE.md)

```powershell
$files = @('pipeline.json', 'field.json')
foreach ($stage in 'stage1', 'stage2') {
  $metadataFile = "$stage/deployment.json"
  $metadata = Get-Content -LiteralPath "$modelDir/$metadataFile" -Raw | ConvertFrom-Json
  $modelFile = "$stage/$($metadata.qdq)"
  $modelHash = $metadata.sha256.PSObject.Properties[$metadata.qdq].Value
  if ((Get-FileHash -LiteralPath "$modelDir/$modelFile").Hash -ne $modelHash) {
    throw "$modelFile SHA-256 불일치"
  }
  $files += @($metadataFile, $modelFile)
}
curl.exe -fsSL 'https://raw.githubusercontent.com/facebookresearch/dinov3/main/LICENSE.md' -o "$modelDir/DINOv3_LICENSE.md"
if ($LASTEXITCODE -ne 0) { throw 'DINOv3 라이선스 다운로드 실패' }
$files += 'DINOv3_LICENSE.md'
$checks = foreach ($name in $files) {
  $hash = (Get-FileHash -LiteralPath "$modelDir/$name").Hash.ToLowerInvariant()
  "$hash  $name"
}
[IO.File]::WriteAllText("$modelDir/SHA256SUMS", ($checks -join [char]10) + [char]10, [Text.Encoding]::ASCII)
$archiveName = (Split-Path -Leaf $modelDir) + '.tar.gz'
$modelTar = Join-Path $handoff $archiveName
tar.exe -czf "$modelTar" -C "$handoff" (Split-Path -Leaf $modelDir)
if ($LASTEXITCODE -ne 0) { throw '모델 압축 실패' }
$archiveHash = (Get-FileHash -LiteralPath $modelTar).Hash.ToLowerInvariant()
[IO.File]::WriteAllText("$modelTar.sha256", "$archiveHash  $archiveName" + [char]10, [Text.Encoding]::ASCII)
```

비공개 저장소의 새 버전용 태그를 정하고 두 파일을 릴리스 자산으로 첨부한다. 게시 뒤 첫 절의 방식으로 받아 압축 파일의 해시를 대조한다. [GitHub CLI 릴리스 생성](https://cli.github.com/manual/gh_release_create)

```powershell
$newTag = 'REPLACE_WITH_NEW_MODEL_RELEASE_TAG'
gh release create $newTag "$modelTar" "$modelTar.sha256" --repo kimmmjh/live_ped_nav --latest=false --title "$newTag" --notes 'RUBIK Pi 3 field model bundle'
```

## 2. Ubuntu 설치와 첫 SSH 접속

1. HDMI·키보드 또는 디버그 UART와 전원을 연결한다. Canonical Ubuntu 24.04가 부팅되면 콘솔에서 로그인하고 초기 비밀번호를 변경한다. UART의 제조사 기본 속도는 `115200`이다. [Thundercomm 초기 로그인과 UART](https://www.thundercomm.com/rubik-pi-3/en/docs/rubik-pi-3-user-manual/1.0.0-u/set-up-your-device/)
2. Android·Qualcomm Linux가 설치되어 있거나 Ubuntu 이미지가 없는 보드는 **RUBIK Pi 3용 Canonical Ubuntu 24.04 Server 이미지**를 플래시한다. 공식 페이지에서 PC 운영체제에 맞는 QDL, 시스템 이미지, DTB, `rawprogram0.xml`, 부트 펌웨어를 받아 한 폴더에 모은다. 제조사의 EDL 버튼·USB 데이터 단자 절차로 9008 모드에 들어가 해당 OS용 QDL 명령을 실행한다. 정상적으로 Ubuntu가 부팅되는 보드는 다음 단계로 이동한다. 플래시를 하면 내부 저장소가 초기화되므로 대상 보드와 백업 여부를 확인한다. [Thundercomm Ubuntu 플래시 절차와 파일](https://www.thundercomm.com/rubik-pi-3/en/docs/rubik-pi-3-user-manual/1.0.0-u/Troubleshooting/11.2.Reset-system-image/)
3. 작업실의 이더넷 DHCP 또는 Wi-Fi로 인터넷에 연결한다. 콘솔에서 Wi-Fi를 등록할 때 예시의 `wlan0`을 `nmcli device status`에 표시된 실제 인터페이스로 바꾼다. 비밀번호는 명령이 요구할 때 입력한다. 초기 이미지에 `nmcli`가 없으면 이더넷으로 먼저 연결하고 아래의 기본 패키지를 설치한다. [Thundercomm Ubuntu Wi-Fi 안내](https://www.thundercomm.com/rubik-pi-3/en/docs/rubik-pi-3-user-manual/1.0.0-u/peripherals-and-interfaces/wifi-and-bluetooth/)

```bash
cat /etc/os-release
uname -m
whoami
nmcli device status
nmcli device wifi list ifname wlan0
sudo nmcli --ask device wifi connect 'WORKSHOP_WIFI' ifname wlan0
ip -4 -br address
ip route
```

기대값은 `VERSION_ID="24.04"`, `aarch64`, 작업실 네트워크에 할당된 IPv4다. 콘솔에서 기본 패키지와 SSH를 설치하고 시간을 맞춘다.

```bash
sudo hostnamectl set-hostname rubik-02
sudo apt update
sudo apt install openssh-server network-manager curl openssl v4l-utils \
  python3-opencv python3-numpy python3-pil
sudo systemctl enable --now ssh
sudo timedatectl set-ntp true
timedatectl status
sudo ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
```

PC도 같은 네트워크에 연결한다. 처음 SSH에 접속할 때 콘솔에서 확인한 호스트 키 지문을 대조한다. 관리 PC의 공개키를 등록하고 로그인 시험을 한다. 공개키가 없다면 PC에서 `ssh-keygen -t ed25519`로 생성한다.

```powershell
$board = 'ubuntu@192.168.10.42'
ssh $board
# SSH에서 exit로 돌아온 후 실행
Get-Content -LiteralPath "$env:USERPROFILE/.ssh/id_ed25519.pub" |
  ssh $board "umask 077; mkdir -p ~/.ssh; tr -d '\r' >> ~/.ssh/authorized_keys"
ssh -o BatchMode=yes $board whoami
```

## 3. 카메라 장치와 Qualcomm 런타임 확인

### Logitech C922

C922를 USB-A에 연결한다. `video-index0` 심볼릭 링크가 있으면 실제 장치를 확인한다. FHD MJPG를 지원하고 아래 스트림 시험이 되는 장치를 5절의 `RUBIK_FIELD_DEVICE`에 지정한다. 카메라별 일련번호와 USB 장치 번호는 달라질 수 있다.

```bash
v4l2-ctl --list-devices
ls -l /dev/v4l/by-id/
CAMERA_DEVICE='/dev/video0'  # 위 목록에서 확인한 C922 캡처 장치로 변경
sudo v4l2-ctl -d "$CAMERA_DEVICE" --list-formats-ext
sudo v4l2-ctl -d "$CAMERA_DEVICE" \
  --set-fmt-video=width=1920,height=1080,pixelformat=MJPG \
  --stream-mmap=3 --stream-count=3 --stream-to=/dev/null
```

USB 장치 순서가 바뀔 수 있으면 확인된 `/dev/v4l/by-id/…-video-index0`를 쓰고 실제 앱 촬영도 시험한다.

### Qualcomm QNN HTP

기준 보드에서 `/usr/lib/libQnnHtp.so`는 `qairt-libs`, FastRPC 라이브러리는 `qcom-fastrpc1`가 제공했다. `qairt-dsp-binaries`도 함께 설치되어 있었다. 새 보드에서 Qualcomm 공식 PPA가 빠져 있으면 제조사 Ubuntu 사후설치 절차를 따르거나 아래 PPA를 등록한다. 이미 등록된 보드는 패키지 확인부터 실행한다. [Thundercomm Ubuntu 사후설치](https://www.thundercomm.com/rubik-pi-3/en/docs/rubik-pi-3-user-manual/1.0.0-u/Troubleshooting/11.2.Reset-system-image/) · [Qualcomm Ubuntu PPA](https://launchpad.net/~ubuntu-qcom-iot/+archive/ubuntu/qcom-ppa)

```bash
# Qualcomm PPA가 없을 때만 실행
sudo apt install software-properties-common
sudo add-apt-repository ppa:ubuntu-qcom-iot/qcom-ppa
sudo apt update
```

```bash
apt-cache policy qairt-libs qairt-dsp-binaries qcom-fastrpc1
sudo apt install qairt-libs qairt-dsp-binaries qcom-fastrpc1
dpkg-query -W qairt-libs qairt-dsp-binaries qcom-fastrpc1
ls -l /usr/lib/libQnnHtp.so /dev/fastrpc-cdsp
python3 -c 'import cv2, numpy, PIL; print(cv2.__version__, numpy.__version__, PIL.__version__)'
```

`Candidate: (none)`이면 Ubuntu 릴리스와 PPA의 `noble`/ARM64 설정을 확인한다. 설치 후보 버전은 기준 보드의 2.46.0과 다를 수 있다. 4절에서 현재 커널·펌웨어와 캐시가 함께 동작하는지 확인하고 필요하면 부록에서 새 캐시를 만든다. DSP 장치가 없으면 제조사 패키지와 재부팅부터 확인한다.

## 4. 코드·모델 설치와 QNN 검증

> **설치 스크립트(2026-11-27):** 3~5절의 패키지·코드·런타임·서비스·연결 키 설치는 [`board_setup/install.sh`](board_setup/README.md) 한 번으로 대신할 수 있다. 설치 묶음을 보드로 복사해 `sudo ./install.sh --board-id rubik-02`를 실행하고, 출력된 주소와 연결 키를 앱에 입력하면 앱이 모델을 설치한다. 앱의 **보드 주소 변경 → 새 보드 설치 방법**에도 같은 안내가 있다. 아래 수동 절차는 스크립트가 실패할 때 원인을 찾는 데 쓴다.

### 보드 코드와 런타임 설치

PC PowerShell에서 1절의 배포 폴더와 2절의 새 보드 SSH 주소를 사용한다. 새 창에서 시작했다면 `$handoff`와 `$board`를 다시 지정한다.

```powershell
ssh $board 'mkdir -p ~/rubik-field-incoming'
scp "$handoff/field-code.tar" "${board}:rubik-field-incoming/"
scp -r "$handoff/onnxruntime-qnn-1.23.0" "${board}:rubik-field-incoming/"
ssh $board
```

이후 보드 Ubuntu에서 설치한다.

```bash
cd ~/rubik-field-incoming
tar -xf field-code.tar
python3 -B -m unittest discover -s tests -p test_field_capture.py -v
APP_ROOT=/opt/rubik-field-capture
ORT_PATH="$APP_ROOT/runtime/onnxruntime-qnn-1.23.0"
sudo install -d -m 0755 "$APP_ROOT/src/field_capture" "$ORT_PATH"
sudo install -m 0644 src/field_capture/*.py "$APP_ROOT/src/field_capture/"
sudo cp -r onnxruntime-qnn-1.23.0/onnxruntime \
  onnxruntime-qnn-1.23.0/onnxruntime_qnn-1.23.0.dist-info "$ORT_PATH/"
```

### 앱으로 모델을 처음 설치하기

최신 로컬 소스로 만든 Android 또는 iOS 네이티브 빌드에는 `rubik_pi/mobile/assets/field-models`의 두 파일이 포함된다. 보드와 휴대폰 사이에서 총 약 74MB가 전송된다. 앱의 `src/phoneModel.ts`와 보드의 `phone_models.py`는 같은 번들 ID와 조각 해시를 가져야 한다. 처음 설치할 때는 작업실 Wi-Fi에서 아래 순서로 진행한다.

1. 3절의 QAIRT, FastRPC, Python과 OpenCV를 준비한다. 위 명령으로 보드 코드와 런타임을 설치한다. `/opt/rubik-field-capture/src/field_capture/phone_models.py`가 설치됐는지 확인한다.
2. 5절의 환경 파일에서 `PYTHONPATH`를 설정하고 `RUBIK_FIELD_EXTRA_ARGS="--phone-model"`을 지정한 뒤 서비스를 시작한다. 기존 모델 경로도 함께 유지하려면 `--phone-model --model /기존/field.json`을 지정할 수 있다. 보드 상태 응답의 `phone_model`에 번들 ID와 설치 단계가 표시된다.
3. 앱에서 보드에 연결한다. 보드가 앱과 같은 번들을 요청하면 전송이 시작되고 **보드 모델**에 진행률이 표시된다. 전송 중에는 현장 촬영 화면을 열어 둔다. 전송이 끝나면 보드가 자체적으로 QNN 캐시를 만들고 판독 결과를 점검한다.
4. 완료 표시가 뜨면 8절에서 테스트 촬영을 시작한다. 전송이 끊겼다면 **모델 설치 다시 시도**를 누른다. 보드는 검증이 끝난 파일을 보관하므로 앱은 받은 파일을 건너뛴다.

보드 데이터 경로는 `/var/lib/rubik-field-capture/phone-models/` 아래다. 모델을 준비하는 동안 기존 파일과 새 캐시가 함께 존재하므로 저장소 여유를 확보한다. 전송과 QNN 검증을 모두 통과한 설정이 다음 촬영부터 사용된다. 앱과 보드 코드의 승인 번들 버전은 함께 맞춘다.

### 원본 파일로 수동 설치

위에서 보드 코드·런타임을 설치한 뒤 PC PowerShell에서 원본 모델 묶음과 체크섬을 보낸다.

```powershell
scp "$handoff/sidewalk_cascade_full_labels_20261124.tar.gz" "$handoff/sidewalk_cascade_full_labels_20261124.tar.gz.sha256" "${board}:rubik-field-incoming/"
ssh $board
```

이후 명령은 새 보드에서 실행한다. 압축 파일의 해시를 먼저 확인한 뒤 압축을 풀고 파일별 해시를 확인한다. 각 단계에서 `OK`가 출력되는지 본다.

```bash
cd ~/rubik-field-incoming
sha256sum -c sidewalk_cascade_full_labels_20261124.tar.gz.sha256 &&
  tar -xzf sidewalk_cascade_full_labels_20261124.tar.gz &&
  (cd sidewalk_cascade_full_labels_20261124 && sha256sum -c SHA256SUMS)
```

```bash
APP_ROOT=/opt/rubik-field-capture
ORT_PATH="$APP_ROOT/runtime/onnxruntime-qnn-1.23.0"
MODEL_DIR="$APP_ROOT/models/sidewalk_cascade_full_labels_20261124"
sudo install -d -m 0755 "$MODEL_DIR"
sudo cp -r sidewalk_cascade_full_labels_20261124/. "$MODEL_DIR/"
```

[부록의 QNN 캐시 생성](#부록-qnn-캐시-생성과-재생성)을 먼저 실행한다. 이어서 서비스와 같은 사용자 제약으로 두 모델이 QNN에서 실제 추론하는지 확인한다. `QNNExecutionProvider`가 출력되고 두 단계 모두 분류값과 확률을 반환해야 한다. 시험 배열의 분류값은 정확도 평가에 사용하지 않는다.

```bash
sudo true
sudo systemd-run --wait --pipe --collect \
  -p DynamicUser=yes -p SupplementaryGroups=video -p ProtectHome=yes \
  -p ProtectSystem=strict -p PrivateTmp=yes -p NoNewPrivileges=yes \
  --working-directory="$APP_ROOT" --setenv="PYTHONPATH=$ORT_PATH" \
  /usr/bin/python3 -B - "$MODEL_DIR/field-qnn.json" <<'PY'
import sys
from pathlib import Path
import numpy as np
import onnxruntime as ort
from src.field_capture.vision import WalkwayModel

print(ort.__version__, ort.get_available_providers())
model = WalkwayModel(Path(sys.argv[1]))
frame = np.zeros((384, 672, 3), dtype=np.uint8)
for name, stage in (("stage1", model.gate), ("stage2", model.passage)):
    assert stage.session.get_providers()[0] == "QNNExecutionProvider"
    print(name, stage.predict(frame))
PY
```

## 5. systemd 설치와 앱 연결 키 발급

보드에서 새로운 연결 키를 생성해 인계 팀의 비밀번호 보관 위치에 기록한다. 이 키는 휴대폰의 현장 촬영 앱에 입력한다. SSH에는 2절에서 등록한 공개키를 사용한다.

```bash
cd ~/rubik-field-incoming
openssl rand -hex 32
sudo install -o root -g root -m 0644 configs/rubik-field-capture.service \
  /etc/systemd/system/rubik-field-capture.service
if ! sudo test -e /etc/rubik-field-capture.env; then
  sudo install -o root -g root -m 0600 /dev/null /etc/rubik-field-capture.env
fi
sudoedit /etc/rubik-field-capture.env
```

아래 내용을 붙여 넣고 보드 ID, 카메라 장치, 연결 키, 모델 경로를 확인한다. `90`은 진행 방향 기준으로 카메라가 오른쪽을 90°로 볼 때의 값이다. 예시는 원본을 수동으로 설치한 경우다. 앱으로 설치할 보드는 `RUBIK_FIELD_EXTRA_ARGS="--phone-model"`을 사용한다.

```dotenv
RUBIK_FIELD_BOARD_ID=rubik-02
RUBIK_FIELD_DEVICE=/dev/video0
RUBIK_FIELD_CAMERA_YAW_DEG=90
RUBIK_FIELD_CONTROL_TOKEN=REPLACE_WITH_64_HEX_CHARACTERS
PYTHONPATH=/opt/rubik-field-capture/runtime/onnxruntime-qnn-1.23.0
RUBIK_FIELD_EXTRA_ARGS="--model /opt/rubik-field-capture/models/sidewalk_cascade_full_labels_20261124/field-qnn.json"
```

초기 인수 시험에는 앱의 테스트 모드를 사용한다. 외부 송신까지 구성할 때는 `RUBIK_FIELD_EXTRA_ARGS`에 `--receiver https://수신호스트/v1/observations`를 추가하고 수신기와 공유할 별도 `RUBIK_FIELD_UPLOAD_TOKEN`을 등록한다. 테스트 사진과 판정은 보드의 보관함에 저장한다. [프로젝트 보드·수신기 설정](../../Rubik_Pi_3/docs/BOARD.md)

```bash
sudo chown root:root /etc/rubik-field-capture.env
sudo chmod 0600 /etc/rubik-field-capture.env
sudo systemctl daemon-reload
sudo systemctl enable --now rubik-field-capture.service
systemctl is-enabled rubik-field-capture.service
systemctl status rubik-field-capture.service --no-pager
sudo ss -ltnp 'sport = :8765'
```

기대값은 `enabled`, `active (running)`, `0.0.0.0:8765`다. 설치 뒤 환경 파일을 바꿨다면 촬영을 정지한 상태에서 `sudo systemctl restart rubik-field-capture.service`를 실행한다. 보드 콘솔에서 다음 두 요청을 시도한다.

```bash
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8765/v1/status
read -r -s -p '앱 연결 키: ' RUBIK_FIELD_KEY
printf '\n'
printf 'header = "Authorization: Bearer %s"\n' "$RUBIK_FIELD_KEY" |
  curl -fsS --config - http://127.0.0.1:8765/v1/status
printf '\n'
unset RUBIK_FIELD_KEY
```

첫 요청의 `401`은 서비스가 연결 키를 요구한다는 뜻이다. 인증된 요청에는 새 `board_id`, `state: "idle"`, `test_sessions_supported: true`가 표시된다. `model_configured`는 모델 설치 후 `true`가 된다. 실제 판독은 앱 테스트로 검증한다. 서비스는 테스트 세션을 `/var/lib/rubik-field-capture/field-tests.sqlite3`, 송신 대기열을 같은 디렉터리의 `outbox.sqlite3`에 저장한다.

## 6. 작업실 Wi-Fi와 휴대폰 핫스팟

### 작업실에서 1차 연결

보드와 휴대폰을 같은 작업실 Wi-Fi에 둔다. 보드의 `ip -4 -br address`에서 IPv4를 확인한다. PC에서 아래 명령으로 포트 연결을 시험하고, 8절에 따라 앱에 이 주소를 저장해 첫 촬영을 완료한다.

```powershell
$boardIp = '192.168.10.42'
Test-NetConnection $boardIp -Port 8765
curl.exe -i --max-time 5 "http://${boardIp}:8765/v1/status"
```

`TcpTestSucceeded: True`와 인증 없는 HTTP 요청의 `401`이 기대값이다. 기기간 통신이 차단된 게스트 Wi-Fi에서는 일반 작업실 Wi-Fi 또는 7절의 Tailscale을 사용한다.

### 현장에서 쓸 핫스팟 등록

1. Galaxy는 **설정 → 연결 → 모바일 핫스팟 및 테더링 → 모바일 핫스팟**에서 켠다. 기준 S24 Ultra는 WPA2로 연결됐다. SSID를 찾기 어려우면 숨김을 해제하고 2.4GHz로 시험한다. 휴대폰의 모바일 데이터와 핫스팟 자동 종료 설정을 확인한다. [Samsung 핫스팟 문제 해결](https://www.samsung.com/us/support/troubleshoot/TSG10004569/)
2. iPhone을 인터넷 공유용으로 쓸 때는 **설정 → 개인용 핫스팟 → 다른 사람의 연결 허용**을 켜고 보드가 연결될 때까지 화면을 열어 둔다. 필요하면 **호환성 최대화**를 켠다. [Apple 개인용 핫스팟](https://support.apple.com/en-us/119837)
3. 첫 전환은 HDMI·UART 또는 임시 이더넷 접속이 있을 때 진행한다. 같은 Wi-Fi 인터페이스를 전환하면 그 인터페이스로 접속한 SSH가 끊길 수 있다. 휴대폰을 바꾸거나 SSID·비밀번호를 변경하면 현장 출발 전에 프로필을 다시 등록한다.

```bash
nmcli device status
sudo nmcli device wifi rescan ifname wlan0
nmcli device wifi list ifname wlan0
sudo nmcli --ask device wifi connect 'PHONE_HOTSPOT_SSID' ifname wlan0 name 'field-hotspot'
sudo nmcli connection modify 'field-hotspot' connection.autoconnect yes
nmcli -f NAME,DEVICE,AUTOCONNECT,AUTOCONNECT-PRIORITY connection show
nmcli -g GENERAL.CONNECTION device show wlan0
ip -4 -br address show wlan0
ip route
```

작업실 Wi-Fi가 계속 연결되어 있으면 `sudo nmcli connection up 'field-hotspot' ifname wlan0`로 전환한다. 자동 연결 우선순위는 다음 연결이 필요할 때 적용된다. 작업실 프로필의 우선순위가 0이고 핫스팟을 우선하려면 `sudo nmcli connection modify 'field-hotspot' connection.autoconnect-priority 10`으로 지정한다. [NetworkManager 연결 프로필 설정](https://networkmanager.dev/docs/api/latest/settings-connection.html)

휴대폰 앱에 **보드가 할당받은 핫스팟 IPv4와 포트 8765**를 입력한다. DHCP 주소는 다시 연결할 때 바뀔 수 있다. 앱을 실행하는 휴대폰 자체가 핫스팟을 제공한다면 그 휴대폰의 브라우저에서도 `http://보드_핫스팟_IP:8765/v1/status`를 시험한다. 인증 오류 응답이 오면 휴대폰에서 보드까지 닿은 것이다. 직접 접속이 막히는 조합에서는 Tailscale이나 별도 공유기를 같은 조건에서 시험한다.

## 7. Tailscale과 외부 SSH

IP가 바뀌는 현장이나 외부 관리에는 Tailscale을 사용한다. 보드를 먼저 작업실 인터넷이나 휴대폰 핫스팟에 연결한다. 테일넷에서도 현장 촬영 포트는 `8765`다. [Tailscale Linux 설치](https://tailscale.com/docs/install/linux)

```bash
curl -fsSL https://tailscale.com/install.sh | sh
sudo systemctl enable --now tailscaled
sudo tailscale up --hostname=rubik-02
tailscale ip -4
tailscale status
```

로그인 URL로 운영 테일넷에 새 보드를 승인한다. 휴대폰과 원격 관리 PC에도 Tailscale을 설치하고 같은 테일넷으로 접속한다. 사용하는 테일넷 정책에서 휴대폰은 보드 **TCP 8765**, 관리 PC는 OpenSSH용 **TCP 22** 접근을 허용한다. 호스트 방화벽에 해당 트래픽을 허용해야 한다면 테일넷 또는 지정한 로컬 네트워크만 대상으로 한다. [휴대폰·PC Tailscale 설치](https://tailscale.com/docs/install) · [테일넷 접근 권한](https://tailscale.com/docs/features/access-control/grants)

```powershell
$tailIp = '100.96.10.42'  # 새 보드의 tailscale ip -4 결과로 변경
tailscale ping $tailIp
Test-NetConnection $tailIp -Port 8765
ssh "ubuntu@$tailIp"
```

앱 주소에는 새 보드의 **숫자 IPv4:8765**를 넣는다. 앱이 허용하는 범위는 사설 IPv4와 Tailscale `100.64.0.0/10`이다. 이 경로는 인터넷 포트포워딩 없이 쓸 수 있다. 휴대폰의 VPN 방식 광고 차단기나 다른 VPN과 충돌하면 해당 VPN을 잠시 중지한 상태에서 Tailscale과 앱을 시험한다. [Tailscale과 다른 VPN](https://tailscale.com/docs/reference/faq/other-vpns)

## 8. Android·iOS 앱 설치와 테스트 촬영

보드 API, 연결 키, 포트와 촬영 절차는 두 플랫폼이 공유한다. 앱 소스는 Expo SDK 58 기반이다. 현장 촬영 기능은 지도 앱(`mobile`)과 분리된 추가 앱 `rubik_pi/mobile`에 있으며, Android 패키지명과 iOS 번들 ID는 모두 `com.ds08152.mobile.field`이다. 분리 전에 만든 1절의 APK는 `com.ds08152.mobile`이므로 새 빌드는 업데이트가 아닌 별도 앱으로 설치된다. 앱을 새로 만들 때는 `rubik_pi/mobile`에서 빌드한다. 새 패키지명으로 네이버 지도를 표시하려면 NCP Maps 애플리케이션에 이 패키지명과 번들 ID를 등록한다. 네이버 지도와 백그라운드 위치는 네이티브 빌드에 들어간다. [앱 설정](mobile/app.json) · [Expo SDK 58 위치 설정](https://docs.expo.dev/versions/v58.0.0/sdk/location/)

### Android 설치

1절의 APK를 휴대폰에 복사하고 파일 앱에서 설치한다. Android Platform Tools와 USB 디버깅을 쓰는 경우 다음을 실행한다. 업데이트하는 경우 같은 서명의 APK를 사용한다. 앱을 연 상태에서 정확한 위치를 허용하고 테스트 촬영을 시작하면 위치 서비스 알림을 확인한다. [ADB 설치](https://developer.android.com/tools/adb?hl=en)

```powershell
adb devices
adb install -r "$handoff/live-ped-nav-phone-model-20261125-arm64.apk"
```

### iOS 서명·설치

팀 TestFlight에서 앱이 배포되어 있다면 초대 링크로 설치한다. 개발팀이 특정 iPhone만 시험한다면 EAS 내부 배포를 사용한다. Expo 프로젝트 접근 권한, Apple Developer Program 팀과 `com.ds08152.mobile.field` 서명 권한이 필요하다. 현재 인계에는 검증된 iOS 설치 파일이 없어 빌드와 실제 iPhone 검증을 수행해야 한다. [Expo iOS 내부 배포](https://docs.expo.dev/build/internal-distribution/) · [Expo TestFlight](https://docs.expo.dev/submit/testflight/)

`live_ped_nav/rubik_pi/mobile`에서 `npm ci`, `npm run lint`, `npx tsc --noEmit`를 실행한다. 팀의 Expo 프로젝트에 로그인하고, 기존 프로젝트 연결과 프로필을 먼저 확인한다. `eas.json`이 없으면 `npx eas-cli@latest build:configure`로 만들고 `build.preview.distribution`을 `internal`로 설정한다. TestFlight를 쓰는 `production`은 스토어용으로 설정한다. [EAS 빌드 프로필](https://docs.expo.dev/build/eas-json/)

```powershell
npx eas-cli@latest login
npx eas-cli@latest device:create
npx eas-cli@latest build --platform ios --profile preview
```

`device:create`가 제공한 링크를 실제 iPhone에서 열어 기기를 등록한다. 빌드가 완료되면 해당 iPhone에서 배포 링크를 열어 설치한다. TestFlight를 선택한 경우 `device:create` 대신 `npx eas-cli@latest build --platform ios --profile production`으로 스토어용 빌드를 만들고, `npx eas-cli@latest submit --platform ios --id <BUILD_ID>`로 해당 빌드를 App Store Connect에 올린다. 처리된 빌드를 TestFlight 테스트 그룹에 배정한다. [Expo iOS 제출](https://docs.expo.dev/submit/ios/)

첫 실행에서 **로컬 네트워크** 연결을 허용한다. 위치를 요청하면 **정확한 위치**를 허용하고, 앱이 잠금 중 위치 전송을 요청할 때 **항상 허용**을 선택한다. 권한을 다시 설정하려면 iPhone 설정에서 해당 앱을 연다. 작업실 Wi-Fi와 Tailscale 주소를 각각 실제 iPhone에서 시험한다.

### 공통 연결과 테스트 촬영

1. 앱에서 **설정 → 현장 촬영**을 연다. 이전 보드가 등록돼 있으면 **보드 주소 변경**을 누른다. 네트워크를 처음 연결하거나 바꿀 때는 주소 입력란 아래 **보드 Wi-Fi 설정 방법**을 열어 보드에서 Wi-Fi 또는 핫스팟에 연결하고 IPv4를 확인한다. **보드 주소**에 보드의 IPv4와 `8765`, **연결 키**에 5절의 키를 입력한다. 키는 입력란 아래 **연결 키 확인 방법**에 나온 명령으로 확인한다. 같은 보드의 IP만 바뀌었다면 기존 키를 사용한다. **보드 연결**을 누르고 화면 상단의 **보드 연결됨**, **촬영 대기 중**, 보드 이름과 주소를 확인한다. 연결에 실패하면 입력란 위에서 오류 메시지를 확인한다.
2. 휴대폰 위치 서비스를 켠 상태에서 **테스트 모드 → 테스트 촬영 시작**을 누른다. 화면 상단의 **촬영 미리보기**에 첫 사진이 표시되고, 앱에서 이 화면을 보는 동안 갱신되는지 확인한다. 이어서 처리 장수와 휴대폰 위치 갱신을 확인한다.
3. **촬영 중지 → 테스트 촬영 보관함 → 보드 기록**에서 세션을 선택한다. 사진을 열어 촬영 시각·GPS·판정·처리 시간을 확인한다. **평가 가능**인 사진에서 2차의 **원활·불가** 판정까지 확인한다. GPS 점이 없는 사진도 하단의 시간순 목록에서 열린다.
4. **세션 전체 저장**이나 **이 사진만 저장**을 누른 뒤 **휴대폰 저장**에서 보드와 연결이 끊겨도 사진을 열 수 있는지 시험한다. 네이버 지도 배경 표시는 지도 연결 상태에 따른다.

## 9. 인수 시험과 장애 확인

- [ ] **같은 Wi-Fi**에서 새 보드에 연결되고 C922 미리보기와 GPS가 표시된다.
- [ ] **앱 모델 설치**를 사용하는 보드는 첫 연결에서 모델이 전송되고 준비 완료가 표시된다. 보드 재시작 후에도 모델 준비가 유지되는지 확인한다.
- [ ] **보행로 촬영**에서 사진·시각·GPS·판정·처리 시간이 테스트 세션에 저장된다. 평가 가능 사진에는 2차 결과가 있다. 위치는 촬영 시각 기준 3초 이내에 측정됐고 오차 반경이 25m 이하일 때 결합된다.
- [ ] **현장 핫스팟**으로 바꾼 뒤 실제 현장에서 쓸 휴대폰으로 다시 연결한다. Tailscale을 쓰는 경우 핫스팟 연결 중과 외부 네트워크에서 TCP 8765를 확인한다.
- [ ] **Android·iOS 권한과 잠금**을 배포하는 기종 각각에서 검증한다. 1분 정도 잠갔다가 잠금 해제 후 처리 장수와 위치가 갱신됐는지 확인한다. 기본값으로 위치 연락이 45초 동안 없으면 보드가 촬영을 멈춘다.
- [ ] **Ubuntu 재부팅**은 촬영을 중지하고 `sudo systemctl reboot`로 시험한다. 재부팅 뒤 보드에 로그인하지 않고 앱에서 연결한다. 서비스가 대기 상태이고 앞선 테스트 기록이 다시 열려야 한다. 전원 재인가 자동 부팅도 필요하면 `sudo systemctl poweroff`로 정상 종료한 뒤 해당 보드 리비전과 전원 구성에서 별도로 시험한다. [Thundercomm 전원 및 버튼 안내](https://www.thundercomm.com/rubik-pi-3/en/docs/rubik-pi-3-user-manual/1.0.0-u/set-up-your-device/)
- [ ] **인계 기록**에 보드 ID, OS·QAIRT 버전, C922 장치 경로, 작업실·핫스팟 프로필 이름, Tailscale IPv4, APK 해시, 시험 결과를 남긴다. 연결 키는 별도 보관 위치를 적는다.

| 증상 | 확인할 곳 |
| --- | --- |
| 서비스 시작 실패 | `systemctl status rubik-field-capture`와 `sudo journalctl -u rubik-field-capture -b -n 100 --no-pager`. 환경 파일 권한·키 길이, Python 모듈 경로, 포트 중복을 확인한다. |
| 앱 연결 실패 | 현재 보드 IPv4, TCP 8765, 방화벽과 Wi-Fi 기기 격리를 확인한다. 브라우저에서 인증 오류를 받으면 앱의 연결 키를 대조한다. |
| iPhone에서만 보드에 연결되지 않음 | iPhone 설정에서 앱의 로컬 네트워크 권한을 확인한다. 같은 iPhone에서 보드의 `/v1/status`를 브라우저로 시험한다. 브라우저에서 401을 받는데 앱 연결이 실패하면 해당 iOS 빌드의 `Info.plist`에 앱의 주소별 HTTP 설정이 반영됐는지 확인한다. |
| SSH 로그인 실패 | 보드 콘솔의 `whoami`, 접속 IP, TCP 22, 등록한 공개키를 확인한다. 예전 보드가 쓰던 IP를 재사용했다면 새 기기의 SSH 호스트 키 지문을 콘솔에서 대조한다. |
| Wi-Fi 전환 뒤 보드를 찾을 수 없음 | 이더넷·콘솔로 접속하거나 인터넷이 살아 있다면 새 보드의 Tailscale 주소를 쓴다. `nmcli -g GENERAL.CONNECTION device show wlan0`와 `ip -4 -br address`로 프로필과 DHCP 주소를 확인한다. |
| C922 연결 오류 | USB 연결과 `v4l2-ctl --list-devices`, 캡처 가능한 장치 노드, 다른 프로그램의 카메라 점유를 확인한다. |
| 모델 미설정 또는 판독 오류 | `RUBIK_FIELD_EXTRA_ARGS`에 올바른 설정 경로가 있는지 확인한다. `PYTHONPATH`, QNN 공급자, DSP 장치와 캐시 파일을 점검하고 4절의 QNN 시험을 반복한다. |
| GPS가 없거나 잠금 뒤 촬영 중단 | 정확한 위치와 연결 경로, Android의 촬영 중 위치 알림 또는 iOS의 위치 항상 허용, 보드 `timedatectl status`를 확인한다. 실내 GPS 정확도가 낮으면 바깥에서 시험한다. |
| 앱 업데이트 또는 설치 실패 | Android는 기존 앱과 같은 서명의 APK를 확인한다. iOS는 TestFlight 초대 또는 내부 배포의 기기 등록·프로비저닝을 확인한다. 기존 기록이 필요하면 앱 삭제 전에 보존 방법을 확인한다. |

## 부록. QNN 캐시 생성과 재생성

3절의 QNN과 4절의 코드·Python 런타임을 설치한 뒤 원본 모델에서 캐시를 생성한다. 같은 입력으로 원본·캐시 추론값을 비교하고 검증된 캐시 경로를 별도 `field-qnn.json`에 기록한다. 기준 보드에서 캐시 생성에는 수 분이 걸렸다. QAIRT·펌웨어 변경 뒤 캐시가 로드되지 않으면 별도 설치 디렉터리에 원본 번들을 복사하고 이 절차를 다시 실행한다. [ONNX Runtime QNN 캐시 사양](https://onnxruntime.ai/docs/execution-providers/QNN-ExecutionProvider.html#qnn-context-binary-cache-feature)

```bash
APP_ROOT=/opt/rubik-field-capture
ORT_PATH="$APP_ROOT/runtime/onnxruntime-qnn-1.23.0"
MODEL_DIR="$APP_ROOT/models/sidewalk_cascade_full_labels_20261124"

sudo true
sudo env "PYTHONPATH=$ORT_PATH" /usr/bin/python3 -B - "$MODEL_DIR" <<'PY'
import json
import sys
from pathlib import Path
import numpy as np
import onnxruntime as ort

root = Path(sys.argv[1])
settings = json.loads((root / "field.json").read_text())
settings_path = root / "field-qnn.json"
if settings_path.exists():
    raise FileExistsError(settings_path)
rng = np.random.default_rng(20261124)
shape = (1, 3, 384, 672)
inputs = [np.zeros(shape, dtype=np.float32),
          rng.uniform(-2, 2, size=shape).astype(np.float32)]
providers = [("QNNExecutionProvider", {
    "backend_path": "/usr/lib/libQnnHtp.so", "offload_graph_io_quantization": "0",
})]

def open_qnn(path, context=None):
    options = ort.SessionOptions()
    options.add_session_config_entry("session.disable_cpu_ep_fallback", "1")
    if context is not None:
        if context.exists():
            raise FileExistsError(context)
        options.add_session_config_entry("ep.context_enable", "1")
        options.add_session_config_entry("ep.context_file_path", str(context))
        options.add_session_config_entry("ep.context_embed_mode", "0")
    model = ort.InferenceSession(str(path), sess_options=options, providers=providers)
    assert model.get_providers()[0] == "QNNExecutionProvider"
    model.disable_fallback()
    return model

for name in ("stage1", "stage2"):
    source = root / settings[name]["path"]
    cache = source.with_name(source.stem + "_ctx.onnx")
    raw = open_qnn(source, cache)
    expected = [raw.run(["logits"], {"image": data})[0] for data in inputs]
    del raw
    cached = open_qnn(cache)
    actual = [cached.run(["logits"], {"image": data})[0] for data in inputs]
    del cached
    np.testing.assert_allclose(actual, expected, atol=1e-6, rtol=1e-6)
    settings[name]["path"] = cache.relative_to(root).as_posix()
    print(name, "QNN 캐시 검증 완료", flush=True)

settings_path.write_text(json.dumps(settings, indent=2) + "\n", encoding="utf-8")
PY
sudo chmod 0644 "$MODEL_DIR"/stage{1,2}/*_ctx.onnx "$MODEL_DIR"/stage{1,2}/*_ctx_qnn.bin
```

생성된 `*_ctx.onnx`와 대응하는 `*_ctx_qnn.bin`은 각 단계 폴더에 함께 둔다. 4절의 서비스 권한 시험을 통과하면 5절의 `--model`에 현재 `field-qnn.json`을 지정한다. 서비스가 이미 설치돼 있으면 촬영을 중지하고 재시작한 뒤 로컬 인증과 앱 테스트를 반복한다.
