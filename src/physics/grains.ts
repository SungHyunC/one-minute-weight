// Spatial-Hash Granular Physics
// ------------------------------------------------------------
// - 위치 Verlet 적분 (x, px)
// - Uniform spatial hash grid (counting sort, 할당 없음) 로 O(N) 근접 탐색
// - Position-Based Dynamics: 스텝마다 N회 위치 보정 (Gauss-Seidel)
// - 접선 마찰(정지/운동 마찰 원뿔, Macklin et al. 2014 방식) → 실제 안식각 형성
// - 캡슐 선분 충돌체(정적·운동학) + 장면별 추가 제약 훅(OBB 강체, 모래시계 등)
// - 속도 상한 + 미세 진동 정지(sleep)로 폭발과 떨림을 억제
// 모든 단위는 무대(stage) 로컬 CSS 픽셀, 초.

import { TAU } from '../core/util';
import type { Segment } from './segment';

export const FLAG_RELEASED = 1; // 모래시계 게이트 통과 허가
export const FLAG_FADING = 2; // 사라지는 중 (반지름 축소)
export const FLAG_COUNTED = 4; // 접시 안에 들어와 무게로 계산됨
export const FLAG_GHOST = 8; // 충돌 무시 (연출용)

export interface GrainOptions {
  capacity: number;
  gravity?: number;
  iterations?: number;
  friction?: number;
  staticFriction?: number;
  maxSpeed?: number;
  damping?: number;
}

export class GrainSystem {
  readonly capacity: number;
  count = 0;

  // SoA 데이터
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly px: Float32Array;
  readonly py: Float32Array;
  readonly r: Float32Array;
  /** 기준 반지름(페이드 아웃 시 원래 크기 보관) */
  readonly r0: Float32Array;
  /** 역질량 (질량 ∝ 면적) */
  readonly im: Float32Array;
  readonly color: Uint8Array;
  readonly flags: Uint8Array;
  /** 장면에서 자유롭게 쓰는 보조 값 (예: 페이드 진행도) */
  readonly aux: Float32Array;
  readonly touch: Uint8Array;

  // 물리 파라미터
  gx = 0;
  gy = 1800;
  iterations = 3;
  mu = 0.42; // 운동 마찰
  muS = 0.62; // 정지 마찰
  damping = 0.9995;
  maxSpeed = 900; // px/s
  sleepEps = 0.018; // px/step 미만의 미세 이동은 정지
  /**
   * 질량 스케일링 계수 (1/px). 0 이면 끔.
   * 접촉을 풀 때 중력 방향으로 더 깊은(아래쪽) 알갱이를 지수적으로 더 무겁게 취급한다
   * (Macklin et al. 2014, "Unified Particle Physics" 의 mass scaling).
   * 반복 횟수가 적은 PBD 에서 더미가 서서히 가라앉고 옆으로 퍼지는(안식각이 무너지는) 현상을 막는다.
   */
  massScaling = 0;
  private gnx = 0;
  private gny = 1;
  wallFriction = 0.55;

  readonly segments: Segment[] = [];

  /** PBD 반복마다 호출되는 장면별 추가 제약 (OBB, 모래시계 프로파일, 게이트 등) */
  constraintHook: ((iter: number, dt: number) => void) | null = null;

  // 공간 해시 격자
  cellSize = 8;
  gridX0 = 0;
  gridY0 = 0;
  cols = 1;
  rows = 1;
  private cellStart: Int32Array = new Int32Array(1);
  private cellCount: Int32Array = new Int32Array(1);
  private cellFill: Int32Array = new Int32Array(1);
  private sorted: Int32Array;
  private cellOf: Int32Array;

  // 통계 (물리 보기 HUD)
  contacts = 0;
  maxDisp = 0;
  movingCount = 0;
  quietSteps = 0;
  lastStepMs = 0;

