// 4막 · 온전한 1분 — "지금, 아무것도 하지 않는 60초."
// 유리 모래시계 안의 고운 모래 1,200알. 처음엔 한쪽 유리구에 고요히 가라앉아 있다.
// [모래시계 뒤집기]를 누르면 유리가 180° 부드럽게 회전하고(로컬 좌표에서 중력이 회전 →
// 모래가 유리벽을 따라 미끄러진다), 목의 게이트가 0.05초마다 정확히 한 알씩 통과를 허가해
// 1,200알 = 60초가 흐른다. 5× 모드는 같은 1,200알을 12초에.
// 완료 판정은 타이머가 아니라 '실제로 목 아래로 빠져나간 알갱이 수(passed)'가 1,200이 되는 순간이다.
// (허가 수 gated 는 시간을 재고, passed 는 물리 위치로 센다 — 마지막 몇 알이 목을 마저 빠져나가야 끝난다.)
// 포인터를 격하게 흔들면 유리가 관성으로 흔들리고(관성력 −a 가 모래에 작용) 고요함 지수가 내려간다.
// 무대 크기가 바뀌면 알갱이 반지름·해시 셀·좌표를 새 유리에 맞게 비례 재계산하고 안전하게 재투영한다.

import {
  COLORS,
  FONT_MONO,
  GRAIN_R_MAX,
  GRAIN_R_MIN,
  GRAINS_PER_MINUTE,
  grainScaleFor,
  SECONDS_PER_GRAIN,
} from '../core/config';
import { Scene, perf, type PointerInfo } from '../core/scene';
import { clamp, easeInOutCubic, rand, TAU } from '../core/util';
import { arrow, DEBUG_ACCENT, DEBUG_FAINT, DEBUG_INK, hud, hudSize, label } from '../physics/debugDraw';
import { FLAG_RELEASED, GrainSystem, randomGrain } from '../physics/grains';
import { HourglassShape } from '../physics/hourglass';

export type HourglassPhase = 'idle' | 'flipping' | 'running' | 'done';

export const PHRASES = [
  '아무 알림도 울리지 않습니다.',
  '생각보다 1분은 넉넉합니다.',
  '손을 멈추니, 시간이 눈에 보입니다.',
  '방금 온전한 1분이 당신의 것이 되었습니다.',
];

const FLIP_DURATION = 1.4;
const GRAVITY = 1800;
/** 알갱이 중심이 목 평면 아래로 반지름의 이 배수만큼 내려가면 '통과'로 센다 (목 가장 좁은 곳을 완전히 지남) */
const PASS_DEPTH = 2;

/** 모래가 한쪽 유리구 면적에서 차지하는 비율 (실제 모래시계처럼 절반 남짓) */
const BULB_FILL = 0.58;

/** 1,200알이 한쪽 유리구의 절반 남짓을 채우도록 알갱이 크기 배율 결정 (최초·리사이즈 모두 같은 식) */
function fitGrainScale(w: number, h: number, H: number, maxHalf: number): number {
  const neckGuess = 2.25 * GRAIN_R_MAX * 0.8;
  const bulb = 2 * H * (neckGuess + (maxHalf - neckGuess) * HourglassShape.meanProfile());
  const rFit = Math.sqrt((BULB_FILL * bulb * 0.8) / (GRAINS_PER_MINUTE * Math.PI));
  return clamp(rFit / ((GRAIN_R_MIN + GRAIN_R_MAX) / 2), 0.55, Math.min(1, grainScaleFor(w, h) + 0.15));
}

