# 경로 경사 표시

`/routes` 응답의 각 경로에 `elevation`을 포함합니다. 기존 보행로 DB는 수정하지 않습니다.

## 실행

프로젝트 루트에서:

```sh
demos/.venv/bin/python -m pip install -r demos/requirements.txt
demos/.venv/bin/python -m server.signals --host 0.0.0.0 --port 8000
```

서버는 공개 Mapzen Terrain Tiles의 Terrarium PNG를 HTTPS로 조회합니다. API 키는 필요 없습니다. 최초 해당 지역 검색 시 네트워크 연결이 필요하며, `.cache/terrain/`에 저장한 타일을 이후 재사용합니다. 캐시는 Git에서 제외됩니다. 지도 카드와 선을 변경한 앱도 새로고침하거나 Release 빌드를 다시 설치해야 합니다.

## 계산 및 표시

- zoom 12 타일을 픽셀 사이에서 선형 보간합니다. 서울에서 타일 픽셀 간격은 약 30m입니다. 원본 고도 자료의 정확도가 그만큼 보장된다는 뜻은 아닙니다.
- 실제 경로 선의 누적 거리를 기준으로 약 40m 간격(최대 160구간)으로 샘플링합니다.
- `경사율(%) = 고도 변화(m) / 수평 경로 거리(m) × 100`입니다. 같은 경로를 반대로 이동하면 부호가 바뀝니다.
- 지도 선의 굴곡은 원래 보행로 좌표를 유지합니다. 그래프의 가로축은 누적 거리, 세로축은 고도입니다. 그래프는 카드별로 세로 범위를 조정합니다.
- 색: -8% 이하 파랑, -8~-2% 청록, ±2% 초록, 2~8% 주황, 8% 이상 빨강. 카드와 지도에서 같은 기준을 사용합니다.
- 조회 실패 또는 값 누락은 `status: unavailable`로 반환합니다. 실제 경로 탐색은 유지하며, 경사 정보가 없는 경로를 평지로 간주하지 않습니다.
- 타일 요청은 3초 timeout, 경로 묶음은 10초 조회 예산, 실패 타일은 60초 대기 후 다시 시도합니다.

이 값은 **지형 기반 추정치**입니다. 계단, 육교, 지하도, 건물 내부 이동의 실제 고도를 보장하지 않습니다. 완만한 경로 탐색은 보행로 엣지별 고도를 조회해 상승 고도와 급한 오르막에 대한 비용을 부과합니다. 비용 및 대안 선택 기준은 `server/ROUTING.md`에 설명되어 있습니다.

## 출처

- [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/)
- [Terrarium 인코딩](https://github.com/tilezen/joerd/blob/master/docs/formats.md)
- [데이터 출처 및 표시 의무](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)

Mapzen Terrain Tiles. Global GMTED2010 and SRTM terrain data courtesy of the U.S. Geological Survey. 서울 외 지역으로 확장할 경우 해당 지역 원본 자료의 추가 출처 표시를 확인해야 합니다.
