// 공용 수학·포맷·한국어 조사 유틸리티

export const TAU = Math.PI * 2;

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

export const rand = (lo: number, hi: number): number => lo + Math.random() * (hi - lo);

export const easeInOutCubic = (t: number): number =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

export const easeOutCubic = (t: number): number => 1 - Math.pow(1 - t, 3);

/** 한글 마지막 글자에 받침이 있는지. 한글이 아니면 숫자/영문 발음 규칙을 근사한다. */
export function hasBatchim(word: string): boolean {
  const s = word.trim();
  if (!s) return false;
  const ch = s[s.length - 1];
  const code = ch.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) return (code - 0xac00) % 28 !== 0;
  // 숫자: 0(영) 1(일) 3(삼) 6(육) 7(칠) 8(팔) 은 받침 있음
  if (/[0-9]/.test(ch)) return '013678'.includes(ch);
  return false;
}

/** 조사 선택: josa('책 15쪽', '과', '와') → '책 15쪽과' */
export function withJosa(word: string, withFinal: string, withoutFinal: string): string {
  return word + (hasBatchim(word) ? withFinal : withoutFinal);
}

/** 조사 '(으)로': 받침이 없거나 ㄹ 받침이면 '로', 그 밖의 받침이면 '으로' */
export function withRo(word: string): string {
  const s = word.trim();
  if (!s) return word;
  const ch = s[s.length - 1];
  const code = ch.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) {
    const jong = (code - 0xac00) % 28;
    return word + (jong === 0 || jong === 8 ? '로' : '으로');
  }
  // 숫자: 0(영) 3(삼) 6(육) → 으로, 나머지(일·이·사·오·칠·팔·구) → 로
  if (/[0-9]/.test(ch)) return word + ('036'.includes(ch) ? '으로' : '로');
  return word + '로';
}

/** 한국어 나열: ['A','B','C'] → 'A, B와 C' (마지막 연결은 와/과) */
export function joinKorean(items: string[]): string {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0];
  const head = items.slice(0, -1);
  const last = items[items.length - 1];
  const front = head.length > 1 ? head.slice(0, -1).join(', ') + ', ' : '';
  return front + withJosa(head[head.length - 1], '과', '와') + ' ' + last;
}

/** 분 → '2시간 14분' / '47분' */
export function formatMinutes(min: number): string {
  const m = Math.round(min);
  if (m < 60) return `${m}분`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r === 0 ? `${h}시간` : `${h}시간 ${r}분`;
}

/** 초 → '00:42.8' (카운트다운 표기: 0.1초 단위 올림 → 정확히 끝난 순간에만 00:00.0 이 된다) */
export function formatClock(sec: number): string {
  const t = Math.max(0, Math.ceil(sec * 10 - 1e-6));
  const whole = Math.floor(t / 10);
  const tenth = t % 10;
  const mm = Math.floor(whole / 60);
  const ss = whole % 60;
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}.${tenth}`;
}

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

export function formatDateTime(d: Date): string {
  return `${d.getFullYear()}.${pad2(d.getMonth() + 1)}.${pad2(d.getDate())} (${WEEKDAYS[d.getDay()]}) ${pad2(
    d.getHours(),
  )}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

/** localStorage 접근은 사생활 보호 모드 등에서 예외가 날 수 있으므로 항상 감싼다. */
export const safeStorage = {
  get(key: string): string | null {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string): void {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      /* 저장 불가 환경은 조용히 무시 */
    }
  },
};

export function $(selector: string, root: ParentNode = document): HTMLElement {
  const el = root.querySelector(selector);
  if (!el) throw new Error(`요소를 찾을 수 없습니다: ${selector}`);
  return el as HTMLElement;
}

export function setText(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}
