// 3막 · 하루의 무게 — "1분이 하루에 47번 모이면."
// 토크 기반 천칭: 오른쪽 접시에는 선택한 시간만큼의 '실제 모래 입자'가 쏟아져 쌓이고
// (고운 모래 1알 = 10초), 왼쪽 접시에는 그 시간으로 할 수 있었던 일(가치 블록)이 떨어져 쌓인다.
// 저울대는 두 하중의 실시간 토크 차이 + 복원 토크 + 감쇠로 출렁이다 균형을 찾는다.
// 접시는 움직이는 운동학 선분이라 모래가 접시와 함께 오르내린다.

import { COLORS, FONT_MONO, FONT_SANS, GRAIN_R_MAX, GRAIN_R_MIN, grainScaleFor } from '../core/config';
import { Scene, perf } from '../core/scene';
import { formatMinutes, rand, TAU } from '../core/util';
import { BalanceBeam } from '../physics/balance';
import { arcArrow, arrow, DEBUG_ACCENT, DEBUG_FAINT, DEBUG_INK, drawSegments, hud, label } from '../physics/debugDraw';
import { FLAG_COUNTED, FLAG_FADING, GrainSystem, randomGrain } from '../physics/grains';
import { makeSegment, translateSegment, type Segment } from '../physics/segment';

/** 이 저울에서 모래 1알 = 10초 (1·2·4막과 같은 고운 모래로, 2시간 14분 = 804알) */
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
  /** 칩 라벨 */
  chip: string;
  /** 저울 위 블록 라벨 */
  short: string;
  /** 문장 속 목적어 */
  obj: string;
  /** 4막 보관 카드의 한 줄 다짐 추천 (3막에서 고른 일이 카드로 이어진다) */
  pledge: string;
  minutes: number;
}

export const VALUES: ValueDef[] = [
  { id: 'coffee', chip: '따뜻한 커피 한 잔', short: '커피', obj: '따뜻한 커피 한 잔', pledge: '따뜻한 커피 한 잔은 화면 없이 마시기', minutes: 10 },
  { id: 'book', chip: '책 15쪽 읽기', short: '책 15쪽', obj: '책 15쪽', pledge: '오늘은 책 15쪽 읽고 잠들기', minutes: 20 },
  { id: 'walk', chip: '동네 한 바퀴 산책', short: '산책', obj: '산책 한 바퀴', pledge: '저녁에는 동네 한 바퀴 걷기', minutes: 30 },
  { id: 'call', chip: '오래 미룬 안부 전화', short: '안부 전화', obj: '안부 전화 한 통', pledge: '미뤄 둔 안부 전화 한 통 걸기', minutes: 15 },
  { id: 'focus', chip: '깊은 몰입 한 번', short: '깊은 몰입', obj: '깊은 몰입 한 번', pledge: '하루 한 번은 알림 끄고 깊이 몰입하기', minutes: 45 },
];

interface ValueBlock {
  def: ValueDef;
  w: number;
  h: number;
  /** 왼쪽 접시 로컬 좌표 (블록 윗변) */
  y: number;
  vy: number;
  xOff: number;
  tilt: number;
  state: 'falling' | 'landed' | 'leaving';
  alpha: number;
  /** 쌓였을 때의 목표 위치 (접시 로컬 y) */
  rest: number;
}

const BOWL_SEGS = 14;

export class Act3Balance extends Scene {
  readonly sys: GrainSystem;
  readonly beam = new BalanceBeam(SCALE_SECONDS_PER_GRAIN);
  private scale = 1;
  private cx = 0;
  private pivotY = 0;
  private half = 200; // 저울대 반길이
  private stringLen = 100;
  private bowlHW = 80;
  private bowlDepth = 44;
  private baseY = 0;
  private bowlLocal: { ax: number; ay: number; bx: number; by: number }[] = [];
  private bowlSegs: Segment[] = [];
  private rightX = 0;
  private rightY = 0;
  private leftX = 0;
  private leftY = 0;
  private spoutX = 0;
  private pourAcc = 0;
  /** 붓는 속도 (grains/s) — 804알(2시간 14분)도 2초 남짓에 */
  private readonly pourRate = 450;
  presetMinutes = 47;
  private blocks: ValueBlock[] = [];
  private landingActivity = 0;
  /** 상태 변화 알림 (DOM 요약 문장 갱신) */
  onChange: (() => void) | null = null;
  private lastReported = '';

