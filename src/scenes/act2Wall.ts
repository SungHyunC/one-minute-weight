// 2막 · 방해의 벽 — "흘러야 할 시간이 막혔다."
// 깔때기 목에 회전 가능한 OBB 강체 알림 블록 5개가 끼어 있고, 위에서 떨어진 모래가
// 실제로 블록 윗면에 쌓여 막힌다. 블록을 잡아 끌면(소프트 마우스 조인트) 위에 얹힌 모래의
// 하중이 충격량으로 전달되어 처지고 기울며, 던지면 선속도·각속도 관성으로 날아간다.
// 블록이 빠지면 막혀 있던 모래가 와르르 쏟아져 목을 통과한다.
// 1막에서 손으로 더한 모래(한 줌)는 이 막의 투입구로 이어져 같은 깔때기 위에 함께 쌓인다 (carry-in).
// 목 유량(FLOW)은 0.5초 슬라이딩 윈도우(스텝 단위 칸 60개)로 센다 — 첫 알이 지나는 즉시 0에서 바뀐다.
// 모래는 1막과 같은 고운 규사(같은 반지름·같은 밀도)이고, 블록을 치우는 순간 윗면에서 미세 먼지가 흩날린다.

import { COLORS, FONT_MONO, FONT_SANS, GRAIN_R_MAX, GRAIN_R_MIN, grainScaleFor } from '../core/config';
import { Scene, perf, type PointerInfo } from '../core/scene';
import { rand, TAU } from '../core/util';
import { arrow, DEBUG_ACCENT, DEBUG_FAINT, DEBUG_INK, drawSegments, hud, label } from '../physics/debugDraw';
import { DustLayer } from '../physics/dust';
import { GrainSystem, randomGrain } from '../physics/grains';
import { RigidBox } from '../physics/rigidBody';
import { makeSegment, type Segment } from '../physics/segment';

export interface NoticeDef {
  label: string;
  meta: string;
}

/** 깔때기 위에서 아래 순서 (위쪽이 가장 넓다) */
// 위 → 아래 순서 (DESIGN_SPEC 의 1~5번 순서와 같음). 깔때기가 아래로 좁아져도 라벨이 들어가는 길이다.
export const NOTICES: NoticeDef[] = [
  { label: '단톡방 · 안 읽음 14', meta: '1분 전' },
  { label: '추천 쇼츠 · 0:58', meta: '방금' },
  { label: '오늘만 특가 마감 임박', meta: '방금' },
  { label: '새 댓글이 달렸습니다', meta: '방금' },
  { label: '지금 인기 급상승', meta: '2분 전' },
];

interface Notice {
  def: NoticeDef;
  index: number;
  box: RigidBox;
  sprite: HTMLCanvasElement | null;
  spriteDpr: number;
  // 모래 하중 누적 (스텝마다)
  jx: number;
  jy: number;
  jt: number;
  contacts: number;
}

const TILTS = [0.034, -0.046, 0.028, -0.038, 0.042];
/** 유량 측정 창: 0.5초 = 고정 스텝(1/120초) 60칸 */
const FLOW_WINDOW = 0.5;
const FLOW_BINS = 60;

export class Act2Wall extends Scene {
  readonly sys: GrainSystem;
  private readonly cap: number;
  private readonly prefillCount: number;
  private scale = 1;
  private cx = 0;
  private notices: Notice[] = [];
  private held: Notice | null = null;
  private funnel: Segment[] = [];
  private neckY = 0;
  private neckHalf = 0;
  /** 깔때기 양쪽 벽 꼭대기 (중심에서의 반폭, y) */
  private tipHalf = 0;
  private tipY = 24;
  private sourceY = 12;
  private emitAcc = 0;
  /** 투입구 공급량 (grains/s) — 고운 모래 기준 (예전 굵은 모래 38알/s 와 같은 부피 흐름) */
  private readonly emitRate = 95;
  /** 스텝마다 목을 지난 알 수 (원형 버퍼) → 최근 0.5초 합 / 0.5 = grains/s */
  private readonly flowBins = new Uint16Array(FLOW_BINS);
  private flowBin = 0;
  private flowSum = 0;
  private flowRate = 0;
  /** 지금까지 목을 지나 흘러간 모래 수 */
  flowed = 0;
  /** 1막에서 넘어온 모래: 받기로 한 총량 / 이미 투입구로 들여보낸 양 */
  private carryTarget = 0;
  private carryIn = 0;
  private carryAcc = 0;
  private readonly carryMax: number;
  private carryShow = 0;
  /** 블록을 치울 때 흩날리는 미세 먼지 */
  private readonly dust = new DustLayer(240);
  private initialized = false;
  private lastDt = 1 / 120;
  private dpr = 1;
  private grabbedAt = 0;
  private corners: number[] = [];
  /** 남은(막고 있는) 알림 수가 바뀌면 호출 */
  onChange: ((remaining: number, clearedIndex: number) => void) | null = null;

