/**
 * Seeded 3D value noise for celestial-body surfaces. Sampling on the unit sphere keeps the
 * equirectangular surface maps seamless in longitude and undistorted at the poles.
 */
import { hashInt } from '../../core/rng.ts';

export type Noise3 = (x: number, y: number, z: number) => number;

const fade = (t: number): number => t * t * (3 - 2 * t);

/** Smooth value noise in [-1, 1]. */
export function makeNoise3(seed: number): Noise3 {
  const perm = new Uint8Array(512);
  const vals = new Float32Array(256);
  let s = hashInt(seed) || 1;
  const rnd = (): number => {
    s = hashInt(s + 0x9e3779b9);
    return (s >>> 0) / 4294967296;
  };
  for (let i = 0; i < 256; i++) {
    perm[i] = i;
    vals[i] = rnd() * 2 - 1;
  }
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const t = perm[i];
    perm[i] = perm[j];
    perm[j] = t;
  }
  for (let i = 0; i < 256; i++) perm[i + 256] = perm[i];
  const h = (x: number, y: number, z: number): number => vals[perm[perm[perm[x & 255] + (y & 255)] + (z & 255)]];
  return (x, y, z) => {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    const u = fade(x - xi), v = fade(y - yi), w = fade(z - zi);
    const a0 = h(xi, yi, zi), a1 = h(xi + 1, yi, zi);
    const b0 = h(xi, yi + 1, zi), b1 = h(xi + 1, yi + 1, zi);
    const c0 = h(xi, yi, zi + 1), c1 = h(xi + 1, yi, zi + 1);
    const d0 = h(xi, yi + 1, zi + 1), d1 = h(xi + 1, yi + 1, zi + 1);
    const ab = a0 + (a1 - a0) * u + (b0 + (b1 - b0) * u - (a0 + (a1 - a0) * u)) * v;
    const cd = c0 + (c1 - c0) * u + (d0 + (d1 - d0) * u - (c0 + (c1 - c0) * u)) * v;
    return ab + (cd - ab) * w;
  };
}

/** Fractal sum, roughly in [-1, 1]. */
export function fbm3(n: Noise3, x: number, y: number, z: number, octaves: number, lac = 2.03, gain = 0.5): number {
  let sum = 0, amp = 1, norm = 0, f = 1;
  for (let i = 0; i < octaves; i++) {
    sum += n(x * f + i * 17.3, y * f - i * 9.1, z * f + i * 5.7) * amp;
    norm += amp;
    amp *= gain;
    f *= lac;
  }
  return sum / norm;
}

/** Ridged fractal in [0, 1] (sharp crests: mountain ranges, canyons, ice cracks). */
export function ridged3(n: Noise3, x: number, y: number, z: number, octaves: number): number {
  let sum = 0, amp = 0.5, f = 1, norm = 0;
  for (let i = 0; i < octaves; i++) {
    const r = 1 - Math.abs(n(x * f + i * 31.7, y * f + i * 3.3, z * f - i * 12.9));
    sum += r * r * amp;
    norm += amp;
    amp *= 0.5;
    f *= 2.1;
  }
  return sum / norm;
}
