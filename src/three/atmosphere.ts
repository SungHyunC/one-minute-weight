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

  constructor(count: number) {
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
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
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
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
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
