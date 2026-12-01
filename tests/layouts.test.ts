import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PAD_SKY_CLEARANCE, SURFACE_MAX_Y, SURFACE_MIN_Y, generateTerrain, makeDirtPainter, makeStonePainter, resolveLayout,
  type GeneratedTerrain,
} from '../src/sim/terrainGen.ts';
import { BIOMES, BIOME_IDS, type BiomeDef } from '../src/core/biomes.ts';
import { GRAVITY, TANK_HALF_WIDTH, TANK_HULL_HEIGHT, WORLD_H, WORLD_W } from '../src/core/constants.ts';
import { TERRAIN_LAYOUTS, LAYOUT_INFO } from '../src/core/layouts.ts';
import { muzzlePoint, muzzleVelocity } from '../src/core/geometry.ts';
import { CONTACT_TANK, TankTargets, makeTraceResult, traceBallistic } from '../src/sim/physics.ts';
import { WEAPONS } from '../src/core/weapons.ts';
import type { TankState, TerrainLayout } from '../src/core/types.ts';

/** Seeds per layout × biome (each check runs on every combination). LAYOUT_SEEDS=N soaks N seeds instead. */
const SEEDS = process.env.LAYOUT_SEEDS ? Array.from({ length: Number(process.env.LAYOUT_SEEDS) }, (_, i) => 101 + i * 7919) : [3, 1717, 40961];

/** Problems with one battlefield's guarantees (empty when it is fine). */
function guarantees(g: GeneratedTerrain, tag: string): string[] {
  const t = g.terrain, bad: string[] = [];
  for (let x = 0; x < WORLD_W; x += 5) {
    const s = t.surfaceY(x);
    if (s < SURFACE_MIN_Y - 1 || s > SURFACE_MAX_Y + 1) { bad.push(`${tag} surface ${s} at x=${x}`); break; }
  }
  for (const sx of g.spawns) {
    const l = t.surfaceY(sx - TANK_HALF_WIDTH - 4), m = t.surfaceY(sx), r = t.surfaceY(sx + TANK_HALF_WIDTH + 4);
    if (Math.abs(l - m) > 2 || Math.abs(r - m) > 2) bad.push(`${tag} pad at ${sx} not flat (${l}/${m}/${r})`);
    // Open sky above the hull's footprint.
    sky: for (let x = Math.ceil(sx - TANK_HALF_WIDTH); x <= sx + TANK_HALF_WIDTH; x += 2) {
      for (let y = m - 1; y >= m - TANK_HULL_HEIGHT - PAD_SKY_CLEARANCE; y--) {
        if (t.isSolid(x, y)) { bad.push(`${tag} solid above pad ${sx} at (${x}, ${y})`); break sky; }
      }
    }
    // Firm ground under the pad: no cave beneath the tank.
    for (let y = m + 2; y < m + 90; y += 2) {
      if (!t.isSolid(sx, y)) { bad.push(`${tag} hollow under pad ${sx} at y=${y}`); break; }
    }
  }
  return bad;
}

const targets = new TankTargets();
const trace = makeTraceResult();
const tank = (x: number, y: number): TankState => ({ x, y, tilt: 0, angle: 0, alive: true }) as unknown as TankState;

/** True when some Ember shot from tank `from` lands within 60 px of the other tank (the real tracer, no wind). */
function canReach(g: GeneratedTerrain, biome: BiomeDef, from: 0 | 1): boolean {
  const t = g.terrain;
  const tanks = g.spawns.map(x => tank(x, t.surfaceY(x)));
  targets.refresh(tanks);
  const other = tanks[1 - from];
  const ay = GRAVITY * biome.gravityScale * WEAPONS.ember.gravityScale;
  const dir = from === 0 ? 1 : -1;
  // High lobs first (they clear most terrain), then flatter shots.
  for (let a = 84; a >= 12; a -= 3) {
    const angle = dir > 0 ? a : 180 - a;
    const shooter = { ...tanks[from], angle };
    const m = muzzlePoint(shooter);
    let prevX = NaN;
    for (let p = 18; p <= 100; p += 1.5) {
      const v = muzzleVelocity(angle, p);
      traceBallistic(t, targets, from, m.x, m.y, v.x, v.y, 0, ay, 12, trace, 1 / 120, 2);
      if (trace.kind === CONTACT_TANK && trace.tank === 1 - from) return true;
      if (Math.hypot(trace.x - other.x, trace.y - (other.y - TANK_HULL_HEIGHT / 2)) <= 60) return true;
      // Past the target and still climbing in range: more power will not help on this angle.
      if (dir * (trace.x - other.x) > 400 && dir * (prevX - other.x) > 400) break;
      prevX = trace.x;
    }
  }
  return false;
}

