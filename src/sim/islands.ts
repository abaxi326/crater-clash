/**
 * Interspace battlefields (Gravity Well): each tank stands on its own floating asteroid, the two at
 * clearly different heights, with a few smaller rocks drifting between them. There is no ground strip
 * and no floor: below and around the rocks is open space. The asteroids keep their texture language
 * (surface layer, strata by depth, crystal veins) and get jagged, darker undersides.
 */
import { BEDROCK_ROWS, TANK_HALF_WIDTH, WORLD_H, WORLD_W } from '../core/constants.ts';
import type { BiomeDef } from '../core/biomes.ts';
import { hexToRgb, packRGBA } from '../core/color.ts';
import { clamp, lerp, smoothstep } from '../core/math.ts';
import { Rng, fbm1D, hash2, hashInt, makeNoise1D } from '../core/rng.ts';
import { Terrain } from './terrain.ts';

export interface IslandsTerrain {
  terrain: Terrain;
  /** Top surface y per column (WORLD_H where a column holds no rock). */
  surface: Float32Array;
  /** Tank spawn x positions [left player, right player], each on its own asteroid's flat pad. */
  spawns: [number, number];
  /** Rock outlines, for placement of celestial bodies and decorations. */
  rocks: IslandShape[];
}

export interface IslandShape {
  cx: number;
  cy: number;
  halfW: number;
  /** Highest and lowest y the rock reaches. */
  top: number;
  bottom: number;
  /** True for the two tank asteroids. */
  home: boolean;
}

interface Profile extends IslandShape {
  topAt: Float32Array;
  bottomAt: Float32Array;
  x0: number;
}

/** Highest-to-lowest gap between the two tank asteroids' pads. */
export const ISLAND_MIN_HEIGHT_GAP = 150;
const PAD_HALF = TANK_HALF_WIDTH + 14;

/**
 * Asteroid silhouettes. Homes: keel (a broken-off chunk tapering to a point), slab (thick, squared, flat
 * underside), wedge (thick under one end, thin at the other), twin (two keels under one top), arched (two legs
 * with an open arch between them, like a fragment of a natural bridge). Drifters add boulder (round), plate (long
 * and thin) and shard (a tilted splinter).
 */
export type RockKind = 'keel' | 'slab' | 'wedge' | 'twin' | 'arched' | 'boulder' | 'plate' | 'shard';
export const HOME_ROCK_KINDS: readonly RockKind[] = ['keel', 'slab', 'wedge', 'twin', 'arched'];
export const DRIFT_ROCK_KINDS: readonly RockKind[] = ['keel', 'boulder', 'plate', 'shard', 'twin'];

/** Underside depth factor (0..~1.1) at u ∈ [-1, 1] for a rock kind; `side` = which end is thick / where the arch is. */
function underside(kind: RockKind, u: number, side: number, k: number): number {
  const au = Math.abs(u);
  switch (kind) {
    case 'slab': return (1 - au ** 6) ** 0.35 * 0.75;
    case 'wedge': {
      const t = (u * side + 1) / 2; // 0 at the thin end, 1 at the thick end
      return (1 - au ** 4) ** 0.45 * lerp(0.2, 1.05, t ** 0.9);
    }
    case 'twin': {
      const lobe = (c: number, w: number) => Math.max(0, 1 - ((u - c) / w) ** 2) ** 0.8;
      return Math.max(lobe(-0.42, 0.5) * (0.8 + 0.2 * k), lobe(0.42, 0.5) * (1 - 0.2 * k), 0.22 * (1 - au ** 2));
    }
    case 'arched': {
      // Two legs; between them the underside rises to a thin deck (an open arch, centred away from the pad).
      const base = (1 - au ** 2.4) ** 0.7;
      const c = side * 0.32, w = 0.26 + 0.1 * k;
      const open = Math.max(0, 1 - ((u - c) / w) ** 2);
      return Math.max(0.16, base - open ** 0.6 * 0.86);
    }
    case 'boulder': return Math.sqrt(Math.max(0, 1 - au * au));
    case 'plate': return (1 - au ** 3) ** 0.6 * 0.45;
    case 'shard': {
      const t = (u * side + 1) / 2;
      return (1 - au ** 1.3) ** 0.9 * lerp(0.35, 1.1, t);
    }
    default: return (1 - au ** 1.45) ** 0.85;
  }
}

