// 절차적 1024px PBR 재질 · 고대비 건축 스튜디오 소프트박스 환경맵(PMREM) · 접촉 그림자 · 정밀 각인 텍스처
// 외부 이미지·HDRI·3D 모델 파일 0개, 발광(emissive) 0, 블룸/후광 0, transmission 0 — 100% 코드 생성.

import * as THREE from 'three';
import { COLORS, FONT_MONO, FONT_SANS, SAND_TONES } from '../core/config';

export interface MaterialLibrary {
  envMap: THREE.Texture;
  brass: THREE.MeshStandardMaterial;
  brassDark: THREE.MeshStandardMaterial;
  brassKnurled: THREE.MeshStandardMaterial;
  walnut: THREE.MeshStandardMaterial;
  basalt: THREE.MeshStandardMaterial;
  basaltInlay: THREE.MeshStandardMaterial;
  glass: THREE.MeshPhysicalMaterial;
  glassInner: THREE.MeshPhysicalMaterial;
  glassEdge: THREE.ShaderMaterial;
  sand: THREE.MeshStandardMaterial;
  sandVolume: THREE.MeshStandardMaterial;
  paperEdge: THREE.MeshStandardMaterial;
  sandColors: THREE.Color[];
  /** 직접 instanceColor Float32Array 기록용 선형 RGB 플랫 배열 */
  sandPaletteRgb: Float32Array;
  /** WebGL 컨텍스트 복구 시 PMREM 환경맵과 모든 CPU 캔버스 텍스처를 새 컨텍스트에 재구축한다 */
  rebuildEnvironment: (renderer: THREE.WebGLRenderer) => THREE.Texture;
  dispose: () => void;
}

/**
 * 소프트박스 창문 패널용 부드러운 가장자리 페더링 캔버스 텍스처 생성.
 * 유리 곡면과 브러시드 황동에 실제 사진 스튜디오 소프트박스 창문 반사선을 만든다.
 */
function createSoftboxPanelTexture(coreHex: string, edgeHex: string): THREE.CanvasTexture {
  const s = 128;
  const cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const g = cv.getContext('2d')!;
  g.fillStyle = edgeHex;
  g.fillRect(0, 0, s, s);

  const grad = g.createLinearGradient(0, 0, s, 0);
  grad.addColorStop(0, edgeHex);
  grad.addColorStop(0.14, coreHex);
  grad.addColorStop(0.86, coreHex);
  grad.addColorStop(1, edgeHex);
  g.fillStyle = grad;
  g.fillRect(0, 0, s, s);

  // 상하 미세 소프트박스 프레임 감쇠
  const vGrad = g.createLinearGradient(0, 0, 0, s);
  vGrad.addColorStop(0, 'rgba(18,16,14,0.85)');
  vGrad.addColorStop(0.1, 'rgba(18,16,14,0)');
  vGrad.addColorStop(0.9, 'rgba(18,16,14,0)');
  vGrad.addColorStop(1, 'rgba(18,16,14,0.85)');
  g.fillStyle = vGrad;
  g.fillRect(0, 0, s, s);

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 고대비 건축 스튜디오 제품 촬영 환경맵 (PMREM).
 * - 왼쪽 위 대형 직사각형 소프트박스 창문 (샴페인 골드 황동 하이라이트 + 유리 창문 반사선)
 * - 반대편 좁은 실버 림 스트립 라이트 (금속·호두나무·유리 우측 실루엣 분리)
 * - 검은 네거티브 필(negative fill) 밴드 (황동이 플라스틱처럼 탁해지지 않고 흑동↔샴페인골드 극명한 대비 형성)
 */
function createStudioEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();
  // 깊은 스튜디오 다크룸 기본값 → 금속과 유리에 고대비 명암 형성
  envScene.background = new THREE.Color('#14120F');

  const softboxTex = createSoftboxPanelTexture('#FFFDF7', '#1C1915');
  const rimTex = createSoftboxPanelTexture('#F5F2EB', '#161411');

  // 1) 왼쪽 위 대형 직사각형 소프트박스 창문 (주 광원 반사)
  const keySoftbox = new THREE.Mesh(
    new THREE.PlaneGeometry(5.6, 12.6),
    new THREE.MeshBasicMaterial({
      map: softboxTex,
      color: new THREE.Color('#FFF8EC').multiplyScalar(3.35),
      side: THREE.DoubleSide,
    }),
  );
  keySoftbox.position.set(-7.4, 5.8, 6.2);
  keySoftbox.lookAt(0, 0, 0);
  envScene.add(keySoftbox);

  // 2) 상단-전면 좁은 건축 채광 스트립 (선반 가공 황동 링과 유리 어깨의 날카로운 2차 하이라이트)
  const accentStrip = new THREE.Mesh(
    new THREE.PlaneGeometry(1.55, 11.2),
    new THREE.MeshBasicMaterial({
      map: softboxTex,
      color: new THREE.Color('#FFFDF5').multiplyScalar(2.45),
      side: THREE.DoubleSide,
    }),
  );
  accentStrip.position.set(-2.4, 7.6, 7.4);
  accentStrip.lookAt(0, 0, 0);
  envScene.add(accentStrip);

  // 3) 우측 반대편 좁은 실버 림 스트립 라이트 (어두운 배경에서도 조형물 외곽을 우아하게 조각)
  const silverRim = new THREE.Mesh(
    new THREE.PlaneGeometry(1.45, 12.8),
    new THREE.MeshBasicMaterial({
      map: rimTex,
      color: new THREE.Color('#F3EFE6').multiplyScalar(2.65),
      side: THREE.DoubleSide,
    }),
  );
  silverRim.position.set(8.4, 2.2, 1.8);
  silverRim.lookAt(0, 0, 0);
  envScene.add(silverRim);

  // 4) 검은 네거티브 필(Negative Fill) 밴드 — 제품 사진 스튜디오의 핵심 기법!
  //    황동 원기둥 정면·측면에 깊은 흑동 음영 띠를 만들어 금속 광택 대비를 극대화
  const negFillMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#040403'), side: THREE.DoubleSide });
  const negRightFront = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 13.0), negFillMat);
  negRightFront.position.set(4.1, -0.4, 6.8);
  negRightFront.lookAt(0, 0, 0);
  envScene.add(negRightFront);

  const negLeftLow = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 11.0), negFillMat);
  negLeftLow.position.set(-8.6, -2.6, 1.4);
  negLeftLow.lookAt(0, 0, 0);
  envScene.add(negLeftLow);

  const negBack = new THREE.Mesh(new THREE.PlaneGeometry(12.0, 9.0), negFillMat);
  negBack.position.set(0, 0.5, -9.2);
  negBack.lookAt(0, 0, 0);
  envScene.add(negBack);

  // 5) 천장 부드러운 스튜디오 디퓨저 (원판 상면과 호두나무 계단의 은은한 광택 계조)
  const overhead = new THREE.Mesh(
    new THREE.PlaneGeometry(8.2, 7.4),
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#EFE7DA').multiplyScalar(1.05), side: THREE.DoubleSide }),
  );
  overhead.position.set(-0.6, 9.8, 1.2);
  overhead.rotation.x = Math.PI / 2;
  envScene.add(overhead);

  // 6) 작업대 하부 따뜻한 석회지 바운스 카드
  const tableBounce = new THREE.Mesh(
    new THREE.CircleGeometry(8.5, 32),
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#968875').multiplyScalar(0.55), side: THREE.DoubleSide }),
  );
  tableBounce.position.set(0, -8.4, 0);
  tableBounce.rotation.x = -Math.PI / 2;
  envScene.add(tableBounce);

  const rt = pmrem.fromScene(envScene, 0.032);
  const envTex = rt.texture;

  envScene.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry.dispose();
      const mat = obj.material as THREE.Material;
      if (mat !== negFillMat) mat.dispose();
    }
  });
  negFillMat.dispose();
  softboxTex.dispose();
  rimTex.dispose();
  pmrem.dispose();
  return envTex;
}