export class Act4Hourglass extends Scene {
  readonly sys: GrainSystem;
  shape: HourglassShape | null = null;
  phase: HourglassPhase = 'idle';
  speed: 1 | 5 = 1;
  /** 모래 시간 (0 → 60초) */
  sandTime = 0;
  /** 게이트 통과 허가 수 (gated) — 0.05초(모래 시간)마다 1 */
  released = 0;
  /** 실제로 목 아래로 빠져나간 알갱이 수 (passed) — 물리 위치로 센다 */
  passed = 0;
  /** 이번 1분이 실제로 흐른 시간(초, 배속과 무관한 실제 시간 · 마지막 알이 빠져나갈 때까지) */
  elapsed = 0;
  /** 이번 1분 동안 쓴 배속 순서 (예: [1, 5]) */
  speedPath: (1 | 5)[] = [];
  stillness = 100;
  private scale = 1;
  private cx = 0;
  private cy = 0;
  /** 유리 회전각 (월드) */
  private angle = 0;
  private flipFrom = 0;
  private flipT = 0;
  /** 모래가 있는(위쪽이 될) 유리구: 로컬 y 부호 */
  private upstream: 1 | -1 = 1;
  private initialized = false;
  // 흔들림: 유리 위치 오프셋 스프링
  private ox = 0;
  private oy = 0;
  private ovx = 0;
  private ovy = 0;
  private agitation = 0;
  private glassPad = 0;
  private flowActivity = 0;
  private hovering = false;
  /** 통과 수가 늘지 않은 시간 (목 막힘 감지) */
  private stall = 0;
  private lastPassed = 0;
  onPhase: ((phase: HourglassPhase) => void) | null = null;
  onComplete: (() => void) | null = null;

  constructor(mobile: boolean) {
    super();
    this.mobile = mobile;
    this.sys = new GrainSystem({ capacity: GRAINS_PER_MINUTE, iterations: 3, maxSpeed: 600 });
    // 아래쪽 알갱이를 더 무겁게 풀어 아래 칸에 실제 모래시계처럼 원뿔 더미가 선다 (중력 방향 기준이라 뒤집기 중에도 일관)
    this.sys.massScaling = 0.35;
    this.sys.constraintHook = this.hourglassConstraint;
    this.sys.wallFriction = 0.45;
  }

  /** 남은 시간 (초, 실제 60초 기준) */
  remaining(): number {
    if (this.phase === 'done') return 0;
    return Math.max(0, 60 - this.sandTime);
  }

  phraseIndex(): number {
    return Math.min(3, Math.floor(this.sandTime / 15));
  }

  layout(w: number, h: number, first: boolean): void {
    this.w = w;
    this.h = h;
    this.cx = Math.round(w / 2);
    this.cy = Math.round(h / 2);
    // 180° 회전하는 동안 어떤 각도에서도 무대 밖으로 잘리지 않도록
    // 모래시계 전체(프레임 포함)의 외접원이 무대 안에 들어가게 크기를 정한다.
    const rLim = Math.min(w, h) / 2 - 6;
    const capW = rLim / Math.sqrt(1 + 1.6 * 1.6);
    const frame = 13;
    const H = Math.max(60, Math.round(capW * 1.6 - frame));
    const maxHalf = Math.max(30, capW - 20);
    // 알갱이 크기는 매 레이아웃마다 새 무대 기준으로 다시 정한다 (리사이즈해도 목·유리에 맞는 크기)
    const prevScale = this.scale;
    this.scale = fitGrainScale(w, h, H, maxHalf);
    const rMax = GRAIN_R_MAX * this.scale;
    const neckHalf = rMax * 2.25;
    this.sys.trailWidth = ((GRAIN_R_MIN + GRAIN_R_MAX) / 2) * this.scale * 0.85;
    const prevShape = this.shape;
    this.shape = new HourglassShape(H, maxHalf, neckHalf);
    this.glassPad = 3;
    // 해시 셀 크기 = 새 최대 지름 + 1
    this.sys.configureGrid(-maxHalf - 30, -H - 30, maxHalf + 30, H + 30, rMax);
    if (!first && prevShape && this.initialized && this.sys.count > 0) {
      this.reproject(prevShape, this.scale / prevScale);
    }
  }

