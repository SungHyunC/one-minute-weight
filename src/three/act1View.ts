// 1막 3D 뷰 · 연마 현무암 표본 트레이 & 선반 가공 황동 투입 노즐 — "딱 1분만 보려 했다."
// 45° 챔퍼 둥근 모서리 연마 현무암 석재 트레이, 전면 상감 황동 밀리미터 눈금 바, 4개 선반 가공 황동 발판,
// 다단 계단형·널링 조임 칼라 황동 계량 노즐, 그리고 물리 입자 분포에서 실시간 변형되는 3D 규사 모래 지형(heightfield) +
// 표면 위를 굴러내리는 실시간 물리 규사 알갱이 하이브리드 구현.

import * as THREE from 'three';
import {
  fmtCount,
  FONT_MONO,
  GRAIN_R_MAX,
  GRAIN_R_MIN,
  GRAINS_PER_MINUTE,
  SECONDS_PER_GRAIN,
} from '../core/config';
import { clamp, rand } from '../core/util';
import { GrainSystem, randomGrain } from '../physics/grains';
import { makeSegment, type Segment } from '../physics/segment';
import {
  buildLatheFromPairs,
  createRoundedRectHole,
  createRoundedRectShape,
  mergeNormalized,
  placeGeo,
} from './geometryUtils';
import { createBrassRulerTexture, createContactShadow, type MaterialLibrary } from './materials';
import { createSandInstancedMesh, writeSandInstance } from './sandMesh';
import type { ActPointerEvent, ActView, DebugContext } from './types';

// 정규 물리 공간 (px 단위) → 3D 로컬 좌표 변환
const PHYS_W = 560;
const PHYS_H = 420;
const CX = PHYS_W / 2;
const CY = PHYS_H / 2;
const PX_TO_3D = 0.0112;

const SLIT_Y = 42;
const TRAY_Y = 366;
const TRAY_HALF = 230;
const LIP_H = 18;

// 실시간 변형 3D 모래 지형 해상도 (72×24 = 1,825정점 → 프레임당 <0.2ms, 부드러운 3D 홈·둔덕 음영)
const TERRAIN_NX = 72;
const TERRAIN_NZ = 24;

interface Handful {
  x: number;
  y: number;
  left: number;
}

export class Act1View implements ActView {
  readonly id = 1;
  readonly root = new THREE.Group();
  readonly boundsW = 6.15;
  readonly boundsH = 5.05;
  visible = true;
  reduced = false;

  readonly sys: GrainSystem;
  private readonly cap: number;
  private readonly mats: MaterialLibrary;
  private readonly rig = new THREE.Group();
  private readonly instanced: THREE.InstancedMesh;
  private readonly shadowTex: THREE.CanvasTexture;
  private readonly shadowMat: THREE.MeshBasicMaterial;
  private readonly rulerTex: THREE.CanvasTexture;
  private readonly rulerMat: THREE.MeshStandardMaterial;

  // 하이브리드 실시간 변형 3D 모래 지형 메시 & 물리 높이장 버퍼
  private readonly sandTerrainGeo: THREE.BufferGeometry;
  private readonly sandTerrainMesh: THREE.Mesh;
  private readonly basinInnerW: number;
  private readonly basinInnerD: number;
  private readonly tray3DY: number;
  private readonly colMaxH = new Float32Array(TERRAIN_NX + 1);
  private readonly colMass = new Float32Array(TERRAIN_NX + 1);
  private readonly colSmooth = new Float32Array(TERRAIN_NX + 1);
  private readonly colTemp = new Float32Array(TERRAIN_NX + 1);
  private readonly sweepGroove = new Float32Array(TERRAIN_NX + 1);
  private readonly sweepRidge = new Float32Array(TERRAIN_NX + 1);

  private floor!: Segment;
  private lipL!: Segment;
  private lipR!: Segment;
  private emitAcc = 0;
  private handfuls: Handful[] = [];
  private pointer = { x: CX, y: CY, vx: 0, vy: 0, t: -1, hover: false };
  private downPos: { x: number; y: number } | null = null;
  private landing = 0;
  private yaw = 0;
  private pitch = 0.14;

  /** 사용자가 손으로 더한 모래 누계 → 2막 투입구로 이어진다 */
  added = 0;

