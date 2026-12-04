// 1분의 무게 (ONE MINUTE) v4 — 수장고 작업대 위의 모래 표본
// 단일 HTML 한 장, 단일 공유 네이티브 WebGLRenderer(블룸 0) + 4개 구도별 3D 물리 표본 + 제작 노트.
// WebGL 비활성(--disable-webgl) 환경에서도 모든 조작·타이머·표본 카드 PNG 저장이 동일하게 동작한다.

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
import { detectTier, fmtCount, FONT_MONO, FONT_SANS, FONT_SERIF, GRAINS_PER_MINUTE } from './core/config';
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
import { Act4View, type HourglassPhase } from './three/act4View';
import { World3D } from './three/world';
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
  v4.onFocusChange = (focus) => world.setAct4Focus(focus);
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

  // 폴백 무대 클릭·키보드 접근성 연결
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
  if (on && a2Unblocked && !a2RevealShown) {
    revealAct2Flow(true);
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
// 소리 (기본 OFF) · 5막 제작 노트 도구 (물리 보기 · 빠른 체험 12초)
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
    announce(on ? '물리 보기: 충돌 경계와 실시간 수치를 표시합니다.' : '물리 보기를 껐습니다.');
    return on;
  },
});

const a4FastNote = $('#a4-fast-note');
const setFastToggle = bindToggle('toggle-fast', {
  initial: false,
  onChange: (on) => {
    act4.setSpeed(on ? 5 : 1);
    a4FastNote.hidden = !on;
    announce(on ? '4막 모래시계를 12초 빠른 체험으로 전환했습니다.' : '4막 모래시계를 실제 60초로 되돌렸습니다.');
    return on;
  },
});

// ---------------------------------------------------------------------------
// 1막: 석재 표본 트레이
// ---------------------------------------------------------------------------
const a1Caption = $('#a1-caption');
const fbA1 = $('#fb-a1');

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

  setText(a1Caption, `표본 01 · 1분 = ${fmtCount(GRAINS_PER_MINUTE)}알 · 현재 ${fmtCount(n)}알`);
  setText(fbA1, `쌓인 모래 ${fmtCount(n)}알`);

  appState.act1Grains = n;
  if (added !== appState.act1Added) {
    appState.act1Added = added;
    act2.setCarry(added);
  }
}

// ---------------------------------------------------------------------------
// 2막: 깔때기 목 + 5장 무광 종이 띠 (마지막 띠가 빠진 뒤 모래가 먼저 쏟아지고 문구 등장)
// ---------------------------------------------------------------------------
const stage2El = $('#stage-2');
const a2Clear = $('#a2-clear') as HTMLButtonElement;
const a2Reveal = $('#a2-reveal');
const fbA2 = $('#fb-a2');

const ACT2_FLOW_MSG = '비로소 시간이 흐릅니다.';
const ACT2_REVEAL_MIN_GRAINS = 12;

let a2Unblocked = false;
let a2FlowAtUnblock = 0;
let a2RevealShown = false;

function syncAct2StageA11y(remaining: number): void {
  if (remaining > 0) {
    stage2El.setAttribute(
      'aria-label',
      `투명 유리 깔때기 목에 종이 띠 ${remaining}장이 끼어 있습니다. 띠를 잡아 빼거나 Enter 또는 Space로 하나씩 뺍니다.`,
    );
  } else {
    stage2El.setAttribute('aria-label', '투명 유리 깔때기 목의 종이 띠가 모두 빠졌습니다.');
  }
}

function hideAct2Reveal(): void {
  a2Unblocked = false;
  a2RevealShown = false;
  a2Reveal.dataset.visible = 'false';
  a2Reveal.setAttribute('aria-hidden', 'true');
  a2Reveal.textContent = '';
  stage2El.removeAttribute('aria-describedby');
}

function revealAct2Flow(shouldAnnounce: boolean): void {
  if (a2RevealShown) return;
  a2RevealShown = true;
  a2Reveal.textContent = ACT2_FLOW_MSG;
  a2Reveal.removeAttribute('aria-hidden');
  a2Reveal.dataset.visible = 'true';
  stage2El.setAttribute('aria-describedby', 'a2-reveal');
  if (shouldAnnounce) {
    announce(ACT2_FLOW_MSG);
  }
}

a2Clear.addEventListener('click', () => {
  act2.clearOne();
  renderNow();
});

