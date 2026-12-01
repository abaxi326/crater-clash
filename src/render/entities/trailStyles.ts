/**
 * Weapon-specific trail looks layered on the generic ribbons of trailDraw.ts: tracer streaks on fast
 * rounds, Ricochet's neon tubes (one hue per rebound), Domino's fuse sparks, and the acid / dust / ash
 * styles. Same rules as trailDraw: cached sprites, shared scratch buffers, no per-frame allocation.
 */
import type { Trail } from './trail.ts';
import { RX, RY, drawGlowRibbon, paletteFor, qrgba, type TrailFrame, type TrailPalette } from './trailDraw.ts';
import { blit, coreSprite, glowSprite, puffSprite, starSprite } from './sprites.ts';

const TAU = Math.PI * 2;
const hash = (n: number): number => {
  const s = Math.sin(n * 113.7 + 19.31) * 43758.5453;
  return s - Math.floor(s);
};

// ---------------------------------------------------------------------------------------------
// Tracers: a hard, bright streak hugging the newest stretch of path; longer the faster the round.
// ---------------------------------------------------------------------------------------------

/** Collects samples younger than `span` s (newest run only) plus the live head, tail → head. */
function gatherRecent(tr: Trail, now: number, span: number): number {
  let n = 0;
  const cap = RX.length - 2;
  // Walk newest → oldest into the end of the buffer, then shift down.
  let w = cap;
  if (tr.alive && !tr.underground) { RX[w] = tr.hx; RY[w] = tr.hy; w--; n++; }
  for (let i = tr.count - 1; i >= 0 && w >= 0; i--) {
    const j = tr.idx(i);
    if (now - tr.ts[j] > span) break;
    RX[w] = tr.xs[j]; RY[w] = tr.ys[j]; w--; n++;
    if (tr.brk[j]) break;
  }
  for (let i = 0; i < n; i++) { RX[i] = RX[w + 1 + i]; RY[i] = RY[w + 1 + i]; }
  return n;
}

/**
 * Tracer streak: a coloured sheath and a white-hot filament fading toward the tail. `span` = seconds
 * of path covered (so the streak lengthens with speed), `width` in world units.
 */
export function drawTracer(ctx: CanvasRenderingContext2D, tr: Trail, f: TrailFrame, color: string, width: number, span: number, alpha = 1): void {
  const n = gatherRecent(tr, f.now, span);
  if (n < 2) return;
  const x0 = RX[0], y0 = RY[0], x1 = RX[n - 1], y1 = RY[n - 1];
  if (Math.abs(x1 - x0) + Math.abs(y1 - y0) < 2) return;
  // A dead round's streak shrinks away quickly instead of hanging in the air.
  const fade = tr.alive ? 1 : Math.max(0, 1 - (f.now - tr.died) / 0.12);
  if (fade <= 0) return;
  ctx.globalCompositeOperation = 'lighter';
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  for (let i = 1; i < n; i++) ctx.lineTo(RX[i], RY[i]);
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  g.addColorStop(0, qrgba(color, 0));
  g.addColorStop(0.55, qrgba(color, 0.55));
  g.addColorStop(1, qrgba(color, 0.95));
  ctx.strokeStyle = g;
  ctx.globalAlpha = alpha * fade;
  ctx.lineWidth = width * 2.4;
  ctx.stroke();
  const c = ctx.createLinearGradient(x0, y0, x1, y1);
  c.addColorStop(0, 'rgba(255,255,255,0)');
  c.addColorStop(0.4, 'rgba(255,255,255,0.55)');
  c.addColorStop(1, 'rgba(255,255,255,1)');
  ctx.strokeStyle = c;
  ctx.lineWidth = width * 0.8;
  ctx.stroke();
  ctx.globalAlpha = 1;
}

// ---------------------------------------------------------------------------------------------
// Ricochet: neon light tubes, a new hue for every rebound, with a flare at each bounce point.
// ---------------------------------------------------------------------------------------------

const NEON = ['#c77dff', '#ff4fd8', '#4fe3ff', '#7dff8a', '#ffd34f'];

