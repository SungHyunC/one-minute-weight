// 단일 공유 풀스크린 WebGL 3D 무대 + 후처리(UnrealBloomPass + MSAA) + 고정 타임스텝 물리 루프
// WebGL 컨텍스트 단 1개로 1~4막 3D 물리 조각상과 몽환적 골드 더스트 보케를 60fps로 통합 렌더링한다.

import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { MAX_FRAME_DT, MAX_STEPS_PER_FRAME, PHYSICS_DT } from '../core/config';
import { GoldDustBokeh } from './atmosphere';
import { createMaterialLibrary, type MaterialLibrary } from './materials';
import type { ActPointerEvent, ActView } from './types';

interface SlotEntry {
  el: HTMLElement;
  view: ActView;
  rect: DOMRect;
  capturedPointerId: number;
  activeTouchId: number | null;
}

const CAM_FOV = 38;
const CAM_Z = 14.5;

/** THREE.WebGLRenderer 생성 전 콘솔 오류 없이 WebGL 가용 여부를 사전 점검한다 */
function probeWebGLSupport(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl =
      probe.getContext('webgl2', { failIfMajorPerformanceCaveat: false }) ||
      probe.getContext('webgl', { failIfMajorPerformanceCaveat: false });
    if (!gl) return false;
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
    return true;
  } catch {
    return false;
  }
}

export class World3D {
  readonly supported: boolean;
  readonly mats: MaterialLibrary | null = null;
  onFrame: (() => void) | null = null;

  private renderer: THREE.WebGLRenderer | null = null;
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private bokeh: GoldDustBokeh | null = null;
  private trackLight: THREE.PointLight | null = null;

  private readonly debugCanvas: HTMLCanvasElement;
  private readonly debugCtx: CanvasRenderingContext2D | null;
  private readonly slots: SlotEntry[] = [];
  private readonly raycaster = new THREE.Raycaster();
  private readonly planeZ0 = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpNdc = new THREE.Vector2();

  private readonly mobile: boolean;
  private dpr = 1;
  private width = 1;
  private height = 1;
  private running = false;
  private raf = 0;
  private lastTime = 0;
  private acc = 0;
  private elapsed = 0;
  private fps = 60;
  private reduced = false;
  private debug = false;
  private contextLost = false;

  // 전역 마우스 시차 (-1..1)
  private ptrNdcX = 0;
  private ptrNdcY = 0;
  private smoothPtrX = 0;
  private smoothPtrY = 0;

  constructor(webglCanvas: HTMLCanvasElement, debugCanvas: HTMLCanvasElement, mobile: boolean) {
    this.mobile = mobile;
    this.debugCanvas = debugCanvas;
    this.debugCtx = debugCanvas.getContext('2d');

    let ok = false;
    if (probeWebGLSupport()) {
      try {
        const renderer = new THREE.WebGLRenderer({
          canvas: webglCanvas,
          antialias: true,
          alpha: false,
          powerPreference: 'high-performance',
        });
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.06;
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.transmissionResolutionScale = 0.5;
        this.renderer = renderer;

        const scene = new THREE.Scene();
        scene.background = new THREE.Color('#08090E');
        scene.fog = new THREE.FogExp2('#08090E', 0.017);
        this.scene = scene;

        const camera = new THREE.PerspectiveCamera(CAM_FOV, 1, 0.5, 60);
        camera.position.set(0, 0, CAM_Z);
        this.camera = camera;

        // 절차적 스튜디오 환경맵 & PBR 재질 라이브러리
        const mats = createMaterialLibrary(renderer);
        scene.environment = mats.envMap;
        this.mats = mats;

        // 시네마틱 3점 조명 (2막 정면 텍스트 위 반사 핫스폿을 비켜나도록 상·측면 배치)
        const hemi = new THREE.HemisphereLight('#C4D4F2', '#2A1B0E', 0.52);
        scene.add(hemi);

        const keyLight = new THREE.DirectionalLight('#FFE4B8', 2.25);
        keyLight.position.set(-7.5, 9.5, 6.5);
        scene.add(keyLight);

        const rimLight = new THREE.DirectionalLight('#93AEE5', 1.35);
        rimLight.position.set(8.0, 4.5, -7.0);
        scene.add(rimLight);

        const warmBack = new THREE.DirectionalLight('#D99B4E', 0.8);
        warmBack.position.set(-3, -5, -6);
        scene.add(warmBack);

        const trackLight = new THREE.PointLight('#F2C278', 1.4, 22, 1.5);
        trackLight.position.set(2.4, 2.2, 4.2);
        scene.add(trackLight);
        this.trackLight = trackLight;

        // 몽환적 3D 골드 더스트 보케 배경 레이어
        const bokeh = new GoldDustBokeh(mobile ? 100 : 190);
        scene.add(bokeh.points);
        this.bokeh = bokeh;

        this.buildComposer();

        // WebGL 컨텍스트 손실·복구 안전 처리 (INVALID_OPERATION 0건 + 황동/유리 반사 완전 복구)
        webglCanvas.addEventListener('webglcontextlost', (e) => {
          e.preventDefault();
          this.contextLost = true;
          this.stop();
          document.documentElement.dataset.webgl = 'fallback';
        });
        webglCanvas.addEventListener('webglcontextrestored', () => {
          this.handleContextRestored();
        });

        ok = true;
      } catch {
        ok = false;
      }
    }

    if (!ok) {
      document.documentElement.dataset.webgl = 'fallback';
    }

    this.supported = ok;
    this.resize();
    window.addEventListener('resize', this.resize, { passive: true });
    window.addEventListener('pointermove', this.onGlobalPointerMove, { passive: true });
  }