  constructor(opts: GrainOptions) {
    const n = opts.capacity;
    this.capacity = n;
    this.x = new Float32Array(n);
    this.y = new Float32Array(n);
    this.px = new Float32Array(n);
    this.py = new Float32Array(n);
    this.r = new Float32Array(n);
    this.r0 = new Float32Array(n);
    this.im = new Float32Array(n);
    this.color = new Uint8Array(n);
    this.flags = new Uint8Array(n);
    this.aux = new Float32Array(n);
    this.touch = new Uint8Array(n);
    this.sorted = new Int32Array(n);
    this.cellOf = new Int32Array(n);
    if (opts.gravity !== undefined) this.gy = opts.gravity;
    if (opts.iterations !== undefined) this.iterations = opts.iterations;
    if (opts.friction !== undefined) this.mu = opts.friction;
    if (opts.staticFriction !== undefined) this.muS = opts.staticFriction;
    if (opts.maxSpeed !== undefined) this.maxSpeed = opts.maxSpeed;
    if (opts.damping !== undefined) this.damping = opts.damping;
  }

  /** 해시 격자 범위 설정. 셀 크기는 최대 지름보다 조금 크게 → 3×3 이웃만 보면 충분. */
  configureGrid(x0: number, y0: number, x1: number, y1: number, maxRadius: number): void {
    this.cellSize = Math.max(4, maxRadius * 2 + 1);
    this.gridX0 = x0;
    this.gridY0 = y0;
    this.cols = Math.max(1, Math.ceil((x1 - x0) / this.cellSize));
    this.rows = Math.max(1, Math.ceil((y1 - y0) / this.cellSize));
    const cells = this.cols * this.rows;
    if (this.cellStart.length < cells) {
      this.cellStart = new Int32Array(cells);
      this.cellCount = new Int32Array(cells);
      this.cellFill = new Int32Array(cells);
    }
  }

  /** 알갱이 추가. 반환값: 인덱스 (가득 차면 -1) */
  add(x: number, y: number, r: number, color: number, vx = 0, vy = 0, dt = 1 / 120): number {
    if (this.count >= this.capacity) return -1;
    const i = this.count++;
    this.x[i] = x;
    this.y[i] = y;
    this.px[i] = x - vx * dt;
    this.py[i] = y - vy * dt;
    this.r[i] = r;
    this.r0[i] = r;
    this.im[i] = 1 / (r * r);
    this.color[i] = color;
    this.flags[i] = 0;
    this.aux[i] = 0;
    this.touch[i] = 0;
    this.quietSteps = 0;
    return i;
  }

  /** swap-remove: 마지막 알갱이를 i 자리로 옮긴다 (인덱스 순서는 보장하지 않음) */
  remove(i: number): void {
    const last = --this.count;
    if (i !== last) {
      this.x[i] = this.x[last];
      this.y[i] = this.y[last];
      this.px[i] = this.px[last];
      this.py[i] = this.py[last];
      this.r[i] = this.r[last];
      this.r0[i] = this.r0[last];
      this.im[i] = this.im[last];
      this.color[i] = this.color[last];
      this.flags[i] = this.flags[last];
      this.aux[i] = this.aux[last];
      this.touch[i] = this.touch[last];
    }
    this.quietSteps = 0;
  }

  clear(): void {
    this.count = 0;
    this.quietSteps = 0;
  }

  /** 속도 변화 적용 (Verlet: 이전 위치를 반대로 옮긴다) */
  addVelocity(i: number, vx: number, vy: number, dt: number): void {
    this.px[i] -= vx * dt;
    this.py[i] -= vy * dt;
  }

  velocityX(i: number, dt: number): number {
    return (this.x[i] - this.px[i]) / dt;
  }

  velocityY(i: number, dt: number): number {
    return (this.y[i] - this.py[i]) / dt;
  }

