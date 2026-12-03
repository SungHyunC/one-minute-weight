// 막 사이에서 공유하는 체험 상태 — "공유 상태 파이프라인"
// 1막(쌓인 모래·손으로 더한 모래) → 2막(투입구 carry-in · 치운 방해 · 흘러간 모래)
// → 3막(하루의 시간·고른 일) → 4막(맥락 문장·완료 기록) → 보관 카드 요약.
// 각 막의 캔버스는 따로지만, 앞 막의 결과가 다음 막의 상태와 카드로 이어진다.

export interface Act3Pick {
  id: string;
  short: string;
  obj: string;
  minutes: number;
}

export interface MinuteRecord {
  completedAt: Date;
  stillness: number;
  cleared: number;
  total: number;
  /** 1분 동안 실제로 쓴 배속 순서 (예: [1], [5], [1, 5]) */
  speedPath: (1 | 5)[];
  /** 실제로 흐른 시간(초) — 마지막 알이 목을 빠져나갈 때까지 */
  elapsed: number;
  /** 파이프라인 스냅샷 */
  act1Grains: number;
  act1Added: number;
  act2Flowed: number;
  act3Minutes: number;
  act3Picks: Act3Pick[];
}

type Listener = () => void;

class AppState {
  /** 1막: 지금 받침 위(무대 안)에 있는 모래 수 */
  act1Grains = 0;
  /** 1막: 사용자가 손으로 더한 모래 누계 → 2막 투입구로 이어진다 */
  act1Added = 0;
  /** 2막: 치운 알림 수 */
  clearedDistractions = 0;
  readonly totalDistractions = 5;
  /** 2막: 목을 지나 흘러간 모래 수 */
  act2Flowed = 0;
  /** 3막: 오른쪽 접시(흘려보낸 하루 시간, 분)와 왼쪽 접시에 올린 일 */
  act3Minutes = 47;
  act3Picks: Act3Pick[] = [];
  lastMinute: MinuteRecord | null = null;
  private listeners = new Set<Listener>();

  on(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(): void {
    for (const fn of this.listeners) fn();
  }

  /** 3막 고른 일들의 합(분) */
  act3PickedMinutes(): number {
    return this.act3Picks.reduce((a, p) => a + p.minutes, 0);
  }

  reset(): void {
    this.act1Grains = 0;
    this.act1Added = 0;
    this.clearedDistractions = 0;
    this.act2Flowed = 0;
    this.act3Minutes = 47;
    this.act3Picks = [];
    this.lastMinute = null;
    this.emit();
  }
}

export const appState = new AppState();

/** 스크린리더 공지 (aria-live="polite") */
let liveEl: HTMLElement | null = null;
let liveTimer = 0;

export function announce(message: string): void {
  if (!liveEl) liveEl = document.getElementById('live-region');
  if (!liveEl) return;
  const el = liveEl;
  window.clearTimeout(liveTimer);
  el.textContent = '';
  liveTimer = window.setTimeout(() => {
    el.textContent = message;
  }, 60);
}
