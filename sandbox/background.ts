// Sandbox: Background in isolation with a real generated terrain composited on top.
// URL params: biome, seed, wind, zoom, cx, cy, sim (pre-advance seconds), quality, thumbs=1, sweep=1 (animated camera),
// decor=0 (hide decorations), bodies=1 (placeholder discs where generateBodies() puts the gravity bodies).
import { Background } from '../src/render/background.ts';
import { BIOMES, BIOME_IDS, SPACE_BIOME_IDS, type BiomeId } from '../src/core/biomes.ts';
import { Decor } from '../src/render/decor.ts';
import { generateBodies } from '../src/sim/bodies.ts';
import { WORLD_H, WORLD_W } from '../src/core/constants.ts';
import type { ViewInfo } from '../src/contracts.ts';
import type { Quality } from '../src/core/settings.ts';
import { generateTerrain } from '../src/sim/terrainGen.ts';

const q = new URLSearchParams(location.search);
const biome = (q.get('biome') ?? 'verdant') as BiomeId;
const seed = Number(q.get('seed') ?? 1234);
let wind = Number(q.get('wind') ?? 3);
let zoom = Number(q.get('zoom') ?? 1);
let camX = Number(q.get('cx') ?? WORLD_W / 2);
let camY = Number(q.get('cy') ?? WORLD_H / 2);
const quality = (q.get('quality') ?? 'high') as Quality;
const sweep = q.get('sweep') === '1';

const canvas = document.getElementById('c') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;
const bg = new Background();
const hud = document.getElementById('hud')!;

if (q.get('thumbs') === '1') {
  const box = document.getElementById('thumbs')!;
  box.style.display = 'flex';
  const t0 = performance.now();
  const ids = [...BIOME_IDS, ...SPACE_BIOME_IDS];
  for (const id of ids) box.appendChild(bg.thumbnail(id, 360, 220));
  for (const id of ids) box.appendChild(bg.thumbnail(id, 180, 110));
  // Non-16:9 cards: discs must stay round (canvas is shown in a box of another aspect).
  for (const [w, h] of [[300, 300], [400, 160]]) {
    for (const id of ['lunar', 'nebula'] as BiomeId[]) {
      const c = bg.thumbnail(id, 384, 216);
      const wrap = document.createElement('div');
      wrap.style.cssText = `position:relative;width:${w}px;height:${h}px;overflow:hidden;border-radius:12px`;
      const cc = c.cloneNode() as HTMLCanvasElement; // keeps the inline object-fit set by thumbnail()
      cc.style.position = 'absolute';
      cc.style.inset = '0';
      cc.style.width = '100%';
      cc.style.height = '100%';
      cc.getContext('2d')!.drawImage(c, 0, 0);
      wrap.appendChild(cc);
      box.appendChild(wrap);
    }
  }
  hud.textContent = `thumbs ${(performance.now() - t0).toFixed(0)} ms`;
} else {
  const t0 = performance.now();
  bg.setBiome(biome, seed);
  const buildMs = performance.now() - t0;
  const { terrain, spawns } = generateTerrain(BIOMES[biome], seed);
  const decor = new Decor();
  if (q.get('decor') !== '0') decor.build(BIOMES[biome], seed, terrain, spawns, quality === 'low');
  const bodies = q.get('bodies') === '1' ? generateBodies(seed, terrain, spawns) : [];
  const img = new ImageData(WORLD_W, WORLD_H);
  terrain.writeRGBA({ x0: 0, y0: 0, x1: WORLD_W, y1: WORLD_H }, img.data);
  const ground = document.createElement('canvas');
  ground.width = WORLD_W;
  ground.height = WORLD_H;
  ground.getContext('2d')!.putImageData(img, 0, 0);

  let time = 0;
  const sim = Number(q.get('sim') ?? 0);
  for (let s = 0; s < sim; s += 1 / 30) { time += 1 / 30; bg.update(1 / 30, wind, time); }

  const view: ViewInfo = { left: 0, top: 0, right: 0, bottom: 0, scale: 1, cw: 0, ch: 0, dpr: 1, time: 0, dt: 0, quality, reducedMotion: false };
  let last = performance.now();
  let frames = 0, acc = 0, drawMs = 0;
  const frame = (now: number): void => {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    time += dt;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cw = Math.round(innerWidth * dpr), ch = Math.round(innerHeight * dpr);
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
    const fit = Math.min(cw / WORLD_W, ch / WORLD_H);
    let z = zoom, cx = camX, cy = camY;
    if (sweep) {
      z = 0.82 + 0.25 * Math.sin(time * 0.4);
      cx = WORLD_W / 2 + Math.sin(time * 0.3) * 300;
      cy = WORLD_H / 2 + Math.cos(time * 0.5) * 120;
    }
    const scale = fit * z;
    Object.assign(view, {
      scale, cw, ch, dpr, time, dt,
      left: cx - cw / 2 / scale, right: cx + cw / 2 / scale, top: cy - ch / 2 / scale, bottom: cy + ch / 2 / scale,
    });
    const t1 = performance.now();
    bg.update(dt, wind, time);
    bg.drawBack(ctx, view);
    ctx.setTransform(scale, 0, 0, scale, -view.left * scale, -view.top * scale);
    ctx.drawImage(ground, 0, 0);
    decor.update(dt, time);
    decor.draw(ctx, { a: scale, b: 0, c: 0, d: scale, e: -view.left * scale, f: -view.top * scale }, view, time, wind);
    for (const b of bodies) {
      // Placeholder only (the real bodies are drawn by the entity renderer).
      const gr = ctx.createRadialGradient(b.x - b.radius * 0.35, b.y - b.radius * 0.35, 0, b.x, b.y, b.radius);
      gr.addColorStop(0, b.kind === 'blackHole' ? '#000' : '#d8c8b8');
      gr.addColorStop(1, b.kind === 'blackHole' ? '#000' : '#3a3040');
      ctx.fillStyle = gr;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.radius, 0, Math.PI * 2);
      ctx.fill();
    }
    bg.drawFront(ctx, view);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    drawMs += performance.now() - t1;
    frames++;
    acc += dt;
    if (acc > 0.5) {
      hud.textContent = `${BIOMES[biome].name} · build ${buildMs.toFixed(0)} ms · bg ${(drawMs / frames).toFixed(2)} ms/frame · wind ${wind}`;
      frames = 0; acc = 0; drawMs = 0;
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  (window as unknown as Record<string, unknown>).__bg = {
    bg,
    setWind: (w: number) => { wind = w; },
    setCam: (x: number, y: number, zz: number) => { camX = x; camY = y; zoom = zz; },
    skip: (s: number) => { for (let k = 0; k < s * 30; k++) { time += 1 / 30; bg.update(1 / 30, wind, time); } },
  };
}
