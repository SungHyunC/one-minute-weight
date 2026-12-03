// 4막 3D 뷰 · 온전한 1분 — "지금, 아무것도 하지 않는 60초."
// 이중 곡면 붕규산 유리구 + 샴페인 브러시드 황동 원판 & 3개 건축 기둥 + 바닥 커스틱 반사광.
// 실제 1,200알의 3D 석영 금빛 규사가 해석적 유리 내벽(HourglassShape)과 목 게이트(0.05초/알)를 통과해
// 1,200/1,200알이 물리적으로 완전히 목 아래로 빠져나갔을 때만 1분 완료를 선언한다.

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
import { createCausticDisc, createLightBeamMesh, createPulseRing } from './atmosphere';
import type { MaterialLibrary } from './materials';
import { createSandInstancedMesh, writeSandInstance } from './sandMesh';
import { drawHudBox } from './act1View';
import type { ActPointerEvent, ActView, DebugContext } from './types';

export type HourglassPhase = 'idle' | 'flipping' | 'running' | 'done';

export const PHRASES = [
  '아무 알림도 울리지 않습니다.',
  '생각보다 1분은 넉넉합니다.',
  '손을 멈추니, 시간이 눈에 보입니다.',
  '방금 온전한 1분이 당신의 것이 되었습니다.',
];

const FLIP_DURATION = 1.45;
const GRAVITY = 1800;
/** 알갱이 중심이 목 평면 아래로 반지름의 2배 이상 내려가야 '통과(passed)'로 판정 */
const PASS_DEPTH = 2.0;

// 정규 물리 유리 형상 (1,200알이 한쪽 유리구의 약 56%를 여유 있게 채우며 목 막힘 없이 통과)
const GLASS_H = 142;
const GLASS_MAX_HALF = 86;
const GLASS_NECK_HALF = 4.4;
const PX_TO_3D = 0.0155; // 전체 높이 약 4.4 3D units (프레임 포함 약 5.0)

export class Act4View implements ActView {
  readonly id = 4;
  readonly root = new THREE.Group();
  // 대성당급 압도적 모래시계 스케일 + 180° 회전 외접원 안전 여유 → 데스크톱/모바일/동적 리사이즈 시 0px 잘림
  readonly boundsW = 5.3;
  readonly boundsH = 5.65;
  visible = false;
  reduced = false;

  readonly sys: GrainSystem;
  readonly shape: HourglassShape;

  phase: HourglassPhase = 'idle';
  speed: 1 | 5 = 1;
  sandTime = 0;
  /** 게이트 통과 허가 수 (gated) */
  released = 0;
  /** 실제로 목 아래로 물리 통과한 알갱이 수 (passed) */
  passed = 0;
  elapsed = 0;
  speedPath: (1 | 5)[] = [];
  stillness = 100;

  onPhase: ((phase: HourglassPhase) => void) | null = null;
  onComplete: (() => void) | null = null;
  onFocusChange: ((focus: number, auraBoost: number) => void) | null = null;

  private readonly mats: MaterialLibrary;
  private readonly outerRig = new THREE.Group(); // 시차·검사 기울임·부유
  private readonly spinner = new THREE.Group(); // 180° Z 회전하는 모래시계 본체
  private readonly hitTargets: THREE.Object3D[] = [];
  private readonly instanced: THREE.InstancedMesh;
  private readonly streamMesh: THREE.Mesh;
  private readonly streamMat: THREE.ShaderMaterial;
  private readonly causticMat: THREE.ShaderMaterial;
  private readonly auraBeamMat: THREE.ShaderMaterial;
  private readonly waveMesh: THREE.Mesh;
  private readonly waveMat: THREE.ShaderMaterial;
  private waveProgress = 1.0;
  private readonly warmLight: THREE.PointLight;

  /** 유리 회전각 (rad, 2D 물리 중력 회전과 1:1 동기화) */
  private angle = 0;
  private flipFrom = 0;
  private flipT = 0;
  /** 현재 모래가 담겨 있는(위쪽이 될) 유리구의 로컬 y 부호 */
  private upstream: 1 | -1 = 1;
  private initialized = false;

