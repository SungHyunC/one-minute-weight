// 1분의 무게 (ONE MINUTE) — 진입점
// 단일 페이지: 5막 스크롤, 막마다 캔버스 물리 무대 하나, 하나의 rAF 엔진 루프.

import './styles.css';
import { sandAudio } from './audio/sandAudio';
import { CARD_H, CARD_W, downloadCard, LINE_SUGGESTIONS, renderCard, type CardData } from './card/receiptCard';
import { detectTier, FONT_MONO, FONT_SANS, GRAINS_PER_MINUTE } from './core/config';
import { Engine, Stage } from './core/stage';
import { announce, appState } from './core/state';
import { $, formatClock, formatDateTime, formatMinutes, joinKorean, safeStorage, setText, withJosa } from './core/util';
import { Act1Fall } from './scenes/act1Fall';
import { Act2Wall, NOTICES } from './scenes/act2Wall';
import { Act3Balance, PRESETS, VALUES } from './scenes/act3Balance';
import { Act4Hourglass, PHRASES, type HourglassPhase } from './scenes/act4Hourglass';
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
const a1Sec = $('#a1-sec');
const a1Bar = $('#a1-bar');
$('#a1-handful').addEventListener('click', () => {
  act1.addHandful();
  engine.renderNow(stage1);
});

function updateAct1(): void {
  const n = act1.grainCount();
  setText(a1Count, String(n));
  setText(a1Sec, act1.secondsWorth().toFixed(1));
  const t = `scaleX(${Math.min(1, n / GRAINS_PER_MINUTE).toFixed(4)})`;
  if (a1Bar.style.transform !== t) a1Bar.style.transform = t;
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
    if (M === 1) return '1분은 가볍습니다. 저울이 거의 기울지 않을 만큼요. 그런데 이 1분이 하루에 몇 번이나 모일까요?';
    return `하루 ${Mtxt}, 모래 ${act3.targetGrains()}알이 오른쪽 접시를 끌어내립니다. 왼쪽 접시에 그 시간으로 할 수 있었던 일을 올려 보세요.`;
  }
  const names = joinKorean(items.map((v) => v.obj));
  const tol = Math.max(3, M * 0.12);
  if (Math.abs(S - M) <= tol) return `하루 ${Mtxt}의 알림을 비우면, ${withJosa(names, '을', '를')} 얻습니다.`;
  if (S < M) {
    return `하루 ${Mtxt}의 알림을 비우면, ${withJosa(names, '을', '를')} 얻고도 ${formatMinutes(M - S)}이 남습니다.`;
  }
  return `${names}에는 ${formatMinutes(S)}이 필요합니다. 하루 ${withJosa(Mtxt, '으로는', '로는')} 아직 닿지 않는 무게예요.`;
}

function updateAct3(): void {
  setText(a3Summary, act3Sentence());
  const lm = act3.leftMinutes();
  setText(
    a3Weights,
    `오른쪽 ${formatMinutes(act3.presetMinutes)} · 모래 ${act3.grainsInPan()}/${act3.targetGrains()}알   왼쪽 ${lm > 0 ? formatMinutes(lm) : '0분'}   기울기 ${(act3.beam.theta * 57.2958).toFixed(1)}°`,
  );
}
act3.onChange = updateAct3;
updateAct3();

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
  } else if (phase === 'running') {
    announce(act4.speed === 1 ? '1분이 시작되었습니다.' : '5배속으로 1분이 시작되었습니다.');
  } else if (phase === 'idle') {
    setPhrase(-2, '모래시계를 뒤집으면, 1분이 시작됩니다.');
  }
};

act4.onComplete = () => {
  sandAudio.chime();
  appState.lastMinute = {
    completedAt: new Date(),
    stillness: Math.round(act4.stillness),
    cleared: appState.clearedDistractions,
    total: appState.totalDistractions,
    speed: act4.speed,
  };
  setPhrase(3, PHRASES[3]);
  cardPanel.hidden = false;
  a4CardLink.hidden = false;
  void refreshCard();
  announce('1분이 지났습니다. 아래에 오늘의 1분 보관 카드가 열렸습니다.');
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
    speed: m.speed,
  };
}

let cardTimer = 0;
async function refreshCard(): Promise<void> {
  const data = cardData();
  if (!data) return;
  setText($('#card-time'), formatDateTime(data.completedAt));
  setText($('#card-cleared'), `${data.cleared} / ${data.total}`);
  setText($('#card-still'), `${data.stillness} / 100`);
  await renderCard(cardCanvas, data, 1);
}

cardLine.addEventListener('input', () => {
  window.clearTimeout(cardTimer);
  cardTimer = window.setTimeout(() => void refreshCard(), 160);
});

LINE_SUGGESTIONS.forEach((s) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'suggestion';
  b.textContent = s;
  b.addEventListener('click', () => {
    cardLine.value = s;
    void refreshCard();
  });
  cardSuggestions.appendChild(b);
});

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
  phraseShown = -3;
  setPhrase(-2, '모래시계를 뒤집으면, 1분이 시작됩니다.');
  updateAct3();
  window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
  ($('#act1-title') as HTMLElement).setAttribute('tabindex', '-1');
  ($('#act1-title') as HTMLElement).focus({ preventScroll: true });
  announce('처음으로 돌아왔습니다. 모든 모래를 다시 쌓기 시작합니다.');
});

// ---------------------------------------------------------------------------
// 엔진 시작
// ---------------------------------------------------------------------------

for (const st of stages) engine.add(st);
engine.onFrame = () => {
  updateAct1();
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
