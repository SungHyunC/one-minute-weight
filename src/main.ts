// 1분의 무게 (ONE MINUTE) v2 — 3D Photorealistic & Ethereal Edition 진입점
// 단일 HTML 한 장, 단일 공유 WebGLRenderer + 4개 3D 물리 조각상 + 5막 스크롤 시나리오.
// WebGL 비활성(--disable-webgl) 환경에서도 모든 컨트롤·타이머·보관 카드 PNG 저장이 동일하게 동작한다.

import './styles.css';
import { sandAudio } from './audio/sandAudio';
import {
  CARD_H,
  CARD_W,
  cardDayText,
  cardModeText,
  cardSandText,
  downloadCard,
  LINE_SUGGESTIONS,
  renderCard,
  type CardData,
} from './card/receiptCard';
import { detectTier, fmtCount, FONT_MONO, FONT_SANS, GRAINS_PER_MINUTE } from './core/config';
import { announce, appState } from './core/state';
import {
  $,
  formatClock,
  formatDateTime,
  formatMinutes,
  joinKorean,
  safeStorage,
  setText,
  withJosa,
  withRo,
} from './core/util';
import {
  FallbackAct1,
  FallbackAct2,
  FallbackAct3,
  FallbackAct4,
  FallbackEngine,
  type Act1Controller,
  type Act2Controller,
  type Act3Controller,
  type Act4Controller,
} from './fallback/fallbackActs';
import { Act1View } from './three/act1View';
import { Act2View, NOTICES } from './three/act2View';
import { Act3View, PRESETS, VALUES } from './three/act3View';
import { Act4View, PHRASES, type HourglassPhase } from './three/act4View';
import { World3D } from './three/world';
import { setBridge } from './ui/bridges';
import { bindToggle, initActIndicator } from './ui/topbar';

const MOTION_KEY = 'one-minute-weight:reduced-motion';

const tier = detectTier();
const webglCanvas = $('#webgl-canvas') as HTMLCanvasElement;
const debugCanvas = $('#debug-canvas') as HTMLCanvasElement;
const world = new World3D(webglCanvas, debugCanvas, tier.mobile);

initActIndicator();

// WebGL 지원 시 3D 뷰, 미지원(--disable-webgl) 시 완전 동작 폴백 컨트롤러 생성
let act1: Act1Controller;
let act2: Act2Controller;
let act3: Act3Controller;
let act4: Act4Controller;
let act2View3D: Act2View | null = null;
let act3View3D: Act3View | null = null;
let act4View3D: Act4View | null = null;
let fallbackEngine: FallbackEngine | null = null;

if (world.supported && world.mats) {
  const mats = world.mats;
  const v1 = new Act1View(mats, tier.mobile);
  const v2 = new Act2View(mats, tier.mobile);
  const v3 = new Act3View(mats, tier.mobile);
  const v4 = new Act4View(mats, tier.mobile);
  world.addSlot($('#stage-1'), v1);
  world.addSlot($('#stage-2'), v2);
  world.addSlot($('#stage-3'), v3);
  world.addSlot($('#stage-4'), v4);
  act1 = v1;
  act2 = v2;
  act3 = v3;
  act4 = v4;
  act2View3D = v2;
  act3View3D = v3;
  act4View3D = v4;
  v2.onSlabClearImpulse = (s) => world.triggerImpulse(s);
  v4.onFocusChange = (focus, aura) => world.setAct4Focus(focus, aura);
  (window as unknown as { __omwPerf?: () => ReturnType<World3D['getPerfSnapshot']> }).__omwPerf = () =>
    world.getPerfSnapshot();
} else {
  const f1 = new FallbackAct1();
  const f2 = new FallbackAct2();
  const f3 = new FallbackAct3();
  const f4 = new FallbackAct4();
  fallbackEngine = new FallbackEngine(f1, f2, f3, f4);
  act1 = f1;
  act2 = f2;
  act3 = f3;
  act4 = f4;

  // 폴백 무대 키보드·직접 클릭 접근성 연결 (4막 안내문 "모래시계를 직접 눌러 시작" 포함)
  $('#stage-1').addEventListener('click', () => {
    act1.addHandful();
    renderNow();
  });
  $('#stage-1').addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      act1.addHandful();
      renderNow();
    }
  });
  $('#stage-2').addEventListener('click', () => {
    if (act2.clearOne()) renderNow();
  });
  $('#stage-2').addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      if (act2.clearOne()) renderNow();
    }
  });
  $('#stage-4').addEventListener('click', () => {
    if (act4.flip()) renderNow();
  });
  $('#stage-4').addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      if (act4.flip()) renderNow();
    }
  });
}