test('layouts: names and taglines for every layout; random resolves deterministically to a real layout', () => {
  assert.equal(TERRAIN_LAYOUTS.length, 8);
  for (const l of TERRAIN_LAYOUTS) assert.ok(LAYOUT_INFO[l].name && LAYOUT_INFO[l].tagline, l);
  const seen = new Set<TerrainLayout>();
  for (let s = 0; s < 400; s++) {
    const l = resolveLayout('random', s);
    assert.equal(l, resolveLayout('random', s));
    assert.ok(TERRAIN_LAYOUTS.includes(l));
    seen.add(l);
    assert.equal(resolveLayout('canyon', s), 'canyon');
  }
  assert.equal(seen.size, 8, 'random reaches every layout');
});

test('layouts: every layout × biome × seed keeps flat pads, open sky, firm ground and surface limits', () => {
  const bad: string[] = [];
  for (const layout of TERRAIN_LAYOUTS) {
    for (const id of BIOME_IDS) {
      for (const seed of SEEDS) {
        const g = generateTerrain(BIOMES[id], seed, layout);
        assert.equal(g.layout, layout);
        assert.ok(g.spawns[0] < WORLD_W * 0.3 && g.spawns[1] > WORLD_W * 0.7, 'one tank per side');
        bad.push(...guarantees(g, `${layout}/${id}/${seed}`));
      }
    }
  }
  assert.deepEqual(bad, []);
});

test('layouts: a ballistic Ember path links the tanks both ways (every layout × biome)', () => {
  const bad: string[] = [];
  for (const layout of TERRAIN_LAYOUTS) {
    for (const [k, id] of BIOME_IDS.entries()) {
      const seed = SEEDS[k % SEEDS.length] + 11;
      const biome = BIOMES[id];
      const g = generateTerrain(biome, seed, layout);
      for (const from of [0, 1] as const) if (!canReach(g, biome, from)) bad.push(`${layout}/${id}/${seed} from ${from}`);
    }
  }
  assert.deepEqual(bad, []);
});

test('layouts: deterministic per (biome, seed, layout); layouts and seeds differ', () => {
  for (const layout of TERRAIN_LAYOUTS) {
    const a = generateTerrain(BIOMES.verdant, 77, layout), b = generateTerrain(BIOMES.verdant, 77, layout);
    assert.deepEqual(a.spawns, b.spawns);
    assert.ok(a.terrain.px.every((v, i) => v === b.terrain.px[i]), `${layout} deterministic`);
    const c = generateTerrain(BIOMES.verdant, 78, layout);
    assert.ok(c.surface.some((v, i) => Math.abs(v - a.surface[i]) > 20), `${layout} seeds differ`);
  }
  // The same seed on different layouts gives clearly different shapes.
  const shapes = TERRAIN_LAYOUTS.map(l => generateTerrain(BIOMES.dunes, 5, l).surface);
  for (let i = 0; i < shapes.length; i++) for (let j = i + 1; j < shapes.length; j++) {
    let diff = 0;
    for (let x = 0; x < WORLD_W; x += 4) diff += Math.abs(shapes[i][x] - shapes[j][x]);
    assert.ok(diff / (WORLD_W / 4) > 15, `${TERRAIN_LAYOUTS[i]} vs ${TERRAIN_LAYOUTS[j]} mean difference ${(diff / (WORLD_W / 4)).toFixed(1)}`);
  }
});

test('layouts: Stone Arches and Caverns carve real overhangs (solid above air within a column)', () => {
  for (const layout of ['arches', 'caverns'] as const) {
    let withHollow = 0;
    for (const id of BIOME_IDS) for (const seed of SEEDS) {
      const g = generateTerrain(BIOMES[id], seed, layout);
      let found = false;
      for (let x = 0; x < WORLD_W && !found; x += 6) {
        const top = g.terrain.surfaceY(x);
        for (let y = top + 1; y < WORLD_H - 40; y++) if (!g.terrain.isSolid(x, y)) { found = true; break; }
      }
      if (found) withHollow++;
    }
    assert.ok(withHollow >= BIOME_IDS.length * SEEDS.length * 0.9, `${layout}: ${withHollow} battlefields with hollows`);
  }
});

