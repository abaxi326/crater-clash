import test from 'node:test';
import assert from 'node:assert/strict';
import { generateBodies } from '../src/sim/bodies.ts';
import { generateTerrain } from '../src/sim/terrainGen.ts';
import { bodyAccel, bodyAt, surfacePull } from '../src/core/gravity.ts';
import { BIOMES, BIOME_IDS, SPACE_BIOME_IDS } from '../src/core/biomes.ts';
import { MAX_BODY_ACCEL, WORLD_H, WORLD_W } from '../src/core/constants.ts';
import type { GravityBody } from '../src/core/types.ts';

const planet = (x: number, y: number, radius = 45): GravityBody =>
  ({ id: 1, kind: 'planet', x, y, radius, mu: 85 * radius ** 3, seed: 1, ring: false, tilt: 0 });

test('the same seed gives each space battlefield its own sky', () => {
  const [nebula, galaxy] = SPACE_BIOME_IDS;
  let same = 0;
  for (let seed = 1; seed <= 40; seed++) {
    // Same terrain for both, so only the biome id can tell the layouts apart.
    const { terrain, spawns } = generateTerrain(BIOMES[nebula], seed * 131);
    const a = generateBodies(seed, terrain, spawns, nebula).map(b => `${b.kind}@${b.x}`).join();
    const b = generateBodies(seed, terrain, spawns, galaxy).map(b => `${b.kind}@${b.x}`).join();
    if (a === b) same++;
  }
  assert.ok(same <= 1, `${same}/40 seeds share a layout`);
});

test('interspace placement: deterministic, 3-5 bodies filling the sky, clear of tanks and every rock', () => {
  let total = 0, games = 0;
  for (const id of SPACE_BIOME_IDS) {
    for (let seed = 1; seed <= 24; seed++) {
      const { terrain, spawns } = generateTerrain(BIOMES[id], seed * 131);
      assert.equal(terrain.floor, false, 'space battlefields are floating asteroids');
      const a = generateBodies(seed, terrain, spawns, id);
      const b = generateBodies(seed, terrain, spawns, id);
      assert.deepEqual(a, b, 'same inputs give the same bodies');
      assert.ok(a.length <= 5);
      assert.ok(a.filter(x => x.kind === 'blackHole').length <= 1, 'at most one black hole');
      for (const body of a) {
        assert.ok(body.x - body.radius >= WORLD_W * 0.2 - 1 && body.x + body.radius <= WORLD_W * 0.8 + 1, 'inside the central band');
        for (const sx of spawns) assert.ok(Math.abs(body.x - sx) >= 220 - 1, 'clear of the tanks');
        // Drawn reach (a black hole's accretion disk spans 2.7 radii) stays clear of the top HUD and the dock.
        const drawn = body.radius * (body.kind === 'blackHole' ? 2.7 : 1);
        assert.ok(body.y - drawn >= WORLD_H * 0.08 - 1 && body.y + drawn <= WORLD_H * 0.88 + 1, 'inside the vertical margins');
        // Placement samples rock on an 8 px grid out to radius + 100; check a finer grid a little closer in.
        const reach = body.radius + 75;
        for (let dy = -reach; dy <= reach; dy += 4) for (let dx = -reach; dx <= reach; dx += 4) {
          if (dx * dx + dy * dy <= reach * reach) assert.equal(terrain.isSolid(body.x + dx, body.y + dy), false, 'clear of rock');
        }
        assert.ok(body.mu > 0 && Number.isFinite(body.mu));
      }
      for (let i = 0; i < a.length; i++) for (let j = i + 1; j < a.length; j++) {
        assert.ok(Math.hypot(a[i].x - a[j].x, a[i].y - a[j].y) >= a[i].radius + a[j].radius + 149, 'bodies do not crowd');
      }
      total += a.length;
      games++;
    }
  }
  assert.ok(total / games >= 2.8, `average ${(total / games).toFixed(2)} bodies per game`);
});

