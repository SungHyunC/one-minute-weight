// 절차적 3D PBR 재질 · 수장고 자연광 환경맵 · 접촉 그림자 · 표본 캔버스 텍스처 생성기
// 외부 이미지·HDRI·3D 모델 파일 0개, 발광(emissive) 0, 블룸/후광 0 — 모든 물성을 코드로 직접 생성한다.

import * as THREE from 'three';
import { COLORS, FONT_MONO, FONT_SANS, SAND_TONES } from '../core/config';

export interface MaterialLibrary {
  envMap: THREE.Texture;
  brass: THREE.MeshStandardMaterial;
  brassDark: THREE.MeshStandardMaterial;
  basalt: THREE.MeshStandardMaterial;
  glass: THREE.MeshPhysicalMaterial;
  glassInner: THREE.MeshPhysicalMaterial;
  glassEdge: THREE.ShaderMaterial;
  sand: THREE.MeshStandardMaterial;
  paperEdge: THREE.MeshStandardMaterial;
  sandColors: THREE.Color[];
  /** 직접 instanceColor Float32Array 기록용 선형 RGB 플랫 배열 */
  sandPaletteRgb: Float32Array;
  /** WebGL 컨텍스트 복구 시 PMREM 환경맵과 CPU 캔버스 텍스처를 새 컨텍스트에 재구축한다 */
  rebuildEnvironment: (renderer: THREE.WebGLRenderer) => THREE.Texture;
  dispose: () => void;
}

/**
 * 박물관 수장고 작업대 자연광 환경맵 (PMREM).
 * 왼쪽 위 45° 방향의 차분한 자연 채광 창문 1개와 반대편 석회지/목재 작업대 반사광만으로
 * 유리와 방향성 브러시드 산화 황동의 물성을 정직하게 드러낸다.
 */
function createArchivalEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color('#2E2A25');

  // 1) 왼쪽 위 45° 자연 채광 창문 (유리 곡면의 선명한 단일 사광 하이라이트 1줄 생성)
  const keyWindow = new THREE.Mesh(
    new THREE.PlaneGeometry(3.4, 12.0),
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#FFF8EC').multiplyScalar(2.35), side: THREE.DoubleSide }),
  );
  keyWindow.position.set(-7.6, 6.4, 6.2);
  keyWindow.lookAt(0, 0, 0);
  envScene.add(keyWindow);

  // 2) 상단 부드러운 천장 채광 (산화 황동 상단부의 자연스러운 계조)
  const ceilingSoft = new THREE.Mesh(
    new THREE.PlaneGeometry(9.0, 9.0),
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#ECE4D6').multiplyScalar(0.92), side: THREE.DoubleSide }),
  );
  ceilingSoft.position.set(-1.0, 9.8, 1.5);
  ceilingSoft.rotation.x = Math.PI / 2;
  envScene.add(ceilingSoft);

  // 3) 우측 반대편 저광도 석회지 반사판 (어두운 쪽 음영을 부드럽게 받쳐 줌)
  const bounceCard = new THREE.Mesh(
    new THREE.PlaneGeometry(7.0, 8.0),
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#C8BFAE').multiplyScalar(0.58), side: THREE.DoubleSide }),
  );
  bounceCard.position.set(8.6, 1.2, 2.2);
  bounceCard.lookAt(0, 0, 0);
  envScene.add(bounceCard);

  // 4) 작업대 바닥 반사 (따뜻한 석회지/나무 톤)
  const tableBounce = new THREE.Mesh(
    new THREE.CircleGeometry(8.5, 32),
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#8E8271').multiplyScalar(0.55), side: THREE.DoubleSide }),
  );
  tableBounce.position.set(0, -8.2, 0);
  tableBounce.rotation.x = -Math.PI / 2;
  envScene.add(tableBounce);

  const rt = pmrem.fromScene(envScene, 0.04);
  const envTex = rt.texture;
  envScene.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry.dispose();
      (obj.material as THREE.Material).dispose();
    }
  });
  pmrem.dispose();
  return envTex;
}

