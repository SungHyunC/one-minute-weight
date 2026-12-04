// 2막 3D 뷰 · 실험실 이중벽 붕규산 유리 깔때기 & 황동 레토르트 링 클램프 & 한지 종이 띠 — "흘러야 할 시간이 막혔다."
// 롤드 글라스 립·S자 어깨·비스듬히 커팅된 실험실 주둥이를 갖춘 수공예 이중벽 붕규산 유리 깔때기,
// 우측 브러시드 황동 레토르트 링 클램프·스탠드 로드·널링 나사 노브,
// 미세 곡률·두께·주름 음영이 살아있는 5장의 아카이벌 면지 띠,
// 그리고 막혀 있을 때 유리 내벽에 빈틈없이 수북이 쌓였다가 띠를 빼면 와르르 쏟아지는 하이브리드 3D 모래 볼륨 + 물리 입자.

import * as THREE from 'three';
import { FONT_MONO, GRAIN_R_MAX, GRAIN_R_MIN } from '../core/config';
import { clamp, rand } from '../core/util';
import { GrainSystem, randomGrain } from '../physics/grains';
import { RigidBox, type BoxState } from '../physics/rigidBody';
import { makeSegment, type Segment } from '../physics/segment';
import {
  buildLatheFromPairs,
  createCurvedPaperStripGeometry,
  mergeNormalized,
  placeGeo,
} from './geometryUtils';
import { createPaperStripTexture, type MaterialLibrary } from './materials';
import { createSandInstancedMesh, writeSandInstance } from './sandMesh';
import { drawHudBox } from './act1View';
import type { ActPointerEvent, ActView, DebugContext } from './types';

export interface NoticeDef {
  label: string;
}

export const NOTICES: NoticeDef[] = [
  { label: '안 읽음 14' },
  { label: '추천 영상 0:58' },
  { label: '특가 마감' },
  { label: '새 댓글' },
  { label: '인기 급상승' },
];

const PHYS_W = 540;
const PHYS_H = 500;
const CX = PHYS_W / 2;
const CY = PHYS_H / 2;
const PX_TO_3D = 0.0114;

const TOP_Y = 52;
const TOP_HALF = 202;
const NECK_Y = 382;
const NECK_HALF = 24;
const SPOUT_END_Y = 442;
const SOURCE_Y = 20;

const TILTS = [0.042, -0.052, 0.036, -0.044, 0.048];
const FLOW_WINDOW = 0.5;
const FLOW_BINS = 60;

// 하이브리드 3D 깔때기 모래 볼륨 해상도
const SAND_SEGS = 48;
const SAND_WALL_RINGS = 10;
const SAND_TOP_RINGS = 8;

interface PaperStrip3D {
  def: NoticeDef;
  index: number;
  box: RigidBox;
  group: THREE.Group;
  hitMesh: THREE.Mesh;
  faceMat: THREE.MeshStandardMaterial;
  edgeMat: THREE.MeshStandardMaterial;
  tex: THREE.CanvasTexture;
  hw3: number;
  hh3: number;
  hd3: number;
  zPos: number;
  vz: number;
  rotX: number;
  rotY: number;
  vrx: number;
  vry: number;
  fade: number;
  jx: number;
  jy: number;
  jt: number;
  contacts: number;
}

export class Act2View implements ActView {
  readonly id = 2;
  readonly root = new THREE.Group();
  readonly boundsW = 6.2;
  readonly boundsH = 5.35;
  visible = false;
  reduced = false;

  readonly sys: GrainSystem;
  private readonly mats: MaterialLibrary;
  private readonly rig = new THREE.Group();
  private readonly instanced: THREE.InstancedMesh;
  private readonly cornerVec = new THREE.Vector3();

  // 하이브리드 3D 모래 볼륨 (종이 띠 위에 수북이 막힌 규사층)
  private readonly sandVolGeo: THREE.BufferGeometry;
  private readonly sandVolMesh: THREE.Mesh;
  private smoothTopPy = 115;
  private smoothBotPy = 240;
  private smoothFill = 0;

  private readonly cap: number;
  private readonly prefillCount: number;
  private readonly carryMax: number;
  private readonly strips: PaperStrip3D[] = [];
  private readonly funnelSegs: Segment[] = [];
  private held: PaperStrip3D | null = null;
  private activePointerId = -1;
  private downClient = { x: 0, y: 0 };
  private grabbedAt = 0;

  private emitAcc = 0;
  private readonly emitRate = 92;
  private readonly flowBins = new Uint16Array(FLOW_BINS);
  private flowBin = 0;
  private flowSum = 0;
  private flowRate = 0;
  flowed = 0;

  private carryTarget = 0;
  private carryIn = 0;
  private carryAcc = 0;
  private initialized = false;
  private yaw = 0;
  private pitch = 0.05;
  private corners: number[] = [];

  onChange: ((remaining: number, clearedIndex: number) => void) | null = null;

  constructor(mats: MaterialLibrary, mobile: boolean) {
    this.mats = mats;
    this.cap = mobile ? 920 : 1420;
    this.prefillCount = mobile ? 560 : 900;
    this.carryMax = mobile ? 240 : 400;

    this.sys = new GrainSystem({ capacity: this.cap + this.carryMax + 60, iterations: 3, maxSpeed: 600 });
    this.sys.constraintHook = this.boxConstraint;

    // 깔때기 정적 선분 충돌체 (좌/우 경사면 + 목 수직관)
    const leftSlope = makeSegment(CX - TOP_HALF, TOP_Y, CX - NECK_HALF, NECK_Y, { radius: 2, tag: 'funnelL' });
    const rightSlope = makeSegment(CX + TOP_HALF, TOP_Y, CX + NECK_HALF, NECK_Y, { radius: 2, tag: 'funnelR' });
    const leftSpout = makeSegment(CX - NECK_HALF, NECK_Y, CX - NECK_HALF, SPOUT_END_Y, { radius: 2, tag: 'spoutL' });
    const rightSpout = makeSegment(CX + NECK_HALF, NECK_Y, CX + NECK_HALF, SPOUT_END_Y, { radius: 2, tag: 'spoutR' });
    this.funnelSegs.push(leftSlope, rightSlope, leftSpout, rightSpout);
    this.sys.segments.push(...this.funnelSegs);
    this.sys.configureGrid(-40, -20, PHYS_W + 40, PHYS_H + 60, GRAIN_R_MAX);

    // 우측 스탠드 로드를 포함해 전체 조형물이 슬롯 중앙에 균형 있게 놓이도록 미세 좌측 보정
    this.rig.position.x = -0.14;
    this.root.add(this.rig);

    // 1) 수공예 이중벽 붕규산 유리 깔때기 + 우측 황동 레토르트 링 클램프 & 스탠드 로드
    this.buildLabFunnelAndStand();

    // 2) 하이브리드 3D 모래 볼륨 (유리 내벽 밀착, 막힘/쏟아짐 실시간 동기화)
    const { geo, mesh } = this.createFunnelSandVolume();
    this.sandVolGeo = geo;
    this.sandVolMesh = mesh;
    this.rig.add(mesh);

    // 3) 깔때기 목에 엇갈려 끼어 있는 5장의 곡률 아카이벌 면지 띠
    this.buildPaperStrips();

    // 4) 비발광 천연 건조 규사 InstancedMesh
    this.instanced = createSandInstancedMesh(mats.sand, this.sys.capacity);
    this.rig.add(this.instanced);
  }