function renderNow(): void {
  if (world.supported) world.renderOnce();
  else fallbackEngine?.renderOnce();
}

// ---------------------------------------------------------------------------
// 모션 줄이기 (prefers-reduced-motion 자동 감지 + 수동 토글)
// ---------------------------------------------------------------------------
const reducedQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
const storedMotion = safeStorage.get(MOTION_KEY);
let reduced = storedMotion !== null ? storedMotion === '1' : reducedQuery.matches;

function applyReduced(on: boolean): void {
  reduced = on;
  document.documentElement.dataset.motion = on ? 'reduced' : 'full';
  if (world.supported) world.setReduced(on);
  if (fallbackEngine) {
    fallbackEngine.reduced = on;
    fallbackEngine.renderOnce();
  }
}

const setMotionToggle = bindToggle('toggle-motion', {
  initial: reduced,
  onChange: (on) => {
    safeStorage.set(MOTION_KEY, on ? '1' : '0');
    applyReduced(on);
    announce(on ? '모션 줄이기를 켰습니다. 움직임이 단계별로 바뀝니다.' : '모션 줄이기를 껐습니다.');
  },
});

reducedQuery.addEventListener('change', (e) => {
  if (safeStorage.get(MOTION_KEY) !== null) return;
  applyReduced(e.matches);
  setMotionToggle(e.matches);
});

// ---------------------------------------------------------------------------
// 소리 (기본 OFF) · 물리 보기
// ---------------------------------------------------------------------------
bindToggle('toggle-sound', {
  initial: false,
  labels: ['소리 끔', '소리 켬'],
  onChange: async (on) => {
    const ok = await sandAudio.setEnabled(on);
    announce(ok ? '소리를 켰습니다.' : '소리를 껐습니다.');
    return ok;
  },
});

bindToggle('toggle-physics', {
  initial: false,
  onChange: (on) => {
    if (!world.supported) {
      announce('WebGL 비활성 폴백 모드에서는 3D 물리 경계 오버레이를 표시할 수 없습니다.');
      return false;
    }
    world.setDebug(on);
    announce(on ? '물리 보기: 충돌 경계와 힘 벡터, 실시간 FPS를 표시합니다.' : '물리 보기를 껐습니다.');
    return on;
  },
});

// ---------------------------------------------------------------------------
// 1막
// ---------------------------------------------------------------------------
const a1Count = $('#a1-count');
const a1Unit = $('#a1-unit');
const a1Sec = $('#a1-sec');
const a1Tail = $('#a1-tail');
const a1Bar = $('#a1-bar');

$('#a1-handful').addEventListener('click', () => {
  act1.addHandful();
  renderNow();
});

let lastA1Count = -1;
let lastA1Added = -1;
function updateAct1(): void {
  const n = act1.grainCount();
  const added = act1.added;
  if (n === lastA1Count && added === lastA1Added) return;
  lastA1Count = n;
  lastA1Added = added;

  const over = n > GRAINS_PER_MINUTE;
  setText(a1Count, fmtCount(n));
  setText(a1Unit, over ? `알 (목표 ${fmtCount(GRAINS_PER_MINUTE)}알 초과` : ` / ${fmtCount(GRAINS_PER_MINUTE)}알`);
  setText(a1Sec, act1.secondsWorth().toFixed(1));
  setText(a1Tail, over ? '초)' : '초');
  const t = `scaleX(${Math.min(1, n / GRAINS_PER_MINUTE).toFixed(4)})`;
  if (a1Bar.style.transform !== t) a1Bar.style.transform = t;

  appState.act1Grains = n;
  if (added !== appState.act1Added) {
    appState.act1Added = added;
    act2.setCarry(added);
  }
  const extra = added > 0 ? ` · 손으로 더한 ${fmtCount(added)}알도 함께` : '';
  setBridge(1, n > 0 ? 'flow' : 'idle', `01 → 02 · 쌓인 모래 ${fmtCount(n)}알${extra}`, 1.8);
}