  /** 근처에 다른 알갱이가 없는지 (스폰 겹침 방지). 격자는 직전 스텝 기준이라 최근 추가분은 직접 검사. */
  isFree(x: number, y: number, r: number, recentFrom = this.count): boolean {
    const X = this.x;
    const Y = this.y;
    const R = this.r;
    // 1) 최근에 추가되어 아직 격자에 없는 알갱이
    for (let i = recentFrom; i < this.count; i++) {
      const dx = X[i] - x;
      const dy = Y[i] - y;
      const rr = R[i] + r;
      if (dx * dx + dy * dy < rr * rr) return false;
    }
    // 2) 격자 탐색
    const cs = this.cellSize;
    const cx = Math.floor((x - this.gridX0) / cs);
    const cy = Math.floor((y - this.gridY0) / cs);
    for (let oy = -1; oy <= 1; oy++) {
      const yy = cy + oy;
      if (yy < 0 || yy >= this.rows) continue;
      for (let ox = -1; ox <= 1; ox++) {
        const xx = cx + ox;
        if (xx < 0 || xx >= this.cols) continue;
        const c = yy * this.cols + xx;
        const s = this.cellStart[c];
        const e = s + this.cellCount[c];
        for (let a = s; a < e; a++) {
          const j = this.sorted[a];
          if (j >= this.count) continue;
          const dx = X[j] - x;
          const dy = Y[j] - y;
          const rr = R[j] + r;
          if (dx * dx + dy * dy < rr * rr) return false;
        }
      }
    }
    return true;
  }

  /** 반경 안의 알갱이 순회 (격자 기준, 직전 스텝 위치) */
  forEachNear(x: number, y: number, radius: number, fn: (i: number) => void): void {
    const cs = this.cellSize;
    const c0x = Math.max(0, Math.floor((x - radius - this.gridX0) / cs));
    const c1x = Math.min(this.cols - 1, Math.floor((x + radius - this.gridX0) / cs));
    const c0y = Math.max(0, Math.floor((y - radius - this.gridY0) / cs));
    const c1y = Math.min(this.rows - 1, Math.floor((y + radius - this.gridY0) / cs));
    const r2 = radius * radius;
    for (let cy = c0y; cy <= c1y; cy++) {
      for (let cx = c0x; cx <= c1x; cx++) {
        const c = cy * this.cols + cx;
        const s = this.cellStart[c];
        const e = s + this.cellCount[c];
        for (let a = s; a < e; a++) {
          const i = this.sorted[a];
          if (i >= this.count) continue;
          const dx = this.x[i] - x;
          const dy = this.y[i] - y;
          if (dx * dx + dy * dy <= r2) fn(i);
        }
      }
    }
  }

  /** 시스템이 충분히 고요한지 (연속 정지 스텝 수 기준) — 장면이 스텝을 건너뛰어 CPU 절약 */
  isAsleep(minQuietSteps = 45): boolean {
    return this.quietSteps >= minQuietSteps;
  }

  wake(): void {
    this.quietSteps = 0;
  }

  // ---------------------------------------------------------------------------
  // 시뮬레이션
  // ---------------------------------------------------------------------------

  step(dt: number): void {
    const t0 = performance.now();
    const gl = Math.hypot(this.gx, this.gy) || 1;
    this.gnx = this.gx / gl;
    this.gny = this.gy / gl;
    this.integrate(dt);
    this.buildGrid();
    this.contacts = 0;
    this.touch.fill(0, 0, this.count);
    for (let it = 0; it < this.iterations; it++) {
      this.solvePairs();
      this.solveSegments();
      if (this.constraintHook) this.constraintHook(it, dt);
    }
    this.finish();
    this.lastStepMs = performance.now() - t0;
  }

  private integrate(dt: number): void {
    const n = this.count;
    const X = this.x;
    const Y = this.y;
    const PX = this.px;
    const PY = this.py;
    const ax = this.gx * dt * dt;
    const ay = this.gy * dt * dt;
    const damp = this.damping;
    const maxStep = this.maxSpeed * dt;
    const maxStep2 = maxStep * maxStep;
    for (let i = 0; i < n; i++) {
      let vx = (X[i] - PX[i]) * damp;
      let vy = (Y[i] - PY[i]) * damp;
      const s2 = vx * vx + vy * vy;
      if (s2 > maxStep2) {
        const k = maxStep / Math.sqrt(s2);
        vx *= k;
        vy *= k;
      }
      PX[i] = X[i];
      PY[i] = Y[i];
      X[i] += vx + ax;
      Y[i] += vy + ay;
    }
  }

