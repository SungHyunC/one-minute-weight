// 2막 3D 뷰 · 방해의 벽 — "흘러야 할 시간이 막혔다."
// 3D 붕규산 유리 깔때기 내부에 5개의 입체 프로스트 글라스 알림 슬랩(루비 레드 LED 포함)이 끼어 있고,
// 위에서 쏟아진 금빛 규사가 실제로 슬랩 위에 막혀 쌓인다.
// Raycaster / OBB 히트 테스트로 슬랩을 직접 잡아 던지거나 탭·Space로 치우면,
// 슬랩이 3D 회전 관성으로 날아가고 막혀 있던 모래가 깔때기 목으로 와르르 쏟아지며 유량(FLOW)이 갱신된다.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { FONT_MONO, GRAIN_R_MAX, GRAIN_R_MIN } from '../core/config';
import { clamp, rand } from '../core/util';
import { GrainSystem, randomGrain } from '../physics/grains';
import { RigidBox, type BoxState } from '../physics/rigidBody';
import { makeSegment, type Segment } from '../physics/segment';
import { createPulseRing, SparkleDust3D } from './atmosphere';
import { createNoticeSlabTexture, type MaterialLibrary } from './materials';
import { createSandInstancedMesh, writeSandInstance } from './sandMesh';
import { drawHudBox } from './act1View';
import type { ActPointerEvent, ActView, DebugContext } from './types';

export interface NoticeDef {
  label: string;
  meta: string;
}

export const NOTICES: NoticeDef[] = [
  { label: '단톡방 · 안 읽음 14', meta: '1분 전' },
  { label: '추천 쇼츠 · 0:58', meta: '방금' },
  { label: '오늘만 특가 마감 임박', meta: '방금' },
  { label: '새 댓글이 달렸습니다', meta: '방금' },
  { label: '지금 인기 급상승', meta: '2분 전' },
];

const PHYS_W = 540;
const PHYS_H = 520;
const CX = PHYS_W / 2;
const CY = PHYS_H / 2;
const PX_TO_3D = 0.0112;

const TOP_Y = 58;
const TOP_HALF = 198;
const NECK_Y = 392;
const NECK_HALF = 22;
const SPOUT_END_Y = 446;
const SOURCE_Y = 24;

const TILTS = [0.036, -0.048, 0.03, -0.04, 0.044];
const FLOW_WINDOW = 0.5;
const FLOW_BINS = 60;

interface Notice3D {
  def: NoticeDef;
  index: number;
  box: RigidBox;
  group: THREE.Group;
  hitMesh: THREE.Mesh;
  frontMat: THREE.MeshPhysicalMaterial;
  sideMat: THREE.MeshPhysicalMaterial;
  ledMat: THREE.MeshStandardMaterial;
  trimMat: THREE.MeshStandardMaterial;
  tex: THREE.CanvasTexture;
  /** 3D 메시 절반 크기 (슬롯 투영 바운딩 박스 8개 코너 정점 검사용) */
  hw3: number;
  hh3: number;
  hd3: number;
  // 3D 던지기 회전·깊이 상태
  zPos: number;
  vz: number;
  rotX: number;
  rotY: number;
  vrx: number;
  vry: number;
  fade: number;
  // 모래 하중 누적
  jx: number;
  jy: number;
  jt: number;
  contacts: number;
}

export class Act2View implements ActView {
  readonly id = 2;
  readonly root = new THREE.Group();
  readonly boundsW = 5.5;
  readonly boundsH = 5.35;
  visible = false;
  reduced = false;

  readonly sys: GrainSystem;
  private readonly mats: MaterialLibrary;
  private readonly rig = new THREE.Group();
  private readonly instanced: THREE.InstancedMesh;
  private readonly dust: SparkleDust3D;
  private readonly pulseMesh: THREE.Mesh;
  private readonly pulseMat: THREE.ShaderMaterial;
  private pulseProgress = 1.0;
  private readonly rubyLight: THREE.PointLight;
  private readonly cornerVec = new THREE.Vector3();

  private readonly cap: number;
  private readonly prefillCount: number;
  private readonly carryMax: number;
  private readonly notices: Notice3D[] = [];
  private readonly funnelSegs: Segment[] = [];
  private held: Notice3D | null = null;
  private activePointerId = -1;
  private downClient = { x: 0, y: 0 };
  private grabbedAt = 0;

  private emitAcc = 0;
  private readonly emitRate = 92;
  private readonly flowBins = new Uint16Array(FLOW_BINS);
  private flowBin = 0;
  private flowSum = 0;
  private flowRate = 0;
  flowed = 0;

  private carryTarget = 0;
  private carryIn = 0;
  private carryAcc = 0;
  private initialized = false;
  private yaw = 0;
  private pitch = 0;
  private corners: number[] = [];

  onChange: ((remaining: number, clearedIndex: number) => void) | null = null;
  onSlabClearImpulse: ((strength: number) => void) | null = null;

