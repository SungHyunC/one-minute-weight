// 1막 · 낙하와 쌓임 — "딱 1분만 보려 했다."
// 상단의 좁은 틈에서 초당 10알(0.1초당 1알)씩 모래가 떨어져 하단 선반 위에 실제 안식각의 더미를 쌓는다.
// 포인터로 더미를 쓸면 파도처럼 갈라지고, 탭/클릭하면 그 자리에 모래 한 줌이 떨어진다.

import { COLORS, FONT_MONO, GRAIN_R_MAX, GRAIN_R_MIN, GRAINS_PER_MINUTE, grainScaleFor, SECONDS_PER_GRAIN } from '../core/config';
import { Scene, perf, type PointerInfo } from '../core/scene';
import { clamp, rand, TAU } from '../core/util';
import { DEBUG_FAINT, DEBUG_INK, drawSegments, hud } from '../physics/debugDraw';
import { GrainSystem, randomGrain } from '../physics/grains';
import { makeSegment, type Segment } from '../physics/segment';

interface Handful {
  x: number;
  y: number;
  left: number;
}

export class Act1Fall extends Scene {
  readonly sys: GrainSystem;
  private readonly cap: number;
  private scale = 1;
  private slitX = 0;
  private slitY = 14;
  private trayY = 0;
  private trayX0 = 0;
  private trayX1 = 0;
  private lipH = 12;
  private floor!: Segment;
  private lipL!: Segment;
  private lipR!: Segment;
  private emitAcc = 0;
  private handfuls: Handful[] = [];
  private pointer = { x: 0, y: 0, vx: 0, vy: 0, t: -1, hover: false };
  private lastDt = 1 / 120;
  /** 소리용: 최근 착지 활동 */
  private landing = 0;

  constructor(mobile: boolean) {
    super();
    this.mobile = mobile;
    this.cap = mobile ? 700 : 900;
    this.sys = new GrainSystem({ capacity: this.cap, iterations: 3 });
    // 아래 알갱이를 더 무겁게 풀어 더미가 퍼지지 않고 안식각(약 26~29°)으로 선다
    this.sys.massScaling = 0.2;
  }

  /** 현재 쌓인(무대 안의) 모래 수 */
  grainCount(): number {
    return this.sys.count;
  }

  secondsWorth(): number {
    return this.sys.count * SECONDS_PER_GRAIN;
  }

  layout(w: number, h: number, first: boolean): void {
    const prevW = this.w;
    const prevH = this.h;
    this.w = w;
    this.h = h;
    const trayHalf = Math.min(w * (w < 520 ? 0.46 : 0.42), 360);
    if (first) {
      // 600알이 안식각(약 26°) 더미로 받침 안에 모두 올라가도록 알갱이 크기 상한을 정한다
      // (좁은 모바일 무대에서 받침 밖으로 흘러넘쳐 600알에 영영 닿지 못하는 일을 막는다)
      const rAvg0 = (GRAIN_R_MIN + GRAIN_R_MAX) / 2;
      const fitHalf = trayHalf - 12;
      const sFit = Math.sqrt(
        (fitHalf * fitHalf * Math.tan((26 * Math.PI) / 180)) / (GRAINS_PER_MINUTE * 3.6 * rAvg0 * rAvg0),
      );
      this.scale = Math.max(0.6, Math.min(grainScaleFor(w, h), sFit));
    }
    const s = this.scale;
    this.slitX = Math.round(w / 2);
    this.slitY = 16;
    this.trayX0 = this.slitX - trayHalf;
    this.trayX1 = this.slitX + trayHalf;
    this.trayY = Math.round(h - Math.max(46, h * 0.1));
    this.lipH = 12 * s + 2;

    this.sys.segments.length = 0;
    this.floor = makeSegment(this.trayX0, this.trayY, this.trayX1, this.trayY, {
      radius: 1.5,
      oneSided: true,
      depth: 16,
      tag: 'shelf',
    });
    this.lipL = makeSegment(this.trayX0, this.trayY, this.trayX0, this.trayY - this.lipH, { radius: 1.5, tag: 'lip' });
    this.lipR = makeSegment(this.trayX1, this.trayY, this.trayX1, this.trayY - this.lipH, { radius: 1.5, tag: 'lip' });
    this.sys.segments.push(this.floor, this.lipL, this.lipR);
    this.sys.configureGrid(-20, -40, w + 20, h + 40, GRAIN_R_MAX * s);

    // 리사이즈: 기존 모래를 새 선반 기준으로 옮긴다
    if (!first && prevW > 0 && this.sys.count > 0) {
      const sx = w / prevW;
      const dy = this.trayY - (prevH - Math.max(46, prevH * 0.1));
      const cx0 = prevW / 2;
      for (let i = 0; i < this.sys.count; i++) {
        const nx = this.slitX + (this.sys.x[i] - cx0) * Math.min(1, sx);
        this.sys.px[i] += nx - this.sys.x[i];
        this.sys.x[i] = nx;
        this.sys.y[i] += dy;
        this.sys.py[i] += dy;
      }
      this.sys.wake();
    }
  }

