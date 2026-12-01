# 관리자 앱·서버 변경과 일반인용 앱 이식 기록

관리자 앱과 운영 서버에서 기능을 바꿀 때마다 관련 파일, API·저장 형식, 일반인용 앱의 적용 여부, 실행한 검증을 이 문서에 기록한다. 두 앱은 `rubik_pi/mobile`과 `mobile`에서 각각 빌드한다. 공통 경로 계산과 신호 처리는 `server`에 있다.

## 2026-11-28 내비게이션 통합

| 기능 | 관리자 앱 구현 | 일반인용 앱에 적용할 때 확인할 점 |
| --- | --- | --- |
| 경사·횡단·회전 선호도와 추천, 최근 경로 | `routePreferences.ts`, `useRoutePreferences.ts`, `routeHistory.ts`, `useRouteHistory.ts`, `MapSettings.tsx`, `PlaceSearch.tsx`, `RouteCards.tsx` | 일반인용 앱에 해당 기능이 있다. 선호도와 최근 경로 최대 20개의 기존 저장 형식, 재검색 시 최신 선호도 적용을 확인한다. |
| 고도 그래프와 지도 경사 | `RouteCards.tsx`, `RouteSlopeProfile.tsx`, `routeSlope.ts`, `App.tsx` | 그래프는 거리별 고도선을 그리고 경사율 −15·−6·0·+6·+15%를 보라·파랑·초록·주황·빨강으로 보간한다. 고도선 아래는 같은 위치의 색으로 옅게 채우고 신호등 위치는 세로선으로 표시한다. 이식할 때 SVG 선·면과 범례, 서버의 부호 있는 `grade_percent`, 샘플 기반 대체 계산, 경로 카드 높이를 함께 적용한다. 지도 경사 선은 기존 구간 색을 사용한다. |
| 도보 안내와 재탐색 | `WalkingGuide.tsx`, `walkingGuidance.ts`, `navigation.ts`, `useNavigationReroute.ts`, `useForegroundWalk.ts`, `simulatedWalk.ts` | 두 앱에서 회전 안내, 예상 시간, 도착·이탈 판정, GPS 시뮬레이션을 비교한다. 관리자 앱에는 Android GPS 스트림이 지연될 때 일회성 위치 조회로 보완하는 경로가 있다. |
| 횡단별 신호와 대안 | `routeCrossings.ts`, `signalTiming.ts`, `signalPolling.ts`, `signalCycles.ts`, `useRouteSignalCycles.ts`, `useCrossingChoices.ts`, `CrossingChoiceGuide.tsx`, `PaceNotice.tsx` | 관리자 앱의 T Data 방향 매칭과 유효 시간 검사를 비교한다. 신호·대안이 없는 경로와 오래된 관측도 함께 확인한다. |
| 외부 운영 서버 인증 | `signalApi.ts`와 경로·장소·신호·횡단 대안 호출부 | 일반인용 앱이 공개 운영 주소를 사용하게 할 때 `signalApi.ts`의 요청 및 등록 흐름을 적용한다. 두 앱의 SecureStore와 초대 링크 스킴은 앱별 설정을 사용한다. 배포용 등록 코드는 `.env.local`에 둔다. |

앱 쪽 파일은 해당 앱의 `src/`에 있다. 루트의 `App.tsx`에서 지도, 검색, 경로 및 안내를 이어 준다.

## 공통 서버 규약

