// 3막 3D 뷰 · 하루의 무게 — "1분이 하루에 47번 모이면."
// 박물관 전시품 같은 3D 브러시드 황동 & 붕규산 유리 아포세카리 천칭 저울.
// 오른쪽 유리 접시에는 선택한 시간 프리셋만큼 실제 3D 금빛 규사가 쏟아져 쌓이고(1알 = 10초),
// 왼쪽 유리 접시에는 선택한 가치 활동이 흑요석·앰버 3D 무게추로 착지·적층되며,
// 실제 토크·관성·감쇠 물리(BalanceBeam)로 저울대가 묵직하게 기울고 출렁인다.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { GRAIN_R_MAX, GRAIN_R_MIN } from '../core/config';
import { clamp, rand, TAU } from '../core/util';
import { BalanceBeam } from '../physics/balance';
import { FLAG_COUNTED, FLAG_FADING, GrainSystem, randomGrain } from '../physics/grains';
import { makeSegment, setSegment, type Segment } from '../physics/segment';
import { createCausticDisc } from './atmosphere';
import { createWeightBlockTexture, type MaterialLibrary } from './materials';
import { createSandInstancedMesh, writeSandInstance } from './sandMesh';
import { drawHudBox } from './act1View';
import type { ActView, DebugContext } from './types';

export const SCALE_SECONDS_PER_GRAIN = 10;

export interface Preset {
  minutes: number;
  label: string;
  note: string;
}

