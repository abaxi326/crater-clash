/**
 * Gravity Well: deterministic placement of celestial bodies for a game.
 * Bodies float in the space between the two tanks, clear of the ground and of each other.
 */
import { BIOMES, type BiomeId } from '../core/biomes.ts';
import { WORLD_H, WORLD_W } from '../core/constants.ts';
import { Rng, hashInt } from '../core/rng.ts';
import type { GravityBody, GravityBodyKind } from '../core/types.ts';
import type { Terrain } from './terrain.ts';

interface KindSpec {
  weight: number;
  radius: [number, number];
  /** μ = density × radius³ (black holes use a fixed μ). */
  density: number;
}

const KINDS: Record<GravityBodyKind, KindSpec> = {
  planet: { weight: 0.4, radius: [34, 56], density: 85 },
  gasGiant: { weight: 0.25, radius: [58, 80], density: 48 },
  moon: { weight: 0.2, radius: [16, 26], density: 120 },
  blackHole: { weight: 0.15, radius: [14, 18], density: 0 },
};
const BLACK_HOLE_MU = 2.4e7;
/** Minimum clear space between body surfaces. */
const BODY_GAP = 150;
/** Minimum clearance between a body and the highest ground beneath it. */
const GROUND_CLEARANCE = 110;
/** Minimum horizontal distance from either tank. */
const TANK_CLEARANCE = 220;

function pickKind(rng: Rng, allowBlackHole: boolean): GravityBodyKind {
  const kinds = (Object.keys(KINDS) as GravityBodyKind[]).filter(k => allowBlackHole || k !== 'blackHole');
  const total = kinds.reduce((sum, k) => sum + KINDS[k].weight, 0);
  let r = rng.next() * total;
  for (const k of kinds) {
    r -= KINDS[k].weight;
    if (r <= 0) return k;
  }
  return kinds[kinds.length - 1];
}

/** Highest ground (smallest y) under the span [x0, x1]. */
function groundTop(terrain: Terrain, x0: number, x1: number): number {
  let top = terrain.h;
  for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(terrain.w - 1, Math.ceil(x1)); x += 6) {
    top = Math.min(top, terrain.surfaceY(x));
  }
  return top;
}

/** FNV-1a hash of a string (mixes the battlefield id into the layout seed). */
function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/** Interspace: minimum clearance between a body's surface and any rock. */
const ROCK_CLEARANCE = 100;
/** Interspace bodies pull a little harder: they are the main event once the drift gravity is low. */
const INTERSPACE_MU_SCALE = 1.15;

/** True when solid rock lies within R of (x, y) (coarse 8 px sampling, cheap enough for placement). */
function rockNear(terrain: Terrain, x: number, y: number, r: number): boolean {
  for (let dy = -r; dy <= r; dy += 8) {
    for (let dx = -r; dx <= r; dx += 8) {
      if (dx * dx + dy * dy <= r * r && terrain.isSolid(x + dx, y + dy)) return true;
    }
  }
  return false;
}

/**
 * Places the celestial bodies for a Gravity Well game: 2–4 over a ground strip, or 3–5 in interspace
 * (floating asteroids, terrain.floor false), at most one black hole (in interspace exactly as many as the
 * biome's `blackHoles` says: Galactic Core one, Nebula Drift none). Deterministic for a given
 * (seed, terrain, spawns, biome). The biome id is mixed into the seed so the same match seed gives
 * each space battlefield its own sky (it is optional for tools that only care about one layout).
 * Returns fewer bodies only if space is genuinely too tight.
 */
