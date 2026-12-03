// 절차적 3D PBR 재질·스튜디오 환경맵·고해상도 캔버스 텍스처 생성기
// 외부 이미지·HDRI·3D 모델 파일 0개 — 모든 환경맵·브러시드 황동·유리·알림 슬랩 텍스처를 코드로 생성한다.

import * as THREE from 'three';
import { COLORS, FONT_MONO, FONT_SANS, SAND_TONES } from '../core/config';

export interface MaterialLibrary {
  envMap: THREE.Texture;
  brass: THREE.MeshStandardMaterial;
  brassDark: THREE.MeshStandardMaterial;
  obsidian: THREE.MeshPhysicalMaterial;
  glass: THREE.MeshPhysicalMaterial;
  glassInner: THREE.MeshPhysicalMaterial;
  fresnelRim: THREE.ShaderMaterial;
  sand: THREE.MeshStandardMaterial;
  rubyLed: THREE.MeshStandardMaterial;
  amberCore: THREE.MeshStandardMaterial;
  sandColors: THREE.Color[];
  /** 직접 instanceColor Float32Array 기록용 선형 RGB 플랫 배열 */
  sandPaletteRgb: Float32Array;
  /** WebGL 컨텍스트 복구 시 PMREM 환경맵과 CPU 캔버스 텍스처를 새 컨텍스트에 재구축한다 */
  rebuildEnvironment: (renderer: THREE.WebGLRenderer) => THREE.Texture;
  dispose: () => void;
}

/**
 * 럭셔리 워치메이킹 & 제임스 터렐 감성의 절차적 스튜디오 소프트박스 환경맵 (PMREM).
 * 짙은 옵시디언 공간에 좌측 샴페인 앰버 수직 소프트박스, 우측 트와일라잇 실버 림 라이트,
 * 상단 따뜻한 촛불 키 디스크를 배치해 유리 굴절과 브러시드 황동 반사를 사진처럼 만든다.
 */
function createStudioEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color('#07080F');

  // 1) 좌측 전면 수직 샴페인 소프트박스 (유리 곡면의 세로 하이라이트)
  const warmStrip = new THREE.Mesh(
    new THREE.PlaneGeometry(3.2, 14),
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#FFE8BE').multiplyScalar(3.4), side: THREE.DoubleSide }),
  );
  warmStrip.position.set(-7.5, 1.5, 5.5);
  warmStrip.lookAt(0, 0, 0);
  envScene.add(warmStrip);

  // 2) 우측 후면 얇은 트와일라잇 블루-실버 림 소프트박스 (건축적 윤곽 분리)
  const coolRim = new THREE.Mesh(
    new THREE.PlaneGeometry(2.2, 14),
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#9EB8E8').multiplyScalar(2.4), side: THREE.DoubleSide }),
  );
  coolRim.position.set(8.2, 2.0, -3.5);
  coolRim.lookAt(0, 0, 0);
  envScene.add(coolRim);

  // 3) 우측 전면 보조 웜 필 스트립 (황동 곡면의 부드러운 그라데이션)
  const warmFill = new THREE.Mesh(
    new THREE.PlaneGeometry(4.5, 6),
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#F2C27A').multiplyScalar(1.5), side: THREE.DoubleSide }),
  );
  warmFill.position.set(6.5, -1.2, 6.2);
  warmFill.lookAt(0, 0, 0);
  envScene.add(warmFill);

  // 4) 상단 촛불 앰버 오버헤드 키 링
  const topDisc = new THREE.Mesh(
    new THREE.CircleGeometry(4.5, 32),
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#FFD79B').multiplyScalar(2.8), side: THREE.DoubleSide }),
  );
  topDisc.position.set(0, 9.5, 1.0);
  topDisc.rotation.x = Math.PI / 2;
  envScene.add(topDisc);

  // 5) 하단 은은한 호박빛 반사판 (어두운 황동·유리 바닥에 깊은 청동 온기)
  const floorBounce = new THREE.Mesh(
    new THREE.CircleGeometry(6.5, 32),
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#70481D').multiplyScalar(0.95), side: THREE.DoubleSide }),
  );
  floorBounce.position.set(0, -8.5, 0);
  floorBounce.rotation.x = -Math.PI / 2;
  envScene.add(floorBounce);

  // 6) 아주 미세한 백라이트 웜 글로우
  const backGlow = new THREE.Mesh(
    new THREE.CircleGeometry(3.5, 32),
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#D89A4B').multiplyScalar(1.3), side: THREE.DoubleSide }),
  );
  backGlow.position.set(-1.5, 0.5, -9.5);
  backGlow.lookAt(0, 0, 0);
  envScene.add(backGlow);

  const rt = pmrem.fromScene(envScene, 0.035);
  const envTex = rt.texture;
  // 임시 씬 지오메트리/재질 정리 (rt.texture 자체는 유지)
  envScene.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry.dispose();
      (obj.material as THREE.Material).dispose();
    }
  });
  pmrem.dispose();
  return envTex;
}

