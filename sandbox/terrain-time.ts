// Node timing harness: node sandbox/terrain-time.ts
import { generateTerrain } from '../src/sim/terrainGen.ts';
import { BIOMES, BIOME_IDS } from '../src/core/biomes.ts';
import { TERRAIN_LAYOUTS } from '../src/core/layouts.ts';
const ids = process.argv[2] ? [process.argv[2]] : [...BIOME_IDS, 'nebula', 'galaxy'];
for (let s = 0; s < 3; s++) generateTerrain(BIOMES.verdant, 9000 + s); // warm-up
for (const id of ids as (keyof typeof BIOMES)[]) {
  const layouts = BIOMES[id].terrain.style === 'islands' ? ['random'] as const : TERRAIN_LAYOUTS;
  for (const lay of layouts) {
    let worst = 0, sum = 0;
    for (let s = 0; s < 6; s++) { const t0 = process.cpuUsage(); generateTerrain(BIOMES[id], 100 + s * 7, lay); const dt = process.cpuUsage(t0).user / 1000; sum += dt; worst = Math.max(worst, dt); }
    console.log(id.padEnd(8), String(lay).padEnd(12), 'avg', (sum / 6).toFixed(1), 'worst', worst.toFixed(1));
  }
}