  constructor(mobile: boolean) {
    super();
    this.mobile = mobile;
    this.sys = new GrainSystem({ capacity: 1100, iterations: 3, maxSpeed: 600 });
    // 접시 안 더미가 고운 모래답게 둥근 언덕으로 서도록 (1막과 같은 질량 스케일링)
    this.sys.massScaling = 0.35;
  }

  targetGrains(): number {
    return Math.round((this.presetMinutes * 60) / SCALE_SECONDS_PER_GRAIN);
  }

  leftMinutes(): number {
    let m = 0;
    for (const b of this.blocks) if (b.state !== 'leaving') m += b.def.minutes;
    return m;
  }

  selectedIds(): string[] {
    return this.blocks.filter((b) => b.state !== 'leaving').map((b) => b.def.id);
  }

  /** 오른쪽 접시에 실제로 담긴 모래 알 수 */
  grainsInPan(): number {
    let n = 0;
    for (let i = 0; i < this.sys.count; i++) if (this.sys.flags[i] & FLAG_COUNTED && !(this.sys.flags[i] & FLAG_FADING)) n++;
    return n;
  }

  layout(w: number, h: number, first: boolean): void {
    this.w = w;
    this.h = h;
    // 리사이즈 전 접시 기준점 (모래를 새 접시로 옮기기 위해)
    const prevScale = this.scale;
    const prevBowlHW = this.bowlHW;
    const prevRightX = this.rightX;
    const prevRightY = this.rightY;

    // 매 레이아웃마다 새 무대 기준으로 다시 계산한다 (첫 레이아웃 값을 들고 다니지 않음)
    const margin = 8; // 접시 바깥 끝 ~ 캔버스 가장자리 최소 여백
    const minGap = 26; // 접시 안쪽 끝 ~ 가운데 기둥 사이 최소 간격 (저울대 최소 길이 = bowlHW + minGap)
    const maxGrains = Math.round((134 * 60) / SCALE_SECONDS_PER_GRAIN); // 2시간 14분 = 804알
    // 폭 제약: halfBeam + bowlHW + margin <= w/2 이면서 halfBeam >= bowlHW + minGap
    //        → bowlHW <= (w/2 − margin − minGap) / 2
    const bowlMax = Math.max(24, Math.floor((w / 2 - margin - minGap) / 2));
    const hwNeedAt = (scale: number): number => {
      const rAvg = ((GRAIN_R_MIN + GRAIN_R_MAX) / 2) * scale;
      // 여유 25%: 고운 모래 더미가 접시 가장자리를 넘어 흘러내리지 않도록
      const need = ((maxGrains * Math.PI * rAvg * rAvg) / 0.8) * 1.25;
      return Math.sqrt(need / 1.44);
    };
    let s = grainScaleFor(w, h);
    // 좁은 무대에서 804알이 접시에 들어가지 않으면 알갱이를 줄인다 (접시를 키워 폭 제약을 깨지 않음)
    const hwNeed0 = hwNeedAt(s);
    if (hwNeed0 > bowlMax) s = Math.max(0.45, s * (bowlMax / hwNeed0));
    this.scale = s;
    this.sys.trailWidth = ((GRAIN_R_MIN + GRAIN_R_MAX) / 2) * s * 0.85;
    const hwNeed = hwNeedAt(s);
    this.cx = Math.round(w / 2);
    this.bowlHW = Math.round(Math.min(bowlMax, Math.max(hwNeed, Math.min(96, w * 0.13))));
    this.half = Math.round(Math.max(this.bowlHW + minGap, Math.min(w / 2 - margin - this.bowlHW, 268)));
    // 최종 제약은 절대 덮어쓰지 않는다: 넘치면 저울대 → 접시 순으로 줄인다
    if (this.half + this.bowlHW + margin > w / 2) {
      this.half = Math.floor(w / 2 - margin - this.bowlHW);
      if (this.half < this.bowlHW + minGap) {
        this.bowlHW = Math.max(12, Math.floor((w / 2 - margin - minGap) / 2));
        this.half = Math.floor(w / 2 - margin - this.bowlHW);
      }
    }
    this.bowlDepth = Math.round(this.bowlHW * 0.62);
    this.pivotY = Math.round(Math.max(70, h * 0.27));
    this.stringLen = Math.round(Math.min(150, h * 0.22));
    this.baseY = Math.round(h - Math.max(30, h * 0.06));

    // 접시 곡선(반타원)을 선분으로 근사 — 왼쪽 가장자리 → 바닥 → 오른쪽 가장자리
    this.bowlLocal = [];
    const pts: [number, number][] = [];
    for (let k = 0; k <= BOWL_SEGS; k++) {
      const a = Math.PI - (Math.PI * k) / BOWL_SEGS; // π → 0
      pts.push([Math.cos(a) * this.bowlHW, Math.sin(a) * this.bowlDepth]);
    }
    for (let k = 0; k < BOWL_SEGS; k++) {
      this.bowlLocal.push({ ax: pts[k][0], ay: pts[k][1], bx: pts[k + 1][0], by: pts[k + 1][1] });
    }
    this.sys.segments.length = 0;
    this.bowlSegs = this.bowlLocal.map((l) =>
      makeSegment(l.ax, l.ay, l.bx, l.by, { radius: 1.5, oneSided: true, depth: 10, tag: 'bowl' }),
    );
    this.sys.segments.push(...this.bowlSegs);
    // 해시 셀 = 새 최대 지름 + 1
    this.sys.configureGrid(-30, -40, w + 30, h + 40, GRAIN_R_MAX * s);
    this.updateHangPoints(true);
    this.spoutX = this.rightX;
    if (!first && this.sys.count > 0 && prevBowlHW > 0) {
      // 리사이즈: 접시 안 모래를 '접시 기준 상대 위치' 그대로 새 접시로 옮기고 반지름도 비례 조정
      const kPos = this.bowlHW / prevBowlHW;
      this.sys.scaleRadii(s / prevScale);
      for (let i = 0; i < this.sys.count; i++) {
        const nx = this.rightX + (this.sys.x[i] - prevRightX) * kPos;
        const ny = this.rightY + (this.sys.y[i] - prevRightY) * kPos;
        this.sys.x[i] = nx;
        this.sys.y[i] = ny;
      }
      this.sys.relax(24, 1 / 120);
      this.sys.wake();
    }
    for (const b of this.blocks) this.sizeBlock(b);
    this.restackBlocks(true);
  }

