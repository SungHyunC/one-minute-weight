# 1분의 무게 (ONE MINUTE) — v2 3D Photorealistic & Ethereal Edition

> 딱 1분만 보려 했던 시간은, 생각보다 무겁습니다.

**Parallax 제1회 해커톤: 랜딩톤** 출품작입니다. 1분 = 60초 = **고운 석영 모래 1,200알**(0.05초당 1알)이라는 하나의 비유를,
**단일 공유 Three.js WebGL 3D 무대**와 직접 만든 **Spatial-Hash 입자·강체·토크·목 게이트 물리 엔진**으로 다섯 막에 걸쳐 체험하는 **단일 페이지** 인터랙티브 랜딩입니다.

- 배포 주소: https://sunghyunc.github.io/one-minute-weight/
- 스택: Vite 7.3.8 + TypeScript 5.9.3 + Three.js 0.187.0 (WebGL) + Web Audio API (기본 음소거)
- 외부 이미지·3D 모델(`.glb`/`.obj`)·HDRI(`.hdr`)·음원 파일 **0개** (100% 코드 절차적 생성)

---

## 비주얼 & 3D 그래픽 아키텍처

- **분위기 & 팔레트**: 미드나잇 옵시디언·트와일라잇 인디고(`#08090E` ~ `#13111A`) 공간 속에 따뜻한 샴페인 골드·호박빛 석영 규사(`#FFF1CF`, `#F7DCA8`, `#E6B873`, `#C88A44`, `#9B642A`)와 볼류메트릭 앰버 빛무리가 감도는 럭셔리 워치메이킹 감성. 포인트 루비 레드(`#FF453A`)는 오직 2막 알림 슬랩의 3D LED와 리스트 점에만 절제해 사용합니다.
- **단일 공유 풀스크린 `WebGLRenderer`** (`src/three/world.ts`):
  - WebGL 컨텍스트 **단 1개**로 1~4막 3D 조각상과 배경 골드 더스트 보케를 통합 렌더링해 모바일·데스크톱 모두 안정적입니다.
  - 각 막의 투명 DOM 슬롯(`#stage-1`~`#stage-4`) 화면 좌표를 실시간 3D 월드 좌표·스케일로 투영해 텍스트/컨트롤과 절대 겹치지 않으며(`1440×900` · `390×844` · 동적 리사이즈 0px 잘림), 화면 밖 막은 물리·동기화를 자동 일시정지합니다.
  - **포스트프로세싱**: `EffectComposer` + `RenderPass` + 반해상도 `UnrealBloomPass` (threshold `0.80`, strength `0.36~0.44`, radius `0.66`) + `OutputPass` (ACES Filmic Tone Mapping).
- **절차적 PBR & 커스텀 GLSL 셰이더** (`src/three/materials.ts`, `src/three/atmosphere.ts`):
  - **스튜디오 소프트박스 환경맵**: `PMREMGenerator`로 코드 생성한 웜 샴페인·트와일라잇 실버 소프트박스 라이트룸 → 유리 굴절(`transmission`, `ior: 1.42`, `clearcoat: 1.0`)과 브러시드 황동 금속광택 구현.
  - **절차적 브러시드 황동 텍스처**: 오프스크린 캔버스로 선반 가공 미세 가로 결(`roughnessMap` + `bumpMap`) 생성.
  - **커스텀 GLSL 셰이더 4종**: 유리 가장자리 프레넬 림 글로우, 몽환적 3D 골드 더스트 보케(스크롤·포인터 시차), 볼류메트릭 앰버 빛기둥, 흑요석 바닥 유리 커스틱(caustic) 반사광.

---

## 다섯 막 시나리오

| 막 | 제목 | 3D 조각 & 물리 체험 |
| --- | --- | --- |
| 01 | 딱 1분만 보려 했다. | 볼류메트릭 빛기둥 아래 **브러시드 황동 미세 슬릿 노즐**에서 초당 20알(0.05초/알)씩 3D 석영 금빛 규사(`InstancedMesh`)가 쏟아져 **흑요석·황동 눈금 좌대** 위에 진짜 안식각의 3D 원뿔 언덕을 쌓습니다. 모래를 쓸면 3D 금빛 미세 먼지가 피어오르고, 클릭/버튼/`Enter`/`Space`로 한 줌(36알)을 더합니다. |
| 02 | 흘러야 할 시간이 막혔다. | 수공예 **3D 붕규산 유리 깔때기(`LatheGeometry`)** 내부에 **5개의 입체 프로스트 글라스 알림 슬랩(`RoundedBoxGeometry` + 고해상도 캔버스 텍스처 + 발광 3D 루비 레드 LED)**이 끼어 모래를 막습니다. Raycaster/OBB로 직접 잡아 3D 회전 관성으로 집어 던지거나, 탭·`Space`·버튼으로 치우면 막혀 있던 모래가 쏟아지며 실시간 유량(`FLOW grains/s`)이 즉각 갱신됩니다. |
| 03 | 1분이 하루에 47번 모이면. | 박물관 전시품 같은 **3D 브러시드 황동 & 유리 아포세카리 천칭 저울**. 오른쪽 유리 접시에는 프리셋(`1분` / `15분` / `47분` / `2시간 14분`, 1알=10초)만큼 3D 금빛 모래가 쏟아져 쌓이고, 왼쪽 접시에는 선택한 활동이 **흑요석·앰버 3D 무게추**로 착지·적층되며 실제 토크·관성·감쇠(`BalanceBeam`)로 저울대가 출렁입니다. |
| 04 | 지금, 아무것도 하지 않는 60초. | 이중 곡면 **3D 붕규산 유리 모래시계** + 샴페인 브러시드 황동 원판 & 3개의 건축 기둥 + 바닥 유리 커스틱. 클릭/버튼/`Enter` 시 공중으로 살짝 떠올라 **180° 3D 회전**하며 1,200알이 정확히 0.05초당 1알(`1× 60초` / `5× 12초`)씩 황금 실줄기를 그리며 낙하합니다. **1,200/1,200알이 물리적으로 목을 통과했을 때만** 완료됩니다. |
| 카드 | 오늘의 1분 보관 카드 | 완료 시 미드나잇 옵시디언 & 샴페인 골드 포일 카드 패널이 열리며, 사용자 한 줄 다짐·1~4막 실제 체험 기록·1,200알 모래 바코드·금빛 모래시계 도장이 찍힌 **2× 고해상도(2160×2700) PNG**를 100% 브라우저 로컬에서 저장합니다. |
| 05 | 이 페이지는 여기서 끝납니다. | 고요한 마무리 + `[다시 처음부터 보기]` + 한 장 규칙·3D/물리·접근성·프라이버시·전체 라이선스 안내. |