  // 물리적 목 통과 이력 추적 (이전 스텝 목 위 → 현재 스텝 목 아래 실제 이동만 집계)
  private readonly prevSignedY = new Float32Array(GRAINS_PER_MINUTE);
  private readonly crossedNeck = new Uint8Array(GRAINS_PER_MINUTE);
  private readonly flowBins = new Uint8Array(42);
  private flowBin = 0;
  private flowSum = 0;
  private neckFlowRate = 0;

  // 흔들림 스프링 + 고요함 지수
  private ox = 0;
  private oy = 0;
  private ovx = 0;
  private ovy = 0;
  private agitation = 0;
  private flowActivity = 0;
  private stall = 0;
  private lastPassed = 0;

  // 인터랙션 (3D 검사 틸트 + 클릭 뒤집기 + 포인터 흔들림 감지)
  private inspectYaw = 0;
  private inspectPitch = 0.08;
  private targetYaw = 0;
  private targetPitch = 0.08;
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

    // 1) 3D 이중 곡면 붕규산 유리구 + 브러시드 황동 건축 프레임
    this.buildHourglassMasterpiece();

    // 2) 1,200알 3D 석영 금빛 규사 InstancedMesh (저폴리 8면체 + Float32Array 직접 쓰기)
    this.instanced = createSandInstancedMesh(mats.sand, GRAINS_PER_MINUTE);
    this.spinner.add(this.instanced);

