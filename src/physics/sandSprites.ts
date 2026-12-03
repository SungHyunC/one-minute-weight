// 고운 규사 스프라이트 아틀라스
// ------------------------------------------------------------
// 프레임마다 수천 개의 ctx.arc() 경로를 만드는 대신, 알갱이 모양을 오프스크린 캔버스에
// 한 번만 그려 두고 drawImage 로 찍는다 (60fps 유지).
// 10톤(밝은 석영 → 베이지 → 따뜻한 규사 → 호박색 → 어두운 운모) × 4변형:
//   변형 0~2: 살짝 각진 불규칙 윤곽 + 왼쪽 위 빛 / 오른쪽 아래 그늘 + 아래쪽 미세 접촉 그림자
//   변형 3  : 밝은 톤은 석영 반짝임(작은 흰 하이라이트, 드물게 쓰임), 어두운 톤은 4번째 윤곽
// 알갱이 색 코드(1바이트) = 톤(하위 4비트) | 변형 << 4.
// 모든 그림은 코드로 생성한다 (외부 이미지 없음).

import { SAND_TONES, SAND_WEIGHTS } from '../core/config';
import { TAU } from '../core/util';

export const SPRITE_VARIANTS = 4;
export const SPARKLE_VARIANT = 3;
/** 이 톤까지(밝은 쪽)만 석영 반짝임 변형을 쓴다 */
export const SPARKLE_MAX_TONE = 5;
/** 운모(납작한 판 모양)로 그리는 어두운 톤의 시작 */
const MICA_TONE = 8;

export interface SandAtlas {
  canvas: HTMLCanvasElement;
  /** 아틀라스 한 칸의 크기 (px) */
  cell: number;
  /** 반지름 r 인 알갱이 → 한 변 2·r·k 인 정사각형으로 찍는다 (불규칙 윤곽이 물리 반지름을 살짝 넘도록 1.1배 → 더미 사이 빈틈이 줄어 실제 모래처럼 촘촘) */
  k: number;
}

const atlases = new Map<number, SandAtlas>();
let unavailable = false;

/** 재현 가능한 의사 난수 (아틀라스 모양이 새로고침마다 같도록) */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 현재 캔버스 배율(devicePixelRatio · 변환)에 맞는 아틀라스.
 * 배율이 크면 2배 해상도 아틀라스를 써서 축소 샘플링 계단을 줄인다. DOM 이 없으면 null.
 */
export function sandAtlas(pxScale: number): SandAtlas | null {
  if (unavailable || typeof document === 'undefined') return null;
  const level = pxScale > 1.35 ? 2 : 1;
  let a = atlases.get(level);
  if (!a) {
    const built = buildAtlas(level);
    if (!built) {
      unavailable = true;
      return null;
    }
    a = built;
    atlases.set(level, a);
  }
  return a;
}

function buildAtlas(level: number): SandAtlas | null {
  const cell = 8 * level;
  const sr = 2.6 * level; // 아틀라스 안 기준 반지름
  const cv = document.createElement('canvas');
  cv.width = cell * SAND_TONES.length;
  cv.height = cell * SPRITE_VARIANTS;
  const g = cv.getContext('2d');
  if (!g) return null;
  const rnd = mulberry32(0x5a17 + level * 7919);
  for (let t = 0; t < SAND_TONES.length; t++) {
    for (let v = 0; v < SPRITE_VARIANTS; v++) {
      drawGrainSprite(g, t * cell + cell / 2, v * cell + cell / 2, sr, t, v, level, rnd);
    }
  }
  return { canvas: cv, cell, k: (cell / 2 / sr) * 1.1 };
}

