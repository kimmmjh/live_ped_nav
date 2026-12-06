# live_ped_nav 구조와 통신 규약

일반 앱·관리자 앱·서버·RUBIK Pi 보드가 무엇으로 만들어졌고 서로 어떤 형식으로 주고받는지 정리한 문서다. 2026-12-02 기준 코드에서 확인한 현재 동작을 적었다. 기능을 바꿀 때는 해당 절을 함께 고친다.

## 1. 한눈에 보기

```
 일반 앱 (mobile/)  ─┐   HTTP + JSON (인증 없음)
                     ├──────────────────────────▶  API 서버 (server/)  ──▶ T-Data 신호 API
 관리자 앱 (rubik_pi/mobile/) ┘                      http://35.216.101.6    ──▶ 네이버 장소 검색 API
        │                                                ▲              ──▶ 서울시 지하철 도착 API
        │ HTTP + JSON, Bearer 연결 키                     │              ──▶ 지형 고도 타일(AWS)
        ▼                                                │
 RUBIK Pi 보드 (rubik_pi/board_local_code) ───────────────┘
        HTTP + JSON, Bearer 업로드 키 (POST /v1/observations)
```

- 두 앱은 같은 서버를 쓴다. 서버 주소는 각 앱 `.env.local`의 `EXPO_PUBLIC_SIGNAL_API_URL` 한 줄이다.
- 보드는 관리자 앱과만 직접 통신하고(같은 Wi-Fi 또는 같은 Tailscale), 촬영 판정 결과를 서버로 올린다.
- 앱의 길·보행망 지도는 앱에 들어 있는 SQLite DB를 쓰고, 경로 계산은 서버가 한다.

## 2. 구성 요소와 기술 스택

| 구성 요소 | 위치 | 기술 | 담당 |
|---|---|---|---|
| 일반 앱 | `mobile/` | Expo SDK 58, React Native 0.88, React 19.3, TypeScript, 네이버 지도(`@mj-studio/react-native-naver-map` 2.9.1), `expo-sqlite`, `expo-location`, `expo-secure-store` | 팀원 |
| 관리자 앱 | `rubik_pi/mobile/` | 일반 앱과 같은 스택 + `react-native-svg`, `expo-task-manager`(백그라운드 위치), 자체 네이티브 모듈 `BoardSsh`(Go SSH·SFTP, gomobile) | 사용자 |
| API 서버 | `server/`, `demos/live_signal_map.py`, `rubik_pi/server/run_budgeted_signals.py` | Python 3.13 표준 `http.server`(ThreadingHTTPServer), `requests`, `python-dotenv`, `Pillow`, SQLite | 공동 (보행 관측은 사용자) |
| 보드 | `rubik_pi/board_local_code` (보드에는 설치 묶음으로 복사) | Ubuntu 24.04, Python, OpenCV, ONNX Runtime QNN 1.23(Qualcomm NPU), systemd | 사용자 |
| 운영 서버 | GCP VM `rubik-pi` | Debian 13, systemd `live-ped-nav.service`, 고정 IP `35.216.101.6`, 포트 80 | 사용자 |

## 3. 앱 ↔ 서버 (HTTP, JSON)

- 기본 주소: `http://35.216.101.6` (앱의 `EXPO_PUBLIC_SIGNAL_API_URL`)
- 인증: 없음. 앱은 `src/signalApi.ts`의 `fetchSignalApi(path, options)`로만 서버를 부른다. 주소가 `https://`이고 등록 코드가 있을 때만 기기 토큰을 붙이는 예전 기능이 남아 있지만 지금은 쓰지 않는다.
- 응답: 항상 `Content-Type: application/json; charset=utf-8`. 실패는 `{"error": "설명"}`과 4xx/5xx. 상류 API 제한일 때 `retry_after`(초)와 `Retry-After` 헤더가 붙는다.
- 좌표는 모두 WGS84 `[경도, 위도]` 순서다. 거리는 미터, 시각은 별도 표시가 없으면 Unix 초(`*_ms`는 밀리초).

