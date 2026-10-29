# T-Data 실시간 신호 + 위치 지도 데모

모바일 앱과 독립된 로컬 브라우저 데모다. 교차로 Map API와 실시간 신호 API를 **같은 itstId**로 연결한다. 기존 `live_ped_signal_demo.py`의 응답 정규화·방향 목록·신호 URL을 재사용한다. 기존 데모는 직접 실행 시 그대로 작동하며 import할 때는 입력/무한 루프가 시작되지 않도록 main 가드를 추가했다.

## 실행

프로젝트 루트에서:

```sh
python3 -m venv demos/.venv
demos/.venv/bin/pip install -r demos/requirements.txt
demos/.venv/bin/python demos/live_signal_map.py
```

브라우저에서 **http://127.0.0.1:8765**를 연다. 프로젝트 루트 `.env`에서 신호 키는 `TDATA_SIGNAL_API_KEY`(없으면 기존 `API_KEY`), 위치 키는 `TDATA_MAP_API_KEY`를 사용한다. 위치 조회에 신호 키를 대신 사용하지 않는다. 키는 HTML·응답·오류 로그에 전달하지 않는다. T-Data의 **교차로 Map 정보**, **신호정보 및 잔여시간 현시 정보** 활용 권한이 필요하다. `Ctrl+C`로 종료한다.

```sh
# 다른 교차로
 demos/.venv/bin/python demos/live_signal_map.py --intersection 20386
# API 없이 합성 신호로 화면 확인 (배경 지도/CDN은 인터넷 필요)
 demos/.venv/bin/python demos/live_signal_map.py --mock
# 위치와 신호를 한 번 조회한 JSON만 확인하고 종료
 demos/.venv/bin/python demos/live_signal_map.py --once
# 테스트
 demos/.venv/bin/python -m unittest discover -s demos -p 'test_*.py'
```

현재 기본 ID는 **20386**이며, 사용자가 직접 실행해 확인하도록 변경했다. 이 변경에서는 실제 API를 호출하지 않았다. 이전에 조회한 **20392**는 **종암2치안센터(연등)**, 위도 **37.599055**, 경도 **127.0344679**였다. 실제 모드의 좌표는 위치 API 응답을 사용한다. Mock은 기존 예시 좌표와 합성 신호를 사용하며 화면에 명시한다.

## 화면과 호출 정책

- 교차로 중심 마커, 교차로명, 위경도, API 방향 그룹별 빨강/초록 상태와 잔여 시간.
- 마커는 교차로 중심이다. 개별 횡단보도 좌표 또는 `crswk` LINK 매핑을 구현한 것은 아니다. `nt` 등을 지도 북쪽 횡단보도라고 해석하지 않는다.
- 별도 웹용 네이버 키/도메인 등록 없이 실행하도록 Leaflet 1.9.4 + OpenStreetMap을 사용한다. 모바일 네이버 지도 코드는 변경하지 않는다. 공개 타일 서버는 이 로컬 개발 데모 용도이며 대규모 운영용 지도 제공자는 별도로 선정한다.
- 위치는 성공 후 프로세스 내 캐시. 브라우저는 2초마다 로컬 서버에 요청하지만 T-Data 신호는 기본 **10초 간격**으로만 조회한다. 탭 여러 개도 서버 캐시/잠금을 공유한다.
- 카운트다운은 마지막 응답 후 경과 시간을 로컬에서 빼며 매번 API를 호출하지 않는다. 원본 `trsmUtcTime`은 밀리초, 잔여 필드는 이름과 달리 공식 설명의 **1/10초** 단위로 처리한다.
- 원본이 30초 이상 오래됐거나 미래 시각/시각 누락/조회 실패이면 정보 없음. 0초가 되면 갱신 대기로 바꾸고 반대 색을 추측하지 않는다. 상태가 제공되지만 잔여 값이 없으면 시간 미제공으로 표시한다.
- `--interval`(최소 5초), `--max-age`, `--max-calls`로 조절한다. 기본 실행당 **위치 포함 총 100회** 이후 외부 API 호출을 중단하고 안내한다. 이 한도는 계정 전체 일일 할당량을 추적하는 기능이 아니다. T-Data 계정의 실제 호출 한도를 확인해야 한다.
- 브라우저를 닫거나 탭이 숨겨지면 새 조회를 중지한다. 서버는 127.0.0.1에만 바인딩하며 정해진 HTML/JSON 두 경로만 제공한다.
- 실제 횡단 시 현장 신호를 확인한다. 데이터 지연·누락 때문에 이 데모가 안전한 횡단을 보장하지 않는다.

## 확인한 공식 문서

- 교차로 Map 정보: https://t-data.seoul.go.kr/dataprovide/trafficdataviewopenapi.do?data_id=10121
  - URL: `v2xCrossroadMapInformation/1.0`
  - `itstId`, `itstNm`, `mapCtptIntLat`, `mapCtptIntLot`
  - 문서의 요청 표에는 ID 필터가 없지만 실제 호출에서 `itstId=20392` 필터 동작을 확인했다. 응답에서도 같은 ID만 골라 사용하며 일치하는 행이 없으면 다른 위치를 쓰지 않고 오류를 표시한다.
- 실시간 신호 현시: https://t-data.seoul.go.kr/dataprovide/trafficdataviewopenapi.do?data_id=10381
  - URL: `v2xSignalPhaseTimingFusionCurrentInfo/1.0`
  - `trsmUtcTime`, 방향별 `PdsgStatNm`/`PdsgRmdrCs`