// ---------------------------------------------------------------------------
// 2막
// ---------------------------------------------------------------------------
const a2Count = $('#a2-count');
const a2Flow = $('#a2-flow');
const a2Text = $('#a2-text');
const a2List = $('#a2-list');
const a2Clear = $('#a2-clear') as HTMLButtonElement;
const noticeButtons: HTMLButtonElement[] = [];

NOTICES.forEach((n, k) => {
  const li = document.createElement('li');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'notice-item';
  btn.dataset.index = String(k);
  btn.innerHTML = `<span class="notice-dot" aria-hidden="true"></span><span class="notice-label"></span><span class="notice-action">치우기</span>`;
  (btn.querySelector('.notice-label') as HTMLElement).textContent = n.label;
  btn.setAttribute('aria-label', `${n.label} 알림 치우기`);
  btn.addEventListener('click', () => {
    if (btn.getAttribute('aria-disabled') === 'true') return;
    act2.clearAt(k);
    renderNow();
  });
  li.appendChild(btn);
  a2List.appendChild(li);
  noticeButtons.push(btn);
});

a2Clear.addEventListener('click', () => {
  act2.clearOne();
  renderNow();
});

// 전역 Space 단축키: 이미 무대(#stage-2 등)나 버튼에서 처리된 경우(defaultPrevented) 절대 중복 실행하지 않는다
window.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.code !== 'Space' || e.repeat) return;
  const target = e.target as HTMLElement | null;
  const tag = target?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'BUTTON' || tag === 'A') return;
  if (target?.getAttribute('role') === 'button') return;
  const sec2 = document.getElementById('act-2');
  const r2 = sec2?.getBoundingClientRect();
  const act2InView = r2 ? r2.top < window.innerHeight * 0.6 && r2.bottom > window.innerHeight * 0.3 : act2.visible;
  if (act2InView && act2.remaining() > 0) {
    e.preventDefault();
    act2.clearOne();
    renderNow();
  }
});

let lastRemaining = 5;
act2.onChange = (remaining, clearedIndex) => {
  setText(a2Count, String(remaining));
  NOTICES.forEach((n, k) => {
    const st = act2.noticeState(k);
    const done = st === 'free' || st === 'gone';
    const btn = noticeButtons[k];
    btn.setAttribute('aria-disabled', done ? 'true' : 'false');
    btn.setAttribute('aria-label', done ? `${n.label} — 치움` : `${n.label} 알림 치우기`);
    const action = btn.querySelector('.notice-action');
    if (action) action.textContent = done ? '치움' : '치우기';
  });
  appState.clearedDistractions = 5 - remaining;
  a2Clear.disabled = remaining === 0;
  updateBridge2();
  updateAct3();
  if (remaining === 0) {
    setText(a2Text, '비로소 시간이 흐르기 시작합니다.');
  } else if (remaining === 5) {
    setText(a2Text, '알림 다섯 개가 시간의 흐름을 막고 있습니다.');
  } else {
    setText(a2Text, `남은 방해 ${remaining}개. 모래가 조금씩 내려가기 시작합니다.`);
  }
  if (clearedIndex >= 0 && remaining < lastRemaining) {
    sandAudio.knock(1);
    announce(
      remaining === 0
        ? `「${NOTICES[clearedIndex].label}」 알림을 치웠습니다. 막힌 방해 0개. 비로소 시간이 흐르기 시작합니다.`
        : `「${NOTICES[clearedIndex].label}」 알림을 치웠습니다. 막힌 방해 ${remaining}개.`,
    );
  }
  lastRemaining = remaining;
};

