// 3D 막 뷰 공통 인터페이스

import type * as THREE from 'three';

export interface DebugContext {
  ctx: CanvasRenderingContext2D;
  /** 로컬 3D 좌표를 화면 CSS 픽셀로 투영 (targetObj 지정 시 해당 하위 rig/spinner의 월드 행렬 사용) */
  project: (localX: number, localY: number, localZ?: number, targetObj?: THREE.Object3D) => { x: number; y: number };
  /** 스테이지 화면 영역 (CSS px) */
  rect: DOMRect;
  fps: number;
  calls: number;
  triangles: number;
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
  /** 렌더링 직전 실제 3D 메시 정점이 DOM 슬롯 경계를 벗어나지 않도록 검사·페이드 (선택) */
  enforceSlotBounds?(camera: THREE.PerspectiveCamera, width: number, height: number, rect: DOMRect): void;
  /** 소리용 현재 모래 활동량 (0..1) */
  activity(): number;
  /** 물리 보기 디버그 HUD 그리기 */
  drawDebug(dbg: DebugContext): void;
  /** 처음 보일 때 / 유휴 예열 */
  prewarm?(): void;
  /** 터치 시작 시 실제 드래그 가능한 오브젝트(예: 2막 알림 슬랩)에 적중했는지 검사 */
  hitTestTouch?(e: ActPointerEvent): boolean;
  /** 포인터 이벤트 (true를 반환하면 드래그를 캡처한다) */
  onPointerDown?(e: ActPointerEvent): boolean;
  onPointerMove?(e: ActPointerEvent): void;
  onPointerUp?(e: ActPointerEvent): void;
  /** 브라우저가 포인터를 취소(pointercancel)했을 때 안전 복구 (던지기/삭제 금지) */
  onPointerCancel?(e: ActPointerEvent): void;
  onPointerLeave?(): void;
  onKeyDown?(e: KeyboardEvent): void;
  /** WebGL 컨텍스트 복구 후 캔버스 텍스처·인스턴스 버퍼 재업로드 표시 */
  onContextRestored?(): void;
  reset(): void;
  dispose(): void;
}
