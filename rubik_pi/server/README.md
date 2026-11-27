# RUBIK 현장 앱 서버

현장 앱과 일반 앱의 신호·장소 검색·도보 경로는 팀 저장소의 `server`와 보행로 DB로 처리한다. 운영 VM에서는 서버 앞에 읽기 인증 게이트웨이를 두고, T Data 호출을 한국 시간 기준 하루 800건으로 제한한다.

## 운영 VM

| 항목 | 역할 |
|---|---|
| `live-ped-nav.service` | `app/run_budgeted_signals.py`로 `127.0.0.1:8000`에서 팀 서버 실행 |
| `live-ped-nav-access.service` | `access_gateway.py`로 `127.0.0.1:8001`에서 앱 인증 및 조회 요청 전달 |
| Tailscale Funnel `8443` | HTTPS로 게이트웨이에 연결. 앱에서 사용하는 공개 주소 |
| Tailscale Serve `443` | HTTPS로 팀 서버에 연결. 테일넷 내부 접근용 |
| `app/.env` | VM의 외부 API 설정. `TDATA_SIGNAL_API_KEY`, `NAVER_SEARCH_CLIENT_ID`, `NAVER_SEARCH_CLIENT_SECRET` |
| `access.sqlite3`, `tdata-usage.sqlite3` | 앱 인증 상태와 T Data 호출량을 재시작 후에도 유지 |

VM의 배포 기준 디렉터리는 `~/.local/share/live-ped-nav`다. [게이트웨이](./access_gateway.py)는 이 디렉터리에, [T Data 호출 제한 실행기](./run_budgeted_signals.py)는 팀 서버가 있는 `app` 디렉터리에 둔다. 두 서비스는 user systemd에 등록되어 있고, `linger`를 켜서 로그인 없이 부팅할 때 기동한다.

```bash
systemctl --user is-active live-ped-nav.service live-ped-nav-access.service
systemctl --user is-enabled live-ped-nav.service live-ped-nav-access.service
tailscale serve status
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8000/health
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8001/health
```

두 `health` 명령의 기대값은 각각 `200`과 `401`이며 T Data 호출량을 소모하지 않는다. 공개 `8443`이 필요하면 VM에만 적용한 `nodeAttrs`의 `funnel` 권한, 테일넷의 MagicDNS 및 HTTPS 인증서를 유지한다. 전역 DNS 강제 적용은 이 구성에 필요하지 않다.

## 앱 서버 주소와 등록

관리 앱의 운영 주소는 `rubik_pi/mobile/.env.local`의 `EXPO_PUBLIC_SIGNAL_API_URL`에 둔다. 일반 앱은 `mobile/.env.local`의 서버 주소와 공통 조회 키를 사용한다. 두 파일은 Git에서 제외한다. URL이 바뀌면 앱을 다시 빌드한다.

같은 관리 앱 APK의 신규 기기들은 앱을 열 때 자동 등록된다. 팀원 등록이 끝나면 VM에서 열린 초대의 ID를 확인하고 닫는다. 이미 등록된 기기는 계속 조회할 수 있다.

```bash
cd ~/.local/share/live-ped-nav
python3 access_gateway.py --db access.sqlite3 list-apk-invites
```

초대 ID가 `2`인 경우 다음 명령으로 닫는다.

```bash
python3 access_gateway.py --db access.sqlite3 close-apk-invite 2
```

## Windows에서 로컬 실행

저장소 루트에서 실행한다.

```powershell
powershell -ExecutionPolicy Bypass -File rubik_pi\server\run_server.ps1          # 실제 API
powershell -ExecutionPolicy Bypass -File rubik_pi\server\run_server.ps1 --mock   # API 호출 없이 시험
curl http://127.0.0.1:8000/health
```

스크립트는 한국어 Windows의 cp949 기본 인코딩 오류를 피하려고 `PYTHONUTF8=1`을 설정한다. Python 패키지는 `pip install requests python-dotenv`가 필요하다.

Windows에서 실데이터를 테스트할 때는 저장소 루트의 `.env`에 외부 API 설정이 필요하다. 앱의 주소만 바꾼 경우 Gradle이 이전 JS 번들을 재사용할 수 있으므로 번들 작업을 강제로 다시 실행한다.

```powershell
cd rubik_pi\mobile\android
.\gradlew.bat app:createBundleReleaseJsAndAssets --rerun
.\gradlew.bat assembleRelease
```
