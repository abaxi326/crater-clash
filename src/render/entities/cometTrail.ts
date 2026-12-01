/**
 * Comet trail: a long ion tail cut by arc length behind the nucleus. It lengthens and brightens with
 * speed, flares after a slingshot (and, like every trick shot, burns gold for the rest of the flight),
 * with a broader, fainter dust tail fanning out behind it and ice glints twinkling along both.
 * Shares the ribbon scratch buffers and helpers of trailDraw.ts (single-threaded, drawn one at a time).
 */
import type { Trail } from './trail.ts';
import { RL, RW, RX, RY, chunkRun, fillCurved, measureCurve, type TrailFrame } from './trailDraw.ts';
import { blit, glowSprite, starSprite } from './sprites.ts';

const ION_GLOW = '#3fb6ff';
const ION_MID = '#9cecff';
const ION_CORE = '#f2ffff';
const GOLD_GLOW = '#ffc04a';
const GOLD_MID = '#ffeab0';
const DUST = '#cfe6ff';
/** Seconds a slingshot flare takes to settle. */
const FLARE_LIFE = 0.9;
/** Seconds the tail takes to collapse once the comet is gone. */
const COLLAPSE = 0.35;

const hash = (n: number): number => {
  const s = Math.sin(n * 157.31 + 71.7) * 43758.5453;
  return s - Math.floor(s);
};

/** Speed at the last observed frame, kept per trail so a dead comet's tail keeps its length while it collapses. */
const lastSpeed = new WeakMap<Trail, number>();

/**
 * Gathers the newest `maxLen` units of path (head first) into the scratch buffers in tail → head
 * order. Returns the point count; RL holds arc length from the tail.
 */
function gatherTail(tr: Trail, maxLen: number): number {
  // Head-first walk into the end of the buffers, then shift down.
  const cap = RX.length;
  let n = 0;
  let lx = 0, ly = 0, len = 0;
  const push = (x: number, y: number): boolean => {
    if (n > 0) {
      const d = Math.hypot(x - lx, y - ly);
      if (d < 0.5) return true;
      if (len + d > maxLen) {
        // Clip the last segment exactly at maxLen.
        const f = (maxLen - len) / d;
        RX[cap - 1 - n] = lx + (x - lx) * f;
        RY[cap - 1 - n] = ly + (y - ly) * f;
        n++;
        return false;
      }
      len += d;
    }
    RX[cap - 1 - n] = x; RY[cap - 1 - n] = y;
    lx = x; ly = y;
    n++;
    return n < cap - 1;
  };
  let go = true;
  if (tr.alive && !tr.underground) go = push(tr.hx, tr.hy);
  for (let i = tr.count - 1; i >= 0 && go; i--) {
    const j = tr.idx(i);
    go = push(tr.xs[j], tr.ys[j]);
    if (tr.brk[j]) break;
  }
  // Move to [0, n) in tail → head order.
  for (let i = 0; i < n; i++) {
    RX[i] = RX[cap - n + i];
    RY[i] = RY[cap - n + i];
  }
  return n;
}

export function drawComet(ctx: CanvasRenderingContext2D, tr: Trail, f: TrailFrame, sz: number): void {
  let speed = lastSpeed.get(tr) ?? 600;
  if (tr.alive) {
    speed = Math.hypot(tr.hvx, tr.hvy);
    lastSpeed.set(tr, speed);
  }
  const sp = Math.min(1.5, Math.max(0, (speed - 220) / 800));
  const flare = tr.boostT >= 0 ? Math.max(0, 1 - (f.now - tr.boostT) / FLARE_LIFE) : 0;
  const fl = flare * flare * (3 - 2 * flare);
  const gold = tr.goldT >= 0;
  let L = (80 + 250 * sp) * (1 + 0.55 * fl) + (gold ? 50 : 0);
  if (!tr.alive) L *= Math.max(0, 1 - (f.now - tr.died) / COLLAPSE);
  if (L < 4) return;
  const n = gatherTail(tr, L);
  if (n < 2) return;
  measureCurve(n);
  const total = RL[n - 1] || 1;
  // Width: narrow at the coma, broadening toward the end of the tail.
  const w0 = sz * (0.55 + 0.15 * sp), w1 = sz * (1.5 + 0.9 * sp + 0.8 * fl);
  for (let i = 0; i < n; i++) {
    const u = RL[i] / total; // 0 tail → 1 head
    RW[i] = w0 + (w1 - w0) * (1 - u) * Math.sqrt(Math.max(0.02, u * 4 < 1 ? u * 4 : 1));
  }
  const bright = Math.min(1, 0.55 + 0.35 * sp + 0.4 * fl + (gold ? 0.15 : 0));
  const chunks = chunkRun(n);
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = 1;
  // Dust tail first (below the ion tail): soft puffs fanning out toward the outside of the path.
  const dust = glowSprite(gold ? GOLD_MID : DUST);
  const stride = f.quality === 'low' ? 4 : 2;
  for (let i = 0; i < n - 1; i += stride) {
    const u = RL[i] / total;
    const a = i > 0 ? i - 1 : 0, b = i + 1;
    let nx = -(RY[b] - RY[a]), ny = RX[b] - RX[a];
    const l = Math.hypot(nx, ny) || 1;
    nx /= l; ny /= l;
    if (ny < 0) { nx = -nx; ny = -ny; } // fan "down-stream" (screen-down side) consistently
    const age = 1 - u;
    const off = age * age * sz * (2.5 + 2 * sp);
    ctx.globalAlpha = 0.16 * bright * u * (0.6 + 0.4 * hash(i + tr.id));
    blit(ctx, dust, RX[i] + nx * off, RY[i] + ny * off, sz * (3 + 5 * age));
  }
  // Ion tail: wide blue glow, icy body, white-hot core near the nucleus.
  ctx.globalAlpha = 1;
  fillCurved(ctx, n, chunks, 1.9, gold ? GOLD_GLOW : ION_GLOW, 0.9, (gold ? 0.24 : 0.32) * bright);
  if (gold) fillCurved(ctx, n, chunks, 1.25, GOLD_GLOW, 0.8, 0.3 * bright);
  fillCurved(ctx, n, chunks, 0.85, gold ? GOLD_MID : ION_MID, 0.75, 0.55 * bright);
  fillCurved(ctx, n, chunks, 0.3, ION_CORE, 0.55, 0.9 * bright);
  // Ice glints drifting off the tail.
  const star = starSprite(gold ? '#fff2c0' : '#e8fbff');
  const gs = f.quality === 'low' ? 9 : 4;
  for (let i = 1; i < n - 1; i += gs) {
    const h = hash(i * 3.7 + tr.id * 0.37);
    const tw = Math.sin(f.time * (7 + 6 * h) + h * 30) * 0.5 + 0.5;
    if (tw < 0.35) continue;
    const u = RL[i] / total;
    const spread = (1 - u) * RW[i] * 1.6;
    ctx.globalAlpha = tw * u * 0.85 * bright;
    blit(ctx, star, RX[i] + (h - 0.5) * spread * 2, RY[i] + (hash(h * 91) - 0.5) * spread * 2, sz * (0.9 + 1.4 * tw));
  }
  // Flare: a bright bloom around the nucleus right after a slingshot.
  if (fl > 0 && tr.alive) {
    ctx.globalAlpha = 0.85 * fl;
    blit(ctx, glowSprite(gold ? GOLD_GLOW : ION_MID), tr.hx, tr.hy, sz * (8 + 10 * fl));
  }
  ctx.globalAlpha = 1;
}