  private pxTo3D(px: number): number {
    return (px - CX) * PX_TO_3D;
  }

  private pyTo3D(py: number): number {
    return -(py - CY) * PX_TO_3D;
  }

  private funnelHalfAt(py: number): number {
    if (py <= TOP_Y) return TOP_HALF;
    if (py >= NECK_Y) return NECK_HALF;
    const t = (py - TOP_Y) / (NECK_Y - TOP_Y);
    return TOP_HALF + (NECK_HALF - TOP_HALF) * t;
  }

  /**
   * 수공예 이중벽 붕규산 유리 깔때기 (롤드 글라스 립 · S자 곡선 어깨 · 비스듬한 실험실 주둥이)
   * + 브러시드 황동 레토르트 링 클램프 · 우측 스탠드 로드 · 널링 나사 노브.
   */
  private buildLabFunnelAndStand(): void {
    const yTop = this.pyTo3D(TOP_Y);
    const yNeck = this.pyTo3D(NECK_Y);
    const ySpout = this.pyTo3D(SPOUT_END_Y);
    const rTop = TOP_HALF * PX_TO_3D + 0.065;
    const rNeck = NECK_HALF * PX_TO_3D + 0.048;

    // 1) 외벽 64분할 수공예 유리 프로파일 (주둥이 → 목 보강 비드 → S자 어깨 → 롤드 글라스 립)
    const outerPts: THREE.Vector2[] = [];
    // 하단 주둥이 (미세 테이퍼)
    outerPts.push(new THREE.Vector2(rNeck * 0.94, ySpout));
    outerPts.push(new THREE.Vector2(rNeck * 0.98, ySpout + 0.22));
    outerPts.push(new THREE.Vector2(rNeck * 1.04, yNeck - 0.12));
    // 목 전환부 보강 유리 비드(살짝 굵어졌다 가늘어지는 실험실 목 곡선)
    outerPts.push(new THREE.Vector2(rNeck * 1.16, yNeck - 0.03));
    outerPts.push(new THREE.Vector2(rNeck * 1.14, yNeck + 0.07));

    // 부드러운 S자 곡선 본체 & 어깨
    const coneSteps = 34;
    for (let k = 1; k <= coneSteps; k++) {
      const t = k / coneSteps;
      const y = yNeck + 0.07 + (yTop - (yNeck + 0.07)) * t;
      // 하단 목 필렛(smooth start) + 상단 S자 플레어 어깨
      const sCurve = t < 0.14
        ? Math.pow(t / 0.14, 1.45) * 0.14
        : t > 0.86
          ? 0.86 + (t - 0.86) * (1 + 0.22 * ((t - 0.86) / 0.14))
          : t;
      const r = rNeck * 1.14 + (rTop - rNeck * 1.14) * clamp(sCurve, 0, 1.03);
      outerPts.push(new THREE.Vector2(r, y));
    }

    // 바깥으로 둥글게 말린 실험실 롤드 글라스 립(Rolled Glass Lip)
    const lipCenterR = rTop + 0.055;
    const lipCenterY = yTop + 0.055;
    const lipRad = 0.056;
    for (let a = 0; a <= 10; a++) {
      const ang = -Math.PI * 0.6 + (a / 10) * Math.PI * 1.35;
      outerPts.push(new THREE.Vector2(lipCenterR + Math.cos(ang) * lipRad, lipCenterY + Math.sin(ang) * lipRad));
    }

    const outerGeo = new THREE.LatheGeometry(outerPts, 64);

    // 실험실 유리 주둥이 하단을 28° 비스듬히 커팅(angled bevel-cut tip)
    const bevelCutSpout = (geo: THREE.BufferGeometry) => {
      const pos = geo.getAttribute('position');
      const cutThreshold = ySpout + 0.24;
      for (let i = 0; i < pos.count; i++) {
        const y = pos.getY(i);
        if (y < cutThreshold) {
          const x = pos.getX(i);
          const blend = clamp((cutThreshold - y) / 0.24, 0, 1);
          // 우측 하단이 뾰족하게 내려오는 실험실 경사 컷
          pos.setY(i, y - x * 0.44 * blend);
        }
      }
      pos.needsUpdate = true;
      geo.computeVertexNormals();
    };
    bevelCutSpout(outerGeo);

    // 2) 실제 유리 두께(wall thickness) 내벽 셸
    const wallT = 0.036;
    const innerPts = outerPts.slice(0, outerPts.length - 7).map((p) => new THREE.Vector2(Math.max(0.05, p.x - wallT), p.y));
    const innerGeo = new THREE.LatheGeometry(innerPts, 64);
    bevelCutSpout(innerGeo);

    const glassOuter = new THREE.Mesh(outerGeo, this.mats.glass);
    glassOuter.renderOrder = 3;
    this.rig.add(glassOuter);

    const glassInner = new THREE.Mesh(innerGeo, this.mats.glassInner);
    glassInner.renderOrder = 2;
    this.rig.add(glassInner);

    const glassEdge = new THREE.Mesh(outerGeo, this.mats.glassEdge);
    glassEdge.scale.set(1.003, 1.001, 1.003);
    glassEdge.renderOrder = 4;
    this.rig.add(glassEdge);

    // -------------------------------------------------------------------------
    // 3) 브러시드 황동 레토르트 링 클램프(Retort Ring Clamp) + 우측 스탠드 로드 & 널링 나사 노브
    // -------------------------------------------------------------------------
    const brassParts: THREE.BufferGeometry[] = [];
    const brassDarkParts: THREE.BufferGeometry[] = [];
    const knurlParts: THREE.BufferGeometry[] = [];
    const basaltParts: THREE.BufferGeometry[] = [];

    // 깔때기 하부 허리(yClamp)를 감싸는 정밀 레토르트 링
    const clampPy = 318;
    const clampY = this.pyTo3D(clampPy);
    const clampR = this.funnelHalfAt(clampPy) * PX_TO_3D + 0.135;
    const rodX = rTop + 0.34; // 깔때기 우측 바깥에 단정하게 세워진 황동 스탠드 로드

    // 링 본체 (챔퍼 단면 선반 링 + 상하단 보강 림)
    const ringProfile: ReadonlyArray<readonly [number, number]> = [
      [clampR - 0.03, -0.055],
      [clampR + 0.055, -0.055],
      [clampR + 0.072, -0.035],
      [clampR + 0.072, 0.035],
      [clampR + 0.055, 0.055],
      [clampR - 0.03, 0.055],
    ];
    brassParts.push(placeGeo(buildLatheFromPairs(ringProfile, 64), 0, clampY, 0));
    // 유리 보호용 내부 무광 흑석/코르크 완충 라이너 링
    basaltParts.push(placeGeo(new THREE.TorusGeometry(clampR - 0.025, 0.022, 12, 56), 0, clampY, 0, Math.PI / 2));

    // 링 우측 연결 소켓 + 수평 연장 로드 (깔때기 허리 → 우측 스탠드 로드)
    const armStart = clampR + 0.05;
    const armLen = rodX - armStart;
    brassParts.push(
      placeGeo(new THREE.CylinderGeometry(0.052, 0.062, 0.14, 24), armStart + 0.04, clampY, 0, 0, 0, Math.PI / 2),
      placeGeo(new THREE.CylinderGeometry(0.036, 0.036, armLen, 20), armStart + armLen * 0.5, clampY, 0, 0, 0, Math.PI / 2),
    );
    brassDarkParts.push(
      placeGeo(new THREE.TorusGeometry(0.056, 0.012, 10, 24), armStart + 0.11, clampY, 0, 0, Math.PI / 2),
    );

    // 보스헤드 클램프 블록 (수직 로드와 수평 암을 체결하는 절삭 황동 블록)
    brassDarkParts.push(placeGeo(new THREE.BoxGeometry(0.22, 0.28, 0.2), rodX, clampY, 0));
    brassParts.push(
      placeGeo(new THREE.CylinderGeometry(0.085, 0.085, 0.34, 24), rodX, clampY, 0),
      // 나사 스템 (보스헤드 우측에서 바깥으로 돌출)
      placeGeo(new THREE.CylinderGeometry(0.026, 0.026, 0.22, 16), rodX + 0.16, clampY, 0, 0, 0, Math.PI / 2),
    );
    // 다이아몬드 널링 조임 나사 노브(Thumbscrew)
    knurlParts.push(
      placeGeo(new THREE.CylinderGeometry(0.085, 0.085, 0.09, 32), rodX + 0.26, clampY, 0, 0, 0, Math.PI / 2),
    );
    brassParts.push(
      placeGeo(new THREE.CylinderGeometry(0.068, 0.085, 0.022, 32), rodX + 0.315, clampY, 0, 0, 0, Math.PI / 2),
    );

    // 우측 수직 황동 스탠드 로드 + 상단 선반 피니얼 캡 + 하단 받침 칼라
    const rodBotY = ySpout - 0.18;
    const rodTopY = yTop + 0.22;
    const rodH = rodTopY - rodBotY;
    brassParts.push(
      placeGeo(new THREE.CylinderGeometry(0.044, 0.048, rodH, 24), rodX, rodBotY + rodH * 0.5, 0),
      // 상단 선반 가공 피니얼 캡
      placeGeo(
        buildLatheFromPairs(
          [
            [0.048, 0],
            [0.072, 0.025],
            [0.068, 0.06],
            [0.042, 0.11],
            [0.006, 0.135],
          ],
          28,
        ),
        rodX,
        rodTopY,
        0,
      ),
    );
    // 하단 묵직한 계단형 현무암+황동 베이스 칼라
    brassDarkParts.push(
      placeGeo(new THREE.CylinderGeometry(0.095, 0.13, 0.12, 32), rodX, rodBotY + 0.06, 0),
    );
    basaltParts.push(
      placeGeo(new THREE.CylinderGeometry(0.22, 0.26, 0.1, 36), rodX, rodBotY - 0.04, 0),
    );

    // 깔때기 목 아래 미세한 황동 기준 링 1개 (유리 목에 딱 밀착)
    brassDarkParts.push(placeGeo(new THREE.TorusGeometry(rNeck * 1.17, 0.015, 10, 44), 0, yNeck - 0.03, 0, Math.PI / 2));

    this.rig.add(new THREE.Mesh(mergeNormalized(brassParts), this.mats.brass));
    this.rig.add(new THREE.Mesh(mergeNormalized(brassDarkParts), this.mats.brassDark));
    this.rig.add(new THREE.Mesh(mergeNormalized(knurlParts), this.mats.brassKnurled));
    this.rig.add(new THREE.Mesh(mergeNormalized(basaltParts), this.mats.basaltInlay));
  }

