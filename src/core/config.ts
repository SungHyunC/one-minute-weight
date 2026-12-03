// 디자인 토큰과 물리 상수. CSS 변수(styles.css)와 같은 값을 유지한다.

export const COLORS = {
  paper: '#F6F3EC',
  paperLight: '#FBF9F4',
  ink: '#191815',
  muted: '#6B665D',
  line: '#DDD6C8',
  red: '#D94336', // 오직 2막 알림 점에만 사용
  /** UI·카드·디버그용 모래 강조색 4톤 (알갱이 자체는 아래 SAND_TONES 10톤으로 그린다) */
  sand: ['#C68B4B', '#B87A3D', '#D6A063', '#9F6834'] as const,
};

/**
 * 고운 규사(모래시계 모래) 10톤 — 밝은 석영 → 연한 베이지 → 따뜻한 규사 → 호박색 → 어두운 운모 반점.
 * SAND_WEIGHTS 는 각 톤의 출현 비율(합 1). 마지막 두 톤(어두운 광물·운모)이 합쳐 6%.
 */
export const SAND_TONES = [
  '#EFE4CF',
  '#E4D2B0',
  '#D9BF93',
  '#CFAA77',
  '#C79B62',
  '#BC8B50',
  '#AE7C43',
  '#98693A',
  '#76553A',
  '#4B4036',
] as const;
export const SAND_WEIGHTS = [0.07, 0.11, 0.14, 0.18, 0.16, 0.13, 0.09, 0.06, 0.035, 0.025] as const;

export const FONT_SANS =
  '"Pretendard Variable", Pretendard, -apple-system, BlinkMacSystemFont, system-ui, "Apple SD Gothic Neo", "Noto Sans KR", "Malgun Gothic", sans-serif';
export const FONT_MONO = '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

/** 물리 고정 타임스텝: 120Hz. 프레임마다 최대 MAX_STEPS 회까지만 따라잡아 폭발·스파이럴을 막는다. */
export const PHYSICS_DT = 1 / 120;
export const MAX_STEPS_PER_FRAME = 4;
/** 한 프레임에서 허용하는 최대 경과 시간(초). 탭 전환 등으로 생긴 큰 dt 를 자른다. */
export const MAX_FRAME_DT = 1 / 20;

/** 1분 = 60초 = 1,200알 (0.05초당 1알) — 1막 눈금·4막 게이트·5막 카드 바코드가 모두 이 값을 쓴다 */
export const GRAINS_PER_MINUTE = 1200;
export const SECONDS_PER_GRAIN = 0.05;

/**
 * 모래 반지름 범위 (CSS px, 데스크톱 기준) — 고운 규사.
 * 데스크톱 1.3~1.9px, 모바일은 grainScaleFor 배율(최소 0.8)로 약 1.05~1.5px.
 */
export const GRAIN_R_MIN = 1.3;
export const GRAIN_R_MAX = 1.9;

/** 알 수 표기: 1200 → '1,200' (모든 카피·카드·계측에서 같은 형식) */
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
    dpr: Math.min(window.devicePixelRatio || 1, 2),
  };
}

/** 무대 크기에 맞춰 모래 반지름 배율을 정한다 (모바일에서 살짝 작게: 최소 0.8 → 약 1.05~1.5px). */
export function grainScaleFor(stageW: number, stageH: number): number {
  const m = Math.min(stageW, stageH * 1.1);
  return Math.max(0.8, Math.min(1, m / 600));
}
