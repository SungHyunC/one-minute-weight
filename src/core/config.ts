// 디자인 토큰과 물리 상수. CSS 변수(styles.css)와 같은 값을 유지한다.

export const COLORS = {
  paper: '#F6F3EC',
  paperLight: '#FBF9F4',
  ink: '#191815',
  muted: '#6B665D',
  line: '#DDD6C8',
  red: '#D94336', // 오직 2막 알림 점에만 사용
  sand: ['#C68B4B', '#B87A3D', '#D6A063', '#9F6834'] as const,
};

export const FONT_SANS =
  '"Pretendard Variable", Pretendard, -apple-system, BlinkMacSystemFont, system-ui, "Apple SD Gothic Neo", "Noto Sans KR", "Malgun Gothic", sans-serif';
export const FONT_MONO = '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

/** 물리 고정 타임스텝: 120Hz. 프레임마다 최대 MAX_STEPS 회까지만 따라잡아 폭발·스파이럴을 막는다. */
export const PHYSICS_DT = 1 / 120;
export const MAX_STEPS_PER_FRAME = 4;
/** 한 프레임에서 허용하는 최대 경과 시간(초). 탭 전환 등으로 생긴 큰 dt 를 자른다. */
export const MAX_FRAME_DT = 1 / 20;

/** 1분 = 60초 = 600알 (0.1초당 1알) */
export const GRAINS_PER_MINUTE = 600;
export const SECONDS_PER_GRAIN = 0.1;

/** 모래 반지름 범위 (CSS px, 데스크톱 기준) */
export const GRAIN_R_MIN = 2.2;
export const GRAIN_R_MAX = 3.4;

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

/** 무대 크기에 맞춰 모래 반지름 배율을 정한다 (모바일에서 살짝 작게). */
export function grainScaleFor(stageW: number, stageH: number): number {
  const m = Math.min(stageW, stageH * 1.1);
  return Math.max(0.78, Math.min(1, m / 600));
}
