// Spatial-Hash Granular Physics
// ------------------------------------------------------------
// - 위치 Verlet 적분 (x, px)
// - Uniform spatial hash grid (counting sort, 할당 없음) 로 O(N) 근접 탐색
//   + 스텝마다 첫 반복에서 '가까운 쌍' 후보 목록을 만들어 나머지 반복은 그 목록만 푼다 (격자 재탐색 생략)
// - Position-Based Dynamics: 스텝마다 N회 위치 보정 (Gauss-Seidel)
// - 접선 마찰(정지/운동 마찰 원뿔, Macklin et al. 2014 방식) → 실제 안식각 형성
// - 캡슐 선분 충돌체(정적·운동학) + 장면별 추가 제약 훅(OBB 강체, 모래시계 등)
// - 속도 상한 + 미세 진동 정지(sleep)로 폭발과 떨림을 억제
// - 그리기: 고운 규사 스프라이트 아틀라스(sandSprites) drawImage + 빠른 알갱이의 속도 방향 미세 꼬리
// 모든 단위는 무대(stage) 로컬 CSS 픽셀, 초.

import { SAND_TONES } from '../core/config';
import { TAU } from '../core/util';
import { pickGrainCode, sandAtlas } from './sandSprites';
import type { Segment } from './segment';

export const FLAG_RELEASED = 1; // 모래시계 게이트 통과 허가
export const FLAG_FADING = 2; // 사라지는 중 (반지름 축소)
export const FLAG_COUNTED = 4; // 접시 안에 들어와 무게로 계산됨
export const FLAG_GHOST = 8; // 충돌 무시 (연출용)

/** 후보 쌍 기록 거리 = 접촉 거리 × 이 값 (반복 사이에 가까워지는 쌍까지 미리 담는 여유) */
const CAND_SKIN = 1.45;

export interface GrainDrawOptions {
  /** 빠르게 움직이는 알갱이 뒤의 속도 방향 미세 꼬리 (모션 줄이기에서는 끈다) */
  trails?: boolean;
  /** 알갱이별 투명도 (0 이하면 그리지 않음) */
  alphaFor?: (i: number) => number;
}

