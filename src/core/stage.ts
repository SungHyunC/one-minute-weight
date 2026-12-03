// 캔버스 무대(Stage) + 단일 rAF 엔진 루프
// ------------------------------------------------------------
// - 막마다 레이아웃 안의 무대 요소에 캔버스 하나. 텍스트와 물리 무대가 겹치지 않는다.
// - devicePixelRatio 최대 2, ResizeObserver 로 크기 추적
// - IntersectionObserver: 화면 밖 무대는 물리·렌더 모두 정지
// - visibilitychange: 비활성 탭이면 루프 정지
// - 고정 타임스텝(1/120s) + 프레임 dt 클램핑 + 프레임당 최대 스텝 수 제한
// - 터치 스크롤 보호: touchstart 가 '잡을 수 있는 물체' 위일 때만 preventDefault

import { MAX_FRAME_DT, MAX_STEPS_PER_FRAME, PHYSICS_DT } from './config';
import { perf, type PointerInfo, type Scene } from './scene';

export class Stage {
  readonly el: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  readonly scene: Scene;
  w = 0;
  h = 0;
  dpr = 1;
  visible = false;
  laidOut = false;
  accum = 0;
  lastRender = -1e9;

  private dragging = false;
  private downT = 0;
  private moved = 0;
  private lastPX = 0;
  private lastPY = 0;
  private lastPT = 0;
  private pvx = 0;
  private pvy = 0;
  private activePointer = -1;
  private lastCursor = '';

  constructor(el: HTMLElement, scene: Scene) {
    this.el = el;
    this.scene = scene;
    const canvas = el.querySelector('canvas');
    if (!canvas) throw new Error('stage 안에 canvas 가 없습니다');
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) throw new Error('Canvas 2D 를 사용할 수 없습니다');
    this.ctx = ctx;
    this.bindPointer();
  }

  /** 크기 측정. 바뀌었으면 true */
  measure(): boolean {
    const rect = this.el.getBoundingClientRect();
    const w = Math.round(rect.width);
    const h = Math.round(rect.height);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (w < 2 || h < 2) return false;
    if (w === this.w && h === this.h && dpr === this.dpr) return false;
    this.w = w;
    this.h = h;
    this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    const first = !this.laidOut;
    this.scene.layout(w, h, first);
    this.laidOut = true;
    this.scene.touch(true);
    return true;
  }

  render(now: number): void {
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.scene.draw(ctx);
    this.scene.dirty = false;
    this.scene.urgent = false;
    this.lastRender = now;
  }

  private local(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.el.getBoundingClientRect();
    return { x: clientX - rect.left, y: clientY - rect.top };
  }

  private info(x: number, y: number, type: string): PointerInfo {
    return { x, y, vx: this.pvx, vy: this.pvy, type };
  }

  private bindPointer(): void {
    const el = this.el;
    const scene = this.scene;

    el.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (this.activePointer !== -1 && this.activePointer !== e.pointerId) return;
      const p = this.local(e.clientX, e.clientY);
      this.lastPX = p.x;
      this.lastPY = p.y;
      this.downT = this.lastPT = performance.now();
      this.moved = 0;
      this.pvx = this.pvy = 0;
      this.activePointer = e.pointerId;
      if (!this.laidOut) return;
      const captured = scene.onPointerDown(this.info(p.x, p.y, e.pointerType));
      if (captured) {
        this.dragging = true;
        try {
          el.setPointerCapture(e.pointerId);
        } catch {
          /* 일부 환경에서 실패해도 드래그는 계속 동작 */
        }
        this.setCursor('grabbing');
      }
    });

    el.addEventListener('pointermove', (e) => {
      if (this.activePointer !== -1 && e.pointerId !== this.activePointer && e.pointerType !== 'mouse') return;
      const p = this.local(e.clientX, e.clientY);
      const t = performance.now();
      const dt = Math.max(1, t - this.lastPT) / 1000;
      const ivx = (p.x - this.lastPX) / dt;
      const ivy = (p.y - this.lastPY) / dt;
      const a = Math.min(1, dt * 22);
      this.pvx += (ivx - this.pvx) * a;
      this.pvy += (ivy - this.pvy) * a;
      this.moved += Math.hypot(p.x - this.lastPX, p.y - this.lastPY);
      this.lastPX = p.x;
      this.lastPY = p.y;
      this.lastPT = t;
      if (!this.laidOut) return;
      scene.onPointerMove(this.info(p.x, p.y, e.pointerType), this.dragging);
      if (!this.dragging && e.pointerType === 'mouse') this.setCursor(scene.cursorAt(p.x, p.y));
    });

    const end = (e: PointerEvent, cancelled: boolean) => {
      if (e.pointerId !== this.activePointer) return;
      const p = this.local(e.clientX, e.clientY);
      const dtMs = performance.now() - this.downT;
      // 손을 떼기 직전 잠깐 멈췄다면 던지는 속도를 줄인다
      const idleMs = performance.now() - this.lastPT;
      if (idleMs > 80) {
        this.pvx *= 0.2;
        this.pvy *= 0.2;
      }
      const wasTap = !cancelled && this.moved < 9 && dtMs < 450;
      if (this.laidOut) scene.onPointerUp(this.info(p.x, p.y, e.pointerType), wasTap);
      if (this.dragging) {
        try {
          el.releasePointerCapture(e.pointerId);
        } catch {
          /* 무시 */
        }
      }
      this.dragging = false;
      this.activePointer = -1;
      if (e.pointerType === 'mouse') this.setCursor(scene.cursorAt(p.x, p.y));
    };
    el.addEventListener('pointerup', (e) => end(e, false));
    el.addEventListener('pointercancel', (e) => end(e, true));
    el.addEventListener('pointerleave', () => {
      if (!this.dragging) scene.onPointerLeave();
    });

    // 터치 스크롤 보호: 잡을 수 있는 물체 위에서 시작한 터치만 기본 동작(스크롤)을 막는다.
    el.addEventListener(
      'touchstart',
      (e) => {
        if (e.touches.length !== 1 || !this.laidOut) return;
        const t = e.touches[0];
        const p = this.local(t.clientX, t.clientY);
        if (scene.hitTest(p.x, p.y)) e.preventDefault();
      },
      { passive: false },
    );
    el.addEventListener(
      'touchmove',
      (e) => {
        if (this.dragging) e.preventDefault();
      },
      { passive: false },
    );

    el.addEventListener('keydown', (e) => {
      if (e.target !== el) return;
      if (scene.onKey(e)) e.preventDefault();
    });
  }

  private setCursor(c: string): void {
    if (c === this.lastCursor) return;
    this.lastCursor = c;
    this.el.style.cursor = c;
  }
}

