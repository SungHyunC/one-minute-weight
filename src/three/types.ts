// 3D 막 뷰 공통 인터페이스

import type * as THREE from 'three';

export interface DebugContext {
  ctx: CanvasRenderingContext2D;
  /** 로컬 3D 좌표를 화면 CSS 픽셀로 투영 */
  project: (localX: number, localY: number, localZ?: number) => { x: number; y: number };
  /** 스테이지 화면 영역 (CSS px) */
  rect: DOMRect;
  fps: number;
}

export interface ActPointerEvent {
  /** 로컬 3D 평면(z=0) 교차 좌표 */
  localX: number;
  localY: number;
  /** 화면 CSS 픽셀 좌표 */
  clientX: number;
  clientY: number;
  /** 정규화 장치 좌표 (-1..1) */
  ndcX: number;
  ndcY: number;
  pointerId: number;
  pointerType: string;
  raycaster: THREE.Raycaster;
}

export interface ActView {
  readonly id: number;
  readonly root: THREE.Group;
  /** 슬롯 프레이밍 기준 로컬 3D 경계 크기 */
  readonly boundsW: number;
  readonly boundsH: number;
  /** 현재 막이 화면에 보이는지 (World3D가 갱신) */
  visible: boolean;
  /** 모션 줄이기 여부 */
  reduced: boolean;

  /** 고정 물리 스텝 (120Hz) */
  step(dt: number): void;
  /** 프레임 단위 3D 메시·셰이더·인스턴스 동기화 */
  sync(elapsed: number, frameDt: number, pointerNdcX: number, pointerNdcY: number): void;
  /** 소리용 현재 모래 활동량 (0..1) */
  activity(): number;
  /** 물리 보기 디버그 HUD 그리기 */
  drawDebug(dbg: DebugContext): void;
  /** 처음 보일 때 / 유휴 예열 */
  prewarm?(): void;
  /** 포인터 이벤트 (true를 반환하면 터치 스크롤을 막고 드래그를 캡처한다) */
  onPointerDown?(e: ActPointerEvent): boolean;
  onPointerMove?(e: ActPointerEvent): void;
  onPointerUp?(e: ActPointerEvent): void;
  onPointerLeave?(): void;
  onKeyDown?(e: KeyboardEvent): void;
  reset(): void;
  dispose(): void;
}
