// 4막 3D 뷰 · 워치메이킹급 호두나무·황동·이중유리 60초 모래시계 — "지금, 아무것도 하지 않는 60초."
// 3단 계단형 다크 월넛(호두나무) + 브러시드 황동 베젤 링 + 연마 현무암 유리 시트 + 6개 황동 돔 캡 너트,
// 엔타시스 테이퍼 & 중앙 다이아몬드 널링 링을 갖춘 3개의 고전 선반 가공 황동 발루스터 기둥,
// 64분할 이중벽 붕규산 유리구 + 스튜디오 창문 반사,
// 그리고 순수 물리 1,200/1,200 목 통과와 1:1 동기화되는 하이브리드 3D 상부 깔때기 와류 볼륨 + 하부 32° 안식각 원뿔 볼륨.

import * as THREE from 'three';
import {
  fmtCount,
  GRAIN_R_MAX,
  GRAIN_R_MIN,
  GRAINS_PER_MINUTE,
  SECONDS_PER_GRAIN,
} from '../core/config';
import { clamp, easeInOutCubic, rand, TAU } from '../core/util';
import { FLAG_RELEASED, GrainSystem, randomGrain } from '../physics/grains';
import { HourglassShape } from '../physics/hourglass';
import { buildLatheFromPairs, mergeNormalized, placeGeo } from './geometryUtils';
import { createContactShadow, type MaterialLibrary } from './materials';
import { createSandInstancedMesh, writeSandInstance } from './sandMesh';
import { drawHudBox } from './act1View';
import type { ActPointerEvent, ActView, DebugContext } from './types';

export type HourglassPhase = 'idle' | 'flipping' | 'running' | 'done';

const FLIP_DURATION = 1.4;
const GRAVITY = 1800;
/** 알갱이 중심이 목 평면 아래로 반지름의 2배 이상 내려가야 '통과(passed)'로 판정 */
const PASS_DEPTH = 2.0;

// 정규 물리 유리 형상 (1,200알이 한쪽 유리구를 여유 있게 채우며 목 막힘 없이 통과)
const GLASS_H = 142;
const GLASS_MAX_HALF = 86;
const GLASS_NECK_HALF = 4.4;
const PX_TO_3D = 0.0155;

// 하이브리드 3D 모래 볼륨 메시 해상도 (64분할 원주 × 부드러운 벽/표면 링)
const VOL_SEGS = 64;
const VOL_WALL_RINGS = 14;
const VOL_SURF_RINGS = 10;
const VOL_LUT_N = 256;
/** 1,200알 만충 시 유리구 전체 체적 대비 모래 충전 비율 */
const FULL_BULB_VOL_FRAC = 0.56;

export class Act4View implements ActView {
  readonly id = 4;
  readonly root = new THREE.Group();
  readonly boundsW = 5.5;
  readonly boundsH = 5.85;
  visible = false;
  reduced = false;

  readonly sys: GrainSystem;
  readonly shape: HourglassShape;

  phase: HourglassPhase = 'idle';
  /** 기본은 오직 1× 실제 60초. 5× 빠른 체험(12초)은 5막 제작 노트의 심사위원 토글로만 활성화된다. */
  speed: 1 | 5 = 1;
  sandTime = 0;
  /** 게이트 통과 허가 수 (gated) */
  released = 0;
  /** 실제로 목 아래로 물리 통과한 알갱이 수 (passed) */
  passed = 0;
  elapsed = 0;
  speedPath: (1 | 5)[] = [];

  onPhase: ((phase: HourglassPhase) => void) | null = null;
  onComplete: (() => void) | null = null;
  onFocusChange: ((focus: number) => void) | null = null;

  private readonly mats: MaterialLibrary;
  private readonly outerRig = new THREE.Group();
  private readonly spinner = new THREE.Group();
  private readonly hitTargets: THREE.Object3D[] = [];
  private readonly instanced: THREE.InstancedMesh;
  private readonly upperSandGeo: THREE.BufferGeometry;
  private readonly upperSandMesh: THREE.Mesh;
  private readonly lowerSandGeo: THREE.BufferGeometry;
  private readonly lowerSandMesh: THREE.Mesh;
  private readonly streamMesh: THREE.Mesh;
  private readonly streamMat: THREE.MeshBasicMaterial;
  private readonly shadowTex: THREE.CanvasTexture;
  private readonly shadowMat: THREE.MeshBasicMaterial;

  // 유리구 체적 적분 LUT (목→바닥 누적 체적, 바닥→목 누적 체적)
  private readonly cumVolFromNeck = new Float32Array(VOL_LUT_N + 1);
  private readonly cumVolFromBase = new Float32Array(VOL_LUT_N + 1);

  /** 유리 회전각 (rad, 2D 물리 중력 회전과 1:1 동기화) */
  private angle = 0;
  private flipFrom = 0;
  private flipT = 0;
  private upstream: 1 | -1 = 1;
  private initialized = false;

  // 물리적 목 통과 이력 추적 (이전 스텝 목 위 → 현재 스텝 목 아래 실제 이동만 집계)
  private readonly prevSignedY = new Float32Array(GRAINS_PER_MINUTE);
  private readonly crossedNeck = new Uint8Array(GRAINS_PER_MINUTE);
  private readonly flowBins = new Uint8Array(42);
  private flowBin = 0;
  private flowSum = 0;
  private neckFlowRate = 0;

  // 포인터 흔들림에 대한 순수 물리 스프링 반응 (채점 없음)
  private ox = 0;
  private oy = 0;
  private ovx = 0;
  private ovy = 0;
  private flowActivity = 0;
  private stall = 0;
  private lastPassed = 0;

  private inspectYaw = 0;
  private inspectPitch = 0.06;
  private targetYaw = 0;
  private targetPitch = 0.06;
  private lastPtr = { x: 0, y: 0, t: -1 };
  private downPos: { x: number; y: number } | null = null;