  constructor(mobile: boolean) {
    super();
    this.mobile = mobile;
    // 고운 모래 기준 알 수 (1막과 같은 반지름 → 같은 부피를 채우려면 알 수가 늘어난다)
    this.cap = mobile ? 950 : 1500;
    this.prefillCount = mobile ? 620 : 1000;
    this.carryMax = mobile ? 240 : 400;
    this.sys = new GrainSystem({ capacity: this.cap + this.carryMax + 60, iterations: 3, maxSpeed: 600 });
    this.sys.constraintHook = this.boxConstraint;
  }

  /** 아직 깔때기를 막고 있는 블록 수 (손에 잡힌 것 포함) */
  remaining(): number {
    let n = 0;
    for (const nt of this.notices) if (nt.box.state === 'lodged' || nt.box.state === 'held') n++;
    return n;
  }

  /** 현재 목 유량 (grains/s, 최근 0.5초 평균) */
  flowPerSecond(): number {
    return this.flowRate;
  }

  /** 1막에서 손으로 더한 모래 누계 → 아직 받지 않은 만큼 투입구로 들여보낸다 */
  setCarry(total: number): void {
    const t = Math.min(this.carryMax, Math.max(0, Math.floor(total)));
    if (t > this.carryTarget) {
      this.carryTarget = t;
      this.sys.wake();
    }
  }

  /** 1막에서 넘어와 이 막에 들어온 모래 수 */
  carried(): number {
    return this.carryIn;
  }

  noticeState(index: number): string {
    return this.notices[index]?.box.state ?? 'lodged';
  }

  /** 웹폰트가 로드되면 블록 라벨 스프라이트를 다시 만든다 */
  setFontsReady(): void {
    for (const n of this.notices) n.sprite = null;
    this.touch(true);
  }

  layout(w: number, h: number, first: boolean): void {
    this.w = w;
    this.h = h;
    // 리사이즈 때도 새 무대 기준으로 다시 정한다 (모래는 아래에서 새 크기로 다시 채움)
    this.scale = grainScaleFor(w, h);
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    const s = this.scale;
    this.sys.trailWidth = ((GRAIN_R_MIN + GRAIN_R_MAX) / 2) * s * 0.85;
    const mobile = w < 520;
    this.cx = Math.round(w / 2);
    const cx = this.cx;
    const bh = mobile ? 34 : 40;
    const gap = mobile ? 9 : 11;
    const stepY = bh + gap;
    const slope = 0.3;
    const maxHalf = w / 2 - 10;
    const hwTop = Math.min(maxHalf - 12, mobile ? 150 : 168);
    const yTop = Math.round(h * (mobile ? 0.37 : 0.38));
    const tuck = 6;
    this.neckHalf = Math.round((mobile ? 14 : 18) * Math.max(0.85, s));

    // 블록 (위→아래로 좁아진다)
    const prevStates = this.notices.map((n) => n.box.state);
    this.notices = NOTICES.map((def, k) => {
      const yk = yTop + k * stepY;
      const hw = hwTop - (yk - yTop) * slope;
      const box = new RigidBox(cx + (k % 2 ? -3 : 3), yk, (hw + tuck) * 2, bh, TILTS[k], 0.35);
      const st = prevStates[k];
      if (st === 'gone' || st === 'free') box.state = 'gone';
      return { def, index: k, box, sprite: null, spriteDpr: 0, jx: 0, jy: 0, jt: 0, contacts: 0 };
    });
    this.held = null;

    // 깔때기 벽 (모두 안쪽을 향한 한쪽 충돌면)
    const yBottomBlock = yTop + 4 * stepY;
    const yKnee = yBottomBlock + bh / 2 + 6;
    const hwKnee = hwTop - (yKnee - yTop) * slope;
    this.neckY = Math.round(yKnee + (hwKnee - this.neckHalf));
    const neckEnd = this.neckY + 16;
    // 위쪽 벽이 무대 가장자리에 닿는 높이 → 그 위로는 수직 레일
    const yRail = Math.max(24, yTop - (maxHalf - hwTop) / slope);
    const hwRail = hwTop + (yTop - yRail) * slope;
    this.tipHalf = hwRail;
    this.tipY = 24;
    const L = (x: number) => cx - x;
    const Rr = (x: number) => cx + x;
    const segs: Segment[] = [];
    const opt = { radius: 2, oneSided: true, depth: 12 };
    // 왼쪽 (위에서 아래로 진행 → 기본 법선이 오른쪽(안쪽))
    if (yRail > 26) segs.push(makeSegment(L(hwRail), 24, L(hwRail), yRail, { ...opt, tag: 'rail' }));
    segs.push(makeSegment(L(hwRail), yRail, L(hwKnee), yKnee, { ...opt, tag: 'wall' }));
    segs.push(makeSegment(L(hwKnee), yKnee, L(this.neckHalf), this.neckY, { ...opt, tag: 'cone' }));
    segs.push(makeSegment(L(this.neckHalf), this.neckY, L(this.neckHalf), neckEnd, { ...opt, tag: 'neck' }));
    // 오른쪽 (아래에서 위로 진행 → 기본 법선이 왼쪽(안쪽))
    segs.push(makeSegment(Rr(this.neckHalf), neckEnd, Rr(this.neckHalf), this.neckY, { ...opt, tag: 'neck' }));
    segs.push(makeSegment(Rr(this.neckHalf), this.neckY, Rr(hwKnee), yKnee, { ...opt, tag: 'cone' }));
    segs.push(makeSegment(Rr(hwKnee), yKnee, Rr(hwRail), yRail, { ...opt, tag: 'wall' }));
    if (yRail > 26) segs.push(makeSegment(Rr(hwRail), yRail, Rr(hwRail), 24, { ...opt, tag: 'rail' }));
    this.funnel = segs;
    this.sys.segments.length = 0;
    this.sys.segments.push(...segs);
    this.sys.configureGrid(-30, -40, w + 30, h + 40, GRAIN_R_MAX * s);

    if (!first && this.initialized) {
      // 리사이즈: 모래를 새 깔때기 기준으로 다시 채운다 (상태는 유지)
      this.sys.clear();
      if (this.remaining() > 0) this.prefill();
    }
  }

