# 출발·도착 장소 검색

루트 `.env`에 NAVER API HUB의 지역 검색 권한이 있는 인증 정보를 설정합니다.

```dotenv
NAVER_SEARCH_CLIENT_ID=발급받은_Client_ID
NAVER_SEARCH_CLIENT_SECRET=발급받은_Client_Secret
```

키를 변경하면 프로젝트 루트에서 서버를 재시작합니다.

```sh
demos/.venv/bin/python -m server.signals
```

앱은 `mobile/.env.local`의 `EXPO_PUBLIC_SIGNAL_API_URL`을 신호 조회와 장소 검색에 함께 사용합니다. iOS 시뮬레이터는 `http://127.0.0.1:8000`을 사용할 수 있습니다. 실제 폰에서는 Mac의 LAN 주소와 서버의 `--host 0.0.0.0` 옵션이 필요합니다.

앱 상단에서 출발 또는 도착을 누르고 장소 이름을 입력한 뒤 검색합니다. 지역명을 포함하면 결과를 좁힐 수 있습니다. 최대 5개 결과 중 하나를 선택하면 해당 좌표로 지도를 이동하고 마커를 표시합니다. 선택은 현재 앱 세션에만 유지됩니다. 경로 계산은 아직 포함하지 않습니다.

요청 흐름: 앱 → `/places/search?q=검색어` → NAVER API HUB `/search/v1/local`. 인증 정보는 서버에만 저장하며, 앱에는 이름·주소·위도·경도만 전달합니다. 입력 중 자동 호출이나 반복 조회는 없습니다. T-Data 호출 카운터에는 장소 검색 요청을 포함하지 않습니다.

`--mock`에서는 외부 API를 호출하지 않으며 장소 검색은 비활성화됩니다. 서버의 `--max-calls`는 T-Data 예산이며 검색 호출에는 적용되지 않습니다. 검색은 서버 전체에서 최소 0.5초 간격으로 제한하고, 네이버가 429를 반환하면 60초간 재요청을 막습니다.

검증(실제 API 호출 없음):

```sh
demos/.venv/bin/python -m unittest server.test_places server.test_signals
cd mobile
npx tsc --noEmit
npx expo lint
```

API 명세: https://api.ncloud-docs.com/docs/naver-api-hub-search-local
