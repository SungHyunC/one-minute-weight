// OBB 강체 (회전 가능한 직사각형) — 2막 알림 블록
// ------------------------------------------------------------
// 상태:
//   lodged : 깔때기에 끼어 있는 정적 장애물 (모래가 위에 쌓인다)
//   held   : 포인터가 잡고 있음 — Box2D 식 소프트 마우스 조인트로 잡은 '점'만 끌어당긴다.
//            중력 + 잡은 점 오프셋 → 토크 → 진자처럼 흔들리고, 위에 얹힌 모래의 하중이
//            충격량으로 전달되어 처지고 기운다.
//   free   : 손을 떠난 상태. 선속도·각속도 관성으로 날아가며 무대 밖으로 나가면 gone.
//   gone   : 치워짐
// 질량 ∝ 면적 × 밀도, 관성 모멘트 I = m (w² + h²) / 12

import { TAU } from '../core/util';

export type BoxState = 'lodged' | 'held' | 'free' | 'gone';

export class RigidBox {
  x: number;
  y: number;
  angle: number;
  vx = 0;
  vy = 0;
  w = 0; // 각속도 rad/s
  readonly hw: number;
  readonly hh: number;
  readonly mass: number;
  readonly invMass: number;
  readonly inertia: number;
  readonly invInertia: number;
  state: BoxState = 'lodged';
  cos = 1;
  sin = 0;

  // 소프트 마우스 조인트
  jointHz = 4.2;
  jointZeta = 0.72;
  grabLX = 0;
  grabLY = 0;
  targetX = 0;
  targetY = 0;

  // 디버그 표시용: 최근 스텝에서 받은 모래 충격량, 접촉점
  loadImpulseX = 0;
  loadImpulseY = 0;
  contactCount = 0;

  /** 처음 끼워져 있던 자세 (리셋용) */
  readonly home: { x: number; y: number; angle: number };

  constructor(x: number, y: number, width: number, height: number, angle: number, density = 0.35) {
    this.x = x;
    this.y = y;
    this.angle = angle;
    this.hw = width / 2;
    this.hh = height / 2;
    this.mass = width * height * density;
    this.invMass = 1 / this.mass;
    this.inertia = (this.mass * (width * width + height * height)) / 12;
    this.invInertia = 1 / this.inertia;
    this.home = { x, y, angle };
    this.updateRot();
  }

  updateRot(): void {
    this.cos = Math.cos(this.angle);
    this.sin = Math.sin(this.angle);
  }

  reset(): void {
    this.x = this.home.x;
    this.y = this.home.y;
    this.angle = this.home.angle;
    this.vx = this.vy = this.w = 0;
    this.state = 'lodged';
    this.updateRot();
  }

  /** 월드 → 로컬 */
  localX(px: number, py: number): number {
    return (px - this.x) * this.cos + (py - this.y) * this.sin;
  }

  localY(px: number, py: number): number {
    return -(px - this.x) * this.sin + (py - this.y) * this.cos;
  }

  /** 로컬 → 월드 */
  worldX(lx: number, ly: number): number {
    return this.x + lx * this.cos - ly * this.sin;
  }

  worldY(lx: number, ly: number): number {
    return this.y + lx * this.sin + ly * this.cos;
  }

  contains(px: number, py: number, pad = 0): boolean {
    const lx = this.localX(px, py);
    const ly = this.localY(px, py);
    return Math.abs(lx) <= this.hw + pad && Math.abs(ly) <= this.hh + pad;
  }

  /** 월드 좌표 AABB 반폭/반높이 */
  extentX(): number {
    return Math.abs(this.hw * this.cos) + Math.abs(this.hh * this.sin);
  }

  extentY(): number {
    return Math.abs(this.hw * this.sin) + Math.abs(this.hh * this.cos);
  }

  /** 중심에서 r 만큼 떨어진 점의 속도 */
  pointVX(ry: number): number {
    return this.vx - this.w * ry;
  }

