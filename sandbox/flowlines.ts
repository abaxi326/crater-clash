// Sandbox: Gravity Well flow lines over a real generated terrain and real generated bodies.
// URL: ?biome=nebula|galaxy &seed=7 &bh=1 (search seeds from `seed` until one has a black hole)
//      &i=0.35 (intensity) &q=high|medium|low &rm=1 (reduced motion) &t=3.2 (freeze time)
//      &nofl=1 (no flow lines) &guide=1 (sample aim arc) &zoom=x,y,z (close-up)
import { BIOMES, type BiomeId } from '../src/core/biomes.ts';
import { WORLD_H, WORLD_W } from '../src/core/constants.ts';
import type { Quality } from '../src/core/settings.ts';
import type { GravityBody } from '../src/core/types.ts';
import type { ViewInfo } from '../src/contracts.ts';
import { Background } from '../src/render/background.ts';
import { BodyRenderer } from '../src/render/bodies.ts';
import { FlowLines } from '../src/render/flowLines.ts';
import { TerrainLayer } from '../src/render/terrainLayer.ts';
import { generateBodies } from '../src/sim/bodies.ts';
import { generateTerrain } from '../src/sim/terrainGen.ts';

const q = new URLSearchParams(location.search);
const biome = (q.get('biome') ?? 'nebula') as BiomeId;
let seed = Number(q.get('seed') ?? 7);
const intensity = Number(q.get('i') ?? 1);
const quality = (q.get('q') ?? 'high') as Quality;
const reduced = q.has('rm');
const frozen = q.has('t') ? Number(q.get('t')) : null;
const zoom = q.get('zoom')?.split(',').map(Number) ?? null;

let gen = generateTerrain(BIOMES[biome], seed);
let bodies: GravityBody[] = generateBodies(seed, gen.terrain, gen.spawns);
if (q.has('bh')) {
  for (let s = seed; s < seed + 400; s++) {
    const g = generateTerrain(BIOMES[biome], s);
    const b = generateBodies(s, g.terrain, g.spawns);
    if (b.some(x => x.kind === 'blackHole')) { seed = s; gen = g; bodies = b; break; }
  }
}
const terrain = gen.terrain;

const canvas = document.getElementById('c') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;
const dpr = window.devicePixelRatio || 1;
canvas.width = Math.round(innerWidth * dpr);
canvas.height = Math.round(innerHeight * dpr);

const bg = new Background();
bg.setBiome(biome, seed);
const layer = new TerrainLayer();
layer.setBiome(BIOMES[biome]);
layer.reset(terrain);
const bodyR = new BodyRenderer();
bodyR.sync(bodies, quality);
bodyR.bakeAll();
const flow = new FlowLines();
flow.setQuality(quality, reduced);
const tb = performance.now();
flow.setScene(bodies, terrain, biome);
const buildMs = performance.now() - tb;
flow.setScene(bodies, terrain, biome); // must be a no-op
/** Warm (JIT-optimised) rebuild times: &bench=1. */
const bench: number[] = [];
if (q.has('bench')) {
  for (let i = 0; i < 6; i++) {
    const f = new FlowLines();
    f.setQuality(quality, reduced);
    const a = performance.now();
    f.setScene(bodies, terrain, biome);
    bench.push(+(performance.now() - a).toFixed(1));
  }
}

const cw = canvas.width, ch = canvas.height;
let scale = Math.min(cw / WORLD_W, ch / WORLD_H);
let cx = WORLD_W / 2, cy = WORLD_H / 2;
if (zoom) { cx = zoom[0]; cy = zoom[1]; scale *= zoom[2]; }
const view: ViewInfo = {
  left: cx - cw / 2 / scale, top: cy - ch / 2 / scale, right: cx + cw / 2 / scale, bottom: cy + ch / 2 / scale,
  scale, cw, ch, dpr, time: 0, dt: 0, quality, reducedMotion: reduced,
};
const world = (): void => ctx.setTransform(scale, 0, 0, scale, cw / 2 - cx * scale, ch / 2 - cy * scale);

/** A sample shot arc (bodies' pull + base gravity), to check the aim guide stays readable. */
function guide(): void {
  const t = gen.spawns[0], g = 520 * BIOMES[biome].gravityScale;
  let x = t, y = terrain.surfaceY(t) - 20, vx = 330, vy = -560;
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  for (let i = 0; i < 900; i++) {
    let ax = 0, ay = g;
    for (const b of bodies) {
      const dx = b.x - x, dy = b.y - y, s = b.radius * 0.6, d2 = dx * dx + dy * dy + s * s, k = b.mu / (d2 * Math.sqrt(d2));
      ax += dx * k; ay += dy * k;
    }
    vx += ax / 120; vy += ay / 120; x += vx / 120; y += vy / 120;
    if (terrain.isSolid(x, y) || bodies.some(b => Math.hypot(b.x - x, b.y - y) < b.radius)) break;
    if (i % 6 === 0) { ctx.beginPath(); ctx.arc(x, y, 2.4, 0, 6.283); ctx.fill(); }
  }
}

