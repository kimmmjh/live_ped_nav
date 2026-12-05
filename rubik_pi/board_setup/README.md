# RUBIK Pi 3 보드 설치 스크립트

기본 Ubuntu 24.04(필요하면 Tailscale)만 설치된 RUBIK Pi 3를 현장 촬영 보드로 만든다. 스크립트가 패키지, 보드 코드, ONNX Runtime QNN, systemd 서비스, 앱 연결 키를 설치한다. 모델은 앱이 연결할 때 보내고 보드가 설치한다.

## 설치 묶음 만들기 (PC)

`live_ped_nav` 폴더에서 실행한다. 보드 코드는 [`rubik_pi/board_local_code`](../board_local_code/README.md), 런타임은 동작 중인 보드에서 복사한 `onnxruntime-qnn-1.23.0` 폴더를 쓴다.

```powershell
python rubik_pi/board_setup/build_setup_bundle.py `
  --runtime ../Rubik_Pi_3/runtime/board_runtime/onnxruntime-qnn-1.23.0 --output ../output --app rubik_pi/mobile
```

`--app`을 붙이면 관리자 앱의 설치 묶음(`assets/board-setup/rubik-field-setup.bin`, `src/boardSetupBundle.ts`)도 함께 바뀐다.

결과는 `output/rubik-field-setup-YYYYMMDD.tar.gz`(약 19MB)와 `.sha256`이다. 런타임 폴더가 없으면 동작 중인 보드에서 가져온다.

```bash
ssh ubuntu@보드주소 'cd /opt/rubik-field-capture/runtime && tar -cf - onnxruntime-qnn-1.23.0' | tar -xf - -C ../Rubik_Pi_3/runtime/board_runtime
```

## 보드에서 설치

```bash
scp rubik-field-setup-YYYYMMDD.tar.gz ubuntu@보드주소:     # PC에서
tar -xzf rubik-field-setup-YYYYMMDD.tar.gz                # 보드에서
cd rubik-field-setup-YYYYMMDD
sudo ./install.sh --check                                 # 바꾸지 않고 점검
sudo ./install.sh --board-id rubik-02 [--hotspot 'S24U']
```

| 옵션 | 설명 |
| --- | --- |
| `--board-id` | 보드 이름. 기본은 기존 값, 없으면 호스트 이름 |
| `--device` | 카메라 장치. 기본은 `/dev/v4l/by-id/*C922*video-index0` 자동 검색 |
| `--yaw` | 진행 방향 기준 카메라 방향. 기본 90(오른쪽) |
| `--hotspot` | 휴대폰 핫스팟을 자동 연결 프로필 `field-hotspot`으로 등록 |
| `--new-key` | 앱 연결 키를 새로 만든다 |
| `--check` | 설치하지 않고 준비 상태만 확인 |

스크립트가 하는 일:

1. `python3-opencv`, `python3-numpy`, `python3-pil` 등과 Qualcomm `qairt-libs`, `qairt-dsp-binaries`, `qcom-fastrpc1`을 설치한다. 후보가 없으면 `ppa:ubuntu-qcom-iot/qcom-ppa`를 등록한다.
2. 기존 코드·환경 파일·서비스 파일을 `/opt/rubik-field-capture/backup/<시각>-before-setup`에 백업한다.
3. 코드를 `/opt/rubik-field-capture/src/field_capture`, 런타임을 `/opt/rubik-field-capture/runtime/onnxruntime-qnn-1.23.0`에 설치하고 QNN 제공자를 확인한다.
4. `/etc/rubik-field-capture.env`(root 전용)를 만든다. 연결 키·보드 이름·카메라·모델 옵션은 기존 값을 유지하고 `--phone-model`을 켠다.
5. 서비스를 등록·재시작하고 인증 응답을 확인한 뒤 보드 주소와 연결 키를 출력한다.

다시 실행하면 코드만 갱신한다. 촬영 중에 실행하면 서비스 재시작으로 촬영이 멈춘다.

## 관리자 앱 네이티브 빌드

Android와 iOS는 Expo `BoardSsh` 모듈에서 Go SSH·SFTP 엔진을 공유한다. 보드의 기본 OpenSSH 호스트 키로 접속하고, 명령 실행과 설치 파일 전송을 같은 API로 처리한다. 설치 비밀번호를 보드에 보낼 때는 빈 임시 파일의 권한을 `600`으로 설정한 뒤 내용을 기록한다.

`rubik_pi/mobile`에서 Expo prebuild를 실행하면 플랫폼에 맞는 라이브러리를 생성한다. Android는 Android SDK·NDK·JDK가 필요하고, iOS는 macOS와 Xcode가 필요하다. 첫 빌드에서 고정된 Go SDK를 내려받아 SHA-256으로 검사한다. 빌드 호스트에서 Go 1.26 이상을 준비했다면 `BOARD_SSH_GO`에 해당 실행 파일의 절대 경로를 지정할 수 있다. 이미 생성한 네이티브 프로젝트에서 Go 코드만 바꾼 경우에는 `node modules/board-ssh/build-native.js android` 또는 `node modules/board-ssh/build-native.js ios`로 라이브러리를 먼저 다시 만든다.

## 확인한 범위

관리자 앱의 **설정 → 현장 촬영 → 휴대폰으로 새 보드 설치 (권장) → Qualcomm 패키지 확인**에서 `qairt-libs`, `qairt-dsp-binaries`, `qcom-fastrpc1`의 설치 여부와 버전, `/usr/lib/libQnnHtp.so`, `/dev/fastrpc-cdsp` 존재 여부를 볼 수 있다. 저장된 보드 연결이 없으면 권장 안내가 펼쳐진 상태로 열린다. 연결된 보드는 **보드 주소 변경**에서 같은 패널을 연다. 점검 버튼은 SSH의 읽기 전용 조회다. **설치 시작**을 누르면 같은 점검 결과가 설치 전 상태로 표시된다. `rubik-01`에서 sudo 권한 없는 시험 계정으로 Android 앱 점검을 실행해 패키지 3개와 장치 2개가 모두 표시되는 것을 확인했다.

2026-11-27 기존 보드 `rubik-01`에서 `--check`와 갱신 실행을 확인했다. 새 보드에서의 패키지 설치(PPA 등록 포함)와 핫스팟 등록은 아직 실제로 시험하지 않았다. 패키지 설치 직후 `/dev/fastrpc-cdsp`가 없으면 재부팅 후 다시 실행한다.

2026-11-28 `rubik-01`의 현장 앱 코드, ONNX Runtime QNN, 모델·상태 폴더, 서비스와 설정을 보관한 뒤 Android 관리자 앱의 **설정 → 현장 촬영 → 휴대폰으로 새 보드 설치**로 다시 설치했다. 앱이 SSH로 설치 파일을 전송해 서비스를 등록하고, 새 연결 키로 자동 연결한 뒤 `sidewalk_quarter_fast_20261126` 모델을 전송했다. 보드에서 QNN 준비를 마치고 C922로 테스트 촬영을 시작·중지했다. 촬영 보관함에 57장, 그중 위치가 연결된 사진 48장이 표시됐다. Android 에뮬레이터에서 실제 보드를 제어했으며, Ubuntu·Tailscale·시스템 패키지·카메라가 준비된 상태에서의 검증이다. 시연 후 원래 `rubik-01`을 복원해 촬영 대기와 기존 전송 대기 5건을 확인했다. [시연 보관함 화면](../mobile/dist/rubik-board-demo-20261128.png)

공통 SSH 엔진 적용 이전의 iOS 26.5 시뮬레이터 빌드에서 실제 보드 IP의 HTTP 응답과, 로컬 테스트 중계를 통한 인증 상태 조회·JPEG 미리보기·촬영 세션 17개를 확인했다. 당시 NMSSH가 보드의 OpenSSH 호스트 키와 협상하지 못해 설치를 시작할 수 없었다. [당시 시뮬레이터 검증 결과](../mobile/dist/ios-board-probe-20261128.json)

공통 엔진 적용 후 Android API 36.1과 iOS 26.5 시뮬레이터에서 앱의 비밀번호 인증과 오입력 거부, 원격 명령 종료 코드·출력, SFTP 600,000바이트 전송과 진행률, 연결 종료를 Ed25519 시험 서버로 확인했다. iOS 시험 서버는 임시 비밀번호 파일의 권한 `600`도 확인했다. 공통 Go 엔진은 실제 `rubik-01`의 OpenSSH 호스트 키와 협상해 인증 단계까지 진입했고, Android 앱은 실제 보드의 인증된 카메라 미리보기를 표시했다. 공통 엔진으로 실제 보드의 전체 재설치와 iPhone 실기기 연결은 아직 검증하지 않았다. [Android 검증 결과](../mobile/dist/android-shared-ssh-probe-20261128.json) · [iOS 검증 결과](../mobile/dist/ios-shared-ssh-probe-20261128.json)

첫 모델 준비는 보드에서 QNN 캐시를 만드는 데 약 7분 걸리고, 그동안 보드 HTTP 응답이 멈춘다. 2026-11-26 `rubik-01`에서는 첫 준비 중 보드가 한 번 재부팅됐고, 다시 시도해 설치됐다.
