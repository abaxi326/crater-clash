/**
 * Procedural classic battlefields. Each one combines:
 * - a layout (src/core/layouts.ts): the large-scale shape (hills, mesas, canyon, summits, terraces, basin,
 *   arches, caverns), with per-game random amplitude, roughness and feature counts, positions and widths;
 * - the biome's surface detail (dune ripples, jagged ridges, crater pits, rift spires, soft hills);
 * - true 2D features carved into the solid for Stone Arches and Caverns (natural bridges, caves, undercut
 *   ledges): rounded, noise-warped signed-distance shapes, so they read as erosion, never as stamps;
 * - a layered, textured soil palette whose strata run continuously through cliffs, arches and caves.
 * Deterministic for (biome, seed, layout). Interspace biomes build floating asteroids (islands.ts).
 *
 * Guarantees for every layout, biome and seed (tests/layouts.test.ts): flat spawn pads with open sky above
 * them, no tank in a cave, a ballistic path between the tanks, surface heights within
 * [SURFACE_MIN_Y, SURFACE_MAX_Y], and generation well under 60 ms.
 */
import { BEDROCK_ROWS, TANK_HALF_WIDTH, WORLD_H, WORLD_W } from '../core/constants.ts';
import type { BiomeDef } from '../core/biomes.ts';
import { hexToRgb, packRGBA, type RGB } from '../core/color.ts';
import { clamp, lerp, smoothstep } from '../core/math.ts';
import { Rng, fbm1D, hash1, hash2, hashInt, makeNoise1D } from '../core/rng.ts';
import { Terrain, type PixelPainter } from './terrain.ts';
import { generateIslands } from './islands.ts';
import { TERRAIN_LAYOUTS } from '../core/layouts.ts';
import type { TerrainLayout } from '../core/types.ts';

export interface GeneratedTerrain {
  terrain: Terrain;
  /** Original surface height (y) per column (the top-most solid; caves and arch windows lie below it). */
  surface: Float32Array;
  /** Tank spawn x positions [left player, right player]; the ground there is flattened. */
  spawns: [number, number];
  /** The classic layout used (null for interspace asteroids). */
  layout: TerrainLayout | null;
}

/** Highest crest (smallest y) a classic surface reaches. */
export const SURFACE_MIN_Y = Math.round(WORLD_H * 0.22);
/** Lowest valley floor (largest y) a classic surface reaches. */
export const SURFACE_MAX_Y = WORLD_H - BEDROCK_ROWS - 70;
/** Air kept clear above each spawn pad (px above the hull's footprint). */
export const PAD_SKY_CLEARANCE = 160;

/**
 * The layout of a classic game: the requested one, or a seeded pick for 'random'. The pick is uniform
 * (every layout suits every biome; the biome supplies the detail), and depends on the seed only, so every
 * caller (setup preview, generateTerrain, makeDirtPainter) agrees.
 */
export function resolveLayout(layout: TerrainLayout | 'random', seed: number): TerrainLayout {
  if (layout !== 'random') return layout;
  const rng = new Rng(hashInt((seed ^ 0x1a7e05) >>> 0));
  return TERRAIN_LAYOUTS[rng.int(0, TERRAIN_LAYOUTS.length - 1)];
}

// --- Noise tiles --------------------------------------------------------------------------------------

const TILE = 512;
const TILE_MASK = TILE - 1;

/** Tileable fractal value noise in [-1, 1], TILE × TILE, column-major (x * TILE + y: columns are contiguous, like the terrain). */
function tileNoise(seed: number, cells: number, octaves: number): Float32Array {
  const out = new Float32Array(TILE * TILE);
  let amp = 1, norm = 0;
  for (let o = 0; o < octaves; o++) {
    const c = cells << o;
    const cellSize = TILE / c;
    const lattice = new Float32Array(c * c);
    for (let i = 0; i < c * c; i++) lattice[i] = hash2(seed + o * 101, i % c, Math.floor(i / c)) * 2 - 1;
    for (let y = 0; y < TILE; y++) {
      const fy = y / cellSize, iy = Math.floor(fy), ty0 = fy - iy;
      const ty = ty0 * ty0 * (3 - 2 * ty0);
      const r0 = (iy % c) * c, r1 = ((iy + 1) % c) * c;
      for (let x = 0; x < TILE; x++) {
        const fx = x / cellSize, ix = Math.floor(fx), tx0 = fx - ix;
        const tx = tx0 * tx0 * (3 - 2 * tx0);
        const c0 = ix % c, c1 = (ix + 1) % c;
        const a = lattice[r0 + c0], b = lattice[r0 + c1], cc = lattice[r1 + c0], d = lattice[r1 + c1];
        const top = a + (b - a) * tx, bottom = cc + (d - cc) * tx;
        out[x * TILE + y] += (top + (bottom - top) * ty) * amp;
      }
    }
    norm += amp;
    amp *= 0.5;
  }
  for (let i = 0; i < out.length; i++) out[i] /= norm;
  return out;
}

/**
 * The two texture tiles are seed-independent (built once per session); each game samples them at its own
 * seeded offset, which varies the pattern without paying ~15 ms per battlefield to rebuild them.
 */
let tiles: { grain: Float32Array; broad: Float32Array } | null = null;
const noiseTiles = (): { grain: Float32Array; broad: Float32Array } =>
  (tiles ??= { grain: tileNoise(0x51ed27, 64, 2), broad: tileNoise(0x2c1b3c6d, 6, 4) });

const sampleTile = (tex: Float32Array, x: number, y: number): number => tex[((x | 0) & TILE_MASK) * TILE + ((y | 0) & TILE_MASK)];

/** One period of sin(2πt) sampled at 1024 steps (strata banding). */
const SIN_LUT = (() => {
  const t = new Float32Array(1024);
  for (let i = 0; i < 1024; i++) t[i] = Math.sin((i / 1024) * Math.PI * 2);
  return t;
})();

/** Pebbles and grit per 2×2 cell: 0 plain, 1 bright pebble, 2 dark grit (a hashed tile, sampled per game offset). */
const PEBBLES = (() => {
  const t = new Uint8Array(TILE * TILE);
  for (let i = 0; i < t.length; i++) {
    const h = hash2(0x99, i & TILE_MASK, i >> 9);
    t[i] = h < 0.006 ? 1 : h > 0.993 ? 2 : 0;
  }
  return t;
})();

/** Depth ambient occlusion 1 - 0.3·smoothstep(0, 560, d) for d = 0..560. */
const AO_LUT = (() => {
  const t = new Float32Array(561);
  for (let i = 0; i <= 560; i++) t[i] = 1 - 0.3 * smoothstep(0, 560, i);
  return t;
})();
const aoAt = (d: number): number => (d <= 0 ? 1 : d >= 560 ? 0.7 : AO_LUT[d | 0]);

/** Packs clamped colour channels (0..255) and alpha. */
const pack = (r: number, g: number, b: number, a: number): number =>
  (((a & 255) << 24) | ((b > 255 ? 255 : b < 0 ? 0 : b) << 16) | ((g > 255 ? 255 : g < 0 ? 0 : g) << 8) | (r > 255 ? 255 : r < 0 ? 0 : r)) >>> 0;

/** Box blur with edge clamping (prefix sums: O(n) for any radius). */
function boxBlur(src: Float32Array, radius: number): Float32Array {
  if (radius <= 0) return src;
  const n = src.length;
  const pre = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + src[i];
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - radius), b = Math.min(n - 1, i + radius);
    out[i] = (pre[b + 1] - pre[a]) / (b - a + 1);
  }
  return out;
}

/** Smooth minimum (polynomial, blend width k): unions cave shapes with rounded joins. */
const smin = (a: number, b: number, k: number): number => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};

// --- Carved hollows (Stone Arches windows, caves, undercut ledges) ---------------------------------------

/** Rounded blend between overlapping hollows (px). */
const CAVE_BLEND = 20;
/** Amplitude of the noise that roughens hollow walls (px). */
const CAVE_WARP = 8;