let plain: HTMLCanvasElement | null = null;
function plainTerrain(): HTMLCanvasElement {
  if (plain) return plain;
  plain = document.createElement('canvas');
  plain.width = terrain.w; plain.height = terrain.h;
  const img = new ImageData(terrain.w, terrain.h), u = new Uint32Array(img.data.buffer);
  for (let x = 0; x < terrain.w; x++) for (let y = 0; y < terrain.h; y++) u[y * terrain.w + x] = terrain.px[x * terrain.h + y];
  plain.getContext('2d')!.putImageData(img, 0, 0);
  return plain;
}

const info = document.getElementById('info')!;
let drawAvg = 0, frames = 0;
const t0 = performance.now();
function frame(now: number): void {
  const time = frozen ?? (now - t0) / 1000;
  view.time = time;
  bg.update(1 / 60, 0, time, reduced);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  bg.drawBack(ctx, view);
  world();
  const a = performance.now();
  if (!q.has('nofl')) flow.draw(ctx, view, time, intensity);
  const ms = performance.now() - a;
  drawAvg = frames++ ? drawAvg + (ms - drawAvg) * 0.05 : ms;
  world();
  try {
    bodyR.update(1 / 60);
    bodyR.draw(ctx, view, true);
  } catch {
    // The real body renderer may be mid-edit by another engineer: simple shaded discs.
    for (const b of bodies) {
      const g = ctx.createRadialGradient(b.x - b.radius * 0.4, b.y - b.radius * 0.4, b.radius * 0.1, b.x, b.y, b.radius);
      g.addColorStop(0, b.kind === 'blackHole' ? '#000' : '#c9b8a0');
      g.addColorStop(1, b.kind === 'blackHole' ? '#000' : '#3a2e2a');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(b.x, b.y, b.radius, 0, Math.PI * 2); ctx.fill();
    }
  }
  world();
  try {
    layer.update(0);
    layer.sync(0);
    layer.draw(ctx, view, []);
  } catch {
    // The real terrain layer may be mid-edit by another engineer: plain bitmap fallback.
    ctx.drawImage(plainTerrain(), 0, 0);
  }
  world();
  for (const x of gen.spawns) {
    ctx.fillStyle = '#e8eef6';
    ctx.fillRect(x - 16, terrain.surfaceY(x) - 12, 32, 12);
  }
  if (q.has('guide')) guide();
  info.textContent = `${BIOMES[biome].name} · seed ${seed} · ${bodies.map(b => b.kind).join(', ')} · ${flow.lineCount} lines · build ${buildMs.toFixed(1)} ms · draw ${drawAvg.toFixed(3)} ms · q=${quality} i=${intensity}${reduced ? ' · reduced motion' : ''}`;
  (window as unknown as { __flow: object }).__flow = { lines: flow.lineCount, buildMs, drawMs: drawAvg, seed, bench };
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

/** &perf=1: raster-inclusive cost per draw (N draws + pixel readback flush, minus a bare flush). */
(window as unknown as { perf: () => object }).perf = () => {
  const flush = (): void => { ctx.getImageData(0, 0, 1, 1); };
  const run = (draws: number, old = false): number => {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, cw, ch);
    flush();
    world();
    const a = performance.now();
    for (let i = 0; i < draws; i++) {
      view.time = 3 + i * 0.016;
      if (old) bodyR.drawField(ctx, view, intensity);
      else flow.draw(ctx, view, view.time, intensity);
    }
    flush();
    return performance.now() - a;
  };
  run(20); run(0);
  const n = 40, base = Math.min(run(0), run(0), run(0)), full = Math.min(run(n), run(n), run(n));
  const oldFull = Math.min(run(n, true), run(n, true), run(n, true));
  const bodies = Math.min(...[0, 1, 2].map(() => { flush(); world(); const a = performance.now(); for (let i = 0; i < n; i++) bodyR.draw(ctx, view, true); flush(); return performance.now() - a; }));
  return {
    perDrawMs: +((full - base) / n).toFixed(3), oldFieldHintMs: +((oldFull - base) / n).toFixed(3),
    bodiesDrawMs: +((bodies - base) / n).toFixed(3), lines: flow.lineCount, q: quality,
  };
};
