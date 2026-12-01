/**
 * Extra effect shapes for the weapon variation pass: ground decals (char, glassed sand, frost, acid
 * stain, ash), flattened ground shockwaves, straight laser beams, radiating ground cracks and the
 * Aegis laser hex lattice. Drawn by drawEffect() (effects.ts); every shape is allocation-free per frame.
 */
import { TAU, clamp01, easeOutCubic, easeOutExpo } from '../../core/math.ts';
import type { Terrain } from '../../sim/terrain.ts';
import { blotchSprite, glowSprite, sprite } from '../sprites.ts';
import type { Effect } from './effects.ts';

/** Decal styles (Effect.spr of an E_DECAL). */
export const DECAL_CHAR = 0;
export const DECAL_GLASS = 1;
export const DECAL_FROST = 2;
export const DECAL_ACID = 3;
export const DECAL_ASH = 4;

/** Terrain the decals test against (set by Fx every frame; decals vanish where the ground is gone). */
export const shapeEnv: { terrain: Terrain | null } = { terrain: null };

interface DecalStyle { base: string; alpha: number; glint: string; glintA: number }
const DECAL: DecalStyle[] = [
  { base: '#140d08', alpha: 0.72, glint: '#ff8a2a', glintA: 0.35 },
  { base: '#3b2a12', alpha: 0.42, glint: '#ffd56a', glintA: 0.8 },
  { base: '#eaf8ff', alpha: 0.55, glint: '#bff4ff', glintA: 0.7 },
  { base: '#3f6a0c', alpha: 0.5, glint: '#a6ff3a', glintA: 0.55 },
  { base: '#6c6762', alpha: 0.45, glint: '#ff9a40', glintA: 0.2 },
];

const blotchCache: number[][] = [];
function blotches(style: number, hex: string): number[] {
  let ids = blotchCache[style];
  if (!ids) blotchCache[style] = ids = [0, 1, 2, 3].map(v => blotchSprite(hex, v));
  return ids;
}

/**
 * Splotches stamped on solid ground around a crater rim. Holds, then fades over the last 35% of
 * life; hot styles glow (embers in the char, molten glints on glass, sparkles on frost) while young.
 */
export function drawDecal(ctx: CanvasRenderingContext2D, e: Effect, t: number, time: number): void {
  const pts = e.pts;
  if (!pts || e.n <= 0) return;
  const st = DECAL[e.spr] ?? DECAL[0];
  const fade = (t < 0.04 ? t / 0.04 : 1) * (t > 0.65 ? (1 - t) / 0.35 : 1);
  if (fade <= 0.01) return;
  const terr = shapeEnv.terrain;
  const ids = blotches(e.spr, st.base);
  for (let i = 0; i < e.n; i++) {
    const x = pts[i * 3], y = pts[i * 3 + 1], s = pts[i * 3 + 2];
    if (terr && !terr.isSolid(x, y)) continue;
    ctx.globalAlpha = clamp01(st.alpha * e.a * fade);
    ctx.drawImage(sprite(ids[(i + (e.seed | 0)) & 3]), x - s / 2, y - s * 0.4, s, s * 0.8);
  }
  // Hot glints while young (additive), twinkling per splotch.
  const heat = clamp01(1 - e.t / 2.6);
  if (heat <= 0.02) return;
  const glint = glowSprite(st.glint, 0.7);
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < e.n; i += 2) {
    const x = pts[i * 3], y = pts[i * 3 + 1], s = pts[i * 3 + 2];
    if (terr && !terr.isSolid(x, y)) continue;
    const tw = 0.5 + 0.5 * Math.sin(time * 9 + i * 2.3 + e.seed);
    const g = s * (0.35 + 0.25 * tw);
    ctx.globalAlpha = clamp01(st.glintA * heat * fade * (0.4 + 0.6 * tw));
    ctx.drawImage(sprite(glint), x - g / 2, y - g / 2, g, g);
  }
  ctx.globalCompositeOperation = 'source-over';
}

