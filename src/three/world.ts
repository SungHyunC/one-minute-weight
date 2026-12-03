// 단일 공유 풀스크린 WebGL 3D 무대 + 후처리(UnrealBloomPass) + 고정 타임스텝 물리 루프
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
}

const CAM_FOV = 38;
const CAM_Z = 14.5;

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
    try {
      const renderer = new THREE.WebGLRenderer({
        canvas: webglCanvas,
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance',
      });
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.12;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.transmissionResolutionScale = 0.5;
      this.renderer = renderer;

      const scene = new THREE.Scene();
      scene.background = new THREE.Color('#08090E');
      scene.fog = new THREE.FogExp2('#08090E', 0.018);
      this.scene = scene;

      const camera = new THREE.PerspectiveCamera(CAM_FOV, 1, 0.5, 60);
      camera.position.set(0, 0, CAM_Z);
      this.camera = camera;

      // 절차적 스튜디오 환경맵 & PBR 재질 라이브러리
      const mats = createMaterialLibrary(renderer);
      scene.environment = mats.envMap;
      this.mats = mats;

      // 시네마틱 3점 조명 + 활성 막 추적 앰버 필 라이트
      const hemi = new THREE.HemisphereLight('#C4D4F2', '#2E1E0F', 0.55);
      scene.add(hemi);

      const keyLight = new THREE.DirectionalLight('#FFE5BC', 2.45);
      keyLight.position.set(-6, 9, 9);
      scene.add(keyLight);

      const rimLight = new THREE.DirectionalLight('#8FA9E0', 1.35);
      rimLight.position.set(7.5, 4.5, -7);
      scene.add(rimLight);

      const warmBack = new THREE.DirectionalLight('#D99B4E', 0.85);
      warmBack.position.set(-3, -5, -6);
      scene.add(warmBack);

      const trackLight = new THREE.PointLight('#F2C278', 1.85, 22, 1.5);
      trackLight.position.set(1.5, 1.0, 5.5);
      scene.add(trackLight);
      this.trackLight = trackLight;

      // 몽환적 3D 골드 더스트 보케 배경 레이어
      const bokeh = new GoldDustBokeh(mobile ? 110 : 210);
      scene.add(bokeh.points);
      this.bokeh = bokeh;

      // EffectComposer + 섬세한 UnrealBloomPass + OutputPass
      const composer = new EffectComposer(renderer);
      composer.addPass(new RenderPass(scene, camera));
      const bloomPass = new UnrealBloomPass(
        new THREE.Vector2(Math.max(1, Math.floor(window.innerWidth * 0.5)), Math.max(1, Math.floor(window.innerHeight * 0.5))),
        mobile ? 0.36 : 0.44, // 절제된 후광 강도
        0.66, // 부드러운 반경
        0.8, // 높은 threshold → 유리 하이라이트·금빛 모래 반짝임·루비 LED만 발광
      );
      composer.addPass(bloomPass);
      composer.addPass(new OutputPass());
      this.composer = composer;
      this.bloomPass = bloomPass;

      // 컨텍스트 손실 방어
      webglCanvas.addEventListener('webglcontextlost', (e) => {
        e.preventDefault();
        this.stop();
        document.documentElement.dataset.webgl = 'fallback';
      });
      webglCanvas.addEventListener('webglcontextrestored', () => {
        delete document.documentElement.dataset.webgl;
        this.resize();
        this.start();
      });

      ok = true;
    } catch {
      ok = false;
      document.documentElement.dataset.webgl = 'fallback';
    }

    this.supported = ok;
    this.resize();
    window.addEventListener('resize', this.resize, { passive: true });
    window.addEventListener('pointermove', this.onGlobalPointerMove, { passive: true });
  }

  addSlot(el: HTMLElement, view: ActView): void {
    const entry: SlotEntry = {
      el,
      view,
      rect: el.getBoundingClientRect(),
      capturedPointerId: -1,
    };
    this.slots.push(entry);
    if (this.scene) this.scene.add(view.root);
    view.reduced = this.reduced;
    this.bindStageEvents(entry);
  }

  private bindStageEvents(entry: SlotEntry): void {
    const { el, view } = entry;

    const buildEvent = (e: PointerEvent): ActPointerEvent | null => {
      if (!this.camera) return null;
      const ndcX = (e.clientX / Math.max(1, this.width)) * 2 - 1;
      const ndcY = -(e.clientY / Math.max(1, this.height)) * 2 + 1;
      this.tmpNdc.set(ndcX, ndcY);
      this.raycaster.setFromCamera(this.tmpNdc, this.camera);
      const hit = this.raycaster.ray.intersectPlane(this.planeZ0, this.tmpVec);
      const scale = Math.max(1e-4, view.root.scale.x);
      const localX = hit ? (hit.x - view.root.position.x) / scale : 0;
      const localY = hit ? (hit.y - view.root.position.y) / scale : 0;
      return {
        localX,
        localY,
        clientX: e.clientX,
        clientY: e.clientY,
        ndcX,
        ndcY,
        pointerId: e.pointerId,
        pointerType: e.pointerType,
        raycaster: this.raycaster,
      };
    };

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

    const end = (e: PointerEvent) => {
      if (entry.capturedPointerId === e.pointerId) {
        entry.capturedPointerId = -1;
        try {
          if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
        } catch {
          /* 무시 */
        }
      }
      const pe = buildEvent(e);
      if (pe) view.onPointerUp?.(pe);
    };

    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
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
    if (this.renderer) {
      this.renderer.setPixelRatio(this.dpr);
      this.renderer.setSize(this.width, this.height, false);
    }
    if (this.composer) {
      this.composer.setPixelRatio(this.dpr);
      this.composer.setSize(this.width, this.height);
    }
    if (this.bloomPass) {
      this.bloomPass.setSize(Math.max(1, Math.floor(this.width * 0.5)), Math.max(1, Math.floor(this.height * 0.5)));
    }

    // 디버그 2D 오버레이 캔버스 리사이즈
    this.debugCanvas.width = Math.round(this.width * this.dpr);
    this.debugCanvas.height = Math.round(this.height * this.dpr);
  };

  setReduced(on: boolean): void {
    this.reduced = on;
    for (const s of this.slots) s.view.reduced = on;
    if (this.bloomPass) {
      this.bloomPass.strength = on ? 0.24 : this.mobile ? 0.36 : 0.44;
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
    if (this.running) return;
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

  /** 즉시 한 프레임 동기화 & 렌더링 (버튼 조작/모션 줄이기 시 즉각 반영) */
  renderOnce(): void {
    if (!this.supported) return;
    this.layoutSlots();
    for (const s of this.slots) {
      if (s.view.visible) s.view.sync(this.elapsed, 1 / 60, this.smoothPtrX, this.smoothPtrY);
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

      // 여유 패딩 0.96으로 3D 오브젝트가 슬롯 밖으로 절대 잘리지 않도록 자동 맞춤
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
      this.trackLight.position.x += (focusX + 0.8 - this.trackLight.position.x) * 0.08;
      this.trackLight.position.y += (focusY + 1.2 - this.trackLight.position.y) * 0.08;
    }
  }

  private tick = (now: number): void => {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.tick);

    const rawDt = Math.max(0, (now - this.lastTime) / 1000);
    this.lastTime = now;
    const frameDt = Math.min(rawDt, MAX_FRAME_DT);
    if (rawDt > 0.001) {
      this.fps = this.fps * 0.9 + Math.min(120, 1 / rawDt) * 0.1;
    }
    this.elapsed += frameDt;

    // 부드러운 마우스 시차 보간
    const pLerp = Math.min(1, frameDt * 4.5);
    this.smoothPtrX += (this.ptrNdcX - this.smoothPtrX) * pLerp;
    this.smoothPtrY += (this.ptrNdcY - this.smoothPtrY) * pLerp;

    // 1) 슬롯 DOM 위치 → 3D 월드 좌표 & 스케일 동기화
    this.layoutSlots();

    // 2) 고정 타임스텝(120Hz) 물리 시뮬레이션 (최대 MAX_STEPS_PER_FRAME 클램핑)
    this.acc = Math.min(this.acc + frameDt, PHYSICS_DT * MAX_STEPS_PER_FRAME);
    let steps = 0;
    while (this.acc >= PHYSICS_DT && steps < MAX_STEPS_PER_FRAME) {
      for (const s of this.slots) {
        if (s.view.visible) s.view.step(PHYSICS_DT);
      }
      this.acc -= PHYSICS_DT;
      steps++;
    }

    // 3) 카메라 미세 시차 + 보케 업데이트 + 각 막 3D 메시 동기화
    if (this.camera) {
      const camX = this.reduced ? 0 : this.smoothPtrX * 0.28;
      const camY = this.reduced ? 0 : -this.smoothPtrY * 0.18;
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
        s.view.sync(this.elapsed, frameDt, this.smoothPtrX, this.smoothPtrY);
      }
    }

    // 4) WebGL 합성 렌더링
    if (this.supported && this.composer) {
      this.composer.render();
    }

    // 5) 물리 보기 디버그 HUD 오버레이
    if (this.debug) {
      this.renderDebugOverlay();
    }

    // 6) DOM 계측/오디오 콜백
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
      const mat = s.view.root.matrixWorld;
      const project = (lx: number, ly: number, lz = 0) => {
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
