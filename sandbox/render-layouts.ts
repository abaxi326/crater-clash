// Sandbox: renderer.thumbnail(biome, w, h, layout) for every classic layout.
// URL: ?biome=verdant&w=320&h=180  (window.__done = ms when all previews are built)
import type { BiomeId } from '../src/core/biomes.ts';
import { LAYOUT_INFO, TERRAIN_LAYOUTS } from '../src/core/layouts.ts';
import { TimeControl } from '../src/core/time.ts';
import { Renderer } from '../src/render/renderer.ts';

const q = new URLSearchParams(location.search);
const biome = (q.get('biome') ?? 'verdant') as BiomeId;
const w = Number(q.get('w') ?? 320), h = Number(q.get('h') ?? 180);
const renderer = new Renderer(document.getElementById('stage') as HTMLElement, new TimeControl());
const grid = document.getElementById('grid') as HTMLElement;
const times: string[] = [];
let i = 0;
const t0 = performance.now();
function next(): void {
  if (i >= TERRAIN_LAYOUTS.length) {
    (window as unknown as { __done: number }).__done = Math.round(performance.now() - t0);
    console.log(times.join(' '));
    return;
  }
  const layout = TERRAIN_LAYOUTS[i++];
  const s = performance.now();
  const c = renderer.thumbnail(biome, w, h, layout);
  times.push(`${layout}:${Math.round(performance.now() - s)}ms`);
  const f = document.createElement('figure');
  f.appendChild(c);
  const cap = document.createElement('figcaption');
  cap.textContent = `${LAYOUT_INFO[layout].name} · ${biome}`;
  f.appendChild(cap);
  grid.appendChild(f);
  requestAnimationFrame(next);
}
requestAnimationFrame(next);
