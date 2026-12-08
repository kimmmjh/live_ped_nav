# git에 없는 운영 파일

다른 PC로 옮길 때 저장소와 별도로 복사해야 하는 파일이다. 경로는 저장소 루트(`live_ped_nav/`) 기준이다. 이 문서에는 값을 적지 않는다. 파일은 USB나 암호화한 압축 파일처럼 공개되지 않는 방법으로 옮기고, 같은 경로에 그대로 둔다.

네이버 지도 `client_id`는 git에 포함된 `mobile/app.json`, `rubik_pi/mobile/app.json`에 있어서 따로 옮기지 않아도 된다.

## A. 키와 설정

| 경로 | 들어 있는 항목 | 쓰는 곳 |
|---|---|---|
| `.env` | `TDATA_SIGNAL_API_KEY`, `DATA_GO_KR_SERVICE_KEY`, `NAVER_SEARCH_CLIENT_ID`, `NAVER_SEARCH_CLIENT_SECRET`, `SEOUL_SUBWAY_API_KEY` | PC에서 `server/`를 실행할 때 |
| `mobile/.env.local` | `EXPO_PUBLIC_SIGNAL_API_URL` | 일반 앱 빌드(빌드할 때 앱에 들어감) |
| `rubik_pi/mobile/.env.local` | `EXPO_PUBLIC_SIGNAL_API_URL` | 관리자 앱 빌드(빌드할 때 앱에 들어감) |
| `rubik_pi/mobile/.env` | 주석만 있음(로컬 서버 주소 안내) | 선택 |
| `server_key/vm-claude-2026-12-01.key`, `server_key/vm-claude-2026-12-01.key.pub` | SSH 키 | 운영 VM 접속 |
| `server_key/ssh-key-2026-11-27.key` | SSH 키 | 운영 VM 접속 |
| `server_key/gcp-known-hosts` | 호스트 키 | 운영 VM 접속 |
| `server_key/board-claude-2026-12-05.key`, `server_key/board-claude-2026-12-05.key.pub` | SSH 키 | 보드 접속 |
| `server_key/board-known-hosts` | 호스트 키 | 보드 접속 |
| `server_key/board-control.env` | `RUBIK_FIELD_CONTROL_TOKEN` | 보드 제어 |
| `server_key/admin-app.env.local.before-gcp` | `EXPO_PUBLIC_SIGNAL_API_URL`, `EXPO_PUBLIC_SIGNAL_ENROLLMENT_CODE` | GCP 이전 전 관리자 앱 설정 백업(현재 빌드에는 쓰지 않음) |
| `server_key/general-app.env.local.before-gcp` | `EXPO_PUBLIC_SIGNAL_API_URL`, `EXPO_PUBLIC_SIGNAL_READ_KEY`, `EXPO_PUBLIC_SIGNAL_ENROLLMENT_CODE` | GCP 이전 전 일반 앱 설정 백업(현재 빌드에는 쓰지 않음) |

`DATA_GO_KR_SERVICE_KEY`는 현재 코드에서 읽지 않는다(2026-12-08 확인). 운영 VM의 `RUBIK_*` 토큰은 VM에만 있다. 항목 이름이나 형식이 바뀌면 이 표를 고치고 팀원에게 따로 알린다. 2026-12-05 이후 바뀐 항목은 없다.

새 PC에서 SSH 키를 쓰려면 파일 권한을 본인 계정만 읽을 수 있게 다시 맞춘다. 보드 주소로 접속하려면 Tailscale에도 로그인해야 한다.

## B. 앱 서명 키

| 경로 | 쓰는 곳 |
|---|---|
| `mobile/android/app/debug.keystore` | 일반 앱 APK 서명 |
| `rubik_pi/mobile/android/app/debug.keystore` | 관리자 앱 APK 서명 |

두 파일은 내용이 같다. 휴대폰에 설치된 앱을 데이터를 유지한 채 `adb install -r --user 0`으로 덮어쓰려면 같은 키로 서명해야 한다. 키가 다르면 기존 앱을 지우고 다시 설치해야 해서 앱 안의 데이터가 사라진다.

`android/` 폴더는 `expo prebuild`로 다시 만들 수 있다. 새 PC에서 prebuild를 한 뒤 이 `debug.keystore`를 같은 위치에 덮어쓴다. 사용자 폴더의 `.android/debug.keystore`는 다른 키이며 이 빌드에는 쓰지 않는다.