/**
 * A hollow carved into the solid, as a signed distance (negative inside): an ellipse with separate upper
 * and lower radii (kind 0: arch windows, rock shelters, pockets) or a rounded cone a→b (kind 1: tunnels).
 */
interface Cavity {
  kind: 0 | 1;
  ax: number; ay: number; bx: number; by: number;
  /** Cone radii at a and b (kind 1). */
  ra: number; rb: number;
  /** Ellipse radii (kind 0, centred on a). */
  rx: number; ryT: number; ryB: number;
  /** Bounds including the blend and warp margins. */
  x0: number; x1: number; y0: number; y1: number;
}

const CAVE_MARGIN = CAVE_BLEND * 0.5 + CAVE_WARP + 2;

function ellipseCavity(cx: number, cy: number, rx: number, ryT: number, ryB: number): Cavity {
  return {
    kind: 0, ax: cx, ay: cy, bx: cx, by: cy, ra: 0, rb: 0, rx, ryT, ryB,
    x0: Math.floor(cx - rx - CAVE_MARGIN), x1: Math.ceil(cx + rx + CAVE_MARGIN),
    y0: Math.floor(cy - ryT - CAVE_MARGIN), y1: Math.ceil(cy + ryB + CAVE_MARGIN),
  };
}

function coneCavity(ax: number, ay: number, ra: number, bx: number, by: number, rb: number): Cavity {
  const m = Math.max(ra, rb) + CAVE_MARGIN;
  return {
    kind: 1, ax, ay, bx, by, ra, rb, rx: 0, ryT: 0, ryB: 0,
    x0: Math.floor(Math.min(ax, bx) - m), x1: Math.ceil(Math.max(ax, bx) + m),
    y0: Math.floor(Math.min(ay, by) - m), y1: Math.ceil(Math.max(ay, by) + m),
  };
}

/** Approximate signed distance (px) from (x, y) to the hollow's wall; negative inside. */
function cavityDist(c: Cavity, x: number, y: number): number {
  if (c.kind === 0) {
    const px = x - c.ax, py = y - c.ay;
    const ry = py < 0 ? c.ryT : c.ryB, rx = c.rx;
    const k0 = Math.hypot(px / rx, py / ry);
    const k1 = Math.hypot(px / (rx * rx), py / (ry * ry));
    return k1 > 1e-9 ? (k0 * (k0 - 1)) / k1 : -Math.min(rx, ry);
  }
  const ex = c.bx - c.ax, ey = c.by - c.ay;
  const px = x - c.ax, py = y - c.ay;
  const t = clamp((px * ex + py * ey) / Math.max(1e-6, ex * ex + ey * ey), 0, 1);
  return Math.hypot(px - ex * t, py - ey * t) - (c.ra + (c.rb - c.ra) * t);
}

/** Highest surface point (smallest y) and lowest (largest y) over columns [x0, x1]. */
function spanHeights(hts: Float32Array, x0: number, x1: number): { top: number; low: number } {
  let top = Infinity, low = -Infinity;
  for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(WORLD_W - 1, Math.ceil(x1)); x++) {
    if (hts[x] < top) top = hts[x];
    if (hts[x] > low) low = hts[x];
  }
  return { top, low };
}

// --- Layout shapes ---------------------------------------------------------------------------------------

/** A natural bridge: the window carved under a fin of rock once the surface is final. */
interface ArchSpec { cx: number; rx: number; ryT: number; ryB: number; footL: number; footR: number }
/** A cliff step whose foot is undercut into a rock shelter (Caverns). dir: side of the high ground. */
interface LedgeSpec { x: number; dir: -1 | 1; width: number }

interface ShapeCtx {
  rng: Rng;
  /** Layout amplitude (px) and roughness for this game. */
  A: number; R: number;
  n1: (x: number) => number; n2: (x: number) => number; n3: (x: number) => number;
  spawns: [number, number];
  /** Elevation above the biome's base line (px, up positive) and how much biome detail applies (0..1). */
  e: Float32Array; calm: Float32Array;
  arches: ArchSpec[]; ledges: LedgeSpec[];
  /** Caverns: carve tunnels, chambers and pockets. */
  caves: boolean;
  /** Surface smoothing radius (px), how far strata follow the surface, and strata band contrast. */
  blur: number; lift: number; band: number;
}

/** Raised-cosine bump: 1 at d = 0, 0 from d = w. */
const bump = (d: number, w: number): number => (d >= w ? 0 : 0.5 + 0.5 * Math.cos((Math.PI * d) / w));
/** Half-width of the flattened pad plus its blend shoulder (see flattenSpawn). */
const PAD_REACH = Math.ceil(TANK_HALF_WIDTH + 8) + 60;
/** True when columns [x0, x1] stay clear of both pads (with extra margin). */
const clearOfPads = (c: ShapeCtx, x0: number, x1: number, margin = 0): boolean =>
  c.spawns.every(s => x1 < s - PAD_REACH - margin || x0 > s + PAD_REACH + margin);

/** Gentle slopes: long swells and a few broad hills. */
function shapeRolling(c: ShapeCtx): void {
  const { rng, A, n1, n2 } = c;
  const L = rng.range(420, 700), k2 = rng.range(0.14, 0.3), off = rng.range(0, 50);
  const swells = Array.from({ length: rng.int(2, 4) }, () => ({
    cx: rng.range(0.1, 0.9) * WORLD_W, w: rng.range(200, 420), h: A * rng.range(-0.5, 0.85),
  }));
  for (let x = 0; x < WORLD_W; x++) {
    let e = A * (0.9 * fbm1D(n1, x / L + off, 3) + k2 * fbm1D(n2, x / (L * 0.38), 2));
    for (const s of swells) e += s.h * bump(Math.abs(x - s.cx), s.w);
    c.e[x] = e;
  }
  c.blur = 5;
}

/** Flat-topped plateaus and buttes with sheer cliffs above talus aprons, over a low plain. */
function shapeMesas(c: ShapeCtx): void {
  const { rng, A, n1, n3 } = c;
  const plainOff = rng.range(-0.3, -0.1);
  for (let x = 0; x < WORLD_W; x++) {
    c.e[x] = A * (plainOff + 0.22 * fbm1D(n1, x / 560, 3));
    c.calm[x] = 0.7;
  }
  interface Mesa { cx: number; w: number; h: number; cliff: number; talus: number; tilt: number }
  const mesas: Mesa[] = [];
  const want = rng.int(2, 4);
  for (let attempt = 0; attempt < 80 && mesas.length < want; attempt++) {
    const butte = rng.chance(0.3);
    const w = butte ? rng.range(36, 70) : rng.range(80, 210);
    const m: Mesa = {
      cx: rng.range(0.06, 0.94) * WORLD_W, w,
      h: A * (butte ? rng.range(1.1, 1.6) : rng.range(0.55, 1.25)),
      cliff: rng.range(5, 14), talus: rng.range(28, 70), tilt: rng.range(-0.06, 0.06),
    };
    const reach = m.w + m.cliff + m.talus;
    if (mesas.some(o => Math.abs(o.cx - m.cx) < reach + o.w + o.cliff + o.talus * 0.5 + 30)) continue;
    // A pad sits wholly on a mesa top or wholly off it, never on a cliff edge.
    const padOk = c.spawns.every(s => {
      const d = Math.abs(s - m.cx);
      return d < m.w - PAD_REACH + 30 || d > reach + PAD_REACH - 20;
    });
    if (!padOk) continue;
    mesas.push(m);
  }
  for (const m of mesas) {
    const cap = rng.chance(0.4) && m.w > 110 ? { w: m.w * rng.range(0.3, 0.5), h: m.h * rng.range(0.22, 0.38), dx: rng.range(-0.3, 0.3) * m.w } : null;
    for (let x = Math.max(0, Math.floor(m.cx - m.w - m.cliff - m.talus)); x < Math.min(WORLD_W, m.cx + m.w + m.cliff + m.talus); x++) {
      const d = Math.abs(x - m.cx);
      let p: number;
      if (d <= m.w) p = 1 + m.tilt * ((x - m.cx) / m.w) - 0.03 * Math.abs(fbm1D(n3, x / 40, 2));
      else if (d <= m.w + m.cliff) p = 1 - 0.78 * smoothstep(0, 1, (d - m.w) / m.cliff);
      else p = 0.22 * (1 - (d - m.w - m.cliff) / m.talus) ** 1.6;
      let e = c.e[x] + m.h * p;
      if (cap) {
        const dc = Math.abs(x - m.cx - cap.dx);
        if (dc < cap.w + 8) e += cap.h * (dc <= cap.w ? 1 : 1 - smoothstep(0, 8, dc - cap.w));
      }
      if (e > c.e[x]) {
        c.e[x] = e;
        c.calm[x] = d <= m.w ? 0.12 : d <= m.w + m.cliff ? 0.25 : 0.6;
      }
    }
  }
  c.blur = 2; c.lift = 0.05; c.band = 0.12;
}