  /** 현재 레이아웃의 접시 바깥 끝 x (수평일 때) — 검증·디버그용 */
  panExtents(): { left: number; right: number } {
    return { left: this.cx - this.half - this.bowlHW, right: this.cx + this.half + this.bowlHW };
  }

  private sizeBlock(b: ValueBlock): void {
    const k = this.mobile || this.w < 520 ? 0.82 : 1;
    b.w = Math.round(this.bowlHW * 1.46);
    b.h = Math.round((13 + b.def.minutes * 0.5) * k);
  }

  /** 저울대 각도로부터 매달린 접시 위치 계산, 오른쪽 접시 선분 이동 */
  private updateHangPoints(snap = false): void {
    const c = Math.cos(this.beam.theta);
    const s = Math.sin(this.beam.theta);
    const rx = this.cx + this.half * c;
    const ry = this.pivotY + this.half * s + this.stringLen;
    this.leftX = this.cx - this.half * c;
    this.leftY = this.pivotY - this.half * s + this.stringLen;
    if (snap) {
      for (let k = 0; k < this.bowlSegs.length; k++) {
        const l = this.bowlLocal[k];
        const sg = this.bowlSegs[k];
        sg.ax = l.ax + rx;
        sg.ay = l.ay + ry;
        sg.bx = l.bx + rx;
        sg.by = l.by + ry;
        sg.mx = sg.my = 0;
      }
    } else {
      const ddx = rx - this.rightX;
      const ddy = ry - this.rightY;
      for (const sg of this.bowlSegs) translateSegment(sg, ddx, ddy);
    }
    this.rightX = rx;
    this.rightY = ry;
  }

