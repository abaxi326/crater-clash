/**
 * Flow-line field sampling: the normalised direction of the bodies' pull (bodyAccel, never base
 * gravity), its strength, and the distance to the nearest body surface. Module-level scratch, no
 * allocation per sample (the builder calls this tens of thousands of times).
 */
import { bodyAccel } from '../../core/gravity.ts';
import type { Vec2 } from '../../core/math.ts';
import type { GravityBody } from '../../core/types.ts';

/** Result of the last sample() call. */
export const F = {
  /** Unit direction of the pull (with the optional black-hole swirl). */
  dx: 0,
  dy: 0,
  /** |bodyAccel| in px/s². */
  mag: 0,
  /** Distance to the nearest body surface (px, may be negative inside a body). */
  near: 0,
  /** Distance to the nearest body centre (px). */
  center: 0,
};

const acc: Vec2 = { x: 0, y: 0 };

/** Peak tangential share of the purely decorative inward swirl around a black hole. */
const SWIRL = 0.3;
/** Swirl decays over this many black-hole radii outside the horizon. */
const SWIRL_REACH = 7;

export function sample(bodies: readonly GravityBody[], x: number, y: number, swirl: boolean): void {
  bodyAccel(bodies, x, y, acc);
  const m = Math.sqrt(acc.x * acc.x + acc.y * acc.y);
  let dx = m > 0 ? acc.x / m : 0, dy = m > 0 ? acc.y / m : 0;
  let near = Infinity, center = Infinity;
  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    const ox = b.x - x, oy = b.y - y;
    const d = Math.sqrt(ox * ox + oy * oy);
    if (d - b.radius < near) near = d - b.radius;
    if (d < center) center = d;
    if (swirl && b.kind === 'blackHole' && d > 1e-3) {
      // Counter-clockwise tangent; fades out a few radii from the horizon. Flair only: the true
      // pull is radial, so the twist is kept small enough that lines still plunge straight in.
      const f = SWIRL * Math.exp(-Math.max(0, d - b.radius) / (SWIRL_REACH * b.radius));
      dx += (-oy / d) * f;
      dy += (ox / d) * f;
    }
  }
  const n = Math.sqrt(dx * dx + dy * dy);
  if (n > 0) { dx /= n; dy /= n; }
  F.dx = dx;
  F.dy = dy;
  F.mag = m;
  F.near = near;
  F.center = center;
}

/** Log-scaled pull strength 0..1 (≈0 for a faint far field, 1 at a planet's surface or a black hole). */
export const STRENGTH_LO = 12;
export const STRENGTH_HI = 3600;
const LOG_SPAN = Math.log(STRENGTH_HI / STRENGTH_LO);
export function strengthOf(mag: number): number {
  if (mag <= STRENGTH_LO) return 0;
  const s = Math.log(mag / STRENGTH_LO) / LOG_SPAN;
  return s >= 1 ? 1 : s;
}