| 메서드·경로 | 요청 | 응답 요약 | 외부 호출 |
|---|---|---|---|
| `GET /health` | 없음 | `{ok, mock, api_calls, api_calls_day}` — 오늘(KST) T-Data 호출 수 | 없음 |
| `GET /places/search?q=` | `q`: 검색어 | `{places: [{name, address, latitude, longitude}]}` | 네이버 |
| `GET /routes?origin_lon=&origin_lat=&destination_lon=&destination_lat=[&prefer_slope=&prefer_crossings=&prefer_turns=]` | 선호: `low`·`normal`·`high` | 아래 "경로 응답" | 지형 타일(캐시) |
| `POST /crossing-options` | `{links: [경로의 links 그대로]}` | `{choices: [{id, name, start_m, end_m, options: [원래 구간, 대안 구간], alternative}]}` | 없음 |
| `GET /signals/{교차로ID}` | 교차로 ID(`mobile/assets/intersections.json`) | 아래 "신호 응답" | T-Data (서버 캐시, 하루 800회 제한) |
| `GET /subway/arrivals?station=` | 역 이름(“역” 제외, 예 `신촌`) | `{directions: [{id, label, arrivals: [도착 Unix초], message?, estimated_arrival?}]}` | 서울시 지하철 (20초 캐시, 키 없으면 503) |
| `GET /v1/walkability?west=&south=&east=&north=` | 화면 범위(경위도 폭 0.05° 이하) | `{version: 1, links: [{road_id, status, observed_at_ms}], truncated}` — `status`는 현재 `"blocked"`만 보낸다(아래 참고) | 없음 |
| `GET /v1/walkability/snapshot` | `If-None-Match` 선택 | `{version: 1, network_sha256, links: [...]}` + `ETag`(같으면 304) | 없음 |

통행 상태 필터: 서버는 보드가 보낸 모든 판정(`passable`·`blocked`·`hold`)을 저장하고 링크 상태(`passable`·`blocked`)를 확정하지만, 앱으로 보내는 세 응답(`/v1/walkability`, `/v1/walkability/snapshot`, 경로의 `walkability`)에는 `server/walkability.py`의 `PUBLIC_STATUSES`(현재 `blocked`)에 든 상태만 담는다. 형식과 필드는 그대로다. 앱은 스냅샷을 통째로 교체하므로 불가였던 링크가 원활로 확정되면 목록에서 빠져 지도 표시도 사라진다. 경로 계산은 서버 내부에서 전체 상태를 읽는다.

### 경로 응답 (`GET /routes`)

최상위는 첫 경로의 필드와 `routes`(최대 5개 대안), `route_notes`(계산하지 못한 전략 설명)를 함께 담는다. 각 경로:

| 필드 | 형식 |
|---|---|
| `distance_m`, `coordinates` | 총 거리, `[[경도, 위도], ...]` |
| `links` | `[{id, crswk, from_fraction, to_fraction}]` — 보행망 링크와 링크 안의 통과 구간(0~1) |
| `crosswalks` | 횡단 링크 선분 `[[[경도, 위도], ...], ...]` |
| `crosswalk_candidates` | `[{id, intersection_name, has_signal, longitude, latitude, tgis_intersection_id, road_id, distance_m, fraction, rank, status, projected_longitude, projected_latitude, along_m, signal_facility_count, edge_point?}]` — `edge_point`는 횡단 링크 위 투영점(`crossing_edge` 후보) |
| `snapped_origin`, `snapped_destination` | `{link_id, fraction, coordinates, distance_m}` |
| `strategies`, `strategy_labels`, `recommended`, `recommendation_cost_seconds` | 전략 이름(`distance`·`recommended`·`turns`·`crossings`·`gentle`)과 표시 이름 |
| `elevation` | `{status, source, estimated, ascent_m, descent_m, samples: [{distance_m, elevation_m}], segments: [{grade_percent, coordinates}]}` |
| `walkability` | 이 경로가 지나는 링크 중 보드 관측으로 통행 불가가 확정된 링크 `[{road_id, status, observed_at_ms}]` (통행 불가 링크는 경로 계산에서 피하므로 보통 빈 배열) |

선호 인자가 없으면 최단 거리 경로를 맨 앞에 둔다(예전 클라이언트 호환). 두 앱은 사용자의 경로 선호 설정을 함께 보낸다.

### 신호 응답 (`GET /signals/{id}`)

```json
{"id": "1716", "mock": false, "fresh": true, "data_age_seconds": 3.2, "max_age_seconds": 30,
 "observed_at": 1795833600, "server_time": 1795833603,
 "signals": [{"direction": "nt", "status": "green", "remaining_seconds": 18,
              "raw_state": "protected-Movement-Allowed", "invalid_time": false}]}
```