function updateBridge2(): void {
  const c = appState.clearedDistractions;
  const total = appState.totalDistractions;
  if (c === 0) setBridge(2, 'blocked', `02 → 03 · 알림 ${total}개에 막혀 있음`);
  else
    setBridge(
      2,
      'flow',
      c === total ? `02 → 03 · 치운 방해 ${c} / ${total} · 흐름이 열렸습니다` : `02 → 03 · 치운 방해 ${c} / ${total}`,
      3.2 - c * 0.34,
    );
}

// ---------------------------------------------------------------------------
// 3막
// ---------------------------------------------------------------------------
const a3Presets = $('#a3-presets');
const a3Values = $('#a3-values');
const a3Summary = $('#a3-summary');
const a3Weights = $('#a3-weights');
const valueButtons = new Map<string, HTMLButtonElement>();

PRESETS.forEach((p) => {
  const label = document.createElement('label');
  label.className = 'seg';
  const input = document.createElement('input');
  input.type = 'radio';
  input.name = 'a3-preset';
  input.value = String(p.minutes);
  input.checked = p.minutes === 47;
  const span = document.createElement('span');
  span.textContent = p.label;
  if (p.minutes === 47) {
    const small = document.createElement('small');
    small.textContent = '1분 × 47';
    span.appendChild(small);
  }
  label.append(input, span);
  input.addEventListener('change', () => {
    if (!input.checked) return;
    act3.setPreset(p.minutes);
    renderNow();
  });
  a3Presets.appendChild(label);
});

VALUES.forEach((v) => {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'chip';
  btn.setAttribute('aria-pressed', 'false');
  btn.innerHTML = `<span></span><span class="num"></span>`;
  (btn.children[0] as HTMLElement).textContent = v.chip;
  (btn.children[1] as HTMLElement).textContent = `${v.minutes}분`;
  btn.addEventListener('click', () => {
    const on = btn.getAttribute('aria-pressed') !== 'true';
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    act3.toggleValue(v.id, on);
    if (on) sandAudio.knock(0.6, true);
    renderNow();
  });
  a3Values.appendChild(btn);
  valueButtons.set(v.id, btn);
});

function act3Sentence(): string {
  const M = act3.presetMinutes;
  const Mtxt = formatMinutes(M);
  const ids = new Set(act3.selectedIds());
  const items = VALUES.filter((v) => ids.has(v.id));
  const S = items.reduce((a, v) => a + v.minutes, 0);
  if (items.length === 0) {
    const c = appState.clearedDistractions;
    if (M === 1) {
      return c > 0
        ? `방금 치운 알림 ${c}개처럼, 1분은 가볍습니다. 저울이 거의 기울지 않을 만큼요. 그런데 이 1분이 하루에 몇 번이나 모일까요?`
        : '1분은 가볍습니다. 저울이 거의 기울지 않을 만큼요. 그런데 이 1분이 하루에 몇 번이나 모일까요?';
    }
    const lead = c > 0 ? `방금 치운 알림 ${c}개처럼 1분씩` : '알림 하나에 1분씩';
    return `${lead}, 하루 ${M}번이면 ${Mtxt} — 모래 ${fmtCount(act3.targetGrains())}알이 오른쪽 유리 접시를 끌어내립니다. 왼쪽 접시에 그 시간으로 할 수 있었던 일을 올려 보세요.`;
  }
  const names = joinKorean(items.map((v) => v.obj));
  if (S === M) return `${withRo(names)} 하루 ${withJosa(Mtxt, '을', '를')} 온전히 채울 수 있습니다.`;
  if (S < M) {
    return `하루 ${Mtxt}의 알림을 비우면, ${withJosa(names, '을', '를')} 얻고도 ${withJosa(formatMinutes(M - S), '이', '가')} 남습니다.`;
  }
  return `${names}에는 ${withJosa(formatMinutes(S), '이', '가')} 필요합니다. 하루 ${withJosa(Mtxt, '을', '를')} 비워도 ${withJosa(formatMinutes(S - M), '이', '가')} 모자랍니다. 활동을 조절하거나 시간을 더 비워 보세요.`;
}

const a4Context = $('#a4-context');

