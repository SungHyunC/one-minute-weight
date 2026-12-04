// CAD급 3D 정밀 조형물 지오메트리 빌더 & 드로우콜 최적화 유틸리티
// BufferGeometryUtils.mergeGeometries를 안전하게 감싸 동일 재질 파츠를 단일 드로우콜로 합친다.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * 여러 BufferGeometry를 동일한 속성 스키마(non-indexed, position + normal + uv)로 정규화한 뒤
 * 단일 BufferGeometry로 병합하고 원본 중간 지오메트리를 즉시 해제한다.
 */
export function mergeNormalized(geometries: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const normalized: THREE.BufferGeometry[] = [];
  for (const raw of geometries) {
    const g = raw.index ? raw.toNonIndexed() : raw.clone();
    if (!g.getAttribute('normal')) {
      g.computeVertexNormals();
    }
    const pos = g.getAttribute('position');
    if (!g.getAttribute('uv')) {
      const uvs = new Float32Array(pos.count * 2);
      for (let i = 0; i < pos.count; i++) {
        uvs[i * 2] = pos.getX(i) * 0.5 + 0.5;
        uvs[i * 2 + 1] = pos.getY(i) * 0.5 + 0.5;
      }
      g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    }
    // 여분 속성 제거 (mergeGeometries 스키마 불일치 방지)
    for (const key of Object.keys(g.attributes)) {
      if (key !== 'position' && key !== 'normal' && key !== 'uv') {
        g.deleteAttribute(key);
      }
    }
    normalized.push(g);
    raw.dispose();
  }

  const merged = mergeGeometries(normalized, false);
  for (const g of normalized) g.dispose();
  if (!merged) {
    throw new Error('Failed to merge normalized BufferGeometries');
  }
  return merged;
}

/** 둥근 사각형 THREE.Shape 생성 (시계 반대 방향 외곽) */
export function createRoundedRectShape(width: number, height: number, radius: number): THREE.Shape {
  const s = new THREE.Shape();
  const hw = width * 0.5;
  const hh = height * 0.5;
  const r = Math.min(radius, hw * 0.9, hh * 0.9);
  s.moveTo(-hw + r, -hh);
  s.lineTo(hw - r, -hh);
  s.quadraticCurveTo(hw, -hh, hw, -hh + r);
  s.lineTo(hw, hh - r);
  s.quadraticCurveTo(hw, hh, hw - r, hh);
  s.lineTo(-hw + r, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - r);
  s.lineTo(-hw, -hh + r);
  s.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  return s;
}

/** 둥근 사각형 내부 구멍 THREE.Path 생성 (시계 방향 홀) */
export function createRoundedRectHole(width: number, height: number, radius: number): THREE.Path {
  const p = new THREE.Path();
  const hw = width * 0.5;
  const hh = height * 0.5;
  const r = Math.min(radius, hw * 0.9, hh * 0.9);
  p.moveTo(-hw + r, -hh);
  p.quadraticCurveTo(-hw, -hh, -hw, -hh + r);
  p.lineTo(-hw, hh - r);
  p.quadraticCurveTo(-hw, hh, -hw + r, hh);
  p.lineTo(hw - r, hh);
  p.quadraticCurveTo(hw, hh, hw, hh - r);
  p.lineTo(hw, -hh + r);
  p.quadraticCurveTo(hw, -hh, hw - r, -hh);
  p.lineTo(-hw + r, -hh);
  return p;
}

/** [r, y] 프로파일 쌍으로 고폴리 선반 가공(LatheGeometry) 생성 */
export function buildLatheFromPairs(
  pairs: ReadonlyArray<readonly [number, number]>,
  segments = 64,
): THREE.LatheGeometry {
  const pts = pairs.map(([r, y]) => new THREE.Vector2(Math.max(0.0005, r), y));
  return new THREE.LatheGeometry(pts, segments);
}

/**
 * 지오메트리에 회전·이동 변환을 즉시 적용하고 체이닝을 위해 반환한다.
 */
export function placeGeo<T extends THREE.BufferGeometry>(
  geo: T,
  tx = 0,
  ty = 0,
  tz = 0,
  rx = 0,
  ry = 0,
  rz = 0,
): T {
  if (rx !== 0) geo.rotateX(rx);
  if (ry !== 0) geo.rotateY(ry);
  if (rz !== 0) geo.rotateZ(rz);
  if (tx !== 0 || ty !== 0 || tz !== 0) geo.translate(tx, ty, tz);
  return geo;
}

/**
 * 두 3D 점 사이를 잇는 정밀 원통 막대 BufferGeometry 생성 (mergeGeometries 호환)
 */
