# RUBIK 현장 앱 서버

현장 앱과 일반 앱의 신호·장소 검색·도보 경로는 팀 저장소의 `server`와 보행로 DB로 처리한다. 운영 VM에서는 서버 앞에 읽기 인증 게이트웨이를 두고, T Data 호출을 한국 시간 기준 하루 800건으로 제한한다.

## 운영 서버 (2026-12-02부터 Google VM)

연결을 단순하게 하기 위해 게이트웨이·기기 등록 없이 앱이 서버에 HTTP로 직접 접속한다. 앱의 `.env.local`은 `EXPO_PUBLIC_SIGNAL_API_URL=http://35.216.101.6` 한 줄이다(등록 코드 없음).

| 항목    | 값                                                                                                                                                                                                        |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| VM      | GCP `rubik-pi`, asia-northeast3-a, Debian 13, 2 vCPU·4GB                                                                                                                                               |
| 주소    | 고정 외부 IP `35.216.101.6`, HTTP 80 (GCP 방화벽 HTTP·HTTPS 허용)                                                                                                                                      |
| SSH     | `sw518221@35.216.101.6`. 호스트 지문 `SHA256:sDFTrftHdtt6siuSR7jziIKPOlBlQ3XrXmutucntJYk`(ED25519), PC의 `server_key/gcp-known-hosts`                                                               |
| 서비스  | system `live-ped-nav.service`(`User=sw518221`, `CAP_NET_BIND_SERVICE`로 80 포트)                                                                                                                    |
| 배치    | `~/live-ped-nav/app`(`server/`, `demos/`, `run_budgeted_signals.py`, `mobile/assets/`, `facilities/OA-21210·21213.json`, `.env`), `~/live-ped-nav/venv`(requests·python-dotenv·Pillow) |
| 상태 DB | `~/live-ped-nav/tdata-usage.sqlite3`(T-Data 하루 800건), `~/live-ped-nav/walkability-events.sqlite3`(보드 관측)                                                                                       |
| 비밀값  | `app/.env`(`TDATA_SIGNAL_API_KEY`, `NAVER_SEARCH_CLIENT_ID`, `NAVER_SEARCH_CLIENT_SECRET`, 선택 `SEOUL_SUBWAY_API_KEY`), `~/live-ped-nav/field-upload.env`(`RUBIK_FIELD_UPLOAD_TOKEN`)      |

- 보행 상태 조회(`/v1/walkability`, `/v1/walkability/snapshot`)는 `RUBIK_WALKABILITY_READ_PROXY_TOKEN`을 설정하지 않아 공개다. 보드 업로드(`POST /v1/observations`)만 업로드 토큰을 요구한다.

### 한 줄 운영 절차

| 할 일                   | 방법                                                                                                                                                                    |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 서버 코드 배포          | 저장소 루트에서 WSL/Linux/macOS로 `bash rubik_pi/server/deploy.sh` (보행망 DB까지: `--with-db`)                                                                     |
| 새 VM 처음 구성         | `bash rubik_pi/server/deploy.sh --setup` → VM의 `~/live-ped-nav/app/.env`와 `~/live-ped-nav/field-upload.env`에 키 입력 → 다시 `deploy.sh`                    |
| 앱이 쓸 서버 바꾸기     | 각 앱 `.env.local`의 `EXPO_PUBLIC_SIGNAL_API_URL=http://주소` 한 줄 수정 후 앱 재빌드                                                                               |
| 보드 업로드 주소 바꾸기 | `Rubik_Pi_3/src/field_capture/board.py`와 `rubik_pi/board_setup/use_receiver.sh`를 보드에 복사한 뒤 보드에서 `sudo ./use_receiver.sh http://주소/v1/observations` |

- `deploy.sh`는 테스트를 뺀 `server/*.py`, `demos`의 신호 모듈, `run_budgeted_signals.py`, `intersections.json`, `crosswalk_axes.json`(2026-12-07부터 서버 시작 때 읽는 횡단보도 실측 자료)을 올리고 서비스를 재시작한 뒤 `/health`(T-Data 호출 없음)를 확인한다. 설정은 환경 변수 `DEPLOY_HOST`(기본 `sw518221@35.216.101.6`), `DEPLOY_KEY`(기본 `server_key/vm-claude-2026-12-01.key`), `DEPLOY_KNOWN_HOSTS`(기본 `server_key/gcp-known-hosts`)로 바꾼다. Git Bash는 키 파일 권한을 지키지 못하므로 WSL에서 실행한다.
- 보드 코드는 2026-12-02부터 원격 수신 주소로 HTTP도 허용한다(업로드 토큰은 유지). 관리자 앱의 새 보드 설치 묶음(`rubik-field-setup-20261202`)에도 같은 코드가 들어 있다. `use_receiver.sh`는 기존 업로드 설정에서 수신 주소만 바꾸고, 서비스가 시작되지 않으면 이전 설정으로 되돌린다.

