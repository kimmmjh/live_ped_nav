# RUBIK 현장 앱 서버

현장 앱(`rubik_pi/mobile`)이 쓰는 신호·장소 검색·도보 경로 서버는 팀 저장소의 `live_ped_nav/server`를 그대로 실행한다. 이 폴더에는 실행 스크립트만 둔다.

## 구성

| 항목 | 값 |
|---|---|
| 서버 | 이 PC에서 `127.0.0.1:8000`으로 실행 |
| 외부 접근 | Tailscale Serve가 tailnet `100.96.129.70:8000`을 `localhost:8000`으로 전달(tailnet 전용) |
| 키 | `live_ped_nav/.env` (git 제외): `TDATA_SIGNAL_API_KEY`, `NAVER_SEARCH_CLIENT_ID`, `NAVER_SEARCH_CLIENT_SECRET` |
| 앱 서버 주소 | `rubik_pi/mobile/.env` (git 제외): `EXPO_PUBLIC_SIGNAL_API_URL=http://100.96.129.70:8000` |

휴대폰은 같은 Tailscale 계정에 로그인해야 서버에 접속할 수 있다.

## 실행

저장소 루트에서 실행한다.

```powershell
powershell -ExecutionPolicy Bypass -File rubik_pi\server\run_server.ps1          # 실제 API
powershell -ExecutionPolicy Bypass -File rubik_pi\server\run_server.ps1 --mock   # API 호출 없이 시험
curl http://100.96.129.70:8000/health
```

스크립트는 한국어 Windows의 cp949 기본 인코딩 오류를 피하려고 `PYTHONUTF8=1`을 설정한다. Python 패키지는 `pip install requests python-dotenv`가 필요하다.

## Tailscale Serve 설정

이 PC에는 이미 설정되어 있다. 다른 PC에서 서버를 열 때는 한 번 실행한다.

```powershell
tailscale serve --bg --tcp 8000 tcp://localhost:8000
tailscale serve status
```

## 주소를 바꿀 때

`rubik_pi/mobile/.env`의 주소를 바꾼 뒤 앱을 다시 빌드한다. 주소는 빌드할 때 번들에 들어간다. 소스 변경 없이 주소만 바꾸면 Gradle이 이전 JS 번들을 재사용하므로 번들 작업을 강제로 다시 실행한다.

```powershell
cd rubik_pi\mobile\android
.\gradlew.bat app:createBundleReleaseJsAndAssets --rerun
.\gradlew.bat assembleRelease
```