  constructor(mats: MaterialLibrary, mobile: boolean) {
    this.mats = mats;
    this.cap = mobile ? 1320 : 1650;

    // 건조 규사의 자연스러운 홈(trough)과 낮은 둔덕(ridge) 유지를 위해 마찰을 조금 높게 설정
    this.sys = new GrainSystem({
      capacity: this.cap,
      iterations: 3,
      friction: 0.48,
      staticFriction: 0.68,
      maxSpeed: 520,
    });
    this.sys.massScaling = 0.36;

    // 정적 경계 (현무암 트레이 바닥 + 좌/우 턱)
    this.floor = makeSegment(CX - TRAY_HALF, TRAY_Y, CX + TRAY_HALF, TRAY_Y, {
      radius: 1.6,
      oneSided: true,
      depth: 18,
      tag: 'trayFloor',
    });
    this.lipL = makeSegment(CX - TRAY_HALF, TRAY_Y, CX - TRAY_HALF, TRAY_Y - LIP_H, { radius: 1.6, tag: 'trayLip' });
    this.lipR = makeSegment(CX + TRAY_HALF, TRAY_Y, CX + TRAY_HALF, TRAY_Y - LIP_H, { radius: 1.6, tag: 'trayLip' });
    this.sys.segments.push(this.floor, this.lipL, this.lipR);
    this.sys.configureGrid(-20, -20, PHYS_W + 20, PHYS_H + 20, GRAIN_R_MAX);

    this.root.add(this.rig);

    this.tray3DY = this.pyTo3D(TRAY_Y);
    this.basinInnerW = TRAY_HALF * 2 * PX_TO_3D;
    this.basinInnerD = 1.72;

    const rulerTex = createBrassRulerTexture();
    this.rulerTex = rulerTex;
    this.rulerMat = new THREE.MeshStandardMaterial({
      map: rulerTex,
      metalness: 0.62,
      roughness: 0.34,
      envMap: mats.envMap,
      envMapIntensity: 1.48,
    });

    // 1) CAD급 정밀 조형물 구축 (연마 현무암 표본 트레이 + 선반 가공 황동 계량 노즐, mergeGeometries 병합)
    const { shadowTex, shadowMat } = this.buildSculptedSpecimenRig();
    this.shadowTex = shadowTex;
    this.shadowMat = shadowMat;

    // 2) 하이브리드 실시간 변형 3D 모래 지형 메시 (1024px 규사 micro-grain PBR)
    const { geo, mesh } = this.createSandHeightfieldMesh();
    this.sandTerrainGeo = geo;
    this.sandTerrainMesh = mesh;
    this.rig.add(mesh);

    // 3) 비발광 천연 건조 규사 InstancedMesh (낙하 줄기 + 지형 표면 굴러내리는 알갱이)
    this.instanced = createSandInstancedMesh(mats.sand, this.cap);
    this.rig.add(this.instanced);

    this.prewarmInitial();
  }

  private pxTo3D(px: number): number {
    return (px - CX) * PX_TO_3D;
  }

  private pyTo3D(py: number): number {
    return -(py - CY) * PX_TO_3D;
  }

