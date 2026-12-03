// 디자인 토큰과 물리 상수 — v2 Midnight Obsidian & Champagne Gold Edition
// CSS 변수(styles.css)와 같은 값을 유지한다.

export const COLORS = {
  obsidian: '#08090E',
  obsidianDeep: '#0B0C13',
  twilight: '#13111A',
  ink: '#F3EFE6',
  muted: '#A39B8F',
  line: 'rgba(230, 184, 115, 0.16)',
  ruby: '#FF453A', // 오직 2막 알림 슬랩 LED에만 사용
  champagne: '#F7DCA8',
  gold: '#E6B873',
  amber: '#C88A44',
  bronze: '#9B642A',
  /** UI·카드·디버그용 샴페인 골드 모래 강조색 4톤 */
  sand: ['#E6B873', '#F7DCA8', '#C88A44', '#9B642A'] as const,
};

/**
 * 샴페인 골드·호박빛 석영 규사 10톤 (밝은 샴페인 석영 → 황금 모래 → 호박색 → 짙은 청동 운모).
 * SAND_WEIGHTS 는 각 톤의 출현 비율(합 1).
 */
export const SAND_TONES = [
  '#FFF1CF',
  '#F7DCA8',
  '#EECA88',
  '#E6B873',
  '#DBA65C',
  '#C88A44',
  '#B67A38',
  '#9B642A',
  '#7D4E20',
  '#5A3718',
] as const;
export const SAND_WEIGHTS = [0.06, 0.11, 0.14, 0.18, 0.16, 0.13, 0.09, 0.06, 0.04, 0.03] as const;

export const FONT_SANS =
  '"Pretendard Variable", Pretendard, -apple-system, BlinkMacSystemFont, system-ui, "Apple SD Gothic Neo", "Noto Sans KR", "Malgun Gothic", sans-serif';
export const FONT_MONO = '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

/** 물리 고정 타임스텝: 120Hz. 프레임마다 최대 MAX_STEPS 회까지만 따라잡아 폭발·스파이럴을 막는다. */
export const PHYSICS_DT = 1 / 120;
export const MAX_STEPS_PER_FRAME = 10;
/** 한 프레임에서 허용하는 최대 경과 시간(초). 저사양/소프트웨어 WebGL에서도 실시간 속도를 유지한다. */
export const MAX_FRAME_DT = 1 / 12;

/** 1분 = 60초 = 1,200알 (0.05초당 1알) — 1막 눈금·4막 게이트·5막 카드 바코드가 모두 이 값을 쓴다 */
export const GRAINS_PER_MINUTE = 1200;
export const SECONDS_PER_GRAIN = 0.05;

/**
 * 모래 반지름 범위 (물리 로컬 단위, 데스크톱 기준) — 고운 석영 규사.
 */
export const GRAIN_R_MIN = 1.35;
export const GRAIN_R_MAX = 1.95;

/** 알 수 표기: 1200 → '1,200' */
export function fmtCount(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

export interface DeviceTier {
  mobile: boolean;
  dpr: number;
}

export function detectTier(): DeviceTier {
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const narrow = window.innerWidth < 760;
  return {
    mobile: coarse || narrow,
    dpr: Math.min(window.devicePixelRatio || 1, 1.5),
  };
}

/** 무대 크기에 맞춰 모래 반지름 배율을 정한다 */
export function grainScaleFor(stageW: number, stageH: number): number {
  const m = Math.min(stageW, stageH * 1.1);
  return Math.max(0.8, Math.min(1, m / 600));
}