/** Top dome factor at u for a rock kind (1 = full topH). */
function topside(kind: RockKind, u: number, side: number): number {
  const au = Math.abs(u);
  switch (kind) {
    case 'slab': return (1 - au ** 8) ** 0.4;
    case 'boulder': return Math.sqrt(Math.max(0, 1 - au * au));
    case 'shard': { const t = (u * side + 1) / 2; return (1 - au ** 2) ** 0.7 * lerp(1.3, 0.3, t); }
    case 'plate': return (1 - au ** 6) ** 0.4;
    default: return Math.max(0, 1 - au ** 3.2) ** 0.55;
  }
}

function shapeRock(rng: Rng, seed: number, cx: number, cy: number, halfW: number, topH: number, botH: number, rough: number,
  padX: number | null, kind: RockKind = 'keel'): Profile {
  const n1 = makeNoise1D(hashInt(seed ^ 0x1001));
  const n2 = makeNoise1D(hashInt(seed ^ 0x2002));
  const x0 = Math.floor(cx - halfW);
  const width = Math.ceil(halfW * 2) + 1;
  const topAt = new Float32Array(width);
  const bottomAt = new Float32Array(width);
  const padY = cy - topH;
  // Thick end / arch side: away from the pad on homes, random on drifters.
  const side = padX !== null ? (padX >= cx ? -1 : 1) : rng.sign();
  const k = rng.next();
  let top = Infinity, bottom = -Infinity;
  for (let i = 0; i < width; i++) {
    const x = x0 + i;
    const u = clamp((x - cx) / halfW, -1, 1);
    const au = Math.abs(u);
    let t = cy - topH * topside(kind, u, side) - fbm1D(n1, x / 46, 3) * 7 * rough;
    if (padX !== null) {
      const d = Math.abs(x - padX);
      const w = d <= PAD_HALF ? 1 : 1 - smoothstep(0, 46, d - PAD_HALF);
      t = lerp(t, padY, w);
    }
    // Jagged underside (a broken-off chunk of a larger body), in the kind's silhouette.
    const keel = botH * underside(kind, u, side, k);
    let b = cy + keel + fbm1D(n2, x / 28, 4) * 16 * rough - Math.max(0, n2(x / 9 + 3.7)) * 10 * rough;
    b = Math.max(b, t + 18 * (1 - au) + 6);
    if (padX !== null && Math.abs(x - padX) <= PAD_HALF + 10) b = Math.max(b, padY + 44); // firm rock under the pad
    topAt[i] = t;
    bottomAt[i] = b;
    if (t < top) top = t;
    if (b > bottom) bottom = b;
  }
  return { cx, cy, halfW, top, bottom, home: padX !== null, topAt, bottomAt, x0 };
}

function overlaps(a: IslandShape, b: IslandShape, gap: number): boolean {
  return Math.abs(a.cx - b.cx) < a.halfW + b.halfW + gap && a.top - gap < b.bottom && b.top - gap < a.bottom;
}

/** Triangle wave in [-1, 1] with period 1 (angular kinks, unlike a sine's smooth worm-like wiggle). */
const tri = (u: number): number => 4 * Math.abs(u - Math.floor(u + 0.5)) - 1;

/**
 * Crystal seam strength (0..1) at (x, y): in about one 32 px cell in five, a mineral seam: a straight,
 * slightly kinked crack (piecewise-linear jag) that is widest in its middle and tapers to sharp points,
 * with a soft glow either side; about half also fork a short tapered branch. Deterministic per seed.
 */
export function veinAt(seed: number, x: number, y: number): number {
  // A seam may reach past its own cell: take the strongest of the neighbouring cells' seams (never clipped).
  const cx = x >> 5, cy = y >> 5;
  let m = 0;
  for (let j = cy - 1; j <= cy + 1; j++) {
    for (let i = cx - 1; i <= cx + 1; i++) {
      if (hash2(seed ^ 0x5a, i, j) >= 0.2) continue;
      const v = seamAt(seed, i, j, x - (i * 32 + 16), y - (j * 32 + 16));
      if (v > m) m = v;
    }
  }
  return m;
}

