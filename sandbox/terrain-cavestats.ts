// Stats: how visible the hollows of a layout are (columns with air within 250 px under the surface).
//   node sandbox/terrain-cavestats.ts [layout] [n]
import { generateTerrain } from '../src/sim/terrainGen.ts';
import { BIOMES, BIOME_IDS } from '../src/core/biomes.ts';
import { WORLD_W } from '../src/core/constants.ts';
const layout = (process.argv[2] ?? 'caverns') as 'caverns', n = Number(process.argv[3] ?? 6);
const rows: string[] = [];
for (const id of BIOME_IDS) {
  const v: number[] = [];
  for (let s = 0; s < n; s++) {
    const g = generateTerrain(BIOMES[id], 1000 + s * 17, layout);
    let cols = 0;
    for (let x = 0; x < WORLD_W; x += 4) {
      const top = g.terrain.surfaceY(x);
      for (let y = top + 2; y < top + 250; y += 2) if (!g.terrain.isSolid(x, y)) { cols++; break; }
    }
    v.push(cols * 4);
  }
  rows.push(`${id.padEnd(8)} ${v.join(' ')}`);
}
console.log(rows.join('\n'));