## 이전 개인 VM (2026-12-02 외부 차단)

2026-12-02 04:01 KST에 두 user 서비스를 중지·비활성화하고 `tailscale serve reset`으로 공개 HTTPS(Funnel 8443)와 테일넷 443을 해제했다. 최종 T-Data 사용량·관측 DB를 Google VM으로 옮겼다. 테일넷 SSH(`nav@100.88.149.75`)와 파일은 남아 있다. 아래는 이전 구성의 기록이다.

## 이전 운영 VM 구성 (기록)

| 항목                                        | 역할                                                                                                                                                                                                                                   |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `live-ped-nav.service`                    | `app/run_budgeted_signals.py`로 `127.0.0.1:8000`에서 팀 서버 실행                                                                                                                                                                  |
| `live-ped-nav-access.service`             | `access_gateway.py`로 `127.0.0.1:8001`에서 앱 인증 및 조회 요청 전달                                                                                                                                                               |
| Tailscale Funnel `8443`                   | HTTPS로 게이트웨이에 연결. 앱에서 사용하는 공개 주소                                                                                                                                                                                   |
| Tailscale Serve `443`                     | HTTPS로 팀 서버에 연결. 테일넷 내부 접근용                                                                                                                                                                                             |
| `app/.env`                                | VM의 외부 API 설정. `TDATA_SIGNAL_API_KEY`, `NAVER_SEARCH_CLIENT_ID`, `NAVER_SEARCH_CLIENT_SECRET`, 지하철 도착 조회용 `SEOUL_SUBWAY_API_KEY`(서울 열린데이터광장 실시간 지하철 인증키, 없으면 `/subway/arrivals`만 `503`) |
| `access.sqlite3`, `tdata-usage.sqlite3` | 앱 인증 상태와 T Data 호출량을 재시작 후에도 유지                                                                                                                                                                                      |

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

같은 관리 앱 APK를 받은 사람은 앱을 열면 외부 서버에 자동 등록된다. 등록 코드가 열려 있는 동안 계정, 수동 키 입력, Tailscale 로그인 없이 설치할 수 있고 등록 횟수와 만료 기간에 제한이 없다. 등록에 앞서 네트워크가 끊기면 앱 재실행 또는 다음 서버 요청에서 다시 시도한다. 앱이 사용하는 공개 조회 범위는 상태·장소 검색·신호·경로·횡단 대안·지하철 도착(`/subway/arrivals`)이다. T Data 상류 호출 예산은 해당 서버의 공통 정책을 따른다.

APK를 계속 배포할 때는 해당 코드가 열린 상태인지 확인한다. 코드 재발급이 필요하면 운영 서버에서 `python3 access_gateway.py --db access.sqlite3 issue-apk '배포 이름'`으로 새 코드를 만들고 APK를 다시 빌드한다. 배포용 등록 코드는 APK에 포함되며, 운영 서버 관리 자격 증명과 외부 API 키는 서버에 둔다.

```bash
cd ~/.local/share/live-ped-nav
python3 access_gateway.py --db access.sqlite3 list-apk-invites
```

특정 APK의 신규 등록을 중단하기로 결정했다면 해당 ID를 닫는다. 이미 등록한 기기의 토큰은 계속 유효하다. 다음 예시는 초대 ID가 `2`인 경우다.

```bash
python3 access_gateway.py --db access.sqlite3 close-apk-invite 2
```

### 일회용 링크로 기기 등록

공개 HTTPS 주소가 앱에 설정된 주소와 같으면 설치된 관리 앱에서 일회용 링크로 등록할 수 있다. 링크는 기기 한 대에 사용한다. `--hours`는 등록 전 초대의 유효 시간을 정한다. 앱은 등록한 기기의 토큰을 SecureStore에 저장한다.

```bash
cd ~/.local/share/live-ped-nav
python3 access_gateway.py --db access.sqlite3 issue --origin 'https://gateway.example.org:8443' --hours 1 '등록할 기기'
python3 access_gateway.py --db access.sqlite3 list
```

