// 단일 공유 풀스크린 WebGL 3D 무대 + 1/2 해상도 UnrealBloomPass + 대성당 공간 배경 + 고정 타임스텝 물리 루프
// transmission 멀티패스 0회, DPR 상한 1.5, 엄격한 뷰포트 컬링, 적응형 품질 보호(Adaptive Frame Guard)로
// 데스크톱·모바일 모두 매끄러운 60fps와 거대 조형물 압도감을 동시에 실현한다.

import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { MAX_FRAME_DT, MAX_STEPS_PER_FRAME, PHYSICS_DT } from '../core/config';
import { CathedralLightShafts, GoldDustBokeh, ObservatoryFloor } from './atmosphere';
import { createMaterialLibrary, type MaterialLibrary } from './materials';
import type { ActPointerEvent, ActView } from './types';

interface SlotEntry {
  el: HTMLElement;
  view: ActView;
  rect: DOMRect;
  capturedPointerId: number;
  activeTouchId: number | null;
}

export interface PerfSnapshot {
  calls: number;
  triangles: number;
  dpr: number;
  qualityTier: number;
  transmissionMaterials: number;
  fps: number;
  avgFrameMs: number;
  bloomScale: number;
  visibleActs: number[];
}

const CAM_FOV = 37;
const CAM_Z = 14.5;
/** 영웅적 로우앵글(Heroic Subtle Low-Angle): 거대한 10m급 대성당 조형물을 올려다보는 시선 */
const BASE_CAM_Y = -0.58;
const BASE_LOOK_Y = 0.08;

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
  /** 슬롯 투영 전용 기준 로우앵글 카메라 (시차/진동과 분리해 안정적 프레이밍 보장) */
  private baseCam: THREE.PerspectiveCamera | null = null;
  private bokeh: GoldDustBokeh | null = null;
  private floor: ObservatoryFloor | null = null;
  private lightShafts: CathedralLightShafts | null = null;
  private trackLight: THREE.PointLight | null = null;

  private readonly debugCanvas: HTMLCanvasElement;
  private readonly debugCtx: CanvasRenderingContext2D | null;
  private readonly slots: SlotEntry[] = [];
  private readonly raycaster = new THREE.Raycaster();
  private readonly layoutRay = new THREE.Raycaster();
  private readonly planeZ0 = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();
  private readonly tmpNdc = new THREE.Vector2();
  private readonly debugVec = new THREE.Vector3();

  private readonly mobile: boolean;
  private dpr = 1;
  private dprCap = 1.5;
  private width = 1;
  private height = 1;
  private cachedMaxScroll = 1;
  private running = false;
  private raf = 0;
  private lastTime = 0;
  private acc = 0;
  private elapsed = 0;
  private fps = 60;
  private avgFrameMs = 16.6;
  private lastCalls = 0;
  private lastTriangles = 0;
  private reduced = false;
  private debug = false;
  private contextLost = false;

  // 적응형 품질 보호 (Adaptive Frame Guard: 연속 22ms 초과 시 부드럽게 단계 경감)
  private qualityTier = 0; // 0: Full(DPR 1.5), 1: Balanced(DPR 1.25), 2: Lite(DPR 1.0)
  private slowFrameStreak = 0;
  private bloomScale = 1.0;

  // 전역 마우스 시차 (-1..1)
  private ptrNdcX = 0;
  private ptrNdcY = 0;
  private smoothPtrX = 0;
  private smoothPtrY = 0;

  // 시네마틱 카메라 마이크로 임펄스 (2막 슬랩 제거 충격) & 4막 몰입 줌인
  private impX = 0;
  private impY = 0;
  private impZ = 0;
  private impVx = 0;
  private impVy = 0;
  private impVz = 0;
  private act4FocusTarget = 0;
  private act4Focus = 0;
  private auraBoost = 1.0;

  private resizeObserver: ResizeObserver | null = null;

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
        renderer.toneMappingExposure = 1.08;
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.shadowMap.enabled = false;
        renderer.info.autoReset = false;
        this.renderer = renderer;

        const scene = new THREE.Scene();
        scene.background = new THREE.Color('#07080D');
        scene.fog = new THREE.FogExp2('#07080D', 0.022);
        this.scene = scene;

        const camera = new THREE.PerspectiveCamera(CAM_FOV, 1, 0.5, 80);
        camera.position.set(0, BASE_CAM_Y, CAM_Z);
        camera.lookAt(0, BASE_LOOK_Y, 0);
        this.camera = camera;

        const baseCam = new THREE.PerspectiveCamera(CAM_FOV, 1, 0.5, 80);
        baseCam.position.set(0, BASE_CAM_Y, CAM_Z);
        baseCam.lookAt(0, BASE_LOOK_Y, 0);
        this.baseCam = baseCam;

        // 절차적 스튜디오 환경맵 & 단일 패스 크리스털 PBR 재질 라이브러리
        const mats = createMaterialLibrary(renderer);
        scene.environment = mats.envMap;
        this.mats = mats;

        // 시네마틱 3점 조명 (동적 그림자 OFF, 2막 정면 텍스트 핫스폿 회피)
        const hemi = new THREE.HemisphereLight('#C6D7F5', '#2B1B0D', 0.56);
        scene.add(hemi);

        const keyLight = new THREE.DirectionalLight('#FFE5BC', 2.35);
        keyLight.position.set(-7.5, 10.5, 6.8);
        scene.add(keyLight);

        const rimLight = new THREE.DirectionalLight('#97B4EA', 1.48);
        rimLight.position.set(8.2, 4.8, -7.2);
        scene.add(rimLight);

        const warmBack = new THREE.DirectionalLight('#DF9F50', 0.88);
        warmBack.position.set(-3, -4.5, -6.5);
        scene.add(warmBack);

        const trackLight = new THREE.PointLight('#F4C67C', 1.55, 24, 1.45);
        trackLight.position.set(2.4, 2.2, 4.4);
        scene.add(trackLight);
        this.trackLight = trackLight;

        // 대성당 천문 바닥 링 (1 draw call) + 사선 신의 빛줄기 (1 draw call)
        const floor = new ObservatoryFloor();
        scene.add(floor.mesh);
        this.floor = floor;

        const lightShafts = new CathedralLightShafts();
        scene.add(lightShafts.mesh);
        this.lightShafts = lightShafts;

        // 몽환적 3D 골드 더스트 보케 배경 레이어 (1 draw call)
        const bokeh = new GoldDustBokeh(mobile ? 85 : 150);
        scene.add(bokeh.points);
        this.bokeh = bokeh;

        this.buildComposer();

        // WebGL 컨텍스트 손실·복구 안전 처리 (INVALID_OPERATION 0건 + 환경맵/재질 완전 복구)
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
    this.refreshScrollMetrics();
    window.addEventListener('resize', this.resize, { passive: true });
    window.addEventListener('pointermove', this.onGlobalPointerMove, { passive: true });
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.refreshScrollMetrics());
      this.resizeObserver.observe(document.body);
    }
  }

  private targetBloomStrength(): number {
    const base = this.reduced ? 0.18 : this.mobile ? 0.28 : 0.34;
    return base * this.bloomScale;
  }

  /** 경량 2x MSAA 오프스크린 타깃 + 1/2 해상도 UnrealBloomPass 기반 EffectComposer 구축 */
  private buildComposer(): void {
    if (!this.renderer || !this.scene || !this.camera) return;
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, this.dprCap);
    // 하드웨어 WebGL2 데스크톱에서만 경량 2x MSAA 적용, 소프트웨어(SwiftShader)·모바일은 0으로 60fps 보호
    const gl = this.renderer.getContext();
    const rendererStr = String(gl.getParameter(gl.RENDERER) ?? '');
    const isSoftware = /swiftshader|llvmpipe|software/i.test(rendererStr);
    const samples = this.renderer.capabilities.isWebGL2 && !this.mobile && !isSoftware ? 2 : 0;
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
      this.targetBloomStrength(),
      0.56,
      0.82,
    );
    composer.addPass(bloomPass);
    composer.addPass(new OutputPass());
    // EffectComposer.setSize 이후에도 블룸 패스를 정확히 1/2 해상도로 동기화
    bloomPass.setSize(Math.max(1, Math.floor(w * 0.5)), Math.max(1, Math.floor(h * 0.5)));
    this.composer = composer;
    this.bloomPass = bloomPass;
  }

  private handleContextRestored(): void {
    if (!this.renderer || !this.scene || !this.mats) return;
    this.contextLost = false;
    delete document.documentElement.dataset.webgl;

    // 죽은 구 컨텍스트 오브젝트에는 dispose()를 호출하지 않아 INVALID_OPERATION 경고를 원천 차단한다.
    const renderer = this.renderer;
    const scene = this.scene;
    const mats = this.mats;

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

  /** 2막 슬랩 제거 시 시네마틱 카메라 마이크로 임펄스 부여 */
  triggerImpulse(strength = 0.08): void {
    if (this.reduced) return;
    const s = Math.min(0.16, Math.max(0.02, strength));
    this.impVy -= s * 3.2;
    this.impVz += s * 2.0;
    this.impVx += (Math.random() - 0.5) * s * 1.6;
  }

  /** 4막 모래시계 뒤집기·카운트다운 중 미세 몰입 줌인 & 대기 오라 강화 */
  setAct4Focus(focus: number, auraBoost = 1.0): void {
    this.act4FocusTarget = Math.max(0, Math.min(1, focus));
    this.auraBoost = Math.max(0.8, Math.min(1.6, auraBoost));
  }

  /** 카드 패널 토글 등 레이아웃 높이 변경 시 캐시된 스크롤 길이 갱신 */
  notifyLayoutChange(): void {
    this.refreshScrollMetrics();
  }

  private refreshScrollMetrics(): void {
    this.cachedMaxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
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

    // 모바일 터치 스크롤 보호 + 슬랩 히트 시 세로 드래그 스크롤 차단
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

  /** 적응형 품질 보호: 프레임 시간이 연속 22ms를 넘으면 DPR/블룸/보케를 부드럽게 경감한다 */
  private checkAdaptiveGuard(rawFrameMs: number): void {
    if (this.reduced || this.elapsed < 1.2 || rawFrameMs > 150) {
      this.slowFrameStreak = 0;
      return;
    }
    if (rawFrameMs > 22) {
      this.slowFrameStreak++;
      if (this.qualityTier === 0 && this.slowFrameStreak >= 18) {
        this.applyQualityTier(1);
        this.slowFrameStreak = 0;
      } else if (this.qualityTier === 1 && this.slowFrameStreak >= 24) {
        this.applyQualityTier(2);
        this.slowFrameStreak = 0;
      }
    } else if (this.slowFrameStreak > 0) {
      this.slowFrameStreak = Math.max(0, this.slowFrameStreak - 1);
    }
  }

  private applyQualityTier(tier: number): void {
    this.qualityTier = tier;
    if (tier === 0) {
      this.dprCap = 1.5;
      this.bloomScale = 1.0;
      this.bokeh?.setDensityFactor(1.0);
    } else if (tier === 1) {
      this.dprCap = 1.25;
      this.bloomScale = 0.68;
      this.bokeh?.setDensityFactor(0.65);
    } else {
      this.dprCap = 1.0;
      this.bloomScale = 0.42;
      this.bokeh?.setDensityFactor(0.4);
    }
    if (this.bloomPass) {
      this.bloomPass.strength = this.targetBloomStrength();
    }
    this.applyRendererSize();
  }

  private applyRendererSize(): void {
    this.dpr = Math.min(window.devicePixelRatio || 1, this.dprCap);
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
  }

  resize = (): void => {
    this.width = Math.max(1, window.innerWidth);
    this.height = Math.max(1, window.innerHeight);

    const aspect = this.width / this.height;
    if (this.camera) {
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
    }
    if (this.baseCam) {
      this.baseCam.aspect = aspect;
      this.baseCam.position.set(0, BASE_CAM_Y, CAM_Z);
      this.baseCam.lookAt(0, BASE_LOOK_Y, 0);
      this.baseCam.updateProjectionMatrix();
      this.baseCam.updateMatrixWorld(true);
    }
    this.applyRendererSize();
    this.refreshScrollMetrics();
  };

  setReduced(on: boolean): void {
    this.reduced = on;
    for (const s of this.slots) s.view.reduced = on;
    if (on) {
      this.impX = this.impY = this.impZ = 0;
      this.impVx = this.impVy = this.impVz = 0;
      this.act4Focus = 0;
    }
    if (this.bloomPass) {
      this.bloomPass.strength = this.targetBloomStrength();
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

  /** NDC 좌표를 기준 로우앵글 카메라로 z=0 평면에 정밀 투영한다 */
  private projectNdcToZ0(ndcX: number, ndcY: number, out: THREE.Vector3): boolean {
    if (!this.baseCam) return false;
    this.tmpNdc.set(ndcX, ndcY);
    this.layoutRay.setFromCamera(this.tmpNdc, this.baseCam);
    return this.layoutRay.ray.intersectPlane(this.planeZ0, out) !== null;
  }

  renderOnce(): void {
    if (!this.supported || this.contextLost || !this.renderer) return;
    this.layoutSlots();
    this.updateCameraPose(0);
    for (const s of this.slots) {
      if (s.view.visible) {
        s.view.sync(this.reduced ? 0 : this.elapsed, 1 / 60, this.smoothPtrX, this.smoothPtrY);
        if (this.camera && s.view.enforceSlotBounds) {
          s.view.enforceSlotBounds(this.camera, this.width, this.height, s.rect);
        }
      }
    }
    this.renderer.info.reset();
    this.composer?.render();
    this.lastCalls = this.renderer.info.render.calls;
    this.lastTriangles = this.renderer.info.render.triangles;
    if (this.debug) this.renderDebugOverlay();
  }

  private layoutSlots(): void {
    if (!this.baseCam) return;
    // 엄격한 뷰포트 컬링: 화면 밖 50px 이상 벗어난 막은 물리·행렬 업로드를 완전히 건너뛴다
    const pad = 50;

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

      const cxNdc = ((r.left + r.width * 0.5) / this.width) * 2 - 1;
      const cyNdc = -((r.top + r.height * 0.5) / this.height) * 2 + 1;
      const lNdc = (r.left / this.width) * 2 - 1;
      const rNdc = (r.right / this.width) * 2 - 1;
      const tNdc = -(r.top / this.height) * 2 + 1;
      const bNdc = -(r.bottom / this.height) * 2 + 1;

      this.projectNdcToZ0(cxNdc, cyNdc, this.tmpVec);
      const cxWorld = this.tmpVec.x;
      const cyWorld = this.tmpVec.y;

      this.projectNdcToZ0(lNdc, cyNdc, this.tmpVecA);
      this.projectNdcToZ0(rNdc, cyNdc, this.tmpVecB);
      const slotW = Math.abs(this.tmpVecB.x - this.tmpVecA.x);

      this.projectNdcToZ0(cxNdc, tNdc, this.tmpVecA);
      this.projectNdcToZ0(cxNdc, bNdc, this.tmpVecB);
      const slotH = Math.abs(this.tmpVecA.y - this.tmpVecB.y);

      const scale = Math.min(slotW / s.view.boundsW, slotH / s.view.boundsH) * 0.96;

      // 시네마틱 스크롤 포커스 인: 화면 중앙으로 진입할수록 묵직하게 전경(z=0)으로 다가옴
      const distNorm = (r.top + r.height * 0.5 - this.height * 0.5) / Math.max(1, this.height);
      const focusZ = this.reduced ? 0 : -Math.min(1.25, distNorm * distNorm * 1.75);

      s.view.root.position.set(cxWorld, cyWorld, focusZ);
      s.view.root.scale.setScalar(Math.max(0.05, scale));

      const distCenter = Math.abs(r.top + r.height * 0.5 - this.height * 0.5);
      if (distCenter < bestActDist) {
        bestActDist = distCenter;
        focusX = cxWorld;
        focusY = cyWorld;
      }
    }

    if (this.trackLight && bestActDist < Infinity) {
      this.trackLight.position.x += (focusX + 2.2 - this.trackLight.position.x) * 0.08;
      this.trackLight.position.y += (focusY + 2.5 - this.trackLight.position.y) * 0.08;
    }
  }

  private updateCameraPose(frameDt: number): void {
    if (!this.camera) return;
    if (!this.reduced && frameDt > 0) {
      // 마이크로 임펄스 스프링 감쇠
      const k = 150;
      const d = 18;
      this.impVx += (-k * this.impX - d * this.impVx) * frameDt;
      this.impVy += (-k * this.impY - d * this.impVy) * frameDt;
      this.impVz += (-k * this.impZ - d * this.impVz) * frameDt;
      this.impX += this.impVx * frameDt;
      this.impY += this.impVy * frameDt;
      this.impZ += this.impVz * frameDt;
      if (Math.abs(this.impX) + Math.abs(this.impY) + Math.abs(this.impZ) < 1e-4) {
        this.impX = this.impY = this.impZ = 0;
      }
      // 4막 몰입 줌인 보간
      const zLerp = Math.min(1, frameDt * 3.2);
      this.act4Focus += (this.act4FocusTarget - this.act4Focus) * zLerp;
    }

    const camX = this.reduced ? 0 : this.smoothPtrX * 0.24 + this.impX;
    const camY = BASE_CAM_Y + (this.reduced ? 0 : -this.smoothPtrY * 0.14 + this.impY);
    const zoomAmount = this.reduced ? 0 : this.act4Focus * (this.mobile ? 0.24 : 0.45);
    const camZ = CAM_Z - zoomAmount + (this.reduced ? 0 : this.impZ);
    this.camera.position.set(camX, camY, camZ);
    this.camera.lookAt(camX * 0.12, BASE_LOOK_Y + (this.reduced ? 0 : this.impY * 0.35), 0);
  }

  private tick = (now: number): void => {
    if (!this.running || this.contextLost) return;
    this.raf = requestAnimationFrame(this.tick);

    const rawDt = Math.max(0, (now - this.lastTime) / 1000);
    this.lastTime = now;
    const rawMs = rawDt * 1000;
    const frameDt = Math.min(rawDt, MAX_FRAME_DT);
    if (rawDt > 0.001) {
      this.fps = this.fps * 0.9 + Math.min(120, 1 / rawDt) * 0.1;
      if (rawMs < 150) {
        this.avgFrameMs = this.avgFrameMs * 0.9 + rawMs * 0.1;
      }
    }
    if (!this.reduced) {
      this.elapsed += frameDt;
    }

    this.checkAdaptiveGuard(rawMs);

    const pLerp = Math.min(1, frameDt * 4.5);
    this.smoothPtrX += (this.ptrNdcX - this.smoothPtrX) * pLerp;
    this.smoothPtrY += (this.ptrNdcY - this.smoothPtrY) * pLerp;

    this.layoutSlots();

    // 화면에 보이는 막(1~2개)만 고정 타임스텝 물리 연산
    this.acc = Math.min(this.acc + frameDt, PHYSICS_DT * MAX_STEPS_PER_FRAME);
    let steps = 0;
    while (this.acc >= PHYSICS_DT && steps < MAX_STEPS_PER_FRAME) {
      for (const s of this.slots) {
        if (s.view.visible) s.view.step(PHYSICS_DT);
      }
      this.acc -= PHYSICS_DT;
      steps++;
    }

    this.updateCameraPose(frameDt);

    const scrollNorm = Math.min(1, Math.max(0, window.scrollY / this.cachedMaxScroll));
    const tVisual = this.reduced ? 0 : this.elapsed;
    const ptrX = this.reduced ? 0 : this.smoothPtrX;
    const ptrY = this.reduced ? 0 : this.smoothPtrY;

    if (this.floor) {
      this.floor.update(tVisual, scrollNorm, 0.92 + this.act4Focus * 0.25);
    }
    if (this.lightShafts) {
      this.lightShafts.update(tVisual, ptrX, this.auraBoost);
    }
    if (this.bokeh) {
      this.bokeh.update(tVisual, scrollNorm, ptrX, ptrY, 0.55 + scrollNorm * 0.35, this.dpr);
    }

    for (const s of this.slots) {
      if (s.view.visible) {
        s.view.sync(tVisual, frameDt, this.smoothPtrX, this.smoothPtrY);
        if (this.camera && s.view.enforceSlotBounds) {
          s.view.enforceSlotBounds(this.camera, this.width, this.height, s.rect);
        }
      }
    }

    if (this.supported && this.composer && this.renderer) {
      this.renderer.info.reset();
      this.composer.render();
      this.lastCalls = this.renderer.info.render.calls;
      this.lastTriangles = this.renderer.info.render.triangles;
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

    const v = this.debugVec;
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
        calls: this.lastCalls,
        triangles: this.lastTriangles,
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

  /** 성능·드로우콜·transmission 패스 0 검증용 읽기 전용 스냅샷 */
  getPerfSnapshot(): PerfSnapshot {
    let transmissionMaterials = 0;
    if (this.scene) {
      this.scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            if (m instanceof THREE.MeshPhysicalMaterial && m.transmission > 0) {
              transmissionMaterials++;
            }
          }
        }
      });
    }
    return {
      calls: this.lastCalls,
      triangles: this.lastTriangles,
      dpr: this.dpr,
      qualityTier: this.qualityTier,
      transmissionMaterials,
      fps: Math.round(this.fps * 10) / 10,
      avgFrameMs: Math.round(this.avgFrameMs * 100) / 100,
      bloomScale: this.bloomScale,
      visibleActs: this.slots.filter((s) => s.view.visible).map((s) => s.view.id),
    };
  }
}