  constructor(mats: MaterialLibrary, mobile: boolean) {
    this.mats = mats;
    this.cap = mobile ? 920 : 1420;
    this.prefillCount = mobile ? 560 : 920;
    this.carryMax = mobile ? 240 : 400;

    this.sys = new GrainSystem({ capacity: this.cap + this.carryMax + 60, iterations: 3, maxSpeed: 600 });
    this.sys.constraintHook = this.boxConstraint;

    // 깔때기 정적 선분 충돌체 (좌/우 경사면 + 목 수직관)
    const leftSlope = makeSegment(CX - TOP_HALF, TOP_Y, CX - NECK_HALF, NECK_Y, { radius: 2, tag: 'funnelL' });
    const rightSlope = makeSegment(CX + TOP_HALF, TOP_Y, CX + NECK_HALF, NECK_Y, { radius: 2, tag: 'funnelR' });
    const leftSpout = makeSegment(CX - NECK_HALF, NECK_Y, CX - NECK_HALF, SPOUT_END_Y, { radius: 2, tag: 'spoutL' });
    const rightSpout = makeSegment(CX + NECK_HALF, NECK_Y, CX + NECK_HALF, SPOUT_END_Y, { radius: 2, tag: 'spoutR' });
    this.funnelSegs.push(leftSlope, rightSlope, leftSpout, rightSpout);
    this.sys.segments.push(...this.funnelSegs);
    this.sys.configureGrid(-40, -20, PHYS_W + 40, PHYS_H + 60, GRAIN_R_MAX);

    this.root.add(this.rig);

    // 1) 3D 붕규산 유리 깔때기 (LatheGeometry)
    this.buildFunnelMesh();

    // 2) 5개 3D 프로스트 글라스 알림 슬랩 + 루비 레드 LED
    this.buildNoticeSlabs();

    // 3) 알림 슬랩 주변에 미세한 붉은 반사광을 스며들게 하는 루비 포인트 라이트
    this.rubyLight = new THREE.PointLight('#FF453A', 1.4, 5.2, 1.8);
    this.rubyLight.position.set(-0.7, 0.15, 0.9);
    this.rig.add(this.rubyLight);

    // 4) 3D 석영 금빛 모래 (저폴리 8면체 InstancedMesh + Float32Array 직접 쓰기)
    this.instanced = createSandInstancedMesh(mats.sand, this.sys.capacity);
    this.rig.add(this.instanced);

    // 5) 블록 치울 때 흩날리는 3D 금빛 먼지 + 황금빛 충격파 링
    this.dust = new SparkleDust3D(mobile ? 130 : 240);
    this.rig.add(this.dust.points);

    const pulse = createPulseRing(2.4, '#F7DCA8');
    this.pulseMesh = pulse.mesh;
    this.pulseMat = pulse.material;
    this.pulseMesh.renderOrder = 5;
    this.rig.add(this.pulseMesh);
  }

  private pxTo3D(px: number): number {
    return (px - CX) * PX_TO_3D;
  }

  private pyTo3D(py: number): number {
    return -(py - CY) * PX_TO_3D;
  }

  private funnelHalfAt(py: number): number {
    if (py <= TOP_Y) return TOP_HALF;
    if (py >= NECK_Y) return NECK_HALF;
    const t = (py - TOP_Y) / (NECK_Y - TOP_Y);
    return TOP_HALF + (NECK_HALF - TOP_HALF) * t;
  }

  private buildFunnelMesh(): void {
    const pts: THREE.Vector2[] = [];
    const yTop = this.pyTo3D(TOP_Y);
    const yNeck = this.pyTo3D(NECK_Y);
    const ySpout = this.pyTo3D(SPOUT_END_Y);
    const rTop = TOP_HALF * PX_TO_3D + 0.06;
    const rNeck = NECK_HALF * PX_TO_3D + 0.05;

    // 아래 목 끝 → 깔때기 허리(부드러운 곡률) → 상단 림
    pts.push(new THREE.Vector2(rNeck, ySpout));
    pts.push(new THREE.Vector2(rNeck, yNeck - 0.08));
    // 허리 전환부 부드러운 베지어 느낌 샘플링
    const steps = 28;
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const y = yNeck + (yTop - yNeck) * t;
      const r = rNeck + (rTop - rNeck) * Math.pow(t, 0.96);
      pts.push(new THREE.Vector2(r, y));
    }
    // 상단 살짝 벌어진 유리 플레어 림
    pts.push(new THREE.Vector2(rTop + 0.08, yTop + 0.08));

    const latheGeo = new THREE.LatheGeometry(pts, 64);

    // 외벽 굴절 유리
    const glassOuter = new THREE.Mesh(latheGeo, this.mats.glass);
    glassOuter.renderOrder = 3;
    this.rig.add(glassOuter);

    // 내벽 미세 반사 셸
    const glassInner = new THREE.Mesh(latheGeo, this.mats.glassInner);
    glassInner.scale.set(0.985, 1, 0.985);
    glassInner.renderOrder = 2;
    this.rig.add(glassInner);

    // 프레넬 림 글로우
    const rimGlow = new THREE.Mesh(latheGeo, this.mats.fresnelRim);
    rimGlow.scale.set(1.004, 1, 1.004);
    rimGlow.renderOrder = 4;
    this.rig.add(rimGlow);

    // 상단 브러시드 황동 링 테두리
    const topRing = new THREE.Mesh(new THREE.TorusGeometry(rTop + 0.075, 0.036, 16, 72), this.mats.brass);
    topRing.rotation.x = Math.PI / 2;
    topRing.position.y = yTop + 0.08;
    this.rig.add(topRing);

    // 목 황동 칼라 링
    const neckRing = new THREE.Mesh(new THREE.TorusGeometry(rNeck + 0.035, 0.028, 14, 48), this.mats.brass);
    neckRing.rotation.x = Math.PI / 2;
    neckRing.position.y = yNeck - 0.04;
    this.rig.add(neckRing);

