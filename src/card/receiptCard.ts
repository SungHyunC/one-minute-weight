// 「오늘의 온전한 1분」 보관 카드 — 100% 브라우저 로컬 Canvas 생성, 서버 전송 없음
// 1080×1350(4:5) 논리 크기. 미리보기는 1×, PNG 저장은 2×(2160×2700) 고해상도.

import { COLORS, fmtCount, FONT_MONO, FONT_SANS, GRAINS_PER_MINUTE, SAND_TONES, SECONDS_PER_GRAIN } from '../core/config';
import { formatDateTime, formatMinutes, pad2, TAU } from '../core/util';
import { pickTone } from '../physics/sandSprites';

/** '1,200알' — 카드의 모든 알 수 표기 */
const MINUTE_GRAINS = `${fmtCount(GRAINS_PER_MINUTE)}알`;
/** 1초에 흐르는 알 수 (바코드 한 열) */
const GRAINS_PER_SECOND = Math.round(GRAINS_PER_MINUTE / 60);

export interface CardData {
  line: string;
  completedAt: Date;
  cleared: number;
  total: number;
  stillness: number;
  /** 1분 동안 실제로 쓴 배속 순서 (예: [1], [5], [1, 5]) */
  speedPath: (1 | 5)[];
  /** 실제로 흐른 시간(초) */
  elapsed: number;
  /** 1막: 쌓인 모래 */
  act1Grains: number;
  /** 3막: 흘려보낸 하루 시간(분)과 왼쪽 접시에 올린 일(짧은 이름 · 분) */
  act3Minutes: number;
  act3Picks: { short: string; minutes: number }[];
}

export type SpeedMode = 'x1' | 'x5' | 'mixed';

export function speedMode(path: readonly (1 | 5)[]): SpeedMode {
  if (path.length > 1) return 'mixed';
  return path[0] === 5 ? 'x5' : 'x1';
}

/** 카드 머리말: 실제 배속·체험 시간 그대로 */
export function cardSubtitle(data: Pick<CardData, 'speedPath' | 'elapsed'>): string {
  const mode = speedMode(data.speedPath);
  if (mode === 'x1') return '60초 동안, 아무것도 하지 않았습니다.';
  if (mode === 'x5') return `${MINUTE_GRAINS}의 1분을 12초 동안 온전히 지켜보았습니다.`;
  return `${MINUTE_GRAINS}의 1분을 ${data.elapsed.toFixed(1)}초 동안 지켜보았습니다.`;
}

/** 모드 행: 1× · 실제 60초 / 5× · 빠른 체험 12초 / 혼합 1×→5× · 실제 28.4초 */
export function cardModeText(data: Pick<CardData, 'speedPath' | 'elapsed'>): string {
  const mode = speedMode(data.speedPath);
  if (mode === 'x1') return '1× · 실제 60초';
  if (mode === 'x5') return '5× · 빠른 체험 12초';
  return `혼합 ${data.speedPath.map((v) => `${v}×`).join('→')} · 실제 ${data.elapsed.toFixed(1)}초`;
}

/** 1막 행: 1,236알 · 61.8초 */
export function cardSandText(grains: number): string {
  return `${fmtCount(grains)}알 · ${(grains * SECONDS_PER_GRAIN).toFixed(1)}초`;
}

/** 3막 행: 본문(47분 → 책 15쪽 외 1)과 덧말(3분 모자람 / 2분 남음 / 꼭 맞음) */
export function cardDayText(data: Pick<CardData, 'act3Minutes' | 'act3Picks'>): { main: string; note: string } {
  const M = data.act3Minutes;
  const picks = data.act3Picks;
  if (picks.length === 0) return { main: `하루 ${formatMinutes(M)}`, note: '고른 일 없음' };
  const S = picks.reduce((a, p) => a + p.minutes, 0);
  const main = `${formatMinutes(M)} → ${picks[0].short}${picks.length > 1 ? ` 외 ${picks.length - 1}` : ''}`;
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

/** 결정적 난수 (미리보기와 PNG 의 모래 무늬가 같도록) */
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

/** 한국어 줄바꿈: 공백 단위로 끊고, 한 단어가 너무 길면 글자 단위로 */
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
      document.fonts.load(`700 76px ${FONT_SANS}`, text + '오늘의 온전한 1분'),
      document.fonts.load(`600 54px ${FONT_SANS}`, text),
      document.fonts.load(
        `400 30px ${FONT_SANS}`,
        `60초 동안 아무것도 하지 않았습니다 ${MINUTE_GRAINS}의 1분을 12초 온전히 지켜보았습니다 완료 시각 쌓인 모래 치운 방해 하루의 무게 고요함 지수 지켜본 시간 혼합 실제 빠른 체험 남음 모자람 꼭 맞음 고른 일 없음 외 0123456789,.`,
      ),
      document.fonts.load(`500 24px ${FONT_MONO}`, 'ONE MINUTE 0123456789 No.'),
    ]);
  } catch {
    /* 오프라인이면 시스템 글꼴로 그린다 */
  }
}