  onFirstVisible(): void {
    this.ensureInit();
  }

  prewarm(): void {
    this.ensureInit();
  }

  private ensureInit(): void {
    if (this.initialized || this.w === 0) return;
    this.initialized = true;
    this.prefill();
  }

  /** 맨 위 블록 위에 모래 더미를 미리 쌓고 정착시킨다 */
  private prefill(): void {
    const s = this.scale;
    const top = this.notices.find((n) => n.box.state === 'lodged');
    if (!top) return;
    const rAvg = ((GRAIN_R_MIN + GRAIN_R_MAX) / 2) * s;
    const dx = rAvg * 2.1;
    const dy = rAvg * 1.85;
    const b = top.box;
    // 기울어진 블록의 가장 높은 윗면보다 위에서부터 쌓는다 (낮은 쪽 틈은 정착 중에 채워짐)
    const surface = b.y - b.extentY() - rAvg - 1;
    const slope = Math.tan((25 * Math.PI) / 180);
    let placed = 0;
    for (let row = 0; placed < this.prefillCount && row < 200; row++) {
      const y = surface - row * dy;
      const wall = this.wallHalfAt(y) - rAvg - 1.5;
      const mound = b.hw - (row * dy) / slope;
      const hw = Math.min(wall, Math.max(mound, rAvg * 2));
      const off = row % 2 ? dx / 2 : 0;
      for (let x = this.cx - hw + off; x <= this.cx + hw && placed < this.prefillCount; x += dx) {
        const g = randomGrain(s, GRAIN_R_MIN, GRAIN_R_MAX);
        this.sys.add(x + rand(-0.3, 0.3), y, Math.min(g.r, rAvg * 1.05), g.c);
        placed++;
      }
    }
    for (let k = 0; k < 150; k++) this.stepPhysicsOnly(1 / 120);
    this.touch(true);
  }

  /** 높이 y 에서의 깔때기 내부 반폭 */
  private wallHalfAt(y: number): number {
    let best = this.w / 2;
    for (const sgm of this.funnel) {
      const y0 = Math.min(sgm.ay, sgm.by);
      const y1 = Math.max(sgm.ay, sgm.by);
      if (y < y0 || y > y1 || y1 - y0 < 1e-3) continue;
      const t = (y - sgm.ay) / (sgm.by - sgm.ay);
      const x = sgm.ax + (sgm.bx - sgm.ax) * t;
      best = Math.min(best, Math.abs(x - this.cx));
    }
    return best;
  }

  reset(): void {
    for (const n of this.notices) {
      n.box.reset();
      n.jx = n.jy = n.jt = 0;
    }
    this.held = null;
    this.sys.clear();
    this.dust.clear();
    this.emitAcc = 0;
    this.flowBins.fill(0);
    this.flowBin = 0;
    this.flowSum = 0;
    this.flowRate = 0;
    this.flowed = 0;
    this.carryTarget = 0;
    this.carryIn = 0;
    this.carryAcc = 0;
    this.carryShow = 0;
    if (this.initialized) this.prefill();
    this.onChange?.(this.remaining(), -1);
    this.touch(true);
  }