    // 하단 주둥이 얇은 황동 링
    const spoutRing = new THREE.Mesh(new THREE.TorusGeometry(rNeck + 0.015, 0.018, 12, 40), this.mats.brassDark);
    spoutRing.rotation.x = Math.PI / 2;
    spoutRing.position.y = ySpout;
    this.rig.add(spoutRing);
  }

  private buildNoticeSlabs(): void {
    // 5개의 알림 슬랩을 깔때기 내부 폭에 꼭 맞춰 위 → 아래로 엇갈리게 배치 (유리벽 밖 돌출 0px + 모래 완전 차단)
    const ys = [110, 154, 198, 242, 286];
    const xOffs = [-6, 7, -5, 6, -3];
    const slabH = 34;

    NOTICES.forEach((def, k) => {
      const y = ys[k];
      const hw = this.funnelHalfAt(y);
      const slabW = clamp(hw * 1.82, 126, 258);
      const x = CX + xOffs[k];
      const box = new RigidBox(x, y, slabW, slabH, TILTS[k], 0.36);

      const tex = createNoticeSlabTexture(def.label, def.meta);
      // 정면 텍스트 가독성을 위해 전면부는 절제된 매트 프로스트 마감(핫스폿 반사 억제)
      const frontMat = new THREE.MeshPhysicalMaterial({
        map: tex,
        roughness: 0.52,
        metalness: 0.04,
        clearcoat: 0.14,
        clearcoatRoughness: 0.45,
        transparent: true,
        opacity: 0.97,
        envMap: this.mats.envMap,
        envMapIntensity: 0.45,
      });
      const sideMat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color('#23202E'),
        roughness: 0.18,
        metalness: 0.15,
        clearcoat: 0.9,
        transparent: true,
        opacity: 0.84,
        envMap: this.mats.envMap,
        envMapIntensity: 1.25,
      });

      const w3 = slabW * PX_TO_3D;
      const h3 = slabH * PX_TO_3D;
      const d3 = 0.26;
      const group = new THREE.Group();

      // 입체 프로스트 글라스 본체 (RoundedBoxGeometry)
      const bodyGeo = new RoundedBoxGeometry(w3, h3, d3, 3, 0.045);
      const bodyMesh = new THREE.Mesh(bodyGeo, sideMat);
      bodyMesh.userData.noticeIndex = k;
      group.add(bodyMesh);

      // 앞면 고해상도 한글 라벨 플레이트
      const faceGeo = new THREE.PlaneGeometry(w3 - 0.03, h3 - 0.03);
      const faceMesh = new THREE.Mesh(faceGeo, frontMat);
      faceMesh.position.z = d3 * 0.5 + 0.004;
      faceMesh.userData.noticeIndex = k;
      group.add(faceMesh);

      // 3D 발광 루비 레드 알림 LED 구체 (#FF453A — 슬랩 페이드 시 함께 투명하게 용해)
      const ledMat = this.mats.rubyLed.clone();
      ledMat.transparent = true;
      ledMat.opacity = 1;
      const led = new THREE.Mesh(new THREE.SphereGeometry(0.042, 12, 12), ledMat);
      led.position.set(-w3 * 0.5 + 0.125, 0, d3 * 0.5 + 0.022);
      group.add(led);

      // 황동 미세 상단 엣지 바 (슬랩 페이드 시 함께 투명하게 용해)
      const trimMat = this.mats.brass.clone();
      trimMat.transparent = true;
      trimMat.opacity = 1;
      const trim = new THREE.Mesh(new THREE.BoxGeometry(w3 - 0.06, 0.016, d3 + 0.01), trimMat);
      trim.position.y = h3 * 0.5;
      group.add(trim);

      group.position.set(this.pxTo3D(box.x), this.pyTo3D(box.y), 0.18 + (4 - k) * 0.025);
      group.rotation.z = -box.angle;
      this.rig.add(group);

      this.notices.push({
        def,
        index: k,
        box,
        group,
        hitMesh: bodyMesh,
        frontMat,
        sideMat,
        ledMat,
        trimMat,
        tex,
        hw3: w3 * 0.5 + 0.03,
        hh3: h3 * 0.5 + 0.03,
        hd3: d3 * 0.5 + 0.07,
        zPos: 0.18 + (4 - k) * 0.025,
        vz: 0,
        rotX: 0,
        rotY: 0,
        vrx: 0,
        vry: 0,
        fade: 1,
        jx: 0,
        jy: 0,
        jt: 0,
        contacts: 0,
      });
    });
  }

  /** 글꼴 로드 후 슬랩 텍스처를 고해상도로 재렌더링한다 */
  refreshTextures(): void {
    for (const nt of this.notices) {
      const next = createNoticeSlabTexture(nt.def.label, nt.def.meta);
      nt.frontMat.map = next;
      nt.frontMat.needsUpdate = true;
      nt.tex.dispose();
      nt.tex = next;
    }
  }

  prewarm(): void {
    if (this.initialized) return;
    this.initialized = true;
    // 맨 위 알림 슬랩(y=110) 위쪽 공간에 금빛 모래가 수북이 막혀 쌓여 있도록 초기 시뮬레이션
    const n = this.prefillCount;
    for (let k = 0; k < n; k++) {
      const y = TOP_Y + 6 + (k / n) * 22;
      const hw = Math.max(24, this.funnelHalfAt(y) - 36);
      const x = CX + rand(-hw * 0.74, hw * 0.74);
      const g = randomGrain(1, GRAIN_R_MIN, GRAIN_R_MAX);
      this.sys.add(x, y, g.r, g.c);
    }
    for (let s = 0; s < 140; s++) this.sys.step(1 / 120);
    // 사전 정착 중 깔때기 바깥으로 튀어나갔거나 목 아래에 잔류한 입자를 정리해 초기 오집계 0 보장
    for (let i = this.sys.count - 1; i >= 0; i--) {
      const x = this.sys.x[i];
      const y = this.sys.y[i];
      const hw = this.funnelHalfAt(y);
      if (y < TOP_Y - 10 || y > NECK_Y - 8 || Math.abs(x - CX) > hw - 1) {
        this.sys.remove(i);
      }
    }
    // 모든 알림이 막힌 초기 상태에서 유량 0.0 · 누계 0알 보장
    this.flowBins.fill(0);
    this.flowSum = 0;
    this.flowRate = 0;
    this.flowed = 0;
  }

  remaining(): number {
    let n = 0;
    for (const nt of this.notices) {
      if (nt.box.state === 'lodged' || nt.box.state === 'held') n++;
    }
    return n;
  }

  noticeState(index: number): BoxState {
    return this.notices[index]?.box.state ?? 'gone';
  }

  flowPerSecond(): number {
    return this.flowRate;
  }

  setCarry(total: number): void {
    const t = Math.min(this.carryMax, Math.max(0, Math.floor(total)));
    if (t > this.carryTarget) this.carryTarget = t;
  }

  clearAt(index: number): boolean {
    const nt = this.notices[index];
    if (!nt || nt.box.state === 'free' || nt.box.state === 'gone') return false;
    this.launchNotice(nt, index % 2 === 0 ? -1 : 1);
    return true;
  }

  clearOne(): boolean {
    for (const nt of this.notices) {
      if (nt.box.state === 'lodged' || nt.box.state === 'held') {
        this.launchNotice(nt, nt.index % 2 === 0 ? -1 : 1);
        return true;
      }
    }
    return false;
  }

  private launchNotice(nt: Notice3D, _dir: -1 | 1): void {
    if (this.held === nt) {
      this.held = null;
      this.activePointerId = -1;
    }
    const b = nt.box;
    if (this.reduced) {
      b.state = 'gone';
      nt.fade = 0;
      nt.group.visible = false;
    } else {
      // 슬롯 경계(상단·좌측)를 넘지 않도록 부드러운 우측·깊이(-Z) 퇴장 궤적 부여
      b.state = 'free';
      b.vx = rand(90, 210);
      b.vy = rand(-120, -45);
      b.w = rand(2.4, 4.8);
      nt.vz = rand(-4.4, -2.8);
      nt.vrx = rand(-3.4, 3.4);
      nt.vry = rand(3.0, 5.0);
    }
    // 치워지는 순간 3D 금빛 불티·먼지 파동 + 시네마틱 카메라 마이크로 임펄스
    this.emitClearBurst(this.pxTo3D(b.x), this.pyTo3D(b.y), nt.zPos + 0.1);
    this.sys.wake();
    this.onChange?.(this.remaining(), nt.index);
  }

  private emitClearBurst(wx: number, wy: number, wz: number): void {
    this.dust.emit(wx, wy, wz, 0.45, 0.65, 0.35, 30);
    if (!this.reduced) {
      this.pulseMesh.position.set(wx, wy, wz + 0.06);
      this.pulseProgress = 0;
      this.pulseMat.uniforms.uProgress.value = 0;
      this.pulseMat.uniforms.uIntensity.value = 0.72;
      this.pulseMesh.visible = true;
      this.onSlabClearImpulse?.(0.085);
    }
  }

  /** PBD 반복마다 호출되는 알림 슬랩 OBB 충돌 제약 + 하중 전달 */
  private boxConstraint = (iter: number, dt: number): void => {
    const sys = this.sys;
    const n = sys.count;
    const X = sys.x;
    const Y = sys.y;
    const PX = sys.px;
    const PY = sys.py;
    const R = sys.r;
    const IM = sys.im;

    for (const nt of this.notices) {
      const b = nt.box;
      if (b.state !== 'lodged' && b.state !== 'held') continue;
      // 끼어 있는 상태(lodged)에서는 깔때기 양쪽 유리벽까지 빈틈없이 밀착해 초기 FLOW 0.0을 보장
      const sealPad = b.state === 'lodged' ? 38 : 0;
      const hw = b.hw + sealPad;
      const hh = b.hh;
      const ex = b.extentX() + sealPad + 4;
      const ey = b.extentY() + 4;
      const bx = b.x;
      const by = b.y;
      const c = b.cos;
      const s = b.sin;

      for (let i = 0; i < n; i++) {
        const dx = X[i] - bx;
        const dy = Y[i] - by;
        if (Math.abs(dx) > ex || Math.abs(dy) > ey) continue;
        const r = R[i];
        const lx = dx * c + dy * s;
        const ly = -dx * s + dy * c;
        const cx = clamp(lx, -hw, hw);
        const cy = clamp(ly, -hh, hh);
        const rx = lx - cx;
        const ry = ly - cy;
        const d2 = rx * rx + ry * ry;
        if (d2 >= r * r) continue;

        let nlx = 0;
        let nly = 0;
        let pen = 0;
        if (d2 > 1e-8) {
          const d = Math.sqrt(d2);
          nlx = rx / d;
          nly = ry / d;
          pen = r - d;
        } else {
          // 중심이 박스 내부 → 가장 가까운 면으로 밀어냄
          const pxPen = hw - Math.abs(lx);
          const pyPen = hh - Math.abs(ly);
          if (pxPen < pyPen) {
            nlx = lx >= 0 ? 1 : -1;
            pen = pxPen + r;
          } else {
            nly = ly >= 0 ? 1 : -1;
            pen = pyPen + r;
          }
        }

        const wnx = nlx * c - nly * s;
        const wny = nlx * s + nly * c;
        X[i] += wnx * pen;
        Y[i] += wny * pen;

        // 접선 마찰 (슬랩 윗면에 모래가 자연스럽게 쌓임)
        const vx = X[i] - PX[i];
        const vy = Y[i] - PY[i];
        const vn = vx * wnx + vy * wny;
        const tx = vx - vn * wnx;
        const ty = vy - vn * wny;
        const tl = Math.hypot(tx, ty);
        if (tl > 1e-6) {
          const f = tl < 0.58 * pen ? 1 : Math.min((0.46 * pen) / tl, 1);
          X[i] -= tx * f;
          Y[i] -= ty * f;
        }
        sys.touch[i] = 1;

        // 마지막 반복에서 손에 잡힌 슬랩에 모래 하중 충격 전달
        if (iter === sys.iterations - 1) {
          const grainMass = 1 / Math.max(0.01, IM[i]);
          const imp = grainMass * (pen / Math.max(1e-4, dt)) * 0.14;
          const jx = -wnx * imp;
          const jy = -wny * imp;
          nt.jx += jx;
          nt.jy += jy;
          nt.jt += (X[i] - bx) * jy - (Y[i] - by) * jx;
          nt.contacts++;
        }
      }
    }
  };

  step(dt: number): void {
    if (!this.visible) return;
    if (!this.initialized) this.prewarm();
    if (this.reduced) return;

    // 1) 상단에서 금빛 모래 지속 공급 (+ 1막 carry-in 공급)
    if (this.sys.count < this.cap) {
      this.emitAcc += dt * this.emitRate;
      while (this.emitAcc >= 1 && this.sys.count < this.cap) {
        this.emitAcc -= 1;
        const g = randomGrain(1, GRAIN_R_MIN, GRAIN_R_MAX);
        this.sys.add(CX + rand(-34, 34), SOURCE_Y + rand(-4, 4), g.r, g.c, rand(-18, 18), rand(45, 90), dt);
      }
    }
    if (this.carryIn < this.carryTarget && this.sys.count < this.sys.capacity - 4) {
      this.carryAcc += dt * 75;
      while (this.carryAcc >= 1 && this.carryIn < this.carryTarget && this.sys.count < this.sys.capacity - 4) {
        this.carryAcc -= 1;
        this.carryIn++;
        const g = randomGrain(1, GRAIN_R_MIN, GRAIN_R_MAX);
        this.sys.add(CX + rand(-24, 24), SOURCE_Y, g.r, g.c, rand(-15, 15), 80, dt);
      }
    }

    // 하중 통계 초기화
    for (const nt of this.notices) {
      nt.jx = nt.jy = nt.jt = 0;
      nt.contacts = 0;
    }

    // 2) 모래 물리 스텝 (내부에서 boxConstraint 실행)
    this.sys.step(dt);

    // 3) 강체 슬랩 스텝 + 모래 하중 반영 + 화면 밖 정리
    for (const nt of this.notices) {
      const b = nt.box;
      b.loadImpulseX = nt.jx;
      b.loadImpulseY = nt.jy;
      b.contactCount = nt.contacts;
      if (b.state === 'held') {
        b.applyImpulse(nt.jx * 0.12, nt.jy * 0.12, 0, 0);
        b.step(dt, 920);
      } else if (b.state === 'free') {
        b.step(dt, 780);
        nt.zPos += nt.vz * dt;
        nt.rotX += nt.vrx * dt;
        nt.rotY += nt.vry * dt;
        const localX = this.pxTo3D(b.x);
        const localY = this.pyTo3D(b.y);
        // 강한 던지기에서도 경계에 닿기 전 부드럽게 공기 저항 감속 후 opacity 1→0으로 녹아 사라짐
        const edgeProx = Math.max(Math.abs(localX) / 1.9, Math.abs(localY) / 1.85);
        let fadeRate = 2.05;
        if (edgeProx > 0.55) {
          const drag = Math.pow(0.08, dt * (edgeProx - 0.45));
          b.vx *= drag;
          b.vy *= drag;
          fadeRate = Math.max(fadeRate, 2.4 + (edgeProx - 0.55) * 9.5);
        }
        nt.fade = Math.max(0, nt.fade - dt * fadeRate);
        if (nt.fade <= 0.008 || b.y > PHYS_H + 120) {
          b.state = 'gone';
          nt.fade = 0;
        }
      }
    }

    // 4) 깔때기 목을 실제로 통과한 모래 유량(FLOW) 측정 & 하단·외곽 이탈 입자 정리
    let passedStep = 0;
    const allLodged = this.remaining() === NOTICES.length;
    for (let i = this.sys.count - 1; i >= 0; i--) {
      const x = this.sys.x[i];
      const y = this.sys.y[i];
      const r = this.sys.r[i];
      // 목 폭 안(|x - CX| <= NECK_HALF + r + 2)을 실제로 통과한 입자만 유량으로 집계
      if (y > NECK_Y + 6 && Math.abs(x - CX) <= NECK_HALF + r + 2 && this.sys.aux[i] === 0) {
        this.sys.aux[i] = 1;
        passedStep++;
        this.flowed++;
      }
      // 깔때기 바깥으로 넘쳐 이탈한 입자 정리
      const outsideFunnel = allLodged && y > TOP_Y + 8 && Math.abs(x - CX) > this.funnelHalfAt(y) + 8;
      if (outsideFunnel || y > PHYS_H + 34 || Math.abs(x - CX) > PHYS_W) {
        this.sys.remove(i);
      }
    }
    this.flowSum -= this.flowBins[this.flowBin];
    this.flowBins[this.flowBin] = passedStep;
    this.flowSum += passedStep;
    this.flowBin = (this.flowBin + 1) % FLOW_BINS;
    this.flowRate = this.flowSum / FLOW_WINDOW;
  }

  sync(elapsed: number, frameDt: number, pointerNdcX: number, pointerNdcY: number): void {
    const targetYaw = this.reduced ? 0 : pointerNdcX * 0.13;
    const targetPitch = this.reduced ? 0.03 : 0.04 + pointerNdcY * 0.05;
    const lerp = Math.min(1, frameDt * 5);
    this.yaw += (targetYaw - this.yaw) * lerp;
    this.pitch += (targetPitch - this.pitch) * lerp;
    this.rig.rotation.set(this.pitch, this.yaw, 0);

    // 남은 알림 수에 따라 루비 레드 반사광 세기 (모션 줄이기 시 맥동 고정)
    const rem = this.remaining();
    const pulse = this.reduced ? 0.92 : 0.85 + 0.15 * Math.sin(elapsed * 3.1);
    this.rubyLight.intensity = (rem / 5) * 1.25 * pulse;

    if (!this.reduced) {
      this.dust.step(frameDt);
      if (this.pulseProgress < 1.0) {
        this.pulseProgress = Math.min(1.0, this.pulseProgress + frameDt * 2.1);
        this.pulseMat.uniforms.uProgress.value = this.pulseProgress;
        if (this.pulseProgress >= 1.0) {
          this.pulseMat.uniforms.uIntensity.value = 0;
          this.pulseMesh.visible = false;
        }
      }
    }

    // 3D 알림 슬랩 포즈 동기화 (LED·황동 트림까지 함께 매끄럽게 페이드)
    for (const nt of this.notices) {
      const b = nt.box;
      if (b.state === 'gone') {
        nt.group.visible = false;
        continue;
      }
      nt.group.visible = true;
      nt.group.position.set(this.pxTo3D(b.x), this.pyTo3D(b.y), nt.zPos);
      nt.group.rotation.set(nt.rotX, nt.rotY, -b.angle);
      const smoothFade = nt.fade * nt.fade * (3 - 2 * nt.fade);
      nt.group.scale.setScalar(b.state === 'free' ? 0.84 + 0.16 * smoothFade : 1);
      nt.frontMat.opacity = 0.96 * smoothFade;
      nt.sideMat.opacity = 0.82 * smoothFade;
      nt.ledMat.opacity = smoothFade;
      nt.trimMat.opacity = smoothFade;
    }

    // 3D 금빛 모래 인스턴스 동기화 (Float32Array 직접 쓰기 — GC 0회)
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
      const wx = (px - CX) * PX_TO_3D;
      const wy = -(py - CY) * PX_TO_3D;
      const hw = this.funnelHalfAt(py);
      const dx = px - CX;
      const zAvail = Math.sqrt(Math.max(0, (hw - 4) * (hw - 4) - dx * dx)) * PX_TO_3D * 0.56;
      const wz = ZS[i] * Math.min(zAvail, 0.72);

      const s = R[i] * PX_TO_3D * 1.45;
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
    return clamp(0.1 + this.flowRate / 120 + this.sys.movingCount / 900, 0, 1);
  }

  private findHitNotice(e: ActPointerEvent): Notice3D | null {
    // 1) Three.js Raycaster로 3D 알림 슬랩 히트 검사
    const hitTargets = this.notices
      .filter((nt) => nt.box.state === 'lodged')
      .map((nt) => nt.hitMesh);
    if (hitTargets.length > 0) {
      const hits = e.raycaster.intersectObjects(hitTargets, false);
      if (hits.length > 0) {
        const idx = hits[0].object.userData.noticeIndex as number | undefined;
        if (idx !== undefined && this.notices[idx]?.box.state === 'lodged') {
          return this.notices[idx];
        }
      }
    }
    // 2) 보조: OBB 물리 평면 히트 검사 (모바일 손가락 여유 패딩)
    const px = CX + e.localX / PX_TO_3D;
    const py = CY - e.localY / PX_TO_3D;
    const pad = e.pointerType === 'touch' ? 10 : 4;
    for (const nt of this.notices) {
      if (nt.box.state === 'lodged' && nt.box.contains(px, py, pad)) {
        return nt;
      }
    }
    return null;
  }

  /** non-passive touchstart에서 실제 슬랩 위 터치만 스크롤을 막도록 판정한다 */
  hitTestTouch(e: ActPointerEvent): boolean {
    return this.held !== null || this.findHitNotice(e) !== null;
  }

  onPointerDown(e: ActPointerEvent): boolean {
    const hitNotice = this.findHitNotice(e);
    if (!hitNotice) return false; // 빈 배경 터치 → 네이티브 스크롤 허용!

    if (this.reduced) {
      this.launchNotice(hitNotice, hitNotice.index % 2 === 0 ? -1 : 1);
      return true;
    }

    const px = CX + e.localX / PX_TO_3D;
    const py = CY - e.localY / PX_TO_3D;
    this.held = hitNotice;
    this.activePointerId = e.pointerId;
    this.downClient = { x: e.clientX, y: e.clientY };
    this.grabbedAt = performance.now();
    hitNotice.box.startDrag(px, py);
    hitNotice.zPos = 0.52;
    this.sys.wake();
    return true;
  }

  onPointerMove(e: ActPointerEvent): void {
    if (!this.held || e.pointerId !== this.activePointerId) return;
    const px = CX + e.localX / PX_TO_3D;
    const py = CY - e.localY / PX_TO_3D;
    this.held.box.targetX = px;
    this.held.box.targetY = py;
    this.held.rotY = clamp((px - this.held.box.x) * 0.004, -0.35, 0.35);
    this.sys.wake();
  }

  onPointerUp(e: ActPointerEvent): void {
    if (!this.held || e.pointerId !== this.activePointerId) return;
    const nt = this.held;
    const b = nt.box;
    this.held = null;
    this.activePointerId = -1;

    const elapsed = performance.now() - this.grabbedAt;
    const moveDist = Math.hypot(e.clientX - this.downClient.x, e.clientY - this.downClient.y);
    const speed = Math.hypot(b.vx, b.vy);
    const pulledOut = Math.hypot(b.x - b.home.x, b.y - b.home.y) > 48;

    if ((elapsed < 280 && moveDist < 18) || speed > 140 || pulledOut) {
      // 강한 던지기에서도 1프레임 경계 점프 없이 부드럽게 감속·페이드되도록 초기 속도를 제어하고 -Z 깊이 퇴장을 섞는다
      b.vx = clamp(b.vx, -165, 240);
      b.vy = clamp(b.vy, -155, 175);
      if (speed < 220) {
        b.vx = rand(80, 195);
        b.vy = clamp(Math.min(b.vy, -85), -135, -45);
        b.w = rand(2.4, 4.6);
      }
      b.state = 'free';
      nt.vz = rand(-4.6, -3.0);
      nt.vrx = rand(-3.2, 3.2);
      nt.vry = rand(2.8, 4.8);
      this.emitClearBurst(this.pxTo3D(b.x), this.pyTo3D(b.y), nt.zPos + 0.1);
      this.onChange?.(this.remaining(), nt.index);
    } else {
      this.restoreHeld(nt);
    }
    this.sys.wake();
  }

  /**
   * 렌더링 직전 자유 비행 슬랩의 8개 3D 코너 정점을 실제 화면 좌표로 투영해
   * 어떤 정점도 #stage-2 슬롯 사각형(특히 상단 rect.top · 좌측 rect.left)을 1px도 넘지 않도록
   * 경계 도달 전에 부드럽게 페이드아웃·소멸시킨다.
   */
  enforceSlotBounds(camera: THREE.PerspectiveCamera, width: number, height: number, rect: DOMRect): void {
    let anyFree = false;
    for (const nt of this.notices) {
      if (nt.box.state === 'free' && nt.group.visible) {
        anyFree = true;
        break;
      }
    }
    if (!anyFree) return;

    this.root.updateMatrixWorld(true);
    const v = this.cornerVec;
    const hardPad = 4; // 슬롯 안쪽 안전 마진 (px)
    const fadeBand = Math.min(96, Math.max(64, Math.min(rect.width, rect.height) * 0.24)); // 넓은 부드러운 페이드 구간

    for (const nt of this.notices) {
      if (nt.box.state !== 'free' || !nt.group.visible) continue;
      const mat = nt.group.matrixWorld;
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;

      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          for (const sz of [-1, 1]) {
            v.set(sx * nt.hw3, sy * nt.hh3, sz * nt.hd3).applyMatrix4(mat).project(camera);
            const px = (v.x * 0.5 + 0.5) * width;
            const py = (-v.y * 0.5 + 0.5) * height;
            if (px < minX) minX = px;
            if (px > maxX) maxX = px;
            if (py < minY) minY = py;
            if (py > maxY) maxY = py;
          }
        }
      }

      const margin = Math.min(minY - rect.top, minX - rect.left, rect.right - maxX, rect.bottom - maxY);
      if (margin <= hardPad) {
        nt.box.state = 'gone';
        nt.fade = 0;
        nt.frontMat.opacity = 0;
        nt.sideMat.opacity = 0;
        nt.ledMat.opacity = 0;
        nt.trimMat.opacity = 0;
        nt.group.visible = false;
      } else if (margin < hardPad + fadeBand) {
        const t = clamp((margin - hardPad) / fadeBand, 0, 1);
        const edgeFade = t * t * (3 - 2 * t); // cubic smoothstep 1 → 0
        const curFade = nt.fade * nt.fade * (3 - 2 * nt.fade);
        const eff = Math.min(curFade, edgeFade);
        nt.fade = Math.min(nt.fade, t);
        nt.group.scale.setScalar(0.82 + 0.18 * eff);
        nt.frontMat.opacity = 0.96 * eff;
        nt.sideMat.opacity = 0.82 * eff;
        nt.ledMat.opacity = eff;
        nt.trimMat.opacity = eff;
      }
    }
  }

  /** pointercancel 시 슬랩을 던지거나 삭제하지 않고 제자리로 안전 복귀시킨다 */
  onPointerCancel(e: ActPointerEvent): void {
    if (!this.held || e.pointerId !== this.activePointerId) return;
    const nt = this.held;
    this.held = null;
    this.activePointerId = -1;
    this.restoreHeld(nt);
    this.sys.wake();
  }

  private restoreHeld(nt: Notice3D): void {
    nt.box.reset();
    nt.zPos = 0.18 + (4 - nt.index) * 0.025;
    nt.rotX = nt.rotY = 0;
  }

  onKeyDown(e: KeyboardEvent): void {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      this.clearOne();
    }
  }

  onContextRestored(): void {
    for (const nt of this.notices) {
      nt.tex.needsUpdate = true;
      nt.frontMat.envMap = this.mats.envMap;
      nt.frontMat.needsUpdate = true;
      nt.sideMat.envMap = this.mats.envMap;
      nt.sideMat.needsUpdate = true;
      nt.trimMat.envMap = this.mats.envMap;
      nt.trimMat.needsUpdate = true;
    }
    this.instanced.instanceMatrix.needsUpdate = true;
    if (this.instanced.instanceColor) this.instanced.instanceColor.needsUpdate = true;
  }

  drawDebug(dbg: DebugContext): void {
    const { ctx, project, rect, fps } = dbg;
    ctx.save();
    // 깔때기 선분 충돌체 (rig 월드 행렬 기준 정밀 일치)
    ctx.strokeStyle = 'rgba(230, 184, 115, 0.85)';
    ctx.lineWidth = 1.5;
    for (const seg of this.funnelSegs) {
      const a = project(this.pxTo3D(seg.ax), this.pyTo3D(seg.ay), 0, this.rig);
      const b = project(this.pxTo3D(seg.bx), this.pyTo3D(seg.by), 0, this.rig);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    // OBB 강체 윤곽 + 모래 하중 벡터
    for (const nt of this.notices) {
      const b = nt.box;
      if (b.state !== 'lodged' && b.state !== 'held') continue;
      const c = b.corners(this.corners);
      ctx.strokeStyle = b.state === 'held' ? '#FF453A' : 'rgba(255, 110, 96, 0.85)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      for (let k = 0; k < 4; k++) {
        const p = project(this.pxTo3D(c[k * 2]), this.pyTo3D(c[k * 2 + 1]), nt.zPos, this.rig);
        if (k === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      ctx.closePath();
      ctx.stroke();

      if (b.contactCount > 0) {
        const p0 = project(this.pxTo3D(b.x), this.pyTo3D(b.y), nt.zPos, this.rig);
        const p1 = project(
          this.pxTo3D(b.x + clamp(b.loadImpulseX * 0.002, -45, 45)),
          this.pyTo3D(b.y + clamp(b.loadImpulseY * 0.002, -45, 45)),
          nt.zPos,
          this.rig,
        );
        ctx.strokeStyle = '#F7DCA8';
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
      }
    }

    // HUD가 깔때기 상단 림을 덮지 않도록 좌측 하단 여백에 배치
    const lines = [
      `ACT 02 · FUNNEL + OBB RIGID BODIES`,
      `FPS: ${fps.toFixed(0)}  GRAINS: ${this.sys.count}  STEP: ${this.sys.lastStepMs.toFixed(2)}ms`,
      `BLOCKED: ${this.remaining()} / 5  FLOW: ${this.flowRate.toFixed(1)} grains/s`,
      `PASSED TOTAL: ${this.flowed}`,
    ];
    drawHudBox(ctx, Math.max(12, rect.left + 8), Math.max(66, rect.bottom - 92), lines);
    ctx.restore();
  }

  reset(): void {
    this.sys.clear();
    this.held = null;
    this.activePointerId = -1;
    this.emitAcc = 0;
    this.flowBins.fill(0);
    this.flowBin = 0;
    this.flowSum = 0;
    this.flowRate = 0;
    this.flowed = 0;
    this.carryTarget = 0;
    this.carryIn = 0;
    this.carryAcc = 0;
    this.dust.clear();
    this.notices.forEach((nt, k) => {
      nt.box.reset();
      nt.zPos = 0.18 + (4 - k) * 0.025;
      nt.vz = nt.rotX = nt.rotY = nt.vrx = nt.vry = 0;
      nt.fade = 1;
      nt.frontMat.opacity = 0.96;
      nt.sideMat.opacity = 0.82;
      nt.ledMat.opacity = 1;
      nt.trimMat.opacity = 1;
      nt.group.scale.setScalar(1);
      nt.group.visible = true;
    });
    this.pulseProgress = 1.0;
    this.pulseMesh.visible = false;
    this.initialized = false;
    this.prewarm();
    this.onChange?.(this.remaining(), -1);
  }

  dispose(): void {
    this.instanced.geometry.dispose();
    this.dust.dispose();
    this.pulseMesh.geometry.dispose();
    this.pulseMat.dispose();
    for (const nt of this.notices) {
      nt.tex.dispose();
      nt.frontMat.dispose();
      nt.sideMat.dispose();
      nt.ledMat.dispose();
      nt.trimMat.dispose();
    }
    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj !== this.instanced) {
        obj.geometry.dispose();
      }
    });
  }
}

export { FONT_MONO };