/** Stepped profile in [0, 1]: n treads joined by steep risers (riser = fraction of each step). */
const stepped = (t: number, n: number, riser: number): number => {
  const q = clamp(t, 0, 1) * n, i = Math.min(n - 1, Math.floor(q));
  return (i + smoothstep(1 - riser, 1, q - i)) / n;
};

/** A deep gorge between two rim plateaus, its walls broken by ledges. */
function shapeCanyon(c: ShapeCtx): void {
  const { rng, A, n1, n2, spawns } = c;
  const mid = rng.range(0.43, 0.57) * WORLD_W;
  const room = Math.min(mid - spawns[0], spawns[1] - mid) - PAD_REACH - 30;
  const half = [clamp(rng.range(190, 320), 140, room), clamp(rng.range(190, 320), 140, room)];
  const floorHalf = rng.range(22, 80);
  const steps = [rng.int(2, 4), rng.int(2, 4)], riser = rng.range(0.1, 0.26);
  const rimL = A * rng.range(0.15, 0.6), rimR = A * rng.range(0.15, 0.6);
  const depth = A * rng.range(1.5, 2.2);
  const outerFall = A * rng.range(0, 0.35);
  for (let x = 0; x < WORLD_W; x++) {
    const side = x < mid ? 0 : 1;
    const rim = side === 0 ? rimL : rimR;
    // Rims fall away gently toward the world edges.
    const out = side === 0 ? smoothstep(mid - half[0], 0, x) : smoothstep(mid + half[1], WORLD_W, x);
    let e = rim - outerFall * out + A * 0.16 * fbm1D(n1, x / 470, 3);
    const d = Math.abs(x - mid);
    if (d < half[side]) {
      const t = clamp((d - floorHalf) / (half[side] - floorHalf), 0, 1);
      // Walls: mostly ledges and cliffs, a little straight talus; a narrow inner slot at the bottom.
      const wall = lerp(t, stepped(t, steps[side], riser), 0.85);
      const gorge = depth * (1 - wall) + A * 0.05 * fbm1D(n2, x / 60, 2) * t;
      e -= gorge;
      c.calm[x] = 0.35 + 0.4 * t;
    } else c.calm[x] = 0.8;
    c.e[x] = e;
  }
  c.blur = 2; c.lift = 0.05; c.band = 0.12;
}

/** Two great peaks in the middle with a saddle between, over low foothills. */
function shapeTwinSummits(c: ShapeCtx): void {
  const { rng, A, n1, n2, spawns } = c;
  const mid = rng.range(0.45, 0.55) * WORLD_W;
  const gap = rng.range(0.12, 0.24) * WORLD_W;
  const peaks = [mid - gap / 2, mid + gap / 2].map((cx, i) => {
    const room = (i === 0 ? cx - spawns[0] : spawns[1] - cx) - PAD_REACH - 10;
    return {
      cx: cx + rng.range(-25, 25), w: clamp(rng.range(170, 300), 120, room),
      h: A * rng.range(1.35, 2.1), p: rng.range(1.2, 2.2), q: rng.range(1.1, 1.9),
    };
  });
  const foot = rng.range(-0.25, 0.05);
  for (let x = 0; x < WORLD_W; x++) {
    let e = A * (foot + 0.3 * fbm1D(n1, x / 520, 3));
    let pk = 0;
    for (const p of peaks) {
      const u = Math.abs(x - p.cx) / p.w;
      if (u < 1) pk = Math.max(pk, p.h * (1 - u ** p.p) ** p.q * (1 + 0.06 * fbm1D(n2, x / 70, 2)));
    }
    e += pk;
    c.e[x] = e;
  }
  c.blur = 3; c.lift = 0.3;
}

/** Stepped ledges: a stairway massif in the middle, or a long climb from one side to the other. */
function shapeTerraces(c: ShapeCtx): void {
  const { rng, A, n1, n2, spawns } = c;
  const variant = rng.next();
  const mid = rng.range(0.42, 0.58) * WORLD_W;
  const stepH = variant < 0.6 ? rng.range(34, 66) : rng.range(26, 44), riser = rng.range(0.14, 0.32);
  const top = A * rng.range(1.1, 1.75);
  const span = Math.min(mid - spawns[0], spawns[1] - mid) * rng.range(0.85, 1.1);
  const dir = rng.sign();
  const base = A * rng.range(-0.35, -0.1);
  for (let x = 0; x < WORLD_W; x++) {
    let env: number;
    if (variant < 0.6) env = top * (1 - smoothstep(0, span, Math.abs(x - mid)) ** 0.85);
    else {
      // One long climb, highest near one tank and lowest near the other.
      const t = dir > 0 ? x / WORLD_W : 1 - x / WORLD_W;
      env = top * smoothstep(0.08, 0.92, t) ** 0.9;
    }
    env += A * 0.22 * fbm1D(n2, x / 240, 2);
    const q = Math.max(0, env) / stepH, i = Math.floor(q), f = q - i;
    const tread = smoothstep(1 - riser, 1, f);
    c.e[x] = base + lerp((i + tread) * stepH, env, 0.1) + A * 0.06 * fbm1D(n1, x / 400, 2);
    c.calm[x] = tread < 0.02 ? 0.18 : 0.4;
  }
  c.blur = 2; c.lift = 0.08; c.band = 0.1;
}

/** A wide bowl between two raised rims; the tanks hold the outer shoulders. */
function shapeBasin(c: ShapeCtx): void {
  const { rng, A, n1, n2, spawns } = c;
  const rl = Math.max(spawns[0] + PAD_REACH + rng.range(20, 90), WORLD_W * rng.range(0.24, 0.32));
  const rr = Math.min(spawns[1] - PAD_REACH - rng.range(20, 90), WORLD_W * rng.range(0.68, 0.76));
  const hl = A * rng.range(0.35, 0.95), hr = A * rng.range(0.35, 0.95);
  const depth = A * rng.range(1.0, 1.6);
  const p = rng.range(1.4, 2.6);
  const lip = A * rng.range(0.08, 0.22), lipW = rng.range(18, 40);
  const variant = rng.next();
  const flat = variant < 0.35 ? rng.range(0.7, 0.85) : 2;
  const mound = variant > 0.7 ? { cx: rng.range(0.42, 0.58) * WORLD_W, w: rng.range(60, 130), h: depth * rng.range(0.25, 0.5) } : null;
  for (let x = 0; x < WORLD_W; x++) {
    let e: number;
    if (x < rl) e = hl - A * 0.3 * smoothstep(rl, 0, x);
    else if (x > rr) e = hr - A * 0.3 * smoothstep(rr, WORLD_W, x);
    else {
      const t = (x - rl) / (rr - rl);
      const bowl = Math.min(flat, (1 - Math.abs(2 * t - 1) ** p)) * depth;
      e = lerp(hl, hr, smoothstep(0, 1, t)) - bowl;
      if (mound) e += mound.h * bump(Math.abs(x - mound.cx), mound.w);
    }
    e += lip * (Math.exp(-(((x - rl) / lipW) ** 2)) + Math.exp(-(((x - rr) / lipW) ** 2)));
    e += A * (0.12 * fbm1D(n1, x / 420, 3) + 0.04 * fbm1D(n2, x / 90, 2));
    c.e[x] = e;
    c.calm[x] = x > rl && x < rr ? 0.55 : 0.8;
  }
  c.blur = 4; c.lift = 0.25;
}