  /**
   * 2막 하이브리드 3D 모래 볼륨: 깔때기 유리 내벽에 밀착되어 종이 띠 위로 수북이 막혀 있다가
   * 띠가 빠지면 가운데 깔때기 와류를 그리며 내려가는 연속 3D 규사 매스.
   */
  private createFunnelSandVolume(): { geo: THREE.BufferGeometry; mesh: THREE.Mesh } {
    const segs = SAND_SEGS;
    // 총 링 수: 하단 중앙(1) + 외벽(SAND_WALL_RINGS+1) + 상단 표면(SAND_TOP_RINGS)
    const totalRings = 1 + (SAND_WALL_RINGS + 1) + SAND_TOP_RINGS;
    const vertCount = totalRings * (segs + 1);
    const positions = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const indices: number[] = [];

    for (let r = 0; r < totalRings; r++) {
      const v = r / (totalRings - 1);
      for (let s = 0; s <= segs; s++) {
        const u = s / segs;
        const idx = r * (segs + 1) + s;
        uvs[idx * 2] = u * 3.0;
        uvs[idx * 2 + 1] = v * 2.5;
      }
    }

    for (let r = 0; r < totalRings - 1; r++) {
      for (let s = 0; s < segs; s++) {
        const a = r * (segs + 1) + s;
        const b = a + 1;
        const c = a + (segs + 1);
        const d = c + 1;
        // 외향 법선(T_r × T_s) 보장: 하단 캡·외벽·상단 표면 모두 바깥을 향함
        indices.push(a, c, b, b, c, d);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);

    const mesh = new THREE.Mesh(geo, this.mats.sandVolume);
    mesh.renderOrder = 1;
    mesh.visible = false;
    return { geo, mesh };
  }

  /** 실시간 물리 입자 분포와 남은 종이 띠 위치에 맞춰 깔때기 내부 3D 모래 볼륨을 변형한다 */
  private updateFunnelSandVolume(frameDt: number): void {
    const n = this.sys.count;
    const Y = this.sys.y;
    const X = this.sys.x;

    // 1) 깔때기 내부(목 위)에 머무는 물리 입자 수와 수직 분포 계산
    let inFunnel = 0;
    let sumY = 0;
    let minY = NECK_Y;
    let maxY = TOP_Y;
    for (let i = 0; i < n; i++) {
      const yi = Y[i];
      if (yi >= TOP_Y - 12 && yi <= NECK_Y - 2 && Math.abs(X[i] - CX) <= this.funnelHalfAt(yi) + 6) {
        inFunnel++;
        sumY += yi;
        if (yi < minY) minY = yi;
        if (yi > maxY) maxY = yi;
      }
    }

    const rem = this.remaining();
    const targetFill = clamp((inFunnel - 14) / Math.max(120, this.prefillCount * 0.55), 0, 1);

    // 가장 위쪽에 끼어 있는 종이 띠 바로 위에 묵직한 3D 규사 모래층이 단단히 받쳐져 쌓이도록 동기화!
    // (띠를 하나씩 빼낼 때마다 모래층이 다음 띠 위로 단계적으로 내려앉고, 마지막 띠가 빠지면 목까지 쏟아짐)
    let highestLodgedY = NECK_Y - 12;
    if (rem > 0) {
      let topStrip = 9999;
      for (const st of this.strips) {
        if (st.box.state === 'lodged' || st.box.state === 'held') {
          if (st.box.y < topStrip) topStrip = st.box.y;
        }
      }
      highestLodgedY = topStrip;
    }

    // 띠가 남아 있으면 최상단 띠 바로 위(highestLodgedY - 14)를 바닥으로, 위쪽은 물리 입자 분포에 맞춰 두텁게 형성
    const targetBotPy = rem > 0
      ? clamp(highestLodgedY - 13, TOP_Y + 46, NECK_Y - 22)
      : clamp(Math.max(maxY, NECK_Y - 4), TOP_Y + 48, NECK_Y);

    const meanY = inFunnel > 0 ? sumY / inFunnel : targetBotPy - 30;
    const targetTopPy = rem > 0
      ? clamp(Math.min(minY + 12, targetBotPy - 42), TOP_Y + 20, targetBotPy - 20)
      : clamp(Math.min(meanY - 24, targetBotPy - 22), TOP_Y + 34, targetBotPy - 16);

    const k = Math.min(1, frameDt * 9.5);
    this.smoothFill += (targetFill - this.smoothFill) * k;
    this.smoothTopPy += (targetTopPy - this.smoothTopPy) * k;
    this.smoothBotPy += (targetBotPy - this.smoothBotPy) * k;

    if (this.smoothFill < 0.03 || this.smoothBotPy - this.smoothTopPy < 12) {
      this.sandVolMesh.visible = false;
      return;
    }
    this.sandVolMesh.visible = true;

    const pos = this.sandVolGeo.getAttribute('position') as THREE.BufferAttribute;
    const arr = pos.array as Float32Array;
    const segs = SAND_SEGS;
    const yBot3 = this.pyTo3D(this.smoothBotPy);
    const yTop3 = this.pyTo3D(this.smoothTopPy);
    const rTopWall = Math.max(0.12, this.funnelHalfAt(this.smoothTopPy) * PX_TO_3D - 0.022);
    const draining = rem === 0;
    // 막혀 있을 때는 중앙이 볼록한 모래 언덕, 모두 빠졌을 때는 가운데가 오목하게 빨려 들어가는 와류 깔때기!
    const centerOffset = draining ? -0.34 * clamp(this.smoothFill, 0.25, 1) : 0.14 * clamp(this.smoothFill, 0.3, 1);

    let ringIdx = 0;
    const writeRing = (radius: number, y3: number, rippleAmp = 0) => {
      for (let s = 0; s <= segs; s++) {
        const a = (s / segs) * Math.PI * 2;
        const idx = ringIdx * (segs + 1) + s;
        const rip = rippleAmp > 0 ? Math.sin(a * 5 + ringIdx * 0.9) * rippleAmp : 0;
        arr[idx * 3] = Math.cos(a) * radius;
        arr[idx * 3 + 1] = y3 + rip;
        arr[idx * 3 + 2] = Math.sin(a) * radius;
      }
      ringIdx++;
    };

    // 1) 바닥 중앙 닫힘
    writeRing(0.01, yBot3);

    // 2) 깔때기 내벽을 따라 올라가는 외벽 링들 (유리 벽과 빈틈없이 밀착)
    for (let kWall = 0; kWall <= SAND_WALL_RINGS; kWall++) {
      const t = kWall / SAND_WALL_RINGS;
      const py = this.smoothBotPy + (this.smoothTopPy - this.smoothBotPy) * t;
      const r = Math.max(0.08, this.funnelHalfAt(py) * PX_TO_3D - 0.024);
      const y3 = this.pyTo3D(py);
      writeRing(r, y3);
    }

    // 3) 상단 규사 표면 (외곽 → 중앙으로 수렴하며 언덕 또는 배수 와류 형성)
    for (let kTop = 1; kTop <= SAND_TOP_RINGS; kTop++) {
      const t = kTop / SAND_TOP_RINGS; // 0(외곽) -> 1(중앙)
      const r = rTopWall * (1 - t);
      const profile = draining
        ? Math.pow(t, 1.55) * centerOffset
        : Math.sin(t * Math.PI * 0.5) * centerOffset;
      const y3 = yTop3 + profile;
      writeRing(Math.max(0.005, r), y3, (1 - t) * 0.007);
    }

    pos.needsUpdate = true;
    this.sandVolGeo.computeVertexNormals();
  }

  private buildPaperStrips(): void {
    // 5장의 곡률 아카이벌 면지/한지 띠를 깔때기 목 내부에 위 → 아래로 엇갈리게 끼워 배치 (초기 누수 0 보장)
    const ys = [132, 172, 212, 252, 292];
    const xOffs = [-9, 10, -8, 9, -5];
    const stripH = 34;

    NOTICES.forEach((def, k) => {
      const y = ys[k];
      const hw = this.funnelHalfAt(y);
      const stripW = clamp(hw * 1.8, 134, 266);
      const x = CX + xOffs[k];
      const box = new RigidBox(x, y, stripW, stripH, TILTS[k], 0.34);

      const tex = createPaperStripTexture(def.label);
      const faceMat = new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.9,
        metalness: 0.0,
        transparent: true,
        opacity: 1,
        envMap: this.mats.envMap,
        envMapIntensity: 0.18,
      });
      const edgeMat = this.mats.paperEdge.clone();
      edgeMat.transparent = true;
      edgeMat.opacity = 1;

      const w3 = stripW * PX_TO_3D;
      const h3 = stripH * PX_TO_3D;
      const d3 = 0.022; // 실제 1.4mm 느낌의 두꺼운 아카이벌 면지 단면
      const archDepth = 0.044;
      const group = new THREE.Group();

      // 미세 곡률 + S-웨이브 + 실제 두께감을 가진 3D 종이 띠 지오메트리
      const bodyGeo = createCurvedPaperStripGeometry(w3, h3, d3, archDepth, k % 2 === 0 ? 0.014 : -0.014, 24);
      const bodyMesh = new THREE.Mesh(bodyGeo, [edgeMat, edgeMat, edgeMat, edgeMat, faceMat, faceMat]);
      bodyMesh.userData.noticeIndex = k;
      bodyMesh.renderOrder = 2;
      group.add(bodyMesh);

      const zPos = 0.24 + (4 - k) * 0.024;
      group.position.set(this.pxTo3D(box.x), this.pyTo3D(box.y), zPos);
      group.rotation.z = -box.angle;
      this.rig.add(group);

      this.strips.push({
        def,
        index: k,
        box,
        group,
        hitMesh: bodyMesh,
        faceMat,
        edgeMat,
        tex,
        hw3: w3 * 0.5 + 0.03,
        hh3: h3 * 0.5 + 0.03,
        hd3: d3 * 0.5 + archDepth + 0.04,
        zPos,
        vz: 0,
        rotX: 0,
        rotY: 0,
        vrx: 0,
        vry: 0,
        fade: 1,
        jx: 0,
        jy: 0,
        jt: 0,
        contacts: 0,
      });
    });
  }

  /** 글꼴 로드 후 종이 띠 텍스처를 고해상도로 재렌더링한다 */
  refreshTextures(): void {
    for (const st of this.strips) {
      const next = createPaperStripTexture(st.def.label);
      st.faceMat.map = next;
      st.faceMat.needsUpdate = true;
      st.tex.dispose();
      st.tex = next;
    }
  }

  prewarm(): void {
    if (this.initialized) return;
    this.initialized = true;
    const n = this.prefillCount;
    for (let k = 0; k < n; k++) {
      const y = TOP_Y + 6 + (k / n) * 22;
      const hw = Math.max(24, this.funnelHalfAt(y) - 36);
      const x = CX + rand(-hw * 0.74, hw * 0.74);
      const g = randomGrain(1, GRAIN_R_MIN, GRAIN_R_MAX);
      this.sys.add(x, y, g.r, g.c);
    }
    for (let s = 0; s < 140; s++) this.sys.step(1 / 120);
    // 사전 정착 중 깔때기 바깥·목 아래 잔류 입자 정리 → 초기 누수 0, 유량 0.0 보장
    for (let i = this.sys.count - 1; i >= 0; i--) {
      const x = this.sys.x[i];
      const y = this.sys.y[i];
      const hw = this.funnelHalfAt(y);
      if (y < TOP_Y - 10 || y > NECK_Y - 8 || Math.abs(x - CX) > hw - 1) {
        this.sys.remove(i);
      }
    }
    this.flowBins.fill(0);
    this.flowSum = 0;
    this.flowRate = 0;
    this.flowed = 0;
    this.smoothFill = 1;
    this.smoothTopPy = 74;
    this.smoothBotPy = 119;
  }

  remaining(): number {
    let n = 0;
    for (const st of this.strips) {
      if (st.box.state === 'lodged' || st.box.state === 'held') n++;
    }
    return n;
  }

  noticeState(index: number): BoxState {
    return this.strips[index]?.box.state ?? 'gone';
  }

  flowPerSecond(): number {
    return this.flowRate;
  }

  setCarry(total: number): void {
    const t = Math.min(this.carryMax, Math.max(0, Math.floor(total)));
    if (t > this.carryTarget) this.carryTarget = t;
  }

  clearAt(index: number): boolean {
    const st = this.strips[index];
    if (!st || st.box.state === 'free' || st.box.state === 'gone') return false;
    this.pullOutStrip(st, index % 2 === 0 ? 1 : -1);
    return true;
  }

  clearOne(): boolean {
    for (const st of this.strips) {
      if (st.box.state === 'lodged' || st.box.state === 'held') {
        this.pullOutStrip(st, st.index % 2 === 0 ? 1 : -1);
        return true;
      }
    }
    return false;
  }

  private pullOutStrip(st: PaperStrip3D, dir: -1 | 1): void {
    if (this.held === st) {
      this.held = null;
      this.activePointerId = -1;
    }
    const b = st.box;
    if (this.reduced) {
      b.state = 'gone';
      st.fade = 0;
      st.group.visible = false;
    } else {
      b.state = 'free';
      b.vx = dir * rand(135, 220);
      b.vy = rand(-75, -20);
      b.w = dir * rand(1.6, 3.2);
      st.vz = rand(-3.6, -2.0);
      st.vrx = rand(-2.2, 2.2);
      st.vry = dir * rand(2.4, 4.2);
    }
    this.sys.wake();
    this.onChange?.(this.remaining(), st.index);
  }

  /** PBD 반복마다 호출되는 종이 띠 OBB 충돌 제약 + 하중 전달 */
  private boxConstraint = (iter: number, dt: number): void => {
    const sys = this.sys;
    const n = sys.count;
    const X = sys.x;
    const Y = sys.y;
    const PX = sys.px;
    const PY = sys.py;
    const R = sys.r;
    const IM = sys.im;

    for (const st of this.strips) {
      const b = st.box;
      if (b.state !== 'lodged' && b.state !== 'held') continue;
      const sealPad = b.state === 'lodged' ? 38 : 0;
      const hw = b.hw + sealPad;
      const hh = b.hh;
      const ex = b.extentX() + sealPad + 4;
      const ey = b.extentY() + 4;
      const bx = b.x;
      const by = b.y;
      const c = b.cos;
      const s = b.sin;

      for (let i = 0; i < n; i++) {
        const dx = X[i] - bx;
        const dy = Y[i] - by;
        if (Math.abs(dx) > ex || Math.abs(dy) > ey) continue;
        const r = R[i];
        const lx = dx * c + dy * s;
        const ly = -dx * s + dy * c;
        const cx = clamp(lx, -hw, hw);
        const cy = clamp(ly, -hh, hh);
        const rx = lx - cx;
        const ry = ly - cy;
        const d2 = rx * rx + ry * ry;
        if (d2 >= r * r) continue;

        let nlx = 0;
        let nly = 0;
        let pen = 0;
        if (d2 > 1e-8) {
          const d = Math.sqrt(d2);
          nlx = rx / d;
          nly = ry / d;
          pen = r - d;
        } else {
          const pxPen = hw - Math.abs(lx);
          const pyPen = hh - Math.abs(ly);
          if (pxPen < pyPen) {
            nlx = lx >= 0 ? 1 : -1;
            pen = pxPen + r;
          } else {
            nly = ly >= 0 ? 1 : -1;
            pen = pyPen + r;
          }
        }

        const wnx = nlx * c - nly * s;
        const wny = nlx * s + nly * c;
        X[i] += wnx * pen;
        Y[i] += wny * pen;

        const vx = X[i] - PX[i];
        const vy = Y[i] - PY[i];
        const vn = vx * wnx + vy * wny;
        const tx = vx - vn * wnx;
        const ty = vy - vn * wny;
        const tl = Math.hypot(tx, ty);
        if (tl > 1e-6) {
          const f = tl < 0.58 * pen ? 1 : Math.min((0.46 * pen) / tl, 1);
          X[i] -= tx * f;
          Y[i] -= ty * f;
        }
        sys.touch[i] = 1;

        if (iter === sys.iterations - 1) {
          const grainMass = 1 / Math.max(0.01, IM[i]);
          const imp = grainMass * (pen / Math.max(1e-4, dt)) * 0.14;
          const jx = -wnx * imp;
          const jy = -wny * imp;
          st.jx += jx;
          st.jy += jy;
          st.jt += (X[i] - bx) * jy - (Y[i] - by) * jx;
          st.contacts++;
        }
      }
    }
  };

  step(dt: number): void {
    if (!this.visible) return;
    if (!this.initialized) this.prewarm();
    if (this.reduced) return;

    // 1) 상단에서 건조 규사 지속 공급 (+ 1막 carry-in 공급)
    if (this.sys.count < this.cap) {
      this.emitAcc += dt * this.emitRate;
      while (this.emitAcc >= 1 && this.sys.count < this.cap) {
        this.emitAcc -= 1;
        const g = randomGrain(1, GRAIN_R_MIN, GRAIN_R_MAX);
        this.sys.add(CX + rand(-34, 34), SOURCE_Y + rand(-4, 4), g.r, g.c, rand(-16, 16), rand(45, 88), dt);
      }
    }
    if (this.carryIn < this.carryTarget && this.sys.count < this.sys.capacity - 4) {
      this.carryAcc += dt * 75;
      while (this.carryAcc >= 1 && this.carryIn < this.carryTarget && this.sys.count < this.sys.capacity - 4) {
        this.carryAcc -= 1;
        this.carryIn++;
        const g = randomGrain(1, GRAIN_R_MIN, GRAIN_R_MAX);
        this.sys.add(CX + rand(-24, 24), SOURCE_Y, g.r, g.c, rand(-14, 14), 78, dt);
      }
    }

    for (const st of this.strips) {
      st.jx = st.jy = st.jt = 0;
      st.contacts = 0;
    }

    this.sys.step(dt);

    for (const st of this.strips) {
      const b = st.box;
      b.loadImpulseX = st.jx;
      b.loadImpulseY = st.jy;
      b.contactCount = st.contacts;
      if (b.state === 'held') {
        b.applyImpulse(st.jx * 0.12, st.jy * 0.12, 0, 0);
        b.step(dt, 920);
      } else if (b.state === 'free') {
        b.step(dt, 620);
        st.zPos += st.vz * dt;
        st.rotX += st.vrx * dt;
        st.rotY += st.vry * dt;
        const localX = this.pxTo3D(b.x);
        const localY = this.pyTo3D(b.y);
        const edgeProx = Math.max(Math.abs(localX) / 2.0, Math.abs(localY) / 1.9);
        let fadeRate = 2.2;
        if (edgeProx > 0.55) {
          const drag = Math.pow(0.08, dt * (edgeProx - 0.45));
          b.vx *= drag;
          b.vy *= drag;
          fadeRate = Math.max(fadeRate, 2.5 + (edgeProx - 0.55) * 9.5);
        }
        st.fade = Math.max(0, st.fade - dt * fadeRate);
        if (st.fade <= 0.008 || b.y > PHYS_H + 120) {
          b.state = 'gone';
          st.fade = 0;
        }
      }
    }

    // 깔때기 목 통과 유량 측정 & 이탈 입자 정리
    let passedStep = 0;
    const allLodged = this.remaining() === NOTICES.length;
    for (let i = this.sys.count - 1; i >= 0; i--) {
      const x = this.sys.x[i];
      const y = this.sys.y[i];
      const r = this.sys.r[i];
      if (y > NECK_Y + 6 && Math.abs(x - CX) <= NECK_HALF + r + 2 && this.sys.aux[i] === 0) {
        this.sys.aux[i] = 1;
        passedStep++;
        this.flowed++;
      }
      const outsideFunnel = allLodged && y > TOP_Y + 8 && Math.abs(x - CX) > this.funnelHalfAt(y) + 8;
      if (outsideFunnel || y > SPOUT_END_Y + 34 || Math.abs(x - CX) > PHYS_W) {
        this.sys.remove(i);
      }
    }
    this.flowSum -= this.flowBins[this.flowBin];
    this.flowBins[this.flowBin] = passedStep;
    this.flowSum += passedStep;
    this.flowBin = (this.flowBin + 1) % FLOW_BINS;
    this.flowRate = this.flowSum / FLOW_WINDOW;
  }

  sync(_elapsed: number, frameDt: number, pointerNdcX: number, pointerNdcY: number): void {
    const targetYaw = this.reduced ? 0 : pointerNdcX * 0.08;
    const targetPitch = this.reduced ? 0.05 : 0.055 + pointerNdcY * 0.04;
    const lerp = Math.min(1, frameDt * 5);
    this.yaw += (targetYaw - this.yaw) * lerp;
    this.pitch += (targetPitch - this.pitch) * lerp;
    this.rig.rotation.set(this.pitch, this.yaw, 0);

    // 1) 하이브리드 3D 모래 볼륨 실시간 동기화
    this.updateFunnelSandVolume(frameDt);

    // 2) 종이 띠 동기화
    for (const st of this.strips) {
      const b = st.box;
      if (b.state === 'gone') {
        st.group.visible = false;
        continue;
      }
      st.group.visible = true;
      st.group.position.set(this.pxTo3D(b.x), this.pyTo3D(b.y), st.zPos);
      st.group.rotation.set(st.rotX, st.rotY, -b.angle);
      const smoothFade = st.fade * st.fade * (3 - 2 * st.fade);
      st.group.scale.setScalar(b.state === 'free' ? 0.86 + 0.14 * smoothFade : 1);
      st.faceMat.opacity = smoothFade;
      st.edgeMat.opacity = smoothFade;
    }

    // 3) 물리 규사 입자 동기화 (낙하·표면·목 통과 알갱이)
    const n = this.sys.count;
    const X = this.sys.x;
    const Y = this.sys.y;
    const R = this.sys.r;
    const C = this.sys.color;
    const ZS = this.sys.zSeed;
    const RS = this.sys.rotSeed;
    const paletteRgb = this.mats.sandPaletteRgb;
    const maxTone = this.mats.sandColors.length - 1;
    const matArr = this.instanced.instanceMatrix.array as Float32Array;
    const colArr = this.instanced.instanceColor!.array as Float32Array;

    for (let i = 0; i < n; i++) {
      const px = X[i];
      const py = Y[i];
      const wx = (px - CX) * PX_TO_3D;
      const wy = -(py - CY) * PX_TO_3D;
      const hw = this.funnelHalfAt(py);
      const dx = px - CX;
      const zAvail = Math.sqrt(Math.max(0, (hw - 4) * (hw - 4) - dx * dx)) * PX_TO_3D * 0.62;
      const wz = ZS[i] * Math.min(zAvail, 0.78);

      const s = R[i] * PX_TO_3D * 1.4;
      const tone = C[i] & 15;
      writeSandInstance(
        matArr,
        colArr,
        i,
        wx,
        wy,
        wz,
        s * 1.06,
        s * 0.94,
        s * 1.04,
        RS[i],
        paletteRgb,
        tone > maxTone ? maxTone : tone,
      );
    }
    this.instanced.count = n;
    this.instanced.instanceMatrix.needsUpdate = true;
    this.instanced.instanceColor!.needsUpdate = true;
  }

  activity(): number {
    if (!this.visible || this.reduced) return 0;
    return clamp(0.08 + this.flowRate / 120 + this.sys.movingCount / 900, 0, 1);
  }

  private findHitStrip(e: ActPointerEvent): PaperStrip3D | null {
    const hitTargets = this.strips.filter((st) => st.box.state === 'lodged').map((st) => st.hitMesh);
    if (hitTargets.length > 0) {
      const hits = e.raycaster.intersectObjects(hitTargets, false);
      if (hits.length > 0) {
        const idx = hits[0].object.userData.noticeIndex as number | undefined;
        if (idx !== undefined && this.strips[idx]?.box.state === 'lodged') {
          return this.strips[idx];
        }
      }
    }
    const px = CX + (e.localX - this.rig.position.x) / PX_TO_3D;
    const py = CY - e.localY / PX_TO_3D;
    const pad = e.pointerType === 'touch' ? 12 : 4;
    for (const st of this.strips) {
      if (st.box.state === 'lodged' && st.box.contains(px, py, pad)) {
        return st;
      }
    }
    return null;
  }

  /** non-passive touchstart에서 실제 종이 띠 위 터치만 스크롤을 막도록 판정한다 */
  hitTestTouch(e: ActPointerEvent): boolean {
    return this.held !== null || this.findHitStrip(e) !== null;
  }

  onPointerDown(e: ActPointerEvent): boolean {
    const hit = this.findHitStrip(e);
    if (!hit) return false;

    if (this.reduced) {
      this.pullOutStrip(hit, hit.index % 2 === 0 ? 1 : -1);
      return true;
    }

    const px = CX + (e.localX - this.rig.position.x) / PX_TO_3D;
    const py = CY - e.localY / PX_TO_3D;
    this.held = hit;
    this.activePointerId = e.pointerId;
    this.downClient = { x: e.clientX, y: e.clientY };
    this.grabbedAt = performance.now();
    hit.box.startDrag(px, py);
    hit.zPos = 0.56;
    this.sys.wake();
    return true;
  }

  onPointerMove(e: ActPointerEvent): void {
    if (!this.held || e.pointerId !== this.activePointerId) return;
    const px = CX + (e.localX - this.rig.position.x) / PX_TO_3D;
    const py = CY - e.localY / PX_TO_3D;
    this.held.box.targetX = px;
    this.held.box.targetY = py;
    this.held.rotY = clamp((px - this.held.box.x) * 0.004, -0.35, 0.35);
    this.sys.wake();
  }

  onPointerUp(e: ActPointerEvent): void {
    if (!this.held || e.pointerId !== this.activePointerId) return;
    const st = this.held;
    const b = st.box;
    this.held = null;
    this.activePointerId = -1;

    const elapsed = performance.now() - this.grabbedAt;
    const moveDist = Math.hypot(e.clientX - this.downClient.x, e.clientY - this.downClient.y);
    const speed = Math.hypot(b.vx, b.vy);
    const pulledOut = Math.hypot(b.x - b.home.x, b.y - b.home.y) > 46;

    if ((elapsed < 280 && moveDist < 18) || speed > 140 || pulledOut) {
      b.vx = clamp(b.vx, -200, 220);
      b.vy = clamp(b.vy, -135, 145);
      if (speed < 200) {
        const dir = b.x < CX ? -1 : 1;
        b.vx = dir * rand(120, 200);
        b.vy = clamp(Math.min(b.vy, -65), -110, -30);
        b.w = dir * rand(1.8, 3.6);
      }
      b.state = 'free';
      st.vz = rand(-4.0, -2.4);
      st.vrx = rand(-2.4, 2.4);
      st.vry = Math.sign(b.vx || 1) * rand(2.2, 4.0);
      this.onChange?.(this.remaining(), st.index);
    } else {
      this.restoreHeld(st);
    }
    this.sys.wake();
  }

  /** 자유 비행 종이 띠가 #stage-2 슬롯 경계를 1px도 넘지 않도록 경계 도달 전 페이드 소멸 */
  enforceSlotBounds(camera: THREE.PerspectiveCamera, width: number, height: number, rect: DOMRect): void {
    let anyFree = false;
    for (const st of this.strips) {
      if (st.box.state === 'free' && st.group.visible) {
        anyFree = true;
        break;
      }
    }
    if (!anyFree) return;

    this.root.updateMatrixWorld(true);
    const v = this.cornerVec;
    const hardPad = 4;
    const fadeBand = Math.min(96, Math.max(64, Math.min(rect.width, rect.height) * 0.24));

    for (const st of this.strips) {
      if (st.box.state !== 'free' || !st.group.visible) continue;
      const mat = st.group.matrixWorld;
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;

      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          for (const sz of [-1, 1]) {
            v.set(sx * st.hw3, sy * st.hh3, sz * st.hd3).applyMatrix4(mat).project(camera);
            const px = (v.x * 0.5 + 0.5) * width;
            const py = (-v.y * 0.5 + 0.5) * height;
            if (px < minX) minX = px;
            if (px > maxX) maxX = px;
            if (py < minY) minY = py;
            if (py > maxY) maxY = py;
          }
        }
      }

      const margin = Math.min(minY - rect.top, minX - rect.left, rect.right - maxX, rect.bottom - maxY);
      if (margin <= hardPad) {
        st.box.state = 'gone';
        st.fade = 0;
        st.faceMat.opacity = 0;
        st.edgeMat.opacity = 0;
        st.group.visible = false;
      } else if (margin < hardPad + fadeBand) {
        const t = clamp((margin - hardPad) / fadeBand, 0, 1);
        const edgeFade = t * t * (3 - 2 * t);
        const curFade = st.fade * st.fade * (3 - 2 * st.fade);
        const eff = Math.min(curFade, edgeFade);
        st.fade = Math.min(st.fade, t);
        st.group.scale.setScalar(0.84 + 0.16 * eff);
        st.faceMat.opacity = eff;
        st.edgeMat.opacity = eff;
      }
    }
  }

  /** pointercancel 시 종이 띠를 삭제하지 않고 제자리로 복귀 */
  onPointerCancel(e: ActPointerEvent): void {
    if (!this.held || e.pointerId !== this.activePointerId) return;
    const st = this.held;
    this.held = null;
    this.activePointerId = -1;
    this.restoreHeld(st);
    this.sys.wake();
  }

  private restoreHeld(st: PaperStrip3D): void {
    st.box.reset();
    st.zPos = 0.24 + (4 - st.index) * 0.024;
    st.rotX = st.rotY = 0;
  }

  onKeyDown(e: KeyboardEvent): void {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      this.clearOne();
    }
  }

  onContextRestored(): void {
    for (const st of this.strips) {
      st.tex.needsUpdate = true;
      st.faceMat.envMap = this.mats.envMap;
      st.faceMat.needsUpdate = true;
      st.edgeMat.envMap = this.mats.envMap;
      st.edgeMat.needsUpdate = true;
    }
    this.instanced.instanceMatrix.needsUpdate = true;
    if (this.instanced.instanceColor) this.instanced.instanceColor.needsUpdate = true;
  }

  drawDebug(dbg: DebugContext): void {
    const { ctx, project, rect, fps } = dbg;
    ctx.save();
    ctx.strokeStyle = 'rgba(128, 99, 68, 0.9)';
    ctx.lineWidth = 1.5;
    for (const seg of this.funnelSegs) {
      const a = project(this.pxTo3D(seg.ax), this.pyTo3D(seg.ay), 0, this.rig);
      const b = project(this.pxTo3D(seg.bx), this.pyTo3D(seg.by), 0, this.rig);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    for (const st of this.strips) {
      const b = st.box;
      if (b.state !== 'lodged' && b.state !== 'held') continue;
      const c = b.corners(this.corners);
      ctx.strokeStyle = b.state === 'held' ? '#8B3E32' : 'rgba(221, 213, 199, 0.85)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      for (let k = 0; k < 4; k++) {
        const p = project(this.pxTo3D(c[k * 2]), this.pyTo3D(c[k * 2 + 1]), st.zPos, this.rig);
        if (k === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      ctx.closePath();
      ctx.stroke();

      if (b.contactCount > 0) {
        const p0 = project(this.pxTo3D(b.x), this.pyTo3D(b.y), st.zPos, this.rig);
        const p1 = project(
          this.pxTo3D(b.x + clamp(b.loadImpulseX * 0.002, -45, 45)),
          this.pyTo3D(b.y + clamp(b.loadImpulseY * 0.002, -45, 45)),
          st.zPos,
          this.rig,
        );
        ctx.strokeStyle = '#C9B99F';
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
      }
    }

    const lines = [
      `ACT 02 · FUNNEL + PAPER STRIP OBB`,
      `FPS: ${fps.toFixed(0)}  GRAINS: ${this.sys.count}  STEP: ${this.sys.lastStepMs.toFixed(2)}ms`,
      `BLOCKED: ${this.remaining()} / 5  FLOW: ${this.flowRate.toFixed(1)} grains/s`,
      `PASSED TOTAL: ${this.flowed}`,
    ];
    drawHudBox(ctx, Math.max(12, rect.left + 8), Math.max(66, rect.bottom - 92), lines);
    ctx.restore();
  }

  reset(): void {
    this.sys.clear();
    this.held = null;
    this.activePointerId = -1;
    this.emitAcc = 0;
    this.flowBins.fill(0);
    this.flowBin = 0;
    this.flowSum = 0;
    this.flowRate = 0;
    this.flowed = 0;
    this.carryTarget = 0;
    this.carryIn = 0;
    this.carryAcc = 0;
    this.strips.forEach((st, k) => {
      st.box.reset();
      st.zPos = 0.24 + (4 - k) * 0.024;
      st.vz = st.rotX = st.rotY = st.vrx = st.vry = 0;
      st.fade = 1;
      st.faceMat.opacity = 1;
      st.edgeMat.opacity = 1;
      st.group.scale.setScalar(1);
      st.group.visible = true;
    });
    this.initialized = false;
    this.prewarm();
    this.onChange?.(this.remaining(), -1);
  }

  dispose(): void {
    this.instanced.geometry.dispose();
    this.sandVolGeo.dispose();
    for (const st of this.strips) {
      st.tex.dispose();
      st.faceMat.dispose();
      st.edgeMat.dispose();
    }
    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj !== this.instanced && obj !== this.sandVolMesh) {
        obj.geometry.dispose();
      }
    });
  }
}

export { FONT_MONO };
