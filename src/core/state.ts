// 막 사이에서 공유하는 체험 상태 (보관 카드에 들어갈 값들)

export interface MinuteRecord {
  completedAt: Date;
  stillness: number;
  cleared: number;
  total: number;
  speed: 1 | 5;
}

type Listener = () => void;

class AppState {
  clearedDistractions = 0;
  readonly totalDistractions = 5;
  lastMinute: MinuteRecord | null = null;
  private listeners = new Set<Listener>();

  on(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(): void {
    for (const fn of this.listeners) fn();
  }

  reset(): void {
    this.clearedDistractions = 0;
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