  /**
   * 리사이즈: 반지름을 k 배로 바꾸고, 각 알갱이를 '유리 안 상대 위치'(높이 비율, 그 높이의 폭 비율)
   * 그대로 새 유리로 옮긴 뒤 벽 안쪽으로 투영한다. 겹침은 속도를 남기지 않는 완화 스텝으로 푼다.
   */
  private reproject(prev: HourglassShape, k: number): void {
    const shape = this.shape;
    if (!shape) return;
    const sys = this.sys;
    sys.scaleRadii(k);
    const ky = shape.H / prev.H;
    for (let i = 0; i < sys.count; i++) {
      const y0 = sys.y[i];
      const w0 = prev.halfWidth(Math.abs(y0));
      const tx = w0 > 1e-3 ? clamp(sys.x[i] / w0, -1, 1) : 0;
      const r = sys.r[i];
      const lim = shape.H - r - 0.5;
      const y = clamp(y0 * ky, -lim, lim);
      const w1 = shape.halfWidth(Math.abs(y));
      const xl = Math.max(0, w1 - r - 0.5);
      const x = clamp(tx * w1, -xl, xl);
      sys.x[i] = x;
      sys.y[i] = y;
    }
    this.setLocalGravity();
    sys.relax(48, 1 / 120);
    sys.wake();
    this.countPassed();
    this.lastPassed = this.passed;
    this.stall = 0;
    this.touch(true);
  }

  onFirstVisible(): void {
    this.ensureInit();
  }

  prewarm(): void {
    this.ensureInit();
  }

  private ensureInit(): void {
    if (this.initialized || !this.shape) return;
    this.initialized = true;
    this.fillBulb(this.upstream);
  }

  /** 한쪽 유리구(side: 로컬 y 부호)를 1,200알로 채우고 정착시킨다 */
  private fillBulb(side: 1 | -1): void {
    const shape = this.shape;
    if (!shape) return;
    const s = this.scale;
    const sys = this.sys;
    sys.clear();
    const rAvg = ((GRAIN_R_MIN + GRAIN_R_MAX) / 2) * s;
    const dx = rAvg * 2.02;
    const dy = rAvg * 1.76;
    let row = 0;
    while (sys.count < GRAINS_PER_MINUTE && row < 400) {
      const ay = shape.H - rAvg - 0.5 - row * dy;
      if (ay < rAvg * 3) break;
      const hw = shape.halfWidth(ay) - rAvg - 1;
      const off = row % 2 ? dx / 2 : 0;
      for (let x = -hw + off; x <= hw && sys.count < GRAINS_PER_MINUTE; x += dx) {
        const g = randomGrain(s, GRAIN_R_MIN, GRAIN_R_MAX);
        sys.add(x + rand(-0.2, 0.2), ay * side, Math.min(g.r, rAvg * 1.1), g.c);
      }
      row++;
    }
    // 정착 (모래가 있는 쪽이 아래가 되도록 중력 설정)
    this.setLocalGravity();
    for (let k = 0; k < 160; k++) sys.step(1 / 120);
    this.touch(true);
  }

  /** 월드 중력(아래 방향)을 유리 로컬 좌표로 회전 */
  private setLocalGravity(): void {
    const c = Math.cos(this.angle);
    const s = Math.sin(this.angle);
    // R(-angle) · (0, g)
    this.sys.gx = GRAVITY * s;
    this.sys.gy = GRAVITY * c;
  }

  /** 모래시계 뒤집기 — 1분 시작 */
  flip(): boolean {
    this.ensureInit();
    if (this.phase === 'flipping' || this.phase === 'running') return false;
    // 모든 모래가 있는 쪽(현재 아래)이 위로 간다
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
    this.sys.wake();
    if (this.reduced) {
      this.angle = this.flipFrom + Math.PI;
      this.normalizeAngle();
      this.setLocalGravity();
      this.setPhase('running');
    } else {
      this.setPhase('flipping');
    }
    this.touch(true);
    return true;
  }

  private normalizeAngle(): void {
    // 각도는 계속 누적해도 되지만 수치 안정성을 위해 [0, 2π) 로
    this.angle = ((this.angle % TAU) + TAU) % TAU;
  }

  setSpeed(speed: 1 | 5): void {
    this.speed = speed;
    if (this.phase === 'running') this.noteSpeed();
    this.touch(true);
  }

  /** 진행 중 배속이 바뀌면 순서를 기록 (카드에 정직하게 남기기 위해) */
  private noteSpeed(): void {
    if (this.speedPath[this.speedPath.length - 1] !== this.speed) this.speedPath.push(this.speed);
  }