| API | 규약 및 서버 구현 |
| --- | --- |
| `GET /routes` | `prefer_slope`, `prefer_crossings`, `prefer_turns`는 `low`, `normal`, `high` 중 하나다. 명시한 선호도 요청은 추천 경로를 먼저 반환하고, 기존 요청은 최단 경로를 먼저 반환한다. 응답은 `routes[].strategies`, 추천 메타데이터와 고도 샘플을 포함한다. `server/routing.py`, `server/route_costs.py`, `server/elevation.py`. |
| `GET /signals/{id}`, `GET /places/search`, `GET /health` | 공개 운영 주소에서는 등록 기기의 `Authorization: Bearer …` 헤더를 사용한다. 신호 API가 제한을 걸면 `Retry-After`를 전달한다. `/health`의 `api_calls`와 `api_calls_day`는 한국 날짜별 T-Data 상류 호출량과 날짜(`YYYY-MM-DD`)다. 일반인용 앱에 카운터를 이식할 때 `ApiCallCounter.tsx`의 자정 표시 갱신을 함께 적용한다. |
| `POST /crossing-options` | 같은 기기 토큰으로 경로의 보행 링크 ID 목록을 `{ links }`에 담아 보내고 대안 목록을 받는다. `choices: []`도 정상 응답이다. `server/crossing_options.py`, `rubik_pi/server/access_gateway.py`. |
| `POST /v1/invites/redeem` | 앱에 포함된 배포용 등록 코드와 설치별 난수로 기기를 등록한다. 앱은 기기 토큰을 SecureStore에 저장한다. 운영 초대가 열려 있으면 등록 횟수와 만료 기간에 제한이 없다. [운영 및 재빌드](server/README.md#앱-서버-주소와-등록) |
| `GET /v1/walkability` | 앱의 기존 조회 Bearer 인증을 사용한다. `west`, `south`, `east`, `north`는 WGS84 경위도다. `{"version":1,"links":[{"road_id":123,"status":"blocked","observed_at_ms":1795840200000}],"truncated":false}` 형식이다. 확정 상태가 없으면 `links: []`다. [범위와 결과 제한](server/README.md#보드-관측과-링크-통행-상태) |
| `GET /v1/walkability/snapshot` | 기존 조회 Bearer로 전 범위 `{version: 1, network_sha256, links}`를 가져온다. `links`는 라우팅에서 사용하는 공개 확정 상태이며 `road_id` 오름차순이다. 같은 `ETag`를 `If-None-Match`로 보내면 본문 없는 `304`를 반환한다. 기능 미설정은 `404`, DB 장애는 `503`이다. |
| `GET /routes`의 `routes[].walkability` | 경로에 사용된 링크의 확정 상태를 같은 형식으로 반환한다. 운영 서버에 이벤트 기능이 없으면 이 필드가 생략될 수 있다. 서버는 확정 불가 링크를 경로에서 제외한다. |

2026-11-29 운영 HTTPS에서 기존 앱 인증으로 기본 조회 `200`과 조건부 `304`를 확인했다. 보드 업로드를 활성화했고 검증 직후 운영 관측 DB는 비어 있었다. [운영 확인](server/README.md#운영-보드-업로드와-관측-db) · [로컬 검증](server/README.md#로컬-검증-주소)

`network_sha256`은 `SELECT id,bgng_lnkg_id,end_lnkg_id,crswk,coordinates FROM roads ORDER BY id`의 행을 `json.dumps(row,ensure_ascii=False,separators=(',', ':')).encode('utf-8') + b'\n'`으로 직렬화한 바이트를 순서대로 SHA-256에 누적한 값이다. `coordinates`는 DB 원문 문자열이고, 앱 DB 파일 전체의 해시는 쓰지 않는다.

이식 후에는 새 앱 데이터에서 외부 서버에 자동 등록되는지, 기존 앱 데이터와 배포용 APK가 각각 동작하는지 확인한다. 서울역–신촌역은 추천·최단 구분, 연속 경사색 및 신호 표식을 함께 볼 수 있는 회귀 경로다. 횡단 대안이 없는 운영 응답과 선택 가능한 대안이 있는 테스트 입력을 모두 확인한다.

그래프의 신호등 세로선은 횡단시설 위치를 나타낸다. 실시간 상태는 해당 시설의 교차로·방위 매칭, 서버의 보행 방향 데이터, 관측 시각을 별도로 확인해 표시한다. `신호 연결 미확인`은 교차로 ID에 연결되지 않은 시설이고, `오래된 데이터`는 응답의 관측 시각이 실시간 기준을 넘은 상태다.

## 2026-11-28 입체 보행로 확인

- 관리자 앱과 일반인용 앱의 내장 DB, 외부 운영 서버가 읽는 DB에는 각각 279,016개 보행 링크가 있다. 세 DB 스키마에는 `grade_separated_roads`가 없다. 원본 보행망에 들어 있던 일부 육교는 연결된 일반 링크로 경로 탐색에 쓰인다. 현재 API의 `links`와 앱 지도는 해당 링크 유형을 표시하지 않는다.
- 백업 `154edee`의 DB만 신규 육교 40개와 지하도 2,986개를 `grade_separated_roads`에서 구분한다. 백업 코드로 육교 42286과 지하도 123587이 연결된 일반 보행로를 거쳐 양방향 경로에 선택되는 것을 확인했다. 백업 라우터는 출발·도착 위치를 신규 입체 링크에 직접 붙이지 않는다. 운영 DB에 대조한 결과 신규 3,026개 링크가 모두 없었다.
- 경로 고도 프로필과 최소 경사·추천 경로의 경사 비용은 지도 좌표의 지형 타일 고도를 사용한다. 백업 입체 링크 좌표도 경도·위도의 두 값이다. 육교 상판, 지하 통로, 계단·램프의 실측 높이와 경사를 반영하려면 시설별 고도 또는 실제 경사 자료가 필요하다. [고도 프로필](../server/elevation.py) · [경사 비용](../server/route_costs.py)

## 관리자 앱 전용 현장 기능

- Android와 iOS는 `rubik_pi/mobile/modules/board-ssh`의 같은 Go SSH·SFTP 엔진으로 보드를 연결한다. Expo의 Kotlin·Swift 어댑터는 기존 `BoardSsh` API를 제공한다. 비밀번호 인증, 원격 종료 코드와 표준 출력·오류, SFTP 전송 진행률, 권한 `600` 파일 및 연결 종료를 양쪽에서 같은 방식으로 처리한다. 일반인용 앱에 보드 설치 기능을 이식할 때만 이 모듈과 Expo 빌드 플러그인을 함께 옮긴다. [보드 설치 및 점검](board_setup/README.md)
- `BoardInstaller.tsx`와 `boardSetup.ts`에서 SSH로 `qairt-libs`, `qairt-dsp-binaries`, `qcom-fastrpc1`의 설치 여부와 버전, QNN HTP 라이브러리 및 FastRPC cDSP 장치 존재를 읽는다. 별도 점검 버튼과 설치 전 단계에서 같은 조회를 쓴다. [보드 설치 및 점검](board_setup/README.md)
- `FieldTestSessionView.tsx`는 촬영 보관함 세션 헤더에서 `목록`, 가운데 한 줄 촬영 시각(`261128 16:30`)과 그 아래 보드 이름, `저장`을 배치한다. 저장 진행률과 완료 상태는 저장 중이거나 완료됐을 때 표시한다. 보드 연결 정보가 없으면 `BoardInstaller.tsx`의 `(권장)` 안내를 펼쳐 시작한다.

## 서울시 시설별 보행 신호 시험

- `rubik_pi/mobile/assets/seoulSignalReference.json`에는 서로를 향하는 보행등 면 11,863쌍과 그중 11월 22·26·28일 반복 수신 조건에 맞는 T-Data 방향 배정 2,783곳을 담았다. `routeCrossings.ts`는 `crosswalk_candidates[].id`를 문자열로 연결하고 실제 선택된 링크와 사용 구간, 시설 좌표, 보행등 두 면과의 정렬을 확인한다. 다른 시설 ID를 묶는 거리 기반 그룹화는 제거했다. 양끝 좌표는 EPSG:5186에서 WGS84로 변환한 후보 위치다. [원본과 필터](../../Rubik_Pi_3/docs/jobs/seoul_crosswalk_signals_20261128/APP_HANDOFF.md)
- **설정 → 도보 안내 테스트 모드**에서 경로 미리보기와 안내에 시설별 신호 조회가 열린다. 정확한 `itst_id`와 `field_prefix`로 조회하고, 현재값은 송신 시각과 응답 지연까지 합쳐 30초 이내이며 적·녹 상태와 양의 잔여시간이 함께 유효할 때 표시한다. 보류 시설은 구간을 보존하고 다른 방위를 대신 읽지 않는다. 실시간과 모의 응답을 화면에서 구별한다. 현장 점등과의 일치와 상시 경로 비용 반영은 검증 범위 밖이다.
- `SignalReference.tsx`는 경찰청 자료에서 일반 요일 7일을 연결한 사거리 106곳의 시간대별 교차로 주기와 성수사거리의 날짜가 있는 관측 19주기를 표시한다. 이름과 위치를 독립적으로 대조해 경로 DB의 그룹 번호 102개와 일반 지도 신호 패널의 T-Data ID 93개를 연결했다. 두 접근 경로의 합집합은 106곳이다. 어느 쪽인지 경합하는 자료는 억제한다. 운영계획의 시작 시각은 개별 보행등의 전환 시각으로 사용하지 않는다. 휴일·예약 예외와 녹색·점멸 복원은 화면에 포함하지 않았다. [공식 요일 코드](https://www.utic.go.kr/guide/utisRefSig.do)
- 자료를 다시 생성하려면 Python 환경에 `pyproj`를 마련해 `python rubik_pi/mobile/scripts/build_seoul_signal_data.py <워크스페이스 경로>`를 실행한다. 일반인용 앱에서 적용할 때는 생성 자산, 시설별 매칭, 실시간 검증, 자료 보기 컴포넌트를 함께 가져오고 Android·iOS에서 경로 양방향과 보류 구간을 검증한다. 서버 응답의 기존 `crosswalk_candidates` 링크 범위와 `/signals/{itstId}` 필드를 사용한다.
- 지도 상세에서 교차로 핀을 선택하면 `crosswalkMapLinks.ts`가 앱 SQLite의 `crosswalk_road_candidates`와 `roads`를 시설 ID로 연결한다. 시설 중심은 링크 안쪽 20–80% 구간에서 5m 이내, 양끝 보행등은 링크 양끝에서 각각 10m 이내여야 한다. 보행등 축과의 각도 35° 이내 및 길이 비율 0.6–1.6을 통과한 유일한 링크의 전체 좌표를 그린다. 다른 시설과 링크를 공유하거나 후보가 여럿이면 해당 선을 표시할 근거가 부족하다. 동봉 DB에서 1,599곳의 링크를 찾았고 해당 교차로는 1,114곳이다.
- 지도와 신호 목록은 같은 응답을 사용한다. 해당 방위의 유효한 실시간 응답을 녹색·적색으로, 값이 없거나 만료·모의 응답이면 보행 링크 곡선을 따르는 회색 점선으로 표시한다. 경로의 신호 상세는 도보 안내 테스트 모드 응답을 재사용하며, 교차로 핀에서 조회하는 동안 돌아가는 경로 수집에서는 같은 ID를 제외한다. 이식 시 `App.tsx`, `SignalPanel.tsx`, `CrosswalkSignalLegend.tsx`, `seoulSignalReference.ts`, `signalTiming.ts`, `crosswalkMapLinks.ts`와 `navigation.ts`의 링크 자르기 함수를 함께 적용한다.

## 현장 보행로 통행 상태

- 앱 시작과 전경 복귀 시 인증된 `GET /v1/walkability/snapshot`을 조회한다. `links[]`는 `road_id`, `status` (`passable` 또는 `blocked`), `observed_at_ms`를 담는다. `network_sha256`이 내장 DB의 논리 지문과 일치하면 서버 주소별로 스냅샷과 `ETag`를 기기에 저장한다. 새 응답에는 전체 상태가 들어 있고 `304`면 기존 상태를 재사용한다. 저장한 지문은 `walkNetwork.ts`에 있으며 DB를 교체할 때 [같은 계산 규약](#공통-서버-규약)으로 갱신한다.
- 관리자 앱에서 보드의 일반 촬영 종료를 확인하면 서버 스냅샷을 다시 요청한다. 종료 시 대기 중인 업로드가 있으면 대기열이 비워졌을 때 한 번 더 조회한다. 상시 GPS 위치 표시는 `useForegroundWalk.ts`의 전경 구독을 메인 지도와 도보 안내가 함께 사용한다.
- 지도에서 `보행로 통행 상태`를 켜면 기존 `roads.id` 좌표에 적용하며 표시 여부는 다음 실행에 이어진다. 레이어가 활성인 동안 20초 간격으로 재확인하고 백그라운드 진입 시 요청을 취소한다. 새 조회가 실패하면 마지막으로 저장한 상태라고 명시한다. 인증 거절 또는 보행망 버전 불일치가 확인되면 해당 서버의 저장본을 폐기한다. 선을 누르면 관측 시각을 KST로 표시한다.
- 스냅샷 기능이 없는 구 서버에서 저장본이 없으면 `GET /v1/walkability?west=…&south=…&east=…&north=…`를 사용한다. 가로·세로 폭이 각각 0.03° 이하이고 안쪽 보행망 표시가 가능한 화면에서만 조회한다. `truncated`는 부분 응답으로 표시한다. 상태가 오지 않은 링크는 미확인 상태다.
- `GET /routes`의 `routes[].walkability`는 해당 경로에서 사용한 링크의 같은 레코드 배열이다. 관리자 앱은 실제 `routes[].links[].id`와 일치하는 것만 경로 카드에 집계한다. 빈 배열은 확인된 통행 정보 없음, 필드 누락 또는 잘못된 필드는 기존 경로 카드로 처리한다. 앱은 서버가 계산한 경로를 표시한다.
- 일반인용 앱 이식 범위는 `walkability.ts`, `walkabilitySnapshot.ts`, `useWalkability.ts`, `WalkabilityLegend.tsx`, 지도 연결과 경로 응답·카드 변경이다. 정적 DB 지문과 서버 지문을 대조하고, 앱 인증과 기기 저장, 빈 배열·미지원 응답 처리도 함께 적용한다. 촬영 보관함의 링크 갱신 후보는 앱 안에서 별도로 계산된다.