function updateAct3(): void {
  setText(a3Summary, act3Sentence());
  const lm = act3.leftMinutes();
  setText(
    a3Weights,
    `오른쪽 ${formatMinutes(act3.presetMinutes)} · 모래 ${act3.grainsInPan()}/${act3.targetGrains()}알   왼쪽 ${lm > 0 ? formatMinutes(lm) : '0분'}   기울기 ${(act3.beam.theta * 57.2958).toFixed(1)}°`,
  );
  const ids = new Set(act3.selectedIds());
  appState.act3Minutes = act3.presetMinutes;
  appState.act3Picks = VALUES.filter((v) => ids.has(v.id)).map((v) => ({
    id: v.id,
    short: v.short,
    obj: v.obj,
    minutes: v.minutes,
  }));
  const Mtxt = formatMinutes(act3.presetMinutes);
  setText(a4Context, act3.presetMinutes === 1 ? '그 1분을, 이번에는 온전히.' : `하루 ${Mtxt} 가운데, 지금 단 1분.`);
  setBridge(3, 'flow', `03 → 04 · 하루 ${Mtxt} → 지금 1분`, 2.2);
  updateSuggestions();
}
act3.onChange = updateAct3;

// ---------------------------------------------------------------------------
// 4막 + 보관 카드
// ---------------------------------------------------------------------------
const a4Clock = $('#a4-clock');
const a4Phrase = $('#a4-phrase');
const a4Flip = $('#a4-flip') as HTMLButtonElement;
const a4Still = $('#a4-still');
const a4CardLink = $('#a4-card-link');
const cardPanel = $('#card-panel');
const cardCanvas = $('#card-canvas') as HTMLCanvasElement;
const cardLine = $('#card-line') as HTMLInputElement;
const cardSave = $('#card-save') as HTMLButtonElement;
const cardSuggestions = $('#card-suggestions');
cardCanvas.width = CARD_W;
cardCanvas.height = CARD_H;
cardLine.value = LINE_SUGGESTIONS[0];

let phraseShown = -2;
function setPhrase(idx: number, text: string): void {
  if (idx === phraseShown) return;
  phraseShown = idx;
  if (reduced) {
    a4Phrase.textContent = text;
    return;
  }
  a4Phrase.classList.add('is-fading');
  window.setTimeout(() => {
    a4Phrase.textContent = text;
    a4Phrase.classList.remove('is-fading');
  }, 360);
}

function updateFlipButton(phase: HourglassPhase): void {
  const busy = phase === 'flipping' || phase === 'running';
  a4Flip.disabled = busy;
  a4Flip.textContent = busy
    ? '1분이 흐르는 중…'
    : phase === 'done'
      ? '다시 뒤집기 — 1분 더'
      : '모래시계 뒤집기 — 1분 시작';
}

function clearPreviousCard(): void {
  appState.lastMinute = null;
  if (!cardPanel.hidden) {
    cardPanel.hidden = true;
    world.notifyLayoutChange();
  }
  a4CardLink.hidden = true;
}

act4.onPhase = (phase) => {
  updateFlipButton(phase);
  if (phase === 'flipping') {
    // 새 실행 시작 시 이전 완료 카드와 스냅샷을 즉시 닫아 혼동을 차단한다
    clearPreviousCard();
    sandAudio.whoosh();
    setPhrase(-1, '모래시계를 뒤집는 중…');
    setBridge(4, 'idle', '04 → 05 · 1분이 흐르는 중');
  } else if (phase === 'running') {
    clearPreviousCard();
    setBridge(4, 'idle', '04 → 05 · 1분이 흐르는 중');
    announce(act4.speed === 1 ? '1분이 시작되었습니다.' : '5배속으로 1분이 시작되었습니다.');
  } else if (phase === 'idle') {
    clearPreviousCard();
    setPhrase(-2, '모래시계를 뒤집으면, 1분이 시작됩니다.');
    setBridge(4, 'idle', '04 → 05 · 모래시계를 기다리는 중');
  }
};