  // ---------------------------------------------------------------------------
  // 조작 (DOM 컨트롤에서 호출)
  // ---------------------------------------------------------------------------

  setPreset(minutes: number): void {
    this.presetMinutes = minutes;
    this.sys.wake();
    this.reconcileGrains();
    if (this.reduced) this.settleInstantly();
    this.report(true);
  }

  toggleValue(id: string, on: boolean): void {
    const def = VALUES.find((v) => v.id === id);
    if (!def) return;
    const existing = this.blocks.find((b) => b.def.id === id && b.state !== 'leaving');
    if (on && !existing) {
      const b: ValueBlock = {
        def,
        w: 0,
        h: 0,
        y: 0,
        vy: 0,
        xOff: rand(-5, 5),
        tilt: rand(-0.03, 0.03),
        state: 'falling',
        alpha: 1,
        rest: 0,
      };
      this.sizeBlock(b);
      // 무대 위쪽에서 떨어뜨린다 (왼쪽 접시 로컬 좌표)
      b.y = -this.leftY - b.h - 10;
      this.blocks.push(b);
    } else if (!on && existing) {
      existing.state = 'leaving';
    }
    this.restackBlocks(false);
    if (this.reduced) this.settleInstantly();
    this.report(true);
  }

  private settleInstantly(): void {
    for (let k = 0; k < 420; k++) this.step(1 / 120);
    for (const b of this.blocks) {
      if (b.state === 'falling') {
        b.state = 'landed';
      }
    }
    this.blocks = this.blocks.filter((b) => b.state !== 'leaving');
    this.restackBlocks(true);
    this.computeLeftMass();
    this.beam.settleTo(this.beam.equilibrium());
    this.updateHangPoints(true);
    // 접시 위치가 순간 이동했으므로 모래도 함께 옮겨 정착
    for (let k = 0; k < 120; k++) this.step(1 / 120);
    this.beam.settleTo(this.beam.equilibrium());
    this.touch(true);
  }

  /** 블록 쌓임 위치 재계산 (snap=true 면 즉시 그 자리로) */
  private restackBlocks(snap: boolean): void {
    let top = this.floorY();
    for (const b of this.blocks) {
      if (b.state === 'leaving') continue;
      const rest = top - b.h;
      b.rest = rest;
      if (snap) {
        b.y = rest;
        b.vy = 0;
        b.state = 'landed';
      } else if (b.state === 'landed' && b.y < rest - 0.5) {
        b.state = 'falling';
      }
      top = rest;
    }
  }

  /** 첫 블록 밑면이 접시 곡선에 닿는 높이 (접시 로컬) */
  private floorY(): number {
    const bw = this.bowlHW * 1.46;
    const u = Math.min(0.98, bw / 2 / this.bowlHW);
    return this.bowlDepth * Math.sqrt(1 - u * u) - 1;
  }

  private computeLeftMass(): void {
    let m = 0;
    for (const b of this.blocks) if (b.state === 'landed') m += (b.def.minutes * 60) / SCALE_SECONDS_PER_GRAIN;
    this.beam.massLeft = m;
  }