  onFirstVisible(): void {
    if (this.reduced) this.fillInstantly(GRAINS_PER_MINUTE);
  }

  setReduced(on: boolean): void {
    super.setReduced(on);
    if (on && this.started && this.sys.count < GRAINS_PER_MINUTE) this.fillInstantly(GRAINS_PER_MINUTE);
  }

  reset(): void {
    this.sys.clear();
    this.handfuls.length = 0;
    this.emitAcc = 0;
    if (this.reduced && this.started) this.fillInstantly(GRAINS_PER_MINUTE);
    this.touch(true);
  }

  /** 모션 줄이기: 남은 모래를 더미 모양으로 한 번에 채우고 정착시킨다 */
  private fillInstantly(target: number): void {
    const s = this.scale;
    const rAvg = ((GRAIN_R_MIN + GRAIN_R_MAX) / 2) * s;
    const dx = rAvg * 2.05;
    const dy = rAvg * 1.8;
    const slope = Math.tan((24 * Math.PI) / 180);
    // 받침 가장자리 턱에서 넉넉히 떨어진 곳까지만 (턱 너머로 흘러 사라지지 않게)
    const half = (this.trayX1 - this.trayX0) / 2 - 6 - rAvg * 3;
    // 정착 중에 가장자리로 굴러 떨어진 알갱이가 있으면 다시 채워 정확히 target 알을 맞춘다
    for (let attempt = 0; attempt < 4; attempt++) {
      const need = target - this.sys.count;
      if (need <= 0) break;
      // 필요한 알갱이 면적과 같은 원뿔(안식각 24°) — 꼭대기 높이 H = √(A·tanθ)
      const peak = Math.sqrt(this.sys.count * dx * dy * slope + need * dx * dy * slope);
      let placed = 0;
      // 기존 더미 위에 겹치지 않도록 아래에서부터 빈자리를 채운다
      for (let row = 0; placed < need && row < 400; row++) {
        const y = this.trayY - rAvg - 1 - row * dy;
        const heightAbove = this.trayY - y;
        const hw = Math.min(half, Math.max(rAvg * 2, (peak - heightAbove) / slope));
        const off = row % 2 ? dx / 2 : 0;
        for (let x = this.slitX - hw + off; x <= this.slitX + hw && placed < need; x += dx) {
          const g = randomGrain(s, GRAIN_R_MIN, GRAIN_R_MAX);
          if (!this.sys.isFree(x, y, g.r + 0.3)) continue;
          if (this.sys.add(x, y, g.r, g.c) >= 0) placed++;
        }
      }
      for (let k = 0; k < 200; k++) {
        this.sys.step(1 / 120);
        this.cleanup();
      }
    }
    this.touch(true);
  }