  private setPhase(p: HourglassPhase): void {
    this.phase = p;
    if (p === 'running') this.noteSpeed();
    this.onPhase?.(p);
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
    if (this.initialized) this.fillBulb(1);
    this.onPhase?.('idle');
    this.touch(true);
  }

  // ---------------------------------------------------------------------------
  // 물리
  // ---------------------------------------------------------------------------

  private hourglassConstraint = (): void => {
    const shape = this.shape;
    if (!shape) return;
    shape.constrain(this.sys, this.sys.wallFriction);
    shape.gate(this.sys, this.upstream);
  };

  step(dt: number): void {
    if (!this.initialized || !this.shape) return;
    const sys = this.sys;

    // 1) 뒤집기 회전
    if (this.phase === 'flipping') {
      this.flipT += dt / FLIP_DURATION;
      const t = Math.min(1, this.flipT);
      this.angle = this.flipFrom + Math.PI * easeInOutCubic(t);
      if (t >= 1) {
        this.angle = this.flipFrom + Math.PI;
        this.normalizeAngle();
        this.setPhase('running');
      }
      sys.wake();
    }
    this.setLocalGravity();
    // 5× 모드는 같은 1,200알을 12초에 흘려야 하므로 중력도 조금 강하게(목 통과 시간 단축)
    if (this.speed === 5 && this.phase === 'running') {
      sys.gx *= 1.8;
      sys.gy *= 1.8;
    }

    // 2) 진행: 0.05초(모래 시간)마다 정확히 한 알씩 게이트 통과 허가
    if (this.phase === 'running') {
      this.elapsed += dt;
      this.sandTime = Math.min(60, this.sandTime + dt * this.speed);
      const target =
        this.sandTime >= 60
          ? GRAINS_PER_MINUTE
          : Math.min(GRAINS_PER_MINUTE, Math.floor(this.sandTime / SECONDS_PER_GRAIN) + 1);
      while (this.released < target) {
        const i = this.shape.nearestToGate(sys, this.upstream);
        if (i < 0) {
          this.released = target;
          break;
        }
        sys.flags[i] |= FLAG_RELEASED;
        // 게이트를 떠나는 첫 속도 (목을 빨리 비워 다음 알갱이 자리를 만든다)
        const kick = this.speed === 5 ? 160 : 70;
        sys.addVelocity(i, 0, -this.upstream * kick, dt);
        this.released++;
        this.flowActivity = Math.min(1, this.flowActivity + 0.06);
      }
      if (this.sandTime >= 60) {
        // 60초(모래 시간)가 다 되면 게이트를 완전히 연다 — 완료는 아래에서 실제 통과 수로 판정
        for (let i = 0; i < sys.count; i++) sys.flags[i] |= FLAG_RELEASED;
      }
      // 목 위 알갱이의 아치(막힘)를 깨는 미세 진동
      const neckZone = this.shape.neckHalf * 4;
      for (let i = 0; i < sys.count; i++) {
        if (sys.flags[i] & FLAG_RELEASED) continue;
        const ay = sys.y[i] * this.upstream;
        if (ay > 0 && ay < neckZone && Math.abs(sys.x[i]) < neckZone) {
          sys.x[i] += rand(-0.04, 0.04);
        }
      }
    }

    // 3) 흔들림: 유리 오프셋 스프링, 관성력을 모래에 전달
    const k = 160;
    const c = 13;
    const ax = -k * this.ox - c * this.ovx;
    const ay = -k * this.oy - c * this.ovy;
    this.ovx += ax * dt;
    this.ovy += ay * dt;
    this.ox += this.ovx * dt;
    this.oy += this.ovy * dt;
    const accMag = Math.hypot(ax, ay);
    if (accMag > 30 && !this.reduced) {
      // 월드 가속도를 로컬로 회전하여 반대 방향 관성력
      const cs = Math.cos(this.angle);
      const sn = Math.sin(this.angle);
      const lax = ax * cs + ay * sn;
      const lay = -ax * sn + ay * cs;
      for (let i = 0; i < sys.count; i++) sys.addVelocity(i, -lax * dt * 0.9, -lay * dt * 0.9, dt);
      sys.wake();
    }
    this.agitation *= Math.exp(-dt * 1.5);

    sys.step(dt);
    this.flowActivity *= 0.97;

    // 4) 실제 통과 수 + 완료 판정
    if (this.phase === 'running') {
      this.countPassed();
      if (this.passed > this.lastPassed) {
        this.lastPassed = this.passed;
        this.stall = 0;
      } else {
        this.stall += dt;
      }
      // 허가받은 알갱이가 목에서 머뭇거리면(아치) 유리를 톡 치듯 목 근처만 살짝 흔든다
      if (this.released > this.passed && this.stall > 0.3) this.unjamNeck(dt);
      if (this.sandTime >= 60 && this.passed >= sys.count) {
        this.setPhase('done');
        this.onComplete?.();
      }
    }
  }

