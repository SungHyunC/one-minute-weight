// 미세 먼지 (0.7~1.1px)
// ------------------------------------------------------------
// 1막에서 모래 더미를 쓸 때, 2막에서 알림 블록을 치울 때 아주 작은 먼지가 흩날렸다가 가라앉는다.
// 충돌 계산이 없는 가벼운 입자: 약한 중력 + 공기 저항 + 미세한 난류, 수명에 따라 서서히 옅어진다.
// settle 콜백이 true 를 돌려주면(모래 더미·받침 위) 그 자리에 내려앉아 멈춘 채 사라진다.
// 모션 줄이기에서는 장면이 생성 자체를 하지 않는다. 그리기는 톤 3 × 투명도 4단계 묶음(fill 최대 12회).

const DUST_COLORS = ['#E6D6B8', '#CFB68C', '#AE8F62'] as const;
const ALPHA_LEVELS = 4;

export class DustLayer {
  readonly cap: number;
  count = 0;
  private readonly x: Float32Array;
  private readonly y: Float32Array;
  private readonly vx: Float32Array;
  private readonly vy: Float32Array;
  private readonly life: Float32Array;
  private readonly ttl: Float32Array;
  private readonly size: Float32Array;
  private readonly tone: Uint8Array;
  private readonly settled: Uint8Array;
  /** 먼지에 작용하는 약한 중력 (px/s²) — 종단 속도 = gravity / drag */
  gravity = 150;
  /** 공기 저항 (1/s) */
  drag = 2.8;
  /** 내려앉을 곳인지 (x, y) — 없으면 공중에서 옅어지기만 한다 */
  settle: ((x: number, y: number) => boolean) | null = null;

  constructor(cap = 360) {
    this.cap = cap;
    this.x = new Float32Array(cap);
    this.y = new Float32Array(cap);
    this.vx = new Float32Array(cap);
    this.vy = new Float32Array(cap);
    this.life = new Float32Array(cap);
    this.ttl = new Float32Array(cap);
    this.size = new Float32Array(cap);
    this.tone = new Uint8Array(cap);
    this.settled = new Uint8Array(cap);
  }

  /** 먼지 한 톨. 가득 차면 무시 (반환값: 생성 여부) */
  spawn(x: number, y: number, vx: number, vy: number): boolean {
    if (this.count >= this.cap || !Number.isFinite(x + y + vx + vy)) return false;
    const i = this.count++;
    this.x[i] = x;
    this.y[i] = y;
    this.vx[i] = vx;
    this.vy[i] = vy;
    const ttl = 0.9 + Math.random() * 0.9;
    this.life[i] = ttl;
    this.ttl[i] = ttl;
    this.size[i] = 0.7 + Math.random() * 0.4;
    this.tone[i] = Math.floor(Math.random() * DUST_COLORS.length);
    this.settled[i] = 0;
    return true;
  }

  private remove(i: number): void {
    const last = --this.count;
    if (i === last) return;
    this.x[i] = this.x[last];
    this.y[i] = this.y[last];
    this.vx[i] = this.vx[last];
    this.vy[i] = this.vy[last];
    this.life[i] = this.life[last];
    this.ttl[i] = this.ttl[last];
    this.size[i] = this.size[last];
    this.tone[i] = this.tone[last];
    this.settled[i] = this.settled[last];
  }

  clear(): void {
    this.count = 0;
  }

  active(): boolean {
    return this.count > 0;
  }

  step(dt: number): void {
    const damp = Math.exp(-this.drag * dt);
    const g = this.gravity * dt;
    for (let i = this.count - 1; i >= 0; i--) {
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        this.remove(i);
        continue;
      }
      if (this.settled[i]) continue;
      // 공기 저항 + 약한 중력 + 미세 난류
      this.vx[i] = this.vx[i] * damp + (Math.random() - 0.5) * 110 * dt;
      this.vy[i] = this.vy[i] * damp + g + (Math.random() - 0.5) * 70 * dt;
      this.x[i] += this.vx[i] * dt;
      this.y[i] += this.vy[i] * dt;
      if (this.vy[i] > 0 && this.settle && this.settle(this.x[i], this.y[i])) {
        this.settled[i] = 1;
        this.vx[i] = this.vy[i] = 0;
        if (this.life[i] > 0.8) this.life[i] = 0.8;
      }
    }
  }

  draw(ctx: CanvasRenderingContext2D): void {
    const n = this.count;
    if (n === 0) return;
    const prev = ctx.globalAlpha;
    for (let t = 0; t < DUST_COLORS.length; t++) {
      ctx.fillStyle = DUST_COLORS[t];
      for (let lv = 1; lv <= ALPHA_LEVELS; lv++) {
        ctx.beginPath();
        let any = false;
        for (let i = 0; i < n; i++) {
          if (this.tone[i] !== t) continue;
          const age = this.ttl[i] - this.life[i];
          const a = Math.min(1, this.life[i] / 0.45) * Math.min(1, age / 0.06) * 0.85;
          if (Math.max(1, Math.ceil(a * ALPHA_LEVELS)) !== lv) continue;
          const s = this.size[i];
          ctx.rect(this.x[i] - s / 2, this.y[i] - s / 2, s, s);
          any = true;
        }
        if (any) {
          ctx.globalAlpha = (lv / ALPHA_LEVELS) * 0.85;
          ctx.fill();
        }
      }
    }
    ctx.globalAlpha = prev;
  }
}
