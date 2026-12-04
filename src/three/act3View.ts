// 3막 3D 뷰 · 박물관 정밀 산화 황동·호두나무 아포세카리 천칭 저울 — "하루에 흘려보낸 시간의 무게."
// 3단 호두나무·황동 받침대(3개 수평 발판), 선반 가공 테이퍼드 황동 기둥·나이프 엣지 받침점·각도 눈금 호,
// 다이아몬드 단면 조각 황동 저울대, 이중벽 붕규산 유리 접시 & 3가닥 현수 막대,
// 왼쪽 선반 가공 흑석·황동 실험실 분동(10·15·20·30·45분 각인)과 오른쪽 하이브리드 3D 모래 원뿔 + 낙하 물리 입자.

import * as THREE from 'three';
import { GRAIN_R_MAX, GRAIN_R_MIN } from '../core/config';
import { clamp, rand, TAU } from '../core/util';
import { BalanceBeam } from '../physics/balance';
import { FLAG_COUNTED, FLAG_FADING, GrainSystem, randomGrain } from '../physics/grains';
import { makeSegment, setSegment, type Segment } from '../physics/segment';
import {
  buildLatheFromPairs,
  createDiamondBalanceBeam,
  createRodBetween,
  mergeNormalized,
  placeGeo,
} from './geometryUtils';
import { createContactShadow, createWeightBlockTexture, type MaterialLibrary } from './materials';
import { createSandInstancedMesh, writeSandInstance } from './sandMesh';
import { drawHudBox } from './act1View';
import type { ActView, DebugContext } from './types';

/** 내부 물리 해상도 상수 (UI에 알 환산 문구를 노출하지 않고 분 단위·시각적 분량으로 통일) */
export const SCALE_SECONDS_PER_GRAIN = 10;

export interface Preset {
  minutes: number;
  label: string;
}

export const PRESETS: Preset[] = [
  { minutes: 1, label: '1분' },
  { minutes: 15, label: '15분' },
  { minutes: 47, label: '47분' },
  { minutes: 134, label: '2시간 14분' },
];

export interface ValueDef {
  id: string;
  chip: string;
  short: string;
  obj: string;
  pledge: string;
  minutes: number;
}

export const VALUES: ValueDef[] = [
  {
    id: 'coffee',
    chip: '커피',
    short: '커피',
    obj: '따뜻한 커피 한 잔',
    pledge: '따뜻한 커피 한 잔은 화면 없이 마시기',
    minutes: 10,
  },
  {
    id: 'book',
    chip: '책 15쪽',
    short: '책 15쪽',
    obj: '책 15쪽',
    pledge: '오늘은 책 15쪽 읽고 잠들기',
    minutes: 20,
  },
  {
    id: 'walk',
    chip: '산책',
    short: '산책',
    obj: '동네 산책 한 바퀴',
    pledge: '저녁에는 동네 한 바퀴 걷기',
    minutes: 30,
  },
  {
    id: 'call',
    chip: '전화',
    short: '전화',
    obj: '안부 전화 한 통',
    pledge: '미뤄 둔 안부 전화 한 통 걸기',
    minutes: 15,
  },
  {
    id: 'focus',
    chip: '몰입',
    short: '몰입',
    obj: '깊은 몰입 한 번',
    pledge: '하루 한 번은 알림 끄고 깊이 몰입하기',
    minutes: 45,
  },
];

// 정규 물리 공간 (px)
const PHYS_W = 660;
const PHYS_H = 440;
const CX = PHYS_W / 2;
const CY = PHYS_H / 2;
const PX_TO_3D = 0.0108;

const PIVOT_Y = 122;
const HALF_ARM = 190;
const STRING_LEN = 112;
const BOWL_HW = 88;
const BOWL_DEPTH = 42;
const BASE_Y = 394;
const BOWL_SEGS = 14;

// 오른쪽 유리 접시 하이브리드 3D 모래 원뿔 해상도
const PAN_SAND_SEGS = 48;
const PAN_SAND_RINGS = 12;

interface WeightBlock3D {
  def: ValueDef;
  w: number;
  h: number;
  y: number;
  vy: number;
  xOff: number;
  tilt: number;
  rest: number;
  state: 'falling' | 'landed' | 'leaving';
  alpha: number;
  group: THREE.Group;
  bandMat: THREE.MeshStandardMaterial;
  tex: THREE.CanvasTexture;
}

export class Act3View implements ActView {
  readonly id = 3;
  readonly root = new THREE.Group();
  // 양쪽 유리 접시·황동 조임 나사·받침대까지 넉넉히 포함 → 1440×900 · 390×844 · 동적 리사이즈 0px 잘림 보장
  readonly boundsW = 7.05;
  readonly boundsH = 5.05;
  visible = false;
  reduced = false;

  readonly sys: GrainSystem;
  readonly beam = new BalanceBeam(SCALE_SECONDS_PER_GRAIN);

  private readonly mats: MaterialLibrary;
  private readonly rig = new THREE.Group();
  private readonly beamGroup = new THREE.Group();
  private readonly leftPanGroup = new THREE.Group();
  private readonly rightPanGroup = new THREE.Group();
  private readonly weightsGroup = new THREE.Group();
  private readonly spoutGroup = new THREE.Group();
  private readonly instanced: THREE.InstancedMesh;
  private readonly panSandGeo: THREE.BufferGeometry;
  private readonly panSandMesh: THREE.Mesh;
  private smoothPanFill = 0;
  private shadowTex!: THREE.CanvasTexture;
  private shadowMat!: THREE.MeshBasicMaterial;

  private readonly bowlLocal: { ax: number; ay: number; bx: number; by: number }[] = [];
  private readonly bowlSegs: Segment[] = [];
  private rightX = CX + HALF_ARM;
  private rightY = PIVOT_Y + STRING_LEN;
  private leftX = CX - HALF_ARM;
  private leftY = PIVOT_Y + STRING_LEN;

  private spoutX = CX + HALF_ARM;
  private pourAcc = 0;
  private readonly pourRate = 450;
  presetMinutes = 47;
  /** 단일 진실 공급원(SSOT) — UI aria-pressed 와 100% 동기화 */
  private readonly desiredIds = new Set<string>();
  private blocks: WeightBlock3D[] = [];
  private readonly spoutArmGroup = new THREE.Group();
  private spoutArmBar!: THREE.Mesh;
  private landingActivity = 0;
  private lastReported = '';
  private initialized = false;
  private yaw = 0;
  private pitch = 0.05;

  onChange: (() => void) | null = null;