---

## 물리 엔진 (`src/physics/`)

고정 타임스텝 `1/120초`, 프레임당 최대 10스텝 클램핑으로 고사양·저사양·소프트웨어 WebGL 모두에서 폭발 없이 실시간 속도를 유지합니다.

- **`grains.ts`**: SoA `Float32Array` + 위치 Verlet + Uniform Spatial Hash Grid(카운팅 정렬 + 후보 쌍 목록) + PBD 3회 반복 + Macklin식 정지/운동 마찰 및 질량 스케일링(실제 안식각 형성) + 알갱이별 지속 3D 깊이/회전 시드(`zSeed`, `rotSeed`).
- **`rigidBody.ts`**: OBB 강체(질량·관성모멘트, Box2D식 소프트 마우스 조인트, 모래 하중 반작용 충격량).
- **`balance.ts`**: 토크·관성·감쇠 천칭 저울(`τ_load`, `τ_restore`, `τ_damp`) + 운동학적 유리 접시 선분.
- **`hourglass.ts`**: 해석적 유리 프로파일 LUT(512) + 목 게이트(`gated` 허가 수와 물리적 통과 수 `passed` 분리 검증).

---

## 접근성 · 프라이버시 · 한 장 규칙

- **한 장 규칙**: 단일 `dist/index.html`, 서브 라우트 0개, 앵커(`#act-1`~`#act-5`) 스크롤 이동만 사용.
- **터치 스크롤 보호**: 무대는 `touch-action: pan-y`. 2막에서 실제 3D 알림 슬랩을 잡을 때만 `preventDefault`, 일반 배경 세로 스와이프는 브라우저 기본 스크롤 100% 정상 동작.
- **접근성**: 키보드만으로 전 막 조작(`Tab` · `Enter` · `Space`), `prefers-reduced-motion: reduce` + 수동 `[모션 줄이기]` 토글, WebGL 미지원 환경 정적 폴백, 사운드 기본 음소거(OFF), `[물리 보기]` 실시간 3D 투영 경계/FPS/gated·passed HUD.
- **프라이버시**: 서버 전송·쿠키·트래킹 0건. PNG 카드 생성은 100% 브라우저 로컬 처리, `localStorage`에는 「모션 줄이기」 선택값만 저장.

---

## 실행

```bash
npm install
npm run typecheck  # tsc --noEmit
npm run build      # tsc --noEmit && vite build → dist/
npm run preview    # vite preview --base /one-minute-weight/
```

---

## 구조

```
index.html                  단일 페이지 마크업 (5막 + 단일 WebGL 캔버스 + 카드 + 출처)
src/main.ts                 World3D·4개 막 연결, 공유 상태, UI·접근성·카드 제어
src/styles.css              미드나잇 옵시디언 & 샴페인 골드 반응형 에디토리얼 스타일
src/core/                   config · state · util
src/physics/                grains · rigidBody · balance · hourglass · segment · sandSprites
src/three/                  world · materials · atmosphere · types · act1View · act2View · act3View · act4View
src/audio/sandAudio.ts      Web Audio API 절차적 사운드 (기본 음소거)
src/card/receiptCard.ts     옵시디언·골드 보관 카드 로컬 Canvas 렌더러 & 2× PNG 저장
src/ui/                     topbar · bridges
```

---

## 저작권 및 오픈소스 라이선스

외부 사진·일러스트·3D 모델(`.glb`/`.obj`)·HDRI(`.hdr`)·음원 파일을 일절 사용하지 않았습니다.

| 구분 | 항목 | 버전 | 라이선스 |
| --- | --- | --- | --- |
| 런타임 | `three` | 0.187.0 | MIT |
| 개발 의존성 | `@types/three` | 0.187.0 | MIT |
| 개발 의존성 | `vite` | 7.3.8 | MIT |
| 개발 의존성 | `typescript` | 5.9.3 | Apache-2.0 |
| 개발 의존성 | `@types/node` | 20.19.43 | MIT |
| 글꼴 (CDN) | Pretendard Variable (`orioncactus/pretendard`) | v1.3.9 | SIL OFL 1.1 |
| 글꼴 (CDN) | JetBrains Mono (`@fontsource/jetbrains-mono`) | 5.2.8 | SIL OFL 1.1 |
| 프로젝트 코드 | 1분의 무게 (ONE MINUTE) | v2 | MIT |