  // ---------------------------------------------------------------------------
  // 물리
  // ---------------------------------------------------------------------------

  private stepPhysicsOnly(dt: number): void {
    for (const n of this.notices) {
      n.jx = n.jy = n.jt = 0;
      n.contacts = 0;
    }
    this.sys.step(dt);
  }

  step(dt: number): void {
    this.lastDt = dt;
    if (!this.initialized) return;
    const s = this.scale;
    // 0) 1막에서 넘어온 모래: 같은 투입구로 조금 더 빠르게 들여보낸다 (그만큼 이 막의 모래도 늘어난다)
    if (this.carryIn < this.carryTarget && this.sys.count < this.sys.capacity - 8) {
      this.carryAcc += dt * 180;
      let guard = 0;
      while (this.carryAcc >= 1 && this.carryIn < this.carryTarget && guard++ < 4) {
        const g = randomGrain(s, GRAIN_R_MIN, GRAIN_R_MAX);
        const x = this.cx + rand(-6, 6);
        if (!this.sys.isFree(x, this.sourceY, g.r + 0.5, Math.max(0, this.sys.count - 12))) break;
        this.sys.add(x, this.sourceY, g.r, g.c, rand(-10, 10), 160, dt);
        this.carryAcc -= 1;
        this.carryIn++;
      }
      if (this.carryAcc > 3) this.carryAcc = 3;
      this.carryShow = 2.4;
    } else {
      this.carryAcc = 0;
      if (this.carryShow > 0) this.carryShow = Math.max(0, this.carryShow - dt);
    }

    // 1) 상단 투입구에서 모래 공급 (빠져나간 모래는 재활용) — 1막에서 받은 만큼 총량이 늘어난다
    if (this.sys.count < this.cap + this.carryIn) {
      this.emitAcc += dt * this.emitRate;
      let guard = 0;
      while (this.emitAcc >= 1 && guard++ < 4) {
        const g = randomGrain(s, GRAIN_R_MIN, GRAIN_R_MAX);
        const x = this.cx + rand(-5, 5);
        if (this.sys.isFree(x, this.sourceY, g.r + 0.5, Math.max(0, this.sys.count - 12))) {
          this.sys.add(x, this.sourceY, g.r, g.c, rand(-8, 8), 140, dt);
          this.emitAcc -= 1;
        } else break;
      }
      if (this.emitAcc > 3) this.emitAcc = 3;
    }

    // 2) 강체 블록 적분 (잡힌 것/날아가는 것)
    for (const n of this.notices) {
      const b = n.box;
      if (b.state === 'held' || b.state === 'free') b.step(dt, this.sys.gy);
    }

    // 3) 모래 (블록 제약 포함)
    this.stepPhysicsOnly(dt);

    // 4) 잡힌 블록에 모래 하중(충격량) 전달 — 폭주하지 않게 제한
    for (const n of this.notices) {
      const b = n.box;
      if (b.state !== 'held') continue;
      const maxJ = b.mass * 140;
      const jl = Math.hypot(n.jx, n.jy);
      const k = jl > maxJ ? maxJ / jl : 1;
      b.vx += n.jx * k * b.invMass;
      b.vy += n.jy * k * b.invMass;
      b.w += n.jt * k * b.invInertia;
      b.loadImpulseX = n.jx;
      b.loadImpulseY = n.jy;
      b.contactCount = n.contacts;
    }

    // 5) 무대 밖으로 나간 모래 제거 + 목 통과량 측정
    const sys = this.sys;
    let passes = 0;
    for (let i = sys.count - 1; i >= 0; i--) {
      const y = sys.y[i];
      const py = sys.py[i];
      if (py < this.neckY && y >= this.neckY && Math.abs(sys.x[i] - this.cx) < this.neckHalf + 4) passes++;
      // 벽 꼭대기(둥근 끝)에 올라앉아 잠든 알갱이는 실제처럼 굴러떨어지도록 살짝 민다
      if (y < this.tipY + 1) {
        const off = Math.abs(sys.x[i] - this.cx) - this.tipHalf;
        if (Math.abs(off) < sys.r[i] + 2) {
          const side = sys.x[i] >= this.cx ? 1 : -1;
          sys.x[i] += (off >= 0 ? side : -side) * 0.5;
        }
      }
      if (y > this.h + 20 || sys.x[i] < -30 || sys.x[i] > this.w + 30) sys.remove(i);
    }
    // 0.5초 슬라이딩 윈도우: 가장 오래된 칸을 빼고 이번 스텝 통과 수를 더한다
    this.flowSum += passes - this.flowBins[this.flowBin];
    this.flowBins[this.flowBin] = passes;
    this.flowBin = (this.flowBin + 1) % FLOW_BINS;
    this.flowRate = this.flowSum / FLOW_WINDOW;
    this.flowed += passes;
    this.dust.step(dt);

    // 6) 무대를 벗어난 블록 정리
    for (const n of this.notices) {
      const b = n.box;
      if (b.state !== 'free') continue;
      const ex = b.extentX();
      const ey = b.extentY();
      if (b.x + ex < -40 || b.x - ex > this.w + 40 || b.y - ey > this.h + 40) {
        b.state = 'gone';
        b.vx = b.vy = b.w = 0;
      }
    }
  }