  step(dt: number): void {
    this.lastDt = dt;
    const s = this.scale;
    // 1) 상단 틈에서 0.1초당 1알
    if (!this.reduced && this.sys.count < GRAINS_PER_MINUTE) {
      this.emitAcc += dt;
      while (this.emitAcc >= SECONDS_PER_GRAIN) {
        this.emitAcc -= SECONDS_PER_GRAIN;
        if (this.sys.count >= GRAINS_PER_MINUTE) break;
        const g = randomGrain(s, GRAIN_R_MIN, GRAIN_R_MAX);
        this.sys.add(this.slitX + rand(-1.6, 1.6), this.slitY + 3, g.r, g.c, rand(-6, 6), 60, dt);
      }
    } else {
      this.emitAcc = 0;
    }

    // 2) 탭으로 추가한 모래 한 줌: 몇 스텝에 걸쳐 쏟아진다
    for (let k = this.handfuls.length - 1; k >= 0; k--) {
      const hf = this.handfuls[k];
      let spawned = 0;
      for (let tries = 0; tries < 14 && spawned < 4 && hf.left > 0; tries++) {
        if (this.sys.count >= this.cap) {
          hf.left = 0;
          break;
        }
        const g = randomGrain(s, GRAIN_R_MIN, GRAIN_R_MAX);
        const a = Math.random() * TAU;
        const rr = Math.sqrt(Math.random()) * 12 * s;
        const x = hf.x + Math.cos(a) * rr;
        const y = hf.y + Math.sin(a) * rr * 0.6;
        if (!this.sys.isFree(x, y, g.r + 0.4, this.sys.count - 24)) continue;
        this.sys.add(x, y, g.r, g.c, rand(-30, 30), rand(20, 80), dt);
        hf.left--;
        spawned++;
      }
      if (spawned === 0 && hf.left > 0) hf.y -= 3; // 자리가 없으면 조금 위에서
      if (hf.left <= 0 || hf.y < -20) this.handfuls.splice(k, 1);
    }

    // 3) 포인터로 쓸기
    this.applySweep(dt);

    this.sys.step(dt);
    this.cleanup();
    this.landing = this.landing * 0.92 + this.sys.movingCount * 0.08;
  }

  private cleanup(): void {
    const sys = this.sys;
    for (let i = sys.count - 1; i >= 0; i--) {
      const x = sys.x[i];
      const y = sys.y[i];
      if (y > this.h + 30 || x < -30 || x > this.w + 30) sys.remove(i);
    }
  }

  private applySweep(dt: number): void {
    const p = this.pointer;
    if (p.t < 0) return;
    const age = performance.now() - p.t;
    if (age > 70) return;
    const speed = Math.hypot(p.vx, p.vy);
    if (speed < 60) return;
    const R = 34 * this.scale + 6;
    const sp = Math.min(speed, 1500);
    const ux = p.vx / speed;
    const uy = p.vy / speed;
    const sys = this.sys;
    sys.forEachNear(p.x, p.y, R, (i) => {
      const dx = sys.x[i] - p.x;
      const dy = sys.y[i] - p.y;
      const d = Math.hypot(dx, dy) || 1;
      const fall = 1 - d / R;
      const rx = dx / d;
      const ry = dy / d;
      const k = sp * 0.5 * fall;
      // 반경 방향 + 진행 방향 + 살짝 들어 올림 → 파도처럼 갈라짐
      sys.addVelocity(i, (rx * 0.55 + ux * 0.45) * k, (ry * 0.55 + uy * 0.45) * k - k * 0.25, dt);
    });
    sys.wake();
  }

  idle(): boolean {
    return (
      this.sys.isAsleep() &&
      (this.reduced || this.sys.count >= GRAINS_PER_MINUTE) &&
      this.handfuls.length === 0 &&
      (this.pointer.t < 0 || performance.now() - this.pointer.t > 120)
    );
  }

  /** 모래 한 줌 추가 (탭·클릭·키보드·버튼) */
  addHandful(x?: number, y?: number): void {
    if (this.sys.count >= this.cap - 4) return;
    const hx = x ?? clamp(this.slitX + rand(-0.6, 0.6) * (this.trayX1 - this.trayX0) * 0.5, 20, this.w - 20);
    const hy = y ?? this.h * 0.32;
    this.handfuls.push({ x: hx, y: Math.min(hy, this.trayY - 24), left: 18 });
    this.sys.wake();
    if (this.reduced) {
      // 모션 줄이기: 쏟아지는 과정을 건너뛰고 정착된 결과만 보여 준다
      for (let k = 0; k < 200; k++) this.step(1 / 120);
      this.touch(true);
    }
  }

  onPointerMove(p: PointerInfo): void {
    this.pointer.x = p.x;
    this.pointer.y = p.y;
    this.pointer.vx = p.vx;
    this.pointer.vy = p.vy;
    this.pointer.t = performance.now();
    this.pointer.hover = p.type === 'mouse';
    if (!this.reduced) this.sys.wake();
    if (this.debug || this.pointer.hover) this.touch();
  }

