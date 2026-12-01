/**
 * Shared helpers for the seven newer weapons (Meteor Rain, Domino, Hydra, Acid Flask, Rampart, Caldera,
 * Sinkhole): liveness flags, cached terrain painters, tank-hull protection, column fills/carves that keep the
 * terrain's dirty rect (and classic collapse) up to date, and skill records carried by hazards.
 * Everything here is allocation-free per step.
 */
import { BIOMES, type BiomeId } from '../../core/biomes.ts';
import { TANK_CENTER_HEIGHT, TANK_HALF_WIDTH } from '../../core/constants.ts';
import type { GameState, HazardState, PlayerIndex, TankState } from '../../core/types.ts';
import { FlightSkill } from '../physics.ts';
import type { PixelPainter, Rect, Terrain } from '../terrain.ts';
import { makeBasaltPainter, makeStonePainter } from '../terrainGen.ts';

export const isGone = (o: { data: Record<string, number> }): boolean => o.data.dead === 1;
export const finish = (o: { data: Record<string, number> }): void => { o.data.dead = 1; };

/** Precomputed per-index data keys (no string building in hot loops). */
export const keys = (prefix: string, n: number): readonly string[] => Array.from({ length: n }, (_, i) => `${prefix}${i}`);

// --- Painters (cached per battlefield) ---------------------------------------------------

let stoneBiome: BiomeId | '' = '', stoneSeed = NaN, stone: PixelPainter = () => 0;
let basaltSeed = NaN, basalt: PixelPainter = () => 0;

/** Rampart masonry for this battlefield. */
export function stonePainter(st: GameState): PixelPainter {
  if (st.biome !== stoneBiome || st.seed !== stoneSeed) {
    stoneBiome = st.biome; stoneSeed = st.seed;
    stone = makeStonePainter(BIOMES[st.biome], st.seed);
  }
  return stone;
}

/** Caldera basalt for this battlefield. */
export function basaltPainter(st: GameState): PixelPainter {
  if (st.seed !== basaltSeed) { basaltSeed = st.seed; basalt = makeBasaltPainter(st.seed); }
  return basalt;
}

// --- Tank hulls ------------------------------------------------------------------------

const hulls: Rect[] = [{ x0: 0, y0: 0, x1: 0, y1: 0 }, { x0: 0, y0: 0, x1: 0, y1: 0 }];

/**
 * Hull keep-out rectangles. Full height (from the sky down to the treads): fills split around a tank instead
 * of hanging stone over it (which, in classic, would later fall into the hull).
 */
export function hullColumns(st: GameState): readonly Rect[] {
  for (let i = 0; i < 2; i++) {
    const t = st.tanks[i], r = hulls[i];
    r.x0 = Math.floor(t.x - TANK_HALF_WIDTH - 3); r.x1 = Math.ceil(t.x + TANK_HALF_WIDTH + 3);
    r.y0 = 0; r.y1 = Math.floor(t.y);
  }
  return hulls;
}

/** Tank centre (inlined tankCenter(), allocation-free). */
export const centerX = (t: TankState): number => t.x + TANK_CENTER_HEIGHT * Math.sin(t.tilt);
export const centerY = (t: TankState): number => t.y - TANK_CENTER_HEIGHT * Math.cos(t.tilt);

// --- Column edits ------------------------------------------------------------------------

/**
 * Fills the air in column x over rows [y0, y1) with opaque painted ground, keeping existing opaque ground and
 * skipping the protected rectangles. Each air run is first cleared with carveRect (which drops translucent edge
 * pixels, extends the terrain's dirty rect and destabilizes the neighbourhood), then painted.
 * Returns the number of pixels filled.
 */
export function fillColumn(t: Terrain, x: number, y0: number, y1: number, paint: PixelPainter, protect: readonly Rect[]): number {
  const xi = Math.floor(x);
  if (xi < 0 || xi >= t.w) return 0;
  let a = Math.max(0, Math.floor(y0));
  const b = Math.min(t.bedrockTop, Math.ceil(y1));
  for (const r of protect) {
    if (xi < r.x0 || xi >= r.x1) continue;
    // A protected span inside the run: fill above it only (hulls reach the sky, so nothing goes over them).
    if (r.y1 > a) a = Math.max(a, r.y1);
  }
  if (a >= b) return 0;
  const px = t.px, base = xi * t.h;
  let filled = 0;
  let y = a;
  while (y < b) {
    while (y < b && px[base + y] >>> 24 === 255) y++;
    const s = y;
    while (y < b && px[base + y] >>> 24 !== 255) y++;
    if (y > s) {
      t.carveRect(xi, s, xi + 1, y);
      for (let k = s; k < y; k++) px[base + k] = (0xff000000 | (paint(xi, k) & 0x00ffffff)) >>> 0;
      filled += y - s;
    }
  }
  return filled;
}

/** Removes ground in column x over rows [y0, y1) (hard edge; bedrock is kept). Returns solid pixels removed. */
export function carveColumn(t: Terrain, x: number, y0: number, y1: number): number {
  const xi = Math.floor(x);
  if (xi < 0 || xi >= t.w || y1 <= y0) return 0;
  return t.carveRect(xi, y0, xi + 1, y1);
}

/**
 * Classic: the ground surface at or below the free point (x, y). Interspace callers use rockTop() instead.
 * Returns t.h when the column below is open.
 */
export const groundBelow = (t: Terrain, x: number, y: number): number => t.surfaceY(x, Math.max(0, y));

// --- Skill records carried by hazards ----------------------------------------------------

const carried = new WeakMap<HazardState, FlightSkill>();

/**
 * A hazard that later launches fragments (Meteor Rain's call, Caldera's eruption) keeps the totals of the
 * parent shell's skill record (bodies slingshotted, orbit sweep, committed black-hole approach, path so far);
 * the per-pass accumulators start fresh because each fragment begins a new flight elsewhere.
 */
export function carrySkill(h: HazardState, parent: FlightSkill): void {
  const s = new FlightSkill();
  s.sling = parent.sling; s.orbit = parent.orbit; s.bh = parent.bh; s.path = parent.path;
  carried.set(h, s);
}

/** The record a hazard carries (null when none). */
export const carriedSkill = (h: HazardState): FlightSkill | null => carried.get(h) ?? null;

/** The other player. */
export const rivalOf = (p: PlayerIndex): PlayerIndex => (1 - p) as PlayerIndex;