  constructor(mats: MaterialLibrary, _mobile: boolean) {
    this.mats = mats;
    this.sys = new GrainSystem({ capacity: 1050, iterations: 3, maxSpeed: 600 });
    this.sys.massScaling = 0.35;
    this.sys.configureGrid(-20, -20, PHYS_W + 20, PHYS_H + 60, GRAIN_R_MAX);

    // 오른쪽 유리 접시 곡면 선분 초기화 (운동학 경계)
    for (let k = 0; k < BOWL_SEGS; k++) {
      const t0 = k / BOWL_SEGS;
      const t1 = (k + 1) / BOWL_SEGS;
      const a0 = Math.PI * (1 - t0);
      const a1 = Math.PI * (1 - t1);
      const ax = Math.cos(a0) * BOWL_HW;
      const ay = Math.sin(a0) * BOWL_DEPTH;
      const bx = Math.cos(a1) * BOWL_HW;
      const by = Math.sin(a1) * BOWL_DEPTH;
      this.bowlLocal.push({ ax, ay, bx, by });
      const seg = makeSegment(this.rightX + ax, this.rightY + ay, this.rightX + bx, this.rightY + by, {
        radius: 2.6,
        oneSided: true,
        depth: 26,
        tag: 'bowl',
      });
      this.bowlSegs.push(seg);
      this.sys.segments.push(seg);
    }
    for (const side of [-1, 1] as const) {
      const ax = side * BOWL_HW;
      const ay = side === -1 ? -14 : 0;
      const bx = side * BOWL_HW;
      const by = side === -1 ? 0 : -14;
      this.bowlLocal.push({ ax, ay, bx, by });
      const seg = makeSegment(this.rightX + ax, this.rightY + ay, this.rightX + bx, this.rightY + by, {
        radius: 2.4,
        oneSided: true,
        depth: 18,
        tag: 'bowlRim',
      });
      this.bowlSegs.push(seg);
      this.sys.segments.push(seg);
    }

    this.root.add(this.rig);

    this.buildColumnAndBase();
    this.buildBeam();
    this.buildPan(this.leftPanGroup);
    this.buildPan(this.rightPanGroup);

    // 오른쪽 유리 접시 내부 하이브리드 3D 모래 원뿔 볼륨
    const { geo, mesh } = this.createPanSandVolume();
    this.panSandGeo = geo;
    this.panSandMesh = mesh;
    this.rightPanGroup.add(mesh);

    this.leftPanGroup.add(this.weightsGroup);
    this.rig.add(this.leftPanGroup);
    this.rig.add(this.rightPanGroup);
    this.buildPourSpout();

    this.instanced = createSandInstancedMesh(mats.sand, this.sys.capacity);
    this.rig.add(this.instanced);

    this.updatePanCoords();
  }

  private pxTo3D(px: number): number {
    return (px - CX) * PX_TO_3D;
  }

  private pyTo3D(py: number): number {
    return -(py - CY) * PX_TO_3D;
  }

  /**
   * 3단 계단형 호두나무·황동 받침대(3개 황동 수평 발판) +
   * 선반 가공 테이퍼드 황동 중심 기둥 · 나이프 엣지 받침점 · 각도 눈금 호 · 피니얼.
   */
  private buildColumnAndBase(): void {
    const baseY3 = this.pyTo3D(BASE_Y);
    const pivotY3 = this.pyTo3D(PIVOT_Y);
    const colH = pivotY3 - baseY3;

    const walnutParts: THREE.BufferGeometry[] = [];
    const basaltParts: THREE.BufferGeometry[] = [];
    const brassParts: THREE.BufferGeometry[] = [];
    const brassDarkParts: THREE.BufferGeometry[] = [];

    // 1) 다단 계단형 원형 호두나무(Dark Walnut) 오지(Ogee) 받침대
    const walnutPlinth = buildLatheFromPairs(
      [
        [1.16, -0.25],
        [1.24, -0.22],
        [1.24, -0.155],
        [1.18, -0.135], // 1단 계단
        [1.12, -0.11],
        [1.10, -0.055], // 2단 곡면
        [1.02, -0.025],
        [0.98, 0.015],  // 3단 상면
        [0.72, 0.015],  // 중앙 흑석 인레이 홈
        [0.72, 0.002],
        [0.01, 0.002],
      ],
      64,
    );
    walnutParts.push(placeGeo(walnutPlinth, 0, baseY3, 0));

    // 중앙 연마 현무암 인레이 메달리온
    basaltParts.push(placeGeo(new THREE.CylinderGeometry(0.71, 0.72, 0.028, 56), 0, baseY3 + 0.008, 0));

    // 호두나무 받침대 둘레 황동 베젤 링 + 상단 인레이 림
    brassParts.push(
      placeGeo(new THREE.TorusGeometry(1.13, 0.02, 14, 64), 0, baseY3 - 0.128, 0, Math.PI / 2),
      placeGeo(new THREE.TorusGeometry(0.72, 0.014, 12, 56), 0, baseY3 + 0.02, 0, Math.PI / 2),
    );

    // 3개의 선반 가공 황동 수평 조절 발판 (Leveling Feet, 120° 배치)
    const footProfile: ReadonlyArray<readonly [number, number]> = [
      [0.125, -0.11],
      [0.138, -0.088],
      [0.085, -0.055],
      [0.115, -0.022],
      [0.145, 0.0],
    ];
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * TAU + Math.PI / 6;
      const fx = Math.cos(a) * 0.98;
      const fz = Math.sin(a) * 0.98;
      brassParts.push(placeGeo(buildLatheFromPairs(footProfile, 28), fx, baseY3 - 0.24, fz));
      brassDarkParts.push(placeGeo(new THREE.CylinderGeometry(0.12, 0.12, 0.016, 24), fx, baseY3 - 0.355, fz));
    }

    // 2) 선반 가공 테이퍼드 황동 중심 기둥 (기저 칼라 → 마디 링 → 테이퍼 샤프트 → 상단 캐피털)
    const colProfile: ReadonlyArray<readonly [number, number]> = [
      [0.52, 0.02],
      [0.49, 0.055],
      [0.39, 0.095],
      [0.32, 0.145],
      [0.24, 0.21],
      [0.195, 0.255],
      [0.225, 0.285], // 하단 마디 비드
      [0.165, 0.325],
      [0.145, colH * 0.38],
      [0.172, colH * 0.41], // 중간 장식 마디 링
      [0.135, colH * 0.44],
      [0.112, colH * 0.72],
      [0.138, colH * 0.75], // 상단 칼라 비드
      [0.098, colH * 0.79],
      [0.092, colH * 0.9],
      [0.145, colH * 0.95], // 받침점 요크 하부 플레어
      [0.132, colH * 0.99],
    ];
    brassParts.push(placeGeo(buildLatheFromPairs(colProfile, 64), 0, baseY3, 0));

    // 기둥 강조용 어두운 산화 황동 링 홈
    for (const frac of [0.11, 0.41, 0.75]) {
      const r = frac < 0.2 ? 0.232 : frac < 0.5 ? 0.174 : 0.14;
      brassDarkParts.push(placeGeo(new THREE.TorusGeometry(r, 0.012, 10, 40), 0, baseY3 + colH * frac, 0, Math.PI / 2));
    }