/** 높이장 배열(Float32Array, w×h)에서 탄젠트 공간 노멀맵 CanvasTexture를 고속 생성한다 */
function heightToNormalTexture(
  height: Float32Array,
  w: number,
  h: number,
  strengthX: number,
  strengthY: number,
  repeatX: number,
  repeatY: number,
): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  const d = img.data;
  const wMask = w - 1;
  const hMask = h - 1;

  for (let y = 0; y < h; y++) {
    const ym = ((y - 1) & hMask) * w;
    const y0 = y * w;
    const yp = ((y + 1) & hMask) * w;
    for (let x = 0; x < w; x++) {
      const xm = (x - 1) & wMask;
      const xp = (x + 1) & wMask;
      const dx = (height[y0 + xp] - height[y0 + xm]) * strengthX;
      const dy = (height[yp + x] - height[ym + x]) * strengthY;
      const invLen = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const o = (y0 + x) * 4;
      d[o] = ((-dx * invLen * 0.5 + 0.5) * 255) | 0;
      d[o + 1] = ((-dy * invLen * 0.5 + 0.5) * 255) | 0;
      d[o + 2] = ((invLen * 0.5 + 0.5) * 255) | 0;
      d[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 4;
  return tex;
}

/**
 * 1) 1024px 방향성 브러시드 산화 황동 PBR 텍스처 세트 (Albedo + Roughness + Normal).
 * 원주/수평 선반 가공 결(lathe brush)과 미세 산화 패티나를 표현한다.
 */
function createBrushedBrassPBR(): {
  albedo: THREE.CanvasTexture;
  rough: THREE.CanvasTexture;
  normal: THREE.CanvasTexture;
} {
  const s = 1024;
  const aCv = document.createElement('canvas');
  const rCv = document.createElement('canvas');
  aCv.width = aCv.height = s;
  rCv.width = rCv.height = s;
  const aCtx = aCv.getContext('2d')!;
  const rCtx = rCv.getContext('2d')!;

  const aImg = aCtx.createImageData(s, s);
  const rImg = rCtx.createImageData(s, s);
  const ad = aImg.data;
  const rd = rImg.data;
  const height = new Float32Array(s * s);

  // 고속 결정적 PRNG
  let seed = 0x7a319c53;
  const rnd = () => {
    seed = (Math.imul(seed ^ (seed >>> 15), 0x85ebca6b) + 0x27d4eb2d) >>> 0;
    return seed * 2.3283064365386963e-10;
  };

  // 행별 선반 가공 결 + 저주파 산화 얼룩 LUT
  const rowBase = new Float32Array(s);
  const rowRough = new Float32Array(s);
  for (let y = 0; y < s; y++) {
    const band = Math.sin(y * 0.049) * 0.25 + Math.sin(y * 0.196) * 0.15;
    rowBase[y] = (rnd() - 0.5) * 0.65 + band * 0.3;
    rowRough[y] = 0.24 + rnd() * 0.14 + band * 0.03; // 0.24 ~ 0.38
  }

  // 가로 방향 연속 브러시 결 필터 (IIR 저역통과로 긴 금속 브러시 스트릭 고속 생성)
  const sinX = new Float32Array(s);
  for (let x = 0; x < s; x++) sinX[x] = Math.sin((x / s) * Math.PI * 6);

  for (let y = 0; y < s; y++) {
    const rb = rowBase[y];
    const rr = rowRough[y];
    const patY = Math.cos((y / s) * Math.PI * 4) * 0.5;
    const rowOff = y * s;
    let streak = (rnd() - 0.5) * 0.5;
    for (let x = 0; x < s; x++) {
      streak = streak * 0.94 + (rnd() - 0.5) * 0.28;
      const patina = (sinX[x] * patY) * 0.14;
      const h = rb * 0.55 + streak + patina;
      height[rowOff + x] = h;

      // Albedo: 따뜻한 샴페인 산화 황동 (#B59464 중심, 결에 따라 미세 명암)
      const tint = 1.0 + h * 0.085 - patina * 0.18;
      const o = (rowOff + x) * 4;
      ad[o] = Math.max(0, Math.min(255, (186 * tint) | 0));
      ad[o + 1] = Math.max(0, Math.min(255, (152 * tint) | 0));
      ad[o + 2] = Math.max(0, Math.min(255, (103 * tint) | 0));
      ad[o + 3] = 255;

      // Roughness: 0.22 ~ 0.40 (결이 밝은 부분은 매끈, 패티나는 미세 무광)
      const rv = Math.max(54, Math.min(110, ((rr + streak * 0.06 + patina * 0.08) * 255) | 0));
      rd[o] = rd[o + 1] = rd[o + 2] = rv;
      rd[o + 3] = 255;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  const albedo = new THREE.CanvasTexture(aCv);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.wrapS = albedo.wrapT = THREE.RepeatWrapping;
  albedo.repeat.set(2, 2);
  albedo.anisotropy = 4;

  const rough = new THREE.CanvasTexture(rCv);
  rough.wrapS = rough.wrapT = THREE.RepeatWrapping;
  rough.repeat.set(2, 2);
  rough.anisotropy = 4;

  const normal = heightToNormalTexture(height, s, s, 0.7, 2.2, 2, 2);
  return { albedo, rough, normal };
}

/**
 * 다이아몬드 널링(Knurling) 정밀 금속 가공 텍스처 (노즐 조임 칼라·클램프 노브·모래시계 기둥 마디용).
 */
function createKnurledBrassPBR(): { rough: THREE.CanvasTexture; normal: THREE.CanvasTexture } {
  const s = 512;
  const rCv = document.createElement('canvas');
  rCv.width = rCv.height = s;
  const rCtx = rCv.getContext('2d')!;
  const rImg = rCtx.createImageData(s, s);
  const rd = rImg.data;
  const height = new Float32Array(s * s);

  const freq = 32; // 타일링 가능한 다이아몬드 피라미드 패턴
  for (let y = 0; y < s; y++) {
    const v = (y / s) * freq;
    const rowOff = y * s;
    for (let x = 0; x < s; x++) {
      const u = (x / s) * freq;
      const d1 = Math.abs((((u + v) % 1) + 1) % 1 - 0.5) * 2;
      const d2 = Math.abs((((u - v) % 1) + 1) % 1 - 0.5) * 2;
      // 깎인 다이아몬드 피라미드 + 윗면 미세 평탄화
      const pyr = Math.min(0.86, Math.min(d1, d2) * 1.15);
      height[rowOff + x] = pyr;
      // 골짜기는 어둡고 무광(0.54), 봉우리는 매끈하게 반짝(0.24)
      const rv = ((0.54 - pyr * 0.3) * 255) | 0;
      const o = (rowOff + x) * 4;
      rd[o] = rd[o + 1] = rd[o + 2] = rv;
      rd[o + 3] = 255;
    }
  }
  rCtx.putImageData(rImg, 0, 0);
  const rough = new THREE.CanvasTexture(rCv);
  rough.wrapS = rough.wrapT = THREE.RepeatWrapping;
  rough.repeat.set(3, 1);
  rough.anisotropy = 4;

  const normal = heightToNormalTexture(height, s, s, 4.2, 4.2, 3, 1);
  return { rough, normal };
}

/**
 * 2) 1024px 다크 호두나무(Dark Walnut Wood) PBR 텍스처 세트 (Albedo + Roughness + Normal).
 * 4막 모래시계 3단 원판과 3막 천칭 받침대에 따뜻한 공예품 목재 결을 부여한다.
 */
function createDarkWalnutPBR(): {
  albedo: THREE.CanvasTexture;
  rough: THREE.CanvasTexture;
  normal: THREE.CanvasTexture;
} {
  const s = 1024;
  const aCv = document.createElement('canvas');
  const rCv = document.createElement('canvas');
  aCv.width = aCv.height = s;
  rCv.width = rCv.height = s;
  const aCtx = aCv.getContext('2d')!;
  const rCtx = rCv.getContext('2d')!;
  const aImg = aCtx.createImageData(s, s);
  const rImg = rCtx.createImageData(s, s);
  const ad = aImg.data;
  const rd = rImg.data;
  const height = new Float32Array(s * s);

  let seed = 0x529a8f11;
  const rnd = () => {
    seed = (Math.imul(seed ^ (seed >>> 15), 0x85ebca6b) + 0x27d4eb2d) >>> 0;
    return seed * 2.3283064365386963e-10;
  };

  // 타일 가능한 삼각함수 기반 호두나무 나이테·결 LUT
  const sinU1 = new Float32Array(s);
  const sinU2 = new Float32Array(s);
  const cosU3 = new Float32Array(s);
  for (let i = 0; i < s; i++) {
    const t = (i / s) * Math.PI * 2;
    sinU1[i] = Math.sin(t);
    sinU2[i] = Math.sin(t * 2 + 0.7);
    cosU3[i] = Math.cos(t * 3 - 0.4);
  }

  for (let y = 0; y < s; y++) {
    const ty = (y / s) * Math.PI * 2;
    const warpY = Math.sin(ty) * 0.55 + Math.sin(ty * 2 + 1.3) * 0.25;
    const rowOff = y * s;
    let fiber = 0;
    for (let x = 0; x < s; x++) {
      fiber = fiber * 0.88 + (rnd() - 0.5) * 0.35;
      // 호두나무 나이테 곡선 (길고 자연스러운 다크 월넛 성당결)
      const ringCoord = (y / s) * 18.0 + sinU1[x] * 1.45 + sinU2[x] * 0.65 + warpY * 0.9 + cosU3[x] * 0.22;
      const ringFrac = ringCoord - Math.floor(ringCoord);
      // 춘재(따뜻한 갈색)와 추재(짙은 에스프레소 월넛)의 부드러운 비대칭 전환
      const latewood = Math.pow(Math.sin(ringFrac * Math.PI), 2.4);
      // 목재 미세 도관(open pore)
      const pore = rnd() < 0.018 && latewood < 0.45 ? 1.0 : 0.0;

      const h = (1 - latewood) * 0.35 + fiber * 0.28 - pore * 0.7;
      height[rowOff + x] = h;

      // Albedo: 깊은 다크 호두나무 (#5B3F2B 심재 ↔ #322014 짙은 결)
      const wMix = 0.25 + (1 - latewood) * 0.75 + fiber * 0.14 - pore * 0.28;
      const r = Math.max(24, Math.min(255, (52 + wMix * 56) | 0));
      const g = Math.max(16, Math.min(255, (34 + wMix * 40) | 0));
      const b = Math.max(10, Math.min(255, (22 + wMix * 26) | 0));
      const o = (rowOff + x) * 4;
      ad[o] = r;
      ad[o + 1] = g;
      ad[o + 2] = b;
      ad[o + 3] = 255;

      // Roughness: 세미매트 오일 마감 0.46 ~ 0.64 (도관은 0.74)
      const roughVal = 0.48 + latewood * 0.11 + pore * 0.16 + fiber * 0.03;
      const rv = Math.max(105, Math.min(205, (roughVal * 255) | 0));
      rd[o] = rd[o + 1] = rd[o + 2] = rv;
      rd[o + 3] = 255;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  const albedo = new THREE.CanvasTexture(aCv);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.wrapS = albedo.wrapT = THREE.RepeatWrapping;
  albedo.repeat.set(1.5, 1.5);
  albedo.anisotropy = 4;

  const rough = new THREE.CanvasTexture(rCv);
  rough.wrapS = rough.wrapT = THREE.RepeatWrapping;
  rough.repeat.set(1.5, 1.5);
  rough.anisotropy = 4;

  const normal = heightToNormalTexture(height, s, s, 0.85, 1.9, 1.5, 1.5);
  return { albedo, rough, normal };
}

/**
 * 3) 1024px 연마 현무암/석판(Honed Basalt Stone) PBR 텍스처 세트 (Albedo + Roughness + Normal).
 * 무광 석재 입자, 미세 기공, 0.72~0.88 러프니스 변화.
 */
function createHonedBasaltPBR(): {
  albedo: THREE.CanvasTexture;
  rough: THREE.CanvasTexture;
  normal: THREE.CanvasTexture;
} {
  const s = 1024;
  const aCv = document.createElement('canvas');
  const rCv = document.createElement('canvas');
  aCv.width = aCv.height = s;
  rCv.width = rCv.height = s;
  const aCtx = aCv.getContext('2d')!;
  const rCtx = rCv.getContext('2d')!;
  const aImg = aCtx.createImageData(s, s);
  const rImg = rCtx.createImageData(s, s);
  const ad = aImg.data;
  const rd = rImg.data;
  const height = new Float32Array(s * s);

  let seed = 0x3c6ef372;
  const rnd = () => {
    seed = (Math.imul(seed ^ (seed >>> 15), 0x85ebca6b) + 0x27d4eb2d) >>> 0;
    return seed * 2.3283064365386963e-10;
  };

  // 저주파 석재 구름결 (64×64 격자 보간)
  const gN = 64;
  const coarse = new Float32Array(gN * gN);
  for (let i = 0; i < gN * gN; i++) coarse[i] = rnd();
  const sampleCoarse = (x: number, y: number) => {
    const fx = (x / s) * gN;
    const fy = (y / s) * gN;
    const ix = fx | 0;
    const iy = fy | 0;
    const tx = fx - ix;
    const ty = fy - iy;
    const ix1 = (ix + 1) & (gN - 1);
    const iy1 = (iy + 1) & (gN - 1);
    const a = coarse[iy * gN + ix];
    const b = coarse[iy * gN + ix1];
    const c = coarse[iy1 * gN + ix];
    const d = coarse[iy1 * gN + ix1];
    return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
  };

  for (let y = 0; y < s; y++) {
    const rowOff = y * s;
    for (let x = 0; x < s; x++) {
      const n1 = sampleCoarse(x, y);
      const n2 = sampleCoarse((x * 3) & 1023, (y * 3) & 1023);
      const grain = rnd();
      // 현무암 특유의 미세 기공(vesicle)과 광물 반점
      const pore = grain < 0.016 ? 1.0 : 0.0;
      const mineral = grain > 0.965 ? 1.0 : 0.0;

      const h = n1 * 0.4 + n2 * 0.25 + (grain - 0.5) * 0.35 - pore * 0.95;
      height[rowOff + x] = h;

      // Albedo: 따뜻한 연마 현무암 #302C28 중심 (너무 새까맣게 뭉개지지 않아 챔퍼 모서리가 또렷함)
      const baseLum = 44 + n1 * 12 + n2 * 8 + (grain - 0.5) * 9 - pore * 16 + mineral * 15;
      const o = (rowOff + x) * 4;
      ad[o] = Math.max(18, Math.min(255, (baseLum * 1.05) | 0));
      ad[o + 1] = Math.max(16, Math.min(255, (baseLum * 0.98) | 0));
      ad[o + 2] = Math.max(14, Math.min(255, (baseLum * 0.9) | 0));
      ad[o + 3] = 255;

      // Roughness: 0.72 ~ 0.88 (연마된 현무암)
      const rv = Math.max(178, Math.min(232, ((0.74 + n2 * 0.11 + pore * 0.1 - mineral * 0.06) * 255) | 0));
      rd[o] = rd[o + 1] = rd[o + 2] = rv;
      rd[o + 3] = 255;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  const albedo = new THREE.CanvasTexture(aCv);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.wrapS = albedo.wrapT = THREE.RepeatWrapping;
  albedo.repeat.set(2, 2);
  albedo.anisotropy = 4;

  const rough = new THREE.CanvasTexture(rCv);
  rough.wrapS = rough.wrapT = THREE.RepeatWrapping;
  rough.repeat.set(2, 2);
  rough.anisotropy = 4;

  const normal = heightToNormalTexture(height, s, s, 1.5, 1.5, 2, 2);
  return { albedo, rough, normal };
}

/**
 * 5) 1024px 천연 규사 모래 표면(Fine Silica Sand) PBR 텍스처 세트 (Albedo + Roughness + Normal).
 * 하이브리드 3D 모래 볼륨(1막 변형 지형, 2막 막힌 층, 3막 접시 원뿔, 4막 상부 와류·하부 안식각 원뿔)에 적용.
 * 3가지 톤의 초미세 규사 알갱이 패턴 + micro-grain 노멀 + 무광 러프니스 0.90.
 */
function createFineSilicaSandPBR(): {
  albedo: THREE.CanvasTexture;
  rough: THREE.CanvasTexture;
  normal: THREE.CanvasTexture;
} {
  const s = 1024;
  const aCv = document.createElement('canvas');
  const rCv = document.createElement('canvas');
  aCv.width = aCv.height = s;
  rCv.width = rCv.height = s;
  const aCtx = aCv.getContext('2d')!;
  const rCtx = rCv.getContext('2d')!;
  const aImg = aCtx.createImageData(s, s);
  const rImg = rCtx.createImageData(s, s);
  const ad = aImg.data;
  const rd = rImg.data;
  const height = new Float32Array(s * s);

  let seed = 0x91e10da5;
  const rnd = () => {
    seed = (Math.imul(seed ^ (seed >>> 15), 0x85ebca6b) + 0x27d4eb2d) >>> 0;
    return seed * 2.3283064365386963e-10;
  };

  // 3가지 대표 천연 규사 톤 (밝은 석영, 중간 황토 규사, 어두운 운모/현무암 미립)
  const palette: [number, number, number][] = [
    [212, 198, 174], // #D4C6AE 밝은 석영
    [194, 174, 142], // #C2AE8E 중간 규사
    [168, 141, 106], // #A88D6A 따뜻한 규사 황토
    [136, 111, 82],  // #886F52 깊은 규사
    [98, 81, 62],    // #62513E 미세 운모/현무암 반점
  ];

  // 저주파 모래결(물결·미세 색 변이) 64×64
  const gN = 64;
  const drift = new Float32Array(gN * gN);
  for (let i = 0; i < gN * gN; i++) drift[i] = rnd();
  const sampleDrift = (x: number, y: number) => {
    const fx = (x / s) * gN;
    const fy = (y / s) * gN;
    const ix = fx | 0;
    const iy = fy | 0;
    const tx = fx - ix;
    const ty = fy - iy;
    const ix1 = (ix + 1) & (gN - 1);
    const iy1 = (iy + 1) & (gN - 1);
    return (
      (drift[iy * gN + ix] * (1 - tx) + drift[iy * gN + ix1] * tx) * (1 - ty) +
      (drift[iy1 * gN + ix] * (1 - tx) + drift[iy1 * gN + ix1] * tx) * ty
    );
  };

  // 2×2 미세 알갱이 셀을 채워 안티앨리어싱된 곱고 묵직한 규사 입자감 구현
  const cell = 2;
  for (let cy = 0; cy < s; cy += cell) {
    for (let cx = 0; cx < s; cx += cell) {
      const u = rnd();
      const d = sampleDrift(cx, cy);
      let cIdx = 1;
      if (u < 0.22) cIdx = 0;
      else if (u < 0.56) cIdx = 1;
      else if (u < 0.84) cIdx = 2;
      else if (u < 0.95) cIdx = 3;
      else cIdx = 4;

      const base = palette[cIdx];
      const shade = 0.88 + d * 0.2 + (rnd() - 0.5) * 0.1;
      const cellH = (rnd() - 0.5) * 0.85 + d * 0.35;
      const cellRough = 0.87 + rnd() * 0.08;

      for (let dy = 0; dy < cell; dy++) {
        const y = cy + dy;
        const rowOff = y * s;
        for (let dx = 0; dx < cell; dx++) {
          const x = cx + dx;
          const micro = (rnd() - 0.5) * 0.22;
          height[rowOff + x] = cellH + micro;
          const o = (rowOff + x) * 4;
          const m = shade + micro * 0.14;
          ad[o] = Math.max(0, Math.min(255, (base[0] * m) | 0));
          ad[o + 1] = Math.max(0, Math.min(255, (base[1] * m) | 0));
          ad[o + 2] = Math.max(0, Math.min(255, (base[2] * m) | 0));
          ad[o + 3] = 255;

          const rv = Math.max(212, Math.min(248, ((cellRough + micro * 0.04) * 255) | 0));
          rd[o] = rd[o + 1] = rd[o + 2] = rv;
          rd[o + 3] = 255;
        }
      }
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  const albedo = new THREE.CanvasTexture(aCv);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.wrapS = albedo.wrapT = THREE.RepeatWrapping;
  albedo.repeat.set(3, 3);
  albedo.anisotropy = 4;

  const rough = new THREE.CanvasTexture(rCv);
  rough.wrapS = rough.wrapT = THREE.RepeatWrapping;
  rough.repeat.set(3, 3);
  rough.anisotropy = 4;

  const normal = heightToNormalTexture(height, s, s, 1.85, 1.85, 3, 3);
  return { albedo, rough, normal };
}

/**
 * 4) 이중벽 수공예 붕규산 유리 프레넬 엣지 + 스튜디오 창문 반사 셰이더.
 * - 유리 두께 단면의 은은한 천연 소다유리 녹청 틴트(#C9D6CE)
 * - 왼쪽 위 대형 소프트박스 창문의 길고 우아한 세로 사광 반사선 + 우측 가느다란 실버 림 반사선
 * - transmission: 0, NormalBlending 단일 패스, 블룸/보케/발광 0.
 */
export function createBorosilicateEdgeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uRimTint: { value: new THREE.Color('#C9D6CE') },
      uRimWarm: { value: new THREE.Color('#EFEAE0') },
      uWindowSpec: { value: new THREE.Color('#FFFDF8') },
      uSilverRim: { value: new THREE.Color('#E8ECEA') },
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
      uniform vec3 uRimTint;
      uniform vec3 uRimWarm;
      uniform vec3 uWindowSpec;
      uniform vec3 uSilverRim;
      varying vec3 vNormalWorld;
      varying vec3 vViewDir;
      void main() {
        vec3 n = normalize(vNormalWorld);
        vec3 v = normalize(vViewDir);
        float ndotv = clamp(abs(dot(n, v)), 0.0, 1.0);

        // 이중벽 붕규산 유리 두께감: 칼같은 외곽 프레넬 림 + 은은한 소다유리 녹청 틴트
        float fresnel = pow(1.0 - ndotv, 3.2);
        float razorEdge = smoothstep(0.68, 0.97, 1.0 - ndotv) * 0.48;

        // 1) 좌측 스튜디오 소프트박스 창문 반사 리본 (곡면을 따라 길고 매끄럽게 흐르는 세로 사광)
        vec2 nHoriz = normalize(vec2(n.x, max(0.06, n.z)) + vec2(1e-4));
        vec2 keyWinDir = normalize(vec2(-0.72, 0.69));
        float winAlign = max(0.0, dot(nHoriz, keyWinDir));
        float frontFacing = smoothstep(0.12, 0.58, n.z);
        float vertFade = smoothstep(-0.68, 0.35, n.y);
        float windowRibbon = pow(winAlign, 34.0) * frontFacing * (0.42 + 0.58 * vertFade) * 0.46;

        // 2) 좌측 전면 보조 가는 반사 실선 (수공예 유리 곡률 입체감 강화)
        vec2 subWinDir = normalize(vec2(-0.34, 0.94));
        float subAlign = max(0.0, dot(nHoriz, subWinDir));
        float subRibbon = pow(subAlign, 96.0) * frontFacing * smoothstep(-0.2, 0.65, n.y) * 0.18;

        // 3) 우측 좁은 실버 림 스트립 반사
        vec2 rimDir = normalize(vec2(0.86, 0.51));
        float rimAlign = max(0.0, dot(nHoriz, rimDir));
        float rightSilver = pow(rimAlign, 28.0) * (0.35 + 0.65 * fresnel) * 0.32;

        vec3 keyDir = normalize(vec3(-0.68, 0.62, 0.39));
        float keySide = clamp(dot(n, keyDir) * 0.5 + 0.5, 0.0, 1.0);

        // 외곽 림은 소다유리 녹청(#C9D6CE)과 따뜻한 유리광(#EFEAE0)이 자연스럽게 섞임
        vec3 rimCol = mix(uRimTint, uRimWarm, keySide * 0.58);
        float rimAlpha = (fresnel * 0.34 + razorEdge) * (0.52 + 0.48 * keySide);

        float specSum = windowRibbon + subRibbon + rightSilver;
        float alpha = clamp(rimAlpha + specSum, 0.0, 0.82);
        if (alpha < 0.004) discard;

        vec3 col = mix(rimCol, uWindowSpec, clamp((windowRibbon + subRibbon) * 2.1, 0.0, 1.0));
        col = mix(col, uSilverRim, clamp(rightSilver * 1.6, 0.0, 0.7));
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
 */
export function createContactShadow(
  radiusX: number,
  radiusZ: number,
  opacity = 0.32,
  roundedBox = false,
): { mesh: THREE.Mesh; texture: THREE.CanvasTexture; material: THREE.MeshBasicMaterial } {
  const size = 256;
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const g = cv.getContext('2d')!;
  g.clearRect(0, 0, size, size);

  if (roundedBox) {
    const layers = 16;
    for (let k = 0; k < layers; k++) {
      const t = k / (layers - 1);
      const inset = 16 + t * 44;
      const a = (1 - t) * (1 - t) * 0.15;
      g.fillStyle = `rgba(18, 15, 12, ${a.toFixed(4)})`;
      g.beginPath();
      g.roundRect(inset + 5 * (1 - t), inset + 6 * (1 - t), size - inset * 2, size - inset * 2, 22 * (1 - t * 0.4));
      g.fill();
    }
  } else {
    const grad = g.createRadialGradient(size * 0.53, size * 0.53, size * 0.06, size * 0.51, size * 0.51, size * 0.49);
    grad.addColorStop(0, 'rgba(14, 12, 9, 0.88)');
    grad.addColorStop(0.38, 'rgba(18, 15, 12, 0.52)');
    grad.addColorStop(0.72, 'rgba(22, 19, 15, 0.16)');
    grad.addColorStop(1, 'rgba(22, 19, 15, 0)');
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
  const envMap = createStudioEnvironment(renderer);
  const brassPBR = createBrushedBrassPBR();
  const knurlPBR = createKnurledBrassPBR();
  const walnutPBR = createDarkWalnutPBR();
  const basaltPBR = createHonedBasaltPBR();
  const sandPBR = createFineSilicaSandPBR();

  // 1) 방향성 브러시드 산화 황동 — 진짜 묵직한 선반 가공 금속 질감 (샴페인 골드 하이라이트 ↔ 흑동 음영)
  const brass = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#D4B586'),
    map: brassPBR.albedo,
    metalness: 0.88,
    roughness: 1.0, // roughnessMap이 실제 0.24~0.38 범위 제어
    roughnessMap: brassPBR.rough,
    normalMap: brassPBR.normal,
    normalScale: new THREE.Vector2(0.28, 0.28),
    envMap,
    envMapIntensity: 1.55,
  });

  // 더 깊이 패티나된 어두운 산화 황동 (구조부·받침·음영 칼라)
  const brassDark = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#9C7C52'),
    map: brassPBR.albedo,
    metalness: 0.84,
    roughness: 1.15,
    roughnessMap: brassPBR.rough,
    normalMap: brassPBR.normal,
    normalScale: new THREE.Vector2(0.32, 0.32),
    envMap,
    envMapIntensity: 1.32,
  });

  // 다이아몬드 널링(knurled) 황동 — 노즐 조임 칼라·클램프 나사·모래시계 기둥 마디
  const brassKnurled = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#B89664'),
    metalness: 0.86,
    roughness: 1.0,
    roughnessMap: knurlPBR.rough,
    normalMap: knurlPBR.normal,
    normalScale: new THREE.Vector2(0.75, 0.75),
    envMap,
    envMapIntensity: 1.48,
  });

  // 2) 다크 호두나무(Dark Walnut Wood) — 4막 모래시계 3단 원판 & 3막 천칭 받침대
  const walnut = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#FFFFFF'),
    map: walnutPBR.albedo,
    metalness: 0.02,
    roughness: 1.0, // roughnessMap이 0.48~0.62 세미매트 제어
    roughnessMap: walnutPBR.rough,
    normalMap: walnutPBR.normal,
    normalScale: new THREE.Vector2(0.36, 0.36),
    envMap,
    envMapIntensity: 0.85,
  });

  // 3) 연마 현무암/석판(Honed Basalt Stone) — 1막 표본 트레이 & 3막 분동·받침 인레이
  const basalt = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#FFFFFF'),
    map: basaltPBR.albedo,
    metalness: 0.04,
    roughness: 1.0, // roughnessMap이 0.72~0.88 제어
    roughnessMap: basaltPBR.rough,
    normalMap: basaltPBR.normal,
    normalScale: new THREE.Vector2(0.34, 0.34),
    envMap,
    envMapIntensity: 0.65,
  });

  // 더 깊은 무광 흑석 인레이(모래시계 유리 시트·표본 트레이 바닥 홈)
  const basaltInlay = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#B0ABA4'),
    map: basaltPBR.albedo,
    metalness: 0.02,
    roughness: 1.08,
    roughnessMap: basaltPBR.rough,
    normalMap: basaltPBR.normal,
    normalScale: new THREE.Vector2(0.26, 0.26),
    envMap,
    envMapIntensity: 0.45,
  });

  // 4) 이중벽 수공예 붕규산 유리 (transmission 0 유지! 스튜디오 창문 반사 + 천연 소다유리 녹청 틴트)
  const glass = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#DCE6E0'),
    metalness: 0.04,
    roughness: 0.09,
    transmission: 0,
    clearcoat: 0.0,
    reflectivity: 0.82,
    envMap,
    envMapIntensity: 1.05,
    transparent: true,
    opacity: 0.13,
    depthWrite: false,
  });

  // 이중벽 내벽 셸 (천연 소다유리 두께 녹청 틴트 #C9D6CE)
  const glassInner = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#C9D6CE'),
    metalness: 0.02,
    roughness: 0.08,
    transmission: 0,
    transparent: true,
    opacity: 0.085,
    envMap,
    envMapIntensity: 0.75,
    side: THREE.BackSide,
    depthWrite: false,
  });

  const glassEdge = createBorosilicateEdgeMaterial();

  // 5a) 개별 물리 규사 입자 InstancedMesh 재질 (비발광, 무광 결정)
  const sand = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#FFFFFF'),
    metalness: 0.0,
    roughness: 0.9,
    emissive: new THREE.Color('#000000'),
    emissiveIntensity: 0,
    flatShading: true,
    envMap,
    envMapIntensity: 0.24,
  });

  // 5b) 하이브리드 조각 3D 모래 볼륨 재질 (1024px 초미세 규사 Albedo + Normal + 무광 Roughness)
  const sandVolume = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#FFFFFF'),
    map: sandPBR.albedo,
    metalness: 0.0,
    roughness: 1.0, // roughnessMap이 ~0.90 무광 규사 제어
    roughnessMap: sandPBR.rough,
    normalMap: sandPBR.normal,
    normalScale: new THREE.Vector2(0.58, 0.58),
    emissive: new THREE.Color('#000000'),
    emissiveIntensity: 0,
    envMap,
    envMapIntensity: 0.26,
  });

  // 2막 아카이벌 면지/한지 띠 단면
  const paperEdge = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#C9BFA9'),
    metalness: 0.0,
    roughness: 0.94,
    envMap,
    envMapIntensity: 0.16,
  });

  const sandColors = SAND_TONES.map((hex) => new THREE.Color(hex));
  const sandPaletteRgb = new Float32Array(sandColors.length * 3);
  for (let i = 0; i < sandColors.length; i++) {
    sandPaletteRgb[i * 3] = sandColors[i].r;
    sandPaletteRgb[i * 3 + 1] = sandColors[i].g;
    sandPaletteRgb[i * 3 + 2] = sandColors[i].b;
  }

  const allTex = [
    brassPBR.albedo,
    brassPBR.rough,
    brassPBR.normal,
    knurlPBR.rough,
    knurlPBR.normal,
    walnutPBR.albedo,
    walnutPBR.rough,
    walnutPBR.normal,
    basaltPBR.albedo,
    basaltPBR.rough,
    basaltPBR.normal,
    sandPBR.albedo,
    sandPBR.rough,
    sandPBR.normal,
  ];
  const allEnvMats: THREE.MeshStandardMaterial[] = [
    brass,
    brassDark,
    brassKnurled,
    walnut,
    basalt,
    basaltInlay,
    glass,
    glassInner,
    sand,
    sandVolume,
    paperEdge,
  ];

  const lib: MaterialLibrary = {
    envMap,
    brass,
    brassDark,
    brassKnurled,
    walnut,
    basalt,
    basaltInlay,
    glass,
    glassInner,
    glassEdge,
    sand,
    sandVolume,
    paperEdge,
    sandColors,
    sandPaletteRgb,
    rebuildEnvironment: (nextRenderer: THREE.WebGLRenderer) => {
      const freshEnv = createStudioEnvironment(nextRenderer);
      lib.envMap = freshEnv;
      for (const t of allTex) t.needsUpdate = true;
      for (const m of allEnvMats) {
        m.envMap = freshEnv;
        m.needsUpdate = true;
      }
      return freshEnv;
    },
    dispose: () => {
      lib.envMap.dispose();
      for (const t of allTex) t.dispose();
      for (const m of allEnvMats) m.dispose();
      glassEdge.dispose();
    },
  };

  return lib;
}

