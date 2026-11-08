# 보행로 DB v2

프로젝트 루트에서 `python3 scripts/build_walk_network.py`로 재생성합니다.
기본 입력은 `data/ped_network_seoul.geojson`, 출력은 `mobile/assets/walk_network_seoul_v2.db`입니다.
입력의 LineString만 저장하며 노드 Point는 포함하지 않습니다.

- `roads.id`: 원본 `lnkg_id` (기존 변환 순번 제거)
- `bgng_lnkg_id`, `end_lnkg_id`: 원본 양 끝 연결 ID
- `lnkg_len`: 원본 길이
- `crswk`: 횡단보도 1 / 그 외 0
- `west/east/south/north`, `coordinates`: 지도 조회용 경계와 좌표
- `road_cells.road_id`: `roads.id` 참조

중복·누락 링크 ID나 잘못된 속성은 빌드를 실패시킵니다. 기존 출력은 새 DB 생성 성공 후에만 교체합니다.
시작/끝 ID에 대한 노드 테이블 및 연결 검증은 아직 없으므로 완성된 경로 탐색 DB는 아닙니다.

앱의 SQLite 이름과 asset을 v2로 변경해서 이미 설치된 v1 DB를 재사용하지 않게 했습니다.
개발 중에는 앱을 완전히 다시 로드하고, 배포용 앱에는 새 asset을 포함한 빌드/업데이트가 필요합니다.
폰에 남아 있는 이전 v1 파일은 자동 삭제하지 않습니다.

검증:

```sh
python3 -m unittest scripts.test_build_walk_network
node scripts/benchmark_walk_network.mjs
```