/** 절차적 방향성 브러시드 산화 황동 텍스처 (roughness + normal) */
function createBrushedBrassTextures(): { rough: THREE.CanvasTexture; normal: THREE.CanvasTexture } {
  const w = 256;
  const h = 256;

  const rCanvas = document.createElement('canvas');
  rCanvas.width = w;
  rCanvas.height = h;
  const rCtx = rCanvas.getContext('2d')!;

  const nCanvas = document.createElement('canvas');
  nCanvas.width = w;
  nCanvas.height = h;
  const nCtx = nCanvas.getContext('2d')!;
  const nImg = nCtx.createImageData(w, h);
  const nd = nImg.data;

  // 결정적 난수로 선반 가공 방향성 미세 마모 결 생성
  let seed = 0x7a319c53;
  const rnd = () => {
    seed = (Math.imul(seed ^ (seed >>> 15), 0x85ebca6b) + 0x27d4eb2d) >>> 0;
    return seed / 4294967296;
  };

  // 높이장 기반 방향성 브러시 결 + 미세 산화 얼룩
  const heightField = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const rowBase = (rnd() - 0.5) * 0.42;
    const roughVal = Math.floor(82 + rnd() * 58);
    rCtx.fillStyle = `rgb(${roughVal},${roughVal},${roughVal})`;
    rCtx.fillRect(0, y, w, 1);

    for (let x = 0; x < w; x++) {
      const fine = (rnd() - 0.5) * 0.14;
      const patina = Math.sin(x * 0.049 + y * 0.024) * 0.12;
      heightField[y * w + x] = rowBase + fine + patina;
    }

    // 미세 브러시 마모 스트릭
    if (rnd() < 0.55) {
      const sx = Math.floor(rnd() * w);
      const sw = Math.floor(28 + rnd() * 110);
      const rStr = Math.floor(66 + rnd() * 64);
      rCtx.fillStyle = `rgba(${rStr},${rStr},${rStr},0.45)`;
      rCtx.fillRect(sx, y, sw, 1);
    }
  }

  // 높이장에서 탄젠트 노멀맵 계산 (방향성 가로 결 강조)
  const strength = 1.9;
  for (let y = 0; y < h; y++) {
    const ym = (y - 1 + h) % h;
    const yp = (y + 1) % h;
    for (let x = 0; x < w; x++) {
      const xm = (x - 1 + w) % w;
      const xp = (x + 1) % w;
      const dx = (heightField[y * w + xp] - heightField[y * w + xm]) * strength * 0.45;
      const dy = (heightField[yp * w + x] - heightField[ym * w + x]) * strength;
      const invLen = 1 / Math.hypot(dx, dy, 1);
      const idx = (y * w + x) * 4;
      nd[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      nd[idx + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      nd[idx + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
      nd[idx + 3] = 255;
    }
  }
  nCtx.putImageData(nImg, 0, 0);

  const rough = new THREE.CanvasTexture(rCanvas);
  rough.wrapS = rough.wrapT = THREE.RepeatWrapping;
  rough.repeat.set(2, 2);

  const normal = new THREE.CanvasTexture(nCanvas);
  normal.wrapS = normal.wrapT = THREE.RepeatWrapping;
  normal.repeat.set(2, 2);

  return { rough, normal };
}

/** 절차적 무광 현무암/석재 미세 입자 텍스처 (roughness + bump) */
function createStoneTextures(): { rough: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  const s = 128;
  const rCv = document.createElement('canvas');
  rCv.width = rCv.height = s;
  const rCtx = rCv.getContext('2d')!;

  const bCv = document.createElement('canvas');
  bCv.width = bCv.height = s;
  const bCtx = bCv.getContext('2d')!;
  const rImg = rCtx.createImageData(s, s);
  const bImg = bCtx.createImageData(s, s);

  let seed = 0x3c6ef372;
  const rnd = () => {
    seed = (Math.imul(seed ^ (seed >>> 15), 0x85ebca6b) + 0x27d4eb2d) >>> 0;
    return seed / 4294967296;
  };

  for (let i = 0; i < s * s; i++) {
    const g = rnd();
    const pore = g < 0.07 ? 24 : 0;
    const rv = Math.min(255, Math.floor(214 + g * 34));
    const bv = Math.max(0, Math.floor(114 + g * 30 - pore));
    const o = i * 4;
    rImg.data[o] = rImg.data[o + 1] = rImg.data[o + 2] = rv;
    rImg.data[o + 3] = 255;
    bImg.data[o] = bImg.data[o + 1] = bImg.data[o + 2] = bv;
    bImg.data[o + 3] = 255;
  }
  rCtx.putImageData(rImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);

  const rough = new THREE.CanvasTexture(rCv);
  rough.wrapS = rough.wrapT = THREE.RepeatWrapping;
  rough.repeat.set(4, 4);

  const bump = new THREE.CanvasTexture(bCv);
  bump.wrapS = bump.wrapT = THREE.RepeatWrapping;
  bump.repeat.set(4, 4);

  return { rough, bump };
}

/**
 * 붕규산 유리의 얇고 선명한 유리 두께 림 + 왼쪽 위 45° 사광 반사 하이라이트 1줄.
 * NormalBlending 단일 패스(transmission 0, AdditiveBlending/황금 후광 완전 배제).
 */
export function createBorosilicateEdgeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uRimColor: { value: new THREE.Color('#EAE4D9') },
      uSpecColor: { value: new THREE.Color('#FFFBF2') },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalWorld;
      varying vec3 vViewDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vNormalWorld = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uRimColor;
      uniform vec3 uSpecColor;
      varying vec3 vNormalWorld;
      varying vec3 vViewDir;
      void main() {
        vec3 n = normalize(vNormalWorld);
        vec3 v = normalize(vViewDir);
        float ndotv = clamp(abs(dot(n, v)), 0.0, 1.0);

        // 얇고 칼같은 붕규산 유리 벽 두께 윤곽선
        float edge = pow(1.0 - ndotv, 4.0);
        float crispLine = smoothstep(0.66, 0.96, 1.0 - ndotv) * 0.36;

        // 왼쪽 위 45° 자연 사광을 따라 유리 곡면 좌측에 가늘게 떨어지는 은은한 유리 반사선 1줄
        // (둥근 포인트 핫스폿을 배제하고 수평 법선 정렬로 길고 가는 사광 띠 형성)
        vec2 nHoriz = normalize(vec2(n.x, max(0.05, n.z)) + vec2(1e-4));
        vec2 streakDir = normalize(vec2(-0.74, 0.67));
        float streakAlign = max(0.0, dot(nHoriz, streakDir));
        float frontFacing = smoothstep(0.15, 0.65, n.z);
        float upperBias = smoothstep(-0.45, 0.55, n.y);
        float slenderStreak = pow(streakAlign, 48.0) * frontFacing * (0.45 + 0.55 * upperBias) * 0.34;

        // 좌측 사광 쪽 림을 살짝 더 선명하게
        vec3 keyDir = normalize(vec3(-0.68, 0.62, 0.39));
        float keySide = clamp(dot(n, keyDir) * 0.5 + 0.5, 0.0, 1.0);
        float rimAlpha = (edge * 0.34 + crispLine) * (0.5 + 0.5 * keySide);
        float alpha = clamp(rimAlpha + slenderStreak, 0.0, 0.72);
        if (alpha < 0.004) discard;

        vec3 col = mix(uRimColor, uSpecColor, clamp(slenderStreak * 2.2, 0.0, 1.0));
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    side: THREE.FrontSide,
  });
}