  /** 목표 알 수에 맞춰 붓거나(부족) 사라지게(초과) 한다 */
  private reconcileGrains(): void {
    const sys = this.sys;
    let alive = 0;
    for (let i = 0; i < sys.count; i++) if (!(sys.flags[i] & FLAG_FADING)) alive++;
    const target = this.targetGrains();
    if (alive > target) {
      // 더미 꼭대기부터 사라지게
      const idx: number[] = [];
      for (let i = 0; i < sys.count; i++) if (!(sys.flags[i] & FLAG_FADING)) idx.push(i);
      idx.sort((a, b) => sys.y[a] - sys.y[b]);
      for (let k = 0; k < alive - target; k++) {
        const i = idx[k];
        sys.flags[i] |= FLAG_FADING;
        sys.aux[i] = 1;
      }
    }
  }

  reset(): void {
    this.sys.clear();
    this.blocks.length = 0;
    this.presetMinutes = 47;
    this.beam.settleTo(0);
    this.beam.massLeft = this.beam.massRight = 0;
    this.updateHangPoints(true);
    this.touch(true);
    this.report(true);
  }

  // ---------------------------------------------------------------------------
  // 물리
  // ---------------------------------------------------------------------------

  step(dt: number): void {
    const sys = this.sys;
    const s = this.scale;

    // 1) 모래 붓기 (오른쪽 접시 위 주둥이)
    let alive = 0;
    for (let i = 0; i < sys.count; i++) if (!(sys.flags[i] & FLAG_FADING)) alive++;
    const target = this.targetGrains();
    if (alive < target) {
      this.pourAcc += dt * this.pourRate;
      let guard = 0;
      while (this.pourAcc >= 1 && alive < target && guard++ < 4) {
        const g = randomGrain(s, GRAIN_R_MIN, GRAIN_R_MAX);
        const x = this.spoutX + rand(-this.bowlHW * 0.18, this.bowlHW * 0.18);
        const y = 10;
        if (!sys.isFree(x, y, g.r + 0.6, Math.max(0, sys.count - 16))) break;
        sys.add(x, y, g.r, g.c, rand(-10, 10), 220, dt);
        this.pourAcc -= 1;
        alive++;
      }
      if (this.pourAcc > 3) this.pourAcc = 3;
    } else {
      this.pourAcc = 0;
    }

    // 2) 사라지는 모래 (프리셋을 줄였을 때)
    for (let i = sys.count - 1; i >= 0; i--) {
      if (!(sys.flags[i] & FLAG_FADING)) continue;
      sys.aux[i] -= dt / 0.4;
      if (sys.aux[i] <= 0) {
        sys.remove(i);
        continue;
      }
      sys.r[i] = sys.r0[i] * Math.max(0.05, sys.aux[i]);
    }

    // 3) 왼쪽 가치 블록 낙하·쌓임
    const g = sys.gy;
    for (let k = this.blocks.length - 1; k >= 0; k--) {
      const b = this.blocks[k];
      if (b.state === 'leaving') {
        b.alpha -= dt / 0.35;
        b.y -= dt * 120;
        if (b.alpha <= 0) {
          this.blocks.splice(k, 1);
          this.restackBlocks(false);
        }
        continue;
      }
      if (b.state === 'falling') {
        b.vy += g * dt;
        b.y += b.vy * dt;
        const rest = b.rest;
        if (b.y >= rest) {
          b.y = rest;
          const impact = b.vy;
          b.vy = -b.vy * 0.22;
          if (Math.abs(b.vy) < 40) {
            b.vy = 0;
            b.state = 'landed';
          }
          // 착지 충격 → 왼쪽이 내려가는 방향의 각운동량
          this.beam.impulse(-1, (b.def.minutes * 60) / SCALE_SECONDS_PER_GRAIN, impact * 0.5);
          this.landingActivity = Math.min(1, this.landingActivity + 0.5);
        }
      }
    }
    this.computeLeftMass();

    // 4) 저울대 회전 동역학 → 접시 이동
    this.beam.massRight = this.panMass();
    this.beam.step(dt);
    this.updateHangPoints();
    // 주둥이는 매달린 접시의 중심 위를 따라간다 (저울대가 기울면 접시가 안쪽으로 들어오므로 — 한쪽으로 쏟아져 넘치지 않게)
    this.spoutX = this.rightX;

    // 5) 모래 (움직이는 접시 선분과 충돌)
    sys.step(dt);
    for (const sg of this.bowlSegs) sg.mx = sg.my = 0;

    // 6) 접시 안에 들어온 모래 표시 + 착지 충격, 벗어난 모래 제거
    const hw = this.bowlHW + 3;
    for (let i = sys.count - 1; i >= 0; i--) {
      const lx = sys.x[i] - this.rightX;
      const ly = sys.y[i] - this.rightY;
      const inside = lx > -hw && lx < hw && ly > -this.bowlHW * 1.4 && ly < this.bowlDepth + 6;
      const counted = (sys.flags[i] & FLAG_COUNTED) !== 0;
      if (inside && !counted) {
        sys.flags[i] |= FLAG_COUNTED;
        const vy = (sys.y[i] - sys.py[i]) / dt;
        if (vy > 0) this.beam.impulse(1, 1, vy);
        this.landingActivity = Math.min(1, this.landingActivity + 0.01);
      } else if (!inside && counted) {
        sys.flags[i] &= ~FLAG_COUNTED;
      }
      if (sys.y[i] > this.h + 20 || sys.x[i] < -30 || sys.x[i] > this.w + 30) sys.remove(i);
    }
    this.landingActivity *= 0.96;
    this.report(false);
  }

