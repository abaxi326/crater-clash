// Node: rock extents per seed (edge cuts, lowest underside). node --experimental-strip-types sandbox/flowlines/extent.ts
import { BIOMES } from '../../src/core/biomes.ts';
import { generateTerrain } from '../../src/sim/terrainGen.ts';
import { generateBodies } from '../../src/sim/bodies.ts';
for (const biome of ['nebula', 'galaxy'] as const) for (let seed = 1; seed <= 12; seed++) {
  const { terrain: t, spawns } = generateTerrain(BIOMES[biome], seed);
  let left = 0, right = 0, low = 0;
  for (let y = 0; y < t.h; y++) { if (t.isSolid(0, y)) left++; if (t.isSolid(t.w - 1, y)) right++; }
  for (let x = 0; x < t.w; x++) for (let y = t.h - 1; y > low; y--) if (t.isSolid(x, y)) { low = y; break; }
  const b = generateBodies(seed, t, spawns);
  const top = Math.min(...b.map(q => q.y - q.radius));
  console.log(biome, seed, 'edgeL', left, 'edgeR', right, 'lowest', low, 'bodyTop', top | 0, 'n', b.length, b.map(q => q.kind[0]).join(''));
}
