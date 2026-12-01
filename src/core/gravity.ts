/**
 * Gravity Well physics shared by the simulation (projectiles, aim guide, CPU) and renderers
 * (field visualisation), so everything agrees on how celestial bodies pull.
 */
import { GRAVITY_SOFTENING, MAX_BODY_ACCEL } from './constants.ts';
import type { Vec2 } from './math.ts';
import type { GravityBody } from './types.ts';

/**
 * Total acceleration (px/s²) that all bodies exert at (x, y), written into `out` (no allocation).
 * Softened inverse-square law: a = μ·d / (|d|² + s²)^(3/2) with s = radius × GRAVITY_SOFTENING,
 * capped at MAX_BODY_ACCEL.
 */
export function bodyAccel(bodies: readonly GravityBody[], x: number, y: number, out: Vec2): Vec2 {
  let ax = 0, ay = 0;
  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    const dx = b.x - x, dy = b.y - y;
    const s = b.radius * GRAVITY_SOFTENING;
    const d2 = dx * dx + dy * dy + s * s;
    const k = b.mu / (d2 * Math.sqrt(d2));
    ax += dx * k;
    ay += dy * k;
  }
  const m = Math.hypot(ax, ay);
  if (m > MAX_BODY_ACCEL) {
    ax *= MAX_BODY_ACCEL / m;
    ay *= MAX_BODY_ACCEL / m;
  }
  out.x = ax;
  out.y = ay;
  return out;
}

/** The body whose solid radius contains (x, y), or null. */
export function bodyAt(bodies: readonly GravityBody[], x: number, y: number): GravityBody | null {
  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    const dx = x - b.x, dy = y - b.y;
    if (dx * dx + dy * dy <= b.radius * b.radius) return b;
  }
  return null;
}

/** Surface pull of a body (px/s²) at its solid radius, handy for UI hints and tests. */
export function surfacePull(b: GravityBody): number {
  const s = b.radius * GRAVITY_SOFTENING;
  const d2 = b.radius * b.radius + s * s;
  return Math.min(MAX_BODY_ACCEL, (b.mu * b.radius) / (d2 * Math.sqrt(d2)));
}
