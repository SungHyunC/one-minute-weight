// 막과 막 사이의 '연속 모래 브리지' — 얇은 수직 점선 위로 모래 몇 알이 떨어진다.
// 각 막의 캔버스는 따로지만, 앞 막의 결과(공유 상태)가 이 실선을 타고 다음 막으로 넘어가는 것처럼
// 흐름 속도·막힘·꼬리표 문구가 상태에 따라 바뀐다. 순수 DOM + CSS transform 애니메이션(합성 전용, 캔버스 없음).
// 모션 줄이기에서는 정지한 점선 + 고정된 모래 점으로 바뀐다(styles.css).

export type BridgeMode = 'flow' | 'blocked' | 'idle';

interface BridgeEl {
  root: HTMLElement;
  tag: HTMLElement;
  mode: string;
  dur: string;
  text: string;
}

const bridges = new Map<number, BridgeEl>();

function get(id: number): BridgeEl | null {
  let b = bridges.get(id);
  if (b) return b;
  const root = document.getElementById(`bridge-${id}`);
  const tag = root?.querySelector<HTMLElement>('.bridge-tag');
  if (!root || !tag) return null;
  b = { root, tag, mode: root.dataset.state ?? '', dur: '', text: tag.textContent ?? '' };
  bridges.set(id, b);
  return b;
}

/**
 * 브리지 상태 갱신 (바뀐 값만 DOM 에 쓴다).
 * @param seconds 모래 한 알이 브리지를 지나는 시간 — 작을수록 빠른 흐름
 */
export function setBridge(id: number, mode: BridgeMode, text: string, seconds = 1.8): void {
  const b = get(id);
  if (!b) return;
  if (b.mode !== mode) {
    b.mode = mode;
    b.root.dataset.state = mode;
  }
  const dur = `${seconds.toFixed(2)}s`;
  if (b.dur !== dur) {
    b.dur = dur;
    b.root.style.setProperty('--flow-dur', dur);
  }
  if (b.text !== text) {
    b.text = text;
    b.tag.textContent = text;
  }
}
