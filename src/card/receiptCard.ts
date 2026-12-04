// 「오늘의 온전한 1분」 수장고 표본 카드 — 100% 브라우저 로컬 Canvas 생성, 서버 전송 없음
// 1080×1350(4:5) 논리 크기. 미리보기는 1×, PNG 저장은 2×(2160×2700) 고해상도.
// 석회지 도록(#E8E1D4) + 먹색(#22211D) + 탁한 먹색(#5B564D) + 산화 황동 인장(#806344) + 비발광 건조 규사 1,200알 바코드.

import {
  COLORS,
  fmtCount,
  FONT_MONO,
  FONT_SANS,
  FONT_SERIF,
  GRAINS_PER_MINUTE,
  SAND_TONES,
  SECONDS_PER_GRAIN,
} from '../core/config';
import { formatDateTime, formatMinutes, pad2, TAU } from '../core/util';
import { pickTone } from '../physics/sandSprites';

const MINUTE_GRAINS = `${fmtCount(GRAINS_PER_MINUTE)}알`;
const GRAINS_PER_SECOND = Math.round(GRAINS_PER_MINUTE / 60);

export interface CardData {
  line: string;
  completedAt: Date;
  cleared: number;
  total: number;
  speedPath: (1 | 5)[];
  elapsed: number;
  act1Grains: number;
  act3Minutes: number;
  act3Picks: { short: string; minutes: number }[];
}

export type SpeedMode = 'x1' | 'x5' | 'mixed';

export function speedMode(path: readonly (1 | 5)[]): SpeedMode {
  if (path.length > 1) return 'mixed';
  return path[0] === 5 ? 'x5' : 'x1';
}

export function cardSubtitle(data: Pick<CardData, 'speedPath' | 'elapsed'>): string {
  const mode = speedMode(data.speedPath);
  if (mode === 'x1') return '60초 동안, 아무것도 하지 않았습니다.';
  if (mode === 'x5') return `${MINUTE_GRAINS}의 1분을 12초 동안 지켜보았습니다.`;
  return `${MINUTE_GRAINS}의 1분을 ${data.elapsed.toFixed(1)}초 동안 지켜보았습니다.`;
}

export function cardModeText(data: Pick<CardData, 'speedPath' | 'elapsed'>): string {
  const mode = speedMode(data.speedPath);
  if (mode === 'x1') return '실제 60초';
  if (mode === 'x5') return '빠른 체험 12초';
  return `혼합 · 실제 ${data.elapsed.toFixed(1)}초`;
}

export function cardSandText(grains: number): string {
  return `${fmtCount(grains)}알 · ${(grains * SECONDS_PER_GRAIN).toFixed(1)}초`;
}

export function cardDayText(data: Pick<CardData, 'act3Minutes' | 'act3Picks'>): { main: string; note: string } {
  const M = data.act3Minutes;
  const picks = data.act3Picks;
  if (picks.length === 0) return { main: `하루 ${formatMinutes(M)}`, note: '고른 일 없음' };
  const S = picks.reduce((a, p) => a + p.minutes, 0);
  const main = `${formatMinutes(M)} · ${picks[0].short}${picks.length > 1 ? ` 외 ${picks.length - 1}` : ''}`;
  const note = S === M ? '꼭 맞음' : S < M ? `${formatMinutes(M - S)} 남음` : `${formatMinutes(S - M)} 모자람`;
  return { main, note };
}

export const CARD_W = 1080;
export const CARD_H = 1350;

export const LINE_SUGGESTIONS = [
  '잠들기 전 10분은 폰 내려놓기',
  '알림은 하루 세 번만 몰아서 보기',
  '밥 먹는 동안에는 화면 덮어 두기',
];

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function serial(d: Date): string {
  return `No. ${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}`;
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  const push = (s: string) => {
    if (lines.length < maxLines) lines.push(s);
  };
  for (const w of words) {
    const tryLine = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(tryLine).width <= maxW) {
      cur = tryLine;
      continue;
    }
    if (cur) push(cur);
    if (ctx.measureText(w).width <= maxW) {
      cur = w;
    } else {
      let piece = '';
      for (const ch of w) {
        if (ctx.measureText(piece + ch).width > maxW) {
          push(piece);
          piece = ch;
        } else piece += ch;
      }
      cur = piece;
    }
  }
  if (cur) push(cur);
  if (lines.length === maxLines) {
    const last = lines[maxLines - 1];
    if (ctx.measureText(last).width > maxW) lines[maxLines - 1] = last.slice(0, -1) + '…';
  }
  return lines;
}