  /** PBD 반복마다: 알갱이 ↔ OBB 블록 (끼인 블록은 정적, 잡힌 블록은 양방향) */
  private boxConstraint = (_iter: number, dt: number): void => {
    const sys = this.sys;
    const X = sys.x;
    const Y = sys.y;
    const PX = sys.px;
    const PY = sys.py;
    const R = sys.r;
    const n = sys.count;
    const rPad = GRAIN_R_MAX * this.scale + 2;
    const mu = 0.5;
    for (const nt of this.notices) {
      const b = nt.box;
      if (b.state !== 'lodged' && b.state !== 'held') continue;
      const held = b.state === 'held';
      const c = b.cos;
      const s = b.sin;
      const hw = b.hw;
      const hh = b.hh;
      const ex = b.extentX() + rPad;
      const ey = b.extentY() + rPad;
      for (let i = 0; i < n; i++) {
        const gx = X[i];
        const gy = Y[i];
        const dx = gx - b.x;
        const dy = gy - b.y;
        if (dx > ex || dx < -ex || dy > ey || dy < -ey) continue;
        const r = R[i];
        const lx = dx * c + dy * s;
        const ly = -dx * s + dy * c;
        const ax = lx < 0 ? -lx : lx;
        const ay = ly < 0 ? -ly : ly;
        if (ax > hw + r || ay > hh + r) continue;
        let nlx: number;
        let nly: number;
        let pen: number;
        if (ax <= hw && ay <= hh) {
          const ox = hw - ax;
          const oy = hh - ay;
          if (oy <= ox) {
            nlx = 0;
            nly = ly < 0 ? -1 : 1;
            pen = oy + r;
          } else {
            nlx = lx < 0 ? -1 : 1;
            nly = 0;
            pen = ox + r;
          }
        } else {
          const qx = lx < -hw ? -hw : lx > hw ? hw : lx;
          const qy = ly < -hh ? -hh : ly > hh ? hh : ly;
          const ex2 = lx - qx;
          const ey2 = ly - qy;
          const d2 = ex2 * ex2 + ey2 * ey2;
          if (d2 >= r * r) continue;
          const d = Math.sqrt(d2) || 1e-6;
          nlx = ex2 / d;
          nly = ey2 / d;
          pen = r - d;
        }
        const nx = nlx * c - nly * s;
        const ny = nlx * s + nly * c;
        let surfX = 0;
        let surfY = 0;
        if (!held) {
          X[i] = gx + nx * pen;
          Y[i] = gy + ny * pen;
        } else {
          // 질량비로 침투 해소를 나누고, 알갱이가 받은 운동량 변화의 반작용을 블록에 누적
          const mG = Math.PI * r * r;
          const rn = dx * ny - dy * nx;
          const wB = b.invMass + rn * rn * b.invInertia;
          const wG = 1 / mG;
          const share = wG / (wG + wB);
          const corr = pen * share;
          X[i] = gx + nx * corr;
          Y[i] = gy + ny * corr;
          const j = (mG * corr) / dt;
          nt.jx -= nx * j;
          nt.jy -= ny * j;
          nt.jt -= dx * (ny * j) - dy * (nx * j);
          nt.contacts++;
          surfX = (b.vx - b.w * dy) * dt;
          surfY = (b.vy + b.w * dx) * dt;
        }
        // 블록 표면 마찰
        const vx = X[i] - PX[i] - surfX;
        const vy = Y[i] - PY[i] - surfY;
        const vn = vx * nx + vy * ny;
        const tx = vx - vn * nx;
        const ty = vy - vn * ny;
        const tl = Math.sqrt(tx * tx + ty * ty);
        if (tl > 1e-7) {
          const f = tl < mu * 1.3 * pen ? 1 : Math.min((mu * pen) / tl, 1);
          X[i] -= tx * f;
          Y[i] -= ty * f;
        }
        sys.touch[i] = 1;
      }
    }
  };