  /** 목 평면 아래로 완전히 빠져나간 알갱이 수 (현재 위치 기준) */
  private countPassed(): void {
    const sys = this.sys;
    const up = this.upstream;
    let n = 0;
    for (let i = 0; i < sys.count; i++) if (sys.y[i] * up < -PASS_DEPTH * sys.r[i]) n++;
    this.passed = n;
  }

  /** 목 근처(허가받은) 알갱이에 미세한 옆 흔들림 + 아래 방향 속도 — 막힘이 길수록 조금 더 */
  private unjamNeck(dt: number): void {
    const shape = this.shape;
    if (!shape) return;
    const sys = this.sys;
    const up = this.upstream;
    const zone = shape.neckHalf * 3;
    const k = Math.min(3, 1 + this.stall);
    for (let i = 0; i < sys.count; i++) {
      if (!(sys.flags[i] & FLAG_RELEASED)) continue;
      const s = sys.y[i] * up;
      if (s < -PASS_DEPTH * sys.r[i] || s > zone || Math.abs(sys.x[i]) > zone) continue;
      sys.addVelocity(i, rand(-14, 14) * k, -up * 26 * k, dt);
    }
    sys.wake();
  }

  idle(): boolean {
    if (!this.initialized) return true;
    if (this.phase === 'flipping' || this.phase === 'running') return false;
    if (Math.abs(this.ovx) + Math.abs(this.ovy) + Math.abs(this.ox) + Math.abs(this.oy) > 0.05) return false;
    return this.sys.isAsleep();
  }

  // ---------------------------------------------------------------------------
  // 조작
  // ---------------------------------------------------------------------------

  private overGlass(x: number, y: number): boolean {
    if (!this.shape) return false;
    const dx = x - this.cx;
    const dy = y - this.cy;
    // 회전한 유리의 경계 상자(여유 포함)
    const r = Math.max(this.shape.maxHalf + 30, 40);
    const c = Math.cos(this.angle);
    const s = Math.sin(this.angle);
    const lx = dx * c + dy * s;
    const ly = -dx * s + dy * c;
    return Math.abs(lx) < r && Math.abs(ly) < this.shape.H + 24;
  }

  cursorAt(x: number, y: number): string {
    const can = this.phase === 'idle' || this.phase === 'done';
    return can && this.overGlass(x, y) ? 'pointer' : '';
  }

  onPointerMove(p: PointerInfo): void {
    this.hovering = p.type === 'mouse' && this.overGlass(p.x, p.y);
    if (this.reduced) return;
    const speed = Math.hypot(p.vx, p.vy);
    if (speed < 250) return;
    // 포인터의 거센 움직임 → 유리에 충격 (흔들림)
    const imp = Math.min(1, (speed - 250) / 1800);
    this.ovx += (p.vx / speed) * imp * 70;
    this.ovy += (p.vy / speed) * imp * 50;
    this.agitation = Math.min(1, this.agitation + imp * 0.08);
    if (this.phase === 'running') {
      // 고요함 지수: 거세게 흔들수록 감소 (60초 동안 누적)
      const penalty = Math.max(0, (speed - 700) / 1000) * 0.55;
      this.stillness = clamp(this.stillness - penalty, 0, 100);
    }
    this.sys.wake();
  }

  /** 탭을 떠나는 등 집중이 끊겼을 때 */
  distracted(amount: number): void {
    if (this.phase === 'running') this.stillness = clamp(this.stillness - amount, 0, 100);
  }