async function ensureFonts(text: string): Promise<void> {
  if (!('fonts' in document)) return;
  try {
    await Promise.all([
      document.fonts.load(`600 72px ${FONT_SERIF}`, text + '오늘의 1분 표본'),
      document.fonts.load(`600 50px ${FONT_SERIF}`, text),
      document.fonts.load(
        `400 28px ${FONT_SANS}`,
        `60초 동안 아무것도 하지 않았습니다 ${MINUTE_GRAINS}의 1분을 12초 지켜보았습니다 완료 시각 쌓인 모래 빼낸 띠 하루의 무게 지켜본 시간 실제 빠른 체험 남음 모자람 꼭 맞음 고른 일 없음 외 0123456789,.`,
      ),
      document.fonts.load(`500 22px ${FONT_MONO}`, 'ONE MINUTE 0123456789 No.'),
    ]);
  } catch {
    /* 오프라인이면 시스템 글꼴로 그린다 */
  }
}

function arcText(
  g: CanvasRenderingContext2D,
  text: string,
  radius: number,
  center: number,
  top: boolean,
  tracking: number,
): void {
  const chars = [...text];
  const widths = chars.map((c) => g.measureText(c).width);
  const total = widths.reduce((a, w) => a + w, 0) + tracking * (chars.length - 1);
  const dir = top ? 1 : -1;
  let a = center - (dir * total) / (2 * radius);
  for (let k = 0; k < chars.length; k++) {
    const mid = a + (dir * widths[k]) / (2 * radius);
    g.save();
    if (top) {
      g.rotate(mid + Math.PI / 2);
      g.fillText(chars[k], 0, -radius);
    } else {
      g.rotate(mid - Math.PI / 2);
      g.fillText(chars[k], 0, radius);
    }
    g.restore();
    a += (dir * (widths[k] + tracking)) / radius;
  }
}

