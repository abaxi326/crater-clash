// Node preview of the Rampart masonry per biome (3x zoom): node sandbox/terrain-stone.ts out.png
import fs from 'node:fs';
import zlib from 'node:zlib';
import { BIOMES, BIOME_IDS, SPACE_BIOME_IDS } from '../src/core/biomes.ts';
import { makeStonePainter } from '../src/sim/terrainGen.ts';
const ids = [...BIOME_IDS, ...SPACE_BIOME_IDS];
const tw = 60, th = 120, Z = 3, gap = 6;
const W = ids.length * (tw * Z + gap), H = th * Z;
const img = new Uint8Array(W * H * 3);
ids.forEach((id, k) => {
  const paint = makeStonePainter(BIOMES[id], 7);
  for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) {
    const c = paint(900 + x, 500 + y);
    for (let j = 0; j < Z; j++) for (let i = 0; i < Z; i++) {
      const o = ((y * Z + j) * W + k * (tw * Z + gap) + x * Z + i) * 3;
      img[o] = c & 255; img[o + 1] = (c >>> 8) & 255; img[o + 2] = (c >>> 16) & 255;
    }
  }
});
const raw = Buffer.alloc((W * 3 + 1) * H);
for (let y = 0; y < H; y++) Buffer.from(img.buffer, y * W * 3, W * 3).copy(raw, y * (W * 3 + 1) + 1);
const crc = (buf: Buffer) => { let c = ~0; for (const v of buf) { c ^= v; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
const chunk = (type: string, data: Buffer) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
fs.writeFileSync(process.argv[2], Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