export function createRodBetween(
  a: THREE.Vector3,
  b: THREE.Vector3,
  rTop: number,
  rBot: number,
  radialSegs = 12,
): THREE.BufferGeometry {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = Math.max(1e-4, dir.length());
  const geo = new THREE.CylinderGeometry(rTop, rBot, len, radialSegs);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
  const mat = new THREE.Matrix4().compose(mid, q, new THREE.Vector3(1, 1, 1));
  geo.applyMatrix4(mat);
  return geo;
}

/**
 * 2막 아카이벌 종이 띠용 미세 곡률(S-bend/아치) + 실제 종이 두께(1.4mm) 3D 지오메트리.
 * 앞면/뒷면과 4개 테두리 면에 그룹을 분리해 [edgeMat, edgeMat, edgeMat, edgeMat, faceMat, faceMat] 재질 배열과 호환한다.
 */
export function createCurvedPaperStripGeometry(
  width: number,
  height: number,
  thickness: number,
  archDepth = 0.045,
  sWave = 0.018,
  segX = 24,
): THREE.BoxGeometry {
  const geo = new THREE.BoxGeometry(width, height, thickness, segX, 4, 1);
  const pos = geo.getAttribute('position');
  const hw = width * 0.5;
  const hh = height * 0.5;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const u = hw > 0 ? x / hw : 0; // -1..1
    const v = hh > 0 ? y / hh : 0; // -1..1
    // 양끝이 살짝 뒤로 감기고 가운데가 자연스럽게 볼록한 한지/면지 곡률 + 미세한 세로 휨
    const arch = (1 - u * u) * archDepth + Math.sin(u * Math.PI) * sWave;
    const curlV = (1 - v * v) * 0.008;
    // 중앙 쪽에 아주 미세한 종이 접힘/굴곡 느낌
    const ripple = Math.sin(u * Math.PI * 2.2) * 0.0045 * (1 - Math.abs(u) * 0.35);
    pos.setZ(i, z + arch + curlV + ripple);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/**
 * 3막 천칭 저울대(Balance Beam)용 다이아몬드 단면 테이퍼드 조각 황동 빔 지오메트리.
 * 중앙 허브는 두껍고 양끝(±halfLen)으로 갈수록 우아하게 가늘어지며 4면 모따기 능선이 빛을 잡는다.
 */
export function createDiamondBalanceBeam(halfLen: number): THREE.BufferGeometry {
  const segs = 32;
  // 8각형(챔퍼된 다이아몬드) 단면으로 부드러운 금속 하이라이트 엣지 생성
  const profileAngles = [
    0,
    Math.PI * 0.25,
    Math.PI * 0.5,
    Math.PI * 0.75,
    Math.PI,
    Math.PI * 1.25,
    Math.PI * 1.5,
    Math.PI * 1.75,
  ];
  const nProf = profileAngles.length;

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let ix = 0; ix <= segs; ix++) {
    const u = ix / segs; // 0..1
    const x = (u * 2 - 1) * halfLen;
    const ax = Math.abs(u * 2 - 1); // 0 center .. 1 tip

    // 우아한 아포세카리 천칭 빔 프로파일: 중앙은 높고 묵직하며 끝으로 갈수록 우아하게 가늘어짐
    const tCurve = Math.pow(1 - ax, 0.72);
    const halfH = 0.026 + 0.088 * tCurve;
    const halfD = 0.02 + 0.044 * Math.pow(1 - ax, 0.85);
    // 미세한 상향 아치 곡률(실제 정밀 천칭 빔 실루엣)
    const archY = Math.sin((1 - ax) * Math.PI * 0.5) * 0.018;

    for (let ip = 0; ip < nProf; ip++) {
      const a = profileAngles[ip];
      // 다이아몬드 능선 강조: 수직/수평 축은 살짝 뾰족, 대각선은 모따기(0.68)
      const isDiag = ip % 2 === 1;
      const scale = isDiag ? 0.66 : 1.0;
      const py = Math.sin(a) * halfH * scale + archY;
      const pz = Math.cos(a) * halfD * scale;
      positions.push(x, py, pz);
      uvs.push(u * 3.0, ip / nProf);
    }
  }

  for (let ix = 0; ix < segs; ix++) {
    for (let ip = 0; ip < nProf; ip++) {
      const nextP = (ip + 1) % nProf;
      const a = ix * nProf + ip;
      const b = (ix + 1) * nProf + ip;
      const c = (ix + 1) * nProf + nextP;
      const d = ix * nProf + nextP;
      indices.push(a, b, c, a, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}
