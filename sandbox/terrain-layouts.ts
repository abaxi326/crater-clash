// Sandbox: every classic layout (or one layout across biomes/seeds) as raw terrain pixels over the biome sky.
// ?biome=<id>&seed=N  -> 8 layouts for one biome;  ?layout=<id>&seeds=a,b,c -> that layout on every biome / seeds.
// &damage=1 adds a crater and a mound, then settles.
import { BIOMES, BIOME_IDS, type BiomeId } from '../src/core/biomes.ts';
import { TANK_HALF_WIDTH, WORLD_H, WORLD_W } from '../src/core/constants.ts';
import { TERRAIN_LAYOUTS } from '../src/core/layouts.ts';
import type { TerrainLayout } from '../src/core/types.ts';
import * as gen from '../src/sim/terrainGen.ts';

const q = new URLSearchParams(location.search);
const seed = Number(q.get('seed') ?? 4242);
const jobs: { biome: BiomeId; layout: TerrainLayout | 'random'; seed: number }[] = [];
if (q.get('layout')) {
  const seeds = (q.get('seeds') ?? String(seed)).split(',').map(Number);
  const biomes = (q.get('biomes') ?? BIOME_IDS.join(',')).split(',') as BiomeId[];
  for (const s of seeds) for (const b of biomes) jobs.push({ biome: b, layout: q.get('layout') as TerrainLayout, seed: s });
} else {
  const biome = (q.get('biome') ?? 'verdant') as BiomeId;
  for (const l of TERRAIN_LAYOUTS) jobs.push({ biome, layout: l, seed });
}
const grid = document.getElementById('grid')!;
for (const j of jobs) {
  const biome = BIOMES[j.biome];
  const t0 = performance.now();
  const { terrain, spawns, layout } = gen.generateTerrain(biome, j.seed, j.layout);
  const ms = performance.now() - t0;
  if (q.get('damage')) {
    terrain.carveCircle(WORLD_W * 0.5, terrain.surfaceY(WORLD_W * 0.5) + 10, 60, 1);
    terrain.raiseMound(WORLD_W * 0.4, 92, 70, gen.makeDirtPainter(biome, j.seed, j.layout));
    terrain.settleAll();
  }
  const canvas = document.createElement('canvas');
  canvas.width = WORLD_W; canvas.height = WORLD_H;
  const ctx = canvas.getContext('2d')!;
  const sky = ctx.createLinearGradient(0, 0, 0, WORLD_H);
  sky.addColorStop(0, biome.palette.sky[0]); sky.addColorStop(0.55, biome.palette.sky[1]); sky.addColorStop(1, biome.palette.sky[2]);
  ctx.fillStyle = sky; ctx.fillRect(0, 0, WORLD_W, WORLD_H);
  const img = ctx.createImageData(WORLD_W, WORLD_H);
  terrain.writeRGBA({ x0: 0, y0: 0, x1: WORLD_W, y1: WORLD_H }, img.data);
  const layer = document.createElement('canvas');
  layer.width = WORLD_W; layer.height = WORLD_H;
  layer.getContext('2d')!.putImageData(img, 0, 0);
  ctx.drawImage(layer, 0, 0);
  ctx.fillStyle = '#fff';
  for (const sx of spawns) ctx.fillRect(sx - TANK_HALF_WIDTH, terrain.surfaceY(sx) - 26, TANK_HALF_WIDTH * 2, 26);
  ctx.font = 'bold 40px system-ui';
  ctx.fillText(`${biome.name} · ${layout} · seed ${j.seed} · ${ms.toFixed(0)} ms`, 24, 52);
  const fig = document.createElement('figure');
  fig.appendChild(canvas);
  grid.appendChild(fig);
}
document.title += ' ready';