/** 수장고 산화 황동·갈색 안료 도장 (종이 위 잉크 질감) */
function drawStamp(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, d: Date, rnd: () => number): void {
  const size = Math.ceil(r * 2 + 20);
  const off = document.createElement('canvas');
  const scale = ctx.getTransform().a || 1;
  off.width = Math.ceil(size * scale);
  off.height = Math.ceil(size * scale);
  const g = off.getContext('2d');
  if (!g) return;
  g.scale(scale, scale);
  g.translate(size / 2, size / 2);

  const ink = COLORS.brass;
  g.strokeStyle = ink;
  g.fillStyle = ink;
  g.lineWidth = 4.5;
  g.beginPath();
  g.arc(0, 0, r - 3, 0, TAU);
  g.stroke();
  g.lineWidth = 1.8;
  g.beginPath();
  g.arc(0, 0, r - 15, 0, TAU);
  g.stroke();
  g.beginPath();
  g.arc(0, 0, r * 0.5, 0, TAU);
  g.stroke();

  g.font = `600 ${Math.round(r * 0.112)}px ${FONT_MONO}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const rr = r - 33;
  const date = `${d.getFullYear()}.${pad2(d.getMonth() + 1)}.${pad2(d.getDate())}`;
  arcText(g, 'ONE MINUTE · 60 SECONDS', rr, -Math.PI / 2, true, r * 0.018);
  arcText(g, `${fmtCount(GRAINS_PER_MINUTE)} GRAINS · ${date}`, rr, Math.PI / 2, false, r * 0.018);

  for (const a of [0, Math.PI]) {
    g.beginPath();
    g.arc(Math.cos(a) * rr, Math.sin(a) * rr, r * 0.026, 0, TAU);
    g.fill();
  }

  const hh = r * 0.28;
  const hw = r * 0.19;
  g.lineWidth = 2.8;
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(-hw, -hh);
  g.lineTo(hw, -hh);
  g.lineTo(hw * 0.12, -hh * 0.02);
  g.lineTo(hw, hh);
  g.lineTo(-hw, hh);
  g.lineTo(-hw * 0.12, -hh * 0.02);
  g.closePath();
  g.stroke();
  g.beginPath();
  g.moveTo(-hw * 0.72, hh - 2);
  g.lineTo(0, hh * 0.38);
  g.lineTo(hw * 0.72, hh - 2);
  g.closePath();
  g.fill();
  g.lineWidth = 3.5;
  g.beginPath();
  g.moveTo(-hw - 7, -hh - 4);
  g.lineTo(hw + 7, -hh - 4);
  g.moveTo(-hw - 7, hh + 4);
  g.lineTo(hw + 7, hh + 4);
  g.stroke();

  // 종이 위 도장 잉크의 미세한 여백 결
  g.globalCompositeOperation = 'destination-out';
  for (let k = 0; k < 850; k++) {
    const a = rnd() * TAU;
    const dist = Math.sqrt(rnd()) * r;
    const s = rnd() * 2.1 + 0.3;
    g.globalAlpha = 0.3 + rnd() * 0.6;
    g.beginPath();
    g.arc(Math.cos(a) * dist, Math.sin(a) * dist, s, 0, TAU);
    g.fill();
  }
  g.globalAlpha = 1;
  g.globalCompositeOperation = 'source-over';

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-0.14);
  ctx.globalAlpha = 0.85;
  ctx.drawImage(off, -size / 2, -size / 2, size, size);
  ctx.restore();
}

export async function renderCard(canvas: HTMLCanvasElement, data: CardData, scale = 1): Promise<void> {
  const line = data.line.trim() || LINE_SUGGESTIONS[0];
  await ensureFonts(line);
  canvas.width = CARD_W * scale;
  canvas.height = CARD_H * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  const rnd = mulberry32(Math.floor(data.completedAt.getTime() / 1000));
  const M = 76;
  const W = CARD_W;

  // 석회지 도록 바탕 (#E8E1D4)
  ctx.fillStyle = COLORS.paper;
  ctx.fillRect(0, 0, W, CARD_H);

  // 아카이벌 코튼 석회지 미세 섬유 결
  for (let k = 0; k < 420; k++) {
    const x = rnd() * W;
    const y = rnd() * CARD_H;
    const len = 8 + rnd() * 22;
    ctx.fillStyle = rnd() > 0.5 ? 'rgba(91, 86, 77, 0.04)' : 'rgba(255, 252, 244, 0.14)';
    ctx.fillRect(x, y, len, 1.5);
  }

  // 절제된 이중 석회지 헤어라인 테두리 (#CEC6B6)
  ctx.strokeStyle = COLORS.lineLight;
  ctx.lineWidth = 2;
  ctx.strokeRect(32, 32, W - 64, CARD_H - 64);
  ctx.lineWidth = 1;
  ctx.strokeRect(42, 42, W - 84, CARD_H - 84);

  // 상단 도록 번호
  ctx.fillStyle = COLORS.inkMuted;
  ctx.font = `500 22px ${FONT_MONO}`;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillText('표본 기록 · ONE MINUTE', M, 102);
  ctx.textAlign = 'right';
  ctx.fillText(serial(data.completedAt), W - M, 102);

  ctx.strokeStyle = COLORS.lineLight;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(M, 128);
  ctx.lineTo(W - M, 128);
  ctx.stroke();

  // 명조 제목
  ctx.textAlign = 'left';
  ctx.fillStyle = COLORS.ink;
  ctx.font = `600 70px ${FONT_SERIF}`;
  ctx.fillText('오늘의 1분 표본', M, 232);

  ctx.fillStyle = COLORS.inkMuted;
  ctx.font = `400 28px ${FONT_SANS}`;
  ctx.fillText(cardSubtitle(data), M, 286);

  // 한 줄 기록 (명조, 1~3줄)
  ctx.fillStyle = COLORS.ink;
  ctx.font = `500 48px ${FONT_SERIF}`;
  const indent = 52;
  const lines = wrap(ctx, line, W - M * 2 - indent - 6, 3);
  const lh = 72;
  const capH = 38;
  const regionTop = 342;
  const regionBottom = 592;
  const blockH = capH + (lines.length - 1) * lh;
  const firstBase = Math.round(regionTop + (regionBottom - regionTop - blockH) / 2 + capH);
  lines.forEach((l, k) => ctx.fillText(l, M + indent, firstBase + k * lh));
  const quoteEnd = firstBase + (lines.length - 1) * lh;

  ctx.fillStyle = COLORS.brass;
  ctx.font = `600 92px ${FONT_SERIF}`;
  ctx.fillText('“', M - 4, firstBase + 6);

  // 구분선
  const tableTop = Math.max(quoteEnd + 66, 610);
  ctx.strokeStyle = COLORS.lineLight;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(M, tableTop);
  ctx.lineTo(W - M, tableTop);
  ctx.stroke();

  // 기록 표 (고요함 지수 제거 — 정직한 표본 기록 5행)
  const day = cardDayText(data);
  const rows: [string, string, string][] = [
    ['완료 시각', formatDateTime(data.completedAt), ''],
    ['쌓인 모래', cardSandText(data.act1Grains), ''],
    ['빼낸 띠', `${data.cleared} / ${data.total}`, ''],
    ['하루의 무게', day.main, day.note],
    ['지켜본 시간', cardModeText(data), ''],
  ];
  const rowH = 62;
  const valueX = M + 216;
  const stampLeft = W - M - 144 - 134;
  rows.forEach(([k, v, note], idx) => {
    const y = tableTop + 68 + idx * rowH;
    ctx.textAlign = 'left';
    ctx.fillStyle = COLORS.inkMuted;
    ctx.font = `400 25px ${FONT_SANS}`;
    ctx.fillText(k, M, y);

    ctx.fillStyle = COLORS.ink;
    const maxW = (y > tableTop + 20 && y < tableTop + 340 ? stampLeft - 18 : W - M) - valueX;
    ctx.font = `400 21px ${FONT_SANS}`;
    const nw = note ? ctx.measureText(note).width + 12 : 0;
    let size = 30;
    ctx.font = `600 ${size}px ${FONT_SANS}`;
    while (size > 20 && ctx.measureText(v).width + nw > maxW) {
      size -= 1;
      ctx.font = `600 ${size}px ${FONT_SANS}`;
    }
    ctx.fillText(v, valueX, y);
    if (note) {
      const vw = ctx.measureText(v).width;
      ctx.font = `400 21px ${FONT_SANS}`;
      ctx.fillStyle = COLORS.inkMuted;
      ctx.fillText(note, valueX + vw + 12, y);
    }
  });

  // 건조 규사 1,200알 바코드 (60열 × 20알)
  const bandTop = tableTop + 68 + rows.length * rowH + 34;
  const cols = 60;
  const rowsN = GRAINS_PER_SECOND;
  const gapX = (W - M * 2) / cols;
  const gapY = 92 / rowsN;
  for (let cIdx = 0; cIdx < cols; cIdx++) {
    for (let rIdx = 0; rIdx < rowsN; rIdx++) {
      const x = M + gapX * (cIdx + 0.5) + (rnd() - 0.5) * 3.0;
      const y = bandTop + rIdx * gapY + (rnd() - 0.5) * 1.5;
      ctx.fillStyle = SAND_TONES[pickTone(rnd())];
      ctx.beginPath();
      ctx.arc(x, y, 1.5 + rnd() * 0.9, 0, TAU);
      ctx.fill();
    }
  }
  ctx.fillStyle = COLORS.inkMuted;
  ctx.font = `500 18px ${FONT_MONO}`;
  ctx.textAlign = 'left';
  ctx.fillText(
    `${fmtCount(GRAINS_PER_MINUTE)} GRAINS · 60s × ${GRAINS_PER_SECOND}/s`,
    M,
    bandTop + (rowsN - 1) * gapY + 9 + 24,
  );

  // 산화 황동 표본 도장
  drawStamp(ctx, W - M - 144, tableTop + 178, 134, data.completedAt, rnd);

  // 꼬리말
  const footY = CARD_H - 118;
  ctx.strokeStyle = COLORS.lineLight;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(M, footY - 42);
  ctx.lineTo(W - M, footY - 42);
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.fillStyle = COLORS.ink;
  ctx.font = `500 24px ${FONT_SERIF}`;
  ctx.fillText('1분의 무게 · 수장고 작업대 위의 모래 표본', M, footY);
  ctx.fillStyle = COLORS.inkMuted;
  ctx.font = `400 19px ${FONT_SANS}`;
  ctx.fillText('이 카드는 브라우저 안에서만 생성되며 외부로 전송되지 않습니다.', M, footY + 36);
}

/** 2× 고해상도로 그려 PNG 파일로 내려받기 (100% 브라우저 로컬 Blob URL) */
export async function downloadCard(data: CardData): Promise<void> {
  const cv = document.createElement('canvas');
  await renderCard(cv, data, 2);
  const blob: Blob | null = await new Promise((res) => cv.toBlob(res, 'image/png'));
  if (!blob) return;
  const url = URL.createObjectURL(blob);
  const d = data.completedAt;
  const a = document.createElement('a');
  a.href = url;
  a.download = `one-minute-specimen-${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(
    d.getHours(),
  )}${pad2(d.getMinutes())}.png`;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}