/** 꼬리 색 (밝은·중간·어두운 톤 묶음). [0] 머리 쪽의 짧고 진한 부분, [1] 끝까지 이어지는 가늘고 옅은 부분 */
const TRAIL_COLORS = [
  ['rgba(228, 210, 176, 0.36)', 'rgba(199, 155, 100, 0.3)', 'rgba(128, 92, 58, 0.26)'],
  ['rgba(228, 210, 176, 0.15)', 'rgba(199, 155, 100, 0.13)', 'rgba(128, 92, 58, 0.12)'],
] as const;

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
  /** 3D 볼륨 깊이 시드 (-1..1) 및 결정 회전 시드 (0..2π) — swap-remove 시에도 알갱이 고유 3D 위치 유지 */
  readonly zSeed: Float32Array;
  readonly rotSeed: Float32Array;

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
  private readonly expLut = new Float32Array(513);
  private expLutMs = -1;
  private gnx = 0;
  private gny = 1;
  wallFriction = 0.55;
  /** 직전 스텝의 dt (꼬리 길이 = 속도 × 시간 계산용) */
  lastDt = 1 / 120;
  /** 꼬리 선 굵기 (CSS px) — 장면이 알갱이 크기에 맞춰 정한다 */
  trailWidth = 1.3;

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
  // 후보 쌍 목록: 첫 반복에서 격자로 찾은 '가까운 쌍'을 기록해 두고, 나머지 반복은 이 목록만 푼다
  private readonly candA: Int32Array;
  private readonly candB: Int32Array;
  private candN = 0;
  private recording = false;
  private candOverflow = false;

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
    this.zSeed = new Float32Array(n);
    this.rotSeed = new Float32Array(n);
    this.sorted = new Int32Array(n);
    this.cellOf = new Int32Array(n);
    this.candA = new Int32Array(n * 6);
    this.candB = new Int32Array(n * 6);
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
    // 원형 단면에 자연스럽게 퍼지는 분포 (삼각분포/사인분포 혼합)
    const u = Math.random() * 2 - 1;
    this.zSeed[i] = u * (0.65 + 0.35 * Math.abs(u));
    this.rotSeed[i] = Math.random() * TAU;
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
      this.zSeed[i] = this.zSeed[last];
      this.rotSeed[i] = this.rotSeed[last];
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

  /**
   * 무대 크기가 바뀌었을 때: 모든 알갱이 반지름을 k 배로 (질량 ∝ 면적 유지).
   * 페이드 중인 알갱이(r = r0 · 진행도)도 비율이 그대로 유지된다.
   */
  scaleRadii(k: number): void {
    if (!(k > 0) || Math.abs(k - 1) < 1e-6) return;
    for (let i = 0; i < this.count; i++) {
      this.r[i] *= k;
      this.r0[i] *= k;
      this.im[i] = 1 / (this.r0[i] * this.r0[i]);
    }
    this.quietSteps = 0;
  }

  /** 모든 알갱이 속도를 0 으로 (Verlet: 이전 위치 = 현재 위치) */
  zeroVelocities(): void {
    this.px.set(this.x.subarray(0, this.count));
    this.py.set(this.y.subarray(0, this.count));
  }

  /**
   * 안전한 재투영: 겹침을 위치 보정으로만 풀고, 그 보정이 속도(Verlet)로 남아 튀지 않도록
   * 매 스텝 속도를 지운다. 리사이즈 직후 반지름·좌표가 한꺼번에 바뀌었을 때 사용.
   */
  relax(steps: number, dt: number): void {
    this.zeroVelocities();
    for (let k = 0; k < steps; k++) {
      this.step(dt);
      this.zeroVelocities();
    }
    this.quietSteps = 0;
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
    this.lastDt = dt;
    const gl = Math.hypot(this.gx, this.gy) || 1;
    this.gnx = this.gx / gl;
    this.gny = this.gy / gl;
    this.integrate(dt);
    this.buildGrid();
    this.contacts = 0;
    this.touch.fill(0, 0, this.count);
    for (let it = 0; it < this.iterations; it++) {
      if (it === 0) {
        // 넓은 단계: 격자 3×3 이웃 탐색 + 가까운 쌍(접촉 거리 × CAND_SKIN 이내) 기록 + 풀기
        this.candN = 0;
        this.candOverflow = false;
        this.recording = true;
        this.solvePairs();
        this.recording = false;
      } else if (this.candOverflow) {
        this.solvePairs();
      } else {
        // 좁은 단계: 기록된 후보 쌍만 같은 순서로 다시 푼다 (격자 재탐색 없음)
        this.solveCandidates();
      }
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

  /** 질량 스케일링 표: expLut[k] = exp(−ms · (k − 256) / 32) */
  private buildExpLut(): void {
    const ms = this.massScaling;
    for (let k = 0; k <= 512; k++) this.expLut[k] = Math.exp((-ms * (k - 256)) / 32);
    this.expLutMs = ms;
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
    const n = this.count;
    const cols = this.cols;
    const rows = this.rows;
    const start = this.cellStart;
    const count = this.cellCount;
    const sorted = this.sorted;
    const cellOf = this.cellOf;
    // 정렬된 배열은 셀 번호 순(래스터 순)으로 묶여 있으므로, 그 묶음을 따라가면
    // 빈 셀을 하나도 들르지 않고 '알갱이가 있는 셀'만 같은 순서로 처리한다 (고운 모래 = 셀 수가 많음).
    let a0 = 0;
    while (a0 < n) {
      const c = cellOf[sorted[a0]];
      const cs = a0;
      const ce = cs + count[c];
      a0 = ce;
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
          const nb = c + 1;
          const s = start[nb];
          const e = s + count[nb];
          for (let b = s; b < e; b++) this.pair(i, sorted[b]);
        }
        if (hasDown) {
          const d = c + cols;
          if (hasLeft) {
            const nb = d - 1;
            const s = start[nb];
            const e = s + count[nb];
            for (let b = s; b < e; b++) this.pair(i, sorted[b]);
          }
          {
            const s = start[d];
            const e = s + count[d];
            for (let b = s; b < e; b++) this.pair(i, sorted[b]);
          }
          if (hasRight) {
            const nb = d + 1;
            const s = start[nb];
            const e = s + count[nb];
            for (let b = s; b < e; b++) this.pair(i, sorted[b]);
          }
        }
      }
    }
  }

  /** 격자 이웃 쌍: (첫 반복이면) 후보로 기록하고, 닿아 있으면 푼다 */
  private pair(i: number, j: number): void {
    const dx = this.x[j] - this.x[i];
    const dy = this.y[j] - this.y[i];
    const rr = this.r[i] + this.r[j];
    const d2 = dx * dx + dy * dy;
    const rs = rr * CAND_SKIN;
    if (d2 >= rs * rs) return;
    if ((this.flags[i] | this.flags[j]) & FLAG_GHOST) return;
    if (this.recording) {
      const n = this.candN;
      if (n < this.candA.length) {
        this.candA[n] = i;
        this.candB[n] = j;
        this.candN = n + 1;
      } else {
        this.candOverflow = true;
      }
    }
    if (d2 < rr * rr) this.resolve(i, j, dx, dy, d2, rr);
  }

  /** 후보 쌍 목록만 다시 풀기 */
  private solveCandidates(): void {
    const A = this.candA;
    const B = this.candB;
    const X = this.x;
    const Y = this.y;
    const R = this.r;
    const n = this.candN;
    for (let k = 0; k < n; k++) {
      const i = A[k];
      const j = B[k];
      const dx = X[j] - X[i];
      const dy = Y[j] - Y[i];
      const rr = R[i] + R[j];
      const d2 = dx * dx + dy * dy;
      if (d2 < rr * rr) this.resolve(i, j, dx, dy, d2, rr);
    }
  }

  /** 두 알갱이 접촉: 침투 해소 + 위치 기반 마찰 */
  private resolve(i: number, j: number, dx: number, dy: number, d2: number, rr: number): void {
    const X = this.x;
    const Y = this.y;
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
      // (Xi − Xj)·ĝ > 0 이면 i 가 더 아래(깊은 쪽) → i 를 더 무겁게(역질량을 작게): wi · exp(−ms·depth)
      // exp 는 깊이 [−8, 8]px 를 1/32px 간격으로 미리 계산한 표에서 읽는다 (접촉마다 Math.exp 호출 생략)
      if (this.expLutMs !== this.massScaling) this.buildExpLut();
      const depth = -(dx * this.gnx + dy * this.gny);
      const t = (depth > 8 ? 8 : depth < -8 ? -8 : depth) * 32 + 256;
      wi *= this.expLut[t | 0];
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

  /**
   * 고운 규사 그리기: (선택) 속도 방향 미세 꼬리 → 스프라이트 아틀라스에서 알갱이마다 drawImage.
   * 아틀라스를 만들 수 없는 환경이면 톤별로 묶은 원 경로로 대신 그린다.
   */
  draw(ctx: CanvasRenderingContext2D, opts: GrainDrawOptions = {}): void {
    const n = this.count;
    if (n === 0) return;
    if (opts.trails) this.drawTrails(ctx);
    const m = ctx.getTransform();
    const atlas = sandAtlas(Math.hypot(m.a, m.b));
    if (!atlas) {
      this.drawArcs(ctx, opts.alphaFor);
      return;
    }
    const X = this.x;
    const Y = this.y;
    const R = this.r;
    const C = this.color;
    const img = atlas.canvas;
    const cell = atlas.cell;
    const k = atlas.k;
    const alphaFor = opts.alphaFor;
    let curAlpha = 1;
    for (let i = 0; i < n; i++) {
      const r = R[i];
      if (r <= 0.05) continue;
      if (alphaFor) {
        const a = alphaFor(i);
        if (a <= 0) continue;
        if (a !== curAlpha) {
          ctx.globalAlpha = a;
          curAlpha = a;
        }
      }
      const c = C[i];
      const d = r * k;
      ctx.drawImage(img, (c & 15) * cell, (c >> 4) * cell, cell, cell, X[i] - d, Y[i] - d, d * 2, d * 2);
    }
    if (curAlpha !== 1) ctx.globalAlpha = 1;
  }

  /** 빠른 알갱이 뒤에 속도 방향으로 짧고 가는 꼬리 (밝기 묶음 3개로 stroke 3회) */
  private drawTrails(ctx: CanvasRenderingContext2D): void {
    const n = this.count;
    const X = this.x;
    const Y = this.y;
    const PX = this.px;
    const PY = this.py;
    const C = this.color;
    const dt = this.lastDt;
    const minD = 200 * dt; // 200 px/s 이상만
    const min2 = minD * minD;
    const lenK = 1 / 50 / dt; // 꼬리 길이 = 속도 × 1/50초 (0.05초 간격의 줄기가 가늘게 이어져 보이도록)
    const maxLen = 10;
    ctx.lineCap = 'round';
    // 두 겹으로 그려 끝으로 갈수록 가늘고 옅어지는 모션 블러처럼 보이게 한다 (막대처럼 보이지 않도록).
    //   겹 0: 머리 쪽 45% — 조금 굵고 진하게 / 겹 1: 전체 길이 — 가늘고 옅게
    for (let layer = 0; layer < 2; layer++) {
      const frac = layer === 0 ? 0.45 : 1;
      ctx.lineWidth = this.trailWidth * (layer === 0 ? 0.9 : 0.55);
      for (let grp = 0; grp < 3; grp++) {
        ctx.beginPath();
        let any = false;
        for (let i = 0; i < n; i++) {
          const tone = C[i] & 15;
          const gIdx = tone < 3 ? 0 : tone < 7 ? 1 : 2;
          if (gIdx !== grp) continue;
          const dx = X[i] - PX[i];
          const dy = Y[i] - PY[i];
          const d2 = dx * dx + dy * dy;
          if (d2 < min2) continue;
          const d = Math.sqrt(d2);
          const len = Math.min(maxLen, d * lenK) * frac;
          ctx.moveTo(X[i], Y[i]);
          ctx.lineTo(X[i] - (dx / d) * len, Y[i] - (dy / d) * len);
          any = true;
        }
        if (any) {
          ctx.strokeStyle = TRAIL_COLORS[layer][grp];
          ctx.stroke();
        }
      }
    }
  }

  /** 대체 경로: 톤별로 원 경로를 묶어 채운다 */
  private drawArcs(ctx: CanvasRenderingContext2D, alphaFor?: (i: number) => number): void {
    const n = this.count;
    for (let t = 0; t < SAND_TONES.length; t++) {
      ctx.fillStyle = SAND_TONES[t];
      ctx.beginPath();
      let any = false;
      for (let i = 0; i < n; i++) {
        if ((this.color[i] & 15) !== t) continue;
        if (alphaFor && alphaFor(i) <= 0) continue;
        const r = this.r[i];
        if (r <= 0.05) continue;
        ctx.moveTo(this.x[i] + r, this.y[i]);
        ctx.arc(this.x[i], this.y[i], r, 0, TAU);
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

/** 모래 반지름/색 무작위 생성 (3가지 입도 small/medium/large + 비발광 천연 규사 10톤) */
export function randomGrain(scale: number, rMin: number, rMax: number): { r: number; c: number } {
  const u = Math.random();
  const span = rMax - rMin;
  // 3단계 자연 입도 분포: 미세 규사(52%) · 중간 규사(35%) · 굵은 석영/운모(13%)
  let norm: number;
  if (u < 0.52) {
    norm = 0.04 + Math.random() * 0.24;
  } else if (u < 0.87) {
    norm = 0.36 + Math.random() * 0.28;
  } else {
    norm = 0.72 + Math.random() * 0.28;
  }
  const r = (rMin + span * norm) * scale;
  return { r, c: pickGrainCode() };
}