    // 3) 중앙 나이프 엣지 받침점 요크(Knife-Edge Stirrup) + 상단 피니얼 장식
    for (const sz of [-0.095, 0.095]) {
      // 전·후방 받침점 측벽(치크)
      brassDarkParts.push(placeGeo(new THREE.BoxGeometry(0.16, 0.26, 0.036), 0, pivotY3 + 0.05, sz));
      brassParts.push(placeGeo(new THREE.CylinderGeometry(0.08, 0.08, 0.038, 24), 0, pivotY3 + 0.18, sz, Math.PI / 2));
    }
    // 상단 연결 브리지 + 선반 가공 클래식 피니얼 첨탑
    brassDarkParts.push(placeGeo(new THREE.BoxGeometry(0.12, 0.045, 0.22), 0, pivotY3 + 0.26, 0));
    const finial = buildLatheFromPairs(
      [
        [0.082, 0.0],
        [0.096, 0.025],
        [0.052, 0.055],
        [0.072, 0.11],
        [0.045, 0.18],
        [0.018, 0.26],
        [0.004, 0.3],
      ],
      32,
    );
    brassParts.push(placeGeo(finial, 0, pivotY3 + 0.28, 0));

    // 4) 정밀 각도 눈금 황동 호(Engraved Degree Arc) + 하부 지지 스트럿
    const arcR = 0.62;
    const arcGeo = new THREE.TorusGeometry(arcR, 0.018, 12, 56, Math.PI * 0.56);
    arcGeo.scale(1, 1, 0.55); // 납작한 아치 눈금판 단면
    brassParts.push(placeGeo(arcGeo, 0, pivotY3, -0.068, 0, 0, Math.PI * 0.22));

    const innerArc = new THREE.TorusGeometry(arcR - 0.045, 0.008, 10, 48, Math.PI * 0.54);
    brassDarkParts.push(placeGeo(innerArc, 0, pivotY3, -0.068, 0, 0, Math.PI * 0.23));

    // 눈금 호 양끝을 중앙 기둥에 연결하는 얇은 황동 지지대
    for (const side of [-1, 1]) {
      const aEnd = Math.PI * 0.5 + side * Math.PI * 0.26;
      const pArc = new THREE.Vector3(Math.cos(aEnd) * (arcR - 0.02), pivotY3 + Math.sin(aEnd) * (arcR - 0.02), -0.068);
      const pHub = new THREE.Vector3(side * 0.07, pivotY3 + 0.2, -0.068);
      brassDarkParts.push(createRodBetween(pHub, pArc, 0.011, 0.011, 10));
    }

    // 15개 정밀 각도 눈금 틱 (InstancedMesh 1회 드로우콜)
    const dialTickGeo = new THREE.BoxGeometry(0.012, 0.052, 0.014);
    const dialTicks = new THREE.InstancedMesh(dialTickGeo, this.mats.brassDark, 15);
    const tmp = new THREE.Object3D();
    for (let k = 0; k < 15; k++) {
      const a = Math.PI * 0.24 + (k / 14) * Math.PI * 0.52;
      const isCenter = k === 7;
      const isMajor = isCenter || k === 0 || k === 14 || k === 3 || k === 11;
      tmp.position.set(Math.cos(a) * (arcR - 0.012), pivotY3 + Math.sin(a) * (arcR - 0.012), -0.062);
      tmp.rotation.set(0, 0, a - Math.PI / 2);
      tmp.scale.set(isCenter ? 1.55 : isMajor ? 1.2 : 0.85, isCenter ? 1.7 : isMajor ? 1.35 : 0.9, 1);
      tmp.updateMatrix();
      dialTicks.setMatrixAt(k, tmp.matrix);
    }
    dialTicks.instanceMatrix.needsUpdate = true;
    this.rig.add(dialTicks);

    // 동일 재질 파츠 병합 → 정적 기둥·받침대 전체를 단 4회 드로우콜로 렌더!
    this.rig.add(new THREE.Mesh(mergeNormalized(walnutParts), this.mats.walnut));
    this.rig.add(new THREE.Mesh(mergeNormalized(basaltParts), this.mats.basaltInlay));
    this.rig.add(new THREE.Mesh(mergeNormalized(brassParts), this.mats.brass));
    this.rig.add(new THREE.Mesh(mergeNormalized(brassDarkParts), this.mats.brassDark));

