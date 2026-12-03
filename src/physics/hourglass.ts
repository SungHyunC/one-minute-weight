// 모래시계 유리 형상 + 목(neck) 게이트 (4막)
// ------------------------------------------------------------
// 유리 내부를 로컬 좌표(목 중심이 원점, y 는 유리의 긴 축)에서 해석적 프로파일
//   x = ±w(|y|),  w = neck + (max − neck) · s(|y|/H)
// 로 정의하고, 알갱이마다 O(1) 로 벽 법선과 침투 깊이를 계산한다(선분 80개 검사 대신).
// 게이트: 아직 '통과 허가'를 받지 못한 알갱이는 목 중심 평면을 넘지 못한다.
//         0.05초(5× 모드 0.01초)마다 게이트에 가장 가까운 알갱이 하나에 허가를 준다 →
//         정확히 1,200알 = 60초.

import { FLAG_RELEASED, GrainSystem } from './grains';

const LUT_N = 512;

/** 정규화 프로파일 s(t), t ∈ [0, 1] — 목 근처는 가파르게, 위쪽은 둥글게 */
function profile(t: number): number {
  const k = 0.7;
  if (t <= k) {
    const s = Math.sin((t / k) * (Math.PI / 2));
    return Math.pow(Math.max(0, s), 1.35);
  }
  const u = (t - k) / (1 - k);
  return 1 - 0.11 * u * u;
}

export class HourglassShape {
  readonly H: number;
  readonly maxHalf: number;
  readonly neckHalf: number;
  private readonly w = new Float32Array(LUT_N + 1);
  private readonly dw = new Float32Array(LUT_N + 1);

  constructor(H: number, maxHalf: number, neckHalf: number) {
    this.H = H;
    this.maxHalf = maxHalf;
    this.neckHalf = neckHalf;
    for (let k = 0; k <= LUT_N; k++) {
      const t = k / LUT_N;
      this.w[k] = neckHalf + (maxHalf - neckHalf) * profile(t);
    }
    for (let k = 0; k <= LUT_N; k++) {
      const a = Math.max(0, k - 1);
      const b = Math.min(LUT_N, k + 1);
      this.dw[k] = (this.w[b] - this.w[a]) / (((b - a) / LUT_N) * H);
    }
  }

  /** 평균 정규화 폭 — 용량 계산용 */
  static meanProfile(): number {
    let acc = 0;
    const n = 400;
    for (let k = 0; k < n; k++) acc += profile((k + 0.5) / n);
    return acc / n;
  }

  /** 주어진 알갱이 수를 여유 있게 담을 수 있는 최대 반폭 계산 */
  static fitMaxHalf(H: number, neckHalf: number, grainCount: number, meanR: number, fillRatio = 0.52): number {
    const sandArea = (grainCount * Math.PI * meanR * meanR) / 0.8;
    const bulbArea = sandArea / fillRatio;
    const mean = HourglassShape.meanProfile();
    return (bulbArea / (2 * H) - neckHalf) / mean + neckHalf;
  }

  halfWidth(ay: number): number {
    const t = Math.min(1, Math.max(0, ay / this.H)) * LUT_N;
    const k = Math.floor(t);
    if (k >= LUT_N) return this.w[LUT_N];
    const f = t - k;
    return this.w[k] * (1 - f) + this.w[k + 1] * f;
  }

  slope(ay: number): number {
    const k = Math.min(LUT_N, Math.max(0, Math.round((ay / this.H) * LUT_N)));
    return this.dw[k];
  }

