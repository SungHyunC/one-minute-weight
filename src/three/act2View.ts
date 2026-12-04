// 2막 3D 뷰 · 깔때기 목 측면 클로즈업 — "흘러야 할 시간이 막혔다."
// 투명 붕규산 유리 깔때기 목 안에 5장의 무광 종이 띠(#DDD5C7 + 먹색 글씨 + 산화 적색 #8B3E32 인장 점)가
// 엇갈려 끼어 건조한 규사 모래를 완전히 막고 있다 (초기 누수 0, 유량 0).
// 종이 띠를 잡아 빼거나 탭·Space로 치우면, 마지막 띠가 빠지는 순간 모래가 유리 목을 통해 와르르 쏟아진다.

import * as THREE from 'three';
import { FONT_MONO, GRAIN_R_MAX, GRAIN_R_MIN } from '../core/config';
import { clamp, rand } from '../core/util';
import { GrainSystem, randomGrain } from '../physics/grains';
import { RigidBox, type BoxState } from '../physics/rigidBody';
import { makeSegment, type Segment } from '../physics/segment';
import { createPaperStripTexture, type MaterialLibrary } from './materials';
import { createSandInstancedMesh, writeSandInstance } from './sandMesh';
import { drawHudBox } from './act1View';
import type { ActPointerEvent, ActView, DebugContext } from './types';

export interface NoticeDef {
  label: string;
}

export const NOTICES: NoticeDef[] = [
  { label: '안 읽음 14' },
  { label: '추천 영상 0:58' },
  { label: '특가 마감' },
  { label: '새 댓글' },
  { label: '인기 급상승' },
];

const PHYS_W = 540;
const PHYS_H = 500;
const CX = PHYS_W / 2;
const CY = PHYS_H / 2;
const PX_TO_3D = 0.0114;

const TOP_Y = 52;
const TOP_HALF = 202;
const NECK_Y = 382;
const NECK_HALF = 24;
const SPOUT_END_Y = 442;
const SOURCE_Y = 20;

const TILTS = [0.042, -0.052, 0.036, -0.044, 0.048];
const FLOW_WINDOW = 0.5;
const FLOW_BINS = 60;

interface PaperStrip3D {
  def: NoticeDef;
  index: number;
  box: RigidBox;
  group: THREE.Group;
  hitMesh: THREE.Mesh;
  faceMat: THREE.MeshStandardMaterial;
  edgeMat: THREE.MeshStandardMaterial;
  tex: THREE.CanvasTexture;
  hw3: number;
  hh3: number;
  hd3: number;
  zPos: number;
  vz: number;
  rotX: number;
  rotY: number;
  vrx: number;
  vry: number;
  fade: number;
  jx: number;
  jy: number;
  jt: number;
  contacts: number;
}

export class Act2View implements ActView {
  readonly id = 2;
  readonly root = new THREE.Group();
  readonly boundsW = 5.65;
  readonly boundsH = 5.15;
  visible = false;
  reduced = false;

  readonly sys: GrainSystem;
  private readonly mats: MaterialLibrary;
  private readonly rig = new THREE.Group();
  private readonly instanced: THREE.InstancedMesh;
  private readonly cornerVec = new THREE.Vector3();

  private readonly cap: number;
  private readonly prefillCount: number;
  private readonly carryMax: number;
  private readonly strips: PaperStrip3D[] = [];
  private readonly funnelSegs: Segment[] = [];
  private held: PaperStrip3D | null = null;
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
  private pitch = 0.03;
  private corners: number[] = [];

  onChange: ((remaining: number, clearedIndex: number) => void) | null = null;

