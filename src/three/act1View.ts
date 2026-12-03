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
  readonly boundsW = 6.2;
  readonly boundsH = 5.4;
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
  private readonly dummy = new THREE.Object3D();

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

    // 2) 볼류메트릭 앰버 빛기둥 (부드러운 경계, 흑요석 좌대 대비 강조)
    const tray3DY = this.pyTo3D(TRAY_Y);
    const beamH = nozzleY - tray3DY + 0.15;
    const beam = createLightBeamMesh(0.14, 2.05, beamH, '#F6CE88', 0.095);
    beam.mesh.position.set(0, (nozzleY + tray3DY) * 0.5, -0.05);
    this.beamMat = beam.material;
    this.rig.add(beam.mesh);

    // 3) 하단 연마된 흑요석 & 황동 눈금 저울 좌대
    const trayRadius = TRAY_HALF * PX_TO_3D + 0.14;
    const plinthGroup = new THREE.Group();
    plinthGroup.position.set(0, tray3DY, 0);

    // 흑요석 메인 디스크
    const topDisc = new THREE.Mesh(new THREE.CylinderGeometry(trayRadius, trayRadius * 1.04, 0.16, 64), mats.obsidian);
    topDisc.position.y = -0.09;
    plinthGroup.add(topDisc);

    // 얇은 황동 상단 테두리 링
    const brassRim = new THREE.Mesh(new THREE.TorusGeometry(trayRadius, 0.026, 16, 72), mats.brass);
    brassRim.rotation.x = Math.PI / 2;
    brassRim.position.y = -0.01;
    plinthGroup.add(brassRim);

    // 하부 스텝 브론즈 받침
    const baseStep = new THREE.Mesh(
      new THREE.CylinderGeometry(trayRadius * 0.86, trayRadius * 0.94, 0.18, 64),
      mats.brassDark,
    );
    baseStep.position.y = -0.25;
    plinthGroup.add(baseStep);

    // 좌대 앞면 황동 눈금 각인 틱 (24개 방사형 마이크로 틱)
    const tickGeo = new THREE.BoxGeometry(0.016, 0.035, 0.065);
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * TAU;
      const major = k % 6 === 0;
      const tick = new THREE.Mesh(tickGeo, mats.brass);
      const rad = trayRadius - 0.06;
      tick.position.set(Math.cos(a) * rad, 0.004, Math.sin(a) * rad);
      tick.rotation.y = -a + Math.PI / 2;
      if (major) tick.scale.set(1.5, 1.4, 1.5);
      plinthGroup.add(tick);
    }

    // 좌대 아래 은은한 커스틱 빛무리
    const caustic = createCausticDisc(trayRadius * 1.28, '#E6B873');
    caustic.mesh.position.set(0, -0.35, 0);
    this.causticMat = caustic.material;
    this.causticMat.uniforms.uIntensity.value = 0.28;
    plinthGroup.add(caustic.mesh);

    this.rig.add(plinthGroup);

    // 4) 3D 석영 금빛 모래 (InstancedMesh)
    const grainGeo = new THREE.OctahedronGeometry(1, 0);
    this.instanced = new THREE.InstancedMesh(grainGeo, mats.sand, this.cap);
    this.instanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.instanced.count = 0;
    this.instanced.frustumCulled = false;
    // 색상 버퍼 초기화
    const initCol = new THREE.Color('#E6B873');
    for (let i = 0; i < this.cap; i++) this.instanced.setColorAt(i, initCol);
    if (this.instanced.instanceColor) this.instanced.instanceColor.needsUpdate = true;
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

    // InstancedMesh 3D 원뿔 볼륨 모래 동기화
    const n = this.sys.count;
    const X = this.sys.x;
    const Y = this.sys.y;
    const R = this.sys.r;
    const C = this.sys.color;
    const ZS = this.sys.zSeed;
    const RS = this.sys.rotSeed;
    const palette = this.mats.sandColors;
    const dummy = this.dummy;

    for (let i = 0; i < n; i++) {
      const wx = this.pxTo3D(X[i]);
      const wy = this.pyTo3D(Y[i]);
      // 아래쪽 더미일수록 원형 단면 깊이 Z가 자연스럽게 둥글게 펼쳐지고, 노즐 낙하 줄기는 가늘게 모인다
      const heightFromTray = Math.max(0, TRAY_Y - Y[i]);
      const inStream = heightFromTray > 130 && Math.abs(X[i] - CX) < 26;
      const radialAvail = Math.sqrt(Math.max(0, TRAY_HALF * TRAY_HALF - (X[i] - CX) * (X[i] - CX)));
      const moundDepth = inStream ? 0.07 : Math.min(radialAvail * PX_TO_3D * 0.42, 0.85) * clamp(1 - heightFromTray / 220, 0.22, 1);
      const wz = ZS[i] * moundDepth;

      const s = R[i] * PX_TO_3D * 1.48;
      dummy.position.set(wx, wy, wz);
      const rot = RS[i];
      dummy.rotation.set(rot, rot * 1.37, rot * 0.71);
      dummy.scale.set(s * 1.08, s * 0.96, s * 1.05);
      dummy.updateMatrix();
      this.instanced.setMatrixAt(i, dummy.matrix);

      const tone = C[i] & 15;
      this.instanced.setColorAt(i, palette[Math.min(palette.length - 1, tone)]);
    }
    this.instanced.count = n;
    this.instanced.instanceMatrix.needsUpdate = true;
    if (this.instanced.instanceColor) this.instanced.instanceColor.needsUpdate = true;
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
      `FPS: ${fps.toFixed(0)}  STEP: ${this.sys.lastStepMs.toFixed(2)}ms`,
      `GRAINS: ${fmtCount(this.sys.count)} / ${fmtCount(GRAINS_PER_MINUTE)} (cap ${this.cap})`,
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
