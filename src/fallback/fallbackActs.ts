// WebGL 미지원(--disable-webgl 등) 환경을 위한 순수 JS/물리 폴백 컨트롤러
// WebGL 없이도 1~4막의 모든 버튼·알림 치우기·천칭 계산·1×/5× 모래시계 카운트다운·보관 카드 PNG 저장이 100% 동작한다.

import { GRAINS_PER_MINUTE, MAX_FRAME_DT, SECONDS_PER_GRAIN } from '../core/config';
import { BalanceBeam } from '../physics/balance';
import type { BoxState } from '../physics/rigidBody';
import { NOTICES } from '../three/act2View';
import { SCALE_SECONDS_PER_GRAIN, VALUES } from '../three/act3View';
import type { HourglassPhase } from '../three/act4View';

export interface Act1Controller {
  visible: boolean;
  added: number;
  grainCount(): number;
  secondsWorth(): number;
  addHandful(): void;
  reset(): void;
}

export interface Act2Controller {
  visible: boolean;
  flowed: number;
  onChange: ((remaining: number, clearedIndex: number) => void) | null;
  remaining(): number;
  noticeState(index: number): BoxState;
  flowPerSecond(): number;
  setCarry(total: number): void;
  clearAt(index: number): boolean;
  clearOne(): boolean;
  reset(): void;
}

export interface Act3Controller {
  visible: boolean;
  presetMinutes: number;
  readonly beam: BalanceBeam;
  onChange: (() => void) | null;
  targetGrains(): number;
  leftMinutes(): number;
  selectedIds(): string[];
  grainsInPan(): number;
  setPreset(minutes: number): void;
  toggleValue(id: string, on: boolean): void;
  reset(): void;
}

export interface Act4Controller {
  visible: boolean;
  phase: HourglassPhase;
  speed: 1 | 5;
  stillness: number;
  elapsed: number;
  speedPath: (1 | 5)[];
  onPhase: ((phase: HourglassPhase) => void) | null;
  onComplete: (() => void) | null;
  remaining(): number;
  phraseIndex(): number;
  flip(): boolean;
  setSpeed(speed: 1 | 5): void;
  distracted(penalty: number): void;
  reset(): void;
}

export class FallbackAct1 implements Act1Controller {
  visible = true;
  added = 0;
  private grains = 42;
  private acc = 0;

  grainCount(): number {
    return this.grains;
  }

  secondsWorth(): number {
    return this.grains * SECONDS_PER_GRAIN;
  }

  addHandful(): void {
    this.grains = Math.min(1650, this.grains + 36);
    this.added += 36;
  }

  step(dt: number, reduced: boolean): void {
    if (reduced || this.grains >= 1650) return;
    this.acc += dt / SECONDS_PER_GRAIN;
    const add = Math.floor(this.acc);
    if (add > 0) {
      this.acc -= add;
      this.grains = Math.min(1650, this.grains + add);
    }
  }

  reset(): void {
    this.grains = 42;
    this.added = 0;
    this.acc = 0;
  }
}

export class FallbackAct2 implements Act2Controller {
  visible = true;
  flowed = 0;
  onChange: ((remaining: number, clearedIndex: number) => void) | null = null;
  private states: BoxState[] = NOTICES.map(() => 'lodged');
  private flowRate = 0;
  private flowAcc = 0;

  remaining(): number {
    return this.states.filter((s) => s === 'lodged').length;
  }

  noticeState(index: number): BoxState {
    return this.states[index] ?? 'gone';
  }

  flowPerSecond(): number {
    return this.flowRate;
  }

  setCarry(_total: number): void {
    /* 폴백에서는 유량 계산에 통합 */
  }

  clearAt(index: number): boolean {
    if (this.states[index] !== 'lodged') return false;
    this.states[index] = 'gone';
    this.flowRate = Math.min(160, this.flowRate + 32);
    this.onChange?.(this.remaining(), index);
    return true;
  }

  clearOne(): boolean {
    const idx = this.states.indexOf('lodged');
    if (idx < 0) return false;
    return this.clearAt(idx);
  }

  step(dt: number): void {
    const cleared = NOTICES.length - this.remaining();
    const targetFlow = cleared === 0 ? 0 : cleared === NOTICES.length ? 92 : cleared * 14;
    this.flowRate += (targetFlow - this.flowRate) * Math.min(1, dt * 3);
    if (this.flowRate > 0.5) {
      this.flowAcc += this.flowRate * dt;
      const inc = Math.floor(this.flowAcc);
      if (inc > 0) {
        this.flowAcc -= inc;
        this.flowed += inc;
      }
    }
  }