- `direction`: `nt`·`ne`·`et`·`se`·`st`·`sw`·`wt`·`nw` (북·북동·…, 교차로 기준 보행 신호 방향)
- `status`: `red`·`green`·`unknown`. `raw_state`는 T-Data 원래 값(`stop-And-Remain`, `protected-Movement-Allowed`, `permissive-Movement-Allowed`)
- `remaining_seconds`: 남은 초, 모르거나 시각이 잘못됐으면 `null`(`invalid_time: true`)
- `fresh`: 관측이 `max_age_seconds` 이내인지. 앱은 이 값과 경과 시간을 보고 표시 여부를 정한다

## 4. 보드 → 서버 업로드

- `POST {서버}/v1/observations`, `Content-Type: application/json`, `Authorization: Bearer <업로드 키>`
- 업로드 키: 서버 `~/live-ped-nav/field-upload.env`의 `RUBIK_FIELD_UPLOAD_TOKEN`과 보드 `/etc/rubik-field-observation-upload.env`의 같은 이름 값이 일치해야 한다. 키가 없으면 401.
- 한 요청 16KB 이하. 성공 `201 {id}`, 같은 내용 재전송 `200 {id}`, 형식 오류 `422 {error: "invalid_observation"}`.

판정 관측(`kind: "classification"`, 사진 한 장):

```json
{"version": 1, "id": "<32자 16진수>", "board_id": "rubik-01", "session_id": "<32자 16진수>", "sequence": 1,
 "kind": "classification", "captured_at_ms": 1795840200000, "camera_yaw_deg": 90,
 "location": {"timestamp_ms": 1795840199500, "longitude": 126.97, "latitude": 37.55,
              "accuracy_m": 4.0, "speed_mps": 1.2, "heading_deg": 270},
 "model_version": "…", "stage1": "assessable", "stage1_score": 0.97,
 "stage2": "blocked", "stage2_score": 0.91, "verdict": "blocked"}
```