test('layouts: dirt painter follows the layout strata; stone painter is opaque masonry for every biome', () => {
  for (const layout of TERRAIN_LAYOUTS) {
    const g = generateTerrain(BIOMES.cinder, 9, layout);
    const paint = makeDirtPainter(BIOMES.cinder, 9, layout);
    assert.equal(paint(700, 500), makeDirtPainter(BIOMES.cinder, 9, layout)(700, 500));
    // Dirt dug just below the surface layer matches the intact strata there (same bands).
    let diff = 0, n = 0;
    for (let x = 300; x < 1600; x += 50) {
      const y = Math.ceil(g.surface[x] + 40);
      if (!g.terrain.isSolid(x, y)) continue;
      const a = g.terrain.colorAt(x, y), b = paint(x, y);
      for (let ch = 0; ch < 24; ch += 8) diff += Math.abs(((a >>> ch) & 255) - ((b >>> ch) & 255));
      n += 3;
    }
    assert.ok(diff / n < 40, `${layout} dirt vs strata mean channel difference ${(diff / n).toFixed(1)}`);
  }
  for (const id of [...BIOME_IDS, 'nebula', 'galaxy'] as const) {
    const stone = makeStonePainter(BIOMES[id], 4);
    const lum = new Set<number>();
    for (let y = 0; y < 60; y++) for (let x = 0; x < 30; x++) {
      const c = stone(1000 + x, 600 + y);
      assert.equal(c >>> 24, 255, `${id} opaque`);
      lum.add(((c & 255) + ((c >>> 8) & 255) + ((c >>> 16) & 255)) >> 4);
    }
    assert.ok(lum.size >= 4, `${id} stone shows blocks, joints and bevels`);
  }
});

/** A fixed reference workload (one write per pixel of half a battlefield), timing the machine's current speed. */
function refWork(): number {
  const px = new Uint32Array(WORLD_W * (WORLD_H >> 1));
  let h = 1;
  for (let i = 0; i < px.length; i++) { h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) + i; px[i] = (h & 0xffffff) | 0xff000000; }
  return px[7];
}

test('layouts: generation stays fast (relative to a reference workload timed alongside it)', () => {
  for (let i = 0; i < 2; i++) { generateTerrain(BIOMES.frost, 900 + i, 'caverns'); refWork(); }
  const timeOf = (f: () => unknown): number => { const t0 = performance.now(); f(); return performance.now() - t0; };
  // Each battlefield is judged against the reference measured right before and after it, so load that comes
  // and goes on a busy test machine (tests run in parallel) affects both alike; the best of three passes counts.
  let best = Infinity, report = '';
  for (let attempt = 0; attempt < 3 && best >= 9; attempt++) {
    const ratios: number[] = [];
    for (const [k, layout] of TERRAIN_LAYOUTS.entries()) {
      const before = Math.min(timeOf(refWork), timeOf(refWork));
      const gen = timeOf(() => generateTerrain(BIOMES[BIOME_IDS[k % BIOME_IDS.length]], 500 + k + attempt * 10, layout));
      const after = Math.min(timeOf(refWork), timeOf(refWork));
      ratios.push(gen / Math.max(before, after));
    }
    ratios.sort((a, b) => a - b);
    const median = ratios[ratios.length >> 1];
    if (median < best) { best = median; report = ratios.map(r => r.toFixed(1)).join(', '); }
  }
  // About 5.5 reference workloads per battlefield: well under the 60 ms budget on a quiet machine (~20-40 ms).
  assert.ok(best < 9, `median ${best.toFixed(1)} x reference (${report})`);
});

test('layouts: arch decks and cave roofs hold until a blast destabilizes their columns, then fall', () => {
  for (const layout of ['arches', 'caverns'] as const) {
    const g = generateTerrain(BIOMES.verdant, 1717, layout), t = g.terrain;
    assert.equal(t.settling, false, `${layout}: nothing falls by itself`);
    // The column with the thickest hollow under its top.
    let best = -1, gap = 0;
    for (let x = 0; x < WORLD_W; x += 3) {
      const top = t.surfaceY(x);
      let y = top;
      while (y < WORLD_H && t.isSolid(x, y)) y++;
      const below = t.surfaceY(x, y);
      if (below < WORLD_H && below - y > gap) { gap = below - y; best = x; }
    }
    assert.ok(best >= 0 && gap > 20, `${layout}: has a hollow`);
    t.carveCircle(best, t.surfaceY(best) + 4, 14);
    t.settleAll();
    const top = t.surfaceY(best);
    let y = top;
    while (y < WORLD_H && t.isSolid(best, y)) y++;
    assert.equal(y, WORLD_H, `${layout}: the blasted column at x=${best} fell into a compact pile`);
  }
});
