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

팀 서버의 `/health`는 한국 날짜(`api_calls_day`, `YYYY-MM-DD`)와 그날의 실제 T Data 요청 시도 수(`api_calls`)를 돌려준다. 운영 서버는 일일 한도에 사용하는 `tdata-usage.sqlite3` 값을 읽으므로 재시작 후에도 수치가 이어진다. 자정 이후 새 날짜에 요청이 없으면 `0`이다. 로컬 기본 서버는 프로세스 메모리에서 같은 날짜 기준으로 집계한다.

## 앱 서버 주소와 등록

관리 앱의 운영 주소와 배포용 등록 코드는 Git에서 제외되는 `rubik_pi/mobile/.env.local`의 `EXPO_PUBLIC_SIGNAL_API_URL`, `EXPO_PUBLIC_SIGNAL_ENROLLMENT_CODE`에 둔다. 주소나 배포용 코드가 바뀌면 JS 번들을 다시 생성한다. 일반인용 앱의 공개 게이트웨이 이식 범위는 [앱·서버 변경 기록](../NAVIGATION_PORTING.md)에 있다.

같은 관리 앱 APK를 받은 사람은 앱을 열면 외부 서버에 자동 등록된다. 등록 코드가 열려 있는 동안 계정, 수동 키 입력, Tailscale 로그인 없이 설치할 수 있고 등록 횟수와 만료 기간에 제한이 없다. 등록에 앞서 네트워크가 끊기면 앱 재실행 또는 다음 서버 요청에서 다시 시도한다. 앱이 사용하는 공개 조회 범위는 상태·장소 검색·신호·경로·횡단 대안이다. T Data 상류 호출 예산은 해당 서버의 공통 정책을 따른다.

APK를 계속 배포할 때는 해당 코드가 열린 상태인지 확인한다. 코드 재발급이 필요하면 운영 서버에서 `python3 access_gateway.py --db access.sqlite3 issue-apk '배포 이름'`으로 새 코드를 만들고 APK를 다시 빌드한다. 배포용 등록 코드는 APK에 포함되며, 운영 서버 관리 자격 증명과 외부 API 키는 서버에 둔다.

```bash
cd ~/.local/share/live-ped-nav
python3 access_gateway.py --db access.sqlite3 list-apk-invites
```

특정 APK의 신규 등록을 중단하기로 결정했다면 해당 ID를 닫는다. 이미 등록한 기기의 토큰은 계속 유효하다. 다음 예시는 초대 ID가 `2`인 경우다.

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
