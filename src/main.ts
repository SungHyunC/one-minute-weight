// 1분의 무게 (ONE MINUTE) — 진입점
// 단일 페이지: 5막 스크롤, 막마다 캔버스 물리 무대 하나, 하나의 rAF 엔진 루프.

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
import { Engine, Stage } from './core/stage';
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
import { Act1Fall } from './scenes/act1Fall';
import { Act2Wall, NOTICES } from './scenes/act2Wall';
import { Act3Balance, PRESETS, VALUES } from './scenes/act3Balance';
import { Act4Hourglass, PHRASES, type HourglassPhase } from './scenes/act4Hourglass';
import { setBridge } from './ui/bridges';
import { applyPaperNoise } from './ui/paper';
import { bindToggle, initActIndicator } from './ui/topbar';

const MOTION_KEY = 'one-minute-weight:reduced-motion';

const tier = detectTier();
const engine = new Engine();
const act1 = new Act1Fall(tier.mobile);
const act2 = new Act2Wall(tier.mobile);
const act3 = new Act3Balance(tier.mobile);
const act4 = new Act4Hourglass(tier.mobile);

const stage1 = new Stage($('#stage-1'), act1);
const stage2 = new Stage($('#stage-2'), act2);
const stage3 = new Stage($('#stage-3'), act3);
const stage4 = new Stage($('#stage-4'), act4);
const stages = [stage1, stage2, stage3, stage4];

applyPaperNoise();

// ---------------------------------------------------------------------------
// 모션 줄이기 (prefers-reduced-motion 자동 감지 + 수동 토글)
// ---------------------------------------------------------------------------

const reducedQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
const storedMotion = safeStorage.get(MOTION_KEY);
let reduced = storedMotion !== null ? storedMotion === '1' : reducedQuery.matches;

function applyReduced(on: boolean): void {
  reduced = on;
  document.documentElement.dataset.motion = on ? 'reduced' : 'full';
  engine.setReduced(on);
  for (const st of stages) engine.renderNow(st);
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
  if (safeStorage.get(MOTION_KEY) !== null) return; // 사용자가 직접 고른 값이 우선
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
    engine.setDebug(on);
    announce(on ? '물리 보기: 충돌 경계와 힘 벡터를 표시합니다.' : '물리 보기를 껐습니다.');
  },
});

initActIndicator();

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
  engine.renderNow(stage1);
});

function updateAct1(): void {
  const n = act1.grainCount();
  // 1,200알을 넘기면 'n / 1,200알' 대신 누계와 목표 초과를 함께: 쌓인 모래 1,236알 (목표 1,200알 초과 · 61.8초)
  const over = n > GRAINS_PER_MINUTE;
  setText(a1Count, fmtCount(n));
  setText(a1Unit, over ? `알 (목표 ${fmtCount(GRAINS_PER_MINUTE)}알 초과` : ` / ${fmtCount(GRAINS_PER_MINUTE)}알`);
  setText(a1Sec, act1.secondsWorth().toFixed(1));
  setText(a1Tail, over ? '초)' : '초');
  const t = `scaleX(${Math.min(1, n / GRAINS_PER_MINUTE).toFixed(4)})`;
  if (a1Bar.style.transform !== t) a1Bar.style.transform = t;

  // 공유 상태 파이프라인: 1막 → 2막 (손으로 더한 모래는 2막 투입구로 이어진다)
  appState.act1Grains = n;
  if (act1.added !== appState.act1Added) {
    appState.act1Added = act1.added;
    act2.setCarry(act1.added);
  }
  const extra = act1.added > 0 ? ` · 손으로 더한 ${fmtCount(act1.added)}알도 함께` : '';
  setBridge(1, n > 0 ? 'flow' : 'idle', `01 → 02 · 쌓인 모래 ${fmtCount(n)}알${extra}`, 1.8);
}

// ---------------------------------------------------------------------------
// 2막
// ---------------------------------------------------------------------------

const a2Count = $('#a2-count');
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
    engine.renderNow(stage2);
  });
  li.appendChild(btn);
  a2List.appendChild(li);
  noticeButtons.push(btn);
});

a2Clear.addEventListener('click', () => {
  act2.clearOne();
  engine.renderNow(stage2);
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
  // 2막의 결과(치운 수)는 3막 문장으로 이어진다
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

/** 2막 → 3막 브리지: 막혀 있으면 멈춘 모래, 치울수록 빨리 흐른다 */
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
    engine.renderNow(stage3);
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
    engine.renderNow(stage3);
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
    // 2막에서 치운 알림 수가 3막의 첫 문장으로 이어진다
    const c = appState.clearedDistractions;
    if (M === 1) {
      return c > 0
        ? `방금 치운 알림 ${c}개처럼, 1분은 가볍습니다. 저울이 거의 기울지 않을 만큼요. 그런데 이 1분이 하루에 몇 번이나 모일까요?`
        : '1분은 가볍습니다. 저울이 거의 기울지 않을 만큼요. 그런데 이 1분이 하루에 몇 번이나 모일까요?';
    }
    const lead = c > 0 ? `방금 치운 알림 ${c}개처럼 1분씩` : '알림 하나에 1분씩';
    return `${lead}, 하루 ${M}번이면 ${Mtxt} — 모래 ${fmtCount(act3.targetGrains())}알이 오른쪽 접시를 끌어내립니다. 왼쪽 접시에 그 시간으로 할 수 있었던 일을 올려 보세요.`;
  }
  const names = joinKorean(items.map((v) => v.obj));
  // 저울이 보여 주는 사실 그대로: 꼭 맞으면 '채울 수 있다', 남으면 '남는다', 모자라면 '모자란다'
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
  // 공유 상태 파이프라인: 3막 선택 → 4막 맥락 문장 · 브리지 · 보관 카드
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
  }, 420);
}