    // 좌대 아래 작업대 접촉 그림자
    const shadow = createContactShadow(2.35, 1.48, 0.3, false);
    shadow.mesh.position.set(0.08, baseY3 - 0.365, 0.04);
    this.shadowTex = shadow.texture;
    this.shadowMat = shadow.material;
    this.rig.add(shadow.mesh);
  }

  /**
   * 다이아몬드 단면 조각 황동 저울대(Balance Beam) + 양끝 고리 요크 & 널링 미세 균형 나사 +
   * 흔들리는 정밀 포인터 바늘.
   */
  private buildBeam(): void {
    const pivotY3 = this.pyTo3D(PIVOT_Y);
    const armLen = HALF_ARM * PX_TO_3D;
    this.beamGroup.position.set(0, pivotY3, 0);

    const brassParts: THREE.BufferGeometry[] = [];
    const brassDarkParts: THREE.BufferGeometry[] = [];
    const knurlParts: THREE.BufferGeometry[] = [];

    // 1) 다이아몬드 단면 테이퍼드 조각 황동 빔 본체
    brassParts.push(createDiamondBalanceBeam(armLen));

    // 중앙 나이프 엣지 허브 칼라 & 장식 링
    brassParts.push(
      placeGeo(new THREE.CylinderGeometry(0.112, 0.112, 0.145, 32), 0, 0.015, 0, Math.PI / 2),
      placeGeo(new THREE.TorusGeometry(0.114, 0.016, 12, 32), 0, 0.015, 0.072),
      placeGeo(new THREE.TorusGeometry(0.114, 0.016, 12, 32), 0, 0.015, -0.072),
    );
    brassDarkParts.push(placeGeo(new THREE.CylinderGeometry(0.052, 0.052, 0.21, 20), 0, 0.015, 0, Math.PI / 2));

    // 2) 양끝 스완넥 칼라 · 고리형 요크(Yoke) · 정밀 균형 조절 널링 나사
    for (const side of [-1, 1]) {
      const tipX = side * armLen;
      brassParts.push(
        placeGeo(new THREE.CylinderGeometry(0.046, 0.046, 0.08, 24), tipX, 0.0, 0, 0, 0, Math.PI / 2),
        placeGeo(new THREE.TorusGeometry(0.056, 0.016, 12, 28), tipX, -0.046, 0),
      );
      brassDarkParts.push(
        placeGeo(new THREE.CylinderGeometry(0.016, 0.016, 0.12, 12), tipX + side * 0.06, 0.0, 0, 0, 0, Math.PI / 2),
      );
      knurlParts.push(
        placeGeo(new THREE.CylinderGeometry(0.036, 0.036, 0.042, 24), tipX + side * 0.11, 0.0, 0, 0, 0, Math.PI / 2),
      );
    }

    // 3) 정밀 다이아몬드 포인터 바늘 + 하부 카운터웨이트
    brassDarkParts.push(
      placeGeo(new THREE.ConeGeometry(0.022, 0.56, 4), 0, 0.31, -0.032),
      placeGeo(new THREE.ConeGeometry(0.022, 0.14, 4), 0, -0.04, -0.032, Math.PI),
    );

    this.beamGroup.add(new THREE.Mesh(mergeNormalized(brassParts), this.mats.brass));
    this.beamGroup.add(new THREE.Mesh(mergeNormalized(brassDarkParts), this.mats.brassDark));
    this.beamGroup.add(new THREE.Mesh(mergeNormalized(knurlParts), this.mats.brassKnurled));
    this.rig.add(this.beamGroup);
  }

  /**
   * 이중벽 붕규산 유리 접시 + 계단형 황동 림 링 + 3가닥 정밀 현수 막대 + 상단 고리.
   */
  private buildPan(group: THREE.Group): void {
    const bowlR = BOWL_HW * PX_TO_3D;
    const bowlD = BOWL_DEPTH * PX_TO_3D;
    const strLen = STRING_LEN * PX_TO_3D;

    // 1) 이중벽 붕규산 유리 접시 (64분할 부드러운 곡면 + 롤드 립)
    const outerPts: THREE.Vector2[] = [];
    const steps = 26;
    for (let k = 0; k <= steps; k++) {
      const a = (Math.PI / 2) * (k / steps);
      const r = Math.sin(a) * bowlR;
      const y = -Math.cos(a) * bowlD;
      outerPts.push(new THREE.Vector2(Math.max(0.004, r), y));
    }
    // 유리 접시 상단 미세 롤드 림
    outerPts.push(new THREE.Vector2(bowlR + 0.02, 0.015));
    const outerGeo = new THREE.LatheGeometry(outerPts, 64);

    const innerPts = outerPts.slice(0, outerPts.length - 1).map(
      (p) => new THREE.Vector2(Math.max(0.003, p.x * 0.962), p.y + 0.024),
    );
    const innerGeo = new THREE.LatheGeometry(innerPts, 64);

    const glassOuter = new THREE.Mesh(outerGeo, this.mats.glass);
    glassOuter.renderOrder = 3;
    group.add(glassOuter);

    const glassInner = new THREE.Mesh(innerGeo, this.mats.glassInner);
    glassInner.renderOrder = 2;
    group.add(glassInner);

    const glassEdge = new THREE.Mesh(outerGeo, this.mats.glassEdge);
    glassEdge.scale.set(1.004, 1.002, 1.004);
    glassEdge.renderOrder = 4;
    group.add(glassEdge);

    // 2) 황동 림 베젤 링 · 바닥 메달리온 · 3가닥 현수 막대 & 턴버클 · 상단 현수 고리 (mergeGeometries 병합)
    const brassParts: THREE.BufferGeometry[] = [];
    const brassDarkParts: THREE.BufferGeometry[] = [];

    // 상단 계단형 브러시드 황동 림 링
    const rimProfile: ReadonlyArray<readonly [number, number]> = [
      [bowlR - 0.015, -0.022],
      [bowlR + 0.028, -0.022],
      [bowlR + 0.036, 0.0],
      [bowlR + 0.028, 0.026],
      [bowlR - 0.012, 0.026],
    ];
    brassParts.push(buildLatheFromPairs(rimProfile, 64));

    // 접시 바닥 선반 가공 황동 받침 메달리온 + 피니얼 꼭지
    const bottomCap = buildLatheFromPairs(
      [
        [0.004, -bowlD - 0.085],
        [0.036, -bowlD - 0.062],
        [0.058, -bowlD - 0.035],
        [0.165, -bowlD - 0.025],
        [0.195, -bowlD + 0.004],
      ],
      36,
    );
    brassDarkParts.push(bottomCap);

    // 3가닥 정밀 현수 막대 + 중간 장식 비드 + 림 아일릿 고리
    const rodTop = new THREE.Vector3(0, strLen - 0.04, 0);
    for (let k = 0; k < 3; k++) {
      const ang = (k / 3) * TAU + Math.PI / 6;
      const rx = Math.cos(ang) * (bowlR + 0.01);
      const rz = Math.sin(ang) * (bowlR + 0.01);
      const rodBot = new THREE.Vector3(rx, 0.026, rz);
      brassDarkParts.push(createRodBetween(rodBot, rodTop, 0.011, 0.011, 10));

      // 림 아일릿 & 중간 장식 턴버클 비드
      brassParts.push(placeGeo(new THREE.TorusGeometry(0.026, 0.009, 8, 16), rx, 0.032, rz, 0, -ang));
      const mid = new THREE.Vector3().lerpVectors(rodBot, rodTop, 0.52);
      brassParts.push(placeGeo(new THREE.SphereGeometry(0.02, 12, 10), mid.x, mid.y, mid.z));
    }

    // 상단 현수 결합 허브 + 걸이 고리
    brassParts.push(
      placeGeo(new THREE.CylinderGeometry(0.036, 0.046, 0.065, 20), 0, strLen - 0.035, 0),
      placeGeo(new THREE.TorusGeometry(0.042, 0.013, 10, 24), 0, strLen + 0.025, 0),
    );

    group.add(new THREE.Mesh(mergeNormalized(brassParts), this.mats.brass));
    group.add(new THREE.Mesh(mergeNormalized(brassDarkParts), this.mats.brassDark));
  }

  /** 오른쪽 유리 접시 안에 채워지는 하이브리드 3D 규사 원뿔 볼륨 생성 */
  private createPanSandVolume(): { geo: THREE.BufferGeometry; mesh: THREE.Mesh } {
    const segs = PAN_SAND_SEGS;
    // 하단 곡면(PAN_SAND_RINGS+1) + 상단 32° 원뿔(PAN_SAND_RINGS)
    const totalRings = PAN_SAND_RINGS + 1 + PAN_SAND_RINGS;
    const vertCount = totalRings * (segs + 1);
    const positions = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const indices: number[] = [];

    for (let r = 0; r < totalRings; r++) {
      const v = r / (totalRings - 1);
      for (let s = 0; s <= segs; s++) {
        const u = s / segs;
        const idx = r * (segs + 1) + s;
        uvs[idx * 2] = u * 2.5;
        uvs[idx * 2 + 1] = v * 2.0;
      }
    }
    for (let r = 0; r < totalRings - 1; r++) {
      for (let s = 0; s < segs; s++) {
        const a = r * (segs + 1) + s;
        const b = a + 1;
        const c = a + (segs + 1);
        const d = c + 1;
        // 외향 법선(T_r × T_s) 보장: 유리 접시 하부 곡면과 상단 32° 원뿔 모두 바깥을 향함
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

  /** 오른쪽 접시 모래 알 수(grainsInPan)에 연동해 32° 안식각 3D 모래 원뿔 볼륨을 갱신한다 */
  private updatePanSandVolume(frameDt: number): void {
    const inPan = this.grainsInPan();
    // 1분(6알)부터 2시간 14분(804알)까지 자연스러운 체적 곡선(거듭제곱 0.42로 15분·47분·134분 차이가 분명함)
    const targetFill = inPan > 1 ? clamp(Math.pow(inPan / 760, 0.42), 0.14, 1.0) : 0;
    const k = Math.min(1, frameDt * 10);
    this.smoothPanFill += (targetFill - this.smoothPanFill) * k;

    if (this.smoothPanFill < 0.025) {
      this.panSandMesh.visible = false;
      return;
    }
    this.panSandMesh.visible = true;

    const bowlR = BOWL_HW * PX_TO_3D * 0.94;
    const bowlD = BOWL_DEPTH * PX_TO_3D;
    // 현재 충전량에 따른 외곽 접시 접촉각 (0..PI/2)
    const maxAngle = clamp(0.45 + this.smoothPanFill * (Math.PI * 0.5 - 0.5), 0.42, Math.PI * 0.5 - 0.04);
    const rimR = Math.sin(maxAngle) * bowlR;
    const rimY = -Math.cos(maxAngle) * bowlD + 0.03;
    // 32° 안식각 원뿔 정점 높이
    const coneH = rimR * Math.tan((32 * Math.PI) / 180) * (0.55 + 0.45 * this.smoothPanFill);
    const peakY = rimY + coneH;

    const pos = this.panSandGeo.getAttribute('position') as THREE.BufferAttribute;
    const arr = pos.array as Float32Array;
    const segs = PAN_SAND_SEGS;

    let ringIdx = 0;
    const writeRing = (radius: number, y: number, rippleAmp = 0) => {
      for (let s = 0; s <= segs; s++) {
        const a = (s / segs) * TAU;
        const idx = ringIdx * (segs + 1) + s;
        const rip = rippleAmp > 0 ? Math.sin(a * 5 + ringIdx * 1.1) * rippleAmp : 0;
        arr[idx * 3] = Math.cos(a) * radius;
        arr[idx * 3 + 1] = y + rip;
        arr[idx * 3 + 2] = Math.sin(a) * radius;
      }
      ringIdx++;
    };

    // 1) 유리 접시 안쪽 곡면을 따라 밀착되는 하부 껍질
    for (let r = 0; r <= PAN_SAND_RINGS; r++) {
      const a = (r / PAN_SAND_RINGS) * maxAngle;
      const rad = Math.max(0.004, Math.sin(a) * bowlR);
      const y = -Math.cos(a) * bowlD + 0.03;
      writeRing(rad, y);
    }

    // 2) 상단 32° 안식각 원뿔 표면 (외곽 → 정점으로 수렴, 미세하게 둥근 꼭대기)
    for (let r = 1; r <= PAN_SAND_RINGS; r++) {
      const t = r / PAN_SAND_RINGS; // 0(rim) -> 1(peak)
      const rad = Math.max(0.004, rimR * (1 - t));
      // 부드러운 원뿔 정점 곡률
      const y = rimY + (peakY - rimY) * Math.pow(t, 0.88);
      writeRing(rad, y, (1 - t) * 0.006);
    }

    pos.needsUpdate = true;
    this.panSandGeo.computeVertexNormals();
  }

  private buildPourSpout(): void {
    const spoutY3 = this.pyTo3D(34);
    const pivotY3 = this.pyTo3D(PIVOT_Y);
    const spoutX3 = this.pxTo3D(this.spoutX);

    const postH = spoutY3 - (pivotY3 + 0.34);
    const rearPost = new THREE.Mesh(
      new THREE.CylinderGeometry(0.022, 0.026, Math.max(0.2, postH + 0.14), 16),
      this.mats.brassDark,
    );
    rearPost.position.set(0, pivotY3 + 0.34 + postH * 0.5, -0.18);
    this.spoutArmGroup.add(rearPost);

    const elbow = new THREE.Mesh(new THREE.SphereGeometry(0.038, 16, 12), this.mats.brass);
    elbow.position.set(0, spoutY3 + 0.1, -0.18);
    this.spoutArmGroup.add(elbow);

    this.spoutArmBar = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 1, 14), this.mats.brass);
    this.spoutArmBar.rotation.z = Math.PI / 2;
    this.spoutArmBar.position.set(spoutX3 * 0.5, spoutY3 + 0.1, -0.18);
    this.spoutArmBar.scale.set(1, Math.max(0.2, Math.abs(spoutX3)), 1);
    this.spoutArmGroup.add(this.spoutArmBar);

    this.rig.add(this.spoutArmGroup);

    // 선반 가공 소형 황동 투입 노즐 + 널링 링
    this.spoutGroup.position.set(spoutX3, spoutY3, 0);
    const nozzleGeo = buildLatheFromPairs(
      [
        [0.046, -0.14],
        [0.068, -0.13],
        [0.064, -0.105],
        [0.115, 0.02],
        [0.148, 0.065],
        [0.148, 0.11],
        [0.165, 0.13],
        [0.165, 0.16],
        [0.095, 0.16],
      ],
      40,
    );
    const spoutBrassParts = [
      nozzleGeo,
      placeGeo(new THREE.CylinderGeometry(0.018, 0.018, 0.2, 12), 0, 0.1, -0.1, Math.PI / 2),
    ];
    this.spoutGroup.add(new THREE.Mesh(mergeNormalized(spoutBrassParts), this.mats.brass));
    this.spoutGroup.add(
      new THREE.Mesh(
        placeGeo(new THREE.CylinderGeometry(0.156, 0.156, 0.048, 36), 0, 0.088, 0),
        this.mats.brassKnurled,
      ),
    );
    this.rig.add(this.spoutGroup);
  }

  targetGrains(): number {
    return Math.round((this.presetMinutes * 60) / SCALE_SECONDS_PER_GRAIN);
  }

  leftMinutes(): number {
    let m = 0;
    for (const v of VALUES) if (this.desiredIds.has(v.id)) m += v.minutes;
    return m;
  }

  selectedIds(): string[] {
    return VALUES.filter((v) => this.desiredIds.has(v.id)).map((v) => v.id);
  }

  grainsInPan(): number {
    let n = 0;
    for (let i = 0; i < this.sys.count; i++) {
      const f = this.sys.flags[i];
      if ((f & FLAG_COUNTED) && !(f & FLAG_FADING)) n++;
    }
    return n;
  }

  setPreset(minutes: number): void {
    this.presetMinutes = minutes;
    const target = this.targetGrains();
    let active = 0;
    for (let i = 0; i < this.sys.count; i++) {
      if (!(this.sys.flags[i] & FLAG_FADING)) active++;
    }
    if (active > target) {
      let excess = active - target;
      for (let i = this.sys.count - 1; i >= 0 && excess > 0; i--) {
        if (!(this.sys.flags[i] & FLAG_FADING)) {
          this.sys.flags[i] |= FLAG_FADING;
          this.sys.aux[i] = 1;
          excess--;
        }
      }
    }
    if (this.reduced) {
      this.instantSettle();
    }
    this.sys.wake();
    this.notifyIfChanged(true);
  }

  /**
   * 실험실 분동 스타일의 선반 가공 원통형 흑석·황동 분동(Calibrated Weight)을 생성해 왼쪽 접시에 올린다.
   */
  toggleValue(id: string, on: boolean): void {
    if (on) {
      this.desiredIds.add(id);
      const active = this.blocks.find((b) => b.def.id === id && b.state !== 'leaving');
      if (active) {
        this.notifyIfChanged(true);
        return;
      }
      const def = VALUES.find((v) => v.id === id);
      if (!def) return;
      const w = clamp(96 + def.minutes * 1.0, 104, 144);
      const h = clamp(28 + def.minutes * 0.28, 32, 42);
      const tex = createWeightBlockTexture(def.short, def.minutes);
      const bandMat = new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.78,
        metalness: 0.06,
        transparent: true,
        opacity: 1,
        envMap: this.mats.envMap,
        envMapIntensity: 0.42,
      });

      const rTop = (w * 0.5) * PX_TO_3D * 0.86;
      const rBot = rTop * 1.05;
      const h3 = h * PX_TO_3D;
      const bodyH = h3 * 0.76;
      const group = new THREE.Group();

      // 1) 원통형 연마 흑석 분동 몸체 (측면에 정면 각인 띠 랩핑: rotY = Math.PI 로 u=0.5 정면 정렬!)
      const bandGeo = new THREE.CylinderGeometry(rTop, rBot, bodyH, 32, 1, true);
      bandGeo.rotateY(Math.PI);
      const bandMesh = new THREE.Mesh(bandGeo, bandMat);
      bandMesh.position.y = -h3 * 0.06;
      group.add(bandMesh);

      // 상·하단 흑석 마감 캡
      const capGeo = new THREE.CylinderGeometry(rTop * 0.99, rBot * 0.99, bodyH * 0.98, 32);
      const capMesh = new THREE.Mesh(capGeo, this.mats.basalt);
      capMesh.position.y = -h3 * 0.06;
      group.add(capMesh);

      // 2) 선반 가공 브러시드 황동 하단 베이스 링 + 상단 계단형 숄더 칼라 + 실험실 분동 손잡이 노브
      const topY = bodyH * 0.5 - h3 * 0.06;
      const botY = -bodyH * 0.5 - h3 * 0.06;
      const brassWeightParts: THREE.BufferGeometry[] = [
        // 하단 황동 베이스 림
        placeGeo(
          buildLatheFromPairs(
            [
              [rBot * 0.96, -0.028],
              [rBot * 1.03, -0.02],
              [rBot * 1.03, 0.008],
              [rBot * 0.98, 0.015],
            ],
            36,
          ),
          0,
          botY,
          0,
        ),
        // 상단 계단형 황동 숄더 + 클래식 분동 손잡이 노브(Lifting Knob)
        placeGeo(
          buildLatheFromPairs(
            [
              [rTop * 1.02, -0.008],
              [rTop * 1.02, 0.018],
              [rTop * 0.92, 0.036],
              [rTop * 0.72, 0.042],
              [rTop * 0.24, 0.048],
              [rTop * 0.14, 0.072], // 노브 잘록한 목
              [rTop * 0.28, 0.105], // 둥근 손잡이 헤드
              [rTop * 0.27, 0.128],
              [rTop * 0.16, 0.146],
              [0.005, 0.152],
            ],
            36,
          ),
          0,
          topY,
          0,
        ),
      ];
      group.add(new THREE.Mesh(mergeNormalized(brassWeightParts), this.mats.brass));

      this.weightsGroup.add(group);

      const block: WeightBlock3D = {
        def,
        w,
        h,
        y: -66,
        vy: 0,
        xOff: rand(-4, 4),
        tilt: rand(-0.014, 0.014),
        rest: 0,
        state: 'falling',
        alpha: 1,
        group,
        bandMat,
        tex,
      };
      this.blocks.push(block);
      this.recomputeBlockStack();
      if (this.reduced) {
        block.y = block.rest;
        block.state = 'landed';
        this.instantSettle();
      }
    } else {
      this.desiredIds.delete(id);
      for (const b of this.blocks) {
        if (b.def.id === id) b.state = 'leaving';
      }
      this.recomputeBlockStack();
      if (this.reduced) {
        for (const b of [...this.blocks]) {
          if (b.def.id === id) this.removeBlock(b);
        }
        this.instantSettle();
      }
    }
    this.notifyIfChanged(true);
  }

  private removeBlock(b: WeightBlock3D): void {
    this.weightsGroup.remove(b.group);
    b.tex.dispose();
    b.bandMat.dispose();
    b.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) obj.geometry.dispose();
    });
    const idx = this.blocks.indexOf(b);
    if (idx >= 0) this.blocks.splice(idx, 1);
  }

  private recomputeBlockStack(): void {
    let yCursor = BOWL_DEPTH - 8;
    for (const b of this.blocks) {
      if (b.state === 'leaving') continue;
      yCursor -= b.h;
      b.rest = yCursor;
      if (b.state === 'landed' && b.y < b.rest - 1) b.state = 'falling';
    }
  }

  refreshTextures(): void {
    for (const b of this.blocks) {
      const next = createWeightBlockTexture(b.def.short, b.def.minutes);
      b.bandMat.map = next;
      b.bandMat.needsUpdate = true;
      b.tex.dispose();
      b.tex = next;
    }
  }

  prewarm(): void {
    if (this.initialized) return;
    this.initialized = true;
    const target = this.targetGrains();
    this.beam.massRight = target;
    this.beam.massLeft = 0;
    this.beam.settleTo(this.beam.equilibrium());
    this.updatePanCoords();
    for (let k = 0; k < target; k++) {
      const t = k / Math.max(1, target);
      const x = this.rightX + rand(-BOWL_HW * 0.56, BOWL_HW * 0.56);
      const y = this.rightY + BOWL_DEPTH * 0.42 - t * 44;
      const g = randomGrain(1, GRAIN_R_MIN, GRAIN_R_MAX);
      const idx = this.sys.add(x, y, g.r, g.c);
      if (idx >= 0) this.sys.flags[idx] |= FLAG_COUNTED;
    }
    for (let s = 0; s < 120; s++) this.sys.step(1 / 120);
    this.smoothPanFill = clamp(Math.pow(target / 760, 0.42), 0.14, 1.0);
    this.notifyIfChanged(true);
  }

  private instantSettle(): void {
    const target = this.targetGrains();
    this.sys.clear();
    this.beam.massRight = target;
    this.beam.massLeft = (this.leftMinutes() * 60) / SCALE_SECONDS_PER_GRAIN;
    this.beam.settleTo(this.beam.equilibrium());
    this.updatePanCoords();
    for (let k = 0; k < target; k++) {
      const x = this.rightX + rand(-BOWL_HW * 0.6, BOWL_HW * 0.6);
      const y = this.rightY + BOWL_DEPTH * 0.3 - rand(0, 48);
      const g = randomGrain(1, GRAIN_R_MIN, GRAIN_R_MAX);
      const idx = this.sys.add(x, y, g.r, g.c);
      if (idx >= 0) this.sys.flags[idx] |= FLAG_COUNTED;
    }
    this.sys.relax(24, 1 / 120);
  }

  private updatePanCoords(): void {
    const c = Math.cos(this.beam.theta);
    const s = Math.sin(this.beam.theta);
    const nextRX = CX + HALF_ARM * c;
    const nextRY = PIVOT_Y + HALF_ARM * s + STRING_LEN;
    const nextLX = CX - HALF_ARM * c;
    const nextLY = PIVOT_Y - HALF_ARM * s + STRING_LEN;

    const drx = nextRX - this.rightX;
    const dry = nextRY - this.rightY;
    this.rightX = nextRX;
    this.rightY = nextRY;
    this.leftX = nextLX;
    this.leftY = nextLY;
    this.spoutX = nextRX;
    const spoutX3 = this.pxTo3D(this.spoutX);
    this.spoutGroup.position.x = spoutX3;
    if (this.spoutArmBar) {
      this.spoutArmBar.position.x = spoutX3 * 0.5;
      this.spoutArmBar.scale.y = Math.max(0.2, Math.abs(spoutX3));
    }

    for (let k = 0; k < this.bowlLocal.length; k++) {
      const loc = this.bowlLocal[k];
      const seg = this.bowlSegs[k];
      setSegment(seg, this.rightX + loc.ax, this.rightY + loc.ay, this.rightX + loc.bx, this.rightY + loc.by);
      seg.mx = drx;
      seg.my = dry;
    }

    if (Math.abs(drx) > 1e-4 || Math.abs(dry) > 1e-4) {
      for (let i = 0; i < this.sys.count; i++) {
        if (this.sys.flags[i] & FLAG_COUNTED) {
          this.sys.x[i] += drx;
          this.sys.y[i] += dry;
          this.sys.px[i] += drx;
          this.sys.py[i] += dry;
        }
      }
    }
  }

  step(dt: number): void {
    if (!this.visible) return;
    if (!this.initialized) this.prewarm();
    if (this.reduced) return;

    const target = this.targetGrains();
    let activeGrains = 0;
    for (let i = 0; i < this.sys.count; i++) {
      if (!(this.sys.flags[i] & FLAG_FADING)) activeGrains++;
    }
    if (activeGrains < target && this.sys.count < this.sys.capacity) {
      this.pourAcc += dt * this.pourRate;
      while (this.pourAcc >= 1 && activeGrains < target && this.sys.count < this.sys.capacity) {
        this.pourAcc -= 1;
        const g = randomGrain(1, GRAIN_R_MIN, GRAIN_R_MAX);
        // 정밀 황동 주둥이에서 가늘고 정교한 줄기로 오른쪽 접시 중앙에 수직 낙하
        this.sys.add(this.spoutX + rand(-1.8, 1.8), 54, g.r, g.c, rand(-2, 2), 48, dt);
        activeGrains++;
      }
    }

    for (let i = this.sys.count - 1; i >= 0; i--) {
      if (this.sys.flags[i] & FLAG_FADING) {
        this.sys.aux[i] -= dt * 2.8;
        if (this.sys.aux[i] <= 0.05) {
          this.sys.remove(i);
        } else {
          this.sys.r[i] = this.sys.r0[i] * this.sys.aux[i];
        }
      }
    }

    let leftMass = 0;
    for (let k = this.blocks.length - 1; k >= 0; k--) {
      const b = this.blocks[k];
      if (!this.desiredIds.has(b.def.id) && b.state !== 'leaving') {
        b.state = 'leaving';
      }
      if (b.state === 'leaving') {
        b.alpha -= dt * 3.8;
        b.y -= dt * 120;
        if (b.alpha <= 0) {
          this.removeBlock(b);
          continue;
        }
      } else if (b.state === 'falling') {
        b.vy += 1500 * dt;
        b.y += b.vy * dt;
        if (b.y >= b.rest) {
          const impact = b.vy;
          b.y = b.rest;
          b.vy = 0;
          b.state = 'landed';
          const blockMass = (b.def.minutes * 60) / SCALE_SECONDS_PER_GRAIN;
          this.beam.impulse(-1, blockMass, impact);
          this.landingActivity = Math.min(1, this.landingActivity + 0.45);
        }
      } else {
        if (b.y < b.rest) {
          b.vy += 1000 * dt;
          b.y = Math.min(b.rest, b.y + b.vy * dt);
          if (b.y === b.rest) b.vy = 0;
        }
      }
      if (b.state === 'landed' && this.desiredIds.has(b.def.id)) {
        leftMass += (b.def.minutes * 60) / SCALE_SECONDS_PER_GRAIN;
      }
    }

    this.sys.step(dt);
    let inPan = 0;
    for (let i = this.sys.count - 1; i >= 0; i--) {
      const x = this.sys.x[i];
      const y = this.sys.y[i];
      if (y > PHYS_H + 40) {
        this.sys.remove(i);
        continue;
      }
      const dx = x - this.rightX;
      const dy = y - this.rightY;
      const inside = Math.abs(dx) < BOWL_HW + 4 && dy > -110 && dy < BOWL_DEPTH + 10;
      if (inside) {
        if (!(this.sys.flags[i] & FLAG_COUNTED)) {
          this.sys.flags[i] |= FLAG_COUNTED;
          const vy = (y - this.sys.py[i]) / Math.max(1e-4, dt);
          this.beam.impulse(1, 1, Math.max(20, vy));
          this.landingActivity = Math.min(1, this.landingActivity + 0.015);
        }
        if (!(this.sys.flags[i] & FLAG_FADING)) inPan++;
      }
    }

    this.beam.massRight = inPan;
    this.beam.massLeft = leftMass;
    this.beam.step(dt);
    this.updatePanCoords();

    this.landingActivity *= 0.95;
    this.notifyIfChanged(false);
  }

  private notifyIfChanged(force: boolean): void {
    const key = `${this.presetMinutes}|${this.grainsInPan()}|${this.leftMinutes()}|${(this.beam.theta * 57.3).toFixed(1)}`;
    if (force || key !== this.lastReported) {
      this.lastReported = key;
      this.onChange?.();
    }
  }

  sync(_elapsed: number, frameDt: number, pointerNdcX: number, pointerNdcY: number): void {
    const targetYaw = this.reduced ? 0 : pointerNdcX * 0.06;
    const targetPitch = this.reduced ? 0.05 : 0.055 + pointerNdcY * 0.03;
    const lerp = Math.min(1, frameDt * 5);
    this.yaw += (targetYaw - this.yaw) * lerp;
    this.pitch += (targetPitch - this.pitch) * lerp;
    this.rig.rotation.set(this.pitch, this.yaw, 0);

    this.beamGroup.rotation.z = -this.beam.theta;
    this.leftPanGroup.position.set(this.pxTo3D(this.leftX), this.pyTo3D(this.leftY), 0);
    this.rightPanGroup.position.set(this.pxTo3D(this.rightX), this.pyTo3D(this.rightY), 0);

    // 1) 오른쪽 유리 접시 하이브리드 3D 모래 원뿔 볼륨 동기화
    this.updatePanSandVolume(frameDt);

    // 2) 왼쪽 접시 선반 가공 실험실 분동 동기화
    for (const b of this.blocks) {
      b.group.position.set(b.xOff * PX_TO_3D, -(b.y + b.h * 0.5) * PX_TO_3D, 0);
      b.group.rotation.z = -b.tilt;
      b.bandMat.opacity = clamp(b.alpha, 0, 1);
      b.group.scale.setScalar(0.85 + 0.15 * clamp(b.alpha, 0, 1));
    }

    // 3) 물리 낙하·표면 규사 알갱이 InstancedMesh 동기화
    const n = this.sys.count;
    const X = this.sys.x;
    const Y = this.sys.y;
    const R = this.sys.r;
    const C = this.sys.color;
    const ZS = this.sys.zSeed;
    const RS = this.sys.rotSeed;
    const F = this.sys.flags;
    const paletteRgb = this.mats.sandPaletteRgb;
    const maxTone = this.mats.sandColors.length - 1;
    const matArr = this.instanced.instanceMatrix.array as Float32Array;
    const colArr = this.instanced.instanceColor!.array as Float32Array;

    for (let i = 0; i < n; i++) {
      const xi = X[i];
      const yi = Y[i];
      const wx = (xi - CX) * PX_TO_3D;
      const wy = -(yi - CY) * PX_TO_3D;
      const dx = xi - this.rightX;
      const inPan = F[i] & FLAG_COUNTED;
      const avail = inPan ? Math.sqrt(Math.max(0, (BOWL_HW - 6) * (BOWL_HW - 6) - dx * dx)) * PX_TO_3D * 0.6 : 0.05;
      const wz = ZS[i] * Math.min(avail, 0.56);

      const s = R[i] * PX_TO_3D * (inPan ? 1.08 : 1.24);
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
    return clamp(this.landingActivity * 0.7 + this.sys.movingCount / 600, 0, 0.9);
  }

  onContextRestored(): void {
    this.shadowTex.needsUpdate = true;
    for (const b of this.blocks) {
      b.tex.needsUpdate = true;
      b.bandMat.envMap = this.mats.envMap;
      b.bandMat.needsUpdate = true;
    }
    this.instanced.instanceMatrix.needsUpdate = true;
    if (this.instanced.instanceColor) this.instanced.instanceColor.needsUpdate = true;
  }

  drawDebug(dbg: DebugContext): void {
    const { ctx, project, rect, fps } = dbg;
    ctx.save();
    const pFulc = project(0, this.pyTo3D(PIVOT_Y), 0, this.rig);
    const pL = project(this.pxTo3D(this.leftX), this.pyTo3D(this.leftY), 0, this.rig);
    const pR = project(this.pxTo3D(this.rightX), this.pyTo3D(this.rightY), 0, this.rig);
    ctx.strokeStyle = 'rgba(128, 99, 68, 0.9)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(pFulc.x, pFulc.y, 6, 0, TAU);
    ctx.stroke();

    for (const seg of this.bowlSegs) {
      const a = project(this.pxTo3D(seg.ax), this.pyTo3D(seg.ay), 0, this.rig);
      const b = project(this.pxTo3D(seg.bx), this.pyTo3D(seg.by), 0, this.rig);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }

    ctx.strokeStyle = '#806344';
    ctx.beginPath();
    ctx.moveTo(pL.x, pL.y);
    ctx.lineTo(pL.x, pL.y + clamp(this.beam.massLeft * 0.14, 0, 56));
    ctx.moveTo(pR.x, pR.y);
    ctx.lineTo(pR.x, pR.y + clamp(this.beam.massRight * 0.14, 0, 56));
    ctx.stroke();

    const lines = [
      `ACT 03 · TORQUE BALANCE SCALE`,
      `FPS: ${fps.toFixed(0)}  THETA: ${(this.beam.theta * 57.2958).toFixed(2)}°  OMEGA: ${this.beam.omega.toFixed(2)}`,
      `LEFT: ${this.leftMinutes()}m  RIGHT: ${this.presetMinutes}m  GRAINS: ${this.grainsInPan()}/${this.targetGrains()}`,
      `TAU load:${this.beam.tauLoad.toFixed(2)} rest:${this.beam.tauRestore.toFixed(2)} damp:${this.beam.tauDamp.toFixed(2)}`,
    ];
    drawHudBox(ctx, Math.max(12, rect.left + 8), Math.max(66, rect.top + 8), lines);
    ctx.restore();
  }

  reset(): void {
    this.presetMinutes = 47;
    this.desiredIds.clear();
    for (const b of [...this.blocks]) this.removeBlock(b);
    this.sys.clear();
    this.pourAcc = 0;
    this.landingActivity = 0;
    this.initialized = false;
    this.prewarm();
    this.notifyIfChanged(true);
  }

  dispose(): void {
    this.instanced.geometry.dispose();
    this.panSandGeo.dispose();
    this.shadowTex.dispose();
    this.shadowMat.dispose();
    for (const b of [...this.blocks]) this.removeBlock(b);
    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj !== this.instanced && obj !== this.panSandMesh) {
        obj.geometry.dispose();
      }
    });
  }
}
