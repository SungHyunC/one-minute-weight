// 몽환적 3D 분위기 요소: 골드 더스트 보케(GLSL), 볼류메트릭 빛기둥, 유리 커스틱 바닥, 3D 반짝임 먼지
// 100% 절차적 GLSL 셰이더 및 버퍼 지오메트리 (외부 텍스처/이미지 0개).

import * as THREE from 'three';

/**
 * 화면 전체 깊이감에 느리게 떠다니는 몽환적 3D 골드 더스트 보케 파티클.
 * 스크롤과 마우스 시차에 부드럽게 반응하고, 모션 줄이기 시 정적 은하수처럼 고요히 멈춘다.
 */
export class GoldDustBokeh {
  readonly points: THREE.Points;
  private readonly mat: THREE.ShaderMaterial;
  private readonly totalCount: number;

  constructor(count: number) {
    this.totalCount = count;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(count * 3);
    const seed = new Float32Array(count * 3); // x: phase, y: size, z: warm tint
    const rnd = () => Math.random();

    for (let i = 0; i < count; i++) {
      pos[i * 3] = (rnd() - 0.5) * 28;
      pos[i * 3 + 1] = (rnd() - 0.5) * 18;
      pos[i * 3 + 2] = -10 + rnd() * 14; // 깊이 분산 (-10 .. +4)
      seed[i * 3] = rnd() * Math.PI * 2;
      // 대부분은 아주 작은 금빛 티끌, 소수는 부드러운 보케
      const r = rnd();
      seed[i * 3 + 1] = r > 0.9 ? 15 + rnd() * 14 : 4 + rnd() * 9;
      seed[i * 3 + 2] = rnd();
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 3));

    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 1.5) },
        uScroll: { value: 0 },
        uPointer: { value: new THREE.Vector2(0, 0) },
        uWarmth: { value: 0.5 },
      },
      vertexShader: /* glsl */ `
        attribute vec3 aSeed;
        uniform float uTime;
        uniform float uPixelRatio;
        uniform float uScroll;
        uniform vec2 uPointer;
        varying float vAlpha;
        varying float vTint;
        varying float vBokeh;

        void main() {
          vec3 p = position;
          float phase = aSeed.x;
          float depth = clamp((p.z + 10.0) / 14.0, 0.0, 1.0);

          // 느리고 몽환적인 부유
          p.x += sin(uTime * 0.18 + phase) * 0.42 + uPointer.x * (0.35 + depth * 0.65);
          p.y += cos(uTime * 0.14 + phase * 1.37) * 0.34 - uPointer.y * (0.25 + depth * 0.45);

          // 스크롤 시차 (무한 루프 래핑)
          float parallaxY = uScroll * (0.45 + depth * 0.9);
          p.y = mod(p.y + parallaxY + 9.0, 18.0) - 9.0;

          vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mvPos;

          float dist = max(2.5, -mvPos.z);
          gl_PointSize = aSeed.y * uPixelRatio * (9.5 / dist);

          // 반짝임(twinkle) + 가장자리 부드러운 페이드 (표준 오름차순 smoothstep)
          float twinkle = 0.58 + 0.42 * sin(uTime * (0.6 + aSeed.z * 0.7) + phase * 2.1);
          float edgeY = 1.0 - smoothstep(6.2, 9.0, abs(p.y));
          vAlpha = twinkle * edgeY * (0.12 + depth * 0.2);
          vTint = aSeed.z;
          vBokeh = step(14.5, aSeed.y);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uWarmth;
        varying float vAlpha;
        varying float vTint;
        varying float vBokeh;

        void main() {
          vec2 uv = gl_PointCoord - vec2(0.5);
          float d = length(uv);
          if (d > 0.5) discard;

          // 작은 티끌은 가우시안 광점, 큰 보케는 부드러운 렌즈 디스크 (표준 오름차순 smoothstep)
          float soft = exp(-d * d * 11.5);
          float ring = (1.0 - smoothstep(0.32, 0.5, d)) * (0.45 + 0.55 * smoothstep(0.16, 0.36, d));
          float shape = mix(soft, ring * 0.42, vBokeh);

          vec3 champagne = vec3(0.98, 0.87, 0.66);
          vec3 amber = vec3(0.84, 0.56, 0.27);
          vec3 twilight = vec3(0.68, 0.76, 0.95);
          vec3 col = mix(amber, champagne, vTint);
          col = mix(col, twilight, (1.0 - uWarmth) * 0.22 * (1.0 - vTint));

          gl_FragColor = vec4(col, shape * vAlpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = -10;
  }

  update(time: number, scrollNorm: number, pointerX: number, pointerY: number, warmth: number, dpr: number): void {
    this.mat.uniforms.uTime.value = time;
    this.mat.uniforms.uScroll.value = scrollNorm * 14;
    this.mat.uniforms.uPointer.value.set(pointerX, pointerY);
    this.mat.uniforms.uWarmth.value = warmth;
    this.mat.uniforms.uPixelRatio.value = dpr;
  }

  /** 적응형 품질 보호: 버퍼 재할당 없이 drawRange만 조절해 GPU 부하를 부드럽게 경감 */
  setDensityFactor(factor: number): void {
    const clamped = Math.max(0.25, Math.min(1, factor));
    this.points.geometry.setDrawRange(0, Math.round(this.totalCount * clamped));
  }

  dispose(): void {
    this.points.geometry.dispose();
    this.mat.dispose();
  }
}

/**
 * 상단에서 은은하게 내려오는 촛불/황혼 앰버 볼류메트릭 빛기둥.
 */
export function createLightBeamMesh(
  topRadius: number,
  bottomRadius: number,
  height: number,
  colorHex = '#F5CE8B',
  opacity = 0.1,
): { mesh: THREE.Mesh; material: THREE.ShaderMaterial } {
  const geo = new THREE.CylinderGeometry(topRadius, bottomRadius, height, 64, 1, true);
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uOpacity: { value: opacity },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mv.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        // 위쪽은 부드럽게 밝고 아래쪽으로 자연스럽게 퍼지며 사라짐 (표준 오름차순 smoothstep)
        float vertical = smoothstep(0.0, 0.42, vUv.y) * (1.0 - smoothstep(0.76, 1.0, vUv.y));
        // 부드러운 원통 시선 내적으로 삼각 띠 경계 완전 제거
        float ndotv = clamp(abs(dot(normalize(vNormalView), normalize(vViewPos))), 0.0, 1.0);
        float edge = pow(ndotv, 2.35);
        float shimmer = 0.96 + 0.04 * sin(uTime * 0.65);
        float a = vertical * edge * uOpacity * shimmer;
        gl_FragColor = vec4(uColor, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, material);
  return { mesh, material };
}

/**
 * 4막 모래시계·1막 좌대 아래 흑요석 바닥에 비치는 몽환적 유리 커스틱(caustic) 반사광 원판.
 */
export function createCausticDisc(
  radius: number,
  colorHex = '#EFC27B',
): { mesh: THREE.Mesh; material: THREE.ShaderMaterial } {
  const geo = new THREE.PlaneGeometry(radius * 2, radius * 2);
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uTime: { value: 0 },
      uIntensity: { value: 0.42 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uTime;
      uniform float uIntensity;
      varying vec2 vUv;
      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.0) discard;

        float angle = atan(p.y, p.x);
        // 유리 굴절 링 커스틱 패턴
        float ring1 = exp(-pow((r - 0.52) * 5.2, 2.0));
        float ring2 = exp(-pow((r - 0.24) * 5.8, 2.0)) * 0.65;
        float core = exp(-r * r * 5.0) * 0.55;
        float wave = 0.76 + 0.24 * sin(angle * 3.0 + uTime * 0.6) * cos(r * 9.0 - uTime * 0.45);
        float caustic = (ring1 * wave + ring2 + core) * (1.0 - smoothstep(0.3, 1.0, r));

        gl_FragColor = vec4(uColor * (1.0 + ring1 * 0.4), caustic * uIntensity);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, material);
  mesh.rotation.x = -Math.PI / 2;
  return { mesh, material };
}

/**
 * 1막(모래 쓸기) · 2막(알림 치우기)에서 피어오르는 3D 금빛 미세 먼지 반짝임 레이어.
 */
export class SparkleDust3D {
  readonly points: THREE.Points;
  private readonly capacity: number;
  private count = 0;
  private readonly pos: Float32Array;
  private readonly vel: Float32Array;
  private readonly life: Float32Array;
  private readonly maxLife: Float32Array;
  private readonly size: Float32Array;
  private readonly alpha: Float32Array;
  private readonly posAttr: THREE.BufferAttribute;
  private readonly sizeAttr: THREE.BufferAttribute;
  private readonly alphaAttr: THREE.BufferAttribute;
  private readonly mat: THREE.ShaderMaterial;

  constructor(capacity = 260) {
    this.capacity = capacity;
    this.pos = new Float32Array(capacity * 3);
    this.vel = new Float32Array(capacity * 3);
    this.life = new Float32Array(capacity);
    this.maxLife = new Float32Array(capacity);
    this.size = new Float32Array(capacity);
    this.alpha = new Float32Array(capacity);

    const geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.pos, 3);
    this.sizeAttr = new THREE.BufferAttribute(this.size, 1);
    this.alphaAttr = new THREE.BufferAttribute(this.alpha, 1);
    geo.setAttribute('position', this.posAttr);
    geo.setAttribute('aSize', this.sizeAttr);
    geo.setAttribute('aAlpha', this.alphaAttr);
    geo.setDrawRange(0, 0);

    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color('#FBE3B5') },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 1.5) },
      },
      vertexShader: /* glsl */ `
        attribute float aSize;
        attribute float aAlpha;
        uniform float uPixelRatio;
        varying float vAlpha;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = aSize * uPixelRatio * (10.0 / max(2.0, -mv.z));
          vAlpha = aAlpha;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        varying float vAlpha;
        void main() {
          vec2 uv = gl_PointCoord - 0.5;
          float d = length(uv);
          if (d > 0.5) discard;
          float glow = exp(-d * d * 14.0);
          gl_FragColor = vec4(uColor * 1.25, glow * vAlpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
  }

  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, count = 1): void {
    for (let k = 0; k < count; k++) {
      if (this.count >= this.capacity) {
        // 가장 오래된 입자 교체
        const idx = Math.floor(Math.random() * this.capacity);
        this.write(idx, x, y, z, vx, vy, vz);
      } else {
        this.write(this.count++, x, y, z, vx, vy, vz);
      }
    }
  }

  private write(i: number, x: number, y: number, z: number, vx: number, vy: number, vz: number): void {
    this.pos[i * 3] = x + (Math.random() - 0.5) * 0.14;
    this.pos[i * 3 + 1] = y + (Math.random() - 0.5) * 0.14;
    this.pos[i * 3 + 2] = z + (Math.random() - 0.5) * 0.25;
    this.vel[i * 3] = vx + (Math.random() - 0.5) * 0.9;
    this.vel[i * 3 + 1] = vy + (Math.random() * 0.75 + 0.15);
    this.vel[i * 3 + 2] = vz + (Math.random() - 0.5) * 0.7;
    this.life[i] = 0;
    this.maxLife[i] = 0.7 + Math.random() * 1.1;
    this.size[i] = 4.5 + Math.random() * 7.5;
    this.alpha[i] = 0.85;
  }

  step(dt: number): void {
    let i = 0;
    while (i < this.count) {
      this.life[i] += dt;
      if (this.life[i] >= this.maxLife[i]) {
        const last = --this.count;
        if (i !== last) {
          this.pos[i * 3] = this.pos[last * 3];
          this.pos[i * 3 + 1] = this.pos[last * 3 + 1];
          this.pos[i * 3 + 2] = this.pos[last * 3 + 2];
          this.vel[i * 3] = this.vel[last * 3];
          this.vel[i * 3 + 1] = this.vel[last * 3 + 1];
          this.vel[i * 3 + 2] = this.vel[last * 3 + 2];
          this.life[i] = this.life[last];
          this.maxLife[i] = this.maxLife[last];
          this.size[i] = this.size[last];
          this.alpha[i] = this.alpha[last];
        }
        continue;
      }
      const damp = Math.pow(0.24, dt);
      this.vel[i * 3] *= damp;
      this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * damp + 0.18 * dt; // 미세하게 부유
      this.vel[i * 3 + 2] *= damp;

      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;

      const t = this.life[i] / this.maxLife[i];
      this.alpha[i] = Math.sin(Math.min(1, t * 4) * (Math.PI / 2)) * (1 - t) * 0.85;
      i++;
    }
    this.posAttr.needsUpdate = true;
    this.sizeAttr.needsUpdate = true;
    this.alphaAttr.needsUpdate = true;
    this.points.geometry.setDrawRange(0, this.count);
  }

  clear(): void {
    this.count = 0;
    this.points.geometry.setDrawRange(0, 0);
  }

  dispose(): void {
    this.points.geometry.dispose();
    this.mat.dispose();
  }
}