/** Fins of rock pierced by natural bridges over sunken gaps, on rolling ground. */
function shapeArches(c: ShapeCtx): void {
  const { rng, A, n1, n2, spawns } = c;
  const off = rng.range(-0.2, 0.15);
  for (let x = 0; x < WORLD_W; x++) {
    c.e[x] = A * (off + 0.28 * fbm1D(n1, x / 500, 3) + 0.05 * fbm1D(n2, x / 120, 2));
    c.calm[x] = 0.9;
  }
  const want = rng.chance(0.45) ? 2 : 1;
  const lo = spawns[0] + PAD_REACH + 30, hi = spawns[1] - PAD_REACH - 30;
  const fins: { cx: number; reach: number }[] = [];
  for (let attempt = 0; attempt < 60 && fins.length < want; attempt++) {
    const rx = want === 2 ? rng.range(55, 115) : rng.range(80, 175);
    const legW = rng.range(16, 34), shoulder = rng.range(25, 75);
    const reach = rx + legW + shoulder;
    if (lo + reach > hi - reach) continue;
    const cx = rng.range(lo + reach, hi - reach);
    if (fins.some(f => Math.abs(f.cx - cx) < f.reach + reach + 20)) continue;
    const ryT = clamp(rx * rng.range(0.7, 1.1), 40, 150), ryB = rng.range(12, 55);
    const deck = rng.range(24, 44), dome = rng.range(0, 26);
    const finTop = c.e[Math.round(cx)] + ryT + deck + rng.range(0, 40);
    const plate = rx + legW;
    for (let x = Math.max(0, Math.floor(cx - reach)); x < Math.min(WORLD_W, cx + reach); x++) {
      const d = Math.abs(x - cx);
      const p = d <= plate ? 1 : (1 - smoothstep(0, 1, (d - plate) / shoulder)) ** 1.25;
      const top = finTop + dome * (1 - (Math.min(d, plate) / plate) ** 2) + 3 * fbm1D(n2, x / 25, 2);
      const e = lerp(c.e[x], top, p);
      if (e > c.e[x]) { c.e[x] = e; c.calm[x] = lerp(0.9, 0.2, p); }
    }
    fins.push({ cx, reach });
    c.arches.push({ cx: cx + rng.range(-0.3, 0.3) * legW, rx, ryT, ryB, footL: cx - reach - 12, footR: cx + reach + 12 });
  }
  c.blur = 3; c.lift = 0.06; c.band = 0.11;
}

/** Raised, hollow ground: cliff steps undercut into rock shelters, with tunnels and chambers below. */
function shapeCaverns(c: ShapeCtx): void {
  const { rng, A, n1, n2, spawns } = c;
  const raise = A * rng.range(0.2, 0.55);
  for (let x = 0; x < WORLD_W; x++) {
    c.e[x] = raise + A * (0.3 * fbm1D(n1, x / 480, 3) + 0.06 * fbm1D(n2, x / 110, 2));
    c.calm[x] = 0.8;
  }
  const want = rng.int(1, 3);
  const lo = spawns[0] + PAD_REACH + 70, hi = spawns[1] - PAD_REACH - 70;
  for (let attempt = 0; attempt < 40 && c.ledges.length < want; attempt++) {
    const x0 = rng.range(lo, hi), dir = rng.sign();
    if (c.ledges.some(l => Math.abs(l.x - x0) < 240)) continue;
    const h = A * rng.range(0.7, 1.15), width = rng.range(6, 14);
    const len = rng.range(240, 460), fall = rng.range(180, 340);
    for (let x = 0; x < WORLD_W; x++) {
      const along = (x - x0) * dir; // > 0 on the high side
      if (along < -width) continue;
      const rise = smoothstep(-width, width, along);
      const keep = 1 - smoothstep(len, len + fall, along);
      c.e[x] += h * rise * keep;
      if (along < width * 2) c.calm[x] = 0.3;
    }
    c.ledges.push({ x: x0, dir, width });
  }
  c.caves = true;
  c.blur = 2; c.lift = 0.15; c.band = 0.09;
}

const SHAPES: Record<TerrainLayout, (c: ShapeCtx) => void> = {
  rolling: shapeRolling, mesas: shapeMesas, canyon: shapeCanyon, twinSummits: shapeTwinSummits,
  terraces: shapeTerraces, basin: shapeBasin, arches: shapeArches, caverns: shapeCaverns,
};

// --- Battlefield assembly ----------------------------------------------------------------------------------

/** Keeps crests and floors inside [SURFACE_MIN_Y, SURFACE_MAX_Y] with a soft knee, not a flat clip. */
function softLimit(y: number): number {
  const lo = SURFACE_MIN_Y + 50, hi = SURFACE_MAX_Y - 40;
  if (y < lo) return lo - 50 * (1 - Math.exp((y - lo) / 50));
  if (y > hi) return hi + 40 * (1 - Math.exp((hi - y) / 40));
  return y;
}

/** The biome's own surface detail at column x (px, up positive), layered over the layout's shape. */
function makeDetail(biome: BiomeDef, seed: number, rng: Rng, R: number): (x: number) => number {
  const d1 = makeNoise1D(hashInt(seed + 41)), d2 = makeNoise1D(hashInt(seed + 53)), d3 = makeNoise1D(hashInt(seed + 67));
  const dA = biome.terrain.amplitude * rng.range(0.8, 1.2);
  switch (biome.terrain.style) {
    case 'dunes': {
      const period = rng.range(160, 240), skew = rng.range(0.4, 0.75);
      return x => {
        const phase = x / period + d1(x / 720) * 2.4;
        return dA * 0.17 * Math.sin(phase + skew * Math.sin(phase)) + 8 * R * fbm1D(d3, x / 55, 2);
      };
    }
    case 'peaks':
      return x => {
        const ridge = 1 - Math.abs(fbm1D(d1, x / 160, 4));
        return dA * 0.22 * (ridge * ridge - 0.45) + 15 * R * fbm1D(d3, x / 36, 2);
      };
    case 'craters':
      return x => dA * 0.1 * fbm1D(d1, x / 150, 2) + 3 * fbm1D(d3, x / 30, 2);
    case 'rift': {
      const spire = rng.range(0.35, 0.6);
      return x => dA * spire * Math.max(0, d2(x / 85)) ** 3 + dA * 0.12 * fbm1D(d1, x / 220, 4) + 6 * R * fbm1D(d3, x / 30, 2);
    }
    default:
      return x => dA * 0.12 * fbm1D(d1, x / 170, 3) * (0.5 + R);
  }
}

function flattenSpawn(hts: Float32Array, sx: number): void {
  // Pad wider than the hull (plus a little slack) so the tank sits flush, then a smooth shoulder.
  const flat = Math.ceil(TANK_HALF_WIDTH + 8), blend = 60;
  let sum = 0, n = 0;
  for (let x = Math.floor(sx - flat); x <= sx + flat; x++) {
    if (x >= 0 && x < WORLD_W) { sum += hts[x]; n++; }
  }
  const target = clamp(sum / Math.max(1, n), WORLD_H * 0.36, WORLD_H * 0.78);
  for (let x = Math.floor(sx - flat - blend); x <= sx + flat + blend; x++) {
    if (x < 0 || x >= WORLD_W) continue;
    const d = Math.abs(x - sx);
    const w = d <= flat ? 1 : 1 - smoothstep(0, blend, d - flat);
    hts[x] = lerp(hts[x], target, w);
  }
}