// 전역 Space 단축키: 이미 무대(#stage-2 등)나 버튼에서 처리된 경우 중복 실행 금지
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
  appState.clearedDistractions = NOTICES.length - remaining;
  a2Clear.disabled = remaining === 0;
  syncAct2StageA11y(remaining);
  setText(fbA2, remaining === 0 ? '모든 종이 띠가 빠져 모래가 흐릅니다' : `끼어 있는 종이 띠 ${remaining}장`);
  updateAct3();

  let revealedImmediately = false;
  if (remaining === 0) {
    if (reduced || !world.supported) {
      a2Unblocked = true;
      revealAct2Flow(false);
      revealedImmediately = true;
    } else if (!a2Unblocked) {
      // 문구가 바뀌기 전에 모래가 실제로 유리 목을 통과할 때까지 대기 (벽시계 폴백 금지)
      a2Unblocked = true;
      a2FlowAtUnblock = act2.flowed;
      a2RevealShown = false;
      a2Reveal.dataset.visible = 'false';
      a2Reveal.setAttribute('aria-hidden', 'true');
      a2Reveal.textContent = '';
      stage2El.removeAttribute('aria-describedby');
    }
  } else {
    hideAct2Reveal();
  }

  if (clearedIndex >= 0 && remaining < lastRemaining) {
    sandAudio.knock(1);
    if (remaining === 0) {
      announce(
        revealedImmediately
          ? `「${NOTICES[clearedIndex].label}」 종이 띠를 빼냈습니다. ${ACT2_FLOW_MSG}`
          : `「${NOTICES[clearedIndex].label}」 종이 띠를 빼냈습니다. 종이 띠가 모두 빠졌습니다.`,
      );
    } else {
      announce(`「${NOTICES[clearedIndex].label}」 종이 띠를 빼냈습니다. 남은 띠 ${remaining}장.`);
    }
  }
  lastRemaining = remaining;
};

function checkAct2PourReveal(): void {
  if (a2RevealShown || !a2Unblocked) return;
  const poured = act2.flowed - a2FlowAtUnblock;
  if (poured >= ACT2_REVEAL_MIN_GRAINS) {
    revealAct2Flow(true);
  }
}

// ---------------------------------------------------------------------------
// 3막: 정면 대칭 천칭 저울
// ---------------------------------------------------------------------------
const a3Subtitle = $('#a3-subtitle');
const a3Presets = $('#a3-presets');
const a3Values = $('#a3-values');
const a3Summary = $('#a3-summary');
const fbA3 = $('#fb-a3');
const valueButtons = new Map<string, HTMLButtonElement>();

PRESETS.forEach((p) => {
  const label = document.createElement('label');
  label.className = 'preset-chip';
  const input = document.createElement('input');
  input.type = 'radio';
  input.name = 'a3-preset';
  input.value = String(p.minutes);
  input.checked = p.minutes === 47;
  const span = document.createElement('span');
  span.className = 'num';
  span.textContent = p.label;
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
  btn.className = 'value-chip';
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
    if (M === 1) {
      return '1분은 가볍습니다. 저울이 거의 기울지 않을 만큼요. 왼쪽 접시에 활동을 올려 비교해 보세요.';
    }
    return `하루 ${Mtxt} 분량의 모래가 오른쪽 유리 접시를 끌어내립니다. 왼쪽 접시에 대신 할 수 있었던 일을 올려 보세요.`;
  }
  const names = joinKorean(items.map((v) => v.obj));
  if (S === M) {
    return `${withRo(names)} 하루 ${withJosa(Mtxt, '을', '를')} 온전히 채울 수 있습니다.`;
  }
  if (S < M) {
    return `하루 ${withJosa(Mtxt, '을', '를')} 비우면 ${withJosa(names, '을', '를')} 얻고도 ${withJosa(formatMinutes(M - S), '이', '가')} 남습니다.`;
  }
  return `${names}에는 ${withJosa(formatMinutes(S), '이', '가')} 필요합니다. 하루 ${withJosa(Mtxt, '을', '를')} 비워도 ${withJosa(formatMinutes(S - M), '이', '가')} 모자랍니다.`;
}

function updateAct3(): void {
  const M = act3.presetMinutes;
  const Mtxt = formatMinutes(M);
  const lm = act3.leftMinutes();

  setText(a3Subtitle, M === 1 ? '예시 · 1분' : `예시 · 하루 ${Mtxt}`);
  setText(a3Summary, act3Sentence());
  setText(fbA3, `오른쪽 ${Mtxt} · 왼쪽 ${lm > 0 ? formatMinutes(lm) : '0분'} · 기울기 ${(act3.beam.theta * 57.2958).toFixed(1)}°`);

  const ids = new Set(act3.selectedIds());
  appState.act3Minutes = M;
  appState.act3Picks = VALUES.filter((v) => ids.has(v.id)).map((v) => ({
    id: v.id,
    short: v.short,
    obj: v.obj,
    minutes: v.minutes,
  }));
  updateSuggestions();
}
act3.onChange = updateAct3;

// ---------------------------------------------------------------------------
// 4막: 순수한 성소 60초 모래시계 + 표본 카드
// ---------------------------------------------------------------------------
const act4Section = $('#act-4');
const a4Clock = $('#a4-clock');
const a4DoneLine = $('#a4-done-line');
const a4Flip = $('#a4-flip') as HTMLButtonElement;
const a4CardToggle = $('#a4-card-toggle') as HTMLButtonElement;
const fbA4 = $('#fb-a4');