export function generateBodies(seed: number, terrain: Terrain, spawns: readonly [number, number], biome = ''): GravityBody[] {
  const rng = new Rng(hashInt((seed ^ 0x6a5b0d1 ^ (biome ? hashString(biome) : 0)) >>> 0));
  if (!terrain.floor) return interspaceBodies(rng, terrain, spawns, biome in BIOMES ? BIOMES[biome as BiomeId].blackHoles : undefined);
  const count = rng.int(2, 4);
  const left = Math.min(spawns[0], spawns[1]) + TANK_CLEARANCE;
  const right = Math.max(spawns[0], spawns[1]) - TANK_CLEARANCE;
  const minX = Math.max(WORLD_W * 0.2, left);
  const maxX = Math.min(WORLD_W * 0.8, right);
  const bodies: GravityBody[] = [];
  let blackHoles = 0;
  for (let attempt = 0; attempt < 240 && bodies.length < count; attempt++) {
    const kind = pickKind(rng, blackHoles === 0);
    const spec = KINDS[kind];
    const radius = Math.round(rng.range(spec.radius[0], spec.radius[1]));
    if (maxX - minX < radius * 2) break;
    const x = rng.range(minX + radius, maxX - radius);
    const yMin = WORLD_H * 0.1 + radius;
    const yMax = Math.min(WORLD_H * 0.55, groundTop(terrain, x - radius - 40, x + radius + 40) - radius - GROUND_CLEARANCE);
    if (yMax <= yMin) continue;
    const y = rng.range(yMin, yMax);
    if (bodies.some(b => Math.hypot(b.x - x, b.y - y) < b.radius + radius + BODY_GAP)) continue;
    const mu = kind === 'blackHole' ? BLACK_HOLE_MU : spec.density * radius ** 3;
    bodies.push({
      id: bodies.length + 1,
      kind,
      x: Math.round(x),
      y: Math.round(y),
      radius,
      mu,
      seed: rng.int(0, 0x7fffffff),
      ring: kind === 'gasGiant' && rng.chance(0.6),
      tilt: rng.range(-0.45, 0.45),
    });
    if (kind === 'blackHole') blackHoles++;
  }
  return bodies;
}

/**
 * Interspace: how far a body's drawing reaches beyond its centre, as a multiple of its radius (black holes:
 * the accretion disk and lensing glow), so the whole body stays clear of the top HUD and the control dock.
 */
const DRAW_REACH: Record<GravityBodyKind, number> = { planet: 1, gasGiant: 1, moon: 1, blackHole: 2.7 };
/** Interspace: bodies are drawn within [SKY_TOP, SKY_BOTTOM] × WORLD_H (clear of the HUD and the control dock). */
const SKY_TOP = 0.08;
const SKY_BOTTOM = 0.88;

/**
 * Interspace placement: bodies fill the whole sky between the two home asteroids, clear of every rock.
 * `blackHoles` (the biome's rule): 1 = exactly one black hole, placed first (it counts toward the 3–5),
 * 0 = none, undefined = left to chance (at most one).
 */
function interspaceBodies(rng: Rng, terrain: Terrain, spawns: readonly [number, number], blackHoles?: 0 | 1): GravityBody[] {
  const count = rng.int(3, 5);
  const minX = Math.max(WORLD_W * 0.2, Math.min(spawns[0], spawns[1]) + TANK_CLEARANCE);
  const maxX = Math.min(WORLD_W * 0.8, Math.max(spawns[0], spawns[1]) - TANK_CLEARANCE);
  const bodies: GravityBody[] = [];
  let holes = 0;
  for (let attempt = 0; attempt < 400 && bodies.length < count; attempt++) {
    // The promised black hole goes first (while the sky is open), then planets, gas giants and moons.
    const kind: GravityBodyKind = blackHoles === 1 && holes === 0 && attempt < 200 ? 'blackHole'
      : pickKind(rng, blackHoles === undefined && holes === 0);
    const spec = KINDS[kind];
    const radius = Math.round(rng.range(spec.radius[0], spec.radius[1]));
    if (maxX - minX < radius * 2) break;
    const reach = radius * DRAW_REACH[kind];
    const x = rng.range(minX + radius, maxX - radius);
    const y = rng.range(WORLD_H * SKY_TOP + reach, WORLD_H * SKY_BOTTOM - reach);
    if (bodies.some(b => Math.hypot(b.x - x, b.y - y) < b.radius + radius + BODY_GAP)) continue;
    if (rockNear(terrain, x, y, radius + ROCK_CLEARANCE)) continue;
    const mu = (kind === 'blackHole' ? BLACK_HOLE_MU : spec.density * radius ** 3) * INTERSPACE_MU_SCALE;
    bodies.push({
      id: bodies.length + 1,
      kind,
      x: Math.round(x),
      y: Math.round(y),
      radius,
      mu,
      seed: rng.int(0, 0x7fffffff),
      ring: kind === 'gasGiant' && rng.chance(0.6),
      tilt: rng.range(-0.45, 0.45),
    });
    if (kind === 'blackHole') holes++;
  }
  return bodies;
}