예시의 주소를 운영 공개 주소로 바꾼다. Android에서는 발급한 HTTPS 링크를 열고 **관리 앱 열기**를 누른다. 현재 페이지의 버튼은 Android 전용이다. iOS 앱도 `live-ped-nav-field://invite?code=…`를 받도록 구성되어 있다. 공통 HTTPS 초대 페이지에서 iPhone을 지원하려면 서버 페이지에 해당 앱 링크를 추가한다. iPhone의 링크 열기와 등록은 실기기에서 확인한다.

등록 후 접속을 회수할 때는 `list`로 확인한 ID를 `revoke`에 전달한다. 배포용 코드가 들어 있는 기존 APK의 자동 신규 등록은 해당 코드의 `close-apk-invite` 명령으로 중단할 수 있다. 다음 배포본부터 초대 링크만 사용하려면 `EXPO_PUBLIC_SIGNAL_ENROLLMENT_CODE`를 비운 상태로 빌드한다.

## 팀원 일반 앱 서버 기능 배포 (2026-12-01 운영 적용)

루트 `server/`는 팀원 `work/navigation-updates` `23f0a4a`의 서버(지하철 도착 `GET /subway/arrivals?station=`, `crossing_edge` 횡단보도 후보와 `edge_point`, `/crossing-options` 5m 조건 제거)에 운영 중인 보행 관측 기능(`walkability*.py`, 관측 연동 `signals.py`·`routing.py`·`crossing_options.py`)을 합친 코드다. 앱이 보내는 경로 선호 인자가 있으면 `/routes` 응답은 팀원 서버와 같다. 인자 없는 요청만 기존 배포처럼 최단 거리 경로를 맨 앞에 둔다.

- **정적 보행망 DB**: `crossing_edge` 후보를 쓰려면 팀원 브랜치의 `mobile/assets/walk_network_seoul_v2.db`(64,012,288바이트, `crosswalk_road_candidates`에 `status`·`projected_longitude`·`projected_latitude`)가 필요하다. 서버는 시작할 때 이 열과 `roads`의 열을 검사하고, 없으면 기동하지 않는다. `roads`는 기존 DB들과 같다.
- **관측 DB 연결 기준**: 관측 DB는 예전에는 정적 DB **파일 전체**의 SHA-256에 묶여 있어, 횡단보도 후보만 다른 DB로 바꿔도 서버가 시작되지 않았다. 이제는 `roads`의 링크 ID·노드·횡단 여부·좌표 해시(`roads_sha256`, 스냅샷의 `network_sha256`과 같은 값)로 묶는다. 예전 관측 DB는 **원래 정적 DB 파일과 함께 한 번 열어야** 새 기준이 기록된다. 다른 파일로 바로 열면 거부한다. 기존 `network_sha256` 행은 그대로 두므로 이전 코드와 이전 DB로 원복할 수 있다.
- **게이트웨이**: `access_gateway.py`의 인증 조회 경로에 `/subway/arrivals`를 추가했다. 일반 앱은 기기 등록과 Bearer가 없으므로 공개 `8443`에서는 `401`을 받는다. 일반 앱은 테일넷의 `443`(팀 서버 직접 연결)을 쓰거나 기기 등록을 이식해야 한다.

### 적용 순서

2026-12-01 08:14 KST에 아래 순서로 운영 VM에 적용했다. 실행 코드 디렉터리는 `app-walkability-OG46VrCj`(서버 `server/*.py`와 `access_gateway.py`를 덮어씀)이다. 정적 DB는 `app/mobile/assets/walk_network_seoul_v2.db`(팀원 DB, SHA-256 `5b18d071…`)로 바꿨다. 적용 전 코드·정적 DB·관측/등록/T-Data DB(SQLite 백업)·systemd 정의는 `~/.local/share/live-ped-nav/.nav-stage.20261201/rollback`에 있다. 원복은 그 파일을 제자리에 복사하고 `subway.py`를 지운 뒤 두 서비스를 재시작한다. `SEOUL_SUBWAY_API_KEY`는 아직 설정하지 않아 `/subway/arrivals`는 `503`이다.

배포 기준 디렉터리 `~/.local/share/live-ped-nav`에서 진행한다. 실제 코드 디렉터리는 서비스 정의와 드롭인에서 확인한다(초기 `app`, 이후 `app-walkability-…` 등 단계 디렉터리).