act4.onComplete = () => {
  sandAudio.chime();
  appState.lastMinute = {
    completedAt: new Date(),
    stillness: Math.round(act4.stillness),
    cleared: appState.clearedDistractions,
    total: appState.totalDistractions,
    speedPath: act4.speedPath.length ? [...act4.speedPath] : [act4.speed],
    elapsed: act4.elapsed,
    act1Grains: appState.act1Grains,
    act1Added: appState.act1Added,
    act2Flowed: appState.act2Flowed,
    act3Minutes: appState.act3Minutes,
    act3Picks: appState.act3Picks.map((p) => ({ ...p })),
  };
  if (!lineEdited) {
    const pick = VALUES.find((v) => v.id === appState.act3Picks[0]?.id);
    cardLine.value = pick ? pick.pledge : LINE_SUGGESTIONS[0];
  }
  updateSuggestions();
  setPhrase(3, PHRASES[3]);
  cardPanel.hidden = false;
  a4CardLink.hidden = false;
  world.notifyLayoutChange();
  setBridge(4, 'flow', '04 → 05 · 온전한 1분이 카드에 기록되었습니다', 2.4);
  void refreshCard();
  announce(`${fmtCount(GRAINS_PER_MINUTE)}알이 모두 떨어졌습니다. 1분이 지났습니다. 아래에 오늘의 1분 보관 카드가 열렸습니다.`);
};

a4Flip.addEventListener('click', () => {
  if (act4.flip()) renderNow();
});

document.querySelectorAll<HTMLInputElement>('input[name="a4-speed"]').forEach((input) => {
  input.addEventListener('change', () => {
    if (input.checked) act4.setSpeed(input.value === '5' ? 5 : 1);
  });
});

a4CardLink.addEventListener('click', (e) => {
  e.preventDefault();
  cardPanel.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
  ($('#card-title') as HTMLElement).focus({ preventScroll: true });
});

let lastA4ClockStr = '';
let lastA4Still = -1;
function updateAct4(): void {
  const phase = act4.phase;
  const clockStr = phase === 'idle' ? '01:00.0' : formatClock(act4.remaining());
  if (clockStr !== lastA4ClockStr) {
    lastA4ClockStr = clockStr;
    setText(a4Clock, clockStr);
  }
  const still = Math.round(act4.stillness);
  if (still !== lastA4Still) {
    lastA4Still = still;
    setText(a4Still, String(still));
  }
  if (phase === 'running') setPhrase(act4.phraseIndex(), PHRASES[act4.phraseIndex()]);
}

function cardData(): CardData | null {
  const m = appState.lastMinute;
  if (!m) return null;
  return {
    line: cardLine.value,
    completedAt: m.completedAt,
    cleared: m.cleared,
    total: m.total,
    stillness: m.stillness,
    speedPath: m.speedPath,
    elapsed: m.elapsed,
    act1Grains: m.act1Grains,
    act3Minutes: m.act3Minutes,
    act3Picks: m.act3Picks.map((p) => ({ short: p.short, minutes: p.minutes })),
  };
}

let cardTimer = 0;
async function refreshCard(): Promise<void> {
  const data = cardData();
  if (!data) return;
  setText($('#card-time'), formatDateTime(data.completedAt));
  setText($('#card-sand'), cardSandText(data.act1Grains));
  setText($('#card-cleared'), `${data.cleared} / ${data.total}`);
  const day = cardDayText(data);
  setText($('#card-day'), `${day.main} · ${day.note}`);
  setText($('#card-still'), `${data.stillness} / 100`);
  setText($('#card-mode'), cardModeText(data));
  await renderCard(cardCanvas, data, 1);
}

let lineEdited = false;
cardLine.addEventListener('input', () => {
  lineEdited = true;
  window.clearTimeout(cardTimer);
  cardTimer = window.setTimeout(() => void refreshCard(), 160);
});

let suggestionKey = '';
function updateSuggestions(): void {
  const picks = VALUES.filter((v) => appState.act3Picks.some((p) => p.id === v.id)).map((v) => v.pledge);
  const list = [...picks, ...LINE_SUGGESTIONS].filter((v, k, arr) => arr.indexOf(v) === k).slice(0, 4);
  const key = list.join('|');
  if (key === suggestionKey) return;
  suggestionKey = key;
  cardSuggestions.textContent = '';
  for (const text of list) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'suggestion';
    b.textContent = text;
    b.addEventListener('click', () => {
      cardLine.value = text;
      lineEdited = true;
      void refreshCard();
    });
    cardSuggestions.appendChild(b);
  }
}

