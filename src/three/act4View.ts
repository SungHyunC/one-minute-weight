// 4막 3D 뷰 · 순수한 성소 60초 모래시계 — "지금, 아무것도 하지 않는 60초."
// 박물관 공예품 같은 이중 곡면 붕규산 유리 + 방향성 브러시드 산화 황동 원판 & 3개 기둥 + 부드러운 접촉 그림자.
// 비발광 건조 규사 1,200알이 해석적 유리 내벽(HourglassShape)과 목 게이트(0.05초/알)를 통과해
// 1,200/1,200알이 물리적으로 완전히 목 아래로 빠져나갔을 때만 60초 완료를 선언한다.
// (고요함 지수 채점 전면 제거 — 포인터를 흔들면 모래가 미세하게 물리 반응만 할 뿐 평가하지 않는다.)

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

export class Act4View implements ActView {
  readonly id = 4;
  readonly root = new THREE.Group();
  readonly boundsW = 5.3;
  readonly boundsH = 5.65;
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
  private readonly streamMesh: THREE.Mesh;
  private readonly streamMat: THREE.MeshBasicMaterial;
  private readonly shadowTex: THREE.CanvasTexture;
  private readonly shadowMat: THREE.MeshBasicMaterial;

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
    this.sys = new GrainSystem({ capacity: GRAINS_PER_MINUTE, iterations: 3, maxSpeed: 620 });
    this.sys.massScaling = 0.35;
    this.sys.wallFriction = 0.42;
    this.sys.constraintHook = this.hourglassConstraint;
    this.sys.configureGrid(-GLASS_MAX_HALF - 24, -GLASS_H - 24, GLASS_MAX_HALF + 24, GLASS_H + 24, GRAIN_R_MAX);

    this.root.add(this.outerRig);
    this.outerRig.add(this.spinner);

    // 1) 이중 곡면 붕규산 유리구 + 방향성 브러시드 산화 황동 프레임
    this.buildHourglassCraft();

    // 2) 1,200알 비발광 건조 규사 InstancedMesh
    this.instanced = createSandInstancedMesh(mats.sand, GRAINS_PER_MINUTE);
    this.spinner.add(this.instanced);

    // 3) 목 아래로 흐르는 가느다란 비발광 건조 모래 실줄기 (NormalBlending, 실제 neckFlowRate 연동)
    const streamH = GLASS_H * PX_TO_3D * 0.9;
    const streamGeo = new THREE.CylinderGeometry(0.011, 0.008, streamH, 8, 1, true);
    this.streamMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#B59D7B'),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    this.streamMesh = new THREE.Mesh(streamGeo, this.streamMat);
    this.streamMesh.position.set(0, -streamH * 0.5, 0);
    this.streamMesh.visible = false;
    this.outerRig.add(this.streamMesh);

