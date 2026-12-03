// 장면(Scene) 기본 클래스 — 각 막의 물리 무대가 이것을 상속한다.

export interface PointerInfo {
  /** 무대 로컬 좌표 (CSS px) */
  x: number;
  y: number;
  /** 포인터 속도 (px/s, 지수 평활) */
  vx: number;
  vy: number;
  type: string;
}

export const perf = {
  fps: 60,
  frameMs: 16.7,
};

export abstract class Scene {
  w = 0;
  h = 0;
  debug = false;
  reduced = false;
  mobile = false;
  /** 다시 그려야 하는지 */
  dirty = true;
  /** 모션 줄이기 모드에서도 즉시 그려야 하는 변화(사용자 조작 결과) */
  urgent = false;
  /** 무대가 한 번이라도 화면에 보였는지 */
  started = false;

  abstract layout(w: number, h: number, first: boolean): void;
  abstract step(dt: number): void;
  abstract draw(ctx: CanvasRenderingContext2D): void;

  /** true 면 엔진이 이번 프레임 물리 스텝을 건너뛴다(완전히 정지한 상태). */
  idle(): boolean {
    return false;
  }

  /** 처음 화면에 들어왔을 때 1회 */
  onFirstVisible(): void {}

  /** true 를 반환하면 포인터를 캡처(드래그)한다. */
  onPointerDown(_p: PointerInfo): boolean {
    return false;
  }

  onPointerMove(_p: PointerInfo, _dragging: boolean): void {}

  onPointerUp(_p: PointerInfo, _wasTap: boolean): void {}

  onPointerLeave(): void {}

  /** 터치 시작점이 '잡을 수 있는 것' 위인지 — true 일 때만 touchstart preventDefault (스크롤 보호) */
  hitTest(_x: number, _y: number): boolean {
    return false;
  }

  cursorAt(_x: number, _y: number): string {
    return '';
  }

  onKey(_e: KeyboardEvent): boolean {
    return false;
  }

  reset(): void {}

  setReduced(on: boolean): void {
    this.reduced = on;
    this.dirty = true;
    this.urgent = true;
  }

  setDebug(on: boolean): void {
    this.debug = on;
    this.dirty = true;
    this.urgent = true;
  }

  /** 소리용 활동량 0..1 */
  activity(): number {
    return 0;
  }

  /** 변화를 알리고 다시 그리게 한다 */
  touch(urgent = false): void {
    this.dirty = true;
    if (urgent) this.urgent = true;
  }
}
