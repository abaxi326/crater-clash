/**
 * Skill-shot callout art: the gold banner naming the trick kinds (dark glass plate, gold rim, gold
 * lettering with a warm glow), rendered once per change into a 2× bitmap like every floating text.
 */
import { TEXT_RES } from './text.ts';

const FONT = "'Outfit', 'DM Sans', system-ui, sans-serif";

export interface BannerBitmap {
  canvas: HTMLCanvasElement;
  /** Size in world units. */
  w: number;
  h: number;
  /** Plate parallelogram inside the bitmap (world units): left, top, width, height, skew. */
  px: number; py: number; pw: number; ph: number; skew: number;
}

/** Plate outline (parallelogram leaning right) as a path, offset by (ox, oy) and scaled by s. */
export function platePath(ctx: CanvasRenderingContext2D, b: BannerBitmap, ox: number, oy: number, s: number): void {
  const x = ox + b.px * s, y = oy + b.py * s, w = b.pw * s, h = b.ph * s, k = b.skew * s;
  ctx.beginPath();
  ctx.moveTo(x + k, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w - k, y + h);
  ctx.lineTo(x, y + h);
  ctx.closePath();
}

/** Gold banner with one or two lines of kinds. size = font size in world units. */
export function renderBanner(lines: string[], size: number): BannerBitmap {
  const m = document.createElement('canvas').getContext('2d')!;
  m.font = `900 ${size}px ${FONT}`;
  let tw = 0;
  for (const l of lines) tw = Math.max(tw, m.measureText(l).width);
  const lh = size * 1.12;
  const padX = size * 0.95, padY = size * 0.36, skew = size * 0.42;
  const margin = size * 0.75;
  const pw = tw + padX * 2 + skew, ph = lh * lines.length + padY * 2;
  const W = pw + margin * 2, H = ph + margin * 2;
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(W * TEXT_RES);
  canvas.height = Math.ceil(H * TEXT_RES);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(TEXT_RES, TEXT_RES);
  const b: BannerBitmap = { canvas, w: W, h: H, px: margin, py: margin, pw, ph, skew };

  // Warm glow and drop shadow under the plate.
  ctx.save();
  ctx.shadowColor = 'rgba(255,170,40,0.55)';
  ctx.shadowBlur = size * 0.9;
  platePath(ctx, b, 0, 0, 1);
  ctx.fillStyle = 'rgba(30,18,4,0.9)';
  ctx.fill();
  ctx.restore();
  // Plate body: deep amber glass.
  platePath(ctx, b, 0, 0, 1);
  const body = ctx.createLinearGradient(0, margin, 0, margin + ph);
  body.addColorStop(0, 'rgba(74,44,8,0.94)');
  body.addColorStop(0.5, 'rgba(34,20,4,0.94)');
  body.addColorStop(1, 'rgba(18,10,2,0.94)');
  ctx.fillStyle = body;
  ctx.fill();
  // Gold rim, bright in the middle.
  const rim = ctx.createLinearGradient(margin, 0, margin + pw, 0);
  rim.addColorStop(0, '#8a5512');
  rim.addColorStop(0.5, '#ffe8a0');
  rim.addColorStop(1, '#8a5512');
  ctx.strokeStyle = rim;
  ctx.lineWidth = Math.max(2, size * 0.1);
  ctx.lineJoin = 'round';
  ctx.stroke();
  // Inner top highlight.
  ctx.strokeStyle = 'rgba(255,232,170,0.35)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(margin + skew + size * 0.3, margin + size * 0.16);
  ctx.lineTo(margin + pw - size * 0.3, margin + size * 0.16);
  ctx.stroke();
  // Diamond studs at both ends.
  const cy = margin + ph / 2;
  for (const sx of [margin + skew * 0.5 + size * 0.42, margin + pw - skew * 0.5 - size * 0.42]) {
    const r = size * 0.17;
    ctx.beginPath();
    ctx.moveTo(sx, cy - r * 1.4); ctx.lineTo(sx + r, cy); ctx.lineTo(sx, cy + r * 1.4); ctx.lineTo(sx - r, cy);
    ctx.closePath();
    ctx.fillStyle = '#ffd56a';
    ctx.fill();
  }
  // Lettering: dark outline, warm glow, gold gradient fill.
  ctx.font = `900 ${size}px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  const tx = margin + pw / 2;
  for (let i = 0; i < lines.length; i++) {
    const y = margin + padY + lh * (i + 0.5) + size * 0.04;
    ctx.lineWidth = Math.max(3, size * 0.2);
    ctx.strokeStyle = '#1e1004';
    ctx.strokeText(lines[i], tx, y);
    ctx.save();
    ctx.shadowColor = 'rgba(255,190,70,0.75)';
    ctx.shadowBlur = size * 0.45;
    const g = ctx.createLinearGradient(0, y - size / 2, 0, y + size / 2);
    g.addColorStop(0, '#fffbe2');
    g.addColorStop(0.5, '#ffd65c');
    g.addColorStop(1, '#f09a1c');
    ctx.fillStyle = g;
    ctx.fillText(lines[i], tx, y);
    ctx.restore();
  }
  return b;
}
