# RUBIK Pi 3 보드 코드

보드의 현장 촬영 서비스(`rubik-field-capture.service`) 원본이다. 2026-12-05에 `Rubik_Pi_3/src/field_capture`에서 옮겼다. 보드에 직접 복사하지 않고, [설치 묶음](../board_setup/README.md)으로 `/opt/rubik-field-capture/src/field_capture`에 설치한다. 보드 서비스가 `python3 -m src.field_capture.board`로 실행하므로 `src/field_capture` 폴더 이름을 바꾸지 않는다.

| 경로 | 내용 |
|---|---|
| `src/field_capture/board.py` | 촬영 루프, 보드 HTTP API(포트 8765), 서버 업로드 대기열 |
| `src/field_capture/vision.py` | 카메라 제어와 판정 모델: `CascadeModel`(cascade.json 패키지: 현재 NPU4 4개 모델 QNN, 이전 Mix35 CPU), `WalkwayModel`(두 단계 QNN), `load_model` |
| `src/field_capture/phone_models.py` | 관리자 앱이 보내는 모델 묶음의 고정 ID·해시와 설치 준비 |
| `src/field_capture/record_archive.py` | 테스트·일반 촬영 보관함 |
| `src/field_capture/session_video.py` | 보관함 사진으로 시연 영상(원본·판정 표시 MP4) 만들기. OpenCV 내장 FFmpeg(H.264)과 Pillow·Noto Sans CJK 글꼴 사용 |
| `src/field_capture/http_api.py` | API 오류 형식 |
| `src/field_capture/receiver.py` | PC 시험용 관측 수신기(보드에는 설치하지 않음) |
| `tests/test_field_capture.py` | 보드 코드 테스트 |
| `configs/rubik-field-capture.service` | 보드의 systemd 서비스 정의 |

## 테스트

이 폴더에서 실행한다. PC에 `numpy`, `Pillow`, `onnxruntime`이 필요하다. OpenCV가 없으면 카메라 관련 로그가 출력되지만 테스트는 통과한다. Mix35 판정 대조 테스트는 `E:/Univ/sw-project/Rubik_Pi_3/Rubik_Pi_3_Mix35_Final/model`(또는 `RUBIK_MIX35_MODEL`)이 있을 때만 실행된다.

```powershell
cd rubik_pi/board_local_code
python -B -m unittest tests.test_field_capture
```

Windows PC에서는 Python 루프백 HTTP 연결이 가끔 끊겨(`WinError 10054`), HTTP를 쓰는 테스트 1~3개가 번갈아 실패할 수 있다. 2026-12-05에 보드 코드 없이 표준 `http.server`만으로 500번 요청했을 때도 14번 실패했다. 같은 PC의 WSL에서는 0번이었다. 결과를 판단할 때는 WSL이나 보드에서 실행한다.

```bash
# WSL (한 번만: uv venv ~/.venvs/board-tests && VIRTUAL_ENV=~/.venvs/board-tests uv pip install numpy pillow onnxruntime)
cd /mnt/e/Univ/sw-project/live_ped_nav/rubik_pi/board_local_code
~/.venvs/board-tests/bin/python -B -m unittest tests.test_field_capture
```

## 모델을 바꿀 때

1. `python rubik_pi/board_setup/build_model_bundle.py --model <모델 폴더> --bundle-id <id_YYYYMMDD> --model-version <판정 기록용 버전>`을 실행한다. QNN 패키지는 `.onnx`가 가리키는 `*_qnn.bin`도 함께 묶인다. 관리자 앱 묶음과 `src/phoneModelBundle.ts`가 만들어진다.
2. 출력된 값을 `src/field_capture/phone_models.py`에 붙여 넣는다.
3. `python rubik_pi/board_setup/build_setup_bundle.py --runtime <런타임> --output ../output --app rubik_pi/mobile`로 설치 묶음을 다시 만든다.
4. 보드에 설치 묶음을 설치하고, 관리자 앱을 빌드해 연결하면 앱이 모델을 보낸다.