  /** MSAA WebGL2 오프스크린 타깃 기반 EffectComposer 구축 */
  private buildComposer(): void {
    if (!this.renderer || !this.scene || !this.camera) return;
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, this.mobile ? 1.75 : 2);
    // 하드웨어 WebGL2 데스크톱에서만 제한적 MSAA(4x) 적용, 소프트웨어(SwiftShader)·모바일은 0으로 60fps 보호
    const gl = this.renderer.getContext();
    const rendererStr = String(gl.getParameter(gl.RENDERER) ?? '');
    const isSoftware = /swiftshader|llvmpipe|software/i.test(rendererStr);
    const samples = this.renderer.capabilities.isWebGL2 && !this.mobile && !isSoftware ? 4 : 0;
    const rt = new THREE.WebGLRenderTarget(Math.round(w * dpr), Math.round(h * dpr), {
      type: THREE.HalfFloatType,
      samples,
    });
    const composer = new EffectComposer(this.renderer, rt);
    composer.setPixelRatio(dpr);
    composer.setSize(w, h);
    composer.addPass(new RenderPass(this.scene, this.camera));
    const bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.max(1, Math.floor(w * 0.5)), Math.max(1, Math.floor(h * 0.5))),
      this.reduced ? 0.2 : this.mobile ? 0.3 : 0.36,
      0.58,
      0.84,
    );
    composer.addPass(bloomPass);
    composer.addPass(new OutputPass());
    this.composer = composer;
    this.bloomPass = bloomPass;
  }

  private handleContextRestored(): void {
    if (!this.renderer || !this.scene || !this.mats) return;
    this.contextLost = false;
    delete document.documentElement.dataset.webgl;

    // Three.js 내부 onContextRestored 리스너 이후 새 GL 컨텍스트 위에서 환경맵·컴포저·텍스처를 재구축한다.
    // 죽은 구 컨텍스트 오브젝트에는 dispose()를 호출하지 않아 INVALID_OPERATION 경고를 원천 차단한다.
    const renderer = this.renderer;
    const scene = this.scene;
    const mats = this.mats;

    // Three.js가 내부 transmissionRenderTarget 등을 새 컨텍스트로 깨끗이 재생성하도록 상태 초기화
    this.composer = null;
    this.bloomPass = null;
    const freshEnv = mats.rebuildEnvironment(renderer);
    scene.environment = freshEnv;
    this.buildComposer();

    for (const s of this.slots) {
      s.view.onContextRestored?.();
    }

    this.resize();
    this.renderOnce();
    this.start();
  }

  addSlot(el: HTMLElement, view: ActView): void {
    const entry: SlotEntry = {
      el,
      view,
      rect: el.getBoundingClientRect(),
      capturedPointerId: -1,
      activeTouchId: null,
    };
    this.slots.push(entry);
    if (this.scene) this.scene.add(view.root);
    view.reduced = this.reduced;
    this.bindStageEvents(entry);
  }

  private bindStageEvents(entry: SlotEntry): void {
    const { el, view } = entry;

    const buildEventFromClient = (
      clientX: number,
      clientY: number,
      pointerId: number,
      pointerType: string,
    ): ActPointerEvent | null => {
      if (!this.camera) return null;
      const ndcX = (clientX / Math.max(1, this.width)) * 2 - 1;
      const ndcY = -(clientY / Math.max(1, this.height)) * 2 + 1;
      this.tmpNdc.set(ndcX, ndcY);
      this.raycaster.setFromCamera(this.tmpNdc, this.camera);
      const hit = this.raycaster.ray.intersectPlane(this.planeZ0, this.tmpVec);
      const scale = Math.max(1e-4, view.root.scale.x);
      const localX = hit ? (hit.x - view.root.position.x) / scale : 0;
      const localY = hit ? (hit.y - view.root.position.y) / scale : 0;
      return {
        localX,
        localY,
        clientX,
        clientY,
        ndcX,
        ndcY,
        pointerId,
        pointerType,
        raycaster: this.raycaster,
      };
    };

    const buildEvent = (e: PointerEvent): ActPointerEvent | null =>
      buildEventFromClient(e.clientX, e.clientY, e.pointerId, e.pointerType);

    // 모바일 터치 스크롤 보호 + 슬랩 히트 시 세로 드래그 스크롤 차단:
    // Chrome에서는 pointerdown 이 touchstart 보다 먼저 발사되어 슬랩이 이미 held/captured 상태가 되므로,
    // capturedPointerId >= 0 또는 hitTestTouch 적중 시에만 non-passive preventDefault()로 세로 스크롤을 차단한다!
    if (view.hitTestTouch) {
      el.addEventListener(
        'touchstart',
        (e: TouchEvent) => {
          const t = e.changedTouches[0];
          if (!t) return;
          const pe = buildEventFromClient(t.clientX, t.clientY, t.identifier, 'touch');
          if (entry.capturedPointerId >= 0 || (pe && view.hitTestTouch?.(pe) === true)) {
            entry.activeTouchId = t.identifier;
            e.preventDefault();
          } else {
            entry.activeTouchId = null;
          }
        },
        { passive: false },
      );

      el.addEventListener(
        'touchmove',
        (e: TouchEvent) => {
          if (entry.activeTouchId === null) return;
          for (let i = 0; i < e.touches.length; i++) {
            if (e.touches[i].identifier === entry.activeTouchId) {
              e.preventDefault();
              return;
            }
          }
        },
        { passive: false },
      );

      const clearTouch = (e: TouchEvent) => {
        if (entry.activeTouchId === null) return;
        for (let i = 0; i < e.changedTouches.length; i++) {
          if (e.changedTouches[i].identifier === entry.activeTouchId) {
            entry.activeTouchId = null;
            return;
          }
        }
      };
      el.addEventListener('touchend', clearTouch, { passive: true });
      el.addEventListener('touchcancel', clearTouch, { passive: true });
    }

    el.addEventListener(
      'pointerdown',
      (e: PointerEvent) => {
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        const pe = buildEvent(e);
        if (!pe) return;
        const capture = view.onPointerDown?.(pe) === true;
        if (capture) {
          e.preventDefault();
          entry.capturedPointerId = e.pointerId;
          try {
            el.setPointerCapture(e.pointerId);
          } catch {
            /* 일부 환경 무시 */
          }
        }
      },
      { passive: false },
    );

    el.addEventListener(
      'pointermove',
      (e: PointerEvent) => {
        if (entry.capturedPointerId === e.pointerId) e.preventDefault();
        const pe = buildEvent(e);
        if (pe) view.onPointerMove?.(pe);
      },
      { passive: false },
    );

    const releaseCapture = (pointerId: number) => {
      if (entry.capturedPointerId === pointerId) {
        entry.capturedPointerId = -1;
        try {
          if (el.hasPointerCapture(pointerId)) el.releasePointerCapture(pointerId);
        } catch {
          /* 무시 */
        }
      }
    };

    el.addEventListener('pointerup', (e: PointerEvent) => {
      releaseCapture(e.pointerId);
      const pe = buildEvent(e);
      if (pe) view.onPointerUp?.(pe);
    });

    // pointercancel 은 일반 해제(던지기/삭제)와 분리해 안전 복구 경로로 전달한다
    el.addEventListener('pointercancel', (e: PointerEvent) => {
      releaseCapture(e.pointerId);
      entry.activeTouchId = null;
      const pe = buildEvent(e);
      if (pe) {
        if (view.onPointerCancel) view.onPointerCancel(pe);
        else view.onPointerLeave?.();
      }
    });

    el.addEventListener('pointerleave', () => {
      if (entry.capturedPointerId < 0) view.onPointerLeave?.();
    });

    el.addEventListener('keydown', (e: KeyboardEvent) => {
      view.onKeyDown?.(e);
    });
  }

  private onGlobalPointerMove = (e: PointerEvent): void => {
    this.ptrNdcX = (e.clientX / Math.max(1, this.width)) * 2 - 1;
    this.ptrNdcY = (e.clientY / Math.max(1, this.height)) * 2 - 1;
  };

  resize = (): void => {
    this.width = Math.max(1, window.innerWidth);
    this.height = Math.max(1, window.innerHeight);
    this.dpr = Math.min(window.devicePixelRatio || 1, this.mobile ? 1.75 : 2);

    if (this.camera) {
      this.camera.aspect = this.width / this.height;
      this.camera.updateProjectionMatrix();
    }
    if (this.renderer && !this.contextLost) {
      this.renderer.setPixelRatio(this.dpr);
      this.renderer.setSize(this.width, this.height, false);
    }
    if (this.composer && !this.contextLost) {
      this.composer.setPixelRatio(this.dpr);
      this.composer.setSize(this.width, this.height);
    }
    if (this.bloomPass && !this.contextLost) {
      this.bloomPass.setSize(Math.max(1, Math.floor(this.width * 0.5)), Math.max(1, Math.floor(this.height * 0.5)));
    }

    this.debugCanvas.width = Math.round(this.width * this.dpr);
    this.debugCanvas.height = Math.round(this.height * this.dpr);
  };

  setReduced(on: boolean): void {
    this.reduced = on;
    for (const s of this.slots) s.view.reduced = on;
    if (this.bloomPass) {
      this.bloomPass.strength = on ? 0.2 : this.mobile ? 0.3 : 0.36;
    }
    this.renderOnce();
  }

  setDebug(on: boolean): void {
    this.debug = on;
    this.debugCanvas.style.display = on ? 'block' : 'none';
    if (!on && this.debugCtx) {
      this.debugCtx.clearRect(0, 0, this.debugCanvas.width, this.debugCanvas.height);
    }
  }

  start(): void {
    if (this.running || this.contextLost) return;
    this.running = true;
    this.lastTime = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }

  stop(): void {
    this.running = false;
    if (this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
  }

  renderOnce(): void {
    if (!this.supported || this.contextLost) return;
    this.layoutSlots();
    for (const s of this.slots) {
      if (s.view.visible) {
        s.view.sync(this.elapsed, 1 / 60, this.smoothPtrX, this.smoothPtrY);
        if (this.camera && s.view.enforceSlotBounds) {
          s.view.enforceSlotBounds(this.camera, this.width, this.height, s.rect);
        }
      }
    }
    this.composer?.render();
    if (this.debug) this.renderDebugOverlay();
  }

  private layoutSlots(): void {
    if (!this.camera) return;
    const visH = 2 * CAM_Z * Math.tan(THREE.MathUtils.degToRad(CAM_FOV * 0.5));
    const visW = visH * (this.width / this.height);
    const pad = 160;

    let bestActDist = Infinity;
    let focusX = 0;
    let focusY = 0;

    for (const s of this.slots) {
      const r = s.el.getBoundingClientRect();
      s.rect = r;
      const vis = r.bottom > -pad && r.top < this.height + pad && r.width > 8 && r.height > 8;
      s.view.visible = vis;
      s.view.root.visible = vis;
      if (!vis) continue;

      const cxWorld = ((r.left + r.width * 0.5) / this.width - 0.5) * visW;
      const cyWorld = (0.5 - (r.top + r.height * 0.5) / this.height) * visH;
      const slotW = (r.width / this.width) * visW;
      const slotH = (r.height / this.height) * visH;

      const scale = Math.min(slotW / s.view.boundsW, slotH / s.view.boundsH) * 0.96;
      s.view.root.position.set(cxWorld, cyWorld, 0);
      s.view.root.scale.setScalar(Math.max(0.05, scale));

      const distCenter = Math.abs(r.top + r.height * 0.5 - this.height * 0.5);
      if (distCenter < bestActDist) {
        bestActDist = distCenter;
        focusX = cxWorld;
        focusY = cyWorld;
      }
    }

    if (this.trackLight && bestActDist < Infinity) {
      // 슬랩 정면 중앙 반사 핫스폿을 피하도록 우상측으로 오프셋
      this.trackLight.position.x += (focusX + 2.2 - this.trackLight.position.x) * 0.08;
      this.trackLight.position.y += (focusY + 2.4 - this.trackLight.position.y) * 0.08;
    }
  }

  private tick = (now: number): void => {
    if (!this.running || this.contextLost) return;
    this.raf = requestAnimationFrame(this.tick);

    const rawDt = Math.max(0, (now - this.lastTime) / 1000);
    this.lastTime = now;
    const frameDt = Math.min(rawDt, MAX_FRAME_DT);
    if (rawDt > 0.001) {
      this.fps = this.fps * 0.9 + Math.min(120, 1 / rawDt) * 0.1;
    }
    if (!this.reduced) {
      this.elapsed += frameDt;
    }

    const pLerp = Math.min(1, frameDt * 4.5);
    this.smoothPtrX += (this.ptrNdcX - this.smoothPtrX) * pLerp;
    this.smoothPtrY += (this.ptrNdcY - this.smoothPtrY) * pLerp;

    this.layoutSlots();

    this.acc = Math.min(this.acc + frameDt, PHYSICS_DT * MAX_STEPS_PER_FRAME);
    let steps = 0;
    while (this.acc >= PHYSICS_DT && steps < MAX_STEPS_PER_FRAME) {
      for (const s of this.slots) {
        if (s.view.visible) s.view.step(PHYSICS_DT);
      }
      this.acc -= PHYSICS_DT;
      steps++;
    }

    if (this.camera) {
      const camX = this.reduced ? 0 : this.smoothPtrX * 0.25;
      const camY = this.reduced ? 0 : -this.smoothPtrY * 0.16;
      this.camera.position.set(camX, camY, CAM_Z);
      this.camera.lookAt(0, 0, 0);
    }

    if (this.bokeh) {
      const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      const scrollNorm = window.scrollY / maxScroll;
      this.bokeh.update(
        this.reduced ? 0 : this.elapsed,
        scrollNorm,
        this.reduced ? 0 : this.smoothPtrX,
        this.reduced ? 0 : this.smoothPtrY,
        0.55 + scrollNorm * 0.35,
        this.dpr,
      );
    }

    for (const s of this.slots) {
      if (s.view.visible) {
        s.view.sync(this.reduced ? 0 : this.elapsed, frameDt, this.smoothPtrX, this.smoothPtrY);
        if (this.camera && s.view.enforceSlotBounds) {
          s.view.enforceSlotBounds(this.camera, this.width, this.height, s.rect);
        }
      }
    }

    if (this.supported && this.composer) {
      this.composer.render();
    }

    if (this.debug) {
      this.renderDebugOverlay();
    }

    this.onFrame?.();
  };

  private renderDebugOverlay(): void {
    const ctx = this.debugCtx;
    const cam = this.camera;
    if (!ctx || !cam) return;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);

    const v = new THREE.Vector3();
    for (const s of this.slots) {
      if (!s.view.visible) continue;
      s.view.root.updateMatrixWorld(true);
      const rootMat = s.view.root.matrixWorld;
      const project = (lx: number, ly: number, lz = 0, targetObj?: THREE.Object3D) => {
        const mat = targetObj ? targetObj.matrixWorld : rootMat;
        v.set(lx, ly, lz).applyMatrix4(mat).project(cam);
        return {
          x: (v.x * 0.5 + 0.5) * this.width,
          y: (-v.y * 0.5 + 0.5) * this.height,
        };
      };
      s.view.drawDebug({
        ctx,
        project,
        rect: s.rect,
        fps: this.fps,
      });
    }
  }

  activity(): number {
    let sum = 0;
    for (const s of this.slots) {
      if (s.view.visible) sum += s.view.activity();
    }
    return Math.min(1, sum);
  }
}