/**
 * 수장고 작업대 위에 조형물을 단단히 안착시키는 부드러운 접촉 그림자(Contact Shadow) 원판.
 * 발광/커스틱 없이 순수한 따뜻한 어두운 음영(NormalBlending)으로 자연스러운 깊이감을 만든다.
 */
export function createContactShadow(
  radiusX: number,
  radiusZ: number,
  opacity = 0.28,
  roundedBox = false,
): { mesh: THREE.Mesh; texture: THREE.CanvasTexture; material: THREE.MeshBasicMaterial } {
  const size = 256;
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const g = cv.getContext('2d')!;
  g.clearRect(0, 0, size, size);

  if (roundedBox) {
    // 1막 직사각 석재 트레이 아래 부드러운 접촉 그림자 (오른쪽 아래로 미세 오프셋 — 좌상단 45° 사광 일치)
    const layers = 14;
    for (let k = 0; k < layers; k++) {
      const t = k / (layers - 1);
      const inset = 18 + t * 44;
      const a = (1 - t) * (1 - t) * 0.14;
      g.fillStyle = `rgba(24, 21, 17, ${a.toFixed(4)})`;
      g.beginPath();
      g.roundRect(inset + 5 * (1 - t), inset + 6 * (1 - t), size - inset * 2, size - inset * 2, 18 * (1 - t * 0.5));
      g.fill();
    }
  } else {
    // 원형 좌대/모래시계 아래 부드러운 방사형 접촉 그림자 (오른쪽 아래로 미세 사광 오프셋)
    const grad = g.createRadialGradient(size * 0.53, size * 0.53, size * 0.08, size * 0.51, size * 0.51, size * 0.49);
    grad.addColorStop(0, 'rgba(20, 17, 13, 0.82)');
    grad.addColorStop(0.38, 'rgba(22, 19, 15, 0.48)');
    grad.addColorStop(0.72, 'rgba(24, 21, 17, 0.14)');
    grad.addColorStop(1, 'rgba(24, 21, 17, 0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
  }

  const texture = new THREE.CanvasTexture(cv);
  texture.needsUpdate = true;
  const material = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    opacity,
    depthWrite: false,
    blending: THREE.NormalBlending,
  });
  const geo = new THREE.PlaneGeometry(radiusX * 2, radiusZ * 2);
  const mesh = new THREE.Mesh(geo, material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.renderOrder = -2;
  return { mesh, texture, material };
}

