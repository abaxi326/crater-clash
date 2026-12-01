// Node debug harness for the streamline builder: node --experimental-strip-types sandbox/flowlines/debug.ts <biome> <seed> <q>
import { BIOMES, type BiomeId } from '../../src/core/biomes.ts';
import { SOLID_ALPHA, WORLD_H, WORLD_W } from '../../src/core/constants.ts';
import { buildSolidMask, StreamlineBuilder } from '../../src/render/flowLines/build.ts';
import { generateBodies } from '../../src/sim/bodies.ts';
import { generateTerrain } from '../../src/sim/terrainGen.ts';

const [biome = 'nebula', seedS = '21', q = 'medium'] = process.argv.slice(2);
const seed = Number(seedS);
const { terrain, spawns } = generateTerrain(BIOMES[biome as BiomeId], seed);
const bodies = generateBodies(seed, terrain, spawns);
const tm = performance.now();
const ground = buildSolidMask(terrain.w, terrain.h, terrain.px, SOLID_ALPHA, 4);
console.log('mask', (performance.now() - tm).toFixed(1), 'ms', 'floor', terrain.floor, 'W', WORLD_W);
const P = { high: { sepK: 860, sepMin: 8, sepMax: 60, minLines: 11 }, medium: { sepK: 1080, sepMin: 9, sepMax: 80, minLines: 9 }, low: { sepK: 1450, sepMin: 12, sepMax: 108, minLines: 7 } }[q]!;
let r = 1;
const rand = () => ((r = (r * 16807) % 2147483647) / 2147483647);
const t0 = performance.now();
const lines = new StreamlineBuilder(bodies, ground, { ...P, dtest: 0.5, swirl: true }, 0, WORLD_H).build(rand);
console.log('build', (performance.now() - t0).toFixed(1), 'ms', lines.length, 'lines');
for (const b of bodies) {
  const into = lines.filter(l => l.end === 'body' && Math.hypot(l.pts[l.pts.length - 2] - b.x, l.pts[l.pts.length - 1] - b.y) < b.radius * 1.2);
  console.log(b.kind, b.x, b.y, b.radius, b.mu.toExponential(2), 'lines in:', into.length, 'lens:', into.map(l => l.pts.length / 2).join(','));
}

// Seed diagnostics for the weakest body.
if (process.argv.includes('--seeds')) {
  const weak = [...bodies].sort((a, b) => a.mu - b.mu)[0];
  const proto = StreamlineBuilder.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
  const tryS = proto.trySeed, grow = proto.grow;
  proto.trySeed = function (this: unknown, x: number, y: number, fwd: boolean) {
    const near = Math.hypot(x - weak.x, y - weak.y) < weak.radius * 1.3;
    const self = this as { lines: unknown[] };
    const before = self.lines.length;
    (globalThis as { __dbg?: boolean }).__dbg = near;
    tryS.call(this, x, y, fwd);
    if (near) console.log('seed', x.toFixed(0), y.toFixed(0), self.lines.length > before ? 'OK' : 'rejected');
    (globalThis as { __dbg?: boolean }).__dbg = false;
  };
  proto.grow = function (this: unknown, x: number, y: number, fwd: boolean) {
    const r = grow.call(this, x, y, fwd);
    if ((globalThis as { __dbg?: boolean }).__dbg && !r) console.log('  traced but too short');
    return r;
  };
  new StreamlineBuilder(bodies, ground, { ...P, dtest: 0.5, swirl: true }, 0, WORLD_H).build(rand);
}
