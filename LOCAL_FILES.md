# 운영 키와 설정 파일

운영에 필요한 키와 설정 파일이다. 2026-12-08부터 A의 파일은 비공개 저장소에서 Git으로 함께 관리한다(`.gitignore`의 예외, `server_key/`는 `.gitattributes`로 줄바꿈 변환을 막음). 표에서 "Git 제외"로 적은 파일만 따로 복사한다. 원래는 다른 PC로 옮길 때 저장소와 별도로 복사하던 파일이다. 경로는 저장소 루트(`live_ped_nav/`) 기준이다. 이 문서에는 값을 적지 않는다. 파일은 USB나 암호화한 압축 파일처럼 공개되지 않는 방법으로 옮기고, 같은 경로에 그대로 둔다.

네이버 지도 `client_id`는 git에 포함된 `mobile/app.json`, `rubik_pi/mobile/app.json`에 있어서 따로 옮기지 않아도 된다.

## A. 키와 설정

| 경로 | 들어 있는 항목 | 쓰는 곳 |
|---|---|---|
| `.env` | `TDATA_SIGNAL_API_KEY`, `DATA_GO_KR_SERVICE_KEY`, `NAVER_SEARCH_CLIENT_ID`, `NAVER_SEARCH_CLIENT_SECRET`, `SEOUL_SUBWAY_API_KEY` | PC에서 `server/`를 실행할 때 |
| `mobile/.env.local` | `EXPO_PUBLIC_SIGNAL_API_URL` | 일반 앱 빌드(빌드할 때 앱에 들어감) |
| `rubik_pi/mobile/.env.local` | `EXPO_PUBLIC_SIGNAL_API_URL` | 관리자 앱 빌드(빌드할 때 앱에 들어감) |
| `rubik_pi/mobile/.env` | 주석만 있음(로컬 서버 주소 안내) | 선택, Git 제외 |
| `server_key/vm-claude-2026-12-01.key`, `server_key/vm-claude-2026-12-01.key.pub` | SSH 키 | 운영 VM 접속 |
| `server_key/ssh-key-2026-11-27.key` | SSH 키 | 운영 VM 접속 |
| `server_key/gcp-known-hosts` | 호스트 키 | 운영 VM 접속 |
| `server_key/board-claude-2026-12-05.key`, `server_key/board-claude-2026-12-05.key.pub` | SSH 키 | 보드 접속 |
| `server_key/board-known-hosts` | 호스트 키 | 보드 접속 |
| `server_key/board-control.env` | `RUBIK_FIELD_CONTROL_TOKEN` | 보드 제어 |
| `server_key/admin-app.env.local.before-gcp` | `EXPO_PUBLIC_SIGNAL_API_URL`, `EXPO_PUBLIC_SIGNAL_ENROLLMENT_CODE` | GCP 이전 전 관리자 앱 설정 백업(현재 빌드에는 쓰지 않음), Git 제외 |
| `server_key/general-app.env.local.before-gcp` | `EXPO_PUBLIC_SIGNAL_API_URL`, `EXPO_PUBLIC_SIGNAL_READ_KEY`, `EXPO_PUBLIC_SIGNAL_ENROLLMENT_CODE` | GCP 이전 전 일반 앱 설정 백업(현재 빌드에는 쓰지 않음), Git 제외 |

`DATA_GO_KR_SERVICE_KEY`는 현재 코드에서 읽지 않는다(2026-12-08 확인). `TDATA_MAP_API_KEY`(T-Data 교차로 지도, `demos/export_intersections.py`·`demos/live_signal_map.py`에서만 씀)는 `.env`에 없다. 교차로 지도를 다시 받을 때만 추가한다. 운영 VM의 `RUBIK_*` 토큰은 VM에만 있다. 항목 이름이나 형식이 바뀌면 이 표를 고치고 팀원에게 따로 알린다. 2026-12-05 이후 바뀐 항목은 없다.

새 PC에서 SSH 키를 쓰려면 파일 권한을 본인 계정만 읽을 수 있게 다시 맞춘다. 보드 주소로 접속하려면 Tailscale에도 로그인해야 한다.

## B. 앱 서명 키

`mobile/android/app/debug.keystore`와 `rubik_pi/mobile/android/app/debug.keystore`는 React Native 기본 디버그 키다. 인증서 SHA-1은 `5E:8F:16:06:2E:A3:CD:2C:4A:0D:54:78:76:BA:A6:F3:8C:AB:F6:25`이다(2026-12-08 `keytool`로 확인). `expo prebuild`가 같은 키를 다시 만들기 때문에 따로 옮기거나 Git에 넣지 않아도 된다. 새 PC에서 빌드한 APK도 같은 키로 서명되므로 `adb install -r --user 0`으로 앱 데이터를 유지한 채 덮어쓸 수 있다. 사용자 폴더의 `.android/debug.keystore`는 다른 키이며 이 빌드에는 쓰지 않는다.