export class Engine {
  readonly stages: Stage[] = [];
  reduced = false;
  debug = false;
  /** 프레임마다 호출 (오디오 활동량, HUD 등) */
  onFrame: ((dt: number) => void) | null = null;

  private raf = 0;
  private last = 0;
  private running = false;
  private io: IntersectionObserver | null = null;
  private ro: ResizeObserver | null = null;

  add(stage: Stage): void {
    this.stages.push(stage);
    if (!this.io) {
      this.io = new IntersectionObserver(
        (entries) => {
          for (const en of entries) {
            const st = this.stages.find((s) => s.el === en.target);
            if (!st) continue;
            st.visible = en.isIntersecting;
            if (st.visible) {
              st.accum = 0;
              if (!st.laidOut) st.measure();
              if (!st.scene.started && st.laidOut) {
                st.scene.started = true;
                st.scene.onFirstVisible();
              }
              st.scene.touch(true);
            }
          }
        },
        { rootMargin: '80px 0px 80px 0px' },
      );
    }
    if (!this.ro) {
      this.ro = new ResizeObserver((entries) => {
        for (const en of entries) {
          const st = this.stages.find((s) => s.el === en.target);
          if (st) st.measure();
        }
      });
    }
    this.io.observe(stage.el);
    this.ro.observe(stage.el);
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  /** 즉시 한 번 그리기 (모션 줄이기 모드에서 조작 직후) */
  renderNow(stage: Stage): void {
    if (stage.laidOut) stage.render(performance.now());
  }

  setDebug(on: boolean): void {
    this.debug = on;
    for (const s of this.stages) s.scene.setDebug(on);
  }

  setReduced(on: boolean): void {
    this.reduced = on;
    for (const s of this.stages) s.scene.setReduced(on);
  }

  private frame = (tMs: number): void => {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.frame);
    let dt = (tMs - this.last) / 1000;
    this.last = tMs;
    if (!(dt > 0)) dt = 0;
    perf.frameMs += (dt * 1000 - perf.frameMs) * 0.08;
    perf.fps = perf.frameMs > 0 ? 1000 / perf.frameMs : 60;
    if (dt > MAX_FRAME_DT) dt = MAX_FRAME_DT;

    for (const st of this.stages) {
      if (!st.visible || !st.laidOut) {
        st.accum = 0;
        continue;
      }
      const scene = st.scene;
      if (!scene.idle()) {
        st.accum += dt;
        let n = 0;
        while (st.accum >= PHYSICS_DT && n < MAX_STEPS_PER_FRAME) {
          scene.step(PHYSICS_DT);
          st.accum -= PHYSICS_DT;
          n++;
        }
        if (n >= MAX_STEPS_PER_FRAME) st.accum = 0;
        if (n > 0) scene.dirty = true;
      } else {
        st.accum = 0;
      }
      if (!scene.dirty && !scene.urgent) continue;
      if (this.reduced && !scene.urgent && tMs - st.lastRender < 1000) continue;
      st.render(tMs);
    }
    if (this.onFrame) this.onFrame(dt);
  };
}
