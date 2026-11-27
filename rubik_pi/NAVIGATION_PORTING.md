# 관리자 앱·서버 변경과 일반인용 앱 이식 기록

관리자 앱과 운영 서버에서 기능을 바꿀 때마다 관련 파일, API·저장 형식, 일반인용 앱의 적용 여부, 실행한 검증을 이 문서에 기록한다. 두 앱은 `rubik_pi/mobile`과 `mobile`에서 각각 빌드한다. 공통 경로 계산과 신호 처리는 `server`에 있다.

## 2026-11-28 내비게이션 통합

| 기능 | 관리자 앱 구현 | 일반인용 앱에 적용할 때 확인할 점 |
| --- | --- | --- |
| 경사·횡단·회전 선호도와 추천, 최근 경로 | `routePreferences.ts`, `useRoutePreferences.ts`, `routeHistory.ts`, `useRouteHistory.ts`, `MapSettings.tsx`, `PlaceSearch.tsx`, `RouteCards.tsx` | 일반인용 앱에 해당 기능이 있다. 선호도와 최근 경로 최대 20개의 기존 저장 형식, 재검색 시 최신 선호도 적용을 확인한다. |
| 고도 그래프와 지도 경사 | `RouteSlopeProfile.tsx`, `routeSlope.ts`, `App.tsx` | 관리자 앱 그래프는 경로 고도 범위에 맞춰 낮은 지점의 파랑부터 높은 지점의 적색까지 연속 보간한다. 샘플 양쪽의 색과 신호 표식을 함께 이식한다. 지도 선은 기존 경사 구간 색을 사용한다. 일반인용 앱의 연속 고도색 적용은 대기 중이다. |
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

이식 후에는 새 앱 데이터에서 외부 서버에 자동 등록되는지, 기존 앱 데이터와 배포용 APK가 각각 동작하는지 확인한다. 서울역–신촌역은 추천·최단 구분, 연속 고도색 및 신호 표식을 함께 볼 수 있는 회귀 경로다. 횡단 대안이 없는 운영 응답과 선택 가능한 대안이 있는 테스트 입력을 모두 확인한다.