  private buildSculptedSpecimenRig(): { shadowTex: THREE.CanvasTexture; shadowMat: THREE.MeshBasicMaterial } {
    const brassParts: THREE.BufferGeometry[] = [];
    const brassDarkParts: THREE.BufferGeometry[] = [];
    const knurlParts: THREE.BufferGeometry[] = [];
    const basaltParts: THREE.BufferGeometry[] = [];
    const basaltInlayParts: THREE.BufferGeometry[] = [];

    // -------------------------------------------------------------------------
    // A) 상단 선반 가공 황동 계량 깔때기 노즐 + 널링 조임 칼라 + 상부 지지 브래킷
    // -------------------------------------------------------------------------
    const nozzleBaseY = this.pyTo3D(SLIT_Y) + 0.04;
    // 64분할 다단 계단형 황동 노즐 본체 (상단 플랜지 → 몸체 → 칼라 턱 → 테이퍼 계량 주둥이)
    const nozzleMain = buildLatheFromPairs(
      [
        [0.052, 0.0],   // 하단 주둥이 내경 립
        [0.088, 0.0],   // 주둥이 외경 립
        [0.095, 0.025],
        [0.082, 0.048], // 미세 링 홈
        [0.142, 0.145], // 정밀 테이퍼 콘
        [0.235, 0.265],
        [0.278, 0.305], // 계단 숄더
        [0.278, 0.365],
        [0.242, 0.382], // 널링 칼라 아래 언더컷
        [0.242, 0.495], // 널링 칼라 자리
        [0.312, 0.515], // 상단 플랜지 하부 계단
        [0.355, 0.542], // 상단 플랜지 45° 챔퍼
        [0.355, 0.592],
        [0.325, 0.618], // 상단 플랜지 윗면 챔퍼
        [0.165, 0.618],
        [0.155, 0.65],  // 지지 파이프 칼라
        [0.11, 0.68],
        [0.095, 0.78],  // 상부 브래킷 수직 피드 튜브
      ],
      64,
    );
    brassParts.push(placeGeo(nozzleMain, 0, nozzleBaseY, 0));

    // 다이아몬드 널링(Knurled) 조임 칼라 링
    const knurlCollar = new THREE.CylinderGeometry(0.305, 0.305, 0.105, 64, 1, false);
    knurlParts.push(placeGeo(knurlCollar, 0, nozzleBaseY + 0.44, 0));

    // 널링 칼라 상·하단 어두운 산화 황동 챔퍼 링 + 주둥이 하단 링 + 대칭 상단 지지 칼라
    brassDarkParts.push(
      placeGeo(new THREE.TorusGeometry(0.296, 0.014, 12, 56), 0, nozzleBaseY + 0.494, 0, Math.PI / 2),
      placeGeo(new THREE.TorusGeometry(0.296, 0.014, 12, 56), 0, nozzleBaseY + 0.386, 0, Math.PI / 2),
      placeGeo(new THREE.TorusGeometry(0.088, 0.011, 10, 40), 0, nozzleBaseY + 0.016, 0, Math.PI / 2),
      placeGeo(new THREE.TorusGeometry(0.115, 0.014, 10, 36), 0, nozzleBaseY + 0.77, 0, Math.PI / 2),
    );
    // 대칭 상부 계량 피드 스템 + 마감 피니얼 칼라
    brassParts.push(
      placeGeo(new THREE.TorusGeometry(0.145, 0.016, 12, 36), 0, nozzleBaseY + 0.66, 0, Math.PI / 2),
      placeGeo(new THREE.CylinderGeometry(0.125, 0.125, 0.042, 32), 0, nozzleBaseY + 0.8, 0),
    );

    // -------------------------------------------------------------------------
    // B) 45° 챔퍼 둥근 모서리 연마 현무암 석재 표본 트레이
    // -------------------------------------------------------------------------
    const trayY = this.tray3DY;
    const innerW = this.basinInnerW;
    const innerD = this.basinInnerD;
    const wallThick = 0.21;
    const outerW = innerW + wallThick * 2;
    const outerD = innerD + wallThick * 2;
    const cornerR = 0.24;
    const baseThick = 0.2;
    const rimH = LIP_H * PX_TO_3D + 0.045;

    // 1) 하부 챔퍼 현무암 석재 슬랩 본체 (ExtrudeGeometry 45° 베벨)
    const baseShape = createRoundedRectShape(outerW, outerD, cornerR);
    const slabGeo = new THREE.ExtrudeGeometry(baseShape, {
      depth: baseThick,
      bevelEnabled: true,
      bevelThickness: 0.042,
      bevelSize: 0.042,
      bevelSegments: 4,
      curveSegments: 20,
    });
    // ExtrudeGeometry는 XY 평면에 생성되어 +Z로 압출되므로 -90° X회전 시 +Y 방향이 된다
    placeGeo(slabGeo, 0, trayY - baseThick - 0.042, 0, -Math.PI / 2);
    basaltParts.push(slabGeo);

    // 2) 오목하게 파인 표본 수조 테두리 턱 (둥근 사각 외곽 - 둥근 사각 내곽 홀)
    const rimShape = createRoundedRectShape(outerW - 0.02, outerD - 0.02, cornerR - 0.01);
    const basinHole = createRoundedRectHole(innerW, innerD, 0.14);
    rimShape.holes.push(basinHole);
    const rimGeo = new THREE.ExtrudeGeometry(rimShape, {
      depth: rimH,
      bevelEnabled: true,
      bevelThickness: 0.024,
      bevelSize: 0.024,
      bevelSegments: 3,
      curveSegments: 20,
    });
    placeGeo(rimGeo, 0, trayY - 0.01, 0, -Math.PI / 2);
    basaltParts.push(rimGeo);

    // 3) 수조 바닥 둘레의 미세 배수/경계 홈 & 중앙 연마 흑석 표본 바닥판
    const floorShape = createRoundedRectShape(innerW - 0.08, innerD - 0.08, 0.11);
    const floorPlateGeo = new THREE.ExtrudeGeometry(floorShape, {
      depth: 0.022,
      bevelEnabled: true,
      bevelThickness: 0.008,
      bevelSize: 0.008,
      bevelSegments: 2,
      curveSegments: 16,
    });
    placeGeo(floorPlateGeo, 0, trayY - 0.024, 0, -Math.PI / 2);
    basaltInlayParts.push(floorPlateGeo);

    // 4) 트레이 앞면 상감 브러시드 황동 밀리미터 눈금 바 + 좌우 미세 고정 리벳
    const rulerW = innerW * 0.76;
    const rulerH = 0.12;
    const frontZ = outerD * 0.5 + 0.044;
    const rulerY = trayY - baseThick * 0.5 - 0.018;

    const rulerMesh = new THREE.Mesh(new THREE.BoxGeometry(rulerW, rulerH, 0.018), this.rulerMat);
    rulerMesh.position.set(0, rulerY, frontZ);
    this.rig.add(rulerMesh);

    // 눈금 바 외곽 황동 베젤 프레임 & 양끝 리벳 핀
    brassDarkParts.push(
      placeGeo(new THREE.BoxGeometry(rulerW + 0.045, rulerH + 0.032, 0.012), 0, rulerY, frontZ - 0.006),
    );
    for (const side of [-1, 1]) {
      brassParts.push(
        placeGeo(
          new THREE.CylinderGeometry(0.02, 0.02, 0.024, 16),
          side * (rulerW * 0.5 + 0.075),
          rulerY,
          frontZ - 0.002,
          Math.PI / 2,
        ),
      );
    }

    // 5) 트레이 하부 4개의 선반 가공 얇은 황동 발판
    const footX = outerW * 0.41;
    const footZ = outerD * 0.36;
    const footTopY = trayY - baseThick - 0.082;
    const footProfile: ReadonlyArray<readonly [number, number]> = [
      [0.145, -0.095], // 고무/접촉 하단 넓은 발
      [0.152, -0.072],
      [0.115, -0.05],  // 허리 잘록함
      [0.132, -0.025],
      [0.158, 0.0],    // 상단 플랜지
    ];
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const foot = buildLatheFromPairs(footProfile, 28);
        brassParts.push(placeGeo(foot, sx * footX, footTopY, sz * footZ));
        brassDarkParts.push(
          placeGeo(
            new THREE.CylinderGeometry(0.14, 0.14, 0.014, 24),
            sx * footX,
            footTopY - 0.102,
            sz * footZ,
          ),
        );
      }
    }

    // 동일 재질 파츠 병합 → 드로우콜 극소화 (5개 메시로 전체 조형물 표현)
    this.rig.add(new THREE.Mesh(mergeNormalized(basaltParts), this.mats.basalt));
    this.rig.add(new THREE.Mesh(mergeNormalized(basaltInlayParts), this.mats.basaltInlay));
    this.rig.add(new THREE.Mesh(mergeNormalized(brassParts), this.mats.brass));
    this.rig.add(new THREE.Mesh(mergeNormalized(brassDarkParts), this.mats.brassDark));
    this.rig.add(new THREE.Mesh(mergeNormalized(knurlParts), this.mats.brassKnurled));

    // 트레이 아래 부드러운 건축 접촉 그림자
    const shadow = createContactShadow(outerW * 0.62, outerD * 0.76, 0.34, true);
    shadow.mesh.position.set(0.07, footTopY - 0.112, 0.06);
    this.rig.add(shadow.mesh);

    return { shadowTex: shadow.texture, shadowMat: shadow.material };
  }

  /**
   * 1막 하이브리드 실시간 변형 3D 모래 지형(Deformable Heightfield Mesh) 생성.
   * 수조 안쪽 바닥에 빈틈없이 밀착되며 매 프레임 물리 입자 분포에 따라 높이와 노멀이 변형된다.
   */
  private createSandHeightfieldMesh(): { geo: THREE.BufferGeometry; mesh: THREE.Mesh } {
    const nx = TERRAIN_NX;
    const nz = TERRAIN_NZ;
    const spanX = this.basinInnerW - 0.05;
    const spanZ = this.basinInnerD - 0.05;
    const vertCount = (nx + 1) * (nz + 1);
    const positions = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const indices: number[] = [];

    let vIdx = 0;
    for (let iz = 0; iz <= nz; iz++) {
      const vz = iz / nz;
      const z = (vz - 0.5) * spanZ;
      for (let ix = 0; ix <= nx; ix++) {
        const vx = ix / nx;
        const x = (vx - 0.5) * spanX;
        positions[vIdx * 3] = x;
        positions[vIdx * 3 + 1] = 0;
        positions[vIdx * 3 + 2] = z;
        uvs[vIdx * 2] = vx * 2.8;
        uvs[vIdx * 2 + 1] = vz * 1.15;
        vIdx++;
      }
    }

    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx; ix++) {
        const a = iz * (nx + 1) + ix;
        const b = a + 1;
        const c = a + (nx + 1);
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    const mesh = new THREE.Mesh(geo, this.mats.sandVolume);
    mesh.position.set(0, this.tray3DY - 0.002, 0);
    return { geo, mesh };
  }

  /** 물리 입자 분포와 포인터 쓸기 홈을 바탕으로 3D 모래 지형 정점과 법선을 실시간 갱신한다 */
  private updateSandHeightfield(): void {
    const nx = TERRAIN_NX;
    const nz = TERRAIN_NZ;
    const colMaxH = this.colMaxH;
    const colMass = this.colMass;
    const colSmooth = this.colSmooth;
    const colTemp = this.colTemp;
    colMaxH.fill(0);
    colMass.fill(0);

    const n = this.sys.count;
    const X = this.sys.x;
    const Y = this.sys.y;
    const R = this.sys.r;
    const minPxX = CX - TRAY_HALF;
    const invSpanPx = nx / (TRAY_HALF * 2);

    // 1) 물리 입자에서 X열별 높이와 밀도 추출 (공중 낙하 줄기 제외)
    for (let i = 0; i < n; i++) {
      const yi = Y[i];
      const hPx = TRAY_Y - yi;
      if (hPx < -4 || hPx > 170) continue;
      const xi = X[i];
      // 상단 낙하 줄기에 속하는 공중 입자는 지형 높이에 합산하지 않음
      if (hPx > 105 && Math.abs(xi - CX) < 22) continue;

      const fx = (xi - minPxX) * invSpanPx;
      if (fx < 0 || fx > nx) continue;
      const ix = clamp(Math.round(fx), 0, nx);
      const grainTop3D = (hPx + R[i] * 0.65) * PX_TO_3D;
      if (grainTop3D > colMaxH[ix]) colMaxH[ix] = grainTop3D;
      colMass[ix] += 1;
      // 인접 열에도 부드럽게 무게 배분
      if (ix > 0) colMass[ix - 1] += 0.35;
      if (ix < nx) colMass[ix + 1] += 0.35;
    }

    // 2) 밀도 기반 부피 높이와 상단 포락선을 블렌딩해 묵직하고 연속적인 모래 프로파일 산출
    for (let ix = 0; ix <= nx; ix++) {
      const m = colMass[ix];
      const densityH = Math.sqrt(m) * 0.135;
      // 실제 입자가 존재할 때만 부피를 올리되, 뾰족한 침봉 대신 완만한 32° 안식각 둔덕 형성
      let h = m > 0.2 ? Math.min(colMaxH[ix] * 0.88, Math.max(colMaxH[ix] * 0.68, densityH)) : 0;
      // 쓸기 홈(trough)과 양옆 둔덕(ridge)을 3D 지형에 깊이감 있게 반영
      if (h > 0.02) {
        h = Math.max(0.015, h - this.sweepGroove[ix] * 0.26 + this.sweepRidge[ix] * 0.13);
      }
      // 트레이 양끝 턱에서는 자연스럽게 0으로 수렴
      const edgeDist = Math.min(ix, nx - ix);
      if (edgeDist < 3) h *= edgeDist / 3;
      colSmooth[ix] = h;
    }

    // 3) 4회 가우시안 평활화로 자연스럽고 풍성한 천연 규사 사구 능선 생성
    for (let pass = 0; pass < 4; pass++) {
      colTemp[0] = colSmooth[0] * 0.5;
      colTemp[nx] = colSmooth[nx] * 0.5;
      for (let ix = 1; ix < nx; ix++) {
        colTemp[ix] = colSmooth[ix - 1] * 0.24 + colSmooth[ix] * 0.52 + colSmooth[ix + 1] * 0.24;
      }
      colSmooth.set(colTemp);
    }

    // 4) 3D 지형 메시에 Z방향 타원형 안식각 돔 + 3D 골짜기 단면 기록
    const pos = this.sandTerrainGeo.getAttribute('position') as THREE.BufferAttribute;
    const arr = pos.array as Float32Array;
    const halfD = (this.basinInnerD - 0.05) * 0.5;
    const tanRepose = 0.65; // ~33° 안식각 기울기

    let idx = 0;
    for (let iz = 0; iz <= nz; iz++) {
      const zn = (iz / nz) * 2 - 1; // -1..+1
      const zAbs = Math.abs(zn);
      const zWorldAbs = zAbs * halfD;
      // Z 가장자리(트레이 앞·뒤 턱)에서 부드럽게 바닥으로 닫힘
      const zEdgeFade = clamp((1 - zAbs) / 0.14, 0, 1);
      const zDome = Math.pow(Math.max(0, 1 - zAbs * zAbs * 0.94), 0.58);
      // 중앙 Z 부근에 쓸기 홈이 가장 뚜렷하게 패이도록 가중치
      const grooveZWeight = Math.exp(-zn * zn * 3.2);

      for (let ix = 0; ix <= nx; ix++) {
        const hCenter = colSmooth[ix];
        let yVal = 0;
        if (hCenter > 0.004) {
          // 3D 원뿔형 안식각 제한 + 부드러운 타원 돔 단면
          const reposeH = Math.max(0, hCenter - zWorldAbs * tanRepose * 0.62);
          const domeH = hCenter * zDome;
          yVal = Math.min(reposeH, domeH * 1.04) * zEdgeFade;
          // 쓸기 홈이 파인 열은 중앙 Z축을 따라 입체적인 V자 골짜기 + 앞뒤 미세 둔덕 형성
          const g = this.sweepGroove[ix];
          if (g > 0.01) {
            yVal = Math.max(0.004 * zEdgeFade, yVal - g * 0.16 * grooveZWeight * zEdgeFade);
          }
          // 미세한 천연 모래 물결 텍스처(정적 위상 — 떨림 없음)
          const micro = (Math.sin(ix * 0.52 + iz * 0.85) * 0.004 + Math.cos(ix * 1.13 - iz * 0.61) * 0.0025) * clamp(yVal * 4, 0, 1);
          yVal = Math.max(0, yVal + micro);
        }
        arr[idx * 3 + 1] = yVal;
        idx++;
      }
    }

    pos.needsUpdate = true;
    this.sandTerrainGeo.computeVertexNormals();
  }

  private prewarmInitial(): void {
    // 첫 프레임부터 연마 현무암 트레이 위에 묵직하고 풍성한 3D 규사 모래 언덕이 놓여 있도록 예열
    this.sweepGroove.fill(0);
    this.sweepRidge.fill(0);
    for (let k = 0; k < 280; k++) {
      const g = randomGrain(1, GRAIN_R_MIN, GRAIN_R_MAX);
      const spread = k < 180 ? rand(-96, 96) : rand(-48, 48);
      this.sys.add(CX + spread, TRAY_Y - 10 - rand(0, 88), g.r, g.c, rand(-12, 12), rand(20, 62));
    }
    for (let s = 0; s < 150; s++) this.sys.step(1 / 120);
  }

  grainCount(): number {
    return this.sys.count;
  }

  secondsWorth(): number {
    return this.sys.count * SECONDS_PER_GRAIN;
  }

  addHandful(x?: number, y?: number): void {
    const px = clamp(x ?? CX + rand(-56, 56), CX - TRAY_HALF + 30, CX + TRAY_HALF - 30);
    const py = clamp(y ?? SLIT_Y + 46, SLIT_Y + 24, TRAY_Y - 105);
    const n = 36;
    if (this.reduced) {
      for (let k = 0; k < n; k++) {
        if (this.sys.count >= this.cap) break;
        const g = randomGrain(1, GRAIN_R_MIN, GRAIN_R_MAX);
        this.sys.add(px + rand(-24, 24), TRAY_Y - 8 - rand(0, 42), g.r, g.c);
        this.added++;
      }
      this.sys.relax(18, 1 / 120);
      return;
    }
    this.handfuls.push({ x: px, y: py, left: n });
    this.sys.wake();
  }

  step(dt: number): void {
    if (!this.visible || this.reduced) return;

    // 1) 정속 공급: 20알/초 (0.05초/알 → 1분 = 1,200알)
    if (this.sys.count < this.cap) {
      this.emitAcc += dt / SECONDS_PER_GRAIN;
      while (this.emitAcc >= 1 && this.sys.count < this.cap) {
        this.emitAcc -= 1;
        const g = randomGrain(1, GRAIN_R_MIN, GRAIN_R_MAX);
        this.sys.add(CX + rand(-2.2, 2.2), SLIT_Y + 2, g.r, g.c, rand(-5, 5), 54, dt);
        // 중앙에 새 모래가 떨어지면 중앙 쓸기 홈이 서서히 메워짐
        const cBin = TERRAIN_NX >> 1;
        for (let b = cBin - 3; b <= cBin + 3; b++) {
          this.sweepGroove[b] *= 0.965;
        }
      }
    }

    // 2) 손으로 더한 한 줌 공급
    for (let k = this.handfuls.length - 1; k >= 0; k--) {
      const h = this.handfuls[k];
      const burst = Math.min(h.left, 2);
      for (let b = 0; b < burst; b++) {
        if (this.sys.count < this.cap) {
          const g = randomGrain(1, GRAIN_R_MIN, GRAIN_R_MAX);
          this.sys.add(h.x + rand(-18, 18), h.y + rand(-12, 12), g.r, g.c, rand(-24, 24), rand(20, 68), dt);
          this.added++;
        }
        h.left--;
      }
      if (h.left <= 0) this.handfuls.splice(k, 1);
    }

    // 3) 모래 쓸기 물리 + 3D 높이장 홈/둔덕 조각
    const spd = Math.hypot(this.pointer.vx, this.pointer.vy);
    if (this.pointer.hover && spd > 22) {
      const px = this.pointer.x;
      const py = this.pointer.y;
      const br = 36;
      const br2 = br * br;
      const dirX = this.pointer.vx / Math.max(1, spd);
      for (let i = 0; i < this.sys.count; i++) {
        const dx = this.sys.x[i] - px;
        const dy = this.sys.y[i] - py;
        const d2 = dx * dx + dy * dy;
        if (d2 > br2) continue;
        const dist = Math.sqrt(d2);
        const f = 1 - dist / br;
        const sideSign = Math.abs(dx) > 2 ? Math.sign(dx) : dirX || 1;
        const ploughX = sideSign * (95 + Math.min(130, spd * 0.16)) * f;
        const dragX = clamp(this.pointer.vx * 0.14, -120, 120) * f;
        const ridgeLiftY = -clamp(24 + f * 38, 0, 58) * f;
        this.sys.addVelocity(i, (ploughX + dragX) * 0.24, ridgeLiftY * 0.24, dt);
      }

      // 포인터가 모래 언덕 높이 부근을 지날 때 3D 지형에도 선명한 홈(trough)과 양옆 둔덕(ridge) 조각
      if (py > TRAY_Y - 150 && py < TRAY_Y + 24) {
        const fx = ((px - (CX - TRAY_HALF)) / (TRAY_HALF * 2)) * TERRAIN_NX;
        const strength = clamp(spd / 420, 0.15, 1.0) * dt * 8.5;
        for (let ix = 0; ix <= TERRAIN_NX; ix++) {
          const d = Math.abs(ix - fx);
          if (d < 3.6) {
            const g = Math.cos((d / 3.6) * Math.PI * 0.5);
            this.sweepGroove[ix] = clamp(this.sweepGroove[ix] + g * g * strength, 0, 1.0);
          } else if (d < 7.8) {
            const u = (d - 3.6) / 4.2;
            const r = Math.sin(u * Math.PI);
            this.sweepRidge[ix] = clamp(this.sweepRidge[ix] + r * strength * 0.65, 0, 0.9);
          }
        }
      }

      this.pointer.vx *= 0.82;
      this.pointer.vy *= 0.82;
    }

    // 홈·둔덕은 자연스럽게 오래 남되 천천히 미세 안정화
    const decay = Math.pow(0.985, dt);
    for (let ix = 0; ix <= TERRAIN_NX; ix++) {
      this.sweepGroove[ix] *= decay;
      this.sweepRidge[ix] *= decay;
    }

    this.sys.step(dt);

    // 트레이 밖 이탈 알갱이 정리
    let fell = 0;
    for (let i = this.sys.count - 1; i >= 0; i--) {
      if (this.sys.y[i] > PHYS_H + 30) {
        this.sys.remove(i);
        fell++;
      }
    }
    this.landing = clamp(this.landing * 0.94 + (this.sys.movingCount / 180) * 0.1 + fell * 0.02, 0, 1);
  }

  sync(_elapsed: number, frameDt: number, pointerNdcX: number, pointerNdcY: number): void {
    // 수장고 작업대 위 현무암 표본 트레이를 살짝 내려다보는 안정적 각도 (내부 모래 지형 홈과 전면 눈금 바 모두 선명)
    const targetYaw = this.reduced ? 0 : pointerNdcX * 0.08;
    const targetPitch = this.reduced ? 0.14 : 0.145 + pointerNdcY * 0.04;
    const lerp = Math.min(1, frameDt * 5);
    this.yaw += (targetYaw - this.yaw) * lerp;
    this.pitch += (targetPitch - this.pitch) * lerp;
    this.rig.rotation.set(this.pitch, this.yaw, 0);

    // 1) 하이브리드 3D 모래 지형 높이장 실시간 갱신
    this.updateSandHeightfield();

    // 2) 물리 규사 알갱이 InstancedMesh 동기화 (낙하 줄기 + 지형 표면을 굴러내리는 결정들)
    const n = this.sys.count;
    const X = this.sys.x;
    const Y = this.sys.y;
    const R = this.sys.r;
    const C = this.sys.color;
    const ZS = this.sys.zSeed;
    const RS = this.sys.rotSeed;
    const paletteRgb = this.mats.sandPaletteRgb;
    const maxTone = this.mats.sandColors.length - 1;
    const matArr = this.instanced.instanceMatrix.array as Float32Array;
    const colArr = this.instanced.instanceColor!.array as Float32Array;
    const halfD = (this.basinInnerD - 0.1) * 0.5;
    const minPxX = CX - TRAY_HALF;
    const invSpanPx = TERRAIN_NX / (TRAY_HALF * 2);

    for (let i = 0; i < n; i++) {
      const xi = X[i];
      const yi = Y[i];
      const wx = (xi - CX) * PX_TO_3D;
      const wy = -(yi - CY) * PX_TO_3D;
      const heightFromTray = Math.max(0, TRAY_Y - yi);
      const dx = xi - CX;
      const inStream = heightFromTray > 115 && Math.abs(dx) < 24;
      const moundDepth = inStream ? 0.05 : halfD * clamp(1 - heightFromTray / 215, 0.2, 0.86);
      const wz = ZS[i] * moundDepth;

      // 지형 표면 위로 살짝 드러나도록 미세 표면 오프셋 적용해 부피 메시와 자연스럽게 융합
      let surfY = wy;
      if (!inStream) {
        const ix = clamp(Math.round((xi - minPxX) * invSpanPx), 0, TERRAIN_NX);
        const hCol = this.colSmooth[ix];
        const zn = clamp(Math.abs(wz) / halfD, 0, 1);
        const localSurfY = this.tray3DY + hCol * Math.pow(Math.max(0, 1 - zn * zn * 0.94), 0.58);
        if (wy < localSurfY + 0.025 && wy > localSurfY - 0.14) {
          surfY = localSurfY + 0.008;
        }
      }

      const s = R[i] * PX_TO_3D * 1.32;
      const tone = C[i] & 15;
      writeSandInstance(
        matArr,
        colArr,
        i,
        wx,
        surfY,
        wz,
        s * 1.06,
        s * 0.92,
        s * 1.04,
        RS[i],
        paletteRgb,
        tone > maxTone ? maxTone : tone,
      );
    }
    this.instanced.count = n;
    this.instanced.instanceMatrix.needsUpdate = true;
    this.instanced.instanceColor!.needsUpdate = true;
  }

  activity(): number {
    return this.visible && !this.reduced ? clamp(0.18 + this.landing * 0.45, 0, 0.85) : 0;
  }

  onPointerDown(e: ActPointerEvent): boolean {
    this.downPos = { x: e.clientX, y: e.clientY };
    return false;
  }

  onPointerMove(e: ActPointerEvent): void {
    const px = CX + e.localX / PX_TO_3D;
    const py = CY - e.localY / PX_TO_3D;
    const now = performance.now();
    if (this.pointer.hover && this.pointer.t > 0) {
      const dt = Math.max(0.008, (now - this.pointer.t) / 1000);
      this.pointer.vx = clamp((px - this.pointer.x) / dt, -1400, 1400);
      this.pointer.vy = clamp((py - this.pointer.y) / dt, -1400, 1400);
    }
    this.pointer.x = px;
    this.pointer.y = py;
    this.pointer.t = now;
    this.pointer.hover = true;
  }

  onPointerUp(e: ActPointerEvent): void {
    if (!this.downPos) return;
    const dist = Math.hypot(e.clientX - this.downPos.x, e.clientY - this.downPos.y);
    this.downPos = null;
    if (dist < 14) {
      const px = CX + e.localX / PX_TO_3D;
      const py = CY - e.localY / PX_TO_3D;
      this.addHandful(px, Math.min(py, TRAY_Y - 90));
    }
  }

  onPointerLeave(): void {
    this.pointer.hover = false;
    this.downPos = null;
  }

  onKeyDown(e: KeyboardEvent): void {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      this.addHandful();
    }
  }

  onContextRestored(): void {
    this.shadowTex.needsUpdate = true;
    this.rulerTex.needsUpdate = true;
    this.rulerMat.envMap = this.mats.envMap;
    this.rulerMat.needsUpdate = true;
    this.instanced.instanceMatrix.needsUpdate = true;
    if (this.instanced.instanceColor) this.instanced.instanceColor.needsUpdate = true;
  }

  drawDebug(dbg: DebugContext): void {
    const { ctx, project, rect, fps } = dbg;
    ctx.save();
    ctx.strokeStyle = 'rgba(128, 99, 68, 0.9)';
    ctx.lineWidth = 1.5;
    for (const seg of this.sys.segments) {
      const a = project(this.pxTo3D(seg.ax), this.pyTo3D(seg.ay), 0, this.rig);
      const b = project(this.pxTo3D(seg.bx), this.pyTo3D(seg.by), 0, this.rig);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    const lines = [
      `ACT 01 · SPATIAL-HASH 3D + HEIGHTFIELD`,
      `FPS: ${fps.toFixed(0)}  CALLS: ${dbg.calls}  TRIS: ${fmtCount(dbg.triangles)}`,
      `STEP: ${this.sys.lastStepMs.toFixed(2)}ms  GRAINS: ${fmtCount(this.sys.count)} / ${fmtCount(GRAINS_PER_MINUTE)}`,
      `CONTACTS: ${this.sys.contacts}  MOVING: ${this.sys.movingCount}`,
    ];
    drawHudBox(ctx, Math.max(12, rect.left + 8), Math.max(66, rect.top + 8), lines);
    ctx.restore();
  }

  reset(): void {
    this.sys.clear();
    this.handfuls.length = 0;
    this.emitAcc = 0;
    this.added = 0;
    this.prewarmInitial();
  }

  dispose(): void {
    this.instanced.geometry.dispose();
    this.sandTerrainGeo.dispose();
    this.shadowTex.dispose();
    this.shadowMat.dispose();
    this.rulerTex.dispose();
    this.rulerMat.dispose();
    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj !== this.instanced && obj !== this.sandTerrainMesh) {
        obj.geometry.dispose();
      }
    });
  }
}

export function drawHudBox(ctx: CanvasRenderingContext2D, x: number, y: number, lines: string[]): void {
  ctx.font = `500 11px ${FONT_MONO}`;
  let w = 0;
  for (const l of lines) w = Math.max(w, ctx.measureText(l).width);
  const padX = 10;
  const padY = 8;
  const lh = 16;
  const bw = w + padX * 2;
  const bh = lines.length * lh + padY * 2;

  ctx.fillStyle = 'rgba(33, 30, 26, 0.9)';
  ctx.strokeStyle = 'rgba(128, 99, 68, 0.72)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(x, y, bw, bh, 4);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#EDE6DA';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i], x + padX, y + padY + i * lh);
  }
}