/** A battlefield's shape: surface, strata reference, spawns and carved hollows. */
interface Field {
  layout: TerrainLayout;
  /** Top-most solid y per column. */
  hts: Float32Array;
  /** Broadly smoothed surface the strata follow (so layers run straight through cliffs and arches). */
  ref: Float32Array;
  /** Very broadly smoothed surface that depth shading is measured from (no dark columns under cliffs). */
  aoRef: Float32Array;
  spawns: [number, number];
  cavities: Cavity[];
  /** How far strata follow the surface, and strata band contrast. */
  lift: number; band: number;
}

/** generateTerrain and makeDirtPainter run back to back per round; share the field. */
let fieldCache: { biome: BiomeDef; seed: number; field: Field } | null = null;

function buildField(biome: BiomeDef, seed: number, request: TerrainLayout | 'random'): Field {
  const layout = resolveLayout(request, seed);
  const hit = fieldCache;
  if (hit && hit.biome === biome && hit.seed === seed && hit.field.layout === layout) return hit.field;
  let salt = TERRAIN_LAYOUTS.indexOf(layout) + 1;
  for (let i = 0; i < biome.id.length; i++) salt = Math.imul(salt, 31) + biome.id.charCodeAt(i);
  const rng = new Rng(hashInt(seed ^ 0x7e57));
  const spawns: [number, number] = [
    Math.round(rng.range(0.1, 0.22) * WORLD_W),
    Math.round(rng.range(0.78, 0.9) * WORLD_W),
  ];
  const srng = rng.fork(salt * 7919);
  const ctx: ShapeCtx = {
    rng: srng,
    A: lerp(biome.terrain.amplitude, 165, 0.5) * srng.range(0.82, 1.22),
    R: biome.terrain.roughness * srng.range(0.7, 1.35),
    n1: makeNoise1D(hashInt(seed + 11 + salt * 131)),
    n2: makeNoise1D(hashInt(seed + 23 + salt * 131)),
    n3: makeNoise1D(hashInt(seed + 37 + salt * 131)),
    spawns, e: new Float32Array(WORLD_W), calm: new Float32Array(WORLD_W).fill(1),
    arches: [], ledges: [], caves: false, blur: 3, lift: 0.3, band: 0.07,
  };
  SHAPES[layout](ctx);
  const detail = makeDetail(biome, seed, srng.fork(17), ctx.R);
  const y0 = biome.terrain.base * WORLD_H;
  let hts: Float32Array = new Float32Array(WORLD_W);
  for (let x = 0; x < WORLD_W; x++) hts[x] = y0 - ctx.e[x] - detail(x) * ctx.calm[x];
  if (biome.terrain.style === 'craters') {
    const crng = srng.fork(23);
    const count = crng.int(5, 8);
    for (let i = 0; i < count; i++) {
      const cx = crng.range(0.04, 0.96) * WORLD_W;
      const r = crng.range(36, 140), k = ctx.calm[Math.round(clamp(cx, 0, WORLD_W - 1))];
      const depth = r * crng.range(0.32, 0.5) * (0.4 + 0.6 * k);
      if (!clearOfPads(ctx, cx - r * 0.5, cx + r * 0.5, -40)) continue; // a pad would flatten it away
      for (let x = Math.max(0, Math.floor(cx - r * 1.5)); x < Math.min(WORLD_W, cx + r * 1.5); x++) {
        const u = Math.abs(x - cx) / r;
        if (u < 1) hts[x] += depth * (1 - u * u);
        hts[x] -= depth * 0.32 * Math.exp(-(((u - 1) / 0.2) ** 2));
      }
    }
  }
  hts = boxBlur(hts, ctx.blur);
  for (let x = 0; x < WORLD_W; x++) hts[x] = softLimit(hts[x]);
  flattenSpawn(hts, spawns[0]);
  flattenSpawn(hts, spawns[1]);
  for (let x = 0; x < WORLD_W; x++) hts[x] = clamp(hts[x], SURFACE_MIN_Y, SURFACE_MAX_Y);
  const cavities = carveFeatures(ctx, hts, srng.fork(29));
  const field: Field = {
    layout, hts, ref: boxBlur(boxBlur(hts, 56), 56), aoRef: boxBlur(boxBlur(hts, 220), 220), spawns, cavities, lift: ctx.lift, band: ctx.band,
  };
  fieldCache = { biome, seed, field };
  return field;
}

/** Thinnest rock (px) between the surface and the top of an ellipse hollow, over columns [xMin, xMax] of its width. */
function roofThickness(hts: Float32Array, cx: number, cy: number, rx: number, ryT: number, xMin = -Infinity, xMax = Infinity): number {
  let thin = Infinity;
  for (let x = Math.max(0, Math.ceil(cx - rx)); x <= Math.min(WORLD_W - 1, Math.floor(cx + rx)); x++) {
    if (x < xMin || x > xMax) continue;
    const u = (x - cx) / rx;
    const t = cy - ryT * Math.sqrt(Math.max(0, 1 - u * u)) - hts[x];
    if (t < thin) thin = t;
  }
  return thin;
}

/**
 * The 2D features of Stone Arches (bridge windows) and Caverns (rock shelters under cliff steps, tunnels with
 * chambers, small pockets). Every hollow keeps a solid roof, stays above the bedrock and well clear of the pads
 * (never under or beside a tank's spawn), so pads keep open sky and firm ground.
 */
function carveFeatures(c: ShapeCtx, hts: Float32Array, rng: Rng): Cavity[] {
  const out: Cavity[] = [];
  const bedLimit = WORLD_H - BEDROCK_ROWS - 36;
  const padY = c.spawns.map(s => at(hts, s));
  const padSafe = (cv: Cavity): boolean => c.spawns.every((s, i) =>
    cv.x1 < s - TANK_HALF_WIDTH - 70 || cv.x0 > s + TANK_HALF_WIDTH + 70 || cv.y0 > padY[i] + 110);
  const add = (cv: Cavity): boolean => {
    if (!padSafe(cv) || cv.x0 < 4 || cv.x1 > WORLD_W - 4) return false;
    out.push(cv);
    return true;
  };
  const ROOF = 26 + CAVE_WARP;
  for (const a of c.arches) {
    const cy = (at(hts, a.footL) + at(hts, a.footR)) / 2 - 4;
    let ryT = a.ryT;
    for (let i = 0; i < 4; i++) {
      const thin = roofThickness(hts, a.cx, cy, a.rx, ryT);
      if (thin >= ROOF) break;
      ryT -= ROOF - thin + 2;
    }
    const ryB = Math.min(a.ryB, bedLimit - cy);
    if (ryT < 28 || ryB < 10) continue;
    add(ellipseCavity(a.cx, cy, a.rx, ryT, ryB));
  }
  const mouths: { x: number; y: number; dir: -1 | 1 }[] = [];
  for (const l of c.ledges) {
    const highY = at(hts, l.x + l.dir * (l.width + 40)), lowY = at(hts, l.x - l.dir * (l.width + 30));
    const drop = lowY - highY;
    if (drop < 80) continue;
    const rx = Math.min(rng.range(50, 100), drop * 0.8);
    let ryT = Math.min(rng.range(50, 95), drop * 0.5, drop - ROOF - 20);
    const ryB = rng.range(8, 20);
    const cx = l.x + l.dir * rx * rng.range(0.15, 0.35), cy = lowY + rng.range(-2, 5);
    // Only under a solid bench: the high ground must run on, level, well past the back of the shelter.
    const back = spanHeights(hts, Math.min(l.x, cx + l.dir * (rx + 60)) + (l.dir > 0 ? l.width : 0), Math.max(l.x, cx + l.dir * (rx + 60)) - (l.dir < 0 ? l.width : 0));
    if (back.low - back.top > 70 || back.low > highY + 40) continue;
    // The overhang's roof: rock on the high side of the step only (the low side is the open mouth).
    const roof = (r: number) => (l.dir > 0
      ? roofThickness(hts, cx, cy, rx, r, l.x + l.width)
      : roofThickness(hts, cx, cy, rx, r, -Infinity, l.x - l.width));
    for (let i = 0; i < 4 && ryT >= 30; i++) {
      const thin = roof(ryT);
      if (thin >= Math.max(ROOF + 20, drop * 0.38)) break;
      ryT -= Math.max(ROOF + 20, drop * 0.38) - thin + 2;
    }
    if (ryT < 30 || cy + ryB > bedLimit) continue;
    if (add(ellipseCavity(cx, cy, rx, ryT, ryB))) mouths.push({ x: cx + l.dir * rx * 0.55, y: cy - ryT * 0.2, dir: l.dir });
  }
  if (c.caves) carveTunnels(hts, rng, add, bedLimit, mouths);
  return out;
}