const cardPanel = $('#card-panel');
const cardCanvas = $('#card-canvas') as HTMLCanvasElement;
const cardLine = $('#card-line') as HTMLInputElement;
const cardSave = $('#card-save') as HTMLButtonElement;
const cardSuggestions = $('#card-suggestions');
cardCanvas.width = CARD_W;
cardCanvas.height = CARD_H;
cardLine.value = LINE_SUGGESTIONS[0];

function clearPreviousCard(): void {
  appState.lastMinute = null;
  a4DoneLine.hidden = true;
  a4CardToggle.hidden = true;
  a4CardToggle.setAttribute('aria-expanded', 'false');
  a4CardToggle.textContent = '표본 카드 남기기';
  if (!cardPanel.hidden) {
    cardPanel.hidden = true;
    world.notifyLayoutChange();
  }
}

function updateAct4PhaseUI(phase: HourglassPhase): void {
  act4Section.dataset.phase = phase;
  const busy = phase === 'flipping' || phase === 'running';
  a4Flip.disabled = busy;
  a4Flip.textContent = phase === 'done' ? '다시 뒤집기' : '뒤집기';
}

act4.onPhase = (phase) => {
  updateAct4PhaseUI(phase);
  if (phase === 'flipping') {
    // 새 실행 시 이전 표본 카드 즉시 닫기
    clearPreviousCard();
    sandAudio.whoosh();
  } else if (phase === 'running') {
    clearPreviousCard();
    announce(act4.speed === 1 ? '60초가 시작되었습니다.' : '12초 빠른 체험이 시작되었습니다.');
  } else if (phase === 'idle') {
    clearPreviousCard();
  }
};

act4.onComplete = () => {
  sandAudio.chime();
  appState.lastMinute = {
    completedAt: new Date(),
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
  updateAct4PhaseUI('done');
  a4DoneLine.hidden = false;
  a4CardToggle.hidden = false;
  a4CardToggle.setAttribute('aria-expanded', 'false');
  void refreshCard();
  announce(`${fmtCount(GRAINS_PER_MINUTE)}알이 모두 내려왔습니다. 이제 화면을 놓아도 좋습니다.`);
};

a4Flip.addEventListener('click', () => {
  if (act4.flip()) renderNow();
});

a4CardToggle.addEventListener('click', () => {
  const open = cardPanel.hidden;
  cardPanel.hidden = !open;
  a4CardToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  a4CardToggle.textContent = open ? '표본 카드 닫기' : '표본 카드 남기기';
  world.notifyLayoutChange();
  if (open) {
    void refreshCard();
    cardPanel.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'nearest' });
    ($('#card-title') as HTMLElement).focus({ preventScroll: true });
  }
});

let lastA4ClockStr = '';
function updateAct4(): void {
  const phase = act4.phase;
  const clockStr = phase === 'idle' ? '01:00.0' : formatClock(act4.remaining());
  if (clockStr !== lastA4ClockStr) {
    lastA4ClockStr = clockStr;
    setText(a4Clock, clockStr);
    setText(fbA4, phase === 'idle' ? '60초 대기 중' : phase === 'done' ? '완료 · 00:00.0' : `진행 중 · ${clockStr}`);
  }
}

function cardData(): CardData | null {
  const m = appState.lastMinute;
  if (!m) return null;
  return {
    line: cardLine.value,
    completedAt: m.completedAt,
    cleared: m.cleared,
    total: m.total,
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
    announce('표본 카드를 PNG 파일로 저장했습니다.');
  } finally {
    cardSave.disabled = false;
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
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
  hideAct2Reveal();
  syncAct2StageA11y(NOTICES.length);
  document.querySelectorAll<HTMLInputElement>('input[name="a3-preset"]').forEach((i) => (i.checked = i.value === '47'));
  valueButtons.forEach((b) => b.setAttribute('aria-pressed', 'false'));
  setFastToggle(false);
  act4.setSpeed(1);
  a4FastNote.hidden = true;
  clearPreviousCard();
  cardLine.value = LINE_SUGGESTIONS[0];
  lineEdited = false;
  updateAct3();
  window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
  ($('#act1-title') as HTMLElement).setAttribute('tabindex', '-1');
  ($('#act1-title') as HTMLElement).focus({ preventScroll: true });
  announce('처음으로 돌아왔습니다.');
});

// ---------------------------------------------------------------------------
// 엔진 시작 및 상태 동기화
// ---------------------------------------------------------------------------
updateAct3();

const onTickFrame = () => {
  if (!world.supported || act1.visible) updateAct1();
  if (!world.supported || act2.visible) {
    appState.act2Flowed = act2.flowed;
    checkAct2PourReveal();
  }
  if (!world.supported) updateAct3();
  if (!world.supported || act4.visible) {
    updateAct4();
  } else if (act4View3D) {
    world.setAct4Focus(0);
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
    const sample = NOTICES.map((n) => n.label).join('') + VALUES.map((v) => v.short).join('') + '분 알 오늘의 표본';
    Promise.all([
      document.fonts.load(`600 48px ${FONT_SANS}`, sample),
      document.fonts.load(`500 48px ${FONT_SERIF}`, sample),
      document.fonts.load(`500 26px ${FONT_MONO}`, '0123456789'),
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