  private panMass(): number {
    const sys = this.sys;
    let m = 0;
    for (let i = 0; i < sys.count; i++) {
      const f = sys.flags[i];
      if (!(f & FLAG_COUNTED)) continue;
      m += f & FLAG_FADING ? Math.max(0, sys.aux[i]) : 1;
    }
    return m;
  }

  private report(force: boolean): void {
    const key = `${this.presetMinutes}|${this.leftMinutes()}|${this.grainsInPan()}|${this.beam.theta.toFixed(2)}`;
    if (!force && key === this.lastReported) return;
    this.lastReported = key;
    this.onChange?.();
  }

  idle(): boolean {
    if (!this.started) return true;
    let alive = 0;
    for (let i = 0; i < this.sys.count; i++) if (!(this.sys.flags[i] & FLAG_FADING)) alive++;
    if (alive !== this.targetGrains()) return false;
    for (const b of this.blocks) if (b.state !== 'landed') return false;
    return this.sys.isAsleep() && this.beam.isSettled();
  }

  onFirstVisible(): void {
    this.report(true);
    if (this.reduced) this.settleInstantly();
  }

  setReduced(on: boolean): void {
    super.setReduced(on);
    if (on && this.started) this.settleInstantly();
  }

  activity(): number {
    return Math.min(1, this.landingActivity + this.sys.movingCount / 160);
  }

  // ---------------------------------------------------------------------------
  // 그리기
  // ---------------------------------------------------------------------------

  draw(ctx: CanvasRenderingContext2D): void {
    const ink = COLORS.ink;
    const cx = this.cx;
    const py = this.pivotY;
    const th = this.beam.theta;
    const c = Math.cos(th);
    const s = Math.sin(th);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // 받침대 기둥 + 바닥
    ctx.strokeStyle = ink;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx, py + 10);
    ctx.lineTo(cx, this.baseY);
    ctx.moveTo(cx - 54, this.baseY);
    ctx.lineTo(cx + 54, this.baseY);
    ctx.stroke();
    ctx.fillStyle = ink;
    ctx.beginPath();
    ctx.moveTo(cx, py + 2);
    ctx.lineTo(cx - 9, py + 16);
    ctx.lineTo(cx + 9, py + 16);
    ctx.closePath();
    ctx.fill();