test('black holes by biome: Galactic Core always has exactly one, Nebula Drift none (100 games each)', () => {
  for (const id of SPACE_BIOME_IDS) {
    const want = BIOMES[id].blackHoles;
    assert.ok(want === 0 || want === 1, `${id} declares its black holes`);
    let counts = 0;
    // 10 battlefields x 10 skies each (terrain generation is the slow part).
    let field = generateTerrain(BIOMES[id], 5);
    for (let seed = 1; seed <= 100; seed++) {
      if (seed % 10 === 1) field = generateTerrain(BIOMES[id], seed * 977 + 5);
      const { terrain, spawns } = field;
      const bodies = generateBodies(seed, terrain, spawns, id);
      const holes = bodies.filter(x => x.kind === 'blackHole').length;
      assert.equal(holes, want, `${id} seed ${seed}: ${holes} black holes`);
      assert.ok(bodies.length >= 3 && bodies.length <= 5, `${id} seed ${seed}: ${bodies.length} bodies`);
      for (const b of bodies) {
        const drawn = b.radius * (b.kind === 'blackHole' ? 2.7 : 1);
        assert.ok(b.y + drawn <= WORLD_H * 0.88 + 1 && b.y - drawn >= WORLD_H * 0.08 - 1, `${id} seed ${seed}: ${b.kind} inside the sky`);
        assert.ok(b.x - b.radius >= WORLD_W * 0.2 - 1 && b.x + b.radius <= WORLD_W * 0.8 + 1);
      }
      counts += bodies.length;
    }
    assert.ok(counts / 100 >= 3.5, `${id}: ${counts / 100} bodies per game`);
  }
  assert.equal(BIOMES.galaxy.blackHoles, 1);
  assert.equal(BIOMES.nebula.blackHoles, 0);
});

test('ground-strip placement (a battlefield with a floor) keeps bodies well above the ground', () => {
  for (const id of BIOME_IDS) {
    for (let seed = 1; seed <= 6; seed++) {
      const { terrain, spawns } = generateTerrain(BIOMES[id], seed * 131);
      assert.equal(terrain.floor, true);
      const a = generateBodies(seed, terrain, spawns, id);
      assert.ok(a.length <= 4);
      for (const body of a) {
        for (const sx of spawns) assert.ok(Math.abs(body.x - sx) >= 220 - 1, 'clear of the tanks');
        assert.ok(body.y - body.radius >= WORLD_H * 0.1 - 1, 'below the top margin');
        for (let x = body.x - body.radius; x <= body.x + body.radius; x += 10) {
          assert.ok(terrain.surfaceY(x) - (body.y + body.radius) >= 100, 'well above the ground');
        }
      }
    }
  }
});

test('gravity pulls toward the body, weakens with distance, and is capped', () => {
  const p = planet(500, 300);
  const near = bodyAccel([p], 500 - 120, 300, { x: 0, y: 0 });
  const far = bodyAccel([p], 500 - 400, 300, { x: 0, y: 0 });
  assert.ok(near.x > 0 && Math.abs(near.y) < 1e-9, 'points at the body');
  assert.ok(Math.hypot(near.x, near.y) > 4 * Math.hypot(far.x, far.y), 'inverse-square falloff');
  const centre = bodyAccel([p], 500, 300, { x: 0, y: 0 });
  assert.ok(Number.isFinite(centre.x) && Number.isFinite(centre.y), 'finite at the centre');
  const heavy = { ...p, mu: 1e12 };
  const capped = bodyAccel([heavy], 400, 300, { x: 0, y: 0 });
  assert.ok(Math.hypot(capped.x, capped.y) <= MAX_BODY_ACCEL + 1e-6, 'capped');
  assert.ok(surfacePull(p) > 1000, 'a planet pulls hard at its surface');
  assert.equal(bodyAt([p], 520, 310), p);
  assert.equal(bodyAt([p], 600, 300), null);
});

test('a shot passing a planet is bent toward it', () => {
  const p = planet(800, 300);
  const run = (bodies: GravityBody[]): number => {
    let x = 200, y = 450, vx = 700, vy = -60;
    const a = { x: 0, y: 0 }, dt = 1 / 240;
    for (let i = 0; i < 240 * 1.2; i++) {
      bodyAccel(bodies, x, y, a);
      vx += a.x * dt; vy += a.y * dt;
      x += vx * dt; y += vy * dt;
    }
    return y;
  };
  const straight = run([]), bent = run([p]);
  assert.ok(bent < straight - 40, `pulled upward toward the planet above (${straight.toFixed(0)} → ${bent.toFixed(0)})`);
});