export function drawNeon(ctx: CanvasRenderingContext2D, tr: Trail, f: TrailFrame, life: number, sz: number): void {
  ctx.globalCompositeOperation = 'lighter';
  let runStart = 0;
  for (let i = 1; i <= tr.count; i++) {
    if (i < tr.count) {
      const j = tr.idx(i), pj = tr.idx(i - 1);
      if (!tr.brk[j] && tr.sg[j] === tr.sg[pj]) continue;
    }
    const last = i === tr.count;
    const seg = tr.sg[tr.idx(runStart)];
    // Points of this segment that are still alive.
    let n = 0;
    let newest = -1;
    for (let q = runStart; q < i; q++) {
      const j = tr.idx(q);
      if (f.now - tr.ts[j] >= life) continue;
      RX[n] = tr.xs[j]; RY[n] = tr.ys[j]; n++;
      newest = tr.ts[j];
    }
    const segStart = tr.ts[tr.idx(runStart)];
    runStart = i;
    if (last && tr.alive && !tr.underground) { RX[n] = tr.hx; RY[n] = tr.hy; n++; newest = f.now; }
    if (n < 2) continue;
    const age = f.now - newest;
    // Whole tube dims as it ages; a fresh tube "strikes" with a quick ignition flicker.
    let a = Math.max(0, 1 - age / life);
    a = a * a * (3 - 2 * a);
    const lit = f.now - segStart;
    if (lit < 0.12 && !f.reducedMotion) a *= 0.55 + 0.45 * hash(Math.floor(f.time * 60) + seg);
    if (a <= 0.01) continue;
    const col = NEON[seg % NEON.length];
    ctx.beginPath();
    ctx.moveTo(RX[0], RY[0]);
    for (let q = 1; q < n; q++) ctx.lineTo(RX[q], RY[q]);
    ctx.strokeStyle = col;
    ctx.globalAlpha = 0.16 * a;
    ctx.lineWidth = sz * 2.6;
    ctx.stroke();
    // The tube body is painted (not added) so its hue survives on bright daytime skies.
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 0.85 * a;
    ctx.lineWidth = sz * 0.95;
    ctx.stroke();
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = '#ffffff';
    ctx.globalAlpha = 0.85 * a;
    ctx.lineWidth = sz * 0.32;
    ctx.stroke();
    // Bounce flare where this segment began (every segment after the first starts at a rebound).
    if (seg > 0 && f.quality !== 'low') {
      ctx.globalAlpha = a * (0.55 + 0.45 * Math.max(0, 1 - lit / 0.3));
      blit(ctx, glowSprite(col), RX[0], RY[0], sz * (4 + 6 * Math.max(0, 1 - lit / 0.4)));
    }
  }
  ctx.globalAlpha = 1;
}

/** Hue of a Ricochet trail's current segment (the orb's halo matches its tube). */
export function neonColor(segment: number): string {
  return NEON[segment % NEON.length];
}

// ---------------------------------------------------------------------------------------------
// Domino: a sizzling fuse — short spitting spark streaks that fall away, and a thin grey wisp.
// ---------------------------------------------------------------------------------------------

const FUSE_LIFE = 0.3;