    // 4) 모래시계 아래 부드러운 접촉 그림자
    const baseY = -(GLASS_H * PX_TO_3D + 0.3);
    const shadow = createContactShadow(2.05, 1.55, 0.38, false);
    shadow.mesh.position.set(0.08, baseY, 0.05);
    this.shadowTex = shadow.texture;
    this.shadowMat = shadow.material;
    this.root.add(shadow.mesh);
  }

  private buildHourglassCraft(): void {
    const H3 = GLASS_H * PX_TO_3D;
    const maxR3 = GLASS_MAX_HALF * PX_TO_3D;
    const glassPad = 0.065;

    const samples = 76;
    const pts: THREE.Vector2[] = [];
    for (let k = 0; k <= samples; k++) {
      const py = -GLASS_H + (2 * GLASS_H * k) / samples;
      const r = this.shape.halfWidth(Math.abs(py)) * PX_TO_3D + glassPad;
      const y3 = -py * PX_TO_3D;
      pts.push(new THREE.Vector2(r, y3));
    }
    const glassGeo = new THREE.LatheGeometry(pts, 64);

    // 단일 패스 붕규산 유리 외벽 + 내벽 두께 셸 + 선명한 사광 하이라이트 1줄 (비발광)
    const glassOuter = new THREE.Mesh(glassGeo, this.mats.glass);
    glassOuter.renderOrder = 3;
    this.spinner.add(glassOuter);
    this.hitTargets.push(glassOuter);

    const glassInner = new THREE.Mesh(glassGeo, this.mats.glassInner);
    glassInner.scale.set(0.955, 0.992, 0.955);
    glassInner.renderOrder = 2;
    this.spinner.add(glassInner);

    const glassEdge = new THREE.Mesh(glassGeo, this.mats.glassEdge);
    glassEdge.scale.set(1.004, 1.001, 1.004);
    glassEdge.renderOrder = 4;
    this.spinner.add(glassEdge);

    // 상·하단 방향성 브러시드 산화 황동 원판 + 무광 현무암 유리 시트
    const capR = maxR3 + 0.32;
    for (const sign of [-1, 1]) {
      const capGroup = new THREE.Group();
      capGroup.position.y = sign * (H3 + 0.11);

      const mainPlate = new THREE.Mesh(new THREE.CylinderGeometry(capR, capR, 0.13, 64), this.mats.brass);
      capGroup.add(mainPlate);
      this.hitTargets.push(mainPlate);

      const outerStep = new THREE.Mesh(
        new THREE.CylinderGeometry(capR * 0.94, capR * 0.98, 0.07, 64),
        this.mats.brassDark,
      );
      outerStep.position.y = sign * 0.088;
      capGroup.add(outerStep);

      const seat = new THREE.Mesh(new THREE.CylinderGeometry(maxR3 * 0.92, maxR3 * 0.92, 0.05, 56), this.mats.basalt);
      seat.position.y = -sign * 0.078;
      capGroup.add(seat);

      const ring = new THREE.Mesh(new THREE.TorusGeometry(capR + 0.006, 0.018, 12, 64), this.mats.brassDark);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = -sign * 0.018;
      capGroup.add(ring);

      this.spinner.add(capGroup);
    }

    // 3개의 슬림한 산화 황동 기둥 (정면 목 흐름을 가리지 않는 30° / 150° / 270°)
    const pillarR = capR - 0.12;
    const pillarH = (H3 + 0.11) * 2;
    const angles = [Math.PI / 6, (5 * Math.PI) / 6, (3 * Math.PI) / 2];
    const collarGeo = new THREE.TorusGeometry(0.048, 0.013, 10, 18);
    const collarMesh = new THREE.InstancedMesh(collarGeo, this.mats.brassDark, 9);
    const tmp = new THREE.Object3D();
    let collarIdx = 0;

    for (const a of angles) {
      const px = Math.cos(a) * pillarR;
      const pz = Math.sin(a) * pillarR;
      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, pillarH, 16), this.mats.brass);
      pillar.position.set(px, 0, pz);
      this.spinner.add(pillar);

      for (const cy of [-H3 * 0.95, 0, H3 * 0.95]) {
        tmp.position.set(px, cy, pz);
        tmp.rotation.set(Math.PI / 2, 0, 0);
        tmp.scale.set(1, 1, 1);
        tmp.updateMatrix();
        collarMesh.setMatrixAt(collarIdx++, tmp.matrix);
      }
    }
    collarMesh.instanceMatrix.needsUpdate = true;
    this.spinner.add(collarMesh);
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
    const liftY = this.reduced ? 0 : flipArc * 0.12;
    const flipTiltX = flipArc * 0.18;
    const flipTiltY = flipArc * 0.22;

    this.outerRig.position.set(this.ox * PX_TO_3D * 0.5, liftY - this.oy * PX_TO_3D * 0.5, flipArc * 0.14);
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

    // 실제 목 통과 유량에 연동된 미세 비발광 건조 모래 실줄기
    const flowNorm = clamp(this.neckFlowRate / (this.speed === 5 ? 95 : 22), 0, 1);
    const targetStreamOp = this.phase === 'running' && !this.reduced ? flowNorm * 0.26 : 0;
    this.streamMat.opacity += (targetStreamOp - this.streamMat.opacity) * Math.min(1, frameDt * 10);
    this.streamMesh.visible = this.streamMat.opacity > 0.008;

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
      const hw = Math.max(0.5, this.shape.halfWidth(Math.abs(py)) - r);
      const zAvailPx = Math.sqrt(Math.max(0, hw * hw - px * px));
      const wz = ZS[i] * zAvailPx * PX_TO_3D * 0.78;
      const wx = px * PX_TO_3D;
      const wy = -py * PX_TO_3D;

      const s = r * PX_TO_3D * 1.5;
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
    this.streamMesh.geometry.dispose();
    this.streamMat.dispose();
    this.shadowTex.dispose();
    this.shadowMat.dispose();
    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj !== this.instanced && obj !== this.streamMesh) {
        obj.geometry.dispose();
      }
    });
  }
}
