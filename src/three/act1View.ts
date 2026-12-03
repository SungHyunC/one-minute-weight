// 1막 3D 뷰 · 낙하와 쌓임 — "딱 1분만 보려 했다."
// 공중에 떠 있는 브러시드 황동 미세 슬릿 노즐에서 초당 20알(0.05초/알, 1분 = 1,200알)씩
// 3D 석영 금빛 규사가 볼류메트릭 빛기둥 속으로 떨어져 흑요석·황동 좌대 위에 실제 안식각의 3D 원뿔 언덕을 쌓는다.

import * as THREE from 'three';
import {
  fmtCount,
  FONT_MONO,
  GRAIN_R_MAX,
  GRAIN_R_MIN,
  GRAINS_PER_MINUTE,
  SECONDS_PER_GRAIN,
} from '../core/config';
import { clamp, rand, TAU } from '../core/util';
import { GrainSystem, randomGrain } from '../physics/grains';
import { makeSegment, type Segment } from '../physics/segment';
import { createCausticDisc, createLightBeamMesh, SparkleDust3D } from './atmosphere';
import type { MaterialLibrary } from './materials';
import { createSandInstancedMesh, writeSandInstance } from './sandMesh';
import type { ActPointerEvent, ActView, DebugContext } from './types';

// 정규 물리 공간 (px 단위) → 3D 로컬 좌표 변환
const PHYS_W = 540;
const PHYS_H = 440;
const CX = PHYS_W / 2;
const CY = PHYS_H / 2;
const PX_TO_3D = 0.0112; // 540px ≈ 6.05 3D units

const SLIT_Y = 44;
const TRAY_Y = 382;
const TRAY_HALF = 216;
const LIP_H = 14;

interface Handful {
  x: number;
  y: number;
  left: number;
}

export class Act1View implements ActView {
  readonly id = 1;
  readonly root = new THREE.Group();
  readonly boundsW = 5.65;
  readonly boundsH = 5.35;
  visible = true;
  reduced = false;

  readonly sys: GrainSystem;
  private readonly cap: number;
  private readonly mats: MaterialLibrary;
  private readonly rig = new THREE.Group();
  private readonly instanced: THREE.InstancedMesh;
  private readonly dust: SparkleDust3D;
  private readonly beamMat: THREE.ShaderMaterial;
  private readonly causticMat: THREE.ShaderMaterial;
  private readonly slitGlowMat: THREE.MeshBasicMaterial;

  private floor!: Segment;
  private lipL!: Segment;
  private lipR!: Segment;
  private emitAcc = 0;
  private handfuls: Handful[] = [];
  private pointer = { x: CX, y: CY, vx: 0, vy: 0, t: -1, hover: false };
  private downPos: { x: number; y: number } | null = null;
  private landing = 0;
  private yaw = 0;
  private pitch = 0;

  /** 사용자가 손으로 더한 모래 누계 → 2막 투입구로 이어진다 */
  added = 0;