    // 3) 목을 통과하는 가느다란 황금빛 연속 모래 실줄기 글로우 (실제 목 통과 유량에 연동, 표준 오름차순 smoothstep)
    const streamH = GLASS_H * PX_TO_3D * 0.92;
    const streamGeo = new THREE.CylinderGeometry(0.015, 0.011, streamH, 12, 1, true);
    this.streamMat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color('#F7DCA8') },
        uTime: { value: 0 },
        uOpacity: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uTime;
        uniform float uOpacity;
        varying vec2 vUv;
        void main() {
          float fadeEnds = smoothstep(0.0, 0.16, vUv.y) * (1.0 - smoothstep(0.86, 1.0, vUv.y));
          float sparkle = 0.78 + 0.22 * sin(vUv.y * 38.0 + uTime * 14.0);
          gl_FragColor = vec4(uColor * 1.05, fadeEnds * sparkle * uOpacity);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.streamMesh = new THREE.Mesh(streamGeo, this.streamMat);
    this.streamMesh.position.set(0, -streamH * 0.5, 0);
    this.outerRig.add(this.streamMesh);

    // 4) 모래시계 주위의 몽환적 황금빛 오라 (60초 진행도에 따라 서서히 깊어짐)
    const aura = createLightBeamMesh(1.38, 2.08, 5.8, '#F5CE88', 0.052);
    aura.mesh.position.set(0, 0.12, -0.58);
    this.auraBeamMat = aura.material;
    this.root.add(aura.mesh);

    // 4b) 1,200/1,200알 완주 순간 잔잔하게 퍼지는 황홀한 황금빛 파동 링
    const wave = createPulseRing(3.2, '#F7DCA8');
    this.waveMesh = wave.mesh;
    this.waveMat = wave.material;
    this.waveMesh.position.set(0, 0, -0.45);
    this.waveMesh.renderOrder = -2;
    this.root.add(this.waveMesh);

    this.warmLight = new THREE.PointLight('#F2C174', 1.05, 8.2, 1.7);
    this.warmLight.position.set(0.4, 0.25, 1.5);
    this.root.add(this.warmLight);

    // 5) 바닥 흑요석 유리 커스틱 반사 원판
    const baseY = -(GLASS_H * PX_TO_3D + 0.36);
    const caustic = createCausticDisc(2.55, '#F0C074');
    caustic.mesh.position.set(0, baseY, 0);
    this.causticMat = caustic.material;
    this.causticMat.uniforms.uIntensity.value = 0.46;
    this.root.add(caustic.mesh);
  }

  private buildHourglassMasterpiece(): void {
    const H3 = GLASS_H * PX_TO_3D;
    const maxR3 = GLASS_MAX_HALF * PX_TO_3D;
    const glassPad = 0.065;

    // 1) HourglassShape 해석적 프로파일에서 64각 3D 유리구 LatheGeometry 직접 생성
    const samples = 76;
    const pts: THREE.Vector2[] = [];
    for (let k = 0; k <= samples; k++) {
      const py = -GLASS_H + (2 * GLASS_H * k) / samples;
      const r = this.shape.halfWidth(Math.abs(py)) * PX_TO_3D + glassPad;
      const y3 = -py * PX_TO_3D;
      pts.push(new THREE.Vector2(r, y3));
    }
    const glassGeo = new THREE.LatheGeometry(pts, 64);

    // 외벽 굴절 유리
    const glassOuter = new THREE.Mesh(glassGeo, this.mats.glass);
    glassOuter.renderOrder = 3;
    this.spinner.add(glassOuter);
    this.hitTargets.push(glassOuter);

    // 내벽 두께감 반사 셸
    const glassInner = new THREE.Mesh(glassGeo, this.mats.glassInner);
    glassInner.scale.set(0.955, 0.992, 0.955);
    glassInner.renderOrder = 2;
    this.spinner.add(glassInner);

    // 샴페인 프레넬 림 글로우
    const rimGlow = new THREE.Mesh(glassGeo, this.mats.fresnelRim);
    rimGlow.scale.set(1.006, 1.002, 1.006);
    rimGlow.renderOrder = 4;
    this.spinner.add(rimGlow);

    // 2) 상·하단 샴페인 브러시드 황동 원판 (베벨 + 장식 링 + 흑요석 내측 쿠션)
    const capR = maxR3 + 0.34;
    for (const sign of [-1, 1]) {
      const capGroup = new THREE.Group();
      capGroup.position.y = sign * (H3 + 0.12);

      // 메인 황동 원판
      const mainPlate = new THREE.Mesh(new THREE.CylinderGeometry(capR, capR, 0.14, 64), this.mats.brass);
      capGroup.add(mainPlate);
      this.hitTargets.push(mainPlate);

      // 외측 베벨 스텝 원판
      const outerStep = new THREE.Mesh(
        new THREE.CylinderGeometry(capR * 0.94, capR * 0.98, 0.08, 64),
        this.mats.brassDark,
      );
      outerStep.position.y = sign * 0.095;
      capGroup.add(outerStep);

      // 유리 시트 흑요석 완충 링
      const seat = new THREE.Mesh(new THREE.CylinderGeometry(maxR3 * 0.92, maxR3 * 0.92, 0.055, 56), this.mats.obsidian);
      seat.position.y = -sign * 0.085;
      capGroup.add(seat);

      // 미세 장식 황동 테두리 링
      const ring = new THREE.Mesh(new THREE.TorusGeometry(capR + 0.008, 0.022, 14, 72), this.mats.brass);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = -sign * 0.02;
      capGroup.add(ring);

      this.spinner.add(capGroup);
    }

    // 3) 3개의 슬림한 브러시드 황동 건축 기둥 (정면 모래 흐름을 가리지 않는 30° / 150° / 270° 배치)
    // 9개 기둥 칼라를 단일 InstancedMesh로 통합해 드로우콜 8개 절감
    const pillarR = capR - 0.13;
    const pillarH = (H3 + 0.12) * 2;
    const angles = [Math.PI / 6, (5 * Math.PI) / 6, (3 * Math.PI) / 2];
    const collarGeo = new THREE.TorusGeometry(0.052, 0.015, 10, 18);
    const collarMesh = new THREE.InstancedMesh(collarGeo, this.mats.brassDark, 9);
    const tmp = new THREE.Object3D();
    let collarIdx = 0;

    for (const a of angles) {
      const px = Math.cos(a) * pillarR;
      const pz = Math.sin(a) * pillarR;
      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, pillarH, 16), this.mats.brass);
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
    // 혹시 1,200알보다 적게 채워졌으면 남은 알 보충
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

  phraseIndex(): number {
    return Math.min(3, Math.floor(this.sandTime / 15));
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
    this.stillness = 100;
    this.agitation = 0;
    this.flipFrom = this.angle;
    this.flipT = 0;
    this.crossedNeck.fill(0);
    this.flowBins.fill(0);
    this.flowBin = 0;
    this.waveProgress = 1.0;
    this.waveMesh.visible = false;
    this.onFocusChange?.(0, 1.0);
    this.flowSum = 0;
    this.neckFlowRate = 0;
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

  distracted(penalty: number): void {
    if (this.phase !== 'running') return;
    this.stillness = Math.max(0, this.stillness - penalty);
  }

  private hourglassConstraint = (): void => {
    this.shape.constrain(this.sys, this.sys.wallFriction);
    this.shape.gate(this.sys, this.upstream);
  };

  /** 모션 줄이기 단계 전환용 단순 위치 집계 */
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

  /** 일반 물리 모드: 이전 스텝 목 위 → 현재 스텝 목 아래로 실제로 통과한 이력만 집계한다 */
  private recordPhysicalPassages(): number {
    const n = this.sys.count;
    const Y = this.sys.y;
    const R = this.sys.r;
    const F = this.sys.flags;
    const up = this.upstream;
    let newlyPassed = 0;
    let totalPassed = 0;
    for (let i = 0; i < n; i++) {
      const curSigned = Y[i] * up; // > 0 상류, < 0 하류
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

    // 모션 줄이기(접근성 단계 전환 모드)에서도 60초/12초 체험과 완료는 정직하게 동작
    if (this.reduced && this.phase === 'running') {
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

    // 1) 뒤집기 180° 회전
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

    // 흔들림 스프링 복원력 + 모래 관성력
    const kSpring = 95;
    const cDamp = 10;
    const ax = -kSpring * this.ox - cDamp * this.ovx;
    const ay = -kSpring * this.oy - cDamp * this.ovy;
    this.ovx += ax * dt;
    this.ovy += ay * dt;
    this.ox += this.ovx * dt;
    this.oy += this.ovy * dt;
    if (Math.abs(ax) > 1 || Math.abs(ay) > 1) {
      const c = Math.cos(this.angle);
      const s = Math.sin(this.angle);
      sys.gx -= (ax * c + ay * s) * 0.85;
      sys.gy -= (-ax * s + ay * c) * 0.85;
    }

    // 2) 게이트 제어: 정확히 0.05초(모래 시간)마다 1알씩 허가 → 1,200알 = 60.0초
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

      // 순수 물리적 아치 해소 진동 + 종단부 깔때기 경사 유도 (비물리적 좌표 강제 이동 없음!)
      const neckZone = GLASS_NECK_HALF * 5.2;
      for (let i = 0; i < sys.count; i++) {
        if (this.crossedNeck[i] === 1) continue;
        const ay = sys.y[i] * this.upstream;
        if (ay > 0 && ay < neckZone) {
          if (Math.random() < 0.045) {
            sys.addVelocity(i, -sys.x[i] * 2.4 + rand(-20, 20), -this.upstream * 28, dt);
          }
        }
        // 마지막 몇 알이 평평한 유리 어깨에 정체되지 않도록 순수 가속도(addVelocity)로 목 경사를 따라 굴러 내려오게 유도
        if (this.sandTime >= 59.4 && ay > -sys.r[i] * PASS_DEPTH) {
          const boost = this.stall > 0.25 ? 240 : 75;
          const centerPull = clamp(-sys.x[i] * 5.2, -160, 160);
          sys.addVelocity(i, centerPull + rand(-12, 12), -this.upstream * boost, dt);
        }
      }
      sys.wake();
    }

    sys.step(dt);

    // 3) 물리적 목 통과 이력 집계 — 1,200/1,200알 모두가 실제로 목을 지나 내려갔을 때만 완료!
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
        if (!this.reduced) {
          this.waveProgress = 0;
          this.waveMat.uniforms.uProgress.value = 0;
          this.waveMat.uniforms.uIntensity.value = 0.42;
          this.waveMesh.visible = true;
        }
        this.setPhase('done');
        this.onComplete?.();
      }
    } else {
      this.neckFlowRate *= 0.85;
    }

    this.agitation *= 0.92;
    this.flowActivity *= 0.95;
  }

  sync(elapsed: number, frameDt: number, pointerNdcX: number, pointerNdcY: number): void {
    if (!this.initialized) this.ensureInit();

    const lerp = Math.min(1, frameDt * 6);
    const baseYaw = this.reduced ? 0 : pointerNdcX * 0.16 + this.targetYaw;
    const basePitch = this.reduced ? 0.06 : 0.08 + pointerNdcY * 0.08 + this.targetPitch;
    this.inspectYaw += (baseYaw - this.inspectYaw) * lerp;
    this.inspectPitch += (basePitch - this.inspectPitch) * lerp;

    // 뒤집기 중 공중 부유 + 우아한 3D 입체 틸트 (슬롯 경계 안전 범위 내 유지)
    const flipArc = this.phase === 'flipping' ? Math.sin(Math.PI * clamp(this.flipT, 0, 1)) : 0;
    const floatY = this.reduced ? 0 : Math.sin(elapsed * 1.05) * 0.035 + flipArc * 0.14;
    const flipTiltX = flipArc * 0.22;
    const flipTiltY = flipArc * 0.28;

    this.outerRig.position.set(this.ox * PX_TO_3D * 0.6, floatY - this.oy * PX_TO_3D * 0.6, flipArc * 0.18);
    this.outerRig.rotation.set(this.inspectPitch + flipTiltX, this.inspectYaw + flipTiltY, 0);

    // 모래시계 본체 Z축 180° 회전 (물리 중력 각도와 1:1 일치!)
    this.spinner.rotation.z = -this.angle;

    // 1분 진행도에 따라 몽환적 황금 오라와 대성당 몰입 줌인이 서서히 깊어짐 (유리 내부 모래 대비 보존)
    const prog = this.phase === 'done' ? 1 : this.phase === 'running' ? clamp(this.sandTime / 60, 0, 1) : 0.12;
    const tVisual = this.reduced ? 0 : elapsed;
    this.auraBeamMat.uniforms.uTime.value = tVisual;
    this.auraBeamMat.uniforms.uOpacity.value = 0.036 + prog * 0.042;
    this.causticMat.uniforms.uTime.value = tVisual;
    this.causticMat.uniforms.uIntensity.value = 0.34 + prog * 0.26;
    this.warmLight.intensity = 0.9 + prog * 0.55;

    // 뒤집기 중 100% 줌인, 카운트다운 중 서서히 깊어지는 몰입 프레이밍
    const focusVal =
      this.phase === 'flipping'
        ? 0.55 + flipArc * 0.45
        : this.phase === 'running'
          ? 0.45 + prog * 0.35
          : this.phase === 'done'
            ? 0.65
            : 0;
    this.onFocusChange?.(focusVal, 1.0 + prog * 0.42);

    // 1,200/1,200알 완주 순간의 잔잔하고 황홀한 황금빛 파동 애니메이션
    if (!this.reduced && this.waveProgress < 1.0) {
      this.waveProgress = Math.min(1.0, this.waveProgress + frameDt * 0.52);
      this.waveMat.uniforms.uProgress.value = this.waveProgress;
      if (this.waveProgress >= 1.0) {
        this.waveMat.uniforms.uIntensity.value = 0;
        this.waveMesh.visible = false;
      }
    }

    // 가느다란 황금빛 실줄기 밝기를 실제 목 통과 유량(neckFlowRate)에 직접 연동 (입자열보다 과하지 않게 절제)
    const flowNorm = clamp(this.neckFlowRate / (this.speed === 5 ? 95 : 22), 0, 1);
    const targetStreamOp = this.phase === 'running' && !this.reduced ? flowNorm * 0.38 : 0;
    const curOp = this.streamMat.uniforms.uOpacity.value as number;
    this.streamMat.uniforms.uOpacity.value = curOp + (targetStreamOp - curOp) * Math.min(1, frameDt * 10);
    this.streamMat.uniforms.uTime.value = tVisual;
    this.streamMesh.visible = (this.streamMat.uniforms.uOpacity.value as number) > 0.008;

    // 1,200알 3D 석영 금빛 규사 InstancedMesh 동기화 (Float32Array 직접 기록 — GC 0회)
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

      const s = r * PX_TO_3D * 1.52;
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
    if (this.phase === 'running') return clamp(0.28 + this.flowActivity * 0.5, 0, 0.85);
    if (this.phase === 'flipping') return 0.5;
    return 0;
  }

  onPointerDown(e: ActPointerEvent): boolean {
    this.downPos = { x: e.clientX, y: e.clientY };
    // 스크롤을 방해하지 않기 위해 false 반환 (짧은 탭은 onPointerUp에서 뒤집기 실행)
    return false;
  }

  onPointerMove(e: ActPointerEvent): void {
    const now = performance.now();
    // 부드러운 3D 검사 틸트
    this.targetYaw = clamp(e.localX * 0.08, -0.22, 0.22);
    this.targetPitch = clamp(-e.localY * 0.05, -0.14, 0.14);

    // 거센 흔들림 감지 → 모래시계 관성 흔들림 + 고요함 지수 반응
    if (this.lastPtr.t > 0 && this.phase === 'running' && !this.reduced) {
      const dt = Math.max(0.01, (now - this.lastPtr.t) / 1000);
      const vx = (e.clientX - this.lastPtr.x) / dt;
      const vy = (e.clientY - this.lastPtr.y) / dt;
      const spd = Math.hypot(vx, vy);
      if (spd > 680) {
        const excess = Math.min(1, (spd - 680) / 1800);
        this.ovx += clamp(vx * 0.035, -80, 80);
        this.ovy += clamp(vy * 0.035, -80, 80);
        this.agitation = Math.min(1, this.agitation + excess * 0.35);
        this.stillness = Math.max(0, this.stillness - excess * 1.65);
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
      // 모래시계 직접 클릭/탭으로 뒤집기 시작!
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
    this.instanced.instanceMatrix.needsUpdate = true;
    if (this.instanced.instanceColor) this.instanced.instanceColor.needsUpdate = true;
  }

  drawDebug(dbg: DebugContext): void {
    const { ctx, project, rect, fps } = dbg;
    ctx.save();

    // 실제 3D 회전·틸트가 반영된 spinner 월드 행렬로 유리 내벽과 게이트를 정밀 투영
    const toGlass = (px: number, py: number) => project(px * PX_TO_3D, -py * PX_TO_3D, 0, this.spinner);

    ctx.strokeStyle = 'rgba(230, 184, 115, 0.85)';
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

    // 목 게이트 평면 표시
    const gL = toGlass(-GLASS_NECK_HALF * 2.5, 0);
    const gR = toGlass(GLASS_NECK_HALF * 2.5, 0);
    ctx.strokeStyle = '#FF453A';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(gL.x, gL.y);
    ctx.lineTo(gR.x, gR.y);
    ctx.stroke();

    const lines = [
      `ACT 04 · 3D HOURGLASS GATE PHYSICS`,
      `FPS: ${fps.toFixed(0)}  PHASE: ${this.phase.toUpperCase()} (${this.speed}x)`,
      `GATED: ${fmtCount(this.released)} / ${fmtCount(GRAINS_PER_MINUTE)}  PASSED: ${fmtCount(this.passed)} / ${fmtCount(GRAINS_PER_MINUTE)}`,
      `STILLNESS: ${Math.round(this.stillness)}  STEP: ${this.sys.lastStepMs.toFixed(2)}ms`,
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
    this.stillness = 100;
    this.agitation = 0;
    this.angle = 0;
    this.upstream = 1;
    this.ox = this.oy = this.ovx = this.ovy = 0;
    this.targetYaw = this.targetPitch = 0;
    this.crossedNeck.fill(0);
    this.flowBins.fill(0);
    this.flowBin = 0;
    this.waveProgress = 1.0;
    this.waveMesh.visible = false;
    this.onFocusChange?.(0, 1.0);
    this.flowSum = 0;
    this.neckFlowRate = 0;
    if (this.initialized) this.fillBulb(1);
    this.onPhase?.('idle');
  }

  dispose(): void {
    this.instanced.geometry.dispose();
    this.streamMesh.geometry.dispose();
    this.streamMat.dispose();
    this.causticMat.dispose();
    this.auraBeamMat.dispose();
    this.waveMat.dispose();
    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj !== this.instanced && obj !== this.streamMesh) {
        obj.geometry.dispose();
      }
    });
  }
}