/**
 * 1막 표본 트레이 정면 상감용 브러시드 황동 밀리미터 눈금 바 텍스처.
 */
export function createBrassRulerTexture(): THREE.CanvasTexture {
  const w = 1024;
  const h = 96;
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const g = cv.getContext('2d')!;

  // 밝고 선명한 브러시드 샴페인 황동 바탕 (어두운 연마 현무암 트레이 정면에서 또렷한 상감 대비)
  const bg = g.createLinearGradient(0, 0, w, 0);
  bg.addColorStop(0, '#B99862');
  bg.addColorStop(0.28, '#DFC38D');
  bg.addColorStop(0.62, '#C8A770');
  bg.addColorStop(1, '#A98854');
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);

  // 미세 가로 브러시 결
  let seed = 0x18c4a7;
  const rnd = () => {
    seed = (Math.imul(seed ^ (seed >>> 15), 0x85ebca6b) + 0x27d4eb2d) >>> 0;
    return seed * 2.3283064365386963e-10;
  };
  for (let y = 0; y < h; y++) {
    g.fillStyle = rnd() > 0.5 ? 'rgba(255,244,218,0.06)' : 'rgba(42,30,18,0.08)';
    g.fillRect(0, y, w, 1);
  }

  // 음각 테두리 헤어라인
  g.strokeStyle = 'rgba(46, 33, 20, 0.55)';
  g.lineWidth = 2;
  g.strokeRect(4, 4, w - 8, h - 8);

  // 밀리미터·초 단위 각인 눈금 (60분할)
  const padX = 48;
  const span = w - padX * 2;
  const ticks = 60;
  for (let k = 0; k <= ticks; k++) {
    const x = padX + (k / ticks) * span;
    const isMajor = k % 15 === 0;
    const isMid = k % 5 === 0;
    const tickH = isMajor ? 34 : isMid ? 22 : 12;
    g.strokeStyle = isMajor ? 'rgba(30, 22, 14, 0.88)' : 'rgba(38, 28, 18, 0.66)';
    g.lineWidth = isMajor ? 2.5 : isMid ? 1.8 : 1.1;
    g.beginPath();
    g.moveTo(x, 6);
    g.lineTo(x, 6 + tickH);
    g.stroke();

    if (isMajor) {
      g.fillStyle = 'rgba(28, 20, 12, 0.85)';
      g.font = `600 22px ${FONT_MONO}`;
      g.textAlign = 'center';
      g.textBaseline = 'top';
      g.fillText(`${k}`, x, 46);
    }
  }

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 2막 무광 아카이벌 한지/면지 종이 띠 고해상도 캔버스 텍스처 (1024px).
 * 미세 섬유 결 + 자연스러운 종이 접힘/주름 음영 + 먹색 한글 + 산화 적색(#8B3E32) 인장 점.
 */
export function createPaperStripTexture(label: string): THREE.CanvasTexture {
  const w = 1024;
  const h = 216;
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const g = cv.getContext('2d')!;

  // 따뜻한 한지/코튼 페이퍼 바탕 (#DDD5C7)
  g.fillStyle = COLORS.paperStrip;
  g.fillRect(0, 0, w, h);

  // 은은한 종이 곡률·접힘 음영 그라디언트
  const foldGrad = g.createLinearGradient(0, 0, w, 0);
  foldGrad.addColorStop(0, 'rgba(64, 56, 46, 0.12)');
  foldGrad.addColorStop(0.22, 'rgba(255, 250, 240, 0.08)');
  foldGrad.addColorStop(0.49, 'rgba(54, 47, 38, 0.06)');
  foldGrad.addColorStop(0.51, 'rgba(255, 252, 244, 0.11)');
  foldGrad.addColorStop(0.82, 'rgba(255, 250, 240, 0.05)');
  foldGrad.addColorStop(1, 'rgba(58, 50, 41, 0.14)');
  g.fillStyle = foldGrad;
  g.fillRect(0, 0, w, h);

  // 한지/면지 미세 섬유질 결 (결정적 난수)
  let seed = 0x51a7 + label.length * 131;
  const rnd = () => {
    seed = (Math.imul(seed ^ (seed >>> 15), 0x85ebca6b) + 0x27d4eb2d) >>> 0;
    return seed * 2.3283064365386963e-10;
  };
  for (let k = 0; k < 460; k++) {
    const x = rnd() * w;
    const y = rnd() * h;
    const len = 8 + rnd() * 28;
    const ang = (rnd() - 0.5) * 0.45;
    g.save();
    g.translate(x, y);
    g.rotate(ang);
    g.fillStyle = rnd() > 0.48 ? 'rgba(91, 86, 77, 0.065)' : 'rgba(255, 252, 245, 0.11)';
    g.fillRect(0, 0, len, 1.6);
    g.restore();
  }

  // 절제된 이중 아카이벌 罫線 테두리
  g.strokeStyle = 'rgba(91, 86, 77, 0.34)';
  g.lineWidth = 3;
  g.strokeRect(7, 7, w - 14, h - 14);
  g.strokeStyle = 'rgba(91, 86, 77, 0.15)';
  g.lineWidth = 1.5;
  g.strokeRect(16, 16, w - 32, h - 32);

  // 좌측 산화 적색 (#8B3E32) 원형 인장 점 (순수 안료 인주 질감)
  g.fillStyle = COLORS.sealRed;
  g.beginPath();
  g.arc(76, h / 2, 18, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = 'rgba(221, 213, 199, 0.38)';
  g.lineWidth = 2;
  g.beginPath();
  g.arc(76, h / 2, 13, 0, Math.PI * 2);
  g.stroke();

  // 선명한 먹색 (#22211D) 한글 인쇄 라벨
  g.fillStyle = COLORS.ink;
  g.font = `600 66px ${FONT_SANS}`;
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  g.fillText(label, 132, h / 2 + 3, w - 178);

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 3막 선반 가공 실험실 분동(Calibrated Weight) 측면 각인 띠 텍스처.
 * 정면 180° 영역에 활동명과 선명한 분 단위 각인('10분'·'20분'·'30분'·'15분'·'45분')을 배치해
 * 원통/팔각 흑석 분동 둘레에 랩핑했을 때 정면에서 또렷하게 읽히도록 한다.
 */
export function createWeightBlockTexture(title: string, minutes: number): THREE.CanvasTexture {
  const w = 1024;
  const h = 256;
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const g = cv.getContext('2d')!;

  // 연마 흑석 바탕 (#2A2723)
  g.fillStyle = '#2B2824';
  g.fillRect(0, 0, w, h);

  // 미세 현무암 석재 입자
  let seed = 0x9b41 + minutes * 97;
  const rnd = () => {
    seed = (Math.imul(seed ^ (seed >>> 15), 0x85ebca6b) + 0x27d4eb2d) >>> 0;
    return seed * 2.3283064365386963e-10;
  };
  for (let k = 0; k < 520; k++) {
    const x = rnd() * w;
    const y = rnd() * h;
    g.fillStyle = rnd() > 0.5 ? 'rgba(237, 230, 218, 0.045)' : 'rgba(10, 8, 6, 0.16)';
    g.fillRect(x, y, 3, 3);
  }

  // 상·하단 얇은 브러시드 산화 황동 인레이 테두리선
  g.fillStyle = 'rgba(176, 144, 98, 0.72)';
  g.fillRect(0, 12, w, 6);
  g.fillRect(0, h - 18, w, 6);

  // 정면 각인 명판 영역 (원통 둘레 대비 높이 비율을 보정해 정면에서 왜곡 없이 또렷하게 읽히도록 조정)
  const cx = w * 0.5;
  g.strokeStyle = 'rgba(186, 154, 104, 0.52)';
  g.lineWidth = 3;
  g.strokeRect(cx - 148, 28, 296, h - 56);

  // 분 단위 굵은 각인 (중앙 상단, 가로 압축 보정 0.78x)
  g.save();
  g.translate(cx, h * 0.4);
  g.scale(0.76, 1.0);
  g.fillStyle = '#EBD9BA';
  g.font = `600 76px ${FONT_MONO}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(`${minutes}분`, 0, 0);
  g.restore();

  // 활동명 각인 (중앙 하단, 가로 압축 보정 0.78x)
  g.save();
  g.translate(cx, h * 0.74);
  g.scale(0.78, 1.0);
  g.fillStyle = COLORS.chalk;
  g.font = `600 46px ${FONT_SANS}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(title, 0, 0, 320);
  g.restore();

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}