/** 절차적 브러시드 황동 미세 결 텍스처 (roughness + bump) */
function createBrushedTextures(): { rough: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  const w = 256;
  const h = 256;

  const rCanvas = document.createElement('canvas');
  rCanvas.width = w;
  rCanvas.height = h;
  const rCtx = rCanvas.getContext('2d')!;
  rCtx.fillStyle = '#505050';
  rCtx.fillRect(0, 0, w, h);

  const bCanvas = document.createElement('canvas');
  bCanvas.width = w;
  bCanvas.height = h;
  const bCtx = bCanvas.getContext('2d')!;
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, w, h);

  // 결정적 난수로 고운 선반 가공 가로 결 생성
  let seed = 0x9e3779b9;
  const rnd = () => {
    seed = (Math.imul(seed ^ (seed >>> 15), 0x85ebca6b) + 0x27d4eb2d) >>> 0;
    return seed / 4294967296;
  };

  for (let y = 0; y < h; y++) {
    const shade = Math.floor(62 + rnd() * 44);
    rCtx.fillStyle = `rgb(${shade},${shade},${shade})`;
    rCtx.fillRect(0, y, w, 1);

    const bShade = Math.floor(110 + rnd() * 36);
    bCtx.fillStyle = `rgb(${bShade},${bShade},${bShade})`;
    bCtx.fillRect(0, y, w, 1);

    // 미세한 브러시 스트릭
    if (rnd() < 0.45) {
      const sx = Math.floor(rnd() * w);
      const sw = Math.floor(24 + rnd() * 90);
      const bright = Math.floor(135 + rnd() * 40);
      bCtx.fillStyle = `rgba(${bright},${bright},${bright},0.35)`;
      bCtx.fillRect(sx, y, sw, 1);
    }
  }

  const rough = new THREE.CanvasTexture(rCanvas);
  rough.wrapS = rough.wrapT = THREE.RepeatWrapping;
  rough.repeat.set(2, 2);

  const bump = new THREE.CanvasTexture(bCanvas);
  bump.wrapS = bump.wrapT = THREE.RepeatWrapping;
  bump.repeat.set(2, 2);

  return { rough, bump };
}

/**
 * 유리 곡면 가장자리에 날카로운 크리스털 굴절 광택과 샴페인 골드·트와일라잇 실버
 * 이중 프레넬 림 반사를 더하는 단일 패스 커스텀 GLSL 셰이더 (추가 씬 패스 0회).
 */
export function createFresnelRimMaterial(colorHex = '#F7E2BC', intensity = 0.72, power = 2.85): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uCoolColor: { value: new THREE.Color('#B5CEF5') },
      uIntensity: { value: intensity },
      uPower: { value: power },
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
      uniform vec3 uColor;
      uniform vec3 uCoolColor;
      uniform float uIntensity;
      uniform float uPower;
      varying vec3 vNormalWorld;
      varying vec3 vViewDir;
      void main() {
        vec3 n = normalize(vNormalWorld);
        vec3 v = normalize(vViewDir);
        float ndotv = clamp(abs(dot(n, v)), 0.0, 1.0);
        float rim = pow(1.0 - ndotv, uPower);
        float razor = pow(1.0 - ndotv, uPower * 2.1) * 0.55;

        // 좌상단 샴페인 키 스페큘러 + 우측 트와일라잇 실버 카운터 림 (크리스털 굴절 느낌 극대화)
        vec3 keyDir = normalize(vec3(-0.56, 0.72, 0.41));
        vec3 coolDir = normalize(vec3(0.76, 0.35, -0.54));
        vec3 halfKey = normalize(keyDir + v);
        float spec = pow(max(0.0, dot(n, halfKey)), 36.0) * 0.55;
        float coolBias = clamp(dot(n, coolDir) * 0.5 + 0.5, 0.0, 1.0);

        vec3 tint = mix(uColor, uCoolColor, coolBias * 0.36);
        float alpha = clamp((rim + razor + spec) * uIntensity, 0.0, 0.96);
        gl_FragColor = vec4(tint * (1.12 + spec * 0.65), alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
  });
}