function drawGrainSprite(
  g: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  sr: number,
  tone: number,
  variant: number,
  level: number,
  rnd: () => number,
): void {
  const mica = tone >= MICA_TONE;
  // 불규칙하고 살짝 각진 윤곽: 꼭짓점 7~9개, 반지름 0.8~1.04, 약간 납작(운모는 더 납작) + 임의 회전
  const n = 7 + Math.floor(rnd() * 3);
  const rot = rnd() * TAU;
  const flat = mica ? 0.6 + rnd() * 0.12 : 0.8 + rnd() * 0.16;
  const cr = Math.cos(rot);
  const sn = Math.sin(rot);
  const pts: number[] = [];
  for (let k = 0; k < n; k++) {
    const a = (k / n) * TAU + (rnd() - 0.5) * 0.55;
    const rr = sr * (0.8 + rnd() * 0.24);
    const x = Math.cos(a) * rr;
    const y = Math.sin(a) * rr * flat;
    pts.push(cx + x * cr - y * sn, cy + x * sn + y * cr);
  }
  const path = (ox = 0, oy = 0): void => {
    g.beginPath();
    g.moveTo(pts[0] + ox, pts[1] + oy);
    for (let k = 2; k < pts.length; k += 2) g.lineTo(pts[k] + ox, pts[k + 1] + oy);
    g.closePath();
  };

  // 1) 아래쪽 미세 접촉 그림자 — 더미 속에서 알갱이 사이의 깊이감
  path(sr * 0.14, sr * 0.24);
  g.fillStyle = 'rgba(72, 48, 24, 0.17)';
  g.fill();

  // 2) 바탕색
  path();
  g.fillStyle = SAND_TONES[tone];
  g.fill();

  // 3) 빛(왼쪽 위)과 그늘(오른쪽 아래) — 윤곽 안으로 잘라서
  g.save();
  path();
  g.clip();
  const light = g.createRadialGradient(cx - sr * 0.42, cy - sr * 0.46, sr * 0.05, cx - sr * 0.2, cy - sr * 0.25, sr * 1.2);
  light.addColorStop(0, mica ? 'rgba(235, 228, 214, 0.26)' : 'rgba(255, 250, 238, 0.32)');
  light.addColorStop(0.45, 'rgba(255, 250, 238, 0.07)');
  light.addColorStop(1, 'rgba(255, 250, 238, 0)');
  g.fillStyle = light;
  g.fillRect(cx - sr * 1.5, cy - sr * 1.5, sr * 3, sr * 3);
  const shade = g.createLinearGradient(cx - sr * 0.25, cy - sr * 0.25, cx + sr, cy + sr);
  shade.addColorStop(0, 'rgba(58, 36, 16, 0)');
  shade.addColorStop(1, 'rgba(58, 36, 16, 0.22)');
  g.fillStyle = shade;
  g.fillRect(cx - sr * 1.5, cy - sr * 1.5, sr * 3, sr * 3);
  g.restore();

  // 4) 아주 옅은 가장자리 — 더미 안에서도 한 알 한 알이 읽히도록
  path();
  g.strokeStyle = 'rgba(70, 46, 22, 0.17)';
  g.lineWidth = 0.45 * level;
  g.stroke();

  // 5) 석영 반짝임 (밝은 톤의 변형 3) / 운모의 은은한 광택
  if (variant === SPARKLE_VARIANT && tone <= SPARKLE_MAX_TONE) {
    const hx = cx - sr * 0.3;
    const hy = cy - sr * 0.34;
    g.fillStyle = 'rgba(255, 255, 255, 0.38)';
    g.beginPath();
    g.arc(hx, hy, sr * 0.46, 0, TAU);
    g.fill();
    g.fillStyle = 'rgba(255, 255, 255, 0.96)';
    g.beginPath();
    g.arc(hx, hy, sr * 0.2, 0, TAU);
    g.fill();
  } else if (mica) {
    g.strokeStyle = 'rgba(226, 218, 200, 0.42)';
    g.lineWidth = 0.55 * level;
    g.beginPath();
    g.moveTo(cx - sr * 0.45 * cr, cy - sr * 0.45 * sn - sr * 0.12);
    g.lineTo(cx + sr * 0.3 * cr, cy + sr * 0.3 * sn - sr * 0.12);
    g.stroke();
  }
}

// ---------------------------------------------------------------------------
// 톤·변형 뽑기
// ---------------------------------------------------------------------------

const CUM: number[] = (() => {
  const out: number[] = [];
  let acc = 0;
  for (const w of SAND_WEIGHTS) {
    acc += w;
    out.push(acc);
  }
  out[out.length - 1] = 1;
  return out;
})();

/** 출현 비율에 따라 톤 하나 */
export function pickTone(u = Math.random()): number {
  for (let k = 0; k < CUM.length; k++) if (u < CUM[k]) return k;
  return CUM.length - 1;
}

/** 톤 + 모양 변형 → 1바이트 색 코드. 밝은 톤의 약 4.5%가 석영 반짝임 (전체 약 3.6%). */
export function pickGrainCode(): number {
  const tone = pickTone();
  let v = Math.floor(Math.random() * 3);
  if (Math.random() < (tone <= SPARKLE_MAX_TONE ? 0.045 : 0.25)) v = SPARKLE_VARIANT;
  return tone | (v << 4);
}

export function toneOf(code: number): number {
  return code & 15;
}