function updateFlipButton(phase: HourglassPhase): void {
  const busy = phase === 'flipping' || phase === 'running';
  a4Flip.disabled = busy;
  a4Flip.textContent = busy ? '1분이 흐르는 중…' : phase === 'done' ? '다시 뒤집기 — 1분 더' : '모래시계 뒤집기 — 1분 시작';
}

act4.onPhase = (phase) => {
  updateFlipButton(phase);
  if (phase === 'flipping') {
    sandAudio.whoosh();
    setPhrase(-1, '모래시계를 뒤집는 중…');
    setBridge(4, 'idle', '04 → 05 · 1분이 흐르는 중');
  } else if (phase === 'running') {
    setBridge(4, 'idle', '04 → 05 · 1분이 흐르는 중');
    announce(act4.speed === 1 ? '1분이 시작되었습니다.' : '5배속으로 1분이 시작되었습니다.');
  } else if (phase === 'idle') {
    setPhrase(-2, '모래시계를 뒤집으면, 1분이 시작됩니다.');
    setBridge(4, 'idle', '04 → 05 · 모래시계를 기다리는 중');
  }
};

act4.onComplete = () => {
  sandAudio.chime();
  // 완료 판정은 1,200알이 실제로 목을 빠져나간 순간 (act4Hourglass) — 그때의 파이프라인 전체를 기록한다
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
  // 카드의 한 줄은 사용자가 아직 고치지 않았다면 3막에서 고른 일의 다짐으로
  if (!lineEdited) {
    const pick = VALUES.find((v) => v.id === appState.act3Picks[0]?.id);
    cardLine.value = pick ? pick.pledge : LINE_SUGGESTIONS[0];
  }
  updateSuggestions();
  setPhrase(3, PHRASES[3]);
  cardPanel.hidden = false;
  a4CardLink.hidden = false;
  setBridge(4, 'flow', '04 → 05 · 온전한 1분이 카드에 기록되었습니다', 2.4);
  void refreshCard();
  announce(`${fmtCount(GRAINS_PER_MINUTE)}알이 모두 떨어졌습니다. 1분이 지났습니다. 아래에 오늘의 1분 보관 카드가 열렸습니다.`);
};

a4Flip.addEventListener('click', () => {
  if (act4.flip()) engine.renderNow(stage4);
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

function updateAct4(): void {
  const phase = act4.phase;
  setText(a4Clock, phase === 'idle' ? '01:00.0' : formatClock(act4.remaining()));
  setText(a4Still, String(Math.round(act4.stillness)));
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

/** 추천 문구: 3막에서 고른 일의 다짐이 먼저, 그다음 기본 문구 */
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

// 탭을 떠나면 모든 루프 정지 (+ 1분 진행 중이었다면 고요함 지수 감점)
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    act4.distracted(12);
    engine.stop();
    sandAudio.pause();
  } else {
    engine.start();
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
  // 컨트롤 초기화
  document.querySelectorAll<HTMLInputElement>('input[name="a3-preset"]').forEach((i) => (i.checked = i.value === '47'));
  valueButtons.forEach((b) => b.setAttribute('aria-pressed', 'false'));
  document.querySelectorAll<HTMLInputElement>('input[name="a4-speed"]').forEach((i) => (i.checked = i.value === '1'));
  act4.setSpeed(1);
  cardPanel.hidden = true;
  a4CardLink.hidden = true;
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
// 엔진 시작
// ---------------------------------------------------------------------------

// 초기 상태 (3막 문장·4막 맥락·브리지·추천 문구)
updateAct3();
updateBridge2();

for (const st of stages) engine.add(st);
engine.onFrame = () => {
  updateAct1();
  appState.act2Flowed = act2.flowed;
  updateAct4();
  if (sandAudio.enabled) {
    let a = 0;
    for (const st of stages) if (st.visible) a += st.scene.activity();
    sandAudio.setActivity(Math.min(1, a));
  }
};
applyReduced(reduced);
engine.start();

// 캔버스 안 글자(알림 블록·가치 블록)에 필요한 한글 서브셋을 미리 불러온다
if ('fonts' in document) {
  const sample =
    NOTICES.map((n) => n.label + n.meta).join('') + VALUES.map((v) => v.short).join('') + '비어 있음 분 알';
  Promise.all([
    document.fonts.load(`600 14px ${FONT_SANS}`, sample),
    document.fonts.load(`600 12px ${FONT_SANS}`, sample),
    document.fonts.load(`500 10px ${FONT_MONO}`, '0123456789 grains/s FLOW'),
  ])
    .catch(() => undefined)
    .finally(() => {
      act2.setFontsReady();
      for (const st of stages) st.scene.touch(true);
    });
}

// 아직 화면에 오지 않은 무대는 한가할 때 미리 준비 (스크롤 중 끊김 방지)
type IdleWindow = { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
const idle = (cb: () => void): void => {
  const ric = (window as unknown as IdleWindow).requestIdleCallback;
  if (typeof ric === 'function') ric.call(window, cb, { timeout: 1500 });
  else window.setTimeout(cb, 600);
};
idle(() => {
  act2.prewarm();
  idle(() => act4.prewarm());
});