  /** 유리 내부로 알갱이를 밀어 넣는 제약 (+ 마찰) */
  constrain(sys: GrainSystem, wallFriction: number): void {
    const n = sys.count;
    const X = sys.x;
    const Y = sys.y;
    const PX = sys.px;
    const PY = sys.py;
    const R = sys.r;
    const H = this.H;
    for (let i = 0; i < n; i++) {
      const r = R[i];
      let x = X[i];
      let y = Y[i];
      let hit = false;
      let nx = 0;
      let ny = 0;
      let pen = 0;
      // 위·아래 마개
      if (y > H - r) {
        pen = y - (H - r);
        y = H - r;
        nx = 0;
        ny = -1;
        hit = true;
      } else if (y < -H + r) {
        pen = -H + r - y;
        y = -H + r;
        nx = 0;
        ny = 1;
        hit = true;
      }
      const ay = Math.abs(y);
      const w = this.halfWidth(ay);
      const sl = this.slope(ay);
      const inv = 1 / Math.sqrt(1 + sl * sl);
      const sd = (w - Math.abs(x)) * inv; // 안쪽이 양수
      if (sd < r) {
        const p = r - sd;
        const sx = x >= 0 ? 1 : -1;
        const sy = y >= 0 ? 1 : -1;
        const wnx = -sx * inv;
        const wny = sl * sy * inv;
        x += wnx * p;
        y += wny * p;
        if (p > pen) {
          pen = p;
          nx = wnx;
          ny = wny;
        }
        hit = true;
      }
      if (!hit) continue;
      // 유리 벽 마찰
      const vx = x - PX[i];
      const vy = y - PY[i];
      const vn = vx * nx + vy * ny;
      const tx = vx - vn * nx;
      const ty = vy - vn * ny;
      const tl = Math.sqrt(tx * tx + ty * ty);
      if (tl > 1e-7) {
        const f = tl < wallFriction * 1.3 * pen ? 1 : Math.min((wallFriction * pen) / tl, 1);
        x -= tx * f;
        y -= ty * f;
      }
      X[i] = x;
      Y[i] = y;
      sys.touch[i] = 1;
    }
  }

  /**
   * 게이트 제약: upstream = +1 이면 y>0 쪽 유리구가 '위'(모래가 있는 쪽).
   * 허가받지 않은 알갱이는 목 중심 평면을 넘을 수 없다.
   */
  gate(sys: GrainSystem, upstream: 1 | -1): void {
    const n = sys.count;
    const Y = sys.y;
    const R = sys.r;
    const F = sys.flags;
    for (let i = 0; i < n; i++) {
      if (F[i] & FLAG_RELEASED) continue;
      const s = Y[i] * upstream;
      const r = R[i];
      if (s < -3 * r) {
        // 이미 아래쪽 유리구에 있는 알갱이는 통과한 것으로 본다
        F[i] |= FLAG_RELEASED;
        continue;
      }
      if (s < r) Y[i] = r * upstream;
    }
  }

  /** 게이트 평면에 가장 가까운(곧 떨어질) 미허가 알갱이 */
  nearestToGate(sys: GrainSystem, upstream: 1 | -1): number {
    let best = -1;
    let bestD = Infinity;
    const n = sys.count;
    for (let i = 0; i < n; i++) {
      if (sys.flags[i] & FLAG_RELEASED) continue;
      const x = sys.x[i];
      const y = sys.y[i] * upstream;
      if (y < -1) continue;
      const d = y * y * 1.0 + x * x * 0.6;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }

  /** 유리 윤곽 경로 (오른쪽 → 왼쪽 한 바퀴), offset 만큼 바깥으로 */
  tracePath(ctx: CanvasRenderingContext2D, offset: number, samples = 120): void {
    const H = this.H;
    ctx.beginPath();
    for (let k = 0; k <= samples; k++) {
      const y = -H + (2 * H * k) / samples;
      const x = this.halfWidth(Math.abs(y)) + offset;
      if (k === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    for (let k = samples; k >= 0; k--) {
      const y = -H + (2 * H * k) / samples;
      const x = -(this.halfWidth(Math.abs(y)) + offset);
      ctx.lineTo(x, y);
    }
    ctx.closePath();
  }

  /** 한쪽 벽만 그리기 (side = 1 오른쪽, -1 왼쪽) */
  traceSide(ctx: CanvasRenderingContext2D, side: 1 | -1, offset: number, samples = 120): void {
    const H = this.H;
    ctx.beginPath();
    for (let k = 0; k <= samples; k++) {
      const y = -H + (2 * H * k) / samples;
      const x = side * (this.halfWidth(Math.abs(y)) + offset);
      if (k === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
  }
}