  onPointerUp(p: PointerInfo, wasTap: boolean): void {
    if (wasTap && this.overGlass(p.x, p.y)) this.flip();
  }

  onPointerLeave(): void {
    this.hovering = false;
  }

  onKey(e: KeyboardEvent): boolean {
    if (e.key === 'Enter' || e.key === ' ') {
      this.flip();
      return true;
    }
    return false;
  }

  activity(): number {
    return Math.min(1, this.flowActivity + this.agitation * 0.5);
  }

  // ---------------------------------------------------------------------------
  // 그리기
  // ---------------------------------------------------------------------------

  draw(ctx: CanvasRenderingContext2D): void {
    const shape = this.shape;
    if (!shape) return;
    const H = shape.H;
    const mh = shape.maxHalf;
    const pad = this.glassPad;
    ctx.save();
    ctx.translate(this.cx + this.ox, this.cy + this.oy);
    ctx.rotate(this.angle);

    // 유리 (아주 옅은 채움)
    shape.tracePath(ctx, pad + 0.8);
    ctx.fillStyle = 'rgba(255, 253, 248, 0.55)';
    ctx.fill();

    // 고운 모래 (유리 로컬 좌표, 떨어지는 줄기에는 속도 방향 미세 꼬리)
    this.sys.draw(ctx, { trails: !this.reduced });

    // 유리 윤곽
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = 1.6;
    ctx.lineJoin = 'round';
    shape.traceSide(ctx, 1, pad + 0.8);
    ctx.stroke();
    shape.traceSide(ctx, -1, pad + 0.8);
    ctx.stroke();

    // 유리 반사광 (한쪽에 얇은 흰 선 두 줄)
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let k = 0; k <= 24; k++) {
      const y = -H * 0.86 + (H * 0.5 * k) / 24;
      const x = -(shape.halfWidth(Math.abs(y)) - 7);
      if (k === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    for (let k = 0; k <= 16; k++) {
      const y = H * 0.42 + (H * 0.36 * k) / 16;
      const x = -(shape.halfWidth(Math.abs(y)) - 6);
      if (k === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // 나무 프레임: 위·아래 판 + 기둥 두 개
    const capW = mh + 20;
    const capH = 9;
    ctx.fillStyle = COLORS.ink;
    ctx.beginPath();
    ctx.roundRect(-capW, -H - pad - capH - 1, capW * 2, capH, 2.5);
    ctx.roundRect(-capW, H + pad + 1, capW * 2, capH, 2.5);
    ctx.fill();
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(-capW + 7, -H - pad);
    ctx.lineTo(-capW + 7, H + pad);
    ctx.moveTo(capW - 7, -H - pad);
    ctx.lineTo(capW - 7, H + pad);
    ctx.stroke();
    ctx.restore();

    // 마우스를 올리면 뒤집을 수 있다는 미세한 표시
    if (this.hovering && (this.phase === 'idle' || this.phase === 'done') && !this.reduced && this.cy + H + 40 < this.h) {
      ctx.font = `500 10px ${FONT_MONO}`;
      ctx.fillStyle = COLORS.muted;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText('CLICK TO FLIP', this.cx, this.cy + H + 30);
    }

    if (this.debug) this.drawDebug(ctx);
  }

  private drawDebug(ctx: CanvasRenderingContext2D): void {
    const shape = this.shape;
    if (!shape) return;
    ctx.save();
    ctx.translate(this.cx + this.ox, this.cy + this.oy);
    ctx.rotate(this.angle);
    // 프로파일 법선
    ctx.strokeStyle = DEBUG_FAINT;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let k = -10; k <= 10; k++) {
      if (k === 0) continue;
      const y = (shape.H * k) / 10.5;
      const ay = Math.abs(y);
      const w = shape.halfWidth(ay);
      const sl = shape.slope(ay);
      const inv = 1 / Math.sqrt(1 + sl * sl);
      for (const sx of [1, -1]) {
        const x = sx * w;
        const nx = -sx * inv;
        const ny = sl * Math.sign(y) * inv;
        ctx.moveTo(x, y);
        ctx.lineTo(x + nx * 12, y + ny * 12);
      }
    }
    ctx.stroke();
    // 게이트 평면
    ctx.strokeStyle = DEBUG_ACCENT;
    ctx.setLineDash([3, 2]);
    ctx.beginPath();
    ctx.moveTo(-shape.neckHalf - 10, 0);
    ctx.lineTo(shape.neckHalf + 10, 0);
    ctx.stroke();
    ctx.setLineDash([]);
    // 통과 허가받은 알갱이 외곽
    ctx.strokeStyle = DEBUG_INK;
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    for (let i = 0; i < this.sys.count; i++) {
      if (!(this.sys.flags[i] & FLAG_RELEASED)) continue;
      ctx.moveTo(this.sys.x[i] + this.sys.r[i] + 1, this.sys.y[i]);
      ctx.arc(this.sys.x[i], this.sys.y[i], this.sys.r[i] + 1, 0, TAU);
    }
    ctx.stroke();
    // 로컬 중력 벡터
    arrow(ctx, 0, 0, this.sys.gx * 0.03, this.sys.gy * 0.03, DEBUG_ACCENT, 6, 1.4);
    ctx.restore();
    label(ctx, 'gate', this.cx + shape.neckHalf + 16, this.cy);
    this.drawHud(ctx, shape);
  }

  /**
   * [물리 보기] 수치 HUD — 멈춰 선 모래시계(프레임 포함)의 경계 상자 바깥 여백에만 둔다.
   * 왼쪽 여백: 진행 상태(gated 허가 수 · passed 실제 통과 수), 오른쪽 여백: 물리 수치.
   * 여백이 좁으면 '이름 / 값'을 두 줄로 나누고, 그래도 넘치면 글자를 줄인다.
   */
  private drawHud(ctx: CanvasRenderingContext2D, shape: HourglassShape): void {
    const halfW = shape.maxHalf + 20 + 3; // 나무 판 반폭 + 선 두께
    const margin = this.cx - halfW - 8; // 무대 가장자리 ~ 프레임 사이 (사이 간격 8px)
    const deg = (((this.angle * 180) / Math.PI) % 360).toFixed(0);
    const left: [string, string][] = [
      ['ACT 04', 'HOURGLASS'],
      ['phase', `${this.phase} ×${this.speed}`],
      ['sand t', `${this.sandTime.toFixed(1)} s`],
      ['gated', `${this.released}/${GRAINS_PER_MINUTE}`],
      ['passed', `${this.passed}/${GRAINS_PER_MINUTE}`],
    ];
    const right: [string, string][] = [
      ['neck', `${(shape.neckHalf * 2).toFixed(1)} px`],
      ['rate', `1/${+(SECONDS_PER_GRAIN / this.speed).toFixed(3)} s`],
      ['angle', `${deg}°`],
      ['g', `${this.sys.gx.toFixed(0)},${this.sys.gy.toFixed(0)}`],
      ['still', `${this.stillness.toFixed(0)}`],
      ['step', `${this.sys.lastStepMs.toFixed(2)} ms`],
      ['fps', `${perf.fps.toFixed(0)}`],
    ];
    const build = (pairs: [string, string][], split: boolean): string[] =>
      split ? pairs.flatMap(([k, v]) => [k, ` ${v}`]) : pairs.map(([k, v]) => `${k.padEnd(6)} ${v}`);
    const place = (pairs: [string, string][]): { lines: string[]; font: number; w: number } => {
      for (const font of [10, 9, 8]) {
        for (const split of [false, true]) {
          const lines = build(pairs, split);
          const sz = hudSize(ctx, lines, font);
          if (sz.w <= margin && sz.h <= this.h - 12) return { lines, font, w: sz.w };
        }
      }
      const lines = build(pairs, true);
      return { lines, font: 8, w: hudSize(ctx, lines, 8).w };
    };
    const a = place(left);
    const b = place(right);
    // 상자 바깥 모서리가 무대 가장자리에서 4px 안쪽
    hud(ctx, a.lines, 10, 9, a.font);
    hud(ctx, b.lines, this.w - 4 - b.w + 6, 9, b.font);
  }
}
