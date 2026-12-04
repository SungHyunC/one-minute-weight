// 1막 3D 뷰 · 수장고 석재 표본 트레이 — "딱 1분만 보려 했다."
// 산화 황동 미세 슬릿 노즐에서 초당 20알(0.05초/알, 1분 = 1,200알)씩 비발광 천연 규사 모래가 떨어져
// 테두리 없는 얕은 무광 현무암 석재 트레이(#2B2824) 위에 실제 안식각의 둔덕을 이룬다.
// 마우스/손가락으로 모래를 쓸면 입자가 날아가는 대신 모래 표면에 실제 홈(trough)과 낮은 둔덕(ridge)이 남는다.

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
import { createContactShadow, type MaterialLibrary } from './materials';
import { createSandInstancedMesh, writeSandInstance } from './sandMesh';
import type { ActPointerEvent, ActView, DebugContext } from './types';

// 정규 물리 공간 (px 단위) → 3D 로컬 좌표 변환
const PHYS_W = 560;
const PHYS_H = 420;
const CX = PHYS_W / 2;
const CY = PHYS_H / 2;
const PX_TO_3D = 0.0112;

const SLIT_Y = 38;
const TRAY_Y = 368;
const TRAY_HALF = 232;
const LIP_H = 16;

interface Handful {
  x: number;
  y: number;
  left: number;
}

export class Act1View implements ActView {
  readonly id = 1;
  readonly root = new THREE.Group();
  readonly boundsW = 6.0;
  readonly boundsH = 4.9;
  visible = true;
  reduced = false;

  readonly sys: GrainSystem;
  private readonly cap: number;
  private readonly mats: MaterialLibrary;
  private readonly rig = new THREE.Group();
  private readonly instanced: THREE.InstancedMesh;
  private readonly shadowTex: THREE.CanvasTexture;
  private readonly shadowMat: THREE.MeshBasicMaterial;

  private floor!: Segment;
  private lipL!: Segment;
  private lipR!: Segment;
  private emitAcc = 0;
  private handfuls: Handful[] = [];
  private pointer = { x: CX, y: CY, vx: 0, vy: 0, t: -1, hover: false };
  private downPos: { x: number; y: number } | null = null;
  private landing = 0;
  private yaw = 0;
  private pitch = 0.09;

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

    // 정적 경계 (얕은 현무암 트레이 바닥 + 좌/우 얕은 턱)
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

    // 1) 상단 절제된 산화 황동 미세 슬릿 노즐 (발광 0)
    const nozzleY = this.pyTo3D(SLIT_Y);
    const nozzleGroup = new THREE.Group();
    nozzleGroup.position.set(0, nozzleY + 0.3, 0);