export function createMaterialLibrary(renderer: THREE.WebGLRenderer): MaterialLibrary {
  const envMap = createArchivalEnvironment(renderer);
  const { rough: brassRough, normal: brassNormal } = createBrushedBrassTextures();
  const { rough: stoneRough, bump: stoneBump } = createStoneTextures();

  // 산화 황동 (#806344 기반, metalness 0.72, roughness 0.36, 방향성 브러시드 노멀/러프니스)
  const brass = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#8F704E'),
    metalness: 0.72,
    roughness: 0.36,
    roughnessMap: brassRough,
    normalMap: brassNormal,
    normalScale: new THREE.Vector2(0.32, 0.32),
    envMap,
    envMapIntensity: 1.32,
  });

  // 더 깊은 산화 황동 (구조부·칼라·음영 디테일)
  const brassDark = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#6A5137'),
    metalness: 0.68,
    roughness: 0.42,
    roughnessMap: brassRough,
    normalMap: brassNormal,
    normalScale: new THREE.Vector2(0.36, 0.36),
    envMap,
    envMapIntensity: 1.12,
  });

  // 무광 어두운 현무암 석재 (#2B2824 계열 — 45° 사광 아래 얕은 턱과 입자 질감이 선명히 드러남)
  const basalt = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#34302B'),
    metalness: 0.02,
    roughness: 0.9,
    roughnessMap: stoneRough,
    bumpMap: stoneBump,
    bumpScale: 0.015,
    envMap,
    envMapIntensity: 0.42,
  });

  // 단일 패스 붕규산 유리 (transmission: 0, 둥근 클리어코트 핫스폿 제거 → glassEdge의 가는 사광선으로 정제)
  const glass = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#F5F2EC'),
    metalness: 0.0,
    roughness: 0.28,
    transmission: 0,
    clearcoat: 0.0,
    reflectivity: 0.25,
    envMap,
    envMapIntensity: 0.28,
    transparent: true,
    opacity: 0.1,
    depthWrite: false,
  });

  // 유리 내벽 두께감 표현용 얇은 후면 셸 (단일 패스)
  const glassInner = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#E8E2D7'),
    metalness: 0.02,
    roughness: 0.08,
    transmission: 0,
    transparent: true,
    opacity: 0.055,
    envMap,
    envMapIntensity: 0.55,
    side: THREE.BackSide,
    depthWrite: false,
  });

  const glassEdge = createBorosilicateEdgeMaterial();

  // 비발광 천연 건조 규사 (emissive 0, roughness 0.88, metalness 0.0, 각면 결정으로 사광 받음)
  const sand = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#FFFFFF'),
    metalness: 0.0,
    roughness: 0.88,
    emissive: new THREE.Color('#000000'),
    emissiveIntensity: 0,
    flatShading: true,
    envMap,
    envMapIntensity: 0.22,
  });

  // 2막 무광 종이 띠 단면 (두꺼운 아카이벌 코튼 종이 엣지)
  const paperEdge = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#C8BFA9'),
    metalness: 0.0,
    roughness: 0.95,
    envMap,
    envMapIntensity: 0.12,
  });

  const sandColors = SAND_TONES.map((hex) => new THREE.Color(hex));
  const sandPaletteRgb = new Float32Array(sandColors.length * 3);
  for (let i = 0; i < sandColors.length; i++) {
    sandPaletteRgb[i * 3] = sandColors[i].r;
    sandPaletteRgb[i * 3 + 1] = sandColors[i].g;
    sandPaletteRgb[i * 3 + 2] = sandColors[i].b;
  }

  const lib: MaterialLibrary = {
    envMap,
    brass,
    brassDark,
    basalt,
    glass,
    glassInner,
    glassEdge,
    sand,
    paperEdge,
    sandColors,
    sandPaletteRgb,
    rebuildEnvironment: (nextRenderer: THREE.WebGLRenderer) => {
      const freshEnv = createArchivalEnvironment(nextRenderer);
      lib.envMap = freshEnv;
      brassRough.needsUpdate = true;
      brassNormal.needsUpdate = true;
      stoneRough.needsUpdate = true;
      stoneBump.needsUpdate = true;
      for (const m of [brass, brassDark, basalt, glass, glassInner, sand, paperEdge]) {
        m.envMap = freshEnv;
        m.needsUpdate = true;
      }
      return freshEnv;
    },
    dispose: () => {
      lib.envMap.dispose();
      brassRough.dispose();
      brassNormal.dispose();
      stoneRough.dispose();
      stoneBump.dispose();
      brass.dispose();
      brassDark.dispose();
      basalt.dispose();
      glass.dispose();
      glassInner.dispose();
      glassEdge.dispose();
      sand.dispose();
      paperEdge.dispose();
    },
  };

  return lib;
}