/** Strength of cell (cx, cy)'s seam at (dx, dy) from the cell's centre. */
function seamAt(seed: number, cx: number, cy: number, dx: number, dy: number): number {
  const h1 = hash2(seed ^ 0x2b, cx, cy), h2 = hash2(seed ^ 0x3c, cx, cy), h3 = hash2(seed ^ 0x4d, cx, cy);
  const th = h1 * Math.PI;
  const lx = dx - (h2 - 0.5) * 8, ly = dy - (h3 - 0.5) * 8;
  const cs = Math.cos(th), sn = Math.sin(th);
  const along = lx * cs + ly * sn, across = ly * cs - lx * sn;
  const half = 10 + h2 * 8;
  let m = 0;
  const u = Math.abs(along) / half;
  if (u < 1) {
    const jag = tri(along / (16 + h3 * 10) + h1 * 3) * 1.6; // one or two gentle kinks
    const dist = Math.abs(across - jag);
    const w = 1.7 * (1 - u * u); // thick middle, pointed ends
    if (dist < w) m = 0.85 * Math.sqrt(1 - dist / w);
    else if (dist < w + 2.5) m = 0.2 * (1 - (dist - w) / 2.5) * (1 - u);
  }
  if (h3 < 0.5) {
    // A short fork leaving the seam part-way along, at 35-60 degrees.
    const at = (h2 - 0.5) * half;
    const fa = th + (h1 < 0.5 ? 1 : -1) * (0.6 + h3 * 0.9);
    const bx = lx - at * cs, by = ly - at * sn;
    const fc = Math.cos(fa), fs = Math.sin(fa);
    const ba = bx * fc + by * fs, bc = Math.abs(by * fc - bx * fs);
    const blen = 4 + h1 * 4;
    if (ba > 0 && ba < blen) {
      const w = 1.1 * (1 - ba / blen);
      if (bc < w) m = Math.max(m, 0.7 * Math.sqrt(1 - bc / w));
    }
  }
  return m;
}

