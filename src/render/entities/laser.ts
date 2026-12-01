/**
 * Seeker lock-on: while a Seeker homes, a red targeting laser runs from its nose to the rival tank
 * and a reticle closes onto the hull, held until impact. The beam stops where terrain or a celestial
 * body blocks the line of sight (a burning red dot marks the spot); the rest of the line to the target
 * continues as a faint dashed guide so the lock stays readable.
 */
import { TANK_CENTER_HEIGHT } from '../../core/constants.ts';
import type { GameState, ProjectileState } from '../../core/types.ts';
import { blit, coreSprite, glowSprite } from './sprites.ts';

const TAU = Math.PI * 2;
const RED = '#ff2a3a';
const RED_HOT = '#ff8a8a';
const RED_DEEP = '#d8102a';
const DASH: number[] = [6, 7];
const NO_DASH: number[] = [];
/** Seconds the beam takes to reach the target and the reticle to close after lock-on. */
const DRAW_IN = 0.14;
const CLOSE = 0.3;

export interface LaserFrame {
  time: number;
  /** Seconds since this seeker locked on. */
  since: number;
  lowQuality: boolean;
  reducedMotion: boolean;
}

/** Distance along the unit ray (ux, uy) from (x, y) to the first blocker, or `len` when clear. */
function lineOfSight(state: GameState, x: number, y: number, ux: number, uy: number, len: number, step: number): number {
  let best = len;
  const bodies = state.bodies;
  if (bodies) {
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      const ox = b.x - x, oy = b.y - y;
      const along = ox * ux + oy * uy;
      if (along < 0) continue;
      const d2 = ox * ox + oy * oy - along * along;
      const r2 = b.radius * b.radius;
      if (d2 > r2) continue;
      const hit = along - Math.sqrt(r2 - d2);
      if (hit > 0 && hit < best) best = hit;
    }
  }
  const t = state.terrain;
  if (!t) return best;
  // Start a little ahead of the nose so a missile skimming the ground does not block itself.
  for (let d = 10; d < best; d += step) {
    if (t.isSolid(x + ux * d, y + uy * d)) return Math.max(0, d - step * 0.5);
  }
  return best;
}

export function drawSeekerLaser(ctx: CanvasRenderingContext2D, p: ProjectileState, state: GameState, f: LaserFrame): void {
  const tank = state.tanks[1 - p.owner];
  if (!tank) return;
  // Hull centre (same point the sim steers at).
  const tx = tank.x + Math.sin(tank.tilt) * TANK_CENTER_HEIGHT;
  const ty = tank.y - Math.cos(tank.tilt) * TANK_CENTER_HEIGHT;
  const sp = Math.hypot(p.vx, p.vy) || 1;
  const nx = p.x + (p.vx / sp) * 14, ny = p.y + (p.vy / sp) * 14;
  const dx = tx - nx, dy = ty - ny;
  const full = Math.hypot(dx, dy);
  if (full < 4) return;
  const ux = dx / full, uy = dy / full;
  const grow = Math.min(1, f.since / DRAW_IN);
  const reach = full * grow;
  const clear = lineOfSight(state, nx, ny, ux, uy, reach, f.lowQuality ? 8 : 4);
  const ex = nx + ux * clear, ey = ny + uy * clear;
  const flick = f.reducedMotion ? 1 : 0.85 + 0.15 * Math.sin(f.time * 47) * Math.sin(f.time * 13);

  ctx.save();
  ctx.lineCap = 'round';
  // Beam: a solid red line (keeps its hue on bright skies), then a soft additive sheath, red body and
  // white-hot filament.
  ctx.beginPath();
  ctx.moveTo(nx, ny);
  ctx.lineTo(ex, ey);
  ctx.strokeStyle = RED_DEEP;
  ctx.globalAlpha = 0.8;
  ctx.lineWidth = 2.2;
  ctx.stroke();
  ctx.globalCompositeOperation = 'lighter';
  ctx.strokeStyle = RED;
  ctx.globalAlpha = 0.18 * flick;
  ctx.lineWidth = 7;
  ctx.stroke();
  ctx.globalAlpha = 0.75 * flick;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.strokeStyle = '#ffe0e0';
  ctx.globalAlpha = 0.9 * flick;
  ctx.lineWidth = 0.7;
  ctx.stroke();
  // Scan pulses running down the beam toward the target.
  if (!f.reducedMotion && clear > 30) {
    const g = coreSprite(RED_HOT);
    for (let q = 0; q < 3; q++) {
      const ph = (f.time * 1.8 + q / 3) % 1;
      const d = ph * clear;
      ctx.globalAlpha = Math.sin(ph * Math.PI) * 0.9;
      blit(ctx, g, nx + ux * d, ny + uy * d, 7);
    }
  }
  const blocked = clear < reach - 2;
  if (blocked) {
    // Burn spot where the beam meets rock, then a faint dashed guide on to the target.
    ctx.globalAlpha = 0.9 * flick;
    blit(ctx, glowSprite(RED), ex, ey, 22);
    blit(ctx, coreSprite(RED_HOT), ex, ey, 8);
    ctx.setLineDash(DASH);
    ctx.lineDashOffset = f.reducedMotion ? 0 : -f.time * 30;
    ctx.beginPath();
    ctx.moveTo(ex, ey);
    ctx.lineTo(nx + ux * reach, ny + uy * reach);
    ctx.strokeStyle = RED;
    ctx.globalAlpha = 0.3;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.setLineDash(NO_DASH);
  }
  // Reticle: four brackets closing onto the hull, slowly turning, pulsing red.
  const close = Math.min(1, f.since / CLOSE);
  const ease = 1 - (1 - close) * (1 - close);
  const R = 46 - 22 * ease;
  const spin = f.reducedMotion ? 0 : f.time * 1.2;
  const pulse = f.reducedMotion ? 1 : 0.7 + 0.3 * Math.sin(f.time * 12);
  ctx.translate(tx, ty);
  ctx.globalAlpha = 0.35 * pulse * ease;
  blit(ctx, glowSprite(RED), 0, 0, R * 2.4);
  ctx.lineJoin = 'miter';
  ctx.rotate(spin);
  // Four L-brackets at the corners of a square of half-size h: solid red, then a hot additive pass.
  const h = R * 0.72, arm = h * 0.42;
  ctx.beginPath();
  for (let q = 0; q < 4; q++) {
    const sx = q === 0 || q === 3 ? 1 : -1, sy = q < 2 ? 1 : -1;
    ctx.moveTo(sx * (h - arm), sy * h);
    ctx.lineTo(sx * h, sy * h);
    ctx.lineTo(sx * h, sy * (h - arm));
  }
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = (0.5 + 0.5 * ease) * pulse;
  ctx.strokeStyle = RED_DEEP;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.globalCompositeOperation = 'lighter';
  ctx.strokeStyle = RED_HOT;
  ctx.lineWidth = 1.4;
  ctx.stroke();
  // Cross-hair ticks.
  ctx.globalAlpha *= 0.7;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  for (let q = 0; q < 4; q++) {
    const c = Math.cos(q * TAU / 4 + Math.PI / 4), s = Math.sin(q * TAU / 4 + Math.PI / 4);
    ctx.moveTo(c * h * 0.45, s * h * 0.45);
    ctx.lineTo(c * h * 0.85, s * h * 0.85);
  }
  ctx.stroke();
  // Lock dot.
  ctx.globalAlpha = ease;
  blit(ctx, coreSprite(RED), 0, 0, 9 * pulse);
  ctx.restore();
}