export function drawFuse(ctx: CanvasRenderingContext2D, tr: Trail, f: TrailFrame, life: number, sz: number): void {
  // Thin smoke wisp.
  const puff = puffSprite('#cfc8bb');
  const stride = f.quality === 'low' ? 2 : 1;
  for (let i = 0; i < tr.count; i += stride) {
    const j = tr.idx(i);
    const a = f.now - tr.ts[j];
    const k = a / life;
    if (k >= 1 || a < 0) continue;
    const r = tr.rs[j];
    ctx.globalAlpha = 0.2 * (1 - k) * (1 - k) * Math.min(1, a / 0.1);
    blit(ctx, puff, tr.xs[j] + f.wind * 4 * a + (r - 0.5) * 6 * k, tr.ys[j] - 14 * a, sz * (1.4 + 3 * k));
  }
  // Spark streaks: 2–3 per sample, flung sideways and back, pulled down by gravity.
  ctx.globalCompositeOperation = 'lighter';
  const per = f.quality === 'low' ? 1 : 2;
  for (let pass = 0; pass < 2; pass++) {
    ctx.beginPath();
    for (let i = 0; i < tr.count; i++) {
      const j = tr.idx(i);
      const a = f.now - tr.ts[j];
      if (a < 0 || a > FUSE_LIFE) continue;
      for (let s = 0; s < per; s++) {
        const h = hash(tr.id * 7.3 + i * 3.1 + s * 11.7);
        // Only some samples spit (a fuse sputters), and only fresh ones near the tile.
        if (h > 0.62 || (pass === 0) !== (h < 0.36)) continue;
        const ang = hash(h * 53 + s) * TAU;
        const sp = 40 + 90 * hash(h * 91 + s);
        const vx = Math.cos(ang) * sp, vy = Math.sin(ang) * sp - 40;
        const x = tr.xs[j] + vx * a, y = tr.ys[j] + vy * a + 260 * a * a;
        const len = 0.028;
        ctx.moveTo(x, y);
        ctx.lineTo(x - vx * len, y - (vy + 520 * a) * len);
      }
    }
    // Orange sparks are painted so they still read on daytime skies; the hot cores add light.
    ctx.globalCompositeOperation = pass === 0 ? 'source-over' : 'lighter';
    ctx.strokeStyle = pass === 0 ? '#ff9a1f' : '#fff4c8';
    ctx.globalAlpha = pass === 0 ? 0.85 : 1;
    ctx.lineWidth = pass === 0 ? sz * 0.32 : sz * 0.16;
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

// ---------------------------------------------------------------------------------------------
// Acid: a thin neon ribbon, glowing drips falling off the path, pale green fumes rising.
// ---------------------------------------------------------------------------------------------

const ACID_FUME = '#9ed36a';
const ACID_DROP = '#c8ff4a';

export function drawAcid(ctx: CanvasRenderingContext2D, tr: Trail, f: TrailFrame, life: number, pal: TrailPalette, sz: number): void {
  const fume = puffSprite(ACID_FUME);
  const stride = f.quality === 'low' ? 2 : 1;
  for (let i = 0; i < tr.count; i += stride) {
    const j = tr.idx(i);
    const a = f.now - tr.ts[j];
    const k = a / life;
    if (k >= 1 || a < 0) continue;
    const r = tr.rs[j];
    if (r < 0.35) continue;
    const sway = f.reducedMotion ? 0 : Math.sin(a * 5 + r * 20) * 4 * k;
    ctx.globalAlpha = 0.3 * (1 - k) * (1 - k) * Math.min(1, a / 0.12);
    blit(ctx, fume, tr.xs[j] + f.wind * 4 * a + sway, tr.ys[j] - 26 * a, sz * (1.8 + 4.5 * Math.sqrt(k)) * (0.7 + r * 0.5));
  }
  ctx.globalCompositeOperation = 'lighter';
  drawGlowRibbon(ctx, tr, f.now, life * 0.32, pal, sz * 0.42, 0.85);
  // Drips: a third of the samples shed a droplet that falls and stretches.
  const glow = glowSprite(pal.glow);
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = ACID_DROP;
  for (let i = 0; i < tr.count; i++) {
    const j = tr.idx(i);
    const a = f.now - tr.ts[j];
    const k = a / (life * 0.55);
    if (k >= 1 || a < 0.03) continue;
    const r = tr.rs[j];
    if (r > 0.33) continue;
    const x = tr.xs[j] + (r - 0.16) * 14 * a, y = tr.ys[j] + 340 * a * a;
    const dr = sz * (0.28 + 0.35 * r) * (1 - k * 0.5);
    const stretch = 1 + Math.min(2, a * 4);
    ctx.globalAlpha = 1 - k;
    ctx.beginPath();
    ctx.ellipse(x, y, dr, dr * stretch, 0, 0, TAU);
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < tr.count; i++) {
    const j = tr.idx(i);
    const a = f.now - tr.ts[j];
    const k = a / (life * 0.55);
    if (k >= 1 || a < 0.03 || tr.rs[j] > 0.33) continue;
    ctx.globalAlpha = 0.5 * (1 - k);
    blit(ctx, glow, tr.xs[j] + (tr.rs[j] - 0.16) * 14 * a, tr.ys[j] + 340 * a * a, sz * 2.2);
  }
  ctx.globalAlpha = 1;
}

// ---------------------------------------------------------------------------------------------
// Dust (Rampart, Sinkhole): heavy, slow, earthy billows with grit falling out of them.
// ---------------------------------------------------------------------------------------------

export function drawDust(ctx: CanvasRenderingContext2D, tr: Trail, f: TrailFrame, life: number, tint: string, grit: string, sz: number): void {
  const puff = puffSprite(tint);
  const stride = f.quality === 'low' ? 2 : 1;
  const drift = f.wind * 4;
  for (let i = 0; i < tr.count; i += stride) {
    const j = tr.idx(i);
    const a = f.now - tr.ts[j];
    const k = a / life;
    if (k >= 1 || a < 0) continue;
    const r = tr.rs[j];
    const r2 = tr.rs[tr.idx(i > 0 ? i - 1 : i)];
    ctx.globalAlpha = 0.42 * (1 - k) ** 1.6 * Math.min(1, a / 0.08);
    const d = sz * (2.2 + 6.5 * Math.sqrt(k)) * (0.75 + r * 0.5);
    // Dust is heavy: it sags a little instead of rising.
    blit(ctx, puff, tr.xs[j] + drift * a + (r - 0.5) * (4 + 16 * k), tr.ys[j] + 8 * a + (r2 - 0.5) * (4 + 10 * k), d);
  }
  // Grit: small dark chips tumbling out of the cloud.
  ctx.fillStyle = grit;
  for (let i = 0; i < tr.count; i++) {
    const j = tr.idx(i);
    const a = f.now - tr.ts[j];
    const r = tr.rs[j];
    if (r < 0.78 || a < 0 || a > 0.42) continue;
    const k = a / 0.42;
    const x = tr.xs[j] + (r - 0.85) * 40 * a, y = tr.ys[j] + 30 * a + 380 * a * a;
    const s = sz * (0.14 + 0.35 * (r - 0.78));
    ctx.globalAlpha = 1 - k * k;
    ctx.fillRect(x - s, y - s, s * 2, s * 2);
  }
  ctx.globalAlpha = 1;
}

// ---------------------------------------------------------------------------------------------
// Ash (Caldera): dark billowing ash with glowing embers swirling up out of it.
// ---------------------------------------------------------------------------------------------

const ASH = '#4a4441';
const EMBER_HOT = '#ffcf6a';
const EMBER = '#ff7a1f';

export function drawAsh(ctx: CanvasRenderingContext2D, tr: Trail, f: TrailFrame, life: number, sz: number): void {
  const puff = puffSprite(ASH);
  const stride = f.quality === 'low' ? 2 : 1;
  const drift = f.wind * 5;
  for (let i = 0; i < tr.count; i += stride) {
    const j = tr.idx(i);
    const a = f.now - tr.ts[j];
    const k = a / life;
    if (k >= 1 || a < 0) continue;
    const r = tr.rs[j];
    ctx.globalAlpha = 0.5 * (1 - k) ** 1.3 * Math.min(1, a / 0.06);
    blit(ctx, puff, tr.xs[j] + drift * a + (r - 0.5) * (4 + 18 * k), tr.ys[j] - 18 * a, sz * (2.4 + 6 * Math.sqrt(k)) * (0.75 + r * 0.5));
  }
  ctx.globalCompositeOperation = 'lighter';
  drawGlowRibbon(ctx, tr, f.now, 0.16, paletteFor(EMBER, '#ff4a12'), sz * 0.36, 0.75);
  const hot = coreSprite(EMBER_HOT), warm = glowSprite(EMBER);
  for (let i = 0; i < tr.count; i++) {
    const j = tr.idx(i);
    const a = f.now - tr.ts[j];
    const k = a / life;
    const r = tr.rs[j];
    if (k >= 1 || a < 0 || r > 0.4) continue;
    const ang = r * 40 + a * (f.reducedMotion ? 0 : 6);
    const x = tr.xs[j] + Math.cos(ang) * 6 * k + drift * a, y = tr.ys[j] - 34 * a + Math.sin(ang) * 4 * k;
    const flick = f.reducedMotion ? 1 : 0.6 + 0.4 * hash(r * 77 + Math.floor(f.time * 24));
    ctx.globalAlpha = (1 - k) * flick;
    blit(ctx, k < 0.35 ? hot : warm, x, y, sz * (0.9 + 0.8 * r));
  }
  ctx.globalAlpha = 1;
}

// ---------------------------------------------------------------------------------------------
// Hydra glints: alternating green and gold diamond twinkles shed by the bomb and its heads.
// ---------------------------------------------------------------------------------------------

export function drawHydraGlints(ctx: CanvasRenderingContext2D, tr: Trail, f: TrailFrame, life: number, sz: number): void {
  ctx.globalCompositeOperation = 'lighter';
  const gold = starSprite('#ffe27a'), green = starSprite('#6dffb8');
  const stride = (f.quality === 'low' ? 3 : 2) * (tr.gen === 2 ? 2 : 1);
  for (let i = 0; i < tr.count; i += stride) {
    const j = tr.idx(i);
    const a = f.now - tr.ts[j];
    const k = a / life;
    if (k >= 1 || a < 0) continue;
    const r = tr.rs[j];
    const tw = f.reducedMotion ? 0.8 : 0.5 + 0.5 * Math.sin(f.time * 13 + r * 50);
    ctx.globalAlpha = (1 - k) * (0.3 + 0.7 * tw);
    const x = tr.xs[j] + (r - 0.5) * 10 * k, y = tr.ys[j] + 20 * a * a + (hash(j + tr.id) - 0.5) * 8 * k;
    blit(ctx, r > 0.5 ? gold : green, x, y, sz * (1.2 + 1.8 * r) * (0.7 + 0.4 * tw));
  }
  ctx.globalAlpha = 1;
}