  constructor(mats: MaterialLibrary, mobile: boolean) {
    this.mats = mats;
    this.cap = mobile ? 1320 : 1650;

    this.sys = new GrainSystem({ capacity: this.cap, iterations: 3, maxSpeed: 580 });
    this.sys.massScaling = 0.35;

    // 정적 경계 (받침대 윗면 + 양쪽 턱)
    this.floor = makeSegment(CX - TRAY_HALF, TRAY_Y, CX + TRAY_HALF, TRAY_Y, {
      radius: 1.6,
      oneSided: true,
      depth: 18,
      tag: 'plinth',
    });
    this.lipL = makeSegment(CX - TRAY_HALF, TRAY_Y, CX - TRAY_HALF, TRAY_Y - LIP_H, { radius: 1.5, tag: 'lip' });
    this.lipR = makeSegment(CX + TRAY_HALF, TRAY_Y, CX + TRAY_HALF, TRAY_Y - LIP_H, { radius: 1.5, tag: 'lip' });
    this.sys.segments.push(this.floor, this.lipL, this.lipR);
    this.sys.configureGrid(-20, -20, PHYS_W + 20, PHYS_H + 20, GRAIN_R_MAX);

    this.root.add(this.rig);

    // 1) 상단 브러시드 황동 미세 슬릿 노즐
    const nozzleY = this.pyTo3D(SLIT_Y);
    const nozzleGroup = new THREE.Group();
    nozzleGroup.position.set(0, nozzleY + 0.36, 0);

    const upperBody = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.34, 0.44, 36), mats.brass);
    upperBody.position.y = 0.24;
    nozzleGroup.add(upperBody);

    const collarRing = new THREE.Mesh(new THREE.TorusGeometry(0.41, 0.032, 14, 40), mats.brass);
    collarRing.rotation.x = Math.PI / 2;
    collarRing.position.y = 0.14;
    nozzleGroup.add(collarRing);

    const taperedTip = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.12, 0.32, 36), mats.brassDark);
    taperedTip.position.y = -0.12;
    nozzleGroup.add(taperedTip);

    const tipRim = new THREE.Mesh(new THREE.TorusGeometry(0.125, 0.018, 12, 32), mats.brass);
    tipRim.rotation.x = Math.PI / 2;
    tipRim.position.y = -0.28;
    nozzleGroup.add(tipRim);

    this.slitGlowMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#FFE6B5'),
      transparent: true,
      opacity: 0.72,
    });
    const slitGlow = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.032, 0.08, 20), this.slitGlowMat);
    slitGlow.position.y = -0.32;
    nozzleGroup.add(slitGlow);

    this.rig.add(nozzleGroup);

    // 2) 화면 상공 끝에서 내려꽂히는 거대 볼류메트릭 황금 빛기둥
    const tray3DY = this.pyTo3D(TRAY_Y);
    const beamH = nozzleY - tray3DY + 2.4;
    const beam = createLightBeamMesh(0.18, 2.32, beamH, '#F6CE88', 0.125);
    beam.mesh.position.set(0, tray3DY + beamH * 0.5 - 0.08, -0.08);
    this.beamMat = beam.material;
    this.rig.add(beam.mesh);

    // 3) 하단 연마된 흑요석 & 황동 천문 눈금 좌대
    const trayRadius = TRAY_HALF * PX_TO_3D + 0.14;
    const plinthGroup = new THREE.Group();
    plinthGroup.position.set(0, tray3DY, 0);

    // 흑요석 메인 디스크
    const topDisc = new THREE.Mesh(new THREE.CylinderGeometry(trayRadius, trayRadius * 1.04, 0.18, 56), mats.obsidian);
    topDisc.position.y = -0.1;
    plinthGroup.add(topDisc);

    // 얇은 황동 상단 테두리 링 + 2개 동심 천문 인레이 링
    const brassRim = new THREE.Mesh(new THREE.TorusGeometry(trayRadius, 0.028, 12, 64), mats.brass);
    brassRim.rotation.x = Math.PI / 2;
    brassRim.position.y = -0.01;
    plinthGroup.add(brassRim);

    for (const frac of [0.76, 0.48]) {
      const inlay = new THREE.Mesh(new THREE.TorusGeometry(trayRadius * frac, 0.009, 8, 56), mats.brassDark);
      inlay.rotation.x = Math.PI / 2;
      inlay.position.y = -0.004;
      plinthGroup.add(inlay);
    }

    // 하부 스텝 브론즈 받침
    const baseStep = new THREE.Mesh(
      new THREE.CylinderGeometry(trayRadius * 0.86, trayRadius * 0.96, 0.2, 56),
      mats.brassDark,
    );
    baseStep.position.y = -0.27;
    plinthGroup.add(baseStep);

    // 좌대 황동 천문 눈금 각인 틱 (36개 방사형 틱을 단일 InstancedMesh로 통합 → 드로우콜 1개!)
    const tickGeo = new THREE.BoxGeometry(0.016, 0.032, 0.072);
    const tickCount = 36;
    const ticksMesh = new THREE.InstancedMesh(tickGeo, mats.brass, tickCount);
    const tmp = new THREE.Object3D();
    for (let k = 0; k < tickCount; k++) {
      const a = (k / tickCount) * TAU;
      const major = k % 6 === 0;
      const rad = trayRadius - 0.07;
      tmp.position.set(Math.cos(a) * rad, 0.004, Math.sin(a) * rad);
      tmp.rotation.set(0, -a + Math.PI / 2, 0);
      if (major) tmp.scale.set(1.55, 1.45, 1.6);
      else tmp.scale.set(1, 1, 1);
      tmp.updateMatrix();
      ticksMesh.setMatrixAt(k, tmp.matrix);
    }
    ticksMesh.instanceMatrix.needsUpdate = true;
    plinthGroup.add(ticksMesh);

    // 좌대 아래 은은한 커스틱 빛무리
    const caustic = createCausticDisc(trayRadius * 1.38, '#E6B873');
    caustic.mesh.position.set(0, -0.38, 0);
    this.causticMat = caustic.material;
    this.causticMat.uniforms.uIntensity.value = 0.34;
    plinthGroup.add(caustic.mesh);

    this.rig.add(plinthGroup);

    // 4) 3D 석영 금빛 모래 (저폴리 8면체 InstancedMesh + Float32Array 직접 쓰기)
    this.instanced = createSandInstancedMesh(mats.sand, this.cap);
    this.rig.add(this.instanced);

    // 5) 쓸어낼 때 피어오르는 3D 금빛 먼지 반짝임
    this.dust = new SparkleDust3D(mobile ? 150 : 260);
    this.rig.add(this.dust.points);

    // 초기 씨앗 모래 몇 알을 바로 흘려 첫 프레임부터 생동감 부여
    this.prewarmInitial();
  }

  private pxTo3D(px: number): number {
    return (px - CX) * PX_TO_3D;
  }

  private pyTo3D(py: number): number {
    return -(py - CY) * PX_TO_3D;
  }

  private prewarmInitial(): void {
    // 첫 진입 시 45알 정도가 이미 쌓이고 떨어지는 중이어서 텅 비어 보이지 않게 한다
    for (let k = 0; k < 42; k++) {
      const g = randomGrain(1, GRAIN_R_MIN, GRAIN_R_MAX);
      this.sys.add(CX + rand(-18, 18), TRAY_Y - 12 - rand(0, 75), g.r, g.c, rand(-10, 10), rand(20, 60));
    }
    for (let s = 0; s < 90; s++) this.sys.step(1 / 120);
  }

  grainCount(): number {
    return this.sys.count;
  }

  secondsWorth(): number {
    return this.sys.count * SECONDS_PER_GRAIN;
  }

  addHandful(x?: number, y?: number): void {
    const px = clamp(x ?? CX + rand(-50, 50), CX - TRAY_HALF + 28, CX + TRAY_HALF - 28);
    const py = clamp(y ?? SLIT_Y + 46, SLIT_Y + 24, TRAY_Y - 110);
    const n = 36;
    if (this.reduced) {
      for (let k = 0; k < n; k++) {
        if (this.sys.count >= this.cap) break;
        const g = randomGrain(1, GRAIN_R_MIN, GRAIN_R_MAX);
        this.sys.add(px + rand(-24, 24), TRAY_Y - 8 - rand(0, 40), g.r, g.c);
        this.added++;
      }
      this.sys.relax(18, 1 / 120);
      return;
    }
    this.handfuls.push({ x: px, y: py, left: n });
    this.dust.emit(this.pxTo3D(px), this.pyTo3D(py), 0.1, 0, 0.25, 0, 8);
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
        this.sys.add(CX + rand(-2.2, 2.2), SLIT_Y + 2, g.r, g.c, rand(-6, 6), 56, dt);
      }
    }

    // 2) 손으로 더한 한 줌 공급
    for (let k = this.handfuls.length - 1; k >= 0; k--) {
      const h = this.handfuls[k];
      const burst = Math.min(h.left, 2);
      for (let b = 0; b < burst; b++) {
        if (this.sys.count < this.cap) {
          const g = randomGrain(1, GRAIN_R_MIN, GRAIN_R_MAX);
          this.sys.add(h.x + rand(-18, 18), h.y + rand(-12, 12), g.r, g.c, rand(-30, 30), rand(20, 70), dt);
          this.added++;
        }
        h.left--;
      }
      if (h.left <= 0) this.handfuls.splice(k, 1);
    }

    // 3) 포인터 브러시로 모래 언덕 쓸어내기
    if (this.pointer.hover && (Math.abs(this.pointer.vx) > 25 || Math.abs(this.pointer.vy) > 25)) {
      const px = this.pointer.x;
      const py = this.pointer.y;
      const br = 36;
      const br2 = br * br;
      let brushed = 0;
      for (let i = 0; i < this.sys.count; i++) {
        const dx = this.sys.x[i] - px;
        const dy = this.sys.y[i] - py;
        const d2 = dx * dx + dy * dy;
        if (d2 > br2) continue;
        const f = 1 - Math.sqrt(d2) / br;
        const kickX = clamp(this.pointer.vx * 0.28, -280, 280) * f;
        const kickY = clamp(this.pointer.vy * 0.22 - 80, -240, 120) * f;
        this.sys.addVelocity(i, kickX * 0.25, kickY * 0.25, dt);
        brushed++;
      }
      if (brushed > 2 && Math.random() < 0.45) {
        this.dust.emit(
          this.pxTo3D(px),
          this.pyTo3D(py),
          0.18,
          clamp(this.pointer.vx * 0.002, -1.2, 1.2),
          0.35 + Math.random() * 0.4,
          0.15,
          Math.min(4, Math.ceil(brushed / 6)),
        );
      }
      this.pointer.vx *= 0.84;
      this.pointer.vy *= 0.84;
    }

    this.sys.step(dt);

    // 좌대 밖으로 넘쳐 떨어진 알갱이 정리
    let fell = 0;
    for (let i = this.sys.count - 1; i >= 0; i--) {
      if (this.sys.y[i] > PHYS_H + 30) {
        this.sys.remove(i);
        fell++;
      }
    }
    this.landing = clamp(this.landing * 0.94 + (this.sys.movingCount / 180) * 0.1 + fell * 0.02, 0, 1);
  }

  sync(elapsed: number, frameDt: number, pointerNdcX: number, pointerNdcY: number): void {
    // 미세 3D 시차 호흡
    const targetYaw = this.reduced ? 0 : pointerNdcX * 0.14;
    const targetPitch = this.reduced ? 0.06 : 0.07 + pointerNdcY * 0.06;
    const lerp = Math.min(1, frameDt * 5);
    this.yaw += (targetYaw - this.yaw) * lerp;
    this.pitch += (targetPitch - this.pitch) * lerp;
    this.rig.rotation.set(this.pitch, this.yaw, 0);

    // 셰이더 업데이트 (모션 줄이기 시 장식 조명·슬릿 맥동 시간 고정)
    const tVisual = this.reduced ? 0 : elapsed;
    this.beamMat.uniforms.uTime.value = tVisual;
    this.causticMat.uniforms.uTime.value = tVisual;
    this.slitGlowMat.opacity = this.reduced ? 0.68 : 0.62 + 0.18 * Math.sin(elapsed * 2.4);

    if (!this.reduced) this.dust.step(frameDt);

    // InstancedMesh 3D 원뿔 볼륨 모래 동기화 (Float32Array 직접 기록 — GC 0회)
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
      const inStream = heightFromTray > 130 && Math.abs(dx) < 26;
      const radialAvail = Math.sqrt(Math.max(0, TRAY_HALF * TRAY_HALF - dx * dx));
      const moundDepth = inStream
        ? 0.07
        : Math.min(radialAvail * PX_TO_3D * 0.42, 0.85) * clamp(1 - heightFromTray / 220, 0.22, 1);
      const wz = ZS[i] * moundDepth;

      const s = R[i] * PX_TO_3D * 1.48;
      const tone = C[i] & 15;
      writeSandInstance(
        matArr,
        colArr,
        i,
        wx,
        wy,
        wz,
        s * 1.08,
        s * 0.96,
        s * 1.05,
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
    // 스크롤을 방해하지 않도록 false 반환 (클릭/탭 판정은 pointerUp에서)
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
    this.instanced.instanceMatrix.needsUpdate = true;
    if (this.instanced.instanceColor) this.instanced.instanceColor.needsUpdate = true;
  }

  drawDebug(dbg: DebugContext): void {
    const { ctx, project, rect, fps } = dbg;
    ctx.save();
    // 받침 선분 경계 투영 (rig 월드 행렬 기준 정밀 일치)
    ctx.strokeStyle = 'rgba(230, 184, 115, 0.85)';
    ctx.lineWidth = 1.5;
    for (const seg of this.sys.segments) {
      const a = project(this.pxTo3D(seg.ax), this.pyTo3D(seg.ay), 0, this.rig);
      const b = project(this.pxTo3D(seg.bx), this.pyTo3D(seg.by), 0, this.rig);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    // HUD 박스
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
    this.dust.clear();
    this.prewarmInitial();
  }

  dispose(): void {
    this.instanced.geometry.dispose();
    this.beamMat.dispose();
    this.causticMat.dispose();
    this.slitGlowMat.dispose();
    this.dust.dispose();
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

  ctx.fillStyle = 'rgba(8, 9, 14, 0.82)';
  ctx.strokeStyle = 'rgba(230, 184, 115, 0.42)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(x, y, bw, bh, 6);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#F7DCA8';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i], x + padX, y + padY + i * lh);
  }
}
