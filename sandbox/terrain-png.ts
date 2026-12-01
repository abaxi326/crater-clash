// Node preview: renders battlefields (raw terrain over the biome sky, half size) into one PNG grid.
//   node sandbox/terrain-png.ts out.png <biome|all> <layout|all|layout@seed,...> <seed,seed,...> [cols] [--damage]
import fs from 'node:fs';
import zlib from 'node:zlib';
import { BIOMES, BIOME_IDS, type BiomeId } from '../src/core/biomes.ts';
import { TANK_HALF_WIDTH, WORLD_H, WORLD_W } from '../src/core/constants.ts';
import { hexToRgb } from '../src/core/color.ts';
import { TERRAIN_LAYOUTS } from '../src/core/layouts.ts';
import type { TerrainLayout } from '../src/core/types.ts';
import { generateTerrain, makeDirtPainter } from '../src/sim/terrainGen.ts';

const [out, bArg = 'verdant', lArg = 'all', sArg = '1', cArg] = process.argv.slice(2).filter(a => !a.startsWith('--'));
const damage = process.argv.includes('--damage');
const biomes = (bArg === 'all' ? BIOME_IDS : bArg.split(',')) as BiomeId[];
const layouts = (lArg === 'all' ? TERRAIN_LAYOUTS : lArg.split(',')) as TerrainLayout[];
const seeds = sArg.split(',').map(Number);
const jobs: [BiomeId, TerrainLayout, number][] = [];
if (lArg.includes('@')) for (const b of biomes) for (const p of lArg.split(',')) { const [l, s] = p.split('@'); jobs.push([b, l as TerrainLayout, Number(s)]); }
else for (const s of seeds) for (const b of biomes) for (const l of layouts) jobs.push([b, l, s]);
const S = 2, w = WORLD_W / S, h = WORLD_H / S;
const cols = Number(cArg ?? Math.min(jobs.length, 3)), rows = Math.ceil(jobs.length / cols);
const W = cols * w + (cols - 1) * 4, H = rows * h + (rows - 1) * 4;
const img = new Uint8Array(W * H * 3).fill(20);
jobs.forEach(([b, l, s], k) => {
  const biome = BIOMES[b];
  const { terrain, spawns } = generateTerrain(biome, s, l);
  if (damage) {
    terrain.carveCircle(WORLD_W * 0.5, terrain.surfaceY(WORLD_W * 0.5) + 10, 60, 1);
    terrain.raiseMound(WORLD_W * 0.4, 92, 70, makeDirtPainter(biome, s, l));
    terrain.settleAll();
  }
  const sky = biome.palette.sky.map(hexToRgb);
  const ox = (k % cols) * (w + 4), oy = Math.floor(k / cols) * (h + 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const t = y / h;
    const s0 = t < 0.55 ? sky[0] : sky[1], s1 = t < 0.55 ? sky[1] : sky[2], f = t < 0.55 ? t / 0.55 : (t - 0.55) / 0.45;
    const acc = [0, 0, 0];
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
      const c = terrain.colorAt(x * S + i, y * S + j), a = (c >>> 24) / 255;
      acc[0] += (c & 255) * a + (s0[0] + (s1[0] - s0[0]) * f) * (1 - a);
      acc[1] += ((c >>> 8) & 255) * a + (s0[1] + (s1[1] - s0[1]) * f) * (1 - a);
      acc[2] += ((c >>> 16) & 255) * a + (s0[2] + (s1[2] - s0[2]) * f) * (1 - a);
    }
    const o = ((oy + y) * W + ox + x) * 3;
    img[o] = acc[0] / 4; img[o + 1] = acc[1] / 4; img[o + 2] = acc[2] / 4;
  }
  for (const sx of spawns) {
    const top = terrain.surfaceY(sx);
    for (let y = Math.floor((top - 26) / S); y < top / S; y++) for (let x = Math.floor((sx - TANK_HALF_WIDTH) / S); x < (sx + TANK_HALF_WIDTH) / S; x++) {
      const o = ((oy + y) * W + ox + x) * 3; img[o] = 255; img[o + 1] = 255; img[o + 2] = 255;
    }
  }
  console.log(k, b, l, s);
});
const raw = Buffer.alloc((W * 3 + 1) * H);
for (let y = 0; y < H; y++) { raw[y * (W * 3 + 1)] = 0; Buffer.from(img.buffer, y * W * 3, W * 3).copy(raw, y * (W * 3 + 1) + 1); }
const crc = (buf: Buffer) => { let c = ~0; for (const v of buf) { c ^= v; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
const chunk = (type: string, data: Buffer) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
fs.writeFileSync(out, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