/**
 * 대성당 천문 바닥 링 (Observatory Horizon Rings) — 단일 드로우콜(1 Mesh).
 * 거대한 동심원 황동 천문 눈금과 60초 방사형 눈금이 어둠의 수평선 너머로 아득히 사라지며
 * 작은 탁상 소품이 아닌 거대한 시간의 대성당 공간감을 부여한다.
 */
export class ObservatoryFloor {
  readonly mesh: THREE.Mesh;
  private readonly mat: THREE.ShaderMaterial;

  constructor() {
    const geo = new THREE.PlaneGeometry(64, 64, 1, 1);
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uScroll: { value: 0 },
        uColor: { value: new THREE.Color('#E6B873') },
        uCool: { value: new THREE.Color('#7C96C9') },
        uIntensity: { value: 1.0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vWorldXZ;
        varying float vDist;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldXZ = wp.xz;
          vDist = length(wp.xz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uScroll;
        uniform vec3 uColor;
        uniform vec3 uCool;
        uniform float uIntensity;
        varying vec2 vWorldXZ;
        varying float vDist;

        void main() {
          // 중심에서 바깥으로 퍼지는 거대한 천문 동심원 (60초의 궤도 느낌)
          vec2 p = vWorldXZ - vec2(1.4, -3.5);
          float r = length(p);
          float angle = atan(p.y, p.x);

          // 부드러운 지평선 감쇠
          float horizonFade = smoothstep(2.2, 6.5, r) * (1.0 - smoothstep(14.0, 29.0, r));
          if (horizonFade < 0.002) discard;

          // 동심 황동 링 (안쪽은 선명, 멀어질수록 넓어지며 안개 속으로 용해)
          float spacing = 3.2;
          float phase = fract((r - uScroll * 1.4) / spacing);
          float ringDist = min(phase, 1.0 - phase);
          float lineW = mix(0.011, 0.026, clamp(r / 24.0, 0.0, 1.0));
          float ring = 1.0 - smoothstep(0.0, lineW, ringDist);

          // 보조 미세 링
          float subPhase = fract((r - uScroll * 1.4) / (spacing * 0.5));
          float subDist = min(subPhase, 1.0 - subPhase);
          float subRing = (1.0 - smoothstep(0.0, lineW * 0.7, subDist)) * 0.28;

          // 60분/12시 방사형 천문 눈금 (아주 은은하게)
          float slowRot = angle + uTime * 0.018;
          float sector12 = abs(fract(slowRot * (12.0 / 6.2831853)) - 0.5);
          float radialMajor = (1.0 - smoothstep(0.0, 0.014, sector12)) * 0.34;
          float sector60 = abs(fract(slowRot * (60.0 / 6.2831853)) - 0.5);
          float radialMinor = (1.0 - smoothstep(0.0, 0.028, sector60)) * 0.12 * smoothstep(5.0, 11.0, r);

          // 궤도를 따라 느리게 스치는 미세한 빛 결
          float sweep = 0.68 + 0.32 * sin(angle * 2.0 - uTime * 0.25 + r * 0.22);

          float mask = (ring + subRing + radialMajor * (0.45 + ring * 0.55) + radialMinor * ring) * horizonFade * sweep;
          vec3 col = mix(uColor, uCool, smoothstep(10.0, 25.0, r) * 0.35);
          float alpha = clamp(mask * 0.22 * uIntensity, 0.0, 0.36);
          if (alpha < 0.002) discard;
          gl_FragColor = vec4(col, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });

    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.position.set(0, -4.45, -3.5);
    this.mesh.renderOrder = -15;
    this.mesh.frustumCulled = false;
  }

  update(time: number, scrollNorm: number, intensity = 1.0): void {
    this.mat.uniforms.uTime.value = time;
    this.mat.uniforms.uScroll.value = scrollNorm;
    this.mat.uniforms.uIntensity.value = intensity;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mat.dispose();
  }
}

/**
 * 대성당 사선 볼류메트릭 신의 빛줄기 (Cathedral God-Ray Light Shafts) — 단일 드로우콜(1 Mesh).
 * 3개의 거대한 사선 빛 리본을 하나의 BufferGeometry로 병합해 GPU 오버헤드 거의 0으로
 * 깊은 공간감과 경외감을 만든다.
 */
export class CathedralLightShafts {
  readonly mesh: THREE.Mesh;
  private readonly mat: THREE.ShaderMaterial;

  constructor() {
    const shafts = [
      { cx: 1.6, cy: 1.4, cz: -7.5, w: 6.8, h: 24.0, tilt: -0.26, phase: 0.0, weight: 1.0 },
      { cx: 5.4, cy: 1.0, cz: -9.8, w: 8.6, h: 26.0, tilt: -0.22, phase: 2.1, weight: 0.72 },
      { cx: -3.2, cy: 1.8, cz: -11.2, w: 7.4, h: 25.0, tilt: -0.3, phase: 4.3, weight: 0.55 },
    ];

    const positions = new Float32Array(shafts.length * 4 * 3);
    const uvs = new Float32Array(shafts.length * 4 * 2);
    const seeds = new Float32Array(shafts.length * 4 * 2);
    const indices: number[] = [];

    shafts.forEach((s, idx) => {
      const cos = Math.cos(s.tilt);
      const sin = Math.sin(s.tilt);
      const hw = s.w * 0.5;
      const hh = s.h * 0.5;
      const corners = [
        [-hw, -hh, 0, 0],
        [hw, -hh, 1, 0],
        [hw, hh, 1, 1],
        [-hw, hh, 0, 1],
      ];
      const baseV = idx * 4;
      for (let c = 0; c < 4; c++) {
        const lx = corners[c][0];
        const ly = corners[c][1];
        const rx = lx * cos - ly * sin + s.cx;
        const ry = lx * sin + ly * cos + s.cy;
        const vi = (baseV + c) * 3;
        positions[vi] = rx;
        positions[vi + 1] = ry;
        positions[vi + 2] = s.cz;

        const ui = (baseV + c) * 2;
        uvs[ui] = corners[c][2];
        uvs[ui + 1] = corners[c][3];
        seeds[ui] = s.phase;
        seeds[ui + 1] = s.weight;
      }
      indices.push(baseV, baseV + 1, baseV + 2, baseV, baseV + 2, baseV + 3);
    });

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 2));
    geo.setIndex(indices);

    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uColorWarm: { value: new THREE.Color('#F5CE86') },
        uColorCool: { value: new THREE.Color('#8BA7DC') },
        uOpacity: { value: 0.068 },
      },
      vertexShader: /* glsl */ `
        attribute vec2 aSeed;
        varying vec2 vUv;
        varying vec2 vSeed;
        void main() {
          vUv = uv;
          vSeed = aSeed;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uColorWarm;
        uniform vec3 uColorCool;
        uniform float uOpacity;
        varying vec2 vUv;
        varying vec2 vSeed;
        void main() {
          float dx = (vUv.x - 0.5) * 2.0;
          float across = exp(-dx * dx * 4.6) * (1.0 - smoothstep(0.62, 1.0, abs(dx)));
          float vertical = smoothstep(0.0, 0.55, vUv.y) * (1.0 - smoothstep(0.86, 1.0, vUv.y));
          float streak = 0.78 + 0.22 * sin(vUv.x * 16.0 + vSeed.x + uTime * 0.16);
          float breath = 0.9 + 0.1 * sin(uTime * 0.42 + vSeed.x);
          vec3 col = mix(uColorCool, uColorWarm, smoothstep(0.15, 0.85, vUv.y) * 0.85 + 0.15);
          float alpha = across * vertical * streak * breath * vSeed.y * uOpacity;
          if (alpha < 0.001) discard;
          gl_FragColor = vec4(col, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });

    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.renderOrder = -14;
    this.mesh.frustumCulled = false;
  }

  update(time: number, pointerX: number, boost = 1.0): void {
    this.mat.uniforms.uTime.value = time;
    this.mat.uniforms.uOpacity.value = 0.068 * boost;
    this.mesh.position.x = -pointerX * 0.45;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mat.dispose();
  }
}

/**
 * 2막 슬랩 제거 충격파 / 4막 1,200알 완주 황금 빛 파동용 초경량 단일 쿼드 셰이더 링.
 */
export function createPulseRing(
  maxRadius: number,
  colorHex = '#F7DCA8',
): { mesh: THREE.Mesh; material: THREE.ShaderMaterial } {
  const geo = new THREE.PlaneGeometry(maxRadius * 2, maxRadius * 2);
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uProgress: { value: 1.0 },
      uIntensity: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uProgress;
      uniform float uIntensity;
      varying vec2 vUv;
      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.0 || uIntensity <= 0.001) discard;
        float targetR = mix(0.18, 0.95, uProgress);
        float width = mix(0.055, 0.095, uProgress);
        float ring = exp(-pow((r - targetR) / width, 2.0));
        float innerHalo = exp(-pow((r - targetR * 0.82) / (width * 1.6), 2.0)) * 0.22;
        float fade = (1.0 - smoothstep(0.42, 1.0, uProgress)) * (1.0 - smoothstep(0.84, 1.0, r));
        float a = (ring + innerHalo) * fade * uIntensity;
        if (a < 0.002) discard;
        gl_FragColor = vec4(uColor * 1.12, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, material);
  mesh.visible = false;
  return { mesh, material };
}