  idle(): boolean {
    if (!this.initialized) return true;
    if (this.held) return false;
    for (const n of this.notices) if (n.box.state === 'free') return false;
    if (this.carryIn < this.carryTarget) return false;
    if (this.flowSum > 0) return false;
    if (this.dust.active()) return false;
    return this.sys.count >= this.cap + this.carryIn && this.sys.isAsleep();
  }

  // ---------------------------------------------------------------------------
  // 조작
  // ---------------------------------------------------------------------------

  private pick(x: number, y: number, pad: number): Notice | null {
    for (let k = this.notices.length - 1; k >= 0; k--) {
      const n = this.notices[k];
      if (n.box.state !== 'lodged') continue;
      if (n.box.contains(x, y, pad)) return n;
    }
    return null;
  }

  hitTest(x: number, y: number): boolean {
    return this.pick(x, y, 8) !== null;
  }

  cursorAt(x: number, y: number): string {
    return this.pick(x, y, 2) ? 'grab' : '';
  }

  onPointerDown(p: PointerInfo): boolean {
    this.ensureInit();
    const n = this.pick(p.x, p.y, p.type === 'mouse' ? 2 : 8);
    if (!n) return false;
    n.box.startDrag(p.x, p.y);
    n.box.vx = n.box.vy = n.box.w = 0;
    this.held = n;
    this.grabbedAt = performance.now();
    this.sys.wake();
    this.notify(-1);
    return true;
  }

  onPointerMove(p: PointerInfo, dragging: boolean): void {
    if (dragging && this.held) {
      this.held.box.targetX = p.x;
      this.held.box.targetY = p.y;
      this.touch();
    }
  }

  onPointerUp(p: PointerInfo, wasTap: boolean): void {
    const n = this.held;
    if (!n) return;
    this.held = null;
    const b = n.box;
    if (wasTap && performance.now() - this.grabbedAt < 450) {
      // 탭: 잡은 위치의 반대쪽으로 튕겨 낸다
      const side = p.x < b.x ? 1 : -1;
      this.flick(n, side);
      return;
    }
    b.state = 'free';
    const speed = Math.hypot(b.vx, b.vy);
    if (speed < 380) {
      // 살며시 놓았다면 가까운 가장자리 쪽으로 부드럽게 치워 준다
      const side = b.x < this.cx ? -1 : 1;
      b.vx += side * 460;
      b.vy -= 380;
      b.w += side * 2.4;
    }
    this.afterRelease(n);
  }

  private flick(n: Notice, side: number): void {
    const b = n.box;
    b.state = 'free';
    b.vx = side * rand(520, 680);
    b.vy = -rand(620, 760);
    b.w = side * rand(3.6, 6.2);
    this.afterRelease(n);
  }

  private afterRelease(n: Notice): void {
    this.sys.wake();
    if (!this.reduced) this.puffDust(n);
    if (this.reduced) {
      // 모션 줄이기: 날아가는 과정 없이 사라지고, 모래는 정착된 결과로 바로 보여 준다
      n.box.state = 'gone';
      for (let k = 0; k < 170; k++) this.step(1 / 120);
    }
    this.notify(n.index);
    this.touch(true);
  }

  /** 치운 블록 윗면(모래가 얹혀 있던 면)에서 미세 먼지가 흩날린다 */
  private puffDust(n: Notice): void {
    const b = n.box;
    const c = b.cos;
    const s = b.sin;
    const ly = -b.hh - 1.5;
    for (let k = 0; k < 44; k++) {
      const lx = rand(-0.92, 0.92) * b.hw;
      const x = b.x + lx * c - ly * s;
      const y = b.y + lx * s + ly * c;
      this.dust.spawn(x, y, b.vx * 0.16 + rand(-80, 80), Math.min(0, b.vy * 0.1) - rand(30, 130));
    }
  }

  setReduced(on: boolean): void {
    super.setReduced(on);
    if (on) this.dust.clear();
  }

  private notify(index: number): void {
    this.onChange?.(this.remaining(), index);
  }

  /** 맨 위에서부터 하나 치우기 (버튼·키보드) */
  clearOne(): boolean {
    this.ensureInit();
    for (const n of this.notices) {
      if (n.box.state === 'lodged') {
        this.flick(n, n.index % 2 === 0 ? 1 : -1);
        return true;
      }
    }
    return false;
  }

  clearAt(index: number): boolean {
    this.ensureInit();
    const n = this.notices[index];
    if (!n || n.box.state !== 'lodged') return false;
    this.flick(n, n.index % 2 === 0 ? 1 : -1);
    return true;
  }

  onKey(e: KeyboardEvent): boolean {
    if (e.key === ' ' || e.key === 'Enter') {
      this.clearOne();
      return true;
    }
    return false;
  }

  activity(): number {
    return Math.min(1, this.sys.movingCount / 120);
  }

