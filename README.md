# 3d-map

서울의 건물을 3D로 보고, 서울고사거리에서 세빛섬까지 따릉이 경로를 달려 볼 수 있는 지도입니다.

- 지도 열기: https://kangjinhozzio.github.io/3d-map/
- 지도 소개: https://kangjinhozzio.github.io/3d-map/about.html

![지도 주소 QR 코드](docs/qr.png)

## 직접 실행하기

설치할 것은 없습니다. 웹 서버로 이 폴더를 열면 됩니다. 예: `npx serve` 또는 `python -m http.server`

파일을 더블클릭해 열면 브라우저가 지도 자료를 막아 보이지 않습니다.

## 공개판에서 뺀 것

항공사진 모드, 브이월드 실사 지도, 카카오맵 화면은 지도 키가 필요해 뺐습니다. 변환 전 원본 자료도 용량이 커서 넣지 않았습니다.

## 알아둘 점

- 건물 색과 창문은 용도와 구조로 어림한 것이며 실제 외벽 모습이 아닙니다.
- 층수로 높이를 추정했거나 원본에 없어 보충한 건물이 있습니다. 건물을 누르면 출처가 나옵니다.
- 재건축으로 헐린 건물이 남아 있거나, 새로 지은 건물이 빠진 곳이 있습니다. 반포의 재건축 단지는 OpenStreetMap 구역과 공개된 보도로 확인한 곳만 옛 건물을 뺐습니다.
- 효령로 남쪽 보도는 자료에 선이 없어 건물 외곽선을 기준으로 위치를 어림했습니다.
- 경로의 공사와 통제는 반영하지 않습니다. 길 안내로 쓰지 마세요.

## 자료 출처와 이용 조건

`data` 폴더는 아래 자료를 이 지도에 맞게 변환한 것입니다. 다시 쓸 때도 각 자료의 조건을 따라야 합니다.

| 자료 | 출처 | 조건 |
|---|---|---|
| 건물 | 국토교통부 [GIS건물통합정보](https://www.data.go.kr/data/15029175/standard.do) (2026-12) | 공공누리 1유형, 출처 표시 |
| 건물 높이 보충 | 국토교통부 건축물대장, CTBUH | 건물별 출처를 화면에 표시 |
| 보충 건물 외곽선, 재건축 구역, 도로, 강, 녹지, 자전거 경로의 길 | © [OpenStreetMap](https://www.openstreetmap.org/copyright) 기여자 | ODbL 1.0. 이 자료에서 나온 부분은 같은 조건으로 공개 |
| 서울의 땅 높이 | 서울특별시 [등고선·표고점](https://data.seoul.go.kr/dataList/OA-22241/F/1/datasetView.do) (2023) | 이용허락범위 제한 없음 |
| 서울 밖의 땅 높이 | [Terrain Tiles](https://github.com/tilezen/joerd/blob/master/docs/attribution.md). SRTM, GMTED2010 data courtesy of the U.S. Geological Survey, ETOPO1 (NOAA) | 출처 표시 |
| 따릉이 대여소 | 서울특별시 공공데이터 (2026-06) | 출처 표시 |

자전거 경로는 OpenStreetMap의 자전거도로, 보행로, 횡단보도와 위에서 어림한 효령로 보도를 이어 `tools/plan-bike-route.mjs`로 계산했습니다. 세빛섬까지 4.2km, 약 26분입니다(시속 15km, 끌고 갈 때 4km, 신호 대기 제외).

화면은 [three.js](https://threejs.org)(MIT)로 그립니다.