  constructor(mats: MaterialLibrary, mobile: boolean) {
    this.mats = mats;
    this.cap = mobile ? 920 : 1420;
    this.prefillCount = mobile ? 560 : 900;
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

    // 1) 투명 붕규산 유리 깔때기 (측면 클로즈업, 단일 패스 유리 + 선명한 사광 하이라이트 1줄)
    this.buildFunnelMesh();

    // 2) 깔때기 목에 엇갈려 끼어 있는 5장의 무광 종이 띠
    this.buildPaperStrips();

    // 3) 비발광 천연 건조 규사 InstancedMesh
    this.instanced = createSandInstancedMesh(mats.sand, this.sys.capacity);
    this.rig.add(this.instanced);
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

    pts.push(new THREE.Vector2(rNeck, ySpout));
    pts.push(new THREE.Vector2(rNeck, yNeck - 0.06));
    const steps = 28;
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const y = yNeck + (yTop - yNeck) * t;
      const r = rNeck + (rTop - rNeck) * Math.pow(t, 0.96);
      pts.push(new THREE.Vector2(r, y));
    }
    pts.push(new THREE.Vector2(rTop + 0.07, yTop + 0.06));

    const latheGeo = new THREE.LatheGeometry(pts, 64);

    // 붕규산 유리 외벽
    const glassOuter = new THREE.Mesh(latheGeo, this.mats.glass);
    glassOuter.renderOrder = 3;
    this.rig.add(glassOuter);

    // 유리 내벽 두께 셸
    const glassInner = new THREE.Mesh(latheGeo, this.mats.glassInner);
    glassInner.scale.set(0.985, 1, 0.985);
    glassInner.renderOrder = 2;
    this.rig.add(glassInner);

    // 얇고 선명한 유리 두께 림 + 좌상단 45° 사광 반사 하이라이트 1줄 (비발광 NormalBlending)
    const glassEdge = new THREE.Mesh(latheGeo, this.mats.glassEdge);
    glassEdge.scale.set(1.003, 1, 1.003);
    glassEdge.renderOrder = 4;
    this.rig.add(glassEdge);

    // 상단·목·주둥이 절제된 산화 황동 링
    const topRing = new THREE.Mesh(new THREE.TorusGeometry(rTop + 0.065, 0.026, 14, 72), this.mats.brass);
    topRing.rotation.x = Math.PI / 2;
    topRing.position.y = yTop + 0.06;
    this.rig.add(topRing);

    const neckRing = new THREE.Mesh(new THREE.TorusGeometry(rNeck + 0.03, 0.022, 12, 48), this.mats.brass);
    neckRing.rotation.x = Math.PI / 2;
    neckRing.position.y = yNeck - 0.03;
    this.rig.add(neckRing);