  // ---------------------------------------------------------------------------
  // 그리기
  // ---------------------------------------------------------------------------

  private makeSprite(n: Notice): HTMLCanvasElement {
    const b = n.box;
    const dpr = this.dpr;
    const pad = 4;
    const W = b.hw * 2;
    const H = b.hh * 2;
    const cv = document.createElement('canvas');
    cv.width = Math.ceil((W + pad * 2) * dpr);
    cv.height = Math.ceil((H + pad * 2) * dpr);
    const g = cv.getContext('2d');
    if (!g) return cv;
    g.scale(dpr, dpr);
    g.translate(pad, pad);
    const rad = Math.min(10, H / 2);
    g.beginPath();
    g.roundRect(0.5, 0.5, W - 1, H - 1, rad);
    g.fillStyle = '#FFFDF9';
    g.fill();
    g.strokeStyle = '#CFC6B4';
    g.lineWidth = 1;
    g.stroke();
    const fs = this.w < 520 ? 12.5 : 14;
    const textX = 38;
    // 알림 레드 점 (유일한 포인트 컬러)
    g.fillStyle = COLORS.red;
    g.beginPath();
    g.arc(24, H / 2, 4, 0, TAU);
    g.fill();
    g.fillStyle = COLORS.ink;
    g.font = `600 ${fs}px ${FONT_SANS}`;
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    g.fillText(n.def.label, textX, H / 2 + 0.5);
    const tw = g.measureText(n.def.label).width;
    g.font = `500 ${fs - 3}px ${FONT_MONO}`;
    g.fillStyle = COLORS.muted;
    const mw = g.measureText(n.def.meta).width;
    // 블록 양 끝은 깔때기 벽 밑으로 살짝 끼어 있으므로 메타 글자는 벽선에 걸리지 않게 안쪽으로
    const metaRight = W - 24;
    if (textX + tw + mw + 18 < metaRight) {
      g.textAlign = 'right';
      g.fillText(n.def.meta, metaRight, H / 2 + 0.5);
    }
    n.spriteDpr = dpr;
    return cv;
  }

  private drawNotice(ctx: CanvasRenderingContext2D, n: Notice, lifted: boolean): void {
    const b = n.box;
    // 던져진 블록은 무대 가장자리에 닿기 전에 서서히 사라진다 (캔버스 경계에서 뚝 잘리지 않게)
    let alpha = 1;
    if (b.state === 'free') {
      const ex = b.extentX();
      const ey = b.extentY();
      const margin = Math.min(b.x - ex, this.w - b.x - ex, this.h - b.y - ey);
      alpha = Math.max(0, Math.min(1, (margin + 14) / 90));
      if (alpha <= 0.01) return;
    }
    if (!n.sprite || n.spriteDpr !== this.dpr) n.sprite = this.makeSprite(n);
    const sp = n.sprite;
    const pad = 4;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(b.x, b.y);
    ctx.rotate(b.angle);
    if (lifted) {
      ctx.scale(1.035, 1.035);
      ctx.shadowColor = 'rgba(25, 24, 21, 0.14)';
      ctx.shadowBlur = 16;
      ctx.shadowOffsetY = 8;
    }
    ctx.drawImage(sp, -b.hw - pad, -b.hh - pad, b.hw * 2 + pad * 2, b.hh * 2 + pad * 2);
    ctx.restore();
  }

  draw(ctx: CanvasRenderingContext2D): void {
    const w = this.w;
    const h = this.h;
    // 투입구
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = 1.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(this.cx - 46, 6);
    ctx.lineTo(this.cx - 9, 6);
    ctx.moveTo(this.cx + 9, 6);
    ctx.lineTo(this.cx + 46, 6);
    ctx.stroke();

    // 고운 모래 (쏟아지는 줄기에는 속도 방향 미세 꼬리)
    this.sys.draw(ctx, { trails: !this.reduced });

    for (const n of this.notices) if (n.box.state === 'lodged') this.drawNotice(ctx, n, false);

    // 깔때기 벽 (블록 끝을 덮어 끼인 느낌)
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    const segs = this.funnel;
    const half = segs.length / 2;
    ctx.beginPath();
    for (let k = 0; k < half; k++) {
      const sg = segs[k];
      if (k === 0) ctx.moveTo(sg.ax, sg.ay);
      ctx.lineTo(sg.bx, sg.by);
    }
    for (let k = half; k < segs.length; k++) {
      const sg = segs[k];
      if (k === half) ctx.moveTo(sg.ax, sg.ay);
      ctx.lineTo(sg.bx, sg.by);
    }
    ctx.stroke();

    // 목 아래로 흐르는 모래는 종이 속으로 사라지듯 페이드
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    const fadeH = Math.min(70, (h - this.neckY) * 0.7);
    const grad = ctx.createLinearGradient(0, h - fadeH, 0, h);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, 'rgba(0,0,0,1)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, h - fadeH, w, fadeH);
    ctx.restore();

    // 손에 잡힌/날아가는 블록은 가장 위에 (살짝 들려 있다)
    for (const n of this.notices) {
      if (n.box.state === 'held' || n.box.state === 'free') this.drawNotice(ctx, n, true);
    }
    this.dust.draw(ctx);

    // 흐름 계측 (최근 0.5초 평균)
    ctx.font = `500 10px ${FONT_MONO}`;
    ctx.fillStyle = COLORS.muted;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`FLOW ${Math.round(this.flowRate)} grains/s`, this.cx + this.neckHalf + 12, this.neckY + 8);
    // 1막에서 넘어온 모래 표시 (투입구 옆)
    if (this.carryIn > 0 && this.carryShow > 0) {
      ctx.globalAlpha = Math.min(1, this.carryShow / 0.8);
      ctx.fillText(`+${this.carryIn} GRAINS FROM 01`, this.cx + 14, this.sourceY + 6);
      ctx.globalAlpha = 1;
    }

