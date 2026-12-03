// [물리 보기] 오버레이 — 얇은 테크니컬 와이어프레임
// 먹색 반투명 선 + 모래 진한 톤만 사용 (포인트 레드는 알림 전용이므로 쓰지 않는다)

import { COLORS, FONT_MONO } from '../core/config';
import type { Segment } from './segment';

export const DEBUG_INK = 'rgba(25, 24, 21, 0.55)';
export const DEBUG_FAINT = 'rgba(25, 24, 21, 0.16)';
export const DEBUG_ACCENT = COLORS.sand[3];

export function drawSegments(ctx: CanvasRenderingContext2D, segs: readonly Segment[]): void {
  ctx.save();
  ctx.lineWidth = 1;
  for (const s of segs) {
    if (!s.enabled) continue;
    // 캡슐 외곽
    const len = Math.sqrt(s.len2);
    const ux = s.dx / len;
    const uy = s.dy / len;
    const ox = -uy * s.radius;
    const oy = ux * s.radius;
    ctx.strokeStyle = DEBUG_INK;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(s.ax + ox, s.ay + oy);
    ctx.lineTo(s.bx + ox, s.by + oy);
    ctx.moveTo(s.ax - ox, s.ay - oy);
    ctx.lineTo(s.bx - ox, s.by - oy);
    ctx.stroke();
    ctx.setLineDash([]);
    // 법선 표시 (한쪽 충돌면)
    if (s.oneSided) {
      const mx = (s.ax + s.bx) / 2;
      const my = (s.ay + s.by) / 2;
      arrow(ctx, mx, my, mx + s.nx * 14, my + s.ny * 14, DEBUG_ACCENT, 4);
    }
  }
  ctx.restore();
}

export function arrow(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  color: string,
  head = 6,
  width = 1.2,
): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  if (len < 0.5) return;
  const ux = dx / len;
  const uy = dy / len;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1 - ux * head * 0.6, y1 - uy * head * 0.6);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x1 - ux * head - uy * head * 0.5, y1 - uy * head + ux * head * 0.5);
  ctx.lineTo(x1 - ux * head + uy * head * 0.5, y1 - uy * head - ux * head * 0.5);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/** 원호 화살표 (토크 표시) */
export function arcArrow(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  a0: number,
  a1: number,
  color: string,
): void {
  if (Math.abs(a1 - a0) < 0.02) return;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, a0, a1, a1 < a0);
  ctx.stroke();
  const ex = cx + Math.cos(a1) * radius;
  const ey = cy + Math.sin(a1) * radius;
  const dir = a1 > a0 ? 1 : -1;
  const tx = -Math.sin(a1) * dir;
  const ty = Math.cos(a1) * dir;
  const h = 6;
  ctx.beginPath();
  ctx.moveTo(ex + tx * h, ey + ty * h);
  ctx.lineTo(ex - ty * h * 0.5, ey + tx * h * 0.5);
  ctx.lineTo(ex + ty * h * 0.5, ey - tx * h * 0.5);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/** HUD 줄 간격 */
function hudLineHeight(fontPx: number): number {
  return Math.round(fontPx * 1.4);
}

/** HUD 상자(여백 포함)의 바깥 크기 — 배치 계산용 */
export function hudSize(ctx: CanvasRenderingContext2D, lines: string[], fontPx = 10): { w: number; h: number } {
  ctx.save();
  ctx.font = `500 ${fontPx}px ${FONT_MONO}`;
  let w = 0;
  for (const l of lines) w = Math.max(w, ctx.measureText(l).width);
  ctx.restore();
  return { w: Math.ceil(w) + 12, h: lines.length * hudLineHeight(fontPx) + 8 };
}

/** HUD 텍스트 블록. (x, y) 는 첫 줄 글자의 왼쪽 위 — 상자는 사방 5~6px 바깥까지 */
export function hud(ctx: CanvasRenderingContext2D, lines: string[], x = 10, y = 10, fontPx = 10): void {
  ctx.save();
  ctx.font = `500 ${fontPx}px ${FONT_MONO}`;
  ctx.textBaseline = 'top';
  // 장면 그리기에서 남은 정렬 상태(center 등)를 물려받지 않도록 명시한다
  ctx.textAlign = 'left';
  let w = 0;
  for (const l of lines) w = Math.max(w, ctx.measureText(l).width);
  const lh = hudLineHeight(fontPx);
  ctx.fillStyle = 'rgba(246, 243, 236, 0.86)';
  ctx.fillRect(x - 6, y - 5, w + 12, lines.length * lh + 8);
  ctx.strokeStyle = DEBUG_FAINT;
  ctx.lineWidth = 1;
  ctx.strokeRect(x - 5.5, y - 4.5, w + 11, lines.length * lh + 7);
  ctx.fillStyle = COLORS.ink;
  lines.forEach((l, k) => ctx.fillText(l, x, y + k * lh));
  ctx.restore();
}

export function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, align: CanvasTextAlign = 'left'): void {
  ctx.save();
  ctx.font = `500 10px ${FONT_MONO}`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = DEBUG_INK;
  ctx.fillText(text, x, y);
  ctx.restore();
}