export function createMaterialLibrary(renderer: THREE.WebGLRenderer): MaterialLibrary {
  const envMap = createStudioEnvironment(renderer);
  const { rough, bump } = createBrushedTextures();

  // 브러시드 샴페인 황동
  const brass = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#DEB56E'),
    metalness: 0.92,
    roughness: 0.25,
    roughnessMap: rough,
    bumpMap: bump,
    bumpScale: 0.008,
    envMap,
    envMapIntensity: 1.75,
  });

  // 앤티크 다크 브론즈 황동 (기둥·받침대 디테일)
  const brassDark = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#966D39'),
    metalness: 0.88,
    roughness: 0.34,
    roughnessMap: rough,
    bumpMap: bump,
    bumpScale: 0.01,
    envMap,
    envMapIntensity: 1.48,
  });

  // 연마된 흑요석 / 스모크 글라스 좌대 (황금 반사를 절제해 깊은 흑요석 표면과 금빛 모래 대비 극대화)
  const obsidian = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#0B0C12'),
    metalness: 0.12,
    roughness: 0.22,
    clearcoat: 0.58,
    clearcoatRoughness: 0.16,
    reflectivity: 0.68,
    envMap,
    envMapIntensity: 0.68,
  });

  // 단일 패스 초고품질 크리스털 유리 (transmission: 0으로 멀티패스 렌더링 완전 제거,
  // clearcoat 1.0 + envMapIntensity 2.2 + Fresnel Crystal Rim Shell로 오히려 더 맑고 황홀한 광택 구현)
  const glass = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#F4EEE2'),
    metalness: 0.08,
    roughness: 0.04,
    transmission: 0,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    reflectivity: 0.95,
    envMap,
    envMapIntensity: 2.2,
    transparent: true,
    opacity: 0.2,
    depthWrite: false,
  });

  // 유리 내벽 두께감 표현용 초미세 반사 셸 (단일 패스)
  const glassInner = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#EFE7D8'),
    metalness: 0.04,
    roughness: 0.06,
    transmission: 0,
    transparent: true,
    opacity: 0.065,
    envMap,
    envMapIntensity: 1.45,
    side: THREE.BackSide,
    depthWrite: false,
  });

  const fresnelRim = createFresnelRimMaterial('#F7E2BC', 0.68, 2.85);

  // 3D 석영 금빛 규사 (InstancedMesh + instanceColor — 각면 Octahedron 결정의 빛 반짝임 극대화)
  const sand = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#FFFFFF'),
    metalness: 0.42,
    roughness: 0.32,
    emissive: new THREE.Color('#382008'),
    emissiveIntensity: 0.34,
    envMap,
    envMapIntensity: 1.5,
  });

  // 2막 루비 레드 알림 LED (블룸 과번짐을 절제해 인접 텍스트 가독성 보호)
  const rubyLed = new THREE.MeshStandardMaterial({
    color: new THREE.Color(COLORS.ruby),
    emissive: new THREE.Color(COLORS.ruby),
    emissiveIntensity: 1.65,
    roughness: 0.2,
    metalness: 0.1,
    toneMapped: false,
  });

  // 3막 앰버 인레이 발광 포인트
  const amberCore = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#E6B873'),
    emissive: new THREE.Color('#C88A44'),
    emissiveIntensity: 0.55,
    roughness: 0.25,
    metalness: 0.6,
    envMap,
    envMapIntensity: 1.35,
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
    obsidian,
    glass,
    glassInner,
    fresnelRim,
    sand,
    rubyLed,
    amberCore,
    sandColors,
    sandPaletteRgb,
    rebuildEnvironment: (nextRenderer: THREE.WebGLRenderer) => {
      // 손실된 구 컨텍스트의 텍스처에 dispose()를 호출하면 INVALID_OPERATION 경고가 발생하므로 새 컨텍스트에서 바로 재생성
      const freshEnv = createStudioEnvironment(nextRenderer);
      lib.envMap = freshEnv;
      rough.needsUpdate = true;
      bump.needsUpdate = true;
      for (const m of [brass, brassDark, obsidian, glass, glassInner, sand, amberCore]) {
        m.envMap = freshEnv;
        m.needsUpdate = true;
      }
      return freshEnv;
    },
    dispose: () => {
      lib.envMap.dispose();
      rough.dispose();
      bump.dispose();
      brass.dispose();
      brassDark.dispose();
      obsidian.dispose();
      glass.dispose();
      glassInner.dispose();
      fresnelRim.dispose();
      sand.dispose();
      rubyLed.dispose();
      amberCore.dispose();
    },
  };

  return lib;
}