  constructor(mats: MaterialLibrary, _mobile: boolean) {
    this.mats = mats;
    this.shape = new HourglassShape(GLASS_H, GLASS_MAX_HALF, GLASS_NECK_HALF);
    this.buildVolumeLUT();

    this.sys = new GrainSystem({ capacity: GRAINS_PER_MINUTE, iterations: 3, maxSpeed: 620 });
    this.sys.massScaling = 0.35;
    this.sys.wallFriction = 0.42;
    this.sys.constraintHook = this.hourglassConstraint;
    this.sys.configureGrid(-GLASS_MAX_HALF - 24, -GLASS_H - 24, GLASS_MAX_HALF + 24, GLASS_H + 24, GRAIN_R_MAX);

    this.root.add(this.outerRig);
    this.outerRig.add(this.spinner);

    // 1) 워치메이킹급 3단 호두나무·황동·이중벽 붕규산 유리 모래시계 조형물 (mergeGeometries 병합)
    this.buildHourglassCraft();

    // 2) 하이브리드 3D 모래 볼륨 2종 (상부 깔때기 와류 볼륨 + 하부 32° 안식각 원뿔 볼륨)
    const upper = this.createSandVolumeMesh();
    this.upperSandGeo = upper.geo;
    this.upperSandMesh = upper.mesh;
    this.spinner.add(this.upperSandMesh);

    const lower = this.createSandVolumeMesh();
    this.lowerSandGeo = lower.geo;
    this.lowerSandMesh = lower.mesh;
    this.spinner.add(this.lowerSandMesh);

    // 3) 1,200알 비발광 건조 규사 InstancedMesh (표면 굴러내림 + 목 낙하 실물 입자)
    this.instanced = createSandInstancedMesh(mats.sand, GRAINS_PER_MINUTE);
    this.spinner.add(this.instanced);

    // 4) 목 아래로 흐르는 정교한 건조 규사 실줄기 (NormalBlending, 실제 neckFlowRate & 하부 원뿔 정점 연동)
    const streamH = GLASS_H * PX_TO_3D * 0.94;
    const streamGeo = new THREE.CylinderGeometry(0.015, 0.011, streamH, 10, 1, true);
    this.streamMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#BEA47E'),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    this.streamMesh = new THREE.Mesh(streamGeo, this.streamMat);
    this.streamMesh.position.set(0, -streamH * 0.5, 0);
    this.streamMesh.visible = false;
    this.outerRig.add(this.streamMesh);

    // 5) 모래시계 아래 부드러운 건축 접촉 그림자
    const baseY = -(GLASS_H * PX_TO_3D + 0.36);
    const shadow = createContactShadow(2.18, 1.62, 0.42, false);
    shadow.mesh.position.set(0.08, baseY, 0.05);
    this.shadowTex = shadow.texture;
    this.shadowMat = shadow.material;
    this.root.add(shadow.mesh);
  }

  /** 유리구 단면적 π·r(y)² 적분 LUT 구축 → 잔여/통과 알 비율에 정확히 일치하는 3D 모래 높이 계산 */
  private buildVolumeLUT(): void {
    let total = 0;
    this.cumVolFromNeck[0] = 0;
    for (let k = 1; k <= VOL_LUT_N; k++) {
      const ay0 = ((k - 1) / VOL_LUT_N) * GLASS_H;
      const ay1 = (k / VOL_LUT_N) * GLASS_H;
      const rMid = this.shape.halfWidth((ay0 + ay1) * 0.5);
      total += rMid * rMid;
      this.cumVolFromNeck[k] = total;
    }
    const invTotal = total > 0 ? 1 / total : 1;
    for (let k = 0; k <= VOL_LUT_N; k++) {
      this.cumVolFromNeck[k] *= invTotal;
    }
    for (let k = 0; k <= VOL_LUT_N; k++) {
      this.cumVolFromBase[k] = 1 - this.cumVolFromNeck[VOL_LUT_N - k];
    }
  }

