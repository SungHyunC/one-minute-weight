// 고성능 3D 석영 모래 InstancedMesh 유틸리티
// Object3D.updateMatrix() / Matrix4.compose() / Color 할당 없이
// 사전 계산된 회전 LUT와 Float32Array 직접 쓰기로 CPU 오버헤드와 GC 압박을 최소화한다.

import * as THREE from 'three';

const ROT_LUT_SIZE = 128;
const ROT_LUT_MASK = ROT_LUT_SIZE - 1;

/** 128개의 결정적 3×3 회전 행렬 LUT (열 우선: c0x,c0y,c0z, c1x,c1y,c1z, c2x,c2y,c2z) */
const ROT_LUT = new Float32Array(ROT_LUT_SIZE * 9);

(() => {
  const e = new THREE.Euler();
  const m = new THREE.Matrix4();
  for (let i = 0; i < ROT_LUT_SIZE; i++) {
    const a = (i / ROT_LUT_SIZE) * Math.PI * 2;
    e.set(a, a * 1.37, a * 0.71, 'XYZ');
    m.makeRotationFromEuler(e);
    const te = m.elements;
    const o = i * 9;
    // 열 0
    ROT_LUT[o] = te[0];
    ROT_LUT[o + 1] = te[1];
    ROT_LUT[o + 2] = te[2];
    // 열 1
    ROT_LUT[o + 3] = te[4];
    ROT_LUT[o + 4] = te[5];
    ROT_LUT[o + 5] = te[6];
    // 열 2
    ROT_LUT[o + 6] = te[8];
    ROT_LUT[o + 7] = te[9];
    ROT_LUT[o + 8] = te[10];
  }
})();

/** 저폴리 각면 석영 결정(8면체, 24정점) InstancedMesh 생성 + DynamicDrawUsage 설정 */
export function createSandInstancedMesh(material: THREE.Material, capacity: number): THREE.InstancedMesh {
  const geo = new THREE.OctahedronGeometry(1, 0);
  const mesh = new THREE.InstancedMesh(geo, material, capacity);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.count = 0;
  mesh.frustumCulled = false;

  // instanceColor 버퍼 선할당 + DynamicDrawUsage 설정
  const colors = new Float32Array(capacity * 3);
  const initCol = new THREE.Color('#E6B873');
  for (let i = 0; i < capacity; i++) {
    const o = i * 3;
    colors[o] = initCol.r;
    colors[o + 1] = initCol.g;
    colors[o + 2] = initCol.b;
  }
  const colorAttr = new THREE.InstancedBufferAttribute(colors, 3);
  colorAttr.setUsage(THREE.DynamicDrawUsage);
  mesh.instanceColor = colorAttr;
  return mesh;
}

/**
 * 4×4 TRS 행렬과 RGB 색상을 InstancedMesh의 Float32Array 버퍼에 직접 기록한다.
 * (Object3D / Matrix4 / Quaternion 연산 0회, GC 0회)
 */
export function writeSandInstance(
  matArr: Float32Array,
  colArr: Float32Array,
  index: number,
  wx: number,
  wy: number,
  wz: number,
  sx: number,
  sy: number,
  sz: number,
  rotSeed: number,
  paletteRgb: Float32Array,
  toneIdx: number,
): void {
  const lutO = (((rotSeed * 20.3718327) | 0) & ROT_LUT_MASK) * 9;
  const m = index * 16;

  matArr[m] = ROT_LUT[lutO] * sx;
  matArr[m + 1] = ROT_LUT[lutO + 1] * sx;
  matArr[m + 2] = ROT_LUT[lutO + 2] * sx;
  matArr[m + 3] = 0;

  matArr[m + 4] = ROT_LUT[lutO + 3] * sy;
  matArr[m + 5] = ROT_LUT[lutO + 4] * sy;
  matArr[m + 6] = ROT_LUT[lutO + 5] * sy;
  matArr[m + 7] = 0;

  matArr[m + 8] = ROT_LUT[lutO + 6] * sz;
  matArr[m + 9] = ROT_LUT[lutO + 7] * sz;
  matArr[m + 10] = ROT_LUT[lutO + 8] * sz;
  matArr[m + 11] = 0;

  matArr[m + 12] = wx;
  matArr[m + 13] = wy;
  matArr[m + 14] = wz;
  matArr[m + 15] = 1;

  const c = index * 3;
  const p = toneIdx * 3;
  colArr[c] = paletteRgb[p];
  colArr[c + 1] = paletteRgb[p + 1];
  colArr[c + 2] = paletteRgb[p + 2];
}