  reset(): void {
    this.states = NOTICES.map(() => 'lodged');
    this.flowRate = 0;
    this.flowAcc = 0;
    this.flowed = 0;
    this.onChange?.(this.remaining(), -1);
  }
}

export class FallbackAct3 implements Act3Controller {
  visible = true;
  presetMinutes = 47;
  readonly beam = new BalanceBeam(SCALE_SECONDS_PER_GRAIN);
  onChange: (() => void) | null = null;
  private readonly desiredIds = new Set<string>();
  private grains = 0;

  constructor() {
    this.grains = this.targetGrains();
    this.beam.massRight = this.grains;
    this.beam.settleTo(this.beam.equilibrium());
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
    return this.grains;
  }

  setPreset(minutes: number): void {
    this.presetMinutes = minutes;
    this.grains = this.targetGrains();
    this.beam.massRight = this.grains;
    this.onChange?.();
  }

  toggleValue(id: string, on: boolean): void {
    if (on) this.desiredIds.add(id);
    else this.desiredIds.delete(id);
    this.beam.massLeft = (this.leftMinutes() * 60) / SCALE_SECONDS_PER_GRAIN;
    this.onChange?.();
  }

  step(dt: number, reduced: boolean): void {
    this.beam.massRight = this.grains;
    this.beam.massLeft = (this.leftMinutes() * 60) / SCALE_SECONDS_PER_GRAIN;
    if (reduced) {
      this.beam.settleTo(this.beam.equilibrium());
    } else {
      this.beam.step(dt);
    }
  }

  reset(): void {
    this.presetMinutes = 47;
    this.desiredIds.clear();
    this.grains = this.targetGrains();
    this.beam.massRight = this.grains;
    this.beam.massLeft = 0;
    this.beam.settleTo(this.beam.equilibrium());
    this.onChange?.();
  }
}

export class FallbackAct4 implements Act4Controller {
  visible = true;
  phase: HourglassPhase = 'idle';
  speed: 1 | 5 = 1;
  stillness = 100;
  elapsed = 0;
  speedPath: (1 | 5)[] = [];
  onPhase: ((phase: HourglassPhase) => void) | null = null;
  onComplete: (() => void) | null = null;
  private sandTime = 0;

  remaining(): number {
    if (this.phase === 'done') return 0;
    return Math.max(0, 60 - this.sandTime);
  }

  phraseIndex(): number {
    return Math.min(3, Math.floor(this.sandTime / 15));
  }

  flip(): boolean {
    if (this.phase === 'flipping' || this.phase === 'running') return false;
    this.sandTime = 0;
    this.elapsed = 0;
    this.stillness = 100;
    this.speedPath = [this.speed];
    this.phase = 'running';
    this.onPhase?.('running');
    return true;
  }

  setSpeed(speed: 1 | 5): void {
    this.speed = speed;
    if (this.phase === 'running' && this.speedPath[this.speedPath.length - 1] !== speed) {
      this.speedPath.push(speed);
    }
  }

  distracted(penalty: number): void {
    if (this.phase !== 'running') return;
    this.stillness = Math.max(0, this.stillness - penalty);
  }

  step(dt: number): void {
    if (this.phase !== 'running') return;
    this.elapsed += dt;
    this.sandTime = Math.min(60, this.sandTime + dt * this.speed);
    if (this.sandTime >= 60) {
      this.phase = 'done';
      this.onPhase?.('done');
      this.onComplete?.();
    }
  }

  reset(): void {
    this.phase = 'idle';
    this.sandTime = 0;
    this.elapsed = 0;
    this.stillness = 100;
    this.speedPath = [];
    this.onPhase?.('idle');
  }
}

export class FallbackEngine {
  onFrame: (() => void) | null = null;
  reduced = false;
  private running = false;
  private raf = 0;
  private lastTime = 0;

  constructor(
    private readonly a1: FallbackAct1,
    private readonly a2: FallbackAct2,
    private readonly a3: FallbackAct3,
    private readonly a4: FallbackAct4,
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastTime = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }

  stop(): void {
    this.running = false;
    if (this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
  }

  renderOnce(): void {
    this.onFrame?.();
  }

  activity(): number {
    return this.a4.phase === 'running' ? 0.35 : this.a2.flowPerSecond() > 1 ? 0.25 : 0.1;
  }

  private tick = (now: number): void => {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.tick);
    const dt = Math.min(Math.max(0, (now - this.lastTime) / 1000), MAX_FRAME_DT);
    this.lastTime = now;

    this.a1.step(dt, this.reduced);
    this.a2.step(dt);
    this.a3.step(dt, this.reduced);
    this.a4.step(dt);
    this.onFrame?.();
  };
}

export { GRAINS_PER_MINUTE };