/**
 * Ground shockwave (side view): two fronts racing out left and right along the terrain surface from
 * (x, y), each a short band following the ground, thinning and fading as it spreads (r → r2). Normal
 * blend (dust) when e.normal, additive glow otherwise; color = band colour.
 */
export function drawGroundWave(ctx: CanvasRenderingContext2D, e: Effect, t: number): void {
  const terr = shapeEnv.terrain;
  const g = easeOutCubic(t);
  const r = e.r + (e.r2 - e.r) * g;
  const a = e.a * (t < 0.06 ? t / 0.06 : 1) * (1 - t) * (1 - t * 0.4);
  if (a <= 0.01 || !terr) return;
  const len = Math.max(10, r * 0.32);
  const width = Math.max(1.5, (e.w > 0 ? e.w : 0.26) * 30 * (1 - t * 0.7));
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = e.color;
  for (let pass = 0; pass < 2; pass++) {
    ctx.globalAlpha = clamp01(a * (pass === 0 ? 0.35 : 0.85));
    ctx.lineWidth = pass === 0 ? width * 2.2 : width * 0.7;
    ctx.beginPath();
    for (let side = -1; side <= 1; side += 2) {
      let prev = NaN;
      for (let i = 0; i <= 8; i++) {
        const d = r - len + (len * i) / 8;
        if (d < 0) continue;
        const px = e.x + side * d;
        const py = terr.surfaceY(px, Math.max(0, e.y - 140));
        // No ground near this height (a gap or a far drop): the front breaks here.
        if (py - e.y > 160 || py >= terr.h) { prev = NaN; continue; }
        // A cliff step: lift the pen rather than drawing up the wall.
        if (Number.isNaN(prev) || Math.abs(py - prev) > 12) ctx.moveTo(px, py - 1); else ctx.lineTo(px, py - 1);
        prev = py;
      }
    }
    ctx.stroke();
  }
}

/**
 * Straight beam from (x, y) to (tx, ty): wide soft glow, coloured body and a white core. Fades in over
 * the first 10% of life and out over the last 30%; `vrot` > 0 adds a flicker. Optional end bloom (spr).
 */
export function drawLaser(ctx: CanvasRenderingContext2D, e: Effect, t: number, time: number): void {
  const env = (t < 0.1 ? t / 0.1 : 1) * (t > 0.7 ? (1 - t) / 0.3 : 1);
  const flick = e.vrot > 0 ? 0.75 + 0.25 * Math.sin(time * 60 + e.seed) * Math.sin(time * 37) : 1;
  const a = e.a * env * flick;
  if (a <= 0.01) return;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(e.x, e.y);
  ctx.lineTo(e.tx, e.ty);
  ctx.strokeStyle = e.color;
  ctx.globalAlpha = clamp01(a * 0.18);
  ctx.lineWidth = e.r * 6;
  ctx.stroke();
  ctx.globalAlpha = clamp01(a * 0.6);
  ctx.lineWidth = e.r * 2;
  ctx.stroke();
  ctx.strokeStyle = '#ffffff';
  ctx.globalAlpha = clamp01(a);
  ctx.lineWidth = Math.max(0.6, e.r * 0.7);
  ctx.stroke();
  if (e.spr) {
    const s = e.r * 14 * (0.8 + 0.2 * flick);
    ctx.globalAlpha = clamp01(a * 0.9);
    ctx.drawImage(sprite(e.spr), e.tx - s / 2, e.ty - s / 2, s, s);
  }
}

/**
 * Cracks: polylines in pts (x, y pairs; a NaN pair starts a new crack) revealed from their first
 * point outward over the first 40% of life; a dark gash with a faint lit lip, fading at the end.
 */