  private buildGrid(): void {
    const n = this.count;
    const cols = this.cols;
    const rows = this.rows;
    const cells = cols * rows;
    const cs = this.cellSize;
    const x0 = this.gridX0;
    const y0 = this.gridY0;
    const count = this.cellCount;
    const start = this.cellStart;
    const fill = this.cellFill;
    count.fill(0, 0, cells);
    for (let i = 0; i < n; i++) {
      let cx = Math.floor((this.x[i] - x0) / cs);
      let cy = Math.floor((this.y[i] - y0) / cs);
      if (cx < 0) cx = 0;
      else if (cx >= cols) cx = cols - 1;
      if (cy < 0) cy = 0;
      else if (cy >= rows) cy = rows - 1;
      const c = cy * cols + cx;
      this.cellOf[i] = c;
      count[c]++;
    }
    let acc = 0;
    for (let c = 0; c < cells; c++) {
      start[c] = acc;
      fill[c] = acc;
      acc += count[c];
    }
    for (let i = 0; i < n; i++) {
      const c = this.cellOf[i];
      this.sorted[fill[c]++] = i;
    }
  }

  private solvePairs(): void {
    const cols = this.cols;
    const rows = this.rows;
    const start = this.cellStart;
    const count = this.cellCount;
    const sorted = this.sorted;
    const cells = cols * rows;
    for (let c = 0; c < cells; c++) {
      const cnt = count[c];
      if (cnt === 0) continue;
      const cs = start[c];
      const ce = cs + cnt;
      const cx = c % cols;
      const cy = (c - cx) / cols;
      const hasRight = cx + 1 < cols;
      const hasDown = cy + 1 < rows;
      const hasLeft = cx > 0;
      for (let a = cs; a < ce; a++) {
        const i = sorted[a];
        // 같은 셀
        for (let b = a + 1; b < ce; b++) this.pair(i, sorted[b]);
        // 반쪽 이웃: →, ↙, ↓, ↘ (각 쌍을 한 번만 처리)
        if (hasRight) {
          const n = c + 1;
          const s = start[n];
          const e = s + count[n];
          for (let b = s; b < e; b++) this.pair(i, sorted[b]);
        }
        if (hasDown) {
          const d = c + cols;
          if (hasLeft) {
            const n = d - 1;
            const s = start[n];
            const e = s + count[n];
            for (let b = s; b < e; b++) this.pair(i, sorted[b]);
          }
          {
            const s = start[d];
            const e = s + count[d];
            for (let b = s; b < e; b++) this.pair(i, sorted[b]);
          }
          if (hasRight) {
            const n = d + 1;
            const s = start[n];
            const e = s + count[n];
            for (let b = s; b < e; b++) this.pair(i, sorted[b]);
          }
        }
      }
    }
  }

  /** 두 알갱이 접촉: 침투 해소 + 위치 기반 마찰 */
  private pair(i: number, j: number): void {
    const X = this.x;
    const Y = this.y;
    let dx = X[j] - X[i];
    let dy = Y[j] - Y[i];
    const rr = this.r[i] + this.r[j];
    const d2 = dx * dx + dy * dy;
    if (d2 >= rr * rr) return;
    const fl = this.flags;
    if ((fl[i] | fl[j]) & FLAG_GHOST) return;
    let d = Math.sqrt(d2);
    if (d < 1e-5) {
      // 완전히 겹친 경우: 임의 방향으로 분리
      const a = Math.random() * TAU;
      dx = Math.cos(a) * 1e-3;
      dy = Math.sin(a) * 1e-3;
      d = 1e-3;
    }
    const nx = dx / d;
    const ny = dy / d;
    const pen = rr - d;
    let wi = this.im[i];
    const wj = this.im[j];
    if (this.massScaling > 0) {
      // (Xi − Xj)·ĝ > 0 이면 i 가 더 아래(깊은 쪽) → i 를 더 무겁게(역질량을 작게)
      const depth = -(dx * this.gnx + dy * this.gny);
      const k = this.massScaling * (depth > 8 ? 8 : depth < -8 ? -8 : depth);
      wi *= Math.exp(-k);
    }
    const ws = wi + wj;
    const s = pen / ws;
    X[i] -= nx * s * wi;
    Y[i] -= ny * s * wi;
    X[j] += nx * s * wj;
    Y[j] += ny * s * wj;

    // 접선 마찰: 이번 스텝의 상대 변위 중 접선 성분을 줄인다
    const rvx = X[j] - this.px[j] - (X[i] - this.px[i]);
    const rvy = Y[j] - this.py[j] - (Y[i] - this.py[i]);
    const vn = rvx * nx + rvy * ny;
    const tx = rvx - vn * nx;
    const ty = rvy - vn * ny;
    const tl2 = tx * tx + ty * ty;
    if (tl2 > 1e-14) {
      const tl = Math.sqrt(tl2);
      const f = tl < this.muS * pen ? 1 : Math.min((this.mu * pen) / tl, 1);
      const fx = (tx * f) / ws;
      const fy = (ty * f) / ws;
      X[i] += fx * wi;
      Y[i] += fy * wi;
      X[j] -= fx * wj;
      Y[j] -= fy * wj;
    }
    this.contacts++;
    this.touch[i] = 1;
    this.touch[j] = 1;
  }