- `verdict`: `passable`·`blocked`·`hold`. `hold`이면 `reason`(`unassessable`·`stage1_low_confidence`·`stage2_low_confidence`)이 필요하다.
- 시험 촬영은 `kind: "capture_test"`(판정 필드 없음)이며 상태 집계에 쓰지 않는다.
- 세션 종료 표식: `{"version": 1, "id", "board_id", "session_id", "kind": "session_complete", "observation_count", "completed_at_ms"}`. 서버는 종료 표식과 1부터 `observation_count`까지의 모든 관측을 받은 세션만 집계한다.
- 집계 규칙(과반·교각/지하도 제외 등)은 [rubik_pi/server/README.md](rubik_pi/server/README.md#보드-관측과-링크-통행-상태)에 있다.

## 5. 관리자 앱 ↔ 보드

- 주소: `http://<보드 IP>:8765` — 같은 Wi-Fi의 사설 IP(`192.168.x`·`10.x`·`172.16~31.x`) 또는 Tailscale IP(`100.64~127.x`)만 받는다.
- 인증: 모든 요청에 `Authorization: Bearer <연결 키>`(보드 `/etc/rubik-field-capture.env`의 `RUBIK_FIELD_CONTROL_TOKEN`, 16~128자 출력 가능 ASCII). 틀리면 401.

| 메서드·경로 | 용도 |
|---|---|
| `GET /v1/status` | `{version, board_id, session_id, state: idle·starting·running·stopping·error, camera_ready, model_configured, camera_modes, frames, last, error, server_time_ms, location, upload, phone_model?}` |
| `GET /v1/preview` | 카메라 미리보기 JPEG |
| `POST /v1/session/start` | `{test_mode: bool, camera_mode: "auto"·"vehicle", initial_location?}` → `{session_id, test_mode, camera_mode}` |
| `POST /v1/session/stop` | `{session_id}` → `{stopping: true}` |
| `POST /v1/location` | 휴대폰 위치 `{timestamp_ms, latitude, longitude, accuracy_m?, speed_mps?, heading_deg?}` → `{accepted: true}` |
| `GET /v1/capture-sessions`, `/v1/test-sessions` | 일반·시험 촬영 세션 목록 |
| `GET /v1/{capture\|test}-sessions/{id}/records`, `/v1/{capture\|test}-records/{id}` | 세션의 사진·위치·판정 |
| `POST /v1/phone-model/{bundle}/part1·part2·prepare` | 앱에 든 판정 모델을 보드에 설치 |
| `POST /v1/{capture\|test}-sessions/{id}/video` | 세션 사진으로 시연 영상 만들기 시작 → 202 `{state: building, photos_done, photo_count}`. 촬영 중이면 409 `capture_in_progress`, 다른 세션을 만드는 중이면 409 `video_busy` |
| `GET /v1/{capture\|test}-sessions/{id}/video` | `{state: none·building·ready·error, photos_done?, photo_count, started_at_ms, ended_at_ms, frames, fps, files: {clean, overlay}}` |
| `GET /v1/{capture\|test}-sessions/{id}/video/{clean\|overlay}.mp4` | 판정 사진을 촬영 시각대로 이은 H.264 MP4(1280×720, 10fps). `overlay`는 사진마다 판정·점수·시각 표시 |

시연 모드(관리자 앱 설정의 "디버그" 묶음 스위치)는 일반 촬영과 함께 휴대폰 후면 카메라를 녹화하고, 촬영이 끝나면 위 영상 두 개를 받아 휴대폰 사진 앱의 `LivePedNav 시연` 앨범에 저장한다. 파일 이름의 시각이 각 영상의 시작 시각이다. 보드 영상은 보드에 최근 10개 세션만 남는다(`/var/lib/rubik-field-capture/session-videos`).

새 보드 설치는 앱이 SSH(계정 비밀번호)로 설치 묶음(`rubik_pi/mobile/assets/board-setup/rubik-field-setup.bin`)을 보내 `install.sh`를 실행한다. [rubik_pi/board_setup/README.md](rubik_pi/board_setup/README.md)

## 6. 데이터 파일

| 파일 | 내용 |
|---|---|
| `mobile/assets/walk_network_seoul_v2.db` (서버와 일반 앱), `rubik_pi/mobile/assets/` 같은 파일(관리자 앱) | SQLite. `roads`(보행망 링크 279,016개: id, 양끝 노드, 길이, `crswk` 횡단 여부, 범위, 좌표 JSON), `road_cells`(0.002° 격자 색인), `crosswalk_facilities`(서울시 횡단보도 시설), `crosswalk_road_candidates`(시설↔링크 후보, `status`: `unverified`·`crossing_edge`), `crosswalk_import_metadata` |
| `mobile/assets/intersections.json` | T-Data 신호 교차로 목록(id, 이름, 좌표). 서버와 앱이 같은 파일을 쓴다 |
| `mobile/assets/intersection_signal_matches.json` | 일반 앱의 교차로 중복 ID 검증표 |
| `rubik_pi/mobile/assets/seoulSignalReference.json` | 관리자 앱의 시설별 보행등 방향 배정·신호 운영계획 |
| 서버 `~/live-ped-nav/walkability-events.sqlite3` | 보드 관측과 확정 링크 상태. 보행망 `roads` 해시에 묶인다 |
| 서버 `~/live-ped-nav/tdata-usage.sqlite3` | 날짜별 T-Data 호출 수 |

앱에 넣은 DB를 바꾸면 기기의 기존 사본이 남으므로 `App.tsx`의 `databaseName`도 바꾼다.

## 7. 설정값과 비밀값 (Git에 넣지 않는다)

| 위치 | 변수 |
|---|---|
| 서버 `~/live-ped-nav/app/.env`, 로컬 실행 시 저장소 루트 `.env` | `TDATA_SIGNAL_API_KEY`, `NAVER_SEARCH_CLIENT_ID`, `NAVER_SEARCH_CLIENT_SECRET`, `SEOUL_SUBWAY_API_KEY`(선택) |
| 서버 `~/live-ped-nav/field-upload.env` | `RUBIK_FIELD_UPLOAD_TOKEN` |
| 각 앱 `.env.local` | `EXPO_PUBLIC_SIGNAL_API_URL` (빌드할 때 앱에 들어간다. 바꾸면 재빌드) |
| 보드 `/etc/rubik-field-capture.env`, `/etc/rubik-field-observation-upload.env` | `RUBIK_FIELD_CONTROL_TOKEN`(앱 연결 키), `RUBIK_FIELD_UPLOAD_TOKEN` |

## 8. 실행과 배포

| 상황 | 명령 |
|---|---|
| PC에서 서버 실행 | 저장소 루트에서 `python -m server.signals --host 0.0.0.0 --port 8000` (`--mock`이면 T-Data를 부르지 않는 합성 신호). 같은 Wi-Fi의 폰은 앱 `.env.local`을 `http://<PC IP>:8000`으로 |
| 서버 테스트 | `python -B -m unittest server.test_crossing_options server.test_elevation server.test_places server.test_route_objectives server.test_routing server.test_signals server.test_subway server.test_walkability` |
| 운영 서버 배포 | WSL에서 `bash rubik_pi/server/deploy.sh` (DB까지 `--with-db`, 새 VM은 `--setup`) |
| 앱 빌드(Android) | 앱 폴더에서 `npx expo prebuild --platform android --no-install` → `android/`에서 `gradlew assembleRelease` (관리자 앱은 Windows 경로 길이 때문에 짧은 경로 사본에서 빌드) |
| 보드 업로드 주소 변경 | 보드에서 `sudo ./use_receiver.sh http://<서버>/v1/observations` |

## 9. 함께 바꿀 때 지킬 것

- 서버 경로·필드를 추가할 때는 기존 필드를 지우거나 뜻을 바꾸지 않는다(두 앱과 보드가 따로 배포된다). 새 필드는 선택값으로 추가하고 이 문서 3~5절에 적는다.
- 앱은 서버를 `fetchSignalApi`로만 부른다. 주소를 코드에 직접 쓰지 않는다.
- 보행 관측 관련 코드(`server/walkability*.py`, `signals.py`의 `walkability`·`upload_token` 부분)는 `--walkability-db` 옵션이 없으면 꺼진다. 이 부분은 지우지 않는다.
- 공용 데이터(`walk_network_seoul_v2.db`, `intersections.json`)를 바꾸면 서버(`deploy.sh --with-db`)와 두 앱을 함께 갱신한다. 보행망 `roads`가 바뀌면 서버의 관측 DB가 맞지 않아 시작되지 않는다.

## 10. 팀원 변경 반영 순서

`main`에 들어온 `server/`·`mobile/` 변경을 운영 서버와 관리자 앱에 반영하는 순서다.

1. **병합**: `main`을 받아 작업 브랜치(`rubik-pi-board`)에 합친다. 충돌이 나면 아래 두 곳은 새 서버에서 동작하는 쪽을 남긴다.
   - `server/signals.py`의 `open_or_permits`: 조회 키가 없으면 관측 조회를 공개로 허용
   - `mobile/app.json`, `rubik_pi/mobile/app.json`의 HTTP 허용(Android `usesCleartextTraffic`, iOS `NSAllowsArbitraryLoads`)
2. **`server/`가 바뀐 경우**
   1. 8절의 서버 테스트를 실행한다.
   2. WSL에서 `bash rubik_pi/server/deploy.sh`를 실행한다. `mobile/assets/walk_network_seoul_v2.db`도 바뀌었으면 `--with-db`를 붙인다. 끝나면 스크립트가 `/health` 응답을 보여 준다.
   3. 스크립트가 자동으로 처리하지 않는 경우는 직접 처리한다.

      | 변경 | 할 일 |
      |---|---|
      | `server/`에 새 `.py` 파일 | 없음. `server/*.py`는 모두 올라간다 |
      | 새 Python 패키지 | VM에서 `~/live-ped-nav/venv/bin/pip install <패키지>` |
      | 새 외부 API 키 | VM의 `~/live-ped-nav/app/.env`에 변수를 추가하고 다시 배포 |
      | `server/` 밖의 새 데이터 파일 | `deploy.sh`의 복사 목록에 한 줄 추가 |
      | 새 실행 옵션 | `deploy.sh`의 systemd `ExecStart`에 추가하고 `--setup`으로 다시 배포 |
3. **`mobile/`이 바뀐 경우**
   - 일반 앱: `.env.local`의 `EXPO_PUBLIC_SIGNAL_API_URL=http://35.216.101.6`을 그대로 두고 다시 빌드한다.
   - 관리자 앱: 필요한 기능만 `rubik_pi/mobile/`로 옮긴다.
   - 공용 데이터: 관리자 앱은 `rubik_pi/mobile/assets/`에 `walk_network_seoul_v2.db`와 `intersections.json`의 **별도 사본**을 둔다. `mobile/assets/`의 원본이 바뀌면 이 사본도 바꾸고 서버도 `--with-db`로 배포해, 세 곳을 같은 파일로 맞춘다.
4. **보드**: 보통 할 일이 없다. 4절의 업로드 형식이 바뀔 때만 보드 코드를 고친다.