```bash
systemctl --user cat live-ped-nav.service live-ped-nav-access.service | grep -E '^# |ExecStart|WorkingDirectory|EnvironmentFile'
cd <팀 서버 코드 디렉터리> && sha256sum server/*.py run_budgeted_signals.py && cd .. && sha256sum access_gateway.py
python3 --version   # 3.11 이상 (hashlib.file_digest)
```

1. 코드 디렉터리, `access_gateway.py`, 정적 DB, `walkability-events.sqlite3`(서비스 정지 후 또는 `sqlite3 … ".backup …"`)를 백업한다.
2. 저장소의 `server/*.py`를 코드 디렉터리의 `server/`에, `rubik_pi/server/access_gateway.py`를 배포 기준 디렉터리에 올린다. `run_budgeted_signals.py`는 바뀌지 않았다.
3. 팀원 DB를 임시 이름으로 올린 뒤, **정적 DB를 바꾸기 전에** 코드 디렉터리에서 다음을 실행한다. 관측 DB를 현재 DB로 검증해 새 기준을 기록하고, 새 DB의 열과 `roads`가 같은지 확인한다.
   ```bash
   python3 -m server.walkability <관측 DB> <현재 정적 DB> <새 정적 DB>
   ```
4. `roads_sha256 …`이 출력되면 정적 DB 자리에 새 DB를 넣고(기존 파일은 보관), `app/.env`에 `SEOUL_SUBWAY_API_KEY`를 추가한 뒤 두 서비스를 재시작한다.
5. 확인: 내부 `/health` `200`, 공개 `/health` 무인증 `401`, 관리자 앱으로 경로·통행 상태 조회. 지하철은 앱 토큰으로 `/subway/arrivals?station=…`가 `200`(키 없으면 `503`).
6. 원복: 백업한 코드·게이트웨이·정적 DB를 되돌리고 두 서비스를 재시작한다. 관측 DB는 그대로 사용할 수 있다.

## Windows에서 로컬 실행

