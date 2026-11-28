# 관리자 앱·서버 변경과 일반인용 앱 이식 기록

관리자 앱과 운영 서버에서 기능을 바꿀 때마다 관련 파일, API·저장 형식, 일반인용 앱의 적용 여부, 실행한 검증을 이 문서에 기록한다. 두 앱은 `rubik_pi/mobile`과 `mobile`에서 각각 빌드한다. 공통 경로 계산과 신호 처리는 `server`에 있다.

## 2026-11-28 내비게이션 통합

| 기능 | 관리자 앱 구현 | 일반인용 앱에 적용할 때 확인할 점 |
| --- | --- | --- |
| 경사·횡단·회전 선호도와 추천, 최근 경로 | `routePreferences.ts`, `useRoutePreferences.ts`, `routeHistory.ts`, `useRouteHistory.ts`, `MapSettings.tsx`, `PlaceSearch.tsx`, `RouteCards.tsx` | 일반인용 앱에 해당 기능이 있다. 선호도와 최근 경로 최대 20개의 기존 저장 형식, 재검색 시 최신 선호도 적용을 확인한다. |
| 고도 그래프와 지도 경사 | `RouteSlopeProfile.tsx`, `routeSlope.ts`, `App.tsx` | 그래프의 세로값은 고도이고, 색은 오르막·내리막 절대 경사율이다. 0·3·6·10·15%에 초록·노랑·주황·빨강·보라를 두고 연결된 전체 선에 그라데이션을 적용한다. 신호등이 있는 횡단시설의 경로 위치는 세로선으로 표시한다. 일반인용 앱에 이식할 때 Expo 호환 `react-native-svg`, 고정 범례, 서버 `grade_percent`와 샘플 기반 대체 계산을 함께 적용한다. 지도 선은 방향을 반영한 경사 구간 색으로 표시한다. |
| 도보 안내와 재탐색 | `WalkingGuide.tsx`, `walkingGuidance.ts`, `navigation.ts`, `useNavigationReroute.ts`, `useForegroundWalk.ts`, `simulatedWalk.ts` | 두 앱에서 회전 안내, 예상 시간, 도착·이탈 판정, GPS 시뮬레이션을 비교한다. 관리자 앱에는 Android GPS 스트림이 지연될 때 일회성 위치 조회로 보완하는 경로가 있다. |
| 횡단별 신호와 대안 | `routeCrossings.ts`, `signalTiming.ts`, `signalPolling.ts`, `signalCycles.ts`, `useRouteSignalCycles.ts`, `useCrossingChoices.ts`, `CrossingChoiceGuide.tsx`, `PaceNotice.tsx` | 관리자 앱의 T Data 방향 매칭과 유효 시간 검사를 비교한다. 신호·대안이 없는 경로와 오래된 관측도 함께 확인한다. |
| 외부 운영 서버 인증 | `signalApi.ts`와 경로·장소·신호·횡단 대안 호출부 | 일반인용 앱이 공개 운영 주소를 사용하게 할 때 `signalApi.ts`의 요청 및 등록 흐름을 적용한다. 두 앱의 SecureStore와 초대 링크 스킴은 앱별 설정을 사용한다. 배포용 등록 코드는 `.env.local`에 둔다. |

앱 쪽 파일은 해당 앱의 `src/`에 있다. 루트의 `App.tsx`에서 지도, 검색, 경로 및 안내를 이어 준다.

## 공통 서버 규약