  onPointerLeave(): void {
    this.pointer.hover = false;
    this.pointer.t = -1;
    this.touch();
  }

  onPointerUp(p: PointerInfo, wasTap: boolean): void {
    if (wasTap) this.addHandful(p.x, p.y);
  }

  onKey(e: KeyboardEvent): boolean {
    if (e.key === 'Enter' || e.key === ' ') {
      this.addHandful();
      return true;
    }
    return false;
  }

  cursorAt(): string {
    return 'crosshair';
  }

  activity(): number {
    return Math.min(1, this.landing / 40);
  }

  draw(ctx: CanvasRenderingContext2D): void {
    const s = this.scale;
    const w = this.w;
    // 상단 틈 (얇은 선 사이의 좁은 틈)
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = 1.5;
    ctx.lineCap = 'round';
    const gap = 5 * s + 2;
    const lineHalf = Math.min(w * 0.3, 210);
    ctx.beginPath();
    ctx.moveTo(this.slitX - lineHalf, this.slitY);
    ctx.lineTo(this.slitX - gap, this.slitY);
    ctx.moveTo(this.slitX + gap, this.slitY);
    ctx.lineTo(this.slitX + lineHalf, this.slitY);
    ctx.stroke();

    ctx.font = `500 10px ${FONT_MONO}`;
    ctx.fillStyle = COLORS.muted;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText('0.1 s / grain', this.slitX + gap + 10, this.slitY + 12);

    // 모래
    this.sys.draw(ctx, COLORS.sand);

    // 선반 (트레이)
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(this.trayX0, this.trayY - this.lipH);
    ctx.lineTo(this.trayX0, this.trayY);
    ctx.lineTo(this.trayX1, this.trayY);
    ctx.lineTo(this.trayX1, this.trayY - this.lipH);
    ctx.stroke();

    // 눈금: 선반 아래 0.1초 단위 미세 눈금
    ctx.strokeStyle = COLORS.line;
    ctx.lineWidth = 1;
    ctx.beginPath();
    const tickY = this.trayY + 8;
    const span = this.trayX1 - this.trayX0;
    for (let k = 0; k <= 60; k++) {
      const x = this.trayX0 + (span * k) / 60;
      const len = k % 10 === 0 ? 7 : 3;
      ctx.moveTo(Math.round(x) + 0.5, tickY);
      ctx.lineTo(Math.round(x) + 0.5, tickY + len);
    }
    ctx.stroke();
    ctx.fillStyle = COLORS.muted;
    ctx.textAlign = 'center';
    ctx.fillText('600 grains = 60 s', this.slitX, tickY + 20);

    // 마우스 쓸기 반경 표시
    if (this.pointer.hover && this.pointer.t > 0 && !this.reduced) {
      ctx.strokeStyle = 'rgba(25,24,21,0.18)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(this.pointer.x, this.pointer.y, 34 * s + 6, 0, TAU);
      ctx.stroke();
    }

    if (this.debug) this.drawDebug(ctx);
  }

  private drawDebug(ctx: CanvasRenderingContext2D): void {
    ctx.save();
    ctx.lineWidth = 0.6;
    ctx.strokeStyle = DEBUG_FAINT;
    this.sys.drawGrid(ctx);
    ctx.strokeStyle = 'rgba(25,24,21,0.35)';
    ctx.lineWidth = 0.5;
    this.sys.drawCircles(ctx);
    ctx.strokeStyle = DEBUG_INK;
    ctx.lineWidth = 1;
    this.sys.drawVelocities(ctx, this.lastDt);
    drawSegments(ctx, this.sys.segments);
    ctx.restore();
    hud(ctx, [
      `ACT 01 · GRANULAR PBD`,
      `grains   ${this.sys.count} / ${this.cap}`,
      `contacts ${this.sys.contacts}`,
      `hash     ${this.sys.cols}×${this.sys.rows} @ ${this.sys.cellSize.toFixed(1)}px`,
      `solver   ${this.sys.iterations} iter · 120 Hz`,
      `mu       s ${this.sys.muS} / k ${this.sys.mu}`,
      `step     ${this.sys.lastStepMs.toFixed(2)} ms · ${perf.fps.toFixed(0)} fps`,
      `state    ${this.idle() ? 'asleep' : 'awake'}`,
    ]);
  }
}