export const PRESETS: Preset[] = [
  { minutes: 1, label: '1분', note: '딱 한 번' },
  { minutes: 15, label: '15분', note: '1분 × 15' },
  { minutes: 47, label: '47분', note: '하루 무의식 1분 × 47' },
  { minutes: 134, label: '2시간 14분', note: '흔한 하루' },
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
    chip: '따뜻한 커피 한 잔',
    short: '커피',
    obj: '따뜻한 커피 한 잔',
    pledge: '따뜻한 커피 한 잔은 화면 없이 마시기',
    minutes: 10,
  },
  {
    id: 'book',
    chip: '책 15쪽 읽기',
    short: '책 15쪽',
    obj: '책 15쪽',
    pledge: '오늘은 책 15쪽 읽고 잠들기',
    minutes: 20,
  },
  {
    id: 'walk',
    chip: '동네 한 바퀴 산책',
    short: '산책',
    obj: '산책 한 바퀴',
    pledge: '저녁에는 동네 한 바퀴 걷기',
    minutes: 30,
  },
  {
    id: 'call',
    chip: '오래 미룬 안부 전화',
    short: '안부 전화',
    obj: '안부 전화 한 통',
    pledge: '미뤄 둔 안부 전화 한 통 걸기',
    minutes: 15,
  },
  {
    id: 'focus',
    chip: '깊은 몰입 한 번',
    short: '깊은 몰입',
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

const PIVOT_Y = 124;
const HALF_ARM = 192;
const STRING_LEN = 112;
const BOWL_HW = 88;
const BOWL_DEPTH = 42;
const BASE_Y = 398;
const BOWL_SEGS = 14;

interface WeightBlock3D {
  def: ValueDef;
  w: number;
  h: number;
  y: number; // 왼쪽 접시 로컬 y (위로 음수)
  vy: number;
  xOff: number;
  tilt: number;
  rest: number;
  state: 'falling' | 'landed' | 'leaving';
  alpha: number;
  group: THREE.Group;
  frontMat: THREE.MeshPhysicalMaterial;
  tex: THREE.CanvasTexture;
}

export class Act3View implements ActView {
  readonly id = 3;
  readonly root = new THREE.Group();
  // 양쪽 접시 외곽까지 여유 있게 포함 → 1440×900 · 390×844 · 리사이즈 시 0px 잘림 보장
  readonly boundsW = 6.6;
  readonly boundsH = 4.8;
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
  private readonly causticMat: THREE.ShaderMaterial;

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
  /** 단일 진실 공급원(Single Source of Truth) — UI aria-pressed 와 100% 동기화 */
  private readonly desiredIds = new Set<string>();
  private blocks: WeightBlock3D[] = [];
  private readonly spoutArmGroup = new THREE.Group();
  private spoutArmBar!: THREE.Mesh;
  private landingActivity = 0;
  private lastReported = '';
  private initialized = false;
  private yaw = 0;
  private pitch = 0;

  onChange: (() => void) | null = null;

  constructor(mats: MaterialLibrary, _mobile: boolean) {
    this.mats = mats;
    this.sys = new GrainSystem({ capacity: 1050, iterations: 3, maxSpeed: 600 });
    this.sys.massScaling = 0.35;
    this.sys.configureGrid(-20, -20, PHYS_W + 20, PHYS_H + 60, GRAIN_R_MAX);

    // 오른쪽 유리 접시 곡면 선분 초기화 (운동학 경계 — 양쪽 림을 살짝 높여 모래 튐 방지)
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
    // 양쪽 림 수직 가이드 (천칭이 세게 출렁일 때도 모래가 접시 밖으로 튀어나가지 않게 보호)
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

    // 1) 정적 중앙 황동 기둥 & 흑요석 좌대 & 각도 눈금 아크
    this.causticMat = this.buildColumnAndBase();

    // 2) 회전하는 황동 천칭대 + 바늘
    this.buildBeam();

    // 3) 좌·우 3D 유리·황동 접시 + 3선 황동 현수 막대
    this.buildPan(this.leftPanGroup);
    this.buildPan(this.rightPanGroup);
    this.leftPanGroup.add(this.weightsGroup);
    this.rig.add(this.leftPanGroup);
    this.rig.add(this.rightPanGroup);

    // 4) 오른쪽 상단 모래 투입 황동 노즐
    this.buildPourSpout();

    // 5) 3D 금빛 규사 InstancedMesh (저폴리 8면체 + Float32Array 직접 쓰기)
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

  private buildColumnAndBase(): THREE.ShaderMaterial {
    const baseY3 = this.pyTo3D(BASE_Y);
    const pivotY3 = this.pyTo3D(PIVOT_Y);
    const colH = pivotY3 - baseY3;

    // 흑요석 다단 좌대
    const basePlinth = new THREE.Mesh(new THREE.CylinderGeometry(1.02, 1.18, 0.22, 56), this.mats.obsidian);
    basePlinth.position.set(0, baseY3 - 0.11, 0);
    this.rig.add(basePlinth);

    const baseRing = new THREE.Mesh(new THREE.TorusGeometry(1.03, 0.025, 14, 60), this.mats.brass);
    baseRing.rotation.x = Math.PI / 2;
    baseRing.position.set(0, baseY3, 0);
    this.rig.add(baseRing);

    const footCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.56, 0.28, 36), this.mats.brassDark);
    footCollar.position.set(0, baseY3 + 0.14, 0);
    this.rig.add(footCollar);

    // 선반 가공된 브러시드 황동 중앙 기둥
    const column = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.145, colH, 32), this.mats.brass);
    column.position.set(0, baseY3 + colH * 0.5, 0);
    this.rig.add(column);

    // 기둥 장식 링
    for (const frac of [0.22, 0.55, 0.86]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.135 - frac * 0.03, 0.022, 12, 32), this.mats.brass);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(0, baseY3 + colH * frac, 0);
      this.rig.add(ring);
    }

    // 받침점(Fulcrum) 칼날 요크 + 상단 피니얼 장식
    const yoke = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.11, 0.22, 24), this.mats.brassDark);
    yoke.position.set(0, pivotY3 - 0.06, 0);
    this.rig.add(yoke);

    const finial = new THREE.Mesh(new THREE.OctahedronGeometry(0.11, 1), this.mats.brass);
    finial.scale.set(0.8, 1.4, 0.8);
    finial.position.set(0, pivotY3 + 0.46, 0);
    this.rig.add(finial);

    // 빛나는 천문 받침점(Fulcrum) 각도 링 + 미세 각도 눈금 아크 + 11개 눈금 틱 (InstancedMesh 1개)
    const fulcrumHalo = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.015, 10, 36), this.mats.amberCore);
    fulcrumHalo.position.set(0, pivotY3, -0.04);
    this.rig.add(fulcrumHalo);

    const arcR = 0.62;
    const arcGeo = new THREE.TorusGeometry(arcR, 0.014, 10, 44, Math.PI * 0.52);
    const arc = new THREE.Mesh(arcGeo, this.mats.brass);
    arc.position.set(0, pivotY3, -0.06);
    arc.rotation.z = Math.PI * 0.24;
    this.rig.add(arc);

    const dialTickGeo = new THREE.BoxGeometry(0.014, 0.055, 0.016);
    const dialTicks = new THREE.InstancedMesh(dialTickGeo, this.mats.amberCore, 11);
    const tmp = new THREE.Object3D();
    for (let k = 0; k < 11; k++) {
      const a = Math.PI * 0.25 + (k / 10) * Math.PI * 0.5;
      const major = k === 5 || k === 0 || k === 10;
      tmp.position.set(Math.cos(a) * arcR, pivotY3 + Math.sin(a) * arcR, -0.055);
      tmp.rotation.set(0, 0, a - Math.PI / 2);
      tmp.scale.set(major ? 1.4 : 0.9, major ? 1.55 : 1.0, 1);
      tmp.updateMatrix();
      dialTicks.setMatrixAt(k, tmp.matrix);
    }
    dialTicks.instanceMatrix.needsUpdate = true;
    this.rig.add(dialTicks);

    // 바닥 은은한 황금빛 커스틱 반사
    const caustic = createCausticDisc(2.85, '#E6B873');
    caustic.mesh.position.set(0, baseY3 - 0.24, 0);
    caustic.material.uniforms.uIntensity.value = 0.3;
    this.rig.add(caustic.mesh);
    return caustic.material;
  }

  private buildBeam(): void {
    const pivotY3 = this.pyTo3D(PIVOT_Y);
    const armLen = HALF_ARM * PX_TO_3D;
    this.beamGroup.position.set(0, pivotY3, 0);

    // 양쪽 테이퍼드 황동 천칭대
    for (const side of [-1, 1]) {
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.064, armLen, 20), this.mats.brass);
      arm.rotation.z = side * (Math.PI / 2);
      arm.position.set(side * armLen * 0.5, 0, 0);
      this.beamGroup.add(arm);

      // 끝단 고리 캡
      const cap = new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.016, 10, 24), this.mats.brass);
      cap.position.set(side * armLen, -0.04, 0);
      this.beamGroup.add(cap);
    }

    // 중앙 받침 축 보스
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.2, 24), this.mats.brass);
    hub.rotation.x = Math.PI / 2;
    this.beamGroup.add(hub);

    // 중앙 각도 지시 바늘 (위로 솟아 눈금 아크를 가리킴)
    const needle = new THREE.Mesh(new THREE.ConeGeometry(0.022, 0.54, 12), this.mats.amberCore);
    needle.position.set(0, 0.3, -0.03);
    this.beamGroup.add(needle);

    this.rig.add(this.beamGroup);
  }

  private buildPan(group: THREE.Group): void {
    const bowlR = BOWL_HW * PX_TO_3D;
    const bowlD = BOWL_DEPTH * PX_TO_3D;
    const strLen = STRING_LEN * PX_TO_3D;

    // 3D 곡면 유리 접시 (LatheGeometry: 물리 곡선과 일치)
    const pts: THREE.Vector2[] = [];
    const steps = 20;
    for (let k = 0; k <= steps; k++) {
      const a = (Math.PI / 2) * (k / steps); // 0(바닥) → π/2(림)
      const r = Math.sin(a) * bowlR;
      const y = -Math.cos(a) * bowlD;
      pts.push(new THREE.Vector2(Math.max(0.005, r), y));
    }
    const bowlGeo = new THREE.LatheGeometry(pts, 48);

    const glassBowl = new THREE.Mesh(bowlGeo, this.mats.glass);
    glassBowl.renderOrder = 3;
    group.add(glassBowl);

    const rimGlow = new THREE.Mesh(bowlGeo, this.mats.fresnelRim);
    rimGlow.scale.set(1.005, 1.005, 1.005);
    rimGlow.renderOrder = 4;
    group.add(rimGlow);

    // 상단 브러시드 황동 테두리 링
    const rim = new THREE.Mesh(new THREE.TorusGeometry(bowlR, 0.026, 14, 56), this.mats.brass);
    rim.rotation.x = Math.PI / 2;
    group.add(rim);

    // 접시 바닥 황동 메달리온
    const bottomCap = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.14, 0.04, 24), this.mats.brassDark);
    bottomCap.position.y = -bowlD - 0.01;
    group.add(bottomCap);

    // 3개의 가는 황동 현수 막대 (접시 림 3점 → 상단 고리)
    const rodTop = new THREE.Vector3(0, strLen, 0);
    for (let k = 0; k < 3; k++) {
      const ang = (k / 3) * TAU + Math.PI / 6;
      const rodBot = new THREE.Vector3(Math.cos(ang) * bowlR * 0.96, 0.01, Math.sin(ang) * bowlR * 0.96);
      const dir = new THREE.Vector3().subVectors(rodTop, rodBot);
      const len = dir.length();
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, len, 8), this.mats.brass);
      rod.position.copy(rodBot).addScaledVector(dir, 0.5);
      rod.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      group.add(rod);
    }

    // 상단 현수 고리
    const topHook = new THREE.Mesh(new THREE.SphereGeometry(0.04, 14, 14), this.mats.brass);
    topHook.position.set(0, strLen, 0);
    group.add(topHook);
  }

  private buildPourSpout(): void {
    const spoutY3 = this.pyTo3D(36);
    const pivotY3 = this.pyTo3D(PIVOT_Y);
    const spoutX3 = this.pxTo3D(this.spoutX);

    // 중앙 기둥 상단에서 오른쪽 노즐로 이어지는 얇은 브러시드 황동 캔틸레버 지지대
    const postH = spoutY3 - (pivotY3 + 0.36);
    const rearPost = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, Math.max(0.2, postH + 0.14), 14), this.mats.brassDark);
    rearPost.position.set(0, pivotY3 + 0.36 + postH * 0.5, -0.18);
    this.spoutArmGroup.add(rearPost);

    const elbow = new THREE.Mesh(new THREE.SphereGeometry(0.036, 14, 14), this.mats.brass);
    elbow.position.set(0, spoutY3 + 0.1, -0.18);
    this.spoutArmGroup.add(elbow);

    this.spoutArmBar = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 1, 12), this.mats.brass);
    this.spoutArmBar.rotation.z = Math.PI / 2;
    this.spoutArmBar.position.set(spoutX3 * 0.5, spoutY3 + 0.1, -0.18);
    this.spoutArmBar.scale.set(1, Math.max(0.2, Math.abs(spoutX3)), 1);
    this.spoutArmGroup.add(this.spoutArmBar);

    this.rig.add(this.spoutArmGroup);

    // 노즐 본체 + 뒤쪽 지지대 연결 브래킷
    this.spoutGroup.position.set(spoutX3, spoutY3, 0);
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.085, 0.32, 24), this.mats.brass);
    this.spoutGroup.add(body);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.155, 0.016, 10, 28), this.mats.brassDark);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.08;
    this.spoutGroup.add(ring);
    const bracket = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.2, 10), this.mats.brassDark);
    bracket.rotation.x = Math.PI / 2;
    bracket.position.set(0, 0.1, -0.1);
    this.spoutGroup.add(bracket);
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

  /** 오른쪽 접시에 실제로 담긴 활성(페이드 아웃 제외) 모래 알 수 */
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
    // 목표보다 많으면 초과분 부드럽게 페이드 아웃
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

  toggleValue(id: string, on: boolean): void {
    if (on) {
      this.desiredIds.add(id);
      // 이탈 중인(leaving) 블록은 무시하고 활성 블록만 조회한다 (빠른 연타 시 잔류 방지)
      const active = this.blocks.find((b) => b.def.id === id && b.state !== 'leaving');
      if (active) {
        this.notifyIfChanged(true);
        return;
      }
      const def = VALUES.find((v) => v.id === id);
      if (!def) return;
      const w = clamp(102 + def.minutes * 1.15, 112, 152);
      const h = clamp(24 + def.minutes * 0.28, 28, 38);
      const tex = createWeightBlockTexture(def.short, def.minutes);
      const frontMat = new THREE.MeshPhysicalMaterial({
        map: tex,
        roughness: 0.34,
        metalness: 0.16,
        clearcoat: 0.45,
        transparent: true,
        opacity: 1,
        envMap: this.mats.envMap,
        envMapIntensity: 0.85,
      });

      const w3 = w * PX_TO_3D;
      const h3 = h * PX_TO_3D;
      const d3 = 0.44;
      const group = new THREE.Group();

      const body = new THREE.Mesh(new RoundedBoxGeometry(w3, h3, d3, 3, 0.035), this.mats.obsidian);
      group.add(body);

      const plate = new THREE.Mesh(new THREE.PlaneGeometry(w3 - 0.04, h3 - 0.04), frontMat);
      plate.position.z = d3 * 0.5 + 0.004;
      group.add(plate);

      const topBar = new THREE.Mesh(new THREE.BoxGeometry(w3 - 0.04, 0.022, d3 + 0.01), this.mats.brass);
      topBar.position.y = h3 * 0.5;
      group.add(topBar);

      const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.035, 0.075, 16), this.mats.brass);
      knob.position.y = h3 * 0.5 + 0.04;
      group.add(knob);

      this.weightsGroup.add(group);

      const block: WeightBlock3D = {
        def,
        w,
        h,
        y: -66,
        vy: 0,
        xOff: rand(-6, 6),
        tilt: rand(-0.02, 0.02),
        rest: 0,
        state: 'falling',
        alpha: 1,
        group,
        frontMat,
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
      // 동일 ID의 모든 활성 블록을 즉시 이탈(leaving) 상태로 전환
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
    b.frontMat.dispose();
    b.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) obj.geometry.dispose();
    });
    const idx = this.blocks.indexOf(b);
    if (idx >= 0) this.blocks.splice(idx, 1);
  }

  private recomputeBlockStack(): void {
    // 접시 바닥(y = BOWL_DEPTH - 6)에서 위로 차곡차곡 쌓는다
    let yCursor = BOWL_DEPTH - 10;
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
      b.frontMat.map = next;
      b.frontMat.needsUpdate = true;
      b.tex.dispose();
      b.tex = next;
    }
  }

  prewarm(): void {
    if (this.initialized) return;
    this.initialized = true;
    const target = this.targetGrains();
    // 먼저 천칭대를 평형 기울기에 맞추고 접시 위치를 확정한 뒤, 접시 안쪽에 모래를 채운다 (이탈 0알)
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

    // 접시 안에 담긴 모래도 접시 이동을 따라 함께 이동(관통 및 튕김 방지)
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

    // 1) 오른쪽 접시 목표 모래 수까지 노즐에서 붓기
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
        this.sys.add(this.spoutX + rand(-3, 3), 58, g.r, g.c, rand(-4, 4), 60, dt);
        activeGrains++;
      }
    }

    // 2) 페이드 중인 초과 모래 축소 제거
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

    // 3) 왼쪽 가치 무게추 낙하·착지·이탈 물리 (desiredIds 단일 진실 공급원 불변식 보장)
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

    // 4) 모래 물리 스텝 + 접시 내 카운트 & 착지 충격량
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

    // 5) 토크 기반 천칭대 스텝 & 접시 좌표 동기화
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

  sync(elapsed: number, frameDt: number, pointerNdcX: number, pointerNdcY: number): void {
    const targetYaw = this.reduced ? 0 : pointerNdcX * 0.12;
    const targetPitch = this.reduced ? 0.05 : 0.06 + pointerNdcY * 0.04;
    const lerp = Math.min(1, frameDt * 5);
    this.yaw += (targetYaw - this.yaw) * lerp;
    this.pitch += (targetPitch - this.pitch) * lerp;
    this.rig.rotation.set(this.pitch, this.yaw, 0);

    this.causticMat.uniforms.uTime.value = this.reduced ? 0 : elapsed;

    // 천칭대 회전 (2D 양수 theta = 오른쪽이 내려감 → 3D에서는 z축 음수 회전)
    this.beamGroup.rotation.z = -this.beam.theta;

    // 좌·우 유리 접시 위치 (항상 수평 유지!)
    this.leftPanGroup.position.set(this.pxTo3D(this.leftX), this.pyTo3D(this.leftY), 0);
    this.rightPanGroup.position.set(this.pxTo3D(this.rightX), this.pyTo3D(this.rightY), 0);

    // 왼쪽 접시 위 3D 무게추 동기화
    for (const b of this.blocks) {
      b.group.position.set(b.xOff * PX_TO_3D, -(b.y + b.h * 0.5) * PX_TO_3D, 0);
      b.group.rotation.z = -b.tilt;
      b.frontMat.opacity = clamp(b.alpha, 0, 1);
      b.group.scale.setScalar(0.85 + 0.15 * clamp(b.alpha, 0, 1));
    }

    // 오른쪽 접시 3D 금빛 모래 인스턴스 동기화 (Float32Array 직접 쓰기 — GC 0회)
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
      const avail = inPan ? Math.sqrt(Math.max(0, (BOWL_HW - 6) * (BOWL_HW - 6) - dx * dx)) * PX_TO_3D * 0.56 : 0.06;
      const wz = ZS[i] * Math.min(avail, 0.52);

      const s = R[i] * PX_TO_3D * 1.48;
      const tone = C[i] & 15;
      writeSandInstance(
        matArr,
        colArr,
        i,
        wx,
        wy,
        wz,
        s * 1.06,
        s * 0.96,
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
    for (const b of this.blocks) {
      b.tex.needsUpdate = true;
      b.frontMat.envMap = this.mats.envMap;
      b.frontMat.needsUpdate = true;
    }
    this.instanced.instanceMatrix.needsUpdate = true;
    if (this.instanced.instanceColor) this.instanced.instanceColor.needsUpdate = true;
  }

  drawDebug(dbg: DebugContext): void {
    const { ctx, project, rect, fps } = dbg;
    ctx.save();
    // 받침점 & 양팔 선분 (rig 월드 행렬 기준 정밀 투영)
    const pFulc = project(0, this.pyTo3D(PIVOT_Y), 0, this.rig);
    const pL = project(this.pxTo3D(this.leftX), this.pyTo3D(this.leftY), 0, this.rig);
    const pR = project(this.pxTo3D(this.rightX), this.pyTo3D(this.rightY), 0, this.rig);
    ctx.strokeStyle = 'rgba(230, 184, 115, 0.85)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(pFulc.x, pFulc.y, 6, 0, TAU);
    ctx.stroke();

    // 오른쪽 접시 운동학 선분
    for (const seg of this.bowlSegs) {
      const a = project(this.pxTo3D(seg.ax), this.pyTo3D(seg.ay), 0, this.rig);
      const b = project(this.pxTo3D(seg.bx), this.pyTo3D(seg.by), 0, this.rig);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }

    // 하중 화살표
    ctx.strokeStyle = '#F7DCA8';
    ctx.beginPath();
    ctx.moveTo(pL.x, pL.y);
    ctx.lineTo(pL.x, pL.y + clamp(this.beam.massLeft * 0.14, 0, 56));
    ctx.moveTo(pR.x, pR.y);
    ctx.lineTo(pR.x, pR.y + clamp(this.beam.massRight * 0.14, 0, 56));
    ctx.stroke();

    const lines = [
      `ACT 03 · TORQUE BALANCE SCALE`,
      `FPS: ${fps.toFixed(0)}  THETA: ${(this.beam.theta * 57.2958).toFixed(2)}°  OMEGA: ${this.beam.omega.toFixed(2)}`,
      `MASS L: ${this.beam.massLeft.toFixed(0)}  R: ${this.beam.massRight.toFixed(0)} (target ${this.targetGrains()})`,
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
    this.causticMat.dispose();
    for (const b of [...this.blocks]) this.removeBlock(b);
    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj !== this.instanced) {
        obj.geometry.dispose();
      }
    });
  }
}