현장 관측 기능을 별도로 시험하려면 아래 [보드 관측과 링크 통행 상태](#보드-관측과-링크-통행-상태)를 참고한다.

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

## 보드 관측과 링크 통행 상태

- 관측 수신·조회·경로 반영을 켜려면 팀 서버에 `--walkability-db`와 함께 `--walkability-footbridges`(서울시 OA-21210 JSON), `--walkability-underpasses`(OA-21213 JSON)를 지정한다. 두 시설 자료가 모두 있어야 관측 기능을 시작할 수 있다. `--road-db`로 정적 보행망을 지정할 수 있다. 이벤트 DB는 정적 DB `roads`의 해시(`roads_sha256`)에 연결되며(이전 파일 단위 해시에서 전환, [배포 순서](#적용-순서)), 정적 DB는 읽기 전용으로 연다.
- 팀 서버와 게이트웨이에는 조회용 `RUBIK_WALKABILITY_READ_PROXY_TOKEN`을 같은 값으로 설정한다. 앱은 기존 등록 키를 사용하고, 게이트웨이는 인증 뒤 내부 키를 보낸다. 조회 전용으로 운영할 때는 `RUBIK_FIELD_UPLOAD_TOKEN`을 지정하지 않는다. 보드 업로드를 별도로 시작할 때는 두 서비스와 보드에 조회용과 다른 업로드 키를 설정한다. 업로드 요청은 게이트웨이와 팀 서버에서 각각 이 키를 확인한다.
- 보드의 `--session-observations`를 켜면 기존 `POST /v1/observations`의 위치 관측에 `sequence`를 1부터 붙인다. 정상 촬영을 명시적으로 종료하면 같은 경로에 `kind: "session_complete"`, `observation_count`, `completed_at_ms`가 있는 별도 JSON을 보낸다. 각 요청은 기존 `id`로 응답한다. 재전송은 같은 내용에 한해 성공으로 처리한다.
- 서버는 종료 표식과 순번 1부터 종료 수량까지의 모든 관측을 받은 세션만 집계한다. 종료 표식 없는 기존 관측, 테스트 보관함, 강제 종료·오류·위치 시간 초과로 중단된 세션은 링크 상태를 만들지 않는다. 보드 연결 승인 시에는 기존 대기열 DB를 보존하고 같은 디렉터리의 새 파일을 `--database`로 지정한다.
- 세션 내 같은 링크에서 유효 판정 2개 이상과 원활 또는 불가의 50% 초과 과반이 있어야 상태를 갱신한다. 보류도 유효 판정 수에 포함한다. 보류 과반, 동률, 판정 오류, 연결 불확실은 기존 상태를 유지한다. 승리 판정 중 가장 최근 촬영 시각이 저장된 상태보다 새로울 때만 갱신한다. 상태는 다음 확정 관측까지 유지한다.
- 매칭은 속도 0.7m/s 이상에서 GPS 진행 방향을 쓰고, 그렇지 않으면 30초 내 오차 범위가 겹치지 않는 인접 촬영 궤적으로 방향을 구한다. 우측으로 60~120° 기울인 카메라만 지원하며, 촬영 방향 ±60° 및 30m 안의 보행 링크를 비교한다. GPS 오차가 15m를 넘거나, 링크 양끝에 가깝거나, 여러 후보가 위치 오차 범위에서 경합하면 확정하지 않는다. 횡단보도는 갱신 대상에서 제외한다.
- 육교·지하도는 촬영 관측으로 통행 상태를 판정하지 않는다. 식별된 링크 ID와 시설 선형으로부터 `30m + GPS 오차` 안의 관측을 집계에서 뺀다. 해당 자료에는 현행 보행망에 없는 시설도 포함한다. 제외 조건에 해당하는 이전 상태도 지도 조회와 경로 비용에서 사용하지 않는다. 길찾기에는 기존 링크 연결을 사용한다. 서울시 시설 자료 밖의 입체 구조는 이 규칙으로 식별할 수 없다. [육교 공간정보](https://data.seoul.go.kr/dataList/OA-21210/S/1/datasetView.do) · [지하도 공간정보](https://data.seoul.go.kr/dataList/OA-21213/S/1/datasetView.do)
- `GET /v1/walkability?west=…&south=…&east=…&north=…`는 WGS84 경위도의 화면 범위를 받는다. 경도·위도 폭이 각각 최대 `0.05°`이며, 범위와 실제 선분이 교차하는 확정 링크만 최대 1,000개를 반환한다. 최신 관측순이고 같은 시각은 `road_id` 순이다. `truncated: true`면 범위 안에 반환된 수보다 확정 링크가 더 있다. 빈 `links`는 해당 범위에 확정된 상태가 없음을 뜻한다.
- `GET /v1/walkability/snapshot`은 인증 후 전 범위의 공개 확정 링크를 `road_id` 오름차순으로 반환한다. 형태는 `{"version":1,"network_sha256":"…","links":[]}`다. `network_sha256`은 서버 시작 때 `roads`의 링크 ID·양끝 노드·횡단 여부·좌표 문자열을 정해진 순서로 직렬화해 계산한다. [정확한 계산 규약](../NAVIGATION_PORTING.md#공통-서버-규약)
- 스냅샷의 강한 `ETag`는 응답 JSON 전체 바이트의 SHA-256이다. `If-None-Match`와 일치하면 같은 태그와 본문 없는 `304`를 반환한다. 구버전이나 기능 미설정은 `404`, 실행 중 저장소·백엔드 장애는 `503`이다. 실패 응답은 삭제된 관측을 뜻하지 않으며, 확정 상태가 없는 정상 응답은 `200`과 `links: []`다.
- `/routes`는 확정 불가 링크의 이동 구간을 제외하고 우회로를 계산하며, 우회가 없으면 기존 `404` 형태로 응답한다. 성공 경로의 `routes[].walkability`에는 현재 경로에 실제로 포함된 링크의 확정 상태만 넣는다. 이벤트 DB 읽기에 실패하면 상태 조회와 경로 계산은 `503`으로 응답한다. 기능을 켜지 않은 기존 배포에서는 `/routes`의 기존 필드가 유지된다. 응답에는 촬영 좌표·사진·보드 ID를 담지 않는다.

### 로컬 검증 주소

저장소 루트에서 합성 세션·기존 API·게이트웨이 회귀 검증은 `python -B -m unittest server.test_walkability`로 실행한다. 테스트는 임의 루프백 포트와 임시 DB를 사용한다. 테스트용 키와 별도 DB를 준비한 상태에서 지속 실행이 필요하면 두 터미널에서 아래 명령을 사용할 수 있다.

```powershell
python -B -m server.signals --mock --port 18080 --walkability-db walkability-test.sqlite3 --walkability-footbridges rubik_pi/server/facilities/OA-21210.json --walkability-underpasses rubik_pi/server/facilities/OA-21213.json
python -B rubik_pi/server/access_gateway.py --db walkability-access-test.sqlite3 serve --port 18081 --upstream-port 18080
```

HTTP API 테스트 주소는 `http://127.0.0.1:18081`이다. 조회 키는 테스트 인증 DB에 별도로 등록한다. 현재 APK는 HTTPS에서 앱 토큰을 보내므로, 합성 데이터를 사용하는 APK 검증에는 별도 HTTPS 테스트 주소가 필요하다.

합성 세션의 화면 조회 응답 예시는 다음과 같다.

```json
{"version":1,"links":[{"road_id":123,"status":"blocked","observed_at_ms":1795840201002}],"truncated":false}
```

### 운영 VM 조회 전용 배포

- 2026-11-28 기존 Funnel HTTPS `:8443`에 스냅샷과 화면 범위 조회를 활성화했다. 공개 DNS를 통해 인증된 스냅샷 `200`과 `links: []`, ETag 재조회 `304`와 빈 본문, 화면 범위 `200`, 무인증 `401`을 확인했다. `/health`, `/routes`, 네이버 장소 검색, 초대 페이지도 정상 응답했다. 기존 T-Data 사용량은 배포 전후 각각 624회였고, 한국 날짜 기준 일일 800회 제한을 유지한다.
- `live-ped-nav.service`와 `live-ped-nav-access.service`는 `nav`의 user systemd 서비스다. 최초 배포에 사용한 `walkability-readonly.conf`는 `~/.local/share/live-ped-nav/app-walkability-OG46VrCj`의 코드와 권한 `0600` 내부 조회 키 설정 파일을 지정했다. 정적 보행망과 앱 등록 DB, T-Data 집계 DB는 기존 파일을 사용한다. 별도 이벤트 DB는 `~/.local/share/live-ped-nav/walkability-events.sqlite3`다.
- 원래 서비스 정의와 코드는 VM의 `~/.local/share/live-ped-nav/.walkability-stage.OG46VrCj/rollback`에 백업했다. 되돌릴 때는 두 user systemd 서비스의 `walkability-readonly.conf`를 비활성화하고 `systemctl --user daemon-reload` 후 두 서비스를 재시작한다. 운영 앱 등록 DB와 사용량 DB는 현재 파일을 그대로 사용한다.

### 운영 보드 업로드와 관측 DB

- 2026-11-29부터 기존 HTTPS `:8443`의 `POST /v1/observations`가 보드 전용 Bearer를 받는다. 두 user systemd 서비스의 `walkability-upload.conf`가 `~/.local/share/live-ped-nav/upload-gusan-KZn9M33o/field-upload.env`를 권한 `0600`으로 읽는다. 기본 스냅샷, 앱 인증 DB, 정적 보행망, T-Data 집계 DB를 계속 사용한다.
- 운영 VM의 `/home/nav/.local/share/live-ped-nav/walkability-events.sqlite3`는 보드가 보낸 관측과 확정된 링크 상태를 담는다. 정적 보행망은 `/home/nav/.local/share/live-ped-nav/app/mobile/assets/walk_network_seoul_v2.db`다.
- 분리된 VM 포트에서 시험 완료 표식이 첫 수신 `201`과 중복 재전송 `200`에서 같은 ID를 반환했다. 운영에서는 빈 요청에 보드 키를 붙이면 입력 검사에서 `422 invalid_observation`, 앱 키를 붙이거나 인증 없이 보내면 `401`을 반환했다. 실제 촬영 세션의 수신부터 지도 표시까지는 현장 확인이 남았다.
- 2026-11-29 구산역 시험 API와 JSON 파일을 제거했다. 공개 HTTPS에서 종전 시험 주소 `404`, 기본 스냅샷 `200`과 재조회 `304`, 범위 조회와 길찾기 `200`을 확인했다. 보드 업로드 인증과 기존 DB 파일을 확인했다.
- 조회 전용으로 되돌릴 때는 두 서비스의 `walkability-upload.conf`를 비활성화하고 `systemctl --user daemon-reload` 후 두 서비스를 재시작한다. 이전 코드와 서비스 정의 백업은 `~/.local/share/live-ped-nav/.upload-stage.KZn9M33o/rollback`이다. DB는 현재 파일을 사용한다. [보드 설정과 원복](../../../Rubik_Pi_3/docs/BOARD.md#길찾기-서버-업로드)