    if (this.debug) this.drawDebug(ctx);
  }

  private drawDebug(ctx: CanvasRenderingContext2D): void {
    ctx.save();
    ctx.lineWidth = 0.6;
    ctx.strokeStyle = DEBUG_FAINT;
    this.sys.drawGrid(ctx);
    ctx.strokeStyle = DEBUG_INK;
    ctx.lineWidth = 1;
    this.sys.drawVelocities(ctx, this.lastDt);
    drawSegments(ctx, this.sys.segments);
    // OBB 외곽선 + 로컬 축 + 속도
    for (const n of this.notices) {
      const b = n.box;
      if (b.state === 'gone') continue;
      const cs = b.corners(this.corners);
      ctx.strokeStyle = b.state === 'lodged' ? DEBUG_INK : DEBUG_ACCENT;
      ctx.lineWidth = 1;
      ctx.setLineDash(b.state === 'lodged' ? [4, 3] : []);
      ctx.beginPath();
      ctx.moveTo(cs[0], cs[1]);
      for (let k = 2; k < 8; k += 2) ctx.lineTo(cs[k], cs[k + 1]);
      ctx.closePath();
      ctx.stroke();
      ctx.setLineDash([]);
      arrow(ctx, b.x, b.y, b.x + b.cos * 22, b.y + b.sin * 22, DEBUG_INK, 4, 1);
      arrow(ctx, b.x, b.y, b.x - b.sin * 14, b.y + b.cos * 14, DEBUG_INK, 4, 1);
      if (b.state !== 'lodged') {
        arrow(ctx, b.x, b.y, b.x + b.vx * 0.08, b.y + b.vy * 0.08, DEBUG_ACCENT, 6, 1.4);
        label(ctx, `m ${b.mass.toFixed(0)} · ω ${b.w.toFixed(2)}`, b.x + b.hw + 8, b.y - b.hh - 8);
      }
      if (b.state === 'held') {
        const gx = b.grabWorldX();
        const gy = b.grabWorldY();
        ctx.strokeStyle = DEBUG_ACCENT;
        ctx.setLineDash([2, 2]);
        ctx.beginPath();
        ctx.moveTo(gx, gy);
        ctx.lineTo(b.targetX, b.targetY);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.arc(gx, gy, 3, 0, TAU);
        ctx.stroke();
        // 모래 하중 (충격량 → 힘)
        const fy = b.loadImpulseY / this.lastDt / b.mass;
        arrow(ctx, b.x, b.y, b.x + (b.loadImpulseX / this.lastDt / b.mass) * 0.03, b.y + fy * 0.03, DEBUG_INK, 5, 1.2);
      }
    }
    ctx.restore();
    const held = this.held?.box;
    hud(ctx, [
      `ACT 02 · OBB RIGID BODY + GRAINS`,
      `grains   ${this.sys.count} · contacts ${this.sys.contacts} · dust ${this.dust.count}`,
      `blocks   ${this.remaining()} lodged/held · ${this.notices.filter((n) => n.box.state === 'gone').length} cleared`,
      held
        ? `held     θ ${(held.angle * 57.3).toFixed(1)}° · load ${this.held?.contacts ?? 0} contacts`
        : `held     — (drag a block)`,
      `joint    soft ${held ? held.jointHz : 4.2} Hz · ζ ${held ? held.jointZeta : 0.72}`,
      `flow     ${this.flowRate.toFixed(1)} grains/s`,
      `step     ${this.sys.lastStepMs.toFixed(2)} ms · ${perf.fps.toFixed(0)} fps`,
    ]);
  }
}