    const spoutRing = new THREE.Mesh(new THREE.TorusGeometry(rNeck + 0.012, 0.015, 10, 40), this.mats.brassDark);
    spoutRing.rotation.x = Math.PI / 2;
    spoutRing.position.y = ySpout;
    this.rig.add(spoutRing);
  }

  private buildPaperStrips(): void {
    // 5장의 무광 종이 띠를 깔때기 목 내부에 위 → 아래로 엇갈리게 끼워 배치 (초기 누수 0 보장)
    const ys = [110, 154, 198, 242, 286];
    const xOffs = [-9, 10, -8, 9, -5];
    const stripH = 34;

    NOTICES.forEach((def, k) => {
      const y = ys[k];
      const hw = this.funnelHalfAt(y);
      const stripW = clamp(hw * 1.8, 134, 266);
      const x = CX + xOffs[k];
      const box = new RigidBox(x, y, stripW, stripH, TILTS[k], 0.34);

      const tex = createPaperStripTexture(def.label);
      const faceMat = new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.92,
        metalness: 0.0,
        transparent: true,
        opacity: 1,
        envMap: this.mats.envMap,
        envMapIntensity: 0.14,
      });
      const edgeMat = this.mats.paperEdge.clone();
      edgeMat.transparent = true;
      edgeMat.opacity = 1;

      const w3 = stripW * PX_TO_3D;
      const h3 = stripH * PX_TO_3D;
      const d3 = 0.036; // 두꺼운 아카이벌 코튼 종이 띠 두께
      const group = new THREE.Group();

      // BoxGeometry 6면 재질: [right, left, top, bottom, front, back]
      const bodyGeo = new THREE.BoxGeometry(w3, h3, d3);
      const bodyMesh = new THREE.Mesh(bodyGeo, [edgeMat, edgeMat, edgeMat, edgeMat, faceMat, faceMat]);
      bodyMesh.userData.noticeIndex = k;
      group.add(bodyMesh);

      const zPos = 0.22 + (4 - k) * 0.022;
      group.position.set(this.pxTo3D(box.x), this.pyTo3D(box.y), zPos);
      group.rotation.z = -box.angle;
      this.rig.add(group);

      this.strips.push({
        def,
        index: k,
        box,
        group,
        hitMesh: bodyMesh,
        faceMat,
        edgeMat,
        tex,
        hw3: w3 * 0.5 + 0.03,
        hh3: h3 * 0.5 + 0.03,
        hd3: d3 * 0.5 + 0.04,
        zPos,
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

  /** 글꼴 로드 후 종이 띠 텍스처를 고해상도로 재렌더링한다 */
  refreshTextures(): void {
    for (const st of this.strips) {
      const next = createPaperStripTexture(st.def.label);
      st.faceMat.map = next;
      st.faceMat.needsUpdate = true;
      st.tex.dispose();
      st.tex = next;
    }
  }

  prewarm(): void {
    if (this.initialized) return;
    this.initialized = true;
    const n = this.prefillCount;
    for (let k = 0; k < n; k++) {
      const y = TOP_Y + 6 + (k / n) * 22;
      const hw = Math.max(24, this.funnelHalfAt(y) - 36);
      const x = CX + rand(-hw * 0.74, hw * 0.74);
      const g = randomGrain(1, GRAIN_R_MIN, GRAIN_R_MAX);
      this.sys.add(x, y, g.r, g.c);
    }
    for (let s = 0; s < 140; s++) this.sys.step(1 / 120);
    // 사전 정착 중 깔때기 바깥·목 아래 잔류 입자 정리 → 초기 누수 0, 유량 0.0 보장
    for (let i = this.sys.count - 1; i >= 0; i--) {
      const x = this.sys.x[i];
      const y = this.sys.y[i];
      const hw = this.funnelHalfAt(y);
      if (y < TOP_Y - 10 || y > NECK_Y - 8 || Math.abs(x - CX) > hw - 1) {
        this.sys.remove(i);
      }
    }
    this.flowBins.fill(0);
    this.flowSum = 0;
    this.flowRate = 0;
    this.flowed = 0;
  }

  remaining(): number {
    let n = 0;
    for (const st of this.strips) {
      if (st.box.state === 'lodged' || st.box.state === 'held') n++;
    }
    return n;
  }

  noticeState(index: number): BoxState {
    return this.strips[index]?.box.state ?? 'gone';
  }

  flowPerSecond(): number {
    return this.flowRate;
  }

  setCarry(total: number): void {
    const t = Math.min(this.carryMax, Math.max(0, Math.floor(total)));
    if (t > this.carryTarget) this.carryTarget = t;
  }

  clearAt(index: number): boolean {
    const st = this.strips[index];
    if (!st || st.box.state === 'free' || st.box.state === 'gone') return false;
    this.pullOutStrip(st, index % 2 === 0 ? 1 : -1);
    return true;
  }

  clearOne(): boolean {
    for (const st of this.strips) {
      if (st.box.state === 'lodged' || st.box.state === 'held') {
        this.pullOutStrip(st, st.index % 2 === 0 ? 1 : -1);
        return true;
      }
    }
    return false;
  }

  private pullOutStrip(st: PaperStrip3D, dir: -1 | 1): void {
    if (this.held === st) {
      this.held = null;
      this.activePointerId = -1;
    }
    const b = st.box;
    if (this.reduced) {
      b.state = 'gone';
      st.fade = 0;
      st.group.visible = false;
    } else {
      // 종이 띠가 옆으로 쓱 뽑혀 나가는 자연스러운 궤적
      b.state = 'free';
      b.vx = dir * rand(135, 220);
      b.vy = rand(-75, -20);
      b.w = dir * rand(1.6, 3.2);
      st.vz = rand(-3.6, -2.0);
      st.vrx = rand(-2.2, 2.2);
      st.vry = dir * rand(2.4, 4.2);
    }
    this.sys.wake();
    this.onChange?.(this.remaining(), st.index);
  }

  /** PBD 반복마다 호출되는 종이 띠 OBB 충돌 제약 + 하중 전달 */
  private boxConstraint = (iter: number, dt: number): void => {
    const sys = this.sys;
    const n = sys.count;
    const X = sys.x;
    const Y = sys.y;
    const PX = sys.px;
    const PY = sys.py;
    const R = sys.r;
    const IM = sys.im;

    for (const st of this.strips) {
      const b = st.box;
      if (b.state !== 'lodged' && b.state !== 'held') continue;
      // 끼어 있는 상태(lodged)에서는 양쪽 유리벽까지 밀착해 초기 누수 0 보장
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

        if (iter === sys.iterations - 1) {
          const grainMass = 1 / Math.max(0.01, IM[i]);
          const imp = grainMass * (pen / Math.max(1e-4, dt)) * 0.14;
          const jx = -wnx * imp;
          const jy = -wny * imp;
          st.jx += jx;
          st.jy += jy;
          st.jt += (X[i] - bx) * jy - (Y[i] - by) * jx;
          st.contacts++;
        }
      }
    }
  };

  step(dt: number): void {
    if (!this.visible) return;
    if (!this.initialized) this.prewarm();
    if (this.reduced) return;

    // 1) 상단에서 건조 규사 지속 공급 (+ 1막 carry-in 공급)
    if (this.sys.count < this.cap) {
      this.emitAcc += dt * this.emitRate;
      while (this.emitAcc >= 1 && this.sys.count < this.cap) {
        this.emitAcc -= 1;
        const g = randomGrain(1, GRAIN_R_MIN, GRAIN_R_MAX);
        this.sys.add(CX + rand(-34, 34), SOURCE_Y + rand(-4, 4), g.r, g.c, rand(-16, 16), rand(45, 88), dt);
      }
    }
    if (this.carryIn < this.carryTarget && this.sys.count < this.sys.capacity - 4) {
      this.carryAcc += dt * 75;
      while (this.carryAcc >= 1 && this.carryIn < this.carryTarget && this.sys.count < this.sys.capacity - 4) {
        this.carryAcc -= 1;
        this.carryIn++;
        const g = randomGrain(1, GRAIN_R_MIN, GRAIN_R_MAX);
        this.sys.add(CX + rand(-24, 24), SOURCE_Y, g.r, g.c, rand(-14, 14), 78, dt);
      }
    }

    for (const st of this.strips) {
      st.jx = st.jy = st.jt = 0;
      st.contacts = 0;
    }

    this.sys.step(dt);

    for (const st of this.strips) {
      const b = st.box;
      b.loadImpulseX = st.jx;
      b.loadImpulseY = st.jy;
      b.contactCount = st.contacts;
      if (b.state === 'held') {
        b.applyImpulse(st.jx * 0.12, st.jy * 0.12, 0, 0);
        b.step(dt, 920);
      } else if (b.state === 'free') {
        b.step(dt, 620);
        st.zPos += st.vz * dt;
        st.rotX += st.vrx * dt;
        st.rotY += st.vry * dt;
        const localX = this.pxTo3D(b.x);
        const localY = this.pyTo3D(b.y);
        const edgeProx = Math.max(Math.abs(localX) / 2.0, Math.abs(localY) / 1.9);
        let fadeRate = 2.2;
        if (edgeProx > 0.55) {
          const drag = Math.pow(0.08, dt * (edgeProx - 0.45));
          b.vx *= drag;
          b.vy *= drag;
          fadeRate = Math.max(fadeRate, 2.5 + (edgeProx - 0.55) * 9.5);
        }
        st.fade = Math.max(0, st.fade - dt * fadeRate);
        if (st.fade <= 0.008 || b.y > PHYS_H + 120) {
          b.state = 'gone';
          st.fade = 0;
        }
      }
    }

    // 깔때기 목 통과 유량 측정 & 이탈 입자 정리
    let passedStep = 0;
    const allLodged = this.remaining() === NOTICES.length;
    for (let i = this.sys.count - 1; i >= 0; i--) {
      const x = this.sys.x[i];
      const y = this.sys.y[i];
      const r = this.sys.r[i];
      if (y > NECK_Y + 6 && Math.abs(x - CX) <= NECK_HALF + r + 2 && this.sys.aux[i] === 0) {
        this.sys.aux[i] = 1;
        passedStep++;
        this.flowed++;
      }
      const outsideFunnel = allLodged && y > TOP_Y + 8 && Math.abs(x - CX) > this.funnelHalfAt(y) + 8;
      if (outsideFunnel || y > SPOUT_END_Y + 34 || Math.abs(x - CX) > PHYS_W) {
        this.sys.remove(i);
      }
    }
    this.flowSum -= this.flowBins[this.flowBin];
    this.flowBins[this.flowBin] = passedStep;
    this.flowSum += passedStep;
    this.flowBin = (this.flowBin + 1) % FLOW_BINS;
    this.flowRate = this.flowSum / FLOW_WINDOW;
  }

  sync(_elapsed: number, frameDt: number, pointerNdcX: number, pointerNdcY: number): void {
    const targetYaw = this.reduced ? 0 : pointerNdcX * 0.08;
    const targetPitch = this.reduced ? 0.03 : 0.03 + pointerNdcY * 0.04;
    const lerp = Math.min(1, frameDt * 5);
    this.yaw += (targetYaw - this.yaw) * lerp;
    this.pitch += (targetPitch - this.pitch) * lerp;
    this.rig.rotation.set(this.pitch, this.yaw, 0);

    for (const st of this.strips) {
      const b = st.box;
      if (b.state === 'gone') {
        st.group.visible = false;
        continue;
      }
      st.group.visible = true;
      st.group.position.set(this.pxTo3D(b.x), this.pyTo3D(b.y), st.zPos);
      st.group.rotation.set(st.rotX, st.rotY, -b.angle);
      const smoothFade = st.fade * st.fade * (3 - 2 * st.fade);
      st.group.scale.setScalar(b.state === 'free' ? 0.86 + 0.14 * smoothFade : 1);
      st.faceMat.opacity = smoothFade;
      st.edgeMat.opacity = smoothFade;
    }

    // 비발광 건조 규사 동기화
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

      const s = R[i] * PX_TO_3D * 1.44;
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
    return clamp(0.08 + this.flowRate / 120 + this.sys.movingCount / 900, 0, 1);
  }

  private findHitStrip(e: ActPointerEvent): PaperStrip3D | null {
    const hitTargets = this.strips.filter((st) => st.box.state === 'lodged').map((st) => st.hitMesh);
    if (hitTargets.length > 0) {
      const hits = e.raycaster.intersectObjects(hitTargets, false);
      if (hits.length > 0) {
        const idx = hits[0].object.userData.noticeIndex as number | undefined;
        if (idx !== undefined && this.strips[idx]?.box.state === 'lodged') {
          return this.strips[idx];
        }
      }
    }
    const px = CX + e.localX / PX_TO_3D;
    const py = CY - e.localY / PX_TO_3D;
    const pad = e.pointerType === 'touch' ? 12 : 4;
    for (const st of this.strips) {
      if (st.box.state === 'lodged' && st.box.contains(px, py, pad)) {
        return st;
      }
    }
    return null;
  }

  /** non-passive touchstart에서 실제 종이 띠 위 터치만 스크롤을 막도록 판정한다 */
  hitTestTouch(e: ActPointerEvent): boolean {
    return this.held !== null || this.findHitStrip(e) !== null;
  }

  onPointerDown(e: ActPointerEvent): boolean {
    const hit = this.findHitStrip(e);
    if (!hit) return false; // 띠 밖 빈 영역 → 네이티브 스크롤 통과!

    if (this.reduced) {
      this.pullOutStrip(hit, hit.index % 2 === 0 ? 1 : -1);
      return true;
    }

    const px = CX + e.localX / PX_TO_3D;
    const py = CY - e.localY / PX_TO_3D;
    this.held = hit;
    this.activePointerId = e.pointerId;
    this.downClient = { x: e.clientX, y: e.clientY };
    this.grabbedAt = performance.now();
    hit.box.startDrag(px, py);
    hit.zPos = 0.52;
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
    const st = this.held;
    const b = st.box;
    this.held = null;
    this.activePointerId = -1;

    const elapsed = performance.now() - this.grabbedAt;
    const moveDist = Math.hypot(e.clientX - this.downClient.x, e.clientY - this.downClient.y);
    const speed = Math.hypot(b.vx, b.vy);
    const pulledOut = Math.hypot(b.x - b.home.x, b.y - b.home.y) > 46;

    if ((elapsed < 280 && moveDist < 18) || speed > 140 || pulledOut) {
      b.vx = clamp(b.vx, -200, 220);
      b.vy = clamp(b.vy, -135, 145);
      if (speed < 200) {
        const dir = b.x < CX ? -1 : 1;
        b.vx = dir * rand(120, 200);
        b.vy = clamp(Math.min(b.vy, -65), -110, -30);
        b.w = dir * rand(1.8, 3.6);
      }
      b.state = 'free';
      st.vz = rand(-4.0, -2.4);
      st.vrx = rand(-2.4, 2.4);
      st.vry = Math.sign(b.vx || 1) * rand(2.2, 4.0);
      this.onChange?.(this.remaining(), st.index);
    } else {
      this.restoreHeld(st);
    }
    this.sys.wake();
  }

  /** 자유 비행 종이 띠가 #stage-2 슬롯 경계를 1px도 넘지 않도록 경계 도달 전 페이드 소멸 */
  enforceSlotBounds(camera: THREE.PerspectiveCamera, width: number, height: number, rect: DOMRect): void {
    let anyFree = false;
    for (const st of this.strips) {
      if (st.box.state === 'free' && st.group.visible) {
        anyFree = true;
        break;
      }
    }
    if (!anyFree) return;

    this.root.updateMatrixWorld(true);
    const v = this.cornerVec;
    const hardPad = 4;
    const fadeBand = Math.min(96, Math.max(64, Math.min(rect.width, rect.height) * 0.24));

    for (const st of this.strips) {
      if (st.box.state !== 'free' || !st.group.visible) continue;
      const mat = st.group.matrixWorld;
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;

      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          for (const sz of [-1, 1]) {
            v.set(sx * st.hw3, sy * st.hh3, sz * st.hd3).applyMatrix4(mat).project(camera);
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
        st.box.state = 'gone';
        st.fade = 0;
        st.faceMat.opacity = 0;
        st.edgeMat.opacity = 0;
        st.group.visible = false;
      } else if (margin < hardPad + fadeBand) {
        const t = clamp((margin - hardPad) / fadeBand, 0, 1);
        const edgeFade = t * t * (3 - 2 * t);
        const curFade = st.fade * st.fade * (3 - 2 * st.fade);
        const eff = Math.min(curFade, edgeFade);
        st.fade = Math.min(st.fade, t);
        st.group.scale.setScalar(0.84 + 0.16 * eff);
        st.faceMat.opacity = eff;
        st.edgeMat.opacity = eff;
      }
    }
  }

  /** pointercancel 시 종이 띠를 삭제하지 않고 제자리로 복귀 */
  onPointerCancel(e: ActPointerEvent): void {
    if (!this.held || e.pointerId !== this.activePointerId) return;
    const st = this.held;
    this.held = null;
    this.activePointerId = -1;
    this.restoreHeld(st);
    this.sys.wake();
  }

  private restoreHeld(st: PaperStrip3D): void {
    st.box.reset();
    st.zPos = 0.22 + (4 - st.index) * 0.022;
    st.rotX = st.rotY = 0;
  }

  onKeyDown(e: KeyboardEvent): void {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      this.clearOne();
    }
  }

  onContextRestored(): void {
    for (const st of this.strips) {
      st.tex.needsUpdate = true;
      st.faceMat.envMap = this.mats.envMap;
      st.faceMat.needsUpdate = true;
      st.edgeMat.envMap = this.mats.envMap;
      st.edgeMat.needsUpdate = true;
    }
    this.instanced.instanceMatrix.needsUpdate = true;
    if (this.instanced.instanceColor) this.instanced.instanceColor.needsUpdate = true;
  }

  drawDebug(dbg: DebugContext): void {
    const { ctx, project, rect, fps } = dbg;
    ctx.save();
    ctx.strokeStyle = 'rgba(128, 99, 68, 0.9)';
    ctx.lineWidth = 1.5;
    for (const seg of this.funnelSegs) {
      const a = project(this.pxTo3D(seg.ax), this.pyTo3D(seg.ay), 0, this.rig);
      const b = project(this.pxTo3D(seg.bx), this.pyTo3D(seg.by), 0, this.rig);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    for (const st of this.strips) {
      const b = st.box;
      if (b.state !== 'lodged' && b.state !== 'held') continue;
      const c = b.corners(this.corners);
      ctx.strokeStyle = b.state === 'held' ? '#8B3E32' : 'rgba(221, 213, 199, 0.85)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      for (let k = 0; k < 4; k++) {
        const p = project(this.pxTo3D(c[k * 2]), this.pyTo3D(c[k * 2 + 1]), st.zPos, this.rig);
        if (k === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      ctx.closePath();
      ctx.stroke();

      if (b.contactCount > 0) {
        const p0 = project(this.pxTo3D(b.x), this.pyTo3D(b.y), st.zPos, this.rig);
        const p1 = project(
          this.pxTo3D(b.x + clamp(b.loadImpulseX * 0.002, -45, 45)),
          this.pyTo3D(b.y + clamp(b.loadImpulseY * 0.002, -45, 45)),
          st.zPos,
          this.rig,
        );
        ctx.strokeStyle = '#C9B99F';
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
      }
    }

    const lines = [
      `ACT 02 · FUNNEL + PAPER STRIP OBB`,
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
    this.strips.forEach((st, k) => {
      st.box.reset();
      st.zPos = 0.22 + (4 - k) * 0.022;
      st.vz = st.rotX = st.rotY = st.vrx = st.vry = 0;
      st.fade = 1;
      st.faceMat.opacity = 1;
      st.edgeMat.opacity = 1;
      st.group.scale.setScalar(1);
      st.group.visible = true;
    });
    this.initialized = false;
    this.prewarm();
    this.onChange?.(this.remaining(), -1);
  }

  dispose(): void {
    this.instanced.geometry.dispose();
    for (const st of this.strips) {
      st.tex.dispose();
      st.faceMat.dispose();
      st.edgeMat.dispose();
    }
    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj !== this.instanced) {
        obj.geometry.dispose();
      }
    });
  }
}

export { FONT_MONO };