  /** 목(ay=0)에서부터 지정된 체적 비율 targetVolFrac를 채우는 ay(px) 역탐색 */
  private ayFromNeckVol(targetVolFrac: number): number {
    const f = clamp(targetVolFrac, 0, 1);
    let lo = 0;
    let hi = VOL_LUT_N;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.cumVolFromNeck[mid] < f) lo = mid + 1;
      else hi = mid;
    }
    return (lo / VOL_LUT_N) * GLASS_H;
  }

  /** 바닥(ay=GLASS_H)에서부터 지정된 체적 비율 targetVolFrac를 채우는 ay(px) 역탐색 */
  private ayFromBaseVol(targetVolFrac: number): number {
    const f = clamp(targetVolFrac, 0, 1);
    let lo = 0;
    let hi = VOL_LUT_N;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.cumVolFromBase[mid] < f) lo = mid + 1;
      else hi = mid;
    }
    return GLASS_H - (lo / VOL_LUT_N) * GLASS_H;
  }

  /**
   * 워치메이킹급 3D 모래시계 조형물:
   * - 3단 계단형 다크 월넛 받침판 + 브러시드 황동 베젤 링 + 연마 흑석 시트 + 6개 돔 캡 너트
   * - 3개 엔타시스 선반 가공 황동 발루스터 기둥 + 중앙 다이아몬드 널링 링
   * - 64분할 이중벽 붕규산 유리구 (외벽 + 내벽 두께 + 프레넬 & 스튜디오 창문 반사)
   */
  private buildHourglassCraft(): void {
    const H3 = GLASS_H * PX_TO_3D;
    const maxR3 = GLASS_MAX_HALF * PX_TO_3D;
    const glassPad = 0.068;

    // 1) 64분할 수공예 이중벽 붕규산 유리구 (외벽 + 실제 벽 두께 내벽)
    const samples = 84;
    const outerPts: THREE.Vector2[] = [];
    const innerPts: THREE.Vector2[] = [];
    for (let k = 0; k <= samples; k++) {
      const py = -GLASS_H + (2 * GLASS_H * k) / samples;
      const ay = Math.abs(py);
      const baseR = this.shape.halfWidth(ay) * PX_TO_3D;
      const rOut = baseR + glassPad;
      // 목 부근은 수공예 유리가 살짝 두껍게 모이는 실제 유리 두께 표현
      const neckThickBoost = Math.exp(-(ay / 18) * (ay / 18)) * 0.018;
      const rIn = Math.max(0.045, rOut - (0.042 + neckThickBoost));
      const y3 = -py * PX_TO_3D;
      outerPts.push(new THREE.Vector2(rOut, y3));
      innerPts.push(new THREE.Vector2(rIn, y3));
    }

    const outerGlassGeo = new THREE.LatheGeometry(outerPts, 64);
    const innerGlassGeo = new THREE.LatheGeometry(innerPts, 64);

    const glassOuter = new THREE.Mesh(outerGlassGeo, this.mats.glass);
    glassOuter.renderOrder = 3;
    this.spinner.add(glassOuter);
    this.hitTargets.push(glassOuter);

    const glassInner = new THREE.Mesh(innerGlassGeo, this.mats.glassInner);
    glassInner.renderOrder = 2;
    this.spinner.add(glassInner);

    const glassEdge = new THREE.Mesh(outerGlassGeo, this.mats.glassEdge);
    glassEdge.scale.set(1.003, 1.001, 1.003);
    glassEdge.renderOrder = 4;
    this.spinner.add(glassEdge);

    // 2) 상·하단 3단 호두나무 받침판 + 황동 베젤 + 흑석 시트 + 6개 캡 너트 + 3개 발루스터 기둥
    const walnutParts: THREE.BufferGeometry[] = [];
    const basaltParts: THREE.BufferGeometry[] = [];
    const brassParts: THREE.BufferGeometry[] = [];
    const brassDarkParts: THREE.BufferGeometry[] = [];
    const knurlParts: THREE.BufferGeometry[] = [];

    const capR = maxR3 + 0.41;
    const pillarR = capR - 0.165;
    const pillarAngles = [Math.PI / 6, (5 * Math.PI) / 6, (3 * Math.PI) / 2];

    for (const sign of [-1, 1]) {
      // 유리구 끝에서 바깥쪽으로 쌓이는 3단 계단형 다크 월넛(호두나무) 원판 프로파일
      const baseY = sign * H3;
      const yAt = (offsetOut: number) => baseY + sign * offsetOut;

      const walnutPairs: [number, number][] = [
        [maxR3 * 0.88, yAt(-0.02)],   // 유리구 안쪽 좌대
        [capR * 0.90, yAt(-0.02)],    // 1단 내측 플랜지
        [capR * 0.95, yAt(0.015)],    // 1단 챔퍼
        [capR * 0.96, yAt(0.068)],
        [capR * 1.02, yAt(0.092)],    // 2단 외측 계단 (황동 베젤 안착)
        [capR * 1.02, yAt(0.185)],
        [capR * 0.96, yAt(0.218)],    // 3단 상부 챔퍼
        [capR * 0.88, yAt(0.258)],    // 3단 크라운 숄더
        [capR * 0.84, yAt(0.295)],    // 최상단 평면
        [0.01, yAt(0.295)],
      ];
      // LatheGeometry의 외향 법선이 항상 바깥을 향하도록 Y 오름차순 정렬
      if (sign < 0) walnutPairs.reverse();
      walnutParts.push(buildLatheFromPairs(walnutPairs, 64));

      // 브러시드 황동 외곽 베젤 링 (2단 월넛 허리를 정밀하게 감싸는 챔퍼 금속 밴드)
      const bezelPairs: [number, number][] = [
        [capR * 1.015, yAt(0.09)],
        [capR * 1.048, yAt(0.106)],
        [capR * 1.052, yAt(0.172)],
        [capR * 1.015, yAt(0.19)],
      ];
      if (sign < 0) bezelPairs.reverse();
      brassParts.push(buildLatheFromPairs(bezelPairs, 64));

      // 미세 어두운 황동 장식 라인 링 (상·하단 월넛 계단 경계 강조)
      brassDarkParts.push(
        placeGeo(new THREE.TorusGeometry(capR * 0.962, 0.012, 10, 64), 0, yAt(0.068), 0, Math.PI / 2),
        placeGeo(new THREE.TorusGeometry(capR * 0.878, 0.012, 10, 64), 0, yAt(0.258), 0, Math.PI / 2),
      );

      // 안쪽 연마 흑석/스웨이드 유리 쿠션 시트 + 내측 황동 고정 콜릿 링
      basaltParts.push(
        placeGeo(new THREE.CylinderGeometry(maxR3 * 0.92, maxR3 * 0.92, 0.055, 56), 0, yAt(0.0), 0),
      );
      const colletR = this.shape.halfWidth(GLASS_H) * PX_TO_3D + glassPad + 0.02;
      brassParts.push(
        placeGeo(new THREE.TorusGeometry(colletR, 0.022, 12, 56), 0, yAt(-0.028), 0, Math.PI / 2),
      );

      // 3개의 황동 고정 돔 캡 너트 & 와셔 (상·하단 받침판 바깥쪽, 3개 기둥 축과 정확히 일치!)
      const capNutProfile: [number, number][] = [
        [0.092, yAt(0.292)],
        [0.095, yAt(0.308)], // 육각/원형 와셔 플랜지
        [0.072, yAt(0.312)],
        [0.072, yAt(0.336)], // 캡 너트 몸체
        [0.064, yAt(0.354)],
        [0.042, yAt(0.368)], // 돔형 캡 정점
        [0.005, yAt(0.374)],
      ];
      if (sign < 0) capNutProfile.reverse();
      const capNutBase = buildLatheFromPairs(capNutProfile, 24);
      for (const a of pillarAngles) {
        const px = Math.cos(a) * pillarR;
        const pz = Math.sin(a) * pillarR;
        brassParts.push(placeGeo(capNutBase.clone(), px, 0, pz));
      }
      capNutBase.dispose();
    }

    // 3) 고전 시계 공방 스타일의 선반 가공 황동 발루스터 기둥 3개 (엔타시스 테이퍼 + 중앙 다이아몬드 널링 마디)
    const pHalf = H3 - 0.015;
    const balusterPairs: ReadonlyArray<readonly [number, number]> = [
      // 하단 플린스 칼라 & 코브 몰딩
      [0.098, -pHalf],
      [0.098, -pHalf + 0.055],
      [0.078, -pHalf + 0.085],
      [0.084, -pHalf + 0.115],
      [0.056, -pHalf + 0.155],
      [0.068, -pHalf + 0.19], // 하단 아스트라갈 비드
      [0.046, -pHalf + 0.225],
      // 하부 엔타시스 테이퍼 샤프트 (중간이 우아하게 부풀어 오름)
      [0.048, -pHalf * 0.68],
      [0.058, -pHalf * 0.42],
      [0.048, -pHalf * 0.18],
      [0.064, -0.145],        // 중앙 마디 하부 숄더
      [0.074, -0.105],
      [0.062, -0.082],        // 중앙 널링 링 자리
      [0.062, 0.082],
      [0.074, 0.105],         // 중앙 마디 상부 숄더
      [0.064, 0.145],
      // 상부 엔타시스 테이퍼 샤프트 (완벽 대칭)
      [0.048, pHalf * 0.18],
      [0.058, pHalf * 0.42],
      [0.048, pHalf * 0.68],
      [0.046, pHalf - 0.225],
      [0.068, pHalf - 0.19],  // 상단 아스트라갈 비드
      [0.056, pHalf - 0.155],
      [0.084, pHalf - 0.115],
      [0.078, pHalf - 0.085],
      [0.098, pHalf - 0.055],
      [0.098, pHalf],
    ];
    const balusterBase = buildLatheFromPairs(balusterPairs, 40);

    for (const a of pillarAngles) {
      const px = Math.cos(a) * pillarR;
      const pz = Math.sin(a) * pillarR;
      brassParts.push(placeGeo(balusterBase.clone(), px, 0, pz));
      // 중앙 다이아몬드 널링 그립 링
      knurlParts.push(placeGeo(new THREE.CylinderGeometry(0.082, 0.082, 0.148, 36), px, 0, pz));
      // 중앙 마디 상·하단 및 양끝 어두운 산화 황동 링 악센트
      for (const cy of [-pHalf + 0.115, -0.086, 0.086, pHalf - 0.115]) {
        brassDarkParts.push(placeGeo(new THREE.TorusGeometry(0.076, 0.011, 10, 28), px, cy, pz, Math.PI / 2));
      }
    }
    balusterBase.dispose();

    // 동일 재질 병합 → 워치메이킹급 모래시계 프레임 전체 단 5회 드로우콜!
    const walnutMesh = new THREE.Mesh(mergeNormalized(walnutParts), this.mats.walnut);
    this.spinner.add(walnutMesh);
    this.hitTargets.push(walnutMesh);

    this.spinner.add(new THREE.Mesh(mergeNormalized(basaltParts), this.mats.basaltInlay));
    this.spinner.add(new THREE.Mesh(mergeNormalized(brassParts), this.mats.brass));
    this.spinner.add(new THREE.Mesh(mergeNormalized(brassDarkParts), this.mats.brassDark));
    this.spinner.add(new THREE.Mesh(mergeNormalized(knurlParts), this.mats.brassKnurled));
  }

  /**
   * 64분할 3D 모래 볼륨 공용 메시 버퍼 생성 (상부 깔때기 와류 + 하부 32° 안식각 원뿔 공용 구조).
   */
  private createSandVolumeMesh(): { geo: THREE.BufferGeometry; mesh: THREE.Mesh } {
    const segs = VOL_SEGS;
    // 링 구성: 극점(1) + 외벽(VOL_WALL_RINGS+1) + 표면(VOL_SURF_RINGS)
    const totalRings = 1 + (VOL_WALL_RINGS + 1) + VOL_SURF_RINGS;
    const vertCount = totalRings * (segs + 1);
    const positions = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const indices: number[] = [];

    for (let r = 0; r < totalRings; r++) {
      const v = r / (totalRings - 1);
      for (let s = 0; s <= segs; s++) {
        const u = s / segs;
        const idx = r * (segs + 1) + s;
        uvs[idx * 2] = u * 3.0;
        uvs[idx * 2 + 1] = v * 2.4;
      }
    }

    for (let r = 0; r < totalRings - 1; r++) {
      for (let s = 0; s < segs; s++) {
        const a = r * (segs + 1) + s;
        const b = a + 1;
        const c = a + (segs + 1);
        const d = c + 1;
        // 외향 법선(T_r × T_s) 보장: 상부 깔때기 와류와 하부 32° 원뿔 모두 바깥을 향함
        indices.push(a, c, b, b, c, d);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);

    const mesh = new THREE.Mesh(geo, this.mats.sandVolume);
    mesh.renderOrder = 1;
    mesh.visible = false;
    return { geo, mesh };
  }

  /**
   * 상부 유리구 깔때기 와류(Vortex Depression) 3D 모래 볼륨 갱신.
   * side: +1(py>0, 3D y<0) 또는 -1(py<0, 3D y>0) — spinner 로컬 좌표계에서 유리 내벽에 빈틈없이 밀착.
   */
  private updateUpperVortexVolume(side: 1 | -1, remFrac: number, vortexStrength: number): void {
    if (remFrac < 0.004) {
      this.upperSandMesh.visible = false;
      return;
    }
    this.upperSandMesh.visible = true;

    const ySign = -side; // py * side > 0  <=>  y3 * ySign > 0
    // 체적 비율에서 외벽 모래 높이(ayWall, 목에서부터의 거리) 산출
    const volFrac = clamp(remFrac * FULL_BULB_VOL_FRAC, 0.002, 0.92);
    const ayWall = clamp(this.ayFromNeckVol(volFrac), 4.5, GLASS_H - 14);
    const rWall = Math.max(0.05, this.shape.halfWidth(ayWall) * PX_TO_3D - 0.015);

    // 실제 모래시계처럼 중앙으로 갈수록 오목하게 파이는 깔때기 와류 깊이 (~32° 경사)
    const maxVortexDepthPx = Math.min(ayWall - 2.5, (rWall / PX_TO_3D) * 0.64);
    const vortexDepthPx = maxVortexDepthPx * clamp(vortexStrength, 0, 1);
    const ayCenter = Math.max(2.2, ayWall - vortexDepthPx);

    // 포인터 흔들림 시 미세 출렁임 (reduced 모드에서는 0)
    const sloshX = this.reduced ? 0 : clamp(this.ox * 0.0022, -0.06, 0.06);

    const pos = this.upperSandGeo.getAttribute('position') as THREE.BufferAttribute;
    const arr = pos.array as Float32Array;
    const segs = VOL_SEGS;
    const reverseWinding = ySign < 0;

    let ringIdx = 0;
    const writeRing = (radius: number, ayPx: number, offX = 0, rippleAmp = 0) => {
      const y3 = ayPx * PX_TO_3D * ySign;
      for (let s = 0; s <= segs; s++) {
        const u = reverseWinding ? 1 - s / segs : s / segs;
        const a = u * TAU;
        const idx = ringIdx * (segs + 1) + s;
        const rip = rippleAmp > 0 ? Math.sin(a * 6 + ringIdx * 0.8) * rippleAmp : 0;
        arr[idx * 3] = Math.cos(a) * radius + offX;
        arr[idx * 3 + 1] = y3 + rip * ySign;
        arr[idx * 3 + 2] = Math.sin(a) * radius;
      }
      ringIdx++;
    };

    // 1) 목 끝점 (ay = 2.0)
    writeRing(0.006, 2.0);

    // 2) 유리 내벽을 빈틈없이 따라 올라가는 외벽 링
    const ayStart = 2.2;
    for (let k = 0; k <= VOL_WALL_RINGS; k++) {
      const t = k / VOL_WALL_RINGS;
      const ay = ayStart + (ayWall - ayStart) * t;
      const r = Math.max(0.04, this.shape.halfWidth(ay) * PX_TO_3D - 0.015);
      writeRing(r, ay);
    }

    // 3) 상부 깔때기 와류 표면 (외벽 → 중앙으로 오목하게 파여 들어감)
    for (let k = 1; k <= VOL_SURF_RINGS; k++) {
      const t = k / VOL_SURF_RINGS; // 0(외벽) -> 1(중앙 와류 바닥)
      const r = Math.max(0.006, rWall * (1 - t));
      // 부드러운 깔때기 와류 프로파일 (가장자리는 살짝 둥글고 중심으로 급격히 깔때기 형성)
      const curve = Math.pow(t, 1.32);
      const ay = ayWall + (ayCenter - ayWall) * curve;
      const shiftX = sloshX * Math.sin(t * Math.PI) * 0.6;
      writeRing(r, ay, shiftX, (1 - t) * 0.005);
    }

    pos.needsUpdate = true;
    this.upperSandGeo.computeVertexNormals();
  }

  /**
   * 하부 유리구 32° 안식각(Angle of Repose) 3D 모래 원뿔 볼륨 갱신.
   * 반환값: 하부 원뿔 정점의 3D Y 높이(|y3|), 모래 실줄기 하단 끝 맞추기에 사용.
   */
  private updateLowerConeVolume(side: 1 | -1, passFrac: number, isRestingIdle = false): number {
    if (passFrac < 0.004) {
      this.lowerSandMesh.visible = false;
      return GLASS_H * PX_TO_3D;
    }
    this.lowerSandMesh.visible = true;

    const ySign = -side;
    const baseAy = GLASS_H - 1.5;
    // 체적 비율에서 유리 내벽 접촉 높이(ayRim) 산출
    // 원뿔 정점이 차지하는 체적을 감안해 바닥 충전량을 부드럽게 조절
    const volFrac = clamp(passFrac * FULL_BULB_VOL_FRAC * 0.86, 0.003, 0.78);
    const ayRim = clamp(this.ayFromBaseVol(volFrac), 36, baseAy - 3);
    const rRim = Math.max(0.08, this.shape.halfWidth(ayRim) * PX_TO_3D - 0.015);

    // 정확히 32° 안식각(idle 정지 상태에서는 미세하게 안정된 26°)의 입체 모래 원뿔 높이!
    const reposeDeg = isRestingIdle ? 24 : 32;
    const tanRepose = Math.tan((reposeDeg * Math.PI) / 180);
    // 극초반(passFrac < 0.12)에는 작은 원뿔이 바닥 중앙에서 먼저 솟아오름
    const earlySpread = clamp(passFrac / 0.12, 0.22, 1.0);
    const coneRadiusPx = (rRim / PX_TO_3D) * earlySpread;
    const coneHeightPx = Math.min(ayRim - 8, coneRadiusPx * tanRepose);
    const ayPeak = Math.max(10, ayRim - coneHeightPx);

    // 포인터 흔들림 시 원뿔 정점이 미세하게 출렁임 (reduced 모드 0)
    const sloshX = this.reduced ? 0 : clamp(this.ox * 0.0028, -0.08, 0.08);
    const sloshTilt = this.reduced ? 0 : clamp(this.ovx * 0.0005, -0.04, 0.04);

    const pos = this.lowerSandGeo.getAttribute('position') as THREE.BufferAttribute;
    const arr = pos.array as Float32Array;
    const segs = VOL_SEGS;
    // 바닥(baseAy) → 외벽(ayRim) → 정점(ayPeak)은 ay가 감소하는 방향이므로 ySign > 0일 때 reverseWinding
    const reverseWinding = ySign > 0;

    let ringIdx = 0;
    const writeRing = (radius: number, ayPx: number, offX = 0, rippleAmp = 0) => {
      const y3 = ayPx * PX_TO_3D * ySign;
      for (let s = 0; s <= segs; s++) {
        const u = reverseWinding ? 1 - s / segs : s / segs;
        const a = u * TAU;
        const idx = ringIdx * (segs + 1) + s;
        const rip = rippleAmp > 0 ? Math.sin(a * 5 + ringIdx * 0.9) * rippleAmp : 0;
        const tiltY = Math.cos(a) * radius * sloshTilt;
        arr[idx * 3] = Math.cos(a) * radius + offX;
        arr[idx * 3 + 1] = y3 + (rip + tiltY) * ySign;
        arr[idx * 3 + 2] = Math.sin(a) * radius;
      }
      ringIdx++;
    };

    // 1) 바닥 중앙 닫힘
    writeRing(0.006, baseAy);

    // 2) 바닥 끝에서 유리 내벽을 타고 올라가는 외벽 링 (유리 내벽 밀착)
    for (let k = 0; k <= VOL_WALL_RINGS; k++) {
      const t = k / VOL_WALL_RINGS;
      const ay = baseAy + (ayRim - baseAy) * t;
      const r = Math.max(0.05, this.shape.halfWidth(ay) * PX_TO_3D - 0.015);
      writeRing(r, ay);
    }

    // 3) 32° 안식각 원뿔 표면 (유리 내벽 → 중앙 정점으로 솟아오름, 꼭대기는 자연스러운 규사 곡률)
    for (let k = 1; k <= VOL_SURF_RINGS; k++) {
      const t = k / VOL_SURF_RINGS; // 0(외벽) -> 1(정점)
      const r = Math.max(0.006, rRim * (1 - t));
      // 32° 직선 사면 + 꼭대기 미세 둥근 안식 정점
      const coneCurve = t < 0.85 ? t : 0.85 + 0.15 * Math.sin(((t - 0.85) / 0.15) * (Math.PI * 0.5));
      const ay = ayRim + (ayPeak - ayRim) * coneCurve;
      writeRing(r, ay, sloshX * t * t, (1 - t) * 0.005);
    }

    pos.needsUpdate = true;
    this.lowerSandGeo.computeVertexNormals();
    return ayPeak * PX_TO_3D;
  }

  prewarm(): void {
    this.ensureInit();
  }

  private ensureInit(): void {
    if (this.initialized) return;
    this.initialized = true;
    this.fillBulb(1);
  }

  private fillBulb(side: 1 | -1): void {
    const sys = this.sys;
    sys.clear();
    const rAvg = (GRAIN_R_MIN + GRAIN_R_MAX) / 2;
    const dx = rAvg * 2.02;
    const dy = rAvg * 1.78;
    let row = 0;
    for (let ay = GLASS_H - rAvg - 2; ay >= 8 && sys.count < GRAINS_PER_MINUTE; ay -= dy) {
      const hw = this.shape.halfWidth(ay) - rAvg - 1.2;
      const off = row % 2 ? dx / 2 : 0;
      for (let x = -hw + off; x <= hw && sys.count < GRAINS_PER_MINUTE; x += dx) {
        const g = randomGrain(1, GRAIN_R_MIN, GRAIN_R_MAX);
        sys.add(x + rand(-0.2, 0.2), ay * side, Math.min(g.r, rAvg * 1.08), g.c);
      }
      row++;
    }
    while (sys.count < GRAINS_PER_MINUTE) {
      const ay = rand(18, GLASS_H - 12);
      const hw = Math.max(4, this.shape.halfWidth(ay) - rAvg - 2);
      const g = randomGrain(1, GRAIN_R_MIN, GRAIN_R_MAX);
      sys.add(rand(-hw, hw), ay * side, Math.min(g.r, rAvg * 1.05), g.c);
    }
    this.setLocalGravity();
    for (let k = 0; k < 150; k++) sys.step(1 / 120);
  }

  private setLocalGravity(): void {
    const c = Math.cos(this.angle);
    const s = Math.sin(this.angle);
    this.sys.gx = GRAVITY * s;
    this.sys.gy = GRAVITY * c;
  }

  remaining(): number {
    if (this.phase === 'done') return 0;
    return Math.max(0, 60 - this.sandTime);
  }

  flip(): boolean {
    this.ensureInit();
    if (this.phase === 'flipping' || this.phase === 'running') return false;
    let mean = 0;
    for (let i = 0; i < this.sys.count; i++) mean += this.sys.y[i];
    this.upstream = mean >= 0 ? 1 : -1;
    for (let i = 0; i < this.sys.count; i++) this.sys.flags[i] &= ~FLAG_RELEASED;

    this.sandTime = 0;
    this.released = 0;
    this.passed = 0;
    this.lastPassed = 0;
    this.stall = 0;
    this.elapsed = 0;
    this.speedPath = [];
    this.flipFrom = this.angle;
    this.flipT = 0;
    this.crossedNeck.fill(0);
    this.flowBins.fill(0);
    this.flowBin = 0;
    this.flowSum = 0;
    this.neckFlowRate = 0;
    this.onFocusChange?.(0);
    for (let i = 0; i < this.sys.count; i++) {
      this.prevSignedY[i] = this.sys.y[i] * this.upstream;
    }
    this.sys.wake();

    if (this.reduced) {
      this.angle = this.flipFrom + Math.PI;
      this.normalizeAngle();
      this.setLocalGravity();
      this.setPhase('running');
    } else {
      this.setPhase('flipping');
    }
    return true;
  }

  private normalizeAngle(): void {
    this.angle = ((this.angle % TAU) + TAU) % TAU;
  }

  setSpeed(speed: 1 | 5): void {
    this.speed = speed;
    if (this.phase === 'running') this.noteSpeed();
  }

  private noteSpeed(): void {
    if (this.speedPath[this.speedPath.length - 1] !== this.speed) {
      this.speedPath.push(this.speed);
    }
  }

  private setPhase(p: HourglassPhase): void {
    this.phase = p;
    if (p === 'running') this.noteSpeed();
    this.onPhase?.(p);
  }

  private hourglassConstraint = (): void => {
    this.shape.constrain(this.sys, this.sys.wallFriction);
    this.shape.gate(this.sys, this.upstream);
  };

  private countPassedReduced(): void {
    let p = 0;
    const n = this.sys.count;
    const Y = this.sys.y;
    const R = this.sys.r;
    const down = -this.upstream;
    for (let i = 0; i < n; i++) {
      if (Y[i] * down > R[i] * PASS_DEPTH) {
        this.crossedNeck[i] = 1;
        p++;
      }
    }
    this.passed = p;
  }

  /** 순수 물리 목 통과 이력 집계 (이전 스텝 목 위 → 현재 스텝 목 아래) */
  private recordPhysicalPassages(): number {
    const n = this.sys.count;
    const Y = this.sys.y;
    const R = this.sys.r;
    const F = this.sys.flags;
    const up = this.upstream;
    let newlyPassed = 0;
    let totalPassed = 0;
    for (let i = 0; i < n; i++) {
      const curSigned = Y[i] * up;
      const threshold = -R[i] * PASS_DEPTH;
      if (this.crossedNeck[i] === 0) {
        if ((F[i] & FLAG_RELEASED) && this.prevSignedY[i] >= threshold && curSigned < threshold) {
          this.crossedNeck[i] = 1;
          newlyPassed++;
        }
      }
      this.prevSignedY[i] = curSigned;
      if (this.crossedNeck[i] === 1) totalPassed++;
    }
    this.passed = totalPassed;
    return newlyPassed;
  }

  step(dt: number): void {
    if (!this.visible) return;
    if (!this.initialized) this.ensureInit();
    const sys = this.sys;

    // 모션 줄이기(prefers-reduced-motion)에서는 idle·done 시 물리 입자를 100% 정지 고정하고,
    // running 중에만 단계 전환 방식으로 1,200알을 이동한다.
    if (this.reduced) {
      if (this.phase === 'flipping') {
        this.angle = this.flipFrom + Math.PI;
        this.normalizeAngle();
        this.setLocalGravity();
        this.setPhase('running');
        return;
      }
      if (this.phase !== 'running') return;
      this.elapsed += dt;
      this.sandTime = Math.min(60, this.sandTime + dt * this.speed);
      const target =
        this.sandTime >= 60
          ? GRAINS_PER_MINUTE
          : Math.min(GRAINS_PER_MINUTE, Math.floor(this.sandTime / SECONDS_PER_GRAIN));
      while (this.released < target) {
        const i = this.shape.nearestToGate(sys, this.upstream);
        if (i < 0) {
          this.released = target;
          break;
        }
        sys.flags[i] |= FLAG_RELEASED;
        sys.y[i] = -this.upstream * rand(14, GLASS_H - 12);
        const hw = Math.max(4, this.shape.halfWidth(Math.abs(sys.y[i])) - 4);
        sys.x[i] = rand(-hw * 0.7, hw * 0.7);
        sys.px[i] = sys.x[i];
        sys.py[i] = sys.y[i];
        this.released++;
      }
      this.countPassedReduced();
      if (this.sandTime >= 60 && this.passed >= GRAINS_PER_MINUTE) {
        this.setPhase('done');
        this.onComplete?.();
      }
      return;
    }

    if (this.phase === 'flipping') {
      this.flipT += dt / FLIP_DURATION;
      const t = Math.min(1, this.flipT);
      this.angle = this.flipFrom + Math.PI * easeInOutCubic(t);
      if (t >= 1) {
        this.angle = this.flipFrom + Math.PI;
        this.normalizeAngle();
        for (let i = 0; i < sys.count; i++) {
          this.prevSignedY[i] = sys.y[i] * this.upstream;
        }
        this.setPhase('running');
      }
      sys.wake();
    }

    this.setLocalGravity();
    if (this.speed === 5 && this.phase === 'running') {
      sys.gx *= 1.85;
      sys.gy *= 1.85;
    }

    // 미세한 포인터 흔들림 스프링 복원 (모래 물리 반응만, 채점 없음)
    const kSpring = 95;
    const cDamp = 11;
    const ax = -kSpring * this.ox - cDamp * this.ovx;
    const ay = -kSpring * this.oy - cDamp * this.ovy;
    this.ovx += ax * dt;
    this.ovy += ay * dt;
    this.ox += this.ovx * dt;
    this.oy += this.ovy * dt;
    if (Math.abs(ax) > 1 || Math.abs(ay) > 1) {
      const c = Math.cos(this.angle);
      const s = Math.sin(this.angle);
      sys.gx -= (ax * c + ay * s) * 0.75;
      sys.gy -= (-ax * s + ay * c) * 0.75;
    }

    // 게이트 제어: 0.05초(모래 시간)마다 1알 허가 → 1,200알 = 60.0초
    if (this.phase === 'running') {
      this.elapsed += dt;
      this.sandTime = Math.min(60, this.sandTime + dt * this.speed);
      const target =
        this.sandTime >= 60
          ? GRAINS_PER_MINUTE
          : Math.min(GRAINS_PER_MINUTE, Math.floor(this.sandTime / SECONDS_PER_GRAIN));
      while (this.released < target) {
        const i = this.shape.nearestToGate(sys, this.upstream);
        if (i < 0) {
          this.released = target;
          break;
        }
        sys.flags[i] |= FLAG_RELEASED;
        const kick = this.speed === 5 ? 195 : 88;
        sys.addVelocity(i, 0, -this.upstream * kick, dt);
        this.released++;
        this.flowActivity = Math.min(1, this.flowActivity + 0.06);
      }

      if (this.sandTime >= 60) {
        for (let i = 0; i < sys.count; i++) sys.flags[i] |= FLAG_RELEASED;
      }

      const neckZone = GLASS_NECK_HALF * 5.2;
      for (let i = 0; i < sys.count; i++) {
        if (this.crossedNeck[i] === 1) continue;
        const ayPos = sys.y[i] * this.upstream;
        if (ayPos > 0 && ayPos < neckZone) {
          if (Math.random() < 0.045) {
            sys.addVelocity(i, -sys.x[i] * 2.4 + rand(-20, 20), -this.upstream * 28, dt);
          }
        }
        if (this.sandTime >= 59.4 && ayPos > -sys.r[i] * PASS_DEPTH) {
          const boost = this.stall > 0.25 ? 240 : 75;
          const centerPull = clamp(-sys.x[i] * 5.2, -160, 160);
          sys.addVelocity(i, centerPull + rand(-12, 12), -this.upstream * boost, dt);
        }
      }
      sys.wake();
    }

    sys.step(dt);

    // 순수 물리 목 통과 1,200/1,200 집계
    if (this.phase === 'running') {
      const newlyPassed = this.recordPhysicalPassages();
      this.flowSum -= this.flowBins[this.flowBin];
      this.flowBins[this.flowBin] = newlyPassed;
      this.flowSum += newlyPassed;
      this.flowBin = (this.flowBin + 1) % this.flowBins.length;
      this.neckFlowRate = this.flowSum / (this.flowBins.length * dt);

      if (this.passed === this.lastPassed) {
        this.stall += dt;
      } else {
        this.stall = 0;
        this.lastPassed = this.passed;
      }
      if (this.passed >= GRAINS_PER_MINUTE) {
        this.neckFlowRate = 0;
        this.setPhase('done');
        this.onComplete?.();
      }
    } else {
      this.neckFlowRate *= 0.85;
    }

    this.flowActivity *= 0.95;
  }

  sync(_elapsed: number, frameDt: number, pointerNdcX: number, pointerNdcY: number): void {
    if (!this.initialized) this.ensureInit();

    if (this.reduced) {
      this.inspectYaw = 0;
      this.inspectPitch = 0.05;
      this.ox = 0;
      this.oy = 0;
      this.ovx = 0;
      this.ovy = 0;
    } else {
      const lerp = Math.min(1, frameDt * 5.5);
      const baseYaw = pointerNdcX * 0.1 + this.targetYaw;
      const basePitch = 0.06 + pointerNdcY * 0.05 + this.targetPitch;
      this.inspectYaw += (baseYaw - this.inspectYaw) * lerp;
      this.inspectPitch += (basePitch - this.inspectPitch) * lerp;
    }

    const flipArc = this.phase === 'flipping' ? Math.sin(Math.PI * clamp(this.flipT, 0, 1)) : 0;
    const liftY = this.reduced ? 0 : flipArc * 0.14;
    const flipTiltX = flipArc * 0.2;
    const flipTiltY = flipArc * 0.24;

    this.outerRig.position.set(this.ox * PX_TO_3D * 0.5, liftY - this.oy * PX_TO_3D * 0.5, flipArc * 0.15);
    this.outerRig.rotation.set(this.inspectPitch + flipTiltX, this.inspectYaw + flipTiltY, 0);
    this.spinner.rotation.z = -this.angle;

    const prog = this.phase === 'done' ? 1 : this.phase === 'running' ? clamp(this.sandTime / 60, 0, 1) : 0;
    const focusVal =
      this.phase === 'flipping'
        ? 0.45 + flipArc * 0.4
        : this.phase === 'running'
          ? 0.35 + prog * 0.3
          : this.phase === 'done'
            ? 0.45
            : 0;
    this.onFocusChange?.(focusVal);

    // 1) 하이브리드 3D 모래 볼륨 (상부 깔때기 와류 + 하부 32° 안식각 원뿔) 실시간 동기화
    let lowerConePeakDist = GLASS_H * PX_TO_3D;
    const downSide: 1 | -1 = this.upstream === 1 ? -1 : 1;
    if (this.phase === 'idle') {
      // 초기 대기: 하단 유리구(side = +1)에 묵직한 규사 모래가 고요히 안착
      this.upperSandMesh.visible = false;
      this.updateLowerConeVolume(1, 1.0, true);
    } else if (this.phase === 'flipping') {
      // 180° 회전 중: 전반부는 바닥 쪽으로, 후반부(중력이 목을 향함)는 목 쪽으로 자연스럽게 전환
      if (this.flipT < 0.52) {
        this.upperSandMesh.visible = false;
        this.updateLowerConeVolume(this.upstream, 1.0, true);
      } else {
        this.lowerSandMesh.visible = false;
        this.updateUpperVortexVolume(this.upstream, 1.0, 0.04);
      }
    } else if (this.phase === 'running') {
      const passFrac = clamp(this.passed / GRAINS_PER_MINUTE, 0, 1);
      const remFrac = 1 - passFrac;
      // 모래가 빠져나갈수록 상부 깔때기 와류가 자연스럽게 깊어짐
      const vortexStrength = clamp(passFrac * 4.5 + 0.12, 0.12, 1.0);
      this.updateUpperVortexVolume(this.upstream, remFrac, vortexStrength);
      lowerConePeakDist = this.updateLowerConeVolume(downSide, passFrac, false);
    } else {
      // done: 1,200/1,200 통과 완료 → 상부 완전히 비고 하부에 완벽한 32° 안식각 원뿔 완성!
      this.upperSandMesh.visible = false;
      this.updateLowerConeVolume(downSide, 1.0, false);
    }

    // 2) 실제 목 통과 유량에 연동된 가느다란 비발광 건조 모래 실줄기 (하부 원뿔 정점까지 정확히 연결)
    const flowNorm = clamp(this.neckFlowRate / (this.speed === 5 ? 95 : 22), 0, 1);
    const targetStreamOp = this.phase === 'running' && !this.reduced ? flowNorm * 0.52 : 0;
    this.streamMat.opacity += (targetStreamOp - this.streamMat.opacity) * Math.min(1, frameDt * 12);
    this.streamMesh.visible = this.streamMat.opacity > 0.008;
    if (this.streamMesh.visible) {
      const fullStreamH = GLASS_H * PX_TO_3D * 0.94;
      const curStreamH = clamp(lowerConePeakDist + 0.04, 0.15, fullStreamH);
      this.streamMesh.scale.set(1, curStreamH / fullStreamH, 1);
      this.streamMesh.position.y = -curStreamH * 0.5;
    }

    // 3) 1,200알 실시간 물리 규사 알갱이 InstancedMesh 동기화 (표면 굴러내림 & 목 낙하)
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

    for (let i = 0; i < n; i++) {
      const px = X[i];
      const py = Y[i];
      const r = R[i];
      const ay = Math.abs(py);
      const hw = Math.max(0.5, this.shape.halfWidth(ay) - r);
      const zAvailPx = Math.sqrt(Math.max(0, hw * hw - px * px));
      // 하이브리드 3D 모래 볼륨 표면을 따라 자연스럽게 어우러지도록 곱고 정밀한 규사 입도 적용
      const inNeckStream = ay < 42 && Math.abs(px) < 16;
      const wz = ZS[i] * zAvailPx * PX_TO_3D * (inNeckStream ? 0.52 : 0.85);
      const wx = px * PX_TO_3D;
      const wy = -py * PX_TO_3D;

      const s = r * PX_TO_3D * (inNeckStream ? 1.16 : 0.96);
      const tone = C[i] & 15;
      writeSandInstance(
        matArr,
        colArr,
        i,
        wx,
        wy,
        wz,
        s * 1.06,
        s * 0.94,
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
    if (!this.visible || this.reduced) return 0;
    if (this.phase === 'running') return clamp(0.24 + this.flowActivity * 0.45, 0, 0.8);
    if (this.phase === 'flipping') return 0.45;
    return 0;
  }

  onPointerDown(e: ActPointerEvent): boolean {
    this.downPos = { x: e.clientX, y: e.clientY };
    return false;
  }

  onPointerMove(e: ActPointerEvent): void {
    const now = performance.now();
    this.targetYaw = clamp(e.localX * 0.06, -0.16, 0.16);
    this.targetPitch = clamp(-e.localY * 0.04, -0.1, 0.1);

    // 포인터를 거세게 흔들면 모래가 미세하게 물리 반응만 함 (점수·감점 없음)
    if (this.lastPtr.t > 0 && this.phase === 'running' && !this.reduced) {
      const dt = Math.max(0.01, (now - this.lastPtr.t) / 1000);
      const vx = (e.clientX - this.lastPtr.x) / dt;
      const vy = (e.clientY - this.lastPtr.y) / dt;
      const spd = Math.hypot(vx, vy);
      if (spd > 720) {
        this.ovx += clamp(vx * 0.028, -60, 60);
        this.ovy += clamp(vy * 0.028, -60, 60);
        this.sys.wake();
      }
    }
    this.lastPtr = { x: e.clientX, y: e.clientY, t: now };
  }

  onPointerUp(e: ActPointerEvent): void {
    if (!this.downPos) return;
    const dist = Math.hypot(e.clientX - this.downPos.x, e.clientY - this.downPos.y);
    this.downPos = null;
    if (dist < 14 && (this.phase === 'idle' || this.phase === 'done')) {
      const hits = e.raycaster.intersectObjects(this.hitTargets, false);
      if (hits.length > 0 || (Math.abs(e.localX) < 1.9 && Math.abs(e.localY) < 2.6)) {
        this.flip();
      }
    }
  }

  onPointerLeave(): void {
    this.targetYaw = 0;
    this.targetPitch = 0;
    this.lastPtr.t = -1;
    this.downPos = null;
  }

  onKeyDown(e: KeyboardEvent): void {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      this.flip();
    }
  }

  onContextRestored(): void {
    this.shadowTex.needsUpdate = true;
    this.instanced.instanceMatrix.needsUpdate = true;
    if (this.instanced.instanceColor) this.instanced.instanceColor.needsUpdate = true;
  }

  drawDebug(dbg: DebugContext): void {
    const { ctx, project, rect, fps } = dbg;
    ctx.save();
    const toGlass = (px: number, py: number) => project(px * PX_TO_3D, -py * PX_TO_3D, 0, this.spinner);

    ctx.strokeStyle = 'rgba(128, 99, 68, 0.9)';
    ctx.lineWidth = 1.4;
    for (const side of [-1, 1]) {
      ctx.beginPath();
      for (let k = 0; k <= 40; k++) {
        const py = -GLASS_H + (2 * GLASS_H * k) / 40;
        const px = side * this.shape.halfWidth(Math.abs(py));
        const p = toGlass(px, py);
        if (k === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();
    }

    const gL = toGlass(-GLASS_NECK_HALF * 2.5, 0);
    const gR = toGlass(GLASS_NECK_HALF * 2.5, 0);
    ctx.strokeStyle = '#8B3E32';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(gL.x, gL.y);
    ctx.lineTo(gR.x, gR.y);
    ctx.stroke();

    const lines = [
      `ACT 04 · HOURGLASS NECK GATE PHYSICS`,
      `FPS: ${fps.toFixed(0)}  PHASE: ${this.phase.toUpperCase()} (${this.speed}x)`,
      `GATED: ${fmtCount(this.released)} / ${fmtCount(GRAINS_PER_MINUTE)}  PASSED: ${fmtCount(this.passed)} / ${fmtCount(GRAINS_PER_MINUTE)}`,
      `STEP: ${this.sys.lastStepMs.toFixed(2)}ms`,
    ];
    drawHudBox(ctx, Math.max(12, rect.left + 8), Math.max(66, rect.top + 8), lines);
    ctx.restore();
  }

  reset(): void {
    this.phase = 'idle';
    this.sandTime = 0;
    this.released = 0;
    this.passed = 0;
    this.lastPassed = 0;
    this.stall = 0;
    this.elapsed = 0;
    this.speedPath = [];
    this.angle = 0;
    this.upstream = 1;
    this.ox = this.oy = this.ovx = this.ovy = 0;
    this.targetYaw = this.targetPitch = 0;
    this.crossedNeck.fill(0);
    this.flowBins.fill(0);
    this.flowBin = 0;
    this.flowSum = 0;
    this.neckFlowRate = 0;
    this.onFocusChange?.(0);
    if (this.initialized) this.fillBulb(1);
    this.onPhase?.('idle');
  }

  dispose(): void {
    this.instanced.geometry.dispose();
    this.upperSandGeo.dispose();
    this.lowerSandGeo.dispose();
    this.streamMesh.geometry.dispose();
    this.streamMat.dispose();
    this.shadowTex.dispose();
    this.shadowMat.dispose();
    this.root.traverse((obj) => {
      if (
        obj instanceof THREE.Mesh &&
        obj !== this.instanced &&
        obj !== this.streamMesh &&
        obj !== this.upperSandMesh &&
        obj !== this.lowerSandMesh
      ) {
        obj.geometry.dispose();
      }
    });
  }
}