  private solveSegments(): void {
    const segs = this.segments;
    if (segs.length === 0) return;
    const n = this.count;
    const X = this.x;
    const Y = this.y;
    const PX = this.px;
    const PY = this.py;
    const R = this.r;
    const fl = this.flags;
    const muBase = this.wallFriction;
    for (let k = 0; k < segs.length; k++) {
      const s = segs[k];
      if (!s.enabled) continue;
      const pad = s.radius + 4 + (s.oneSided ? s.depth : 0);
      const minX = Math.min(s.ax, s.bx) - pad;
      const maxX = Math.max(s.ax, s.bx) + pad;
      const minY = Math.min(s.ay, s.by) - pad;
      const maxY = Math.max(s.ay, s.by) + pad;
      const mu = muBase * s.friction;
      for (let i = 0; i < n; i++) {
        const xi = X[i];
        const yi = Y[i];
        if (xi < minX || xi > maxX || yi < minY || yi > maxY) continue;
        if (fl[i] & FLAG_GHOST) continue;
        let t = ((xi - s.ax) * s.dx + (yi - s.ay) * s.dy) / s.len2;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
        const cx = s.ax + s.dx * t;
        const cy = s.ay + s.dy * t;
        const ri = R[i] + s.radius;
        let nx: number;
        let ny: number;
        let pen: number;
        if (s.oneSided && t > 0 && t < 1) {
          const sd = (xi - s.ax) * s.nx + (yi - s.ay) * s.ny;
          if (sd >= ri || sd < -s.depth) continue;
          nx = s.nx;
          ny = s.ny;
          pen = ri - sd;
        } else {
          const ex = xi - cx;
          const ey = yi - cy;
          const d2 = ex * ex + ey * ey;
          if (d2 >= ri * ri) continue;
          const d = Math.sqrt(d2);
          if (d < 1e-6) {
            nx = s.nx;
            ny = s.ny;
          } else {
            nx = ex / d;
            ny = ey / d;
          }
          pen = ri - d;
        }
        X[i] = xi + nx * pen;
        Y[i] = yi + ny * pen;
        // 표면 마찰 (움직이는 표면이면 그 변위를 기준으로)
        const vx = X[i] - PX[i] - s.mx;
        const vy = Y[i] - PY[i] - s.my;
        const vn = vx * nx + vy * ny;
        const tx = vx - vn * nx;
        const ty = vy - vn * ny;
        const tl2 = tx * tx + ty * ty;
        if (tl2 > 1e-14) {
          const tl = Math.sqrt(tl2);
          const f = tl < mu * 1.3 * pen ? 1 : Math.min((mu * pen) / tl, 1);
          X[i] -= tx * f;
          Y[i] -= ty * f;
        }
        this.touch[i] = 1;
      }
    }
  }