| API | 규약 및 서버 구현 |
| --- | --- |
| `GET /routes` | `prefer_slope`, `prefer_crossings`, `prefer_turns`는 `low`, `normal`, `high` 중 하나다. 명시한 선호도 요청은 추천 경로를 먼저 반환하고, 기존 요청은 최단 경로를 먼저 반환한다. 응답은 `routes[].strategies`, 추천 메타데이터와 고도 샘플을 포함한다. `server/routing.py`, `server/route_costs.py`, `server/elevation.py`. |
| `GET /signals/{id}`, `GET /places/search`, `GET /health` | 공개 운영 주소에서는 등록 기기의 `Authorization: Bearer …` 헤더를 사용한다. 신호 API가 제한을 걸면 `Retry-After`를 전달한다. `server/signals.py`, `rubik_pi/server/access_gateway.py`. |
| `POST /crossing-options` | 같은 기기 토큰으로 경로의 보행 링크 ID 목록을 `{ links }`에 담아 보내고 대안 목록을 받는다. `choices: []`도 정상 응답이다. `server/crossing_options.py`, `rubik_pi/server/access_gateway.py`. |
| `POST /v1/invites/redeem` | 앱에 포함된 배포용 등록 코드와 설치별 난수로 기기를 등록한다. 앱은 기기 토큰을 SecureStore에 저장한다. 운영 초대가 열려 있으면 등록 횟수와 만료 기간에 제한이 없다. [운영 및 재빌드](server/README.md#앱-서버-주소와-등록) |

이식 후에는 새 앱 데이터에서 외부 서버에 자동 등록되는지, 기존 앱 데이터와 배포용 APK가 각각 동작하는지 확인한다. 서울역–신촌역은 추천·최단 구분, 연속 경사색 및 신호 표식을 함께 볼 수 있는 회귀 경로다. 횡단 대안이 없는 운영 응답과 선택 가능한 대안이 있는 테스트 입력을 모두 확인한다.

그래프의 신호등 세로선은 횡단시설 위치를 나타낸다. 실시간 상태는 해당 시설의 교차로·방위 매칭, 서버의 보행 방향 데이터, 관측 시각을 별도로 확인해 표시한다. `신호 연결 미확인`은 교차로 ID에 연결되지 않은 시설이고, `오래된 데이터`는 응답의 관측 시각이 실시간 기준을 넘은 상태다.

## 2026-11-28 입체 보행로 확인

- 관리자 앱과 일반인용 앱의 내장 DB, 외부 운영 서버가 읽는 DB에는 각각 279,016개 보행 링크가 있다. 세 DB 스키마에는 `grade_separated_roads`가 없다. 원본 보행망에 들어 있던 일부 육교는 연결된 일반 링크로 경로 탐색에 쓰인다. 현재 API의 `links`와 앱 지도는 해당 링크 유형을 표시하지 않는다.
- 백업 `154edee`의 DB만 신규 육교 40개와 지하도 2,986개를 `grade_separated_roads`에서 구분한다. 백업 코드로 육교 42286과 지하도 123587이 연결된 일반 보행로를 거쳐 양방향 경로에 선택되는 것을 확인했다. 백업 라우터는 출발·도착 위치를 신규 입체 링크에 직접 붙이지 않는다. 운영 DB에 대조한 결과 신규 3,026개 링크가 모두 없었다.
- 경로 고도 프로필과 최소 경사·추천 경로의 경사 비용은 지도 좌표의 지형 타일 고도를 사용한다. 백업 입체 링크 좌표도 경도·위도의 두 값이다. 육교 상판, 지하 통로, 계단·램프의 실측 높이와 경사를 반영하려면 시설별 고도 또는 실제 경사 자료가 필요하다. [고도 프로필](../server/elevation.py) · [경사 비용](../server/route_costs.py)

## 관리자 앱 전용 현장 기능

- Android와 iOS는 `rubik_pi/mobile/modules/board-ssh`의 같은 Go SSH·SFTP 엔진으로 보드를 연결한다. Expo의 Kotlin·Swift 어댑터는 기존 `BoardSsh` API를 제공한다. 비밀번호 인증, 원격 종료 코드와 표준 출력·오류, SFTP 전송 진행률, 권한 `600` 파일 및 연결 종료를 양쪽에서 같은 방식으로 처리한다. 일반인용 앱에 보드 설치 기능을 이식할 때만 이 모듈과 Expo 빌드 플러그인을 함께 옮긴다. [보드 설치 및 점검](board_setup/README.md)
- `BoardInstaller.tsx`와 `boardSetup.ts`에서 SSH로 `qairt-libs`, `qairt-dsp-binaries`, `qcom-fastrpc1`의 설치 여부와 버전, QNN HTP 라이브러리 및 FastRPC cDSP 장치 존재를 읽는다. 별도 점검 버튼과 설치 전 단계에서 같은 조회를 쓴다. [보드 설치 및 점검](board_setup/README.md)
- `FieldTestSessionView.tsx`는 촬영 보관함 세션 헤더에서 `세션 목록`, 날짜와 시간 두 줄 및 보드 이름, `저장` 버튼을 왼쪽부터 배치한다. 저장 진행률과 완료 상태는 사진 수 줄에 표시한다. 보드 연결 정보가 없으면 `BoardInstaller.tsx`의 `(권장)` 안내를 펼쳐 시작한다.
