/**
 * Interspace anchor: a tank whose rock was carved out from under it holds position (the sim
 * anchors it), so instead of floating unexplained it shows a soft gravity-anchor glow: a pad of
 * light under the treads, a faint beam fading into the void and slow rings sinking down it.
 *
 * Drawn in world space at the tank's ground contact, before the tank (the hull covers the pad).
 */
import { TANK_HALF_WIDTH, TANK_SCALE } from '../../core/constants.ts';
import { rgba } from '../../core/color.ts';
import type { TeamColors } from '../../core/teams.ts';
import type { Terrain } from '../../sim/terrain.ts';

/** Beam length below the treads (world px). */
const BEAM_LEN = 74;
const RINGS = 3;
const RING_PERIOD = 1.9;

/**
 * Fraction 0..1 of the tread width with no rock just below the contact point (5 samples, 1-4 px
 * down). 0 = fully supported.
 */
export function unsupported(t: Terrain, x: number, y: number): number {
  let miss = 0;
  for (let i = -2; i <= 2; i++) {
    const sx = x + (i / 2) * TANK_HALF_WIDTH * 0.75;
    if (!t.isSolid(sx, y + 1.5) && !t.isSolid(sx, y + 4)) miss++;
  }
  return miss / 5;
}

const beams = new Map<string, CanvasGradient>();

/** Anchor glow at contact (x, y). `k` 0..1 fades it in/out; `still` freezes the motion. */
export function drawAnchor(ctx: CanvasRenderingContext2D, x: number, y: number, k: number, team: TeamColors, time: number, still: boolean): void {
  if (k <= 0.01) return;
  const hw = TANK_HALF_WIDTH * 0.9;
  const prevOp = ctx.globalCompositeOperation, prevA = ctx.globalAlpha;
  ctx.save();
  ctx.translate(x, y);
  ctx.globalCompositeOperation = 'lighter';
  const breathe = still ? 1 : 0.85 + 0.15 * Math.sin(time * 2.6);

  // Beam: a soft trapezoid narrowing into the void, brightest at the treads.
  let g = beams.get(team.glow);
  if (!g) {
    g = ctx.createLinearGradient(0, 0, 0, BEAM_LEN);
    g.addColorStop(0, rgba(team.light, 0.5));
    g.addColorStop(0.25, rgba(team.glow, 0.22));
    g.addColorStop(1, rgba(team.glow, 0));
    beams.set(team.glow, g);
  }
  ctx.globalAlpha = k * 0.75 * breathe;
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(-hw, 1);
  ctx.lineTo(hw, 1);
  ctx.lineTo(hw * 0.35, BEAM_LEN);
  ctx.lineTo(-hw * 0.35, BEAM_LEN);
  ctx.closePath();
  ctx.fill();

  // Rings sinking down the beam, shrinking and fading.
  ctx.strokeStyle = team.light;
  ctx.lineWidth = 1.1;
  for (let i = 0; i < RINGS; i++) {
    const u = still ? (i + 0.5) / RINGS : ((time / RING_PERIOD + i / RINGS) % 1);
    const w = hw * (1 - u * 0.62);
    ctx.globalAlpha = k * 0.5 * Math.sin(Math.PI * u) * (1 - u * 0.4);
    ctx.beginPath();
    ctx.ellipse(0, 3 + u * (BEAM_LEN - 10), w, 2.6 * (1 - u * 0.5), 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Pad of light right under the treads.
  ctx.globalAlpha = k * 0.85 * breathe;
  ctx.fillStyle = rgba(team.glow, 0.45);
  ctx.beginPath();
  ctx.ellipse(0, 1.5, hw * 1.05, 4.2 * TANK_SCALE * 0.8, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = rgba('#ffffff', 0.5);
  ctx.beginPath();
  ctx.ellipse(0, 1, hw * 0.8, 1.6, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.globalCompositeOperation = prevOp;
  ctx.globalAlpha = prevA;
}