  pointVY(rx: number): number {
    return this.vy + this.w * rx;
  }

  applyImpulse(jx: number, jy: number, rx: number, ry: number): void {
    this.vx += jx * this.invMass;
    this.vy += jy * this.invMass;
    this.w += (rx * jy - ry * jx) * this.invInertia;
  }

  startDrag(px: number, py: number): void {
    this.state = 'held';
    this.grabLX = this.localX(px, py);
    this.grabLY = this.localY(px, py);
    this.targetX = px;
    this.targetY = py;
  }

  /** 잡은 점의 현재 월드 위치 */
  grabWorldX(): number {
    return this.worldX(this.grabLX, this.grabLY);
  }

  grabWorldY(): number {
    return this.worldY(this.grabLX, this.grabLY);
  }

  step(dt: number, gravity: number): void {
    if (this.state === 'lodged' || this.state === 'gone') return;
    this.vy += gravity * dt;
    if (this.state === 'held') this.solveMouseJoint(dt, gravity);
    // 공기 저항 (아주 약하게)
    const lin = this.state === 'held' ? 0.996 : 0.9985;
    this.vx *= lin;
    this.vy *= lin;
    this.w *= this.state === 'held' ? 0.985 : 0.997;
    // 각속도 상한 (폭주 방지)
    if (this.w > 22) this.w = 22;
    else if (this.w < -22) this.w = -22;
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.angle += this.w * dt;
    if (this.angle > Math.PI) this.angle -= TAU;
    else if (this.angle < -Math.PI) this.angle += TAU;
    this.updateRot();
  }

  /** Box2D b2MouseJoint 와 같은 소프트 점 제약 (주파수/감쇠비 파라미터) */
  private solveMouseJoint(dt: number, gravity: number): void {
    const m = this.mass;
    const omega = TAU * this.jointHz;
    const d = 2 * m * this.jointZeta * omega;
    const k = m * omega * omega;
    let gamma = dt * (d + dt * k);
    gamma = gamma > 0 ? 1 / gamma : 0;
    const beta = dt * k * gamma;

    const rx = this.grabLX * this.cos - this.grabLY * this.sin;
    const ry = this.grabLX * this.sin + this.grabLY * this.cos;
    const iM = this.invMass;
    const iI = this.invInertia;
    const k11 = iM + iI * ry * ry + gamma;
    const k12 = -iI * rx * ry;
    const k22 = iM + iI * rx * rx + gamma;
    let det = k11 * k22 - k12 * k12;
    if (Math.abs(det) < 1e-12) return;
    det = 1 / det;
    const m11 = k22 * det;
    const m12 = -k12 * det;
    const m22 = k11 * det;

    const cx = (this.x + rx - this.targetX) * beta;
    const cy = (this.y + ry - this.targetY) * beta;
    const cdx = this.vx - this.w * ry;
    const cdy = this.vy + this.w * rx;
    let ix = -(m11 * (cdx + cx) + m12 * (cdy + cy));
    let iy = -(m12 * (cdx + cx) + m22 * (cdy + cy));
    const maxImpulse = dt * 900 * m * gravity;
    const il = Math.hypot(ix, iy);
    if (il > maxImpulse) {
      ix *= maxImpulse / il;
      iy *= maxImpulse / il;
    }
    this.vx += iM * ix;
    this.vy += iM * iy;
    this.w += iI * (rx * iy - ry * ix);
  }

  /** 꼭짓점 4개 (월드) — 그리기/디버그 */
  corners(out: number[] = []): number[] {
    const c = this.cos;
    const s = this.sin;
    const hw = this.hw;
    const hh = this.hh;
    out.length = 0;
    out.push(
      this.x - hw * c + hh * s,
      this.y - hw * s - hh * c,
      this.x + hw * c + hh * s,
      this.y + hw * s - hh * c,
      this.x + hw * c - hh * s,
      this.y + hw * s + hh * c,
      this.x - hw * c - hh * s,
      this.y - hw * s + hh * c,
    );
    return out;
  }
}
