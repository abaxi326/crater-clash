import test from 'node:test';
import assert from 'node:assert/strict';
import { ISLAND_MIN_HEIGHT_GAP, generateIslands, veinAt } from '../src/sim/islands.ts';
import { BIOMES, SPACE_BIOME_IDS } from '../src/core/biomes.ts';
import { BEDROCK_ROWS, TANK_HALF_WIDTH, WORLD_H, WORLD_W } from '../src/core/constants.ts';

test('interspace: two separate tank asteroids at clearly different heights, open space below', () => {
  for (const id of SPACE_BIOME_IDS) {
    for (let seed = 1; seed <= 25; seed++) {
      const g = generateIslands(BIOMES[id], seed * 97);
      const again = generateIslands(BIOMES[id], seed * 97);
      assert.deepEqual(g.spawns, again.spawns, 'deterministic spawns');
      assert.ok(g.terrain.px.every((v, i) => v === again.terrain.px[i]), 'deterministic pixels');
      const [a, b] = g.spawns;
      assert.ok(a < WORLD_W * 0.3 && b > WORLD_W * 0.7, 'one asteroid per side');
      const ya = g.terrain.surfaceY(a), yb = g.terrain.surfaceY(b);
      assert.ok(ya < WORLD_H && yb < WORLD_H, 'both spawns stand on rock');
      assert.ok(Math.abs(ya - yb) >= ISLAND_MIN_HEIGHT_GAP - 2, `not on the same level (${ya.toFixed(0)} vs ${yb.toFixed(0)})`);
      for (const sx of g.spawns) {
        const l = g.terrain.surfaceY(sx - TANK_HALF_WIDTH), r = g.terrain.surfaceY(sx + TANK_HALF_WIDTH);
        assert.ok(Math.abs(l - r) <= 2, `flat landing pad (${l} vs ${r})`);
      }
      // No ground strip: the middle of the world bottom and the space between the homes are open.
      for (let x = 0; x < WORLD_W; x += 40) {
        assert.equal(g.terrain.isSolid(x, WORLD_H - BEDROCK_ROWS - 2), false, `no floor at x=${x}`);
      }
      const homes = g.rocks.filter(r => r.home);
      assert.equal(homes.length, 2);
      assert.ok(g.rocks.length >= 3 && g.rocks.length <= 6, 'one to four drifting rocks');
      for (let i = 0; i < g.rocks.length; i++) for (let j = i + 1; j < g.rocks.length; j++) {
        const p = g.rocks[i], q = g.rocks[j];
        const apart = Math.abs(p.cx - q.cx) >= p.halfW + q.halfW || p.bottom <= q.top || q.bottom <= p.top;
        assert.ok(apart, 'rocks do not overlap');
      }
    }
  }
});

test('crystal seams: sparse, deterministic, thin cracks with a bright core', () => {
  for (const seed of [8, 77, 1234]) {
    const W = 640, H = 480, x0 = 128, y0 = 128;
    const m = new Float32Array(W * H);
    let lit = 0, peak = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const v = veinAt(seed, x0 + x, y0 + y);
      assert.equal(v, veinAt(seed, x0 + x, y0 + y), 'deterministic');
      m[y * W + x] = v;
      if (v > 0) lit++;
      if (v > peak) peak = v;
    }
    assert.ok(lit / (W * H) > 0.003 && lit / (W * H) < 0.06, `sparse (${((100 * lit) / (W * H)).toFixed(1)}% of pixels)`);
    assert.ok(peak > 0.8, `bright seam cores (${peak.toFixed(2)})`);
    // Thin: through every core pixel, the narrowest of four directions crosses at most a few core pixels.
    const core = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && m[y * W + x] > 0.3;
    const run = (x: number, y: number, dx: number, dy: number) => {
      let n = 1;
      for (let k = 1; core(x + dx * k, y + dy * k); k++) n++;
      for (let k = 1; core(x - dx * k, y - dy * k); k++) n++;
      return n;
    };
    for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) {
      if (!core(x, y)) continue;
      const w = Math.min(run(x, y, 1, 0), run(x, y, 0, 1), run(x, y, 1, 1), run(x, y, 1, -1));
      assert.ok(w <= 5, `seam ${w} px wide at (${x0 + x}, ${y0 + y})`);
    }
  }
});

test('interspace: varied home silhouettes and drifting rocks, firm rock under every pad', () => {
  const counts = new Set<number>();
  const silhouettes = new Set<string>();
  for (const id of SPACE_BIOME_IDS) {
    for (let seed = 1; seed <= 40; seed++) {
      const g = generateIslands(BIOMES[id], seed * 131);
      counts.add(g.rocks.length - 2);
      for (const sx of g.spawns) {
        const top = g.terrain.surfaceY(sx);
        for (let y = top + 1; y < top + 40; y++) assert.ok(g.terrain.isSolid(sx, y), `solid under pad at ${sx},${y}`);
      }
      for (const home of g.rocks.filter(r => r.home)) {
        // Silhouette signature: underside depth sampled across the rock, quantised.
        const sig: number[] = [];
        for (let k = -3; k <= 3; k++) {
          const x = home.cx + (k / 4) * home.halfW;
          let y = g.terrain.surfaceY(x);
          while (y < WORLD_H && g.terrain.isSolid(x, y + 1)) y++;
          sig.push(Math.round((y - home.top) / 40));
        }
        silhouettes.add(sig.join(','));
      }
    }
  }
  assert.ok(counts.has(1) && counts.has(4), `drifting rock counts ${[...counts].join(', ')}`);
  assert.ok(silhouettes.size >= 20, `${silhouettes.size} distinct home silhouettes`);
});
