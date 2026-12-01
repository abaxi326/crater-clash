/**
 * Planetary rings: a flat banded annulus rendered once, then projected (tilt + squash) into a
 * back half (behind the planet, with the planet's shadow) and a front half (over the planet).
 */
import { rgba, rgbToHex, type RGB } from '../../core/color.ts';
import { TAU, clamp01 } from '../../core/math.ts';
import { Rng, hashInt } from '../../core/rng.ts';
import { ctx2d, makeCanvas } from '../terrainLayer.ts';
import { LIGHT } from './sphere.ts';

export interface RingSprites {
  back: HTMLCanvasElement;
  front: HTMLCanvasElement;
  /** World half-size covered by each sprite. */
  extent: number;
  /** Ring plane squash (minor/major) and tilt, also used for the shadow band on the planet. */
  squash: number;
  tilt: number;
  inner: number;
  outer: number;
}

const hex = (c: RGB): string => rgbToHex(Math.round(c[0]), Math.round(c[1]), Math.round(c[2]));

/** Flat ring texture (top view), `outer` world units in radius. */
function flatRing(ramp: readonly RGB[], seed: number, inner: number, outer: number, ss: number): HTMLCanvasElement {
  const S = Math.ceil(outer * 2 * ss);
  const c = makeCanvas(S, S);
  const g = ctx2d(c);
  const rng = new Rng(hashInt(seed ^ 0x7e11));
  g.translate(S / 2, S / 2);
  g.scale(ss, ss);
  const steps = Math.ceil((outer - inner) * ss * 1.4);
  const gap = rng.range(0.55, 0.72);
  const gap2 = rng.range(0.2, 0.35);
  let dens = 0.6;
  for (let i = 0; i < steps; i++) {
    const f = i / steps;
    const r = inner + (outer - inner) * f;
    dens += (rng.next() - 0.5) * 0.35;
    dens = Math.min(1, Math.max(0.15, dens * 0.92 + 0.6 * 0.08));
    let a = dens;
    a *= clamp01(f / 0.06) * clamp01((1 - f) / 0.1);
    a *= 1 - 0.92 * Math.exp(-(((f - gap) / 0.018) ** 2));
    a *= 1 - 0.6 * Math.exp(-(((f - gap2) / 0.01) ** 2));
    const col = ramp[Math.min(ramp.length - 1, Math.floor(clamp01(f * 0.9 + (rng.next() - 0.5) * 0.25) * ramp.length))];
    g.strokeStyle = rgba(hex(col), a * 0.85);
    g.lineWidth = ((outer - inner) / steps) * 1.6;
    g.beginPath();
    g.arc(0, 0, r, 0, TAU);
    g.stroke();
  }
  return c;
}

/** Ring annulus radii and projection squash for a body (deterministic per seed; no sprites built). */
export function ringGeometry(seed: number, radius: number): { inner: number; outer: number; squash: number } {
  const rng = new Rng(hashInt(seed ^ 0x3a91));
  const inner = radius * rng.range(1.28, 1.4);
  const outer = radius * rng.range(2.05, 2.35);
  return { inner, outer, squash: rng.range(0.2, 0.3) };
}

/** Half the on-screen height of a ring (ellipse with semi-axes outer, outer·squash rotated by tilt). */
export function ringHalfHeight(seed: number, radius: number, tilt: number): number {
  const { outer, squash } = ringGeometry(seed, radius);
  return outer * Math.hypot(Math.sin(tilt), squash * Math.cos(tilt));
}

export function buildRings(ramp: readonly RGB[], seed: number, radius: number, tilt: number, ss: number): RingSprites {
  const job = ringsJob(ramp, seed, radius, tilt, ss);
  for (;;) {
    const r = job.next();
    if (r.done) return r.value;
  }
}

/** buildRings in steps (flat texture, far half, near half) so a game start can spread the work. */
export function* ringsJob(ramp: readonly RGB[], seed: number, radius: number, tilt: number, ss: number): Generator<void, RingSprites, void> {
  const { inner, outer, squash } = ringGeometry(seed, radius);
  const flat = flatRing(ramp, seed, inner, outer, ss);
  yield;
  const S = Math.ceil(outer * 2 * ss) + 4;
  const make = (front: boolean): HTMLCanvasElement => {
    const c = makeCanvas(S, S);
    const g = ctx2d(c);
    g.translate(S / 2, S / 2);
    g.rotate(tilt);
    g.beginPath();
    if (front) g.rect(-S, 0, S * 2, S);
    else g.rect(-S, -S, S * 2, S);
    g.clip();
    g.scale(1, squash);
    g.drawImage(flat, -flat.width / 2, -flat.height / 2);
    // Light falloff across the ring plane: lit toward the light, dimmer away from it.
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'source-atop';
    const lx = LIGHT.x, ly = LIGHT.y, m = Math.hypot(lx, ly);
    const R = outer * ss;
    const lg = g.createLinearGradient(S / 2 + (lx / m) * R, S / 2 + (ly / m) * R, S / 2 - (lx / m) * R, S / 2 - (ly / m) * R);
    lg.addColorStop(0, 'rgba(255,250,235,0.18)');
    lg.addColorStop(0.5, 'rgba(0,0,0,0)');
    lg.addColorStop(1, 'rgba(0,0,10,0.45)');
    g.fillStyle = lg;
    g.fillRect(0, 0, S, S);
    if (!front) {
      // The planet's shadow on the far side of the ring, away from the light.
      const sx = S / 2 - (lx / m) * radius * ss * 0.9, sy = S / 2 - (ly / m) * radius * ss * 0.35;
      const sg = g.createRadialGradient(sx, sy, radius * ss * 0.4, sx, sy, radius * ss * 1.25);
      sg.addColorStop(0, 'rgba(0,0,6,0.85)');
      sg.addColorStop(1, 'rgba(0,0,6,0)');
      g.fillStyle = sg;
      g.fillRect(0, 0, S, S);
    }
    g.globalCompositeOperation = 'source-over';
    return c;
  };
  const back = make(false);
  yield;
  return { back, front: make(true), extent: S / 2 / ss, squash, tilt, inner, outer };
}