  /** 스텝 마무리: 미세 진동 정지 + 통계 */
  private finish(): void {
    const n = this.count;
    const X = this.x;
    const Y = this.y;
    const PX = this.px;
    const PY = this.py;
    const eps2 = this.sleepEps * this.sleepEps;
    let maxD2 = 0;
    let moving = 0;
    for (let i = 0; i < n; i++) {
      const dx = X[i] - PX[i];
      const dy = Y[i] - PY[i];
      const d2 = dx * dx + dy * dy;
      if (d2 > maxD2) maxD2 = d2;
      if (d2 < eps2 && this.touch[i]) {
        // 접촉 중인 거의 정지한 알갱이 → 속도 제거 (더미가 미세하게 떨리지 않도록)
        PX[i] = X[i];
        PY[i] = Y[i];
      } else if (d2 > 0.09) {
        moving++;
      }
    }
    this.maxDisp = Math.sqrt(maxD2);
    this.movingCount = moving;
    if (this.maxDisp < 0.05) this.quietSteps++;
    else this.quietSteps = 0;
  }

  // ---------------------------------------------------------------------------
  // 그리기
  // ---------------------------------------------------------------------------

  /** 색상별로 경로를 묶어 한 번에 채운다 (fill 호출 4회). */
  draw(ctx: CanvasRenderingContext2D, palette: readonly string[], alphaFor?: (i: number) => number): void {
    const n = this.count;
    const X = this.x;
    const Y = this.y;
    const R = this.r;
    const C = this.color;
    for (let c = 0; c < palette.length; c++) {
      ctx.fillStyle = palette[c];
      ctx.beginPath();
      let any = false;
      for (let i = 0; i < n; i++) {
        if (C[i] !== c) continue;
        if (alphaFor && alphaFor(i) <= 0) continue;
        const r = R[i];
        if (r <= 0.05) continue;
        ctx.moveTo(X[i] + r, Y[i]);
        ctx.arc(X[i], Y[i], r, 0, TAU);
        any = true;
      }
      if (any) ctx.fill();
    }
  }

  /** 디버그: 점유 셀 격자 */
  drawGrid(ctx: CanvasRenderingContext2D): void {
    const cs = this.cellSize;
    ctx.beginPath();
    const cols = this.cols;
    const cells = cols * this.rows;
    for (let c = 0; c < cells; c++) {
      if (this.cellCount[c] === 0) continue;
      const cx = c % cols;
      const cy = (c - cx) / cols;
      ctx.rect(this.gridX0 + cx * cs + 0.5, this.gridY0 + cy * cs + 0.5, cs - 1, cs - 1);
    }
    ctx.stroke();
  }

  /** 디버그: 속도 벡터 (움직이는 알갱이만) */
  drawVelocities(ctx: CanvasRenderingContext2D, dt: number, scale = 0.035): void {
    ctx.beginPath();
    for (let i = 0; i < this.count; i++) {
      const vx = (this.x[i] - this.px[i]) / dt;
      const vy = (this.y[i] - this.py[i]) / dt;
      if (vx * vx + vy * vy < 900) continue;
      ctx.moveTo(this.x[i], this.y[i]);
      ctx.lineTo(this.x[i] + vx * scale, this.y[i] + vy * scale);
    }
    ctx.stroke();
  }

  drawCircles(ctx: CanvasRenderingContext2D): void {
    ctx.beginPath();
    for (let i = 0; i < this.count; i++) {
      const r = this.r[i];
      ctx.moveTo(this.x[i] + r, this.y[i]);
      ctx.arc(this.x[i], this.y[i], r, 0, TAU);
    }
    ctx.stroke();
  }
}

/** 모래 반지름/색 무작위 생성 (자연 규사 4톤, 미세하게 다른 크기) */
export function randomGrain(scale: number, rMin: number, rMax: number): { r: number; c: number } {
  // 작은 알갱이가 약간 더 많도록 치우친 분포
  const t = Math.random();
  const r = (rMin + (rMax - rMin) * t * (0.55 + 0.45 * t)) * scale;
  const u = Math.random();
  const c = u < 0.34 ? 0 : u < 0.62 ? 1 : u < 0.86 ? 2 : 3;
  return { r, c };
}