    // 눈금판 + 바늘 (저울대에 수직)
    const dialR = 30;
    ctx.strokeStyle = COLORS.line;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, py, dialR, -Math.PI / 2 - 0.42, -Math.PI / 2 + 0.42);
    ctx.stroke();
    ctx.strokeStyle = COLORS.muted;
    ctx.beginPath();
    for (let k = -4; k <= 4; k++) {
      const a = -Math.PI / 2 + k * 0.1;
      const r0 = k === 0 ? dialR - 7 : dialR - 4;
      ctx.moveTo(cx + Math.cos(a) * r0, py + Math.sin(a) * r0);
      ctx.lineTo(cx + Math.cos(a) * dialR, py + Math.sin(a) * dialR);
    }
    ctx.stroke();
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cx, py);
    ctx.lineTo(cx + s * (dialR - 2), py - c * (dialR - 2));
    ctx.stroke();

    // 저울대
    const lx = cx - this.half * c;
    const ly = py - this.half * s;
    const rx = cx + this.half * c;
    const ry = py + this.half * s;
    ctx.strokeStyle = ink;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(lx, ly);
    ctx.lineTo(rx, ry);
    ctx.stroke();
    ctx.fillStyle = COLORS.paper;
    ctx.lineWidth = 1.5;
    for (const [x, y] of [
      [lx, ly],
      [rx, ry],
      [cx, py],
    ]) {
      ctx.beginPath();
      ctx.arc(x, y, 3.6, 0, TAU);
      ctx.fill();
      ctx.stroke();
    }

    // 끈 + 접시
    this.drawPan(ctx, lx, ly, this.leftX, this.leftY);
    this.drawPan(ctx, rx, ry, this.rightX, this.rightY);

    // 오른쪽 위 모래 주둥이 (알갱이가 생기는 폭과 같은 입구) + 단위 표기
    const open = this.bowlHW * 0.18 + 5;
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(this.spoutX - open - 12, 0);
    ctx.lineTo(this.spoutX - open, 11);
    ctx.moveTo(this.spoutX + open + 12, 0);
    ctx.lineTo(this.spoutX + open, 11);
    ctx.stroke();
    ctx.font = `500 10px ${FONT_MONO}`;
    ctx.fillStyle = COLORS.muted;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${SCALE_SECONDS_PER_GRAIN} s / grain`, this.spoutX - open - 18, 7);

    // 고운 모래 (쏟아지는 줄기에는 속도 방향 미세 꼬리)
    this.sys.draw(ctx, { trails: !this.reduced });

    // 왼쪽 가치 블록
    for (const b of this.blocks) this.drawBlock(ctx, b);

    // 접시 아래 라벨
    ctx.font = `500 11px ${FONT_MONO}`;
    ctx.fillStyle = COLORS.muted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const lm = this.leftMinutes();
    ctx.fillText(lm > 0 ? formatMinutes(lm) : '비어 있음', this.leftX, this.leftY + this.bowlDepth + 10);
    ctx.fillText(
      `${formatMinutes(this.presetMinutes)} · ${this.targetGrains()}알`,
      this.rightX,
      this.rightY + this.bowlDepth + 10,
    );

    if (this.debug) this.drawDebug(ctx);
  }

  private drawPan(ctx: CanvasRenderingContext2D, hx: number, hy: number, bx: number, by: number): void {
    ctx.strokeStyle = 'rgba(25,24,21,0.55)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(hx, hy);
    ctx.lineTo(bx - this.bowlHW + 2, by);
    ctx.moveTo(hx, hy);
    ctx.lineTo(bx + this.bowlHW - 2, by);
    ctx.stroke();
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(bx, by, this.bowlHW, this.bowlDepth, 0, 0, Math.PI);
    ctx.stroke();
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(bx - this.bowlHW - 3, by);
    ctx.lineTo(bx + this.bowlHW + 3, by);
    ctx.stroke();
  }

  private drawBlock(ctx: CanvasRenderingContext2D, b: ValueBlock): void {
    const x = this.leftX + b.xOff;
    const y = this.leftY + b.y;
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, b.alpha));
    ctx.translate(x, y + b.h / 2);
    ctx.rotate(b.tilt);
    ctx.beginPath();
    ctx.roundRect(-b.w / 2 + 0.5, -b.h / 2 + 0.5, b.w - 1, b.h - 1, Math.min(5, b.h / 3));
    ctx.fillStyle = '#FBF8F1';
    ctx.fill();
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = 1;
    ctx.stroke();
    const fs = this.w < 520 ? 10 : 11.5;
    ctx.fillStyle = COLORS.ink;
    ctx.font = `600 ${fs}px ${FONT_SANS}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText(b.def.short, -b.w / 2 + 8, 0.5);
    ctx.font = `500 ${fs - 1}px ${FONT_MONO}`;
    ctx.fillStyle = COLORS.muted;
    ctx.textAlign = 'right';
    ctx.fillText(`${b.def.minutes}′`, b.w / 2 - 7, 0.5);
    ctx.restore();
  }

  private drawDebug(ctx: CanvasRenderingContext2D): void {
    const beam = this.beam;
    const c = Math.cos(beam.theta);
    const s = Math.sin(beam.theta);
    const lx = this.cx - this.half * c;
    const ly = this.pivotY - this.half * s;
    const rx = this.cx + this.half * c;
    const ry = this.pivotY + this.half * s;
    ctx.save();
    ctx.lineWidth = 0.6;
    ctx.strokeStyle = DEBUG_FAINT;
    this.sys.drawGrid(ctx);
    drawSegments(ctx, this.sys.segments);
    // 하중 화살표 (무게 ∝ 길이)
    const k = 0.42 * (SCALE_SECONDS_PER_GRAIN / 30);
    arrow(ctx, lx, ly, lx, ly + 10 + beam.massLeft * k, DEBUG_INK, 6, 1.4);
    arrow(ctx, rx, ry, rx, ry + 10 + beam.massRight * k, DEBUG_INK, 6, 1.4);
    label(ctx, `m_L ${beam.massLeft.toFixed(0)}`, lx + 8, ly + 18 + beam.massLeft * k * 0.5);
    label(ctx, `m_R ${beam.massRight.toFixed(0)}`, rx + 8, ry + 18 + beam.massRight * k * 0.5);
    // 레버 팔 (L/2 · cosθ)
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = DEBUG_INK;
    ctx.beginPath();
    ctx.moveTo(lx, this.pivotY - 46);
    ctx.lineTo(rx, this.pivotY - 46);
    ctx.stroke();
    ctx.setLineDash([]);
    label(ctx, `arm = L/2·cosθ = ${(this.half * c).toFixed(0)}px`, this.cx, this.pivotY - 56, 'center');
    // 알짜 토크 원호
    const net = beam.tauLoad + beam.tauRestore;
    const sweep = Math.max(-1.6, Math.min(1.6, net * 0.25));
    arcArrow(ctx, this.cx, this.pivotY, 44, -Math.PI / 2, -Math.PI / 2 + sweep, DEBUG_ACCENT);
    ctx.restore();
    hud(ctx, [
      `ACT 03 · TORQUE BALANCE`,
      `θ ${(beam.theta * 57.2958).toFixed(2)}°   ω ${beam.omega.toFixed(3)} rad/s`,
      `τ_load    ${beam.tauLoad.toFixed(3)}`,
      `τ_restore ${beam.tauRestore.toFixed(3)}`,
      `τ_damp    ${beam.tauDamp.toFixed(3)}`,
      `θ_eq ${(beam.equilibrium() * 57.2958).toFixed(2)}°  (tanθ = k·Δm)`,
      `grains ${this.sys.count} · in pan ${this.grainsInPan()} · 1 grain = ${SCALE_SECONDS_PER_GRAIN} s`,
      `step ${this.sys.lastStepMs.toFixed(2)} ms · ${perf.fps.toFixed(0)} fps`,
    ]);
  }
}