/**
 * 원 둘레에 글자를 배치한다.
 * top=true  : 위쪽 호, 글자 윗면이 바깥을 향함 (시계 방향으로 진행)
 * top=false : 아래쪽 호, 글자 윗면이 중심을 향함 (반시계 방향으로 진행) → 둘 다 왼→오로 읽힘
 */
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

/** 모래시계 도장 (도장 잉크 질감 포함) */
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
  const ink = COLORS.gold;
  g.strokeStyle = ink;
  g.fillStyle = ink;
  g.lineWidth = 5;
  g.beginPath();
  g.arc(0, 0, r - 3, 0, TAU);
  g.stroke();
  g.lineWidth = 2;
  g.beginPath();
  g.arc(0, 0, r - 16, 0, TAU);
  g.stroke();
  g.beginPath();
  g.arc(0, 0, r * 0.5, 0, TAU);
  g.stroke();

  // 둘레 글자: 위 호(바깥 방향)와 아래 호(안쪽 방향) 모두 왼쪽→오른쪽으로 읽히게
  g.font = `600 ${Math.round(r * 0.115)}px ${FONT_MONO}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const rr = r - 34;
  const date = `${d.getFullYear()}.${pad2(d.getMonth() + 1)}.${pad2(d.getDate())}`;
  arcText(g, 'ONE MINUTE · 60 SECONDS', rr, -Math.PI / 2, true, r * 0.018);
  arcText(g, `${fmtCount(GRAINS_PER_MINUTE)} GRAINS · ${date}`, rr, Math.PI / 2, false, r * 0.018);
  // 위·아래 호를 가르는 양옆 점
  for (const a of [0, Math.PI]) {
    g.beginPath();
    g.arc(Math.cos(a) * rr, Math.sin(a) * rr, r * 0.028, 0, TAU);
    g.fill();
  }

  // 가운데 모래시계 기호
  const hh = r * 0.3;
  const hw = r * 0.2;
  g.lineWidth = 3;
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
  g.moveTo(-hw * 0.75, hh - 2);
  g.lineTo(0, hh * 0.38);
  g.lineTo(hw * 0.75, hh - 2);
  g.closePath();
  g.fill();
  g.lineWidth = 4;
  g.beginPath();
  g.moveTo(-hw - 8, -hh - 4);
  g.lineTo(hw + 8, -hh - 4);
  g.moveTo(-hw - 8, hh + 4);
  g.lineTo(hw + 8, hh + 4);
  g.stroke();

  // 도장 잉크가 덜 묻은 자국 (구멍)
  g.globalCompositeOperation = 'destination-out';
  for (let k = 0; k < 900; k++) {
    const a = rnd() * TAU;
    const dist = Math.sqrt(rnd()) * r;
    const s = rnd() * 2.2 + 0.3;
    g.globalAlpha = 0.35 + rnd() * 0.65;
    g.beginPath();
    g.arc(Math.cos(a) * dist, Math.sin(a) * dist, s, 0, TAU);
    g.fill();
  }
  g.globalAlpha = 1;
  g.globalCompositeOperation = 'source-over';

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-0.17);
  ctx.globalAlpha = 0.88;
  ctx.globalCompositeOperation = 'source-over';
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
  const M = 72;
  const W = CARD_W;

  // 미드나잇 옵시디언 & 샴페인 골드 아카이브 카드 배경
  const bg = ctx.createLinearGradient(0, 0, W, CARD_H);
  bg.addColorStop(0, '#0C0D15');
  bg.addColorStop(0.55, '#111019');
  bg.addColorStop(1, '#08090E');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, CARD_H);

  // 은은한 샴페인 스포트라이트 빛무리
  const aura = ctx.createRadialGradient(W * 0.78, 280, 20, W * 0.78, 280, 620);
  aura.addColorStop(0, 'rgba(230, 184, 115, 0.13)');
  aura.addColorStop(0.55, 'rgba(200, 138, 68, 0.04)');
  aura.addColorStop(1, 'rgba(8, 9, 14, 0)');
  ctx.fillStyle = aura;
  ctx.fillRect(0, 0, W, CARD_H);

  // 이중 샴페인 골드 헤어라인 테두리
  ctx.strokeStyle = 'rgba(230, 184, 115, 0.34)';
  ctx.lineWidth = 2;
  ctx.strokeRect(28, 28, W - 56, CARD_H - 56);
  ctx.strokeStyle = 'rgba(230, 184, 115, 0.12)';
  ctx.lineWidth = 1;
  ctx.strokeRect(38, 38, W - 76, CARD_H - 76);

  // 머리글
  ctx.fillStyle = COLORS.gold;
  ctx.font = `600 24px ${FONT_MONO}`;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillText('ONE MINUTE', M, 98);
  ctx.textAlign = 'right';
  ctx.fillStyle = COLORS.muted;
  ctx.font = `500 22px ${FONT_MONO}`;
  ctx.fillText(serial(data.completedAt), W - M, 98);
  ctx.strokeStyle = 'rgba(230, 184, 115, 0.42)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(M, 124);
  ctx.lineTo(W - M, 124);
  ctx.stroke();

  // 제목
  ctx.textAlign = 'left';
  ctx.fillStyle = COLORS.ink;
  ctx.font = `700 76px ${FONT_SANS}`;
  ctx.fillText('오늘의 온전한 1분', M, 228);
  ctx.fillStyle = COLORS.muted;
  ctx.font = `400 30px ${FONT_SANS}`;
  ctx.fillText(cardSubtitle(data), M, 284);

  // 한 줄 다짐 (1~3줄) — 제목과 기록 표 사이 영역에서 세로 가운데
  ctx.fillStyle = COLORS.ink;
  ctx.font = `600 54px ${FONT_SANS}`;
  const indent = 58;
  const lines = wrap(ctx, line, W - M * 2 - indent - 6, 3);
  const lh = 74;
  const capH = 40;
  const regionTop = 336;
  const regionBottom = 584;
  const blockH = capH + (lines.length - 1) * lh;
  const firstBase = Math.round(regionTop + (regionBottom - regionTop - blockH) / 2 + capH);
  lines.forEach((l, k) => ctx.fillText(l, M + indent, firstBase + k * lh));
  const quoteEnd = firstBase + (lines.length - 1) * lh;
  // 여는 따옴표는 첫 줄 왼쪽 위에 걸어 둔다
  ctx.fillStyle = COLORS.sand[1];
  ctx.font = `700 104px ${FONT_SANS}`;
  ctx.fillText('“', M - 4, firstBase + 6);

  // 구분선
  const tableTop = Math.max(quoteEnd + 64, 600);
  ctx.strokeStyle = COLORS.line;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(M, tableTop);
  ctx.lineTo(W - M, tableTop);
  ctx.stroke();

  // 기록 표 — 막마다 이어진 기록 (1막 모래 → 2막 방해 → 3막 하루 → 4막 고요함·배속)
  const day = cardDayText(data);
  const rows: [string, string, string][] = [
    ['완료 시각', formatDateTime(data.completedAt), ''],
    ['쌓인 모래', cardSandText(data.act1Grains), ''],
    ['치운 방해', `${data.cleared} / ${data.total}`, ''],
    ['하루의 무게', day.main, day.note],
    ['고요함 지수', `${Math.round(data.stillness)} / 100`, ''],
    ['지켜본 시간', cardModeText(data), ''],
  ];
  const rowH = 56;
  const valueX = M + 230;
  // 도장(오른쪽) 영역과 겹치지 않는 값 최대 폭
  const stampLeft = W - M - 150 - 138;
  rows.forEach(([k, v, note], idx) => {
    const y = tableTop + 66 + idx * rowH;
    ctx.textAlign = 'left';
    ctx.fillStyle = COLORS.muted;
    ctx.font = `400 26px ${FONT_SANS}`;
    ctx.fillText(k, M, y);
    ctx.fillStyle = COLORS.ink;
    // 값(+덧말)이 길면 글자 크기를 줄여 도장과 겹치지 않게 한 줄에 맞춘다
    const maxW = (y > tableTop + 20 && y < tableTop + 330 ? stampLeft - 18 : W - M) - valueX;
    ctx.font = `400 21px ${FONT_SANS}`;
    const nw = note ? ctx.measureText(note).width + 12 : 0;
    let size = 32;
    ctx.font = `600 ${size}px ${FONT_SANS}`;
    while (size > 20 && ctx.measureText(v).width + nw > maxW) {
      size -= 1;
      ctx.font = `600 ${size}px ${FONT_SANS}`;
    }
    ctx.fillText(v, valueX, y);
    if (note) {
      const vw = ctx.measureText(v).width;
      ctx.font = `400 21px ${FONT_SANS}`;
      ctx.fillStyle = COLORS.muted;
      ctx.fillText(note, valueX + vw + 12, y);
    }
  });

  // 모래 바코드: 1,200알 = 60열 × 20알 (1열 = 1초 = 20알) — 고운 규사 10톤을 같은 비율로
  const bandTop = tableTop + 66 + rows.length * rowH + 22;
  const cols = 60;
  const rowsN = GRAINS_PER_SECOND;
  const gapX = (W - M * 2) / cols;
  const gapY = 90 / rowsN;
  for (let cIdx = 0; cIdx < cols; cIdx++) {
    for (let rIdx = 0; rIdx < rowsN; rIdx++) {
      const x = M + gapX * (cIdx + 0.5) + (rnd() - 0.5) * 3.2;
      const y = bandTop + rIdx * gapY + (rnd() - 0.5) * 1.6;
      ctx.fillStyle = SAND_TONES[pickTone(rnd())];
      ctx.beginPath();
      ctx.arc(x, y, 1.5 + rnd() * 0.9, 0, TAU);
      ctx.fill();
    }
  }
  ctx.fillStyle = COLORS.muted;
  ctx.font = `500 18px ${FONT_MONO}`;
  ctx.textAlign = 'left';
  ctx.fillText(
    `${fmtCount(GRAINS_PER_MINUTE)} GRAINS = 60 COLUMNS × ${GRAINS_PER_SECOND} / s`,
    M,
    bandTop + (rowsN - 1) * gapY + 9 + 22,
  );

  // 도장
  drawStamp(ctx, W - M - 150, tableTop + 170, 138, data.completedAt, rnd);

  // 꼬리말
  const footY = CARD_H - 120;
  ctx.setLineDash([6, 8]);
  ctx.strokeStyle = COLORS.line;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(M, footY - 44);
  ctx.lineTo(W - M, footY - 44);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.textAlign = 'left';
  ctx.fillStyle = COLORS.ink;
  ctx.font = `600 24px ${FONT_SANS}`;
  ctx.fillText('1분의 무게 — 딱 1분만 보려 했던 시간은, 생각보다 무겁습니다.', M, footY);
  ctx.fillStyle = COLORS.muted;
  ctx.font = `400 20px ${FONT_SANS}`;
  ctx.fillText('이 카드는 당신의 브라우저 안에서만 만들어졌으며 어디에도 전송되지 않습니다.', M, footY + 38);
}

/** 2× 고해상도로 그려 PNG 파일로 내려받기 (로컬 Blob URL) */
export async function downloadCard(data: CardData): Promise<void> {
  const cv = document.createElement('canvas');
  await renderCard(cv, data, 2);
  const blob: Blob | null = await new Promise((res) => cv.toBlob(res, 'image/png'));
  if (!blob) return;
  const url = URL.createObjectURL(blob);
  const d = data.completedAt;
  const a = document.createElement('a');
  a.href = url;
  a.download = `one-minute-${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(
    d.getMinutes(),
  )}.png`;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}
