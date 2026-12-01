/**
 * Setup-screen previews of classic terrain layouts: the biome's sky and parallax backdrop (from a
 * private Background instance, so the live one is untouched) with the layout's real generated
 * battlefield on top, lit and decorated like in a game. Results are cached per (biome, layout,
 * size); the heavy helpers (background assets, terrain layer canvases) are released after a few
 * idle seconds.
 */
import { BIOMES, type BiomeId } from '../../core/biomes.ts';
import { WORLD_H, WORLD_W } from '../../core/constants.ts';
import { hashInt } from '../../core/rng.ts';
import type { TerrainLayout } from '../../core/types.ts';
import type { BackgroundApi, ViewInfo } from '../../contracts.ts';
import { generateTerrain } from '../../sim/terrainGen.ts';
import { Decor, type Mat } from '../decor.ts';
import { TerrainLayer, ctx2d, makeCanvas } from '../terrainLayer.ts';

/** Seed of every layout preview: one fixed, representative battlefield per layout. */
const PREVIEW_SEED = 7;
/** Idle time (ms) after which the preview helpers are released. */
const RELEASE_MS = 8000;
const MAX_CACHE = 96;

export class LayoutThumbs {
  private readonly cache = new Map<string, HTMLCanvasElement>();
  private readonly makeBackground: () => BackgroundApi;
  private bg: BackgroundApi | null = null;
  private bgBiome: BiomeId | null = null;
  private layer: TerrainLayer | null = null;
  private decor: Decor | null = null;
  private releaseTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(makeBackground: () => BackgroundApi) {
    this.makeBackground = makeBackground;
  }

  /**
   * Preview of `layout` in `biome` at width × height CSS px. Space biomes (Gravity Well) and
   * 'random' return the biome card of `fallback` (the UI marks 'random' itself).
   */
  get(biome: BiomeId, layout: TerrainLayout | 'random', width: number, height: number, fallback: BackgroundApi): HTMLCanvasElement {
    const def = BIOMES[biome];
    if (layout === 'random' || def.space) return fallback.thumbnail(biome, width, height);
    const w = Math.max(1, Math.round(width)), h = Math.max(1, Math.round(height));
    const key = `${biome}:${layout}:${w}x${h}`;
    const hit = this.cache.get(key);
    if (hit) return hit;
    let c: HTMLCanvasElement;
    try {
      c = this.build(biome, layout, w, h);
    } catch (e) {
      console.error('[renderer] layout thumbnail failed', e);
      return fallback.thumbnail(biome, width, height);
    }
    if (this.cache.size >= MAX_CACHE) this.cache.clear();
    this.cache.set(key, c);
    this.scheduleRelease();
    return c;
  }

  private build(biome: BiomeId, layout: TerrainLayout, w: number, h: number): HTMLCanvasElement {
    const def = BIOMES[biome];
    const seed = (PREVIEW_SEED ^ hashInt(layout.length * 131 + layout.charCodeAt(0))) >>> 0;
    const gen = generateTerrain(def, seed, layout);
    // Cover-fit the world; crop mostly sky so summits and the ground both stay in the card.
    const scale = Math.max(w / WORLD_W, h / WORLD_H);
    const vw = w / scale, vh = h / scale;
    const left = (WORLD_W - vw) / 2, top = (WORLD_H - vh) * 0.7;
    const view: ViewInfo = {
      left, top, right: left + vw, bottom: top + vh, scale, cw: w, ch: h, dpr: 1, time: 0, dt: 0,
      quality: 'high', reducedMotion: true,
    };
    const c = makeCanvas(w, h);
    const g = ctx2d(c);
    g.imageSmoothingQuality = 'high';
    // Backdrop: sky, celestial body and far silhouettes.
    if (!this.bg) this.bg = this.makeBackground();
    if (this.bgBiome !== biome) {
      this.bg.setBiome(biome, PREVIEW_SEED);
      this.bgBiome = biome;
    }
    this.bg.drawBack(g, view);
    // The battlefield, lit like in a game (rim light, occlusion, cave back walls).
    if (!this.layer) this.layer = new TerrainLayer();
    const layer = this.layer;
    layer.setBiome(def);
    layer.reset(gen.terrain, seed);
    layer.sync(0);
    g.setTransform(scale, 0, 0, scale, -left * scale, -top * scale);
    layer.draw(g, view, []);
    // Trees, rocks and props on the surface.
    if (!this.decor) this.decor = new Decor();
    const mat: Mat = { a: scale, b: 0, c: 0, d: scale, e: -left * scale, f: -top * scale };
    this.decor.build(def, seed, gen.terrain, gen.spawns, false);
    this.decor.draw(g, mat, view, 0, 0);
    this.decor.clear();
    g.setTransform(1, 0, 0, 1, 0, 0);
    // Soft vignette so the card reads as a framed scene.
    const vg = g.createRadialGradient(w / 2, h * 0.45, Math.min(w, h) * 0.3, w / 2, h * 0.45, Math.hypot(w, h) * 0.62);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.32)');
    g.fillStyle = vg;
    g.fillRect(0, 0, w, h);
    c.style.objectFit = 'cover';
    c.style.objectPosition = '50% 60%';
    return c;
  }

  /** Drops the heavy helpers once previews stop being requested. */
  private scheduleRelease(): void {
    if (this.releaseTimer !== null) clearTimeout(this.releaseTimer);
    this.releaseTimer = setTimeout(() => {
      this.releaseTimer = null;
      this.bg = null;
      this.bgBiome = null;
      this.layer = null;
      this.decor = null;
    }, RELEASE_MS);
  }
}