/** Generates the interspace battlefield for a Gravity Well game. Deterministic for (biome, seed). */
export function generateIslands(biome: BiomeDef, seed: number): IslandsTerrain {
  const rng = new Rng(hashInt(seed ^ 0x15a7d0));
  const rough = 0.6 + biome.terrain.roughness;
  const leftHigh = rng.chance(0.5);
  const highY = rng.range(0.36, 0.48) * WORLD_H;
  const lowY = Math.max(highY + ISLAND_MIN_HEIGHT_GAP + 30, rng.range(0.64, 0.76) * WORLD_H);
  const spawns: [number, number] = [
    Math.round(rng.range(0.1, 0.16) * WORLD_W),
    Math.round(rng.range(0.84, 0.9) * WORLD_W),
  ];
  // Two different home silhouettes.
  const kinds = rng.shuffle([...HOME_ROCK_KINDS]);
  const home = (sx: number, y: number, k: number): Profile => {
    const kind = kinds[k - 1];
    const halfW = kind === 'keel' || kind === 'wedge' ? rng.range(150, 205) : rng.range(170, 215);
    const botH = kind === 'slab' ? rng.range(80, 115) : kind === 'wedge' ? rng.range(140, 190) : rng.range(120, 170);
    // Keep the whole rock inside the world (an edge-cut rock shows a flat wall when the view is wider).
    const cx = clamp(sx + rng.range(-0.3, 0.3) * (halfW - PAD_HALF - 20), halfW + 8, WORLD_W - halfW - 8);
    return shapeRock(rng, hashInt(seed + k * 977), cx, y, halfW, rng.range(26, 40), botH, rough, sx, kind);
  };
  const profiles: Profile[] = [
    home(spawns[0], leftHigh ? highY : lowY, 1),
    home(spawns[1], leftHigh ? lowY : highY, 2),
  ];
  // Drifting rocks between the homes: cover and ricochet surfaces of varied shapes, never crowding the tanks.
  const extra = rng.int(1, 4);
  for (let attempt = 0, made = 0; attempt < 90 && made < extra; attempt++) {
    const kind = DRIFT_ROCK_KINDS[rng.int(0, DRIFT_ROCK_KINDS.length - 1)];
    const scale = made === 0 ? rng.range(0.9, 1.25) : rng.range(0.6, 1.1);
    let halfW: number, topH: number, botH: number;
    switch (kind) {
      case 'boulder': halfW = rng.range(28, 52) * scale; topH = halfW * rng.range(0.7, 0.9); botH = halfW * rng.range(0.75, 0.95); break;
      case 'plate': halfW = rng.range(60, 105) * scale; topH = rng.range(9, 15); botH = rng.range(22, 38); break;
      case 'shard': halfW = rng.range(30, 58) * scale; topH = rng.range(26, 52) * scale; botH = rng.range(50, 90) * scale; break;
      case 'twin': halfW = rng.range(60, 90) * scale; topH = rng.range(16, 28); botH = rng.range(40, 72) * scale; break;
      default: halfW = rng.range(38, 78) * scale; topH = rng.range(16, 32); botH = rng.range(36, 80) * scale;
    }
    const cx = rng.range(0.3, 0.7) * WORLD_W;
    const cy = rng.range(0.28, 0.84) * WORLD_H;
    const p = shapeRock(rng, hashInt(seed + 31 * (attempt + 7)), cx, cy, halfW, topH, botH, rough * 1.25, null, kind);
    if (p.bottom > WORLD_H - BEDROCK_ROWS - 20 || p.top < WORLD_H * 0.12) continue;
    if (profiles.some(q => overlaps(p, q, q.home ? 120 : 100))) continue;
    profiles.push(p);
    made++;
  }

  const terrain = new Terrain(WORLD_W, WORLD_H);
  const surface = new Float32Array(WORLD_W).fill(WORLD_H);
  const pal = biome.palette;
  const surf = hexToRgb(pal.surface), surfDark = hexToRgb(pal.surfaceDark);
  const strata = pal.strata.map(hexToRgb), accent = hexToRgb(pal.accent), bedrock = hexToRgb(pal.bedrock);
  const depthLayer = biome.terrain.surfaceDepth;
  const px = terrain.px, H = WORLD_H;
  for (const p of profiles) {
    for (let i = 0; i < p.topAt.length; i++) {
      const x = p.x0 + i;
      if (x < 0 || x >= WORLD_W) continue;
      const tTrue = p.topAt[i], bTrue = p.bottomAt[i];
      const t = Math.floor(tTrue), b = Math.ceil(bTrue);
      if (tTrue < surface[x]) surface[x] = tTrue;
      const thickness = Math.max(1, bTrue - tTrue);
      const base = x * H;
      for (let y = Math.max(0, t); y <= Math.min(H - 1, b); y++) {
        const d = y - tTrue;
        const fromBottom = bTrue - y;
        const g = hash2(seed ^ 0x77, x, y);
        const grain = (hash2(seed ^ 0x13, x >> 1, y >> 1) - 0.5) * 0.12;
        let r: number, gg: number, bb: number;
        if (d < depthLayer + g * 3) {
          const k = clamp(0.45 + grain * 3 + (g - 0.5) * 0.4, 0, 1);
          r = lerp(surf[0], surfDark[0], k); gg = lerp(surf[1], surfDark[1], k); bb = lerp(surf[2], surfDark[2], k);
        } else {
          const depthT = clamp((d - depthLayer) / Math.max(40, thickness * 0.8), 0, 0.999);
          const idx = depthT * (strata.length - 1);
          const i0 = Math.floor(idx), f = idx - i0;
          const c0 = strata[i0], c1 = strata[Math.min(strata.length - 1, i0 + 1)];
          const band = 0.94 + 0.06 * Math.sin((y + x * 0.07) / 7.5) + grain;
          r = lerp(c0[0], c1[0], f) * band; gg = lerp(c0[1], c1[1], f) * band; bb = lerp(c0[2], c1[2], f) * band;
          // Crystal seams glowing in the biome accent (a sparse set of 32 px cells, so no parallel pattern
          // that reads like rain): see veinAt().
          const m = veinAt(seed, x, y) * smoothstep(depthLayer + 6, depthLayer + 18, d) * smoothstep(12, 26, fromBottom);
          if (m > 0) { r = lerp(r, accent[0], m); gg = lerp(gg, accent[1], m); bb = lerp(bb, accent[2], m); }
        }
        // Darker, cooler underside near the keel.
        const under = 1 - smoothstep(0, 26, fromBottom);
        if (under > 0) {
          r = lerp(r, bedrock[0], under * 0.7); gg = lerp(gg, bedrock[1], under * 0.7); bb = lerp(bb, bedrock[2], under * 0.7);
        }
        if (g < 0.006) { r *= 1.2; gg *= 1.2; bb *= 1.18; }
        let a = 255;
        if (y === t) a = Math.round(255 * clamp(1 - (tTrue - t), 0, 1));
        else if (y === b) a = Math.round(255 * clamp(1 - (b - bTrue), 0, 1));
        if (a <= 4) continue;
        px[base + y] = packRGBA(clamp(r, 0, 255), clamp(gg, 0, 255), clamp(bb, 0, 255), a);
      }
    }
  }
  terrain.markAllDirty();
  const rocks: IslandShape[] = profiles.map(({ cx, cy, halfW, top, bottom, home }) => ({ cx, cy, halfW, top, bottom, home }));
  return { terrain, surface, spawns, rocks };
}
