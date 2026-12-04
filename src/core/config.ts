// 디자인 토큰과 물리 상수 — v4 「수장고 작업대 위의 모래 표본」
// CSS 변수(styles.css)와 같은 값을 유지한다.

export const COLORS = {
  // 밝은 공간 (1막 · 3막 · 5막 제작 노트)
  paper: '#E8E1D4',
  paperElevated: '#EFE9DE',
  ink: '#22211D',
  inkMuted: '#5B564D',
  lineLight: '#CEC6B6',

  // 따뜻한 암부 (2막 · 4막)
  darkroom: '#211E1A',
  darkElevated: '#2B2721',
  chalk: '#EDE6DA',
  chalkMuted: '#ADA597',
  lineDark: '#3B362E',

  // 무광 석재 표본 트레이 · 추
  basalt: '#2B2824',
  // 종이 띠 바탕
  paperStrip: '#DDD5C7',

  // 재질 전용 포인트 색 (UI 버튼·테두리 남발 금지)
  brass: '#806344', // 오직 3D 산화 황동 금속
  brassDark: '#5A452E', // 산화 황동 음영부
  sealRed: '#8B3E32', // 오직 2막 종이 띠 인장 점
} as const;

/**
 * 비발광 천연 건조 규사 10톤:
 * 밝은 석영 베이지(#C9B99F 계열) → 중간 규사 황토(#A98D68 계열) → 어두운 현무암·운모(#6E5B46 계열).
 * SAND_WEIGHTS 는 각 톤의 출현 비율(합 1.0).
 */
export const SAND_TONES = [
  '#D2C4AD',
  '#C9B99F',
  '#C0AE92',
  '#B69F7D',
  '#A98D68',
  '#9C805C',
  '#8F7453',
  '#7D664C',
  '#6E5B46',
  '#594A39',
] as const;

export const SAND_WEIGHTS = [0.08, 0.14, 0.16, 0.17, 0.16, 0.11, 0.07, 0.05, 0.04, 0.02] as const;

export const FONT_SERIF =
  '"Noto Serif KR", "Batang", "AppleMyungjo", Georgia, "Times New Roman", serif';
export const FONT_SANS =
  '"Pretendard Variable", Pretendard, -apple-system, BlinkMacSystemFont, system-ui, "Apple SD Gothic Neo", "Noto Sans KR", "Malgun Gothic", sans-serif';
export const FONT_MONO = '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

/** 물리 고정 타임스텝: 120Hz. 프레임마다 최대 MAX_STEPS 회까지만 따라잡아 폭발·스파이럴을 막는다. */
export const PHYSICS_DT = 1 / 120;
export const MAX_STEPS_PER_FRAME = 10;
/** 한 프레임에서 허용하는 최대 경과 시간(초). 저사양/소프트웨어 WebGL에서도 실시간 속도를 유지한다. */
export const MAX_FRAME_DT = 1 / 12;

/** 1분 = 60초 = 1,200알 (0.05초당 1알) — 1막 표본, 4막 목 게이트, 표본 카드 바코드 통일 */
export const GRAINS_PER_MINUTE = 1200;
export const SECONDS_PER_GRAIN = 0.05;

/** 모래 반지름 범위 (물리 로컬 단위) — 3가지 입도(소/중/대) 건조 규사 */
export const GRAIN_R_MIN = 1.32;
export const GRAIN_R_MAX = 1.98;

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
    dpr: Math.min(window.devicePixelRatio || 1, coarse || narrow ? 1.5 : 2),
  };
}

/** 무대 크기에 맞춰 모래 반지름 배율을 정한다 */
export function grainScaleFor(stageW: number, stageH: number): number {
  const m = Math.min(stageW, stageH * 1.1);
  return Math.max(0.8, Math.min(1, m / 600));
}