/**
 * Caverns: winding tunnels (from the back of a rock shelter when there is one, so the cave has a mouth) that
 * descend into the hill through rounded chambers, plus an occasional isolated pocket.
 */
function carveTunnels(hts: Float32Array, rng: Rng, add: (cv: Cavity) => boolean, bedLimit: number,
  mouths: { x: number; y: number; dir: -1 | 1 }[]): void {
  const ROOF = 44 + CAVE_WARP;
  const tunnels = Math.max(2, Math.min(3, mouths.length + rng.int(0, 1)));
  for (let t = 0; t < tunnels; t++) {
    const mouth = mouths[t] ?? null;
    let x = mouth ? mouth.x : rng.range(0.28, 0.72) * WORLD_W;
    const dir = mouth ? mouth.dir : rng.sign();
    let depth = rng.range(90, 170);
    const r = rng.range(16, 26);
    let prev: { x: number; y: number } | null = mouth ? { x: mouth.x, y: mouth.y } : null;
    if (mouth) x += dir * rng.range(70, 110);
    const nodes = rng.int(3, 5);
    for (let k = 0; k < nodes; k++) {
      const chamber = k > 0 && rng.chance(0.35);
      const rr = chamber ? rng.range(38, 62) : r;
      const span = spanHeights(hts, x - rr - 12, x + rr + 12);
      let y = Math.max(span.low + rr + ROOF, at(hts, x) + depth);
      if (prev) y = clamp(y, prev.y + (k === 0 && mouth ? 50 : -35), prev.y + (k === 0 && mouth ? 95 : 70)); // passages wind gently, down from a mouth
      if (y - rr < span.low + ROOF || y + rr * 0.7 > bedLimit || x < 40 || x > WORLD_W - 40) break;
      if (prev) {
        // The passage between nodes keeps its roof too (except where it leaves the shelter).
        let ok = true;
        for (let s = mouth && k === 0 ? 4 : 1; s < 8 && ok; s++) {
          const px = lerp(prev.x, x, s / 8), py = lerp(prev.y, y, s / 8);
          if (py - r < spanHeights(hts, px - r, px + r).low + ROOF) ok = false;
        }
        if (!ok || !add(coneCavity(prev.x, prev.y, r * rng.range(0.85, 1.15), x, y, r * rng.range(0.85, 1.15)))) break;
      }
      if (chamber) add(ellipseCavity(x, y - rr * 0.2, rr * rng.range(1.0, 1.3), rr * rng.range(0.8, 1.0), rr * rng.range(0.55, 0.7)));
      prev = { x, y };
      x += dir * rng.range(80, 130);
      depth = clamp(depth + rng.range(-20, 50), 70, 260);
    }
  }
  if (rng.chance(0.5)) {
    const x = rng.range(0.2, 0.8) * WORLD_W, r = rng.range(20, 36);
    const span = spanHeights(hts, x - r * 1.6, x + r * 1.6);
    const y = span.low + r + ROOF + rng.range(40, 200);
    if (y + r < bedLimit) add(ellipseCavity(x, y, r * rng.range(1.2, 1.7), r, r * rng.range(0.55, 0.8)));
  }
}

const at = (hts: Float32Array, x: number): number => hts[Math.round(clamp(x, 0, WORLD_W - 1))];

// --- Soil painting -----------------------------------------------------------------------------------------

interface Painter {
  seed: number;
  style: BiomeDef['terrain']['style'];
  surface: RGB; surfaceDark: RGB; bedrock: RGB; accent: RGB;
  /** Strata colour by depth (256 steps × RGB). */
  strata: Float32Array;
  grain: Float32Array; broad: Float32Array;
  /** Per-game offsets into the shared noise tiles. */
  gx: number; gy: number; bx: number; by: number; kx: number; ky: number;
  /** Mineral veins (0 width = none), their tint strength, and dune cross-bedding. */
  veinWidth: number; veinMix: number; dunes: boolean;
}

let painterCache: { biome: BiomeDef; seed: number; painter: Painter } | null = null;

function makePainter(biome: BiomeDef, seed: number): Painter {
  if (painterCache && painterCache.biome === biome && painterCache.seed === seed) return painterCache.painter;
  const p = biome.palette, style = biome.terrain.style;
  const layers = p.strata.map(hexToRgb);
  const strata = new Float32Array(256 * 3);
  for (let i = 0; i < 256; i++) {
    const idx = (i / 256) * (layers.length - 1), i0 = Math.floor(idx), k = idx - i0;
    const c0 = layers[i0], c1 = layers[Math.min(layers.length - 1, i0 + 1)];
    for (let ch = 0; ch < 3; ch++) strata[i * 3 + ch] = lerp(c0[ch], c1[ch], k);
  }
  const { grain, broad } = noiseTiles();
  const h = hashInt(seed ^ 0x51ed27);
  const painter: Painter = {
    seed, style: biome.terrain.style,
    surface: hexToRgb(p.surface), surfaceDark: hexToRgb(p.surfaceDark),
    bedrock: hexToRgb(p.bedrock), accent: hexToRgb(p.accent),
    strata, grain, broad,
    gx: h & 511, gy: (h >>> 9) & 511, bx: (h >>> 18) & 511, by: hashInt(h) & 511,
    kx: hashInt(h + 1) & 511, ky: hashInt(h + 2) & 511,
    veinWidth: style === 'rift' ? 0.028 : style === 'peaks' || style === 'craters' ? 0.016 : 0,
    veinMix: style === 'rift' ? 0.9 : 0.45, dunes: style === 'dunes',
  };
  painterCache = { biome, seed, painter };
  return painter;
}

/** Per-column inputs of the soil pattern, derived from the original surface. */
interface SoilColumns {
  /** Thickness of the surface (grass/sand/snow) layer: thin on steep rock faces. */
  topDepth: Float64Array;
  /** Horizontal strata warp. */
  warp: Float64Array;
  /** How far the strata are lifted with the (smoothed) surface. */
  lift: Float64Array;
  /** Combined row shift of the strata pattern (warp and lift). */
  shift: Float64Array;
  /** Smoothed surface the strata depth is measured from. */
  ref: Float32Array;
  band: number;
}

function soilColumns(biome: BiomeDef, seed: number, pt: Painter, f: Field): SoilColumns {
  const warpNoise = makeNoise1D(hashInt(seed ^ 0x3d));
  const y0 = biome.terrain.base * WORLD_H;
  const cols: SoilColumns = {
    topDepth: new Float64Array(WORLD_W), warp: new Float64Array(WORLD_W), lift: new Float64Array(WORLD_W), shift: new Float64Array(WORLD_W),
    ref: f.ref, band: f.band,
  };
  const hts = f.hts;
  for (let x = 0; x < WORLD_W; x++) {
    const slope = Math.abs(hts[Math.min(WORLD_W - 1, x + 3)] - hts[Math.max(0, x - 3)]) / 6;
    const bare = lerp(1, 0.3, smoothstep(0.9, 2.4, slope));
    cols.topDepth[x] = biome.terrain.surfaceDepth * (0.7 + 0.6 * (sampleTile(pt.broad, x * 3 + pt.bx, pt.by) * 0.5 + 0.5)) * bare;
    cols.warp[x] = fbm1D(warpNoise, x / 260, 3) * 46;
    cols.lift[x] = (f.ref[x] - y0) * f.lift;
    cols.shift[x] = cols.warp[x] * 0.6 - cols.lift[x];
  }
  return cols;
}