- 방향 정의: https://t-data.seoul.go.kr/dataprovide/download.do?id=10000

## 이번 검증 결과

위치·신호 API 각각 HTTP 200으로 실제 응답을 확인했다. 추가 통합 검증에서는 HTTP 429가 반환되어 이후 실제 호출은 중지했다. 429가 발생하면 최소 60초(`Retry-After`가 더 크면 해당 시간) 대기한 뒤 재시도한다. 계정의 일일 한도 소진 여부는 T-Data 콘솔에서 확인해야 한다. 로컬 HTTP와 캐시·오류·시간 변환은 Mock 및 단위 테스트로 확인하며, 실제 브라우저 지도 렌더링은 별도 확인이 필요하다.

## API별 키 설정

루트 `.env`의 기존 신호 키는 유지하고 위치 키를 추가한다.

```dotenv
API_KEY=기존_실시간_신호_API_키
TDATA_MAP_API_KEY=교차로_Map_정보_API_키
# 선택: 새 지도 데모에서만 신호 키를 별도로 지정
# TDATA_SIGNAL_API_KEY=실시간_신호_API_키
```

키를 변경하면 데모 서버를 재시작한다. 기존 터미널 데모는 계속 `API_KEY`를 사용한다.

## 2026-10-29 확인: 위치 API는 6시간 재호출 제한

실제 429 본문은 `V2X_REPEAT_CALL_LIMIT`, `limitSeconds: 21600`이었다. 당시 일일 잔여량은 997회였고 신호 API는 HTTP 200이었다. 즉 이번 문제는 일일 호출량 소진이 아니라 위치 API의 6시간 반복 호출 제한이었다.

이제 위치 응답은 `demos/.cache/`에 키의 해시별로 저장하고 24시간 재사용한다(키 원문은 저장하지 않음). 429의 `retryAfterSeconds`와 `nextCallAvailableAt`도 처리하고 대기 시간을 파일에 저장하므로 재시작해도 즉시 재호출하지 않는다. `Retry-After: 5986, 5986`처럼 중복된 헤더도 처리한다. 기존 설명의 프로세스 내 위치 캐시만 사용한다는 부분은 이 변경으로 대체된다. 캐시를 삭제하면 위치 API 제한에 다시 걸릴 수 있다.

### 다른 교차로 확인 시 로컬 차단 수정

대기 시간을 `cooldowns[itstId]`별로 보관한다. 다른 교차로의 요청을 로컬에서 선제 차단하지 않으며, 새 요청이 429라면 그 교차로에도 응답의 대기 시간을 적용한다. 이는 서버 제한이 교차로별이라는 확정이 아니라 실제 응답을 구분하기 위한 클라이언트 동작이다. ID 없이 저장됐던 구형 전역 대기 항목은 사용하지 않는다. 정상 위치 캐시는 유지한다.

오류의 `[실제 API 응답]`은 이번 HTTP 요청에서 받은 결과이고, `[로컬 대기]`는 해당 교차로에 저장된 이전 결과에 따른 차단이다. 실제 호출 없이 Mock 테스트로 다른 교차로 요청과 동일 교차로 대기를 검증했다.

## 교차로 ID·이름·좌표를 별도 파일로 수집

프로젝트 루트에서 직접 실행한다. 이 스크립트는 `itstId`를 보내지 않고 목록을 요청한다.

```sh
demos/.venv/bin/python demos/export_intersections.py
```

기본 저장 파일: `demos/data/intersections.json` (Git 제외). `locations`의 키는 교차로 ID이고 값은 `name`, `latitude`, `longitude`다. 원본 좌표는 교차로 중심점이며 WGS84 경위도다. API 키는 파일에 저장하지 않는다.

실행당 외부 요청은 **1회**뿐이다. 기본 `numOfRows=10000`은 희망 개수이며 서버의 실제 허용 최대값을 검증한 값이 아니다. 서버가 적게 반환하더라도 전체 수집 완료로 단정하지 않고 `coverage: unverified`를 기록한다. `fetches`에는 요청 페이지·요청 개수·실제 응답 행 수·제외된 행 수·서버의 전체 건수(있는 경우)를 남긴다. ID 누락/잘못된 좌표는 제외하고, 중복 ID는 갱신하며 기존 파일에 병합한다. 오류나 429 응답은 기존 파일을 덮어쓰지 않는다.

페이지가 더 필요하다면 제공자의 페이지 크기/호출 제한을 확인한 뒤 다음 허용 시점에 명시적으로 요청한다. 서버가 적용한 페이지 크기가 불명확하면 누락 가능성이 있어 전체 파일 데이터 사용을 검토한다. 자동 페이지 순회나 재시도는 하지 않는다.

```sh
demos/.venv/bin/python demos/export_intersections.py --page 2 --page-size 10000
```

파일 생성 후 기존 지도 데모를 실행하면 이 파일을 우선 사용하고, 위치 API는 호출하지 않는다. 요청한 ID가 파일에 없으면 안내를 표시하며 자동으로 위치 API를 호출하지 않는다. 신호는 기존 실시간 API로 갱신한다.

```sh
demos/.venv/bin/python demos/live_signal_map.py --intersection 20386
# 다른 파일 경로를 사용한 경우
# demos/.venv/bin/python demos/live_signal_map.py --locations-file /path/to/intersections.json
```

이 구현에서는 실제 목록 API를 호출하지 않았다. 목록의 반환 개수와 전체 지역 포함 여부는 사용자가 실행한 결과로 확인해야 한다.