cardSave.addEventListener('click', async () => {
  const data = cardData();
  if (!data) return;
  cardSave.disabled = true;
  try {
    await downloadCard(data);
    announce('보관 카드를 PNG 파일로 저장했습니다.');
  } finally {
    cardSave.disabled = false;
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    act4.distracted(12);
    if (world.supported) world.stop();
    else fallbackEngine?.stop();
    sandAudio.pause();
  } else {
    if (world.supported) world.start();
    else fallbackEngine?.start();
    sandAudio.resume();
  }
});

// ---------------------------------------------------------------------------
// 5막: 다시 처음부터
// ---------------------------------------------------------------------------
$('#restart').addEventListener('click', () => {
  appState.reset();
  act1.reset();
  act2.reset();
  act3.reset();
  act4.reset();
  document.querySelectorAll<HTMLInputElement>('input[name="a3-preset"]').forEach((i) => (i.checked = i.value === '47'));
  valueButtons.forEach((b) => b.setAttribute('aria-pressed', 'false'));
  document.querySelectorAll<HTMLInputElement>('input[name="a4-speed"]').forEach((i) => (i.checked = i.value === '1'));
  act4.setSpeed(1);
  clearPreviousCard();
  cardLine.value = LINE_SUGGESTIONS[0];
  lineEdited = false;
  phraseShown = -3;
  setPhrase(-2, '모래시계를 뒤집으면, 1분이 시작됩니다.');
  updateAct3();
  updateBridge2();
  setBridge(4, 'idle', '04 → 05 · 모래시계를 기다리는 중');
  window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
  ($('#act1-title') as HTMLElement).setAttribute('tabindex', '-1');
  ($('#act1-title') as HTMLElement).focus({ preventScroll: true });
  announce('처음으로 돌아왔습니다. 모든 모래를 다시 쌓기 시작합니다.');
});

// ---------------------------------------------------------------------------
// 엔진 시작 및 상태 동기화
// ---------------------------------------------------------------------------
updateAct3();
updateBridge2();

let lastA2FlowDeci = -1;
const onTickFrame = () => {
  if (!world.supported || act1.visible) updateAct1();
  if (!world.supported || act2.visible) {
    const flowDeci = Math.round(act2.flowPerSecond() * 10);
    if (flowDeci !== lastA2FlowDeci) {
      lastA2FlowDeci = flowDeci;
      setText(a2Flow, (flowDeci / 10).toFixed(1));
    }
    appState.act2Flowed = act2.flowed;
  }
  if (!world.supported) updateAct3();
  if (!world.supported || act4.visible) {
    updateAct4();
  } else if (act4View3D) {
    world.setAct4Focus(0, 1.0);
  }
  if (sandAudio.enabled) {
    sandAudio.setActivity(world.supported ? world.activity() : (fallbackEngine?.activity() ?? 0));
  }
};

applyReduced(reduced);

if (world.supported) {
  world.onFrame = onTickFrame;
  world.start();

  if ('fonts' in document) {
    const sample =
      NOTICES.map((n) => n.label + n.meta).join('') + VALUES.map((v) => v.short).join('') + '분 알 방금 전';
    Promise.all([
      document.fonts.load(`700 46px ${FONT_SANS}`, sample),
      document.fonts.load(`600 44px ${FONT_SANS}`, sample),
      document.fonts.load(`600 26px ${FONT_MONO}`, '0123456789 grains/s FLOW'),
    ])
      .catch(() => undefined)
      .finally(() => {
        act2View3D?.refreshTextures();
        act3View3D?.refreshTextures();
      });
  }

  type IdleWindow = { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
  const idle = (cb: () => void): void => {
    const ric = (window as unknown as IdleWindow).requestIdleCallback;
    if (typeof ric === 'function') ric.call(window, cb, { timeout: 1400 });
    else window.setTimeout(cb, 500);
  };
  idle(() => {
    act2View3D?.prewarm();
    act3View3D?.prewarm();
    act4View3D?.prewarm();
  });
} else if (fallbackEngine) {
  fallbackEngine.onFrame = onTickFrame;
  fallbackEngine.start();
}