    const upperBody = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.26, 0.34, 32), mats.brass);
    upperBody.position.y = 0.18;
    nozzleGroup.add(upperBody);

    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.31, 0.022, 12, 36), mats.brassDark);
    collar.rotation.x = Math.PI / 2;
    collar.position.y = 0.08;
    nozzleGroup.add(collar);

    const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.085, 0.28, 32), mats.brassDark);
    tip.position.y = -0.12;
    nozzleGroup.add(tip);

    const tipRim = new THREE.Mesh(new THREE.TorusGeometry(0.088, 0.013, 10, 28), mats.brass);
    tipRim.rotation.x = Math.PI / 2;
    tipRim.position.y = -0.26;
    nozzleGroup.add(tipRim);

    this.rig.add(nozzleGroup);

    // 2) 하단 테두리 없는 얕은 무광 현무암 석재 표본 트레이 (#2B2824)
    const tray3DY = this.pyTo3D(TRAY_Y);
    const innerW = TRAY_HALF * 2 * PX_TO_3D;
    const wallT = 0.09;
    const outerW = innerW + wallT * 2;
    const trayD = 1.95;
    const baseH = 0.16;
    const rimH = LIP_H * PX_TO_3D;

    const trayGroup = new THREE.Group();
    trayGroup.position.set(0, tray3DY, 0);

    // 석재 슬랩 본체 바닥
    const slab = new THREE.Mesh(new THREE.BoxGeometry(outerW, baseH, trayD), mats.basalt);
    slab.position.y = -baseH * 0.5;
    trayGroup.add(slab);

    // 좌·우·후면 얕은 석재 턱 (정면 턱은 아주 낮게 깎아 모래 홈과 둔덕이 온전히 보이도록)
    const sideWallGeo = new THREE.BoxGeometry(wallT, rimH, trayD);
    const leftWall = new THREE.Mesh(sideWallGeo, mats.basalt);
    leftWall.position.set(-outerW * 0.5 + wallT * 0.5, rimH * 0.5, 0);
    trayGroup.add(leftWall);

    const rightWall = new THREE.Mesh(sideWallGeo, mats.basalt);
    rightWall.position.set(outerW * 0.5 - wallT * 0.5, rimH * 0.5, 0);
    trayGroup.add(rightWall);

    const backWall = new THREE.Mesh(new THREE.BoxGeometry(innerW, rimH, wallT), mats.basalt);
    backWall.position.set(0, rimH * 0.5, -trayD * 0.5 + wallT * 0.5);
    trayGroup.add(backWall);

    const frontWall = new THREE.Mesh(new THREE.BoxGeometry(innerW, rimH * 0.42, wallT * 0.8), mats.basalt);
    frontWall.position.set(0, rimH * 0.21, trayD * 0.5 - wallT * 0.4);
    trayGroup.add(frontWall);

    // 트레이 아래 작업대 접촉 그림자 (석회지 #E8E1D4 위에 단단히 안착)
    const shadow = createContactShadow(outerW * 0.62, trayD * 0.72, 0.3, true);
    shadow.mesh.position.set(0.06, -baseH - 0.015, 0.06);
    this.shadowTex = shadow.texture;
    this.shadowMat = shadow.material;
    trayGroup.add(shadow.mesh);

    this.rig.add(trayGroup);

    // 3) 비발광 천연 건조 규사 InstancedMesh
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

  private prewarmInitial(): void {
    // 첫 프레임부터 무광 석재 트레이 위에 바로 쓸어볼 수 있는 풍성한 건조 규사 둔덕이 놓여 있도록 예열
    for (let k = 0; k < 160; k++) {
      const g = randomGrain(1, GRAIN_R_MIN, GRAIN_R_MAX);
      this.sys.add(CX + rand(-54, 54), TRAY_Y - 10 - rand(0, 88), g.r, g.c, rand(-10, 10), rand(20, 60));
    }
    for (let s = 0; s < 140; s++) this.sys.step(1 / 120);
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

    // 3) 모래 쓸기 물리: 공중으로 튀어 오르지 않고 양옆으로 밀려 홈(trough)과 낮은 둔덕(ridge)을 형성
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
        // 커서 중심에서 좌우로 갈라지며 양쪽에 낮은 둔덕을 쌓는 플라우(plough) 힘
        const sideSign = Math.abs(dx) > 2 ? Math.sign(dx) : dirX || 1;
        const ploughX = sideSign * (95 + Math.min(130, spd * 0.16)) * f;
        const dragX = clamp(this.pointer.vx * 0.14, -120, 120) * f;
        // 수직 튀어오름은 강하게 억제(낮은 둔덕 형성에만 필요한 미세 상승만 허용)
        const ridgeLiftY = -clamp(24 + f * 38, 0, 58) * f;
        this.sys.addVelocity(i, (ploughX + dragX) * 0.24, ridgeLiftY * 0.24, dt);
      }
      this.pointer.vx *= 0.82;
      this.pointer.vy *= 0.82;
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
    // 수장고 작업대 위 표본을 살짝 내려다보는 안정적 각도 + 아주 절제된 시차
    const targetYaw = this.reduced ? 0 : pointerNdcX * 0.08;
    const targetPitch = this.reduced ? 0.1 : 0.11 + pointerNdcY * 0.04;
    const lerp = Math.min(1, frameDt * 5);
    this.yaw += (targetYaw - this.yaw) * lerp;
    this.pitch += (targetPitch - this.pitch) * lerp;
    this.rig.rotation.set(this.pitch, this.yaw, 0);

    // 비발광 건조 규사 InstancedMesh 동기화 (Float32Array 직접 쓰기)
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
      const xi = X[i];
      const yi = Y[i];
      const wx = (xi - CX) * PX_TO_3D;
      const wy = -(yi - CY) * PX_TO_3D;
      const heightFromTray = Math.max(0, TRAY_Y - yi);
      const dx = xi - CX;
      const inStream = heightFromTray > 125 && Math.abs(dx) < 24;
      const moundDepth = inStream ? 0.06 : 0.72 * clamp(1 - heightFromTray / 210, 0.24, 1);
      const wz = ZS[i] * moundDepth;

      const s = R[i] * PX_TO_3D * 1.46;
      const tone = C[i] & 15;
      writeSandInstance(
        matArr,
        colArr,
        i,
        wx,
        wy,
        wz,
        s * 1.08,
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
    return this.visible && !this.reduced ? clamp(0.18 + this.landing * 0.45, 0, 0.85) : 0;
  }

  onPointerDown(e: ActPointerEvent): boolean {
    this.downPos = { x: e.clientX, y: e.clientY };
    // 모바일 세로 스크롤을 막지 않도록 false 반환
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
      `ACT 01 · SPATIAL-HASH 3D`,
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
    this.shadowTex.dispose();
    this.shadowMat.dispose();
    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj !== this.instanced) {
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