/**
 * Colour (before depth AO) of the layered soil below the surface layer at column x, row y, written to `out`.
 * d = depth below the smoothed surface (strata run continuously through cliffs, arches and caves); g and b are
 * the grain and broad noise samples at the pixel. `veins` adds the biome's mineral veins (intact rock only).
 */
function strataColor(
  pt: Painter, cols: SoilColumns, x: number, y: number, d: number, g: number, b: number, veins: boolean, out: RGB,
): RGB {
  const topDepth = cols.topDepth[x];
  // Strata partly follow the surface contour and are warped by noise.
  const layer = (y + cols.shift[x] + b * 34) * 0.025;
  const fl = layer - Math.floor(layer);
  const t = (d - topDepth) * (1 / 420) + b * 0.12;
  const si = t <= 0 ? 0 : t >= 0.999 ? 765 : ((t * 256) | 0) * 3, lut = pt.strata;
  let band = 1 - cols.band + cols.band * SIN_LUT[(fl * 1024) | 0] + g * 0.05;
  if (fl > 0.465 && fl < 0.535) band *= 0.86;
  // Pebbles and grit.
  const peb = PEBBLES[(((x >> 1) + pt.kx) & TILE_MASK) * TILE + (((y >> 1) + pt.ky) & TILE_MASK)];
  if (peb !== 0) band *= peb === 1 ? 1.2 : 0.72;
  let r = lut[si] * band, gg = lut[si + 1] * band, bb = lut[si + 2] * band;
  // Veins: glowing magma (rift), ice (peaks), faint crystals (craters).
  if (veins && pt.veinWidth > 0 && d > topDepth + 10) {
    const vein = Math.abs(sampleTile(pt.broad, x * 1.7 + 91 + pt.bx, y * 1.7 + pt.by));
    if (vein < pt.veinWidth) {
      const mixAmt = pt.veinMix * (1 - vein / pt.veinWidth);
      r = lerp(r, pt.accent[0], mixAmt); gg = lerp(gg, pt.accent[1], mixAmt); bb = lerp(bb, pt.accent[2], mixAmt);
    }
  }
  if (pt.dunes) {
    const stripe = 1 + SIN_LUT[((((y - cols.lift[x] * 0.4) * 0.45 + g * 2) * (1024 / (2 * Math.PI))) | 0) & 1023] * 0.03;
    r *= stripe; gg *= stripe; bb *= stripe;
  }
  out[0] = r; out[1] = gg; out[2] = bb;
  return out;
}

/** Generates the battlefield for a round: `layout` is a classic layout or 'random' (seeded pick). */
export function generateTerrain(biome: BiomeDef, seed: number, layout: TerrainLayout | 'random' = 'random'): GeneratedTerrain {
  if (biome.terrain.style === 'islands') {
    // Interspace: floating asteroids that never collapse, with open void below.
    const g = generateIslands(biome, seed);
    g.terrain.collapse = false;
    g.terrain.floor = false;
    return { terrain: g.terrain, surface: g.surface, spawns: g.spawns, layout: null };
  }
  const field = buildField(biome, seed, layout);
  const { hts, ref } = field;
  const terrain = new Terrain(WORLD_W, WORLD_H);
  const pt = makePainter(biome, seed);
  const cols = soilColumns(biome, seed, pt, field);
  const px = terrain.px, H = WORLD_H;
  const style = biome.terrain.style;
  const bedrockTop = terrain.bedrockTop;
  const grain = pt.grain, broad = pt.broad, gx = pt.gx, gy = pt.gy, bx = pt.bx, by = pt.by;
  const col: RGB = [0, 0, 0];

  for (let x = 0; x < WORLD_W; x++) {
    const sTrue = hts[x];
    const s = Math.floor(sTrue);
    const topDepth = cols.topDepth[x];
    const refX = ref[x], aoX = field.aoRef[x];
    const base = x * H;
    const gCol = ((x + gx) & TILE_MASK) * TILE, bCol = (((x * 0.5 + bx) | 0) & TILE_MASK) * TILE;
    const bedJitter = Math.round(grain[gCol + ((7 + gy) & TILE_MASK)] * 4);
    for (let y = s; y < H; y++) {
      const d = y - sTrue;
      const g = grain[gCol + ((y + gy) & TILE_MASK)];
      const b = broad[bCol + (((y * 0.5 + by) | 0) & TILE_MASK)];
      let r: number, gg: number, bb: number;
      if (y >= bedrockTop + bedJitter) {
        const f = 0.8 + g * 0.12 + b * 0.08;
        r = pt.bedrock[0] * f; gg = pt.bedrock[1] * f; bb = pt.bedrock[2] * f;
      } else if (d < topDepth + g * 2.5) {
        const t = clamp(0.5 + b * 0.6 + g * 0.35, 0, 1);
        r = lerp(pt.surface[0], pt.surfaceDark[0], t);
        gg = lerp(pt.surface[1], pt.surfaceDark[1], t);
        bb = lerp(pt.surface[2], pt.surfaceDark[2], t);
        // Biome flourishes in the surface layer.
        if (style === 'peaks' && hash2(seed, x, y) < 0.012) { r = gg = bb = 255; }
        if (style === 'hills' && d > topDepth - 3) { r *= 0.8; gg *= 0.78; bb *= 0.72; }
        const shade = 1 - 0.18 * smoothstep(0, topDepth, d);
        r *= shade; gg *= shade; bb *= shade;
      } else {
        strataColor(pt, cols, x, y, y - refX, g, b, true, col);
        r = col[0]; gg = col[1]; bb = col[2];
      }
      // Ambient occlusion with depth below the broad surface.
      const ao = aoAt(y - aoX);
      let a = 255;
      if (y === s) {
        a = Math.round(255 * clamp(1 - (sTrue - s), 0, 1)); // anti-aliased surface edge
        if (a <= 4) continue;
      }
      px[base + y] = pack(r * ao, gg * ao, bb * ao, a);
    }
  }
  if (field.cavities.length > 0) carveCavities(terrain, field, pt);
  terrain.markAllDirty();
  return { terrain, surface: hts, spawns: [field.spawns[0], field.spawns[1]], layout: field.layout };
}

/** Carves the field's hollows: rough, anti-aliased walls with a damp, shaded rind. */
function carveCavities(terrain: Terrain, field: Field, pt: Painter): void {
  const px = terrain.px, H = WORLD_H, cavs = field.cavities;
  const RIND = 7;
  const cand: Cavity[] = [];
  for (let x = 0; x < WORLD_W; x++) {
    cand.length = 0;
    let ylo = H, yhi = -1;
    for (const c of cavs) {
      if (x < c.x0 || x > c.x1) continue;
      cand.push(c);
      if (c.y0 < ylo) ylo = c.y0;
      if (c.y1 > yhi) yhi = c.y1;
    }
    if (cand.length === 0) continue;
    const base = x * H;
    for (let y = Math.max(0, ylo, Math.floor(field.hts[x])); y <= Math.min(H - 1, yhi); y++) {
      let dd = Infinity;
      for (const c of cand) if (y >= c.y0 && y <= c.y1) dd = smin(dd, cavityDist(c, x, y), CAVE_BLEND);
      if (dd > CAVE_WARP + RIND + 1.5) continue;
      dd += CAVE_WARP * sampleTile(pt.broad, x * 1.7 + pt.bx, y * 1.7 + pt.by) + 1.2 * sampleTile(pt.grain, x + pt.gx, y + pt.gy);
      const i = base + y, v = px[i];
      if (v === 0) continue;
      if (dd <= 0) { px[i] = 0; continue; }
      let a = v >>> 24;
      if (dd < 1) {
        a = Math.round(a * dd);
        if (a <= 4) { px[i] = 0; continue; }
      }
      const k = dd < RIND ? 1 - 0.2 * (1 - dd / RIND) ** 1.5 : 1;
      px[i] = packRGBA((v & 255) * k, ((v >>> 8) & 255) * k, ((v >>> 16) & 255) * k, a);
    }
  }
}