export function drawCracks(ctx: CanvasRenderingContext2D, e: Effect, t: number): void {
  const pts = e.pts;
  if (!pts || e.n < 2) return;
  const grow = easeOutExpo(clamp01(t / 0.4));
  const a = e.a * (t > 0.75 ? (1 - t) / 0.25 : 1);
  if (a <= 0.01) return;
  const terr = shapeEnv.terrain;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let pass = 0; pass < 2; pass++) {
    ctx.strokeStyle = pass === 0 ? e.color : '#0c0806';
    ctx.globalAlpha = clamp01(a * (pass === 0 ? 0.45 : 0.9));
    ctx.lineWidth = pass === 0 ? e.r * 2.2 : e.r;
    ctx.beginPath();
    let start = 0;
    for (let i = 0; i <= e.n; i++) {
      if (i < e.n && !Number.isNaN(pts[i * 2])) continue;
      // Crack [start, i): reveal the first `grow` fraction of its points.
      const len = i - start;
      if (len >= 2) {
        const show = Math.max(1, Math.floor((len - 1) * grow));
        const lift = pass === 0 ? -1 : 0;
        // Ground that has since gone (a funnel, a crater) breaks the crack.
        let pen = false;
        for (let p = 0; p <= show; p++) {
          const px = pts[(start + p) * 2], py = pts[(start + p) * 2 + 1];
          if (terr && !terr.isSolid(px, py)) { pen = false; continue; }
          if (pen) ctx.lineTo(px, py + lift); else ctx.moveTo(px, py + lift);
          pen = true;
        }
      }
      start = i + 1;
    }
    ctx.stroke();
  }
}

/**
 * Aegis laser lattice: a dome of hex cells (radius r, cell r2) drawn as thin bright laser strokes.
 * A scan line sweeps up from the ground; cells light as it passes, then the lattice settles,
 * shimmers and fades. Additive.
 */
export function drawHexGrid(ctx: CanvasRenderingContext2D, e: Effect, t: number, time: number): void {
  const R = e.r, cell = e.r2;
  const scan = easeOutCubic(clamp01(t / 0.45));
  const sweepY = e.y + R * 0.3 - scan * R * 1.45;
  const fade = t > 0.6 ? (1 - t) / 0.4 : 1;
  const a = e.a * fade;
  if (a <= 0.01) return;
  const hw = cell * Math.sqrt(3);
  const rows = Math.ceil(R / (cell * 1.5)) + 1;
  ctx.strokeStyle = e.color;
  ctx.lineJoin = 'round';
  for (let pass = 0; pass < 2; pass++) {
    ctx.lineWidth = pass === 0 ? 4 : 1.2;
    ctx.beginPath();
    for (let row = -rows; row <= rows; row++) {
      const cy = row * cell * 1.5;
      const off = (row & 1) * hw * 0.5;
      for (let col = -rows; col <= rows; col++) {
        const cx = col * hw + off;
        // Dome: an ellipse a little wider than tall, flat side on the ground.
        const d = Math.sqrt(cx * cx + (cy * 1.15) * (cy * 1.15));
        if (d > R || cy > R * 0.25) continue;
        const py0 = e.y + cy;
        if (py0 < sweepY - cell) continue;
        const k = cell * 0.9;
        for (let v = 0; v <= 6; v++) {
          const ang = Math.PI / 6 + v * (TAU / 6);
          const px = e.x + cx + Math.cos(ang) * k, py = py0 + Math.sin(ang) * k;
          if (v === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
      }
    }
    const shimmer = 0.8 + 0.2 * Math.sin(time * 23 + e.seed);
    ctx.globalAlpha = clamp01(a * (pass === 0 ? 0.16 : 0.75) * shimmer);
    ctx.stroke();
  }
  // The scan line itself: a bright horizontal laser across the dome's chord.
  if (scan < 1) {
    const dy = (sweepY - e.y) / 1.15;
    const half = Math.sqrt(Math.max(0, R * R - dy * dy));
    ctx.lineCap = 'round';
    for (let pass = 0; pass < 2; pass++) {
      ctx.strokeStyle = pass === 0 ? e.color : '#ffffff';
      ctx.lineWidth = pass === 0 ? 6 : 1.6;
      ctx.globalAlpha = clamp01(a * (pass === 0 ? 0.3 : 1) * (1 - scan * 0.5));
      ctx.beginPath();
      ctx.moveTo(e.x - half, sweepY);
      ctx.lineTo(e.x + half, sweepY);
      ctx.stroke();
    }
  }
}