/**
 * 2막 3D 프로스트 글라스 알림 슬랩용 고해상도 캔버스 텍스처.
 * 선명한 한글 라벨·시간 메타·은은한 붉은 LED 반사광·샴페인 미세 테두리를 그린다.
 */
export function createNoticeSlabTexture(label: string, meta: string): THREE.CanvasTexture {
  const w = 720;
  const h = 168;
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const g = cv.getContext('2d')!;

  // 깊은 프로스트 옵시디언 배경 (모바일·데스크톱 모두 높은 텍스트 대비 확보)
  const bg = g.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, 'rgba(18, 18, 28, 0.97)');
  bg.addColorStop(0.55, 'rgba(13, 14, 22, 0.96)');
  bg.addColorStop(1, 'rgba(20, 17, 24, 0.97)');
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);

  // 좌측 루비 LED 주변 절제된 붉은 반사광 (텍스트 첫 글자를 덮지 않도록 반경 제한)
  const redGlow = g.createRadialGradient(46, h / 2, 3, 46, h / 2, 74);
  redGlow.addColorStop(0, 'rgba(255, 69, 58, 0.36)');
  redGlow.addColorStop(0.55, 'rgba(255, 69, 58, 0.08)');
  redGlow.addColorStop(1, 'rgba(255, 69, 58, 0)');
  g.fillStyle = redGlow;
  g.fillRect(0, 0, 140, h);

  // 상단 유리 엣지 미세 하이라이트
  const gloss = g.createLinearGradient(0, 0, 0, h * 0.28);
  gloss.addColorStop(0, 'rgba(255, 244, 224, 0.08)');
  gloss.addColorStop(1, 'rgba(255, 244, 224, 0)');
  g.fillStyle = gloss;
  g.fillRect(0, 0, w, h * 0.28);

  // 샴페인 골드 미세 테두리
  g.strokeStyle = 'rgba(230, 184, 115, 0.42)';
  g.lineWidth = 3.5;
  g.strokeRect(4, 4, w - 8, h - 8);

  // 루비 레드 알림 점
  g.fillStyle = COLORS.ruby;
  g.beginPath();
  g.arc(46, h / 2, 11, 0, Math.PI * 2);
  g.fill();

  // 선명한 고대비 한글 알림 본문 (모바일 축소본에서도 또렷하게 판독 가능)
  g.fillStyle = '#FFFFFF';
  g.font = `700 46px ${FONT_SANS}`;
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  g.fillText(label, 84, h / 2 + 2, w - 208);

  // 우측 메타 시간
  g.fillStyle = 'rgba(247, 220, 168, 0.88)';
  g.font = `600 26px ${FONT_MONO}`;
  g.textAlign = 'right';
  g.fillText(meta, w - 28, h / 2 + 2);

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 3막 흑요석·앰버 3D 무게추 앞면 각인 텍스처.
 */
export function createWeightBlockTexture(title: string, minutes: number): THREE.CanvasTexture {
  const w = 512;
  const h = 160;
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const g = cv.getContext('2d')!;

  // 연마된 옵시디언 & 웜 골드 밴드
  const bg = g.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#1B1A24');
  bg.addColorStop(0.5, '#13131B');
  bg.addColorStop(1, '#0D0E14');
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);

  // 좌측 앰버 인레이 바
  const bar = g.createLinearGradient(0, 0, 0, h);
  bar.addColorStop(0, '#F7DCA8');
  bar.addColorStop(0.5, '#E6B873');
  bar.addColorStop(1, '#9B642A');
  g.fillStyle = bar;
  g.fillRect(0, 0, 18, h);

  // 미세 황동 테두리
  g.strokeStyle = 'rgba(230, 184, 115, 0.42)';
  g.lineWidth = 4;
  g.strokeRect(3, 3, w - 6, h - 6);

  // 제목 각인
  g.fillStyle = '#F6F0E4';
  g.font = `600 44px ${FONT_SANS}`;
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  g.fillText(title, 44, h / 2 + 2, w - 180);

  // 분(min) 각인
  g.fillStyle = '#E6B873';
  g.font = `600 36px ${FONT_MONO}`;
  g.textAlign = 'right';
  g.fillText(`${minutes}분`, w - 34, h / 2 + 2);

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}