/**
 * Loose earth for mounds raised by the Earthmaker. It is the same soil as the ground around
 * it: strata bands keyed to the column (so they continue the layers the mound rests on), dug
 * from the first stratum below the surface layer, or from the exposed depth when piled in a
 * crater. Coarse clods and a slight lift in lightness mark it as freshly turned. Veins are
 * omitted (they belong to intact rock). Deterministic for (biome, seed, layout); pass the same
 * layout as generateTerrain ('random' resolves identically).
 */
export function makeDirtPainter(biome: BiomeDef, seed: number, layout: TerrainLayout | 'random' = 'random'): PixelPainter {
  const pt = makePainter(biome, seed);
  // Interspace mounds use the biome's strata over a gentle synthetic profile (asteroids have no classic layout).
  const field = buildField(biome, seed, biome.terrain.style === 'islands' ? 'rolling' : layout);
  const cols = soilColumns(biome, seed, pt, field);
  const col: RGB = [0, 0, 0];
  return (x: number, y: number): number => {
    const xi = clamp(Math.floor(x), 0, WORLD_W - 1);
    const g = sampleTile(pt.grain, x + pt.gx, y + pt.gy), b = sampleTile(pt.broad, x * 0.5 + pt.bx, y * 0.5 + pt.by);
    // Never the grass/sand surface layer: dirt comes from the top stratum, or deeper in craters.
    const d = Math.max(y - field.ref[xi], cols.topDepth[xi]);
    strataColor(pt, cols, xi, y, d, g, b, false, col);
    const clod = sampleTile(pt.grain, (x >> 1) + 211 + pt.gx, (y >> 1) + 97 + pt.gy);
    const f = (1.06 + clod * 0.07) * (1 - 0.3 * smoothstep(0, 560, d));
    return packRGBA(clamp(col[0] * f, 0, 255), clamp(col[1] * f, 0, 255), clamp(col[2] * f, 0, 255));
  };
}

/** Dark cooled lava rock with faint embers. */
export function makeBasaltPainter(seed: number): PixelPainter {
  return (x: number, y: number): number => {
    const h = hash2(seed ^ 0xba5a17, x, y);
    if (h < 0.05) return packRGBA(150, 60, 24);
    const v = 34 + h * 18;
    return packRGBA(v + 6, v, v - 2);
  };
}

/** Masonry look per biome style: course height, block length range, mortar width and character. */
interface Masonry { course: number; minLen: number; maxLen: number; mortar: number; stone: RGB; joint: RGB; glow: boolean }

function masonry(biome: BiomeDef): Masonry {
  const p = biome.palette;
  const bed = hexToRgb(p.bedrock), s0 = hexToRgb(p.strata[0]), s1 = hexToRgb(p.strata[Math.min(1, p.strata.length - 1)]);
  const acc = hexToRgb(p.accent);
  const mix = (a: RGB, b: RGB, t: number): RGB => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
  const dark = (c: RGB, k: number): RGB => [c[0] * k, c[1] * k, c[2] * k];
  switch (biome.terrain.style) {
    // Sandstone ashlar: long, tall warm blocks, pale sandy joints.
    case 'dunes': { const st = mix(s0, [222, 188, 136], 0.45); return { course: 15, minLen: 24, maxLen: 40, mortar: 1.5, stone: st, joint: mix(st, [240, 222, 190], 0.4), glow: false }; }
    // Frost-glazed granite: cool blue-grey, crisp joints.
    case 'peaks': { const st = mix(bed, [168, 182, 198], 0.6); return { course: 13, minLen: 14, maxLen: 26, mortar: 2, stone: st, joint: dark(st, 0.5), glow: false }; }
    // Cast regolith bricks: small, pale grey, pitted.
    case 'craters': { const st = mix(s1, [150, 150, 150], 0.5); return { course: 11, minLen: 12, maxLen: 22, mortar: 1.5, stone: st, joint: dark(st, 0.55), glow: false }; }
    // Basalt blocks set in glowing ember mortar.
    case 'rift': { const st = mix(bed, [56, 48, 50], 0.6); return { course: 13, minLen: 16, maxLen: 30, mortar: 2, stone: st, joint: acc, glow: true }; }
    // Crystal-cut blocks with seams lit in the biome accent.
    case 'islands': { const st = mix(s1, [140, 140, 162], 0.4); return { course: 12, minLen: 14, maxLen: 26, mortar: 1.5, stone: st, joint: mix(acc, st, 0.35), glow: true }; }
    // Fieldstone: weathered grey with moss in the joints.
    default: { const st = mix([150, 146, 138], bed, 0.35); return { course: 12, minLen: 16, maxLen: 30, mortar: 2, stone: st, joint: mix(dark(st, 0.5), hexToRgb(p.surfaceDark), 0.45), glow: false }; }
  }
}

/**
 * Rampart stone: dressed blocks in running bond (varied lengths per course), bevelled edges (lit top-left,
 * shadowed bottom-right), per-block tint and grain, in a masonry that suits the biome (sandstone ashlar,
 * frost-glazed granite, cast regolith, basalt in ember mortar, crystal blocks, mossy fieldstone).
 */
export function makeStonePainter(biome: BiomeDef, seed: number): PixelPainter {
  const m = masonry(biome);
  const style = biome.terrain.style;
  const surf = hexToRgb(biome.palette.surface);
  const avg = (m.minLen + m.maxLen) / 2;
  /** x of the k-th joint of a course (jittered so block lengths vary). */
  const joint = (row: number, k: number): number => k * avg + (hash2(seed ^ 0x10b7, k, row) - 0.5) * (m.maxLen - m.minLen);
  return (x: number, y: number): number => {
    const row = Math.floor(y / m.course);
    const v = y - row * m.course;
    const xs = x + hash1(seed ^ 0x570e, row) * avg;
    let k = Math.floor(xs / avg);
    if (xs < joint(row, k)) k--;
    else if (xs >= joint(row, k + 1)) k++;
    const j0 = joint(row, k), j1 = joint(row, k + 1);
    const u = xs - j0, len = j1 - j0;
    const grain = hash2(seed ^ 0x9e11, x, y);
    if (v < m.mortar || u < m.mortar) {
      const f = m.glow ? 0.75 + grain * 0.35 : 0.85 + grain * 0.2;
      return packRGBA(clamp(m.joint[0] * f, 0, 255), clamp(m.joint[1] * f, 0, 255), clamp(m.joint[2] * f, 0, 255));
    }
    const block = hash2(seed ^ 0x570e, k, row);
    let f = (0.86 + block * 0.22) * (0.93 + grain * 0.14);
    // Bevel: lit top and left edges, shadowed bottom and right.
    if (v < m.mortar + 2 || u < m.mortar + 1.5) f *= 1.12;
    else if (v > m.course - 2.5 || u > len - 2) f *= 0.8;
    let r = m.stone[0] * f, g = m.stone[1] * f, b = m.stone[2] * f;
    if (style === 'peaks' && v < m.mortar + 3 && grain > 0.35) { r = lerp(r, 238, 0.7); g = lerp(g, 244, 0.7); b = lerp(b, 250, 0.7); }
    else if (style === 'craters' && grain < 0.03) { r *= 0.6; g *= 0.6; b *= 0.6; }
    else if (style === 'dunes' && Math.abs(Math.sin((y + block * 9) * 0.9)) < 0.12) { r *= 0.93; g *= 0.92; b *= 0.9; }
    else if (style === 'hills' && block > 0.82 && v < m.course * 0.5) { r = lerp(r, surf[0], 0.35); g = lerp(g, surf[1], 0.35); b = lerp(b, surf[2], 0.35); }
    return packRGBA(clamp(r, 0, 255), clamp(g, 0, 255), clamp(b, 0, 255));
  };
}