/**
 * 2막 무광 종이 띠(Matte Paper Strip) 고해상도 캔버스 텍스처.
 * #DDD5C7 아카이벌 종이 바탕 + 미세 섬유 결 + 먹색(#22211D) 글씨 + 좌측 산화 적색(#8B3E32) 원형 인장 점.
 */
export function createPaperStripTexture(label: string): THREE.CanvasTexture {
  const w = 720;
  const h = 156;
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const g = cv.getContext('2d')!;

  // 따뜻한 석회지 무광 종이 바탕 (#DDD5C7)
  g.fillStyle = COLORS.paperStrip;
  g.fillRect(0, 0, w, h);

  // 아주 미세한 아카이벌 종이 섬유질 결 (결정적 난수)
  let seed = 0x51a7 + label.length * 131;
  const rnd = () => {
    seed = (Math.imul(seed ^ (seed >>> 15), 0x85ebca6b) + 0x27d4eb2d) >>> 0;
    return seed / 4294967296;
  };
  for (let k = 0; k < 220; k++) {
    const x = rnd() * w;
    const y = rnd() * h;
    const len = 6 + rnd() * 18;
    const dark = rnd() > 0.5;
    g.fillStyle = dark ? 'rgba(91, 86, 77, 0.055)' : 'rgba(255, 252, 245, 0.08)';
    g.fillRect(x, y, len, 1.5);
  }

  // 절제된 종이 테두리선
  g.strokeStyle = 'rgba(91, 86, 77, 0.32)';
  g.lineWidth = 3;
  g.strokeRect(4, 4, w - 8, h - 8);

  // 좌측 산화 적색 (#8B3E32) 원형 인장 점 (발광 없음, 순수 안료)
  g.fillStyle = COLORS.sealRed;
  g.beginPath();
  g.arc(54, h / 2, 13, 0, Math.PI * 2);
  g.fill();

  // 선명한 먹색 (#22211D) 한글 라벨
  g.fillStyle = COLORS.ink;
  g.font = `600 48px ${FONT_SANS}`;
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  g.fillText(label, 96, h / 2 + 2, w - 132);

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 3막 무광 흑석(현무암) 분 단위 추 앞면 각인 텍스처.
 * #2B2824 무광 흑석 바탕 + 따뜻한 백묵(#EDE6DA) 활동명 & 우측 분 단위 표기.
 */
export function createWeightBlockTexture(title: string, minutes: number): THREE.CanvasTexture {
  const w = 512;
  const h = 160;
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const g = cv.getContext('2d')!;

  // 무광 흑석 바탕
  g.fillStyle = COLORS.basalt;
  g.fillRect(0, 0, w, h);

  // 미세한 석재 입자 질감
  let seed = 0x9b41 + minutes * 97;
  const rnd = () => {
    seed = (Math.imul(seed ^ (seed >>> 15), 0x85ebca6b) + 0x27d4eb2d) >>> 0;
    return seed / 4294967296;
  };
  for (let k = 0; k < 180; k++) {
    const x = rnd() * w;
    const y = rnd() * h;
    g.fillStyle = rnd() > 0.5 ? 'rgba(237, 230, 218, 0.04)' : 'rgba(12, 10, 8, 0.14)';
    g.fillRect(x, y, 3, 3);
  }

  // 상단 얇은 산화 황동 헤어라인 각인
  g.strokeStyle = 'rgba(128, 99, 68, 0.6)';
  g.lineWidth = 4;
  g.strokeRect(4, 4, w - 8, h - 8);

  // 활동명 각인
  g.fillStyle = COLORS.chalk;
  g.font = `600 44px ${FONT_SANS}`;
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  g.fillText(title, 34, h / 2 + 2, w - 180);

  // 분 단위 각인
  g.fillStyle = '#C9B99F';
  g.font = `500 36px ${FONT_MONO}`;
  g.textAlign = 'right';
  g.fillText(`${minutes}분`, w - 34, h / 2 + 2);

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}
