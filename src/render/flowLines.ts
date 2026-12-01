/**
 * Gravity Well flow lines: evenly spaced, animated streamlines of the celestial bodies' pull
 * (bodyAccel only, never base gravity). Lines converge into each body, growing brighter, wider and
 * whiter as the pull strengthens; comet-like pulses travel along them toward the bodies, faster
 * where the pull is stronger, so players read both where and how hard gravity pulls.
 *
 * Everything heavy happens in setScene()/setQuality(): streamlines are traced once per game
 * (src/render/flowLines/build.ts), decimated and bucketed by visual weight into a handful of Path2D
 * objects. Those static strokes (2 passes on high) are rasterised once into a world-space layer
 * canvas; draw() blits that layer (one drawImage, opacity = intensity) and stamps the moving pulses
 * as pre-baked streak sprites (one drawImage each), without allocating. Stroking thousands of long
 * 'lighter' paths every frame cost the GPU process more than the whole rest of the scene (about 92
 * vs 45 fps at 1920x1080 with heavy FX); stroked round-capped pulses still halved the frame rate at
 * dpr 2, sprites cost a fraction of that.
 *
 * A quality change never builds on the frame that asked for it: the new tier's streamlines are
 * traced in time slices (StreamlineBuilder.steps) and its layer re-rasterised a few strokes per
 * frame, while the previous tier keeps drawing. Classic games release the layer.
 */
import { BIOMES, type BiomeId } from '../core/biomes.ts';
import { hexToRgb } from '../core/color.ts';
import { SOLID_ALPHA, WORLD_H, WORLD_W } from '../core/constants.ts';
import type { Quality } from '../core/settings.ts';
import type { GravityBody } from '../core/types.ts';
import type { ViewInfo } from '../contracts.ts';
import type { Terrain } from '../sim/terrain.ts';
import { buildSolidMask, StreamlineBuilder, type BuildParams, type RawLine, type SolidMask } from './flowLines/build.ts';
import { prepareLines, type FlowLine } from './flowLines/lines.ts';

/** Static-line weight buckets (one Path2D each). */
const BUCKETS = 7;
/** First bucket that gets the glow pass. */
const GLOW_FROM = 3;
/** Pulse brightness groups. */
const GROUPS = 3;
/** Pulse length in travel-time seconds (its length in px grows with the local flow speed). */
const PULSE_LEN = 0.4;
const MAX_PULSES = 2048;
/** Pulses whose head weight is below this are too faint to be worth a draw. */
const PULSE_MIN_W = 0.1;
/** Streak sprite: texels along the pulse, texels across, padding between atlas rows. */
const SPRITE_W = 96;
const SPRITE_H = 20;
const ATLAS_PAD = 2;
const ATLAS_ROW = SPRITE_H + ATLAS_PAD * 2;
/** Height of the sprite in head-stroke widths (room for the soft falloff of the Gaussian profile). */
const SPRITE_SPAN = 3;
/** Rock-mask cell size (world px) for terminating lines on terrain. */
const SOLID_CELL = 4;
/** Static-layer resolution (layer px per world unit): clamped, and only rebuilt on a big change. */
const LAYER_RES_MIN = 0.5;
const LAYER_RES_MAX = 1.5;
/** High tier: crisp lines on high-DPI screens (a view scale of about 2 at dpr 2). */
const LAYER_RES_MAX_HIGH = 2;
/** The layer is re-rasterised smaller once the wanted resolution stays below res / this for LAYER_SETTLE_S. */
const LAYER_SHRINK = 1.6;
const LAYER_SETTLE_S = 0.6;
/** Strokes rasterised per frame while a replacement layer is built in the background. */
const LAYER_STROKES_PER_FRAME = 3;
/** Opacity levels of the tapered open line ends (one Path2D per weight bucket and level). */
const FADE_LEVELS = 4;
/** Time budget (ms per frame) for tracing a new quality tier's streamlines in slices. */
const SLICE_MS = 3;

const PARAMS: Record<Quality, BuildParams> = {
  high: { sepK: 860, sepMin: 8, sepMax: 66, minLines: 11, dtest: 0.5, swirl: true },
  medium: { sepK: 1080, sepMin: 9, sepMax: 86, minLines: 9, dtest: 0.5, swirl: true },
  low: { sepK: 1450, sepMin: 12, sepMax: 108, minLines: 7, dtest: 0.5, swirl: true },
};

interface Built {
  quality: Quality;
  lines: FlowLine[];
  /** Static strokes per weight bucket. */
  paths: Path2D[];
  /** Tapered open ends: index bucket * FADE_LEVELS + level (opacity (level + 0.5) / FADE_LEVELS). */
  fadePaths: Path2D[];
  /** Whether each fade path got any segment (empty ones are not stroked). */
  fadeUsed: boolean[];
  buildMs: number;
}

/** A tier being traced in slices: the generator, its random stream and the time spent so far. */
interface PendingBuild {
  quality: Quality;
  gen: Generator<void, RawLine[], void>;
  rand: () => number;
  ms: number;
}

interface Style {
  color: string;
  width: number;
  alpha: number;
}

function bucketStyle(rgb: readonly number[], k: number, n: number): Style {
  const w = (k + 0.5) / n;
  const t = 0.04 + 0.6 * w ** 2.5;
  const c = rgb.map(v => Math.round(v + (255 - v) * t));
  return { color: `rgb(${c[0]},${c[1]},${c[2]})`, width: 0.5 + 1.15 * w ** 1.6, alpha: 0.045 + 0.4 * w ** 1.4 };
}

function smooth01(t: number): number {
  return t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
}

/** 'rgb(r,g,b)' -> [r, g, b]. */
function parseRgb(css: string): number[] {
  const m = css.match(/\d+/g);
  return m ? [Number(m[0]), Number(m[1]), Number(m[2])] : [255, 255, 255];
}

function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class FlowLines {
  private bodies: readonly GravityBody[] = [];
  private terrain: Terrain | null = null;
  private solid: SolidMask | null = null;
  private biome: BiomeId = 'nebula';
  private key = '';
  private quality: Quality = 'high';
  private reducedMotion = false;
  private readonly cache = new Map<Quality, Built>();
  /** What draw() shows: the current tier, or the previous one while the current is still being traced. */
  private shown: Built | null = null;
  private pending: PendingBuild | null = null;
  private lineStyles: Style[] = [];
  private pulseStyles: Style[] = [];
  private headStyles: Style[] = [];
  // Pulse streak sprites (baked per biome) and per-frame scratch (no allocation in draw()).
  private atlas: HTMLCanvasElement | null = null;
  private atlasFailed = false;
  private readonly mat = new Float64Array(6);
  private readonly pts = new Float32Array(6);
  // Pre-rasterised static strokes (world space, 0..WORLD_W x 0..WORLD_H).
  private layer: HTMLCanvasElement | null = null;
  private layerBuilt: Built | null = null;
  private layerRes = 0;
  private layerStill = 1;
  private layerFailed = false;
  /** Time (s) since which the wanted layer resolution has been well below the layer's (-1 = not). */
  private shrinkSince = -1;
  /** Replacement layer being rasterised a few strokes per frame. */
  private next: { canvas: HTMLCanvasElement; g: CanvasRenderingContext2D; built: Built; res: number; still: number; step: number } | null = null;

  constructor() {
    this.setStyles('nebula');
  }

  /** Number of streamlines at the current quality (diagnostics). */
  get lineCount(): number {
    return this.shown?.lines.length ?? 0;
  }

  /** Build time of the current quality's streamlines in ms (diagnostics). */
  get buildMs(): number {
    return this.shown?.buildMs ?? 0;
  }

  /**
   * Rebuilds the streamlines for a game (call at round start; cheap no-op when the bodies, terrain
   * object and biome are unchanged). An empty array (classic games) makes draw() a no-op. Craters
   * made later do not trigger a rebuild: lines run under the terrain layer, so the rock covers their ends.
   */
  setScene(bodies: readonly GravityBody[], terrain: Terrain | null, biome: BiomeId): void {
    if (bodies === this.bodies && terrain === this.terrain && biome === this.biome) return;
    if (biome !== this.biome) this.setStyles(biome);
    this.biome = biome;
    const key = bodies.map(b => `${b.kind}:${b.x}:${b.y}:${b.radius}:${b.mu}:${b.seed}`).join('|');
    if (key === this.key && terrain === this.terrain) {
      this.bodies = bodies;
      return;
    }
    this.key = key;
    this.bodies = bodies;
    this.terrain = terrain;
    // Lines stop on real rock (a coarse mask of the terrain as it is now), so in interspace they
    // flow freely beneath and between the floating asteroids. With a floor (classic-style terrain)
    // the mask covers the whole ground band just the same.
    this.solid = terrain && bodies.length ? buildSolidMask(terrain.w, terrain.h, terrain.px, SOLID_ALPHA, SOLID_CELL) : null;
    this.cache.clear();
    this.pending = null;
    this.shown = null;
    // Round start (the intro hides it): trace the game's lines now. Classic: free the layer.
    if (bodies.length) this.shown = this.build(this.quality);
    else this.releaseLayer();
  }

  /**
   * A cached tier switches at once; an uncached one is traced in slices on the next frames
   * (draw() keeps showing the previous tier meanwhile), never synchronously here: auto quality
   * changes tiers on frames that are already slow.
   */
  setQuality(quality: Quality, reducedMotion: boolean): void {
    this.reducedMotion = reducedMotion;
    if (quality === this.quality) return;
    this.quality = quality;
    if (!this.bodies.length) return;
    const cached = this.cache.get(quality);
    if (cached) {
      this.shown = cached;
      this.pending = null;
    } else if (!this.pending || this.pending.quality !== quality) {
      const rand = this.seededRand();
      const gen = new StreamlineBuilder(this.bodies, this.solid, PARAMS[quality], 0, WORLD_H).steps(rand);
      this.pending = { quality, gen, rand, ms: 0 };
    }
  }

  /** Advances a sliced tier build by about SLICE_MS; swaps it in when done. */
  private pump(): void {
    const p = this.pending;
    if (!p) return;
    const t0 = performance.now();
    for (;;) {
      const r = p.gen.next();
      if (r.done) {
        this.pending = null;
        const built = this.finish(p.quality, r.value, p.rand, p.ms + performance.now() - t0);
        if (p.quality === this.quality) this.shown = built;
        return;
      }
      if (performance.now() - t0 > SLICE_MS) break;
    }
    p.ms += performance.now() - t0;
  }

  /** Drops the static layer and any layer being rasterised (classic games have no bodies). */
  private releaseLayer(): void {
    for (const c of [this.layer, this.next?.canvas]) if (c) { c.width = 0; c.height = 0; }
    this.layer = null;
    this.layerBuilt = null;
    this.layerRes = 0;
    this.next = null;
  }

  /**
   * World-space draw (ctx already in the world transform). `time` = real seconds; `intensity` 0..1
   * scales the overall opacity (≈0.35 ambient, 1 while a human aims; 0 draws nothing).
   */
  draw(ctx: CanvasRenderingContext2D, view: ViewInfo, time: number, intensity: number): void {
    if (!this.bodies.length) return;
    // Sliced tier builds advance even while the lines are hidden.
    if (this.pending) this.pump();
    if (intensity <= 0.003) return;
    const built = this.shown ?? (this.shown = this.build(this.quality));
    if (!built.lines.length) return;
    const k = intensity > 1 ? 1 : intensity;
    // World units per CSS pixel, so stroke widths stay crisp at any zoom.
    const ui = Math.min(3, Math.max(0.5, view.dpr / view.scale));
    const still = this.reducedMotion ? 1.15 : 1;
    const prevAlpha = ctx.globalAlpha, prevOp = ctx.globalCompositeOperation;
    ctx.globalCompositeOperation = 'lighter';
    const layer = this.staticLayer(built, view, still, time);
    if (layer) {
      ctx.globalAlpha = k;
      ctx.drawImage(layer, 0, 0, WORLD_W, WORLD_H);
    } else {
      ctx.lineCap = 'butt';
      ctx.lineJoin = 'round';
      this.strokeStatic(ctx, built, ui, k, still);
    }
    if (!this.reducedMotion) this.drawPulses(ctx, built.lines, time, Math.pow(k, 1.2), ui);
    ctx.globalAlpha = prevAlpha;
    ctx.globalCompositeOperation = prevOp;
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'miter';
  }

  /** Number of static stroke steps of a Built (glow buckets, line buckets, used fade paths). */
  private strokeSteps(built: Built): number {
    return (built.quality !== 'low' ? BUCKETS - GLOW_FROM : 0) + BUCKETS + built.fadePaths.length;
  }

  /**
   * Strokes static step i of a Built at opacity k: first the soft glow of the strong buckets (high
   * and medium), then the line buckets, then the tapered open ends. Returns false past the end.
   */
  private strokeStep(ctx: CanvasRenderingContext2D, built: Built, i: number, ui: number, k: number, still: number): boolean {
    const styles = this.lineStyles;
    const glow = built.quality !== 'low' ? BUCKETS - GLOW_FROM : 0;
    if (i < glow) {
      // Soft glow only where the pull is strong (the faint far field gains nothing from it and
      // its long strokes dominate the fill cost).
      const s = styles[GLOW_FROM + i];
      ctx.strokeStyle = s.color;
      ctx.globalAlpha = s.alpha * 0.16 * k;
      ctx.lineWidth = s.width * 3.6 * ui;
      ctx.stroke(built.paths[GLOW_FROM + i]);
      return true;
    }
    i -= glow;
    if (i < BUCKETS) {
      const s = styles[i];
      ctx.strokeStyle = s.color;
      ctx.globalAlpha = Math.min(1, s.alpha * k * still);
      ctx.lineWidth = s.width * ui;
      ctx.stroke(built.paths[i]);
      return true;
    }
    i -= BUCKETS;
    if (i >= built.fadePaths.length) return false;
    if (!built.fadeUsed[i]) return true;
    const s = styles[Math.floor(i / FADE_LEVELS)];
    ctx.strokeStyle = s.color;
    ctx.globalAlpha = Math.min(1, s.alpha * k * still) * ((i % FADE_LEVELS) + 0.5) / FADE_LEVELS;
    ctx.lineWidth = s.width * ui;
    ctx.stroke(built.fadePaths[i]);
    return true;
  }

  /** All static strokes at opacity k (direct-draw fallback where no layer canvas is available). */
  private strokeStatic(ctx: CanvasRenderingContext2D, built: Built, ui: number, k: number, still: number): void {
    for (let i = 0; this.strokeStep(ctx, built, i, ui, k, still); i++) { /* every step */ }
  }

  /** Prepares a layer canvas for rasterising at resolution res (cleared, world transform set). */
  private layerTarget(c: HTMLCanvasElement, res: number): CanvasRenderingContext2D {
    const w = Math.max(1, Math.round(WORLD_W * res)), h = Math.max(1, Math.round(WORLD_H * res));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    const g = c.getContext('2d');
    if (!g) throw new Error('no 2d context');
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    g.clearRect(0, 0, w, h);
    g.setTransform(res, 0, 0, res, 0, 0);
    g.globalCompositeOperation = 'lighter';
    g.lineCap = 'butt';
    g.lineJoin = 'round';
    return g;
  }

  /**
   * The static strokes rasterised at full intensity into a world-space canvas. Re-rasterised when
   * the lines (tier), biome styles or reduced motion change, when the on-screen scale grows well
   * past the layer's resolution, or when it stays well below it for a moment (camera pushes and
   * shakes reuse it). The first layer of a game is drawn at once; replacements are rasterised a few
   * strokes per frame into a second canvas while the old one keeps showing, then swapped.
   * Null where canvases are unavailable.
   */
  private staticLayer(built: Built, view: ViewInfo, still: number, time: number): HTMLCanvasElement | null {
    if (this.layerFailed || typeof document === 'undefined') return null;
    const want = Math.min(this.layerResMax(built), Math.max(LAYER_RES_MIN, view.scale));
    const res = Math.ceil(want * 8) / 8;
    if (want < this.layerRes / LAYER_SHRINK) {
      if (this.shrinkSince < 0) this.shrinkSince = time;
    } else this.shrinkSince = -1;
    const stale = this.layerBuilt !== built || this.layerStill !== still || !this.layer
      || want > this.layerRes * 1.3 || (this.shrinkSince >= 0 && time - this.shrinkSince >= LAYER_SETTLE_S);
    if (!stale) {
      this.next = null;
      return this.layer;
    }
    try {
      if (!this.layer) {
        const c = document.createElement('canvas');
        const g = this.layerTarget(c, res);
        this.strokeStatic(g, built, Math.min(3, Math.max(0.5, view.dpr / res)), 1, still);
        this.adopt(c, built, res, still);
        return c;
      }
      let n = this.next;
      // A replacement in progress finishes at its resolution (a zooming camera would otherwise
      // restart it every frame); a still-stale result is simply replaced again.
      if (!n || n.built !== built || n.still !== still) {
        const canvas = n?.canvas ?? document.createElement('canvas');
        n = this.next = { canvas, g: this.layerTarget(canvas, res), built, res, still, step: 0 };
      }
      // Same widths as a direct stroke at this scale: world units per CSS pixel at the layer's resolution.
      const ui = Math.min(3, Math.max(0.5, view.dpr / n.res));
      for (let s = 0; s < LAYER_STROKES_PER_FRAME; s++) {
        if (!this.strokeStep(n.g, n.built, n.step, ui, 1, n.still)) {
          const old = this.layer;
          this.adopt(n.canvas, n.built, n.res, n.still);
          this.next = null;
          if (old) { old.width = 0; old.height = 0; }
          break;
        }
        n.step++;
      }
      return this.layer;
    } catch {
      this.layerFailed = true;
      this.releaseLayer();
      return null;
    }
  }

  /** Resolution cap of the static layer for a tier (QA may override it at runtime). */
  layerResCap: number | null = null;
  private layerResMax(built: Built): number {
    return this.layerResCap ?? (built.quality === 'high' ? LAYER_RES_MAX_HIGH : LAYER_RES_MAX);
  }

  private adopt(c: HTMLCanvasElement, built: Built, res: number, still: number): void {
    const g = c.getContext('2d');
    if (g) { g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; }
    this.layer = c;
    this.layerBuilt = built;
    this.layerRes = res;
    this.layerStill = still;
    this.shrinkSince = -1;
  }

  /** The game's line seed (same lines for every rebuild of a tier). */
  private seededRand(): () => number {
    let seed = 0x9e3779b9;
    for (const b of this.bodies) seed = Math.imul(seed ^ b.seed, 0x85ebca6b) + b.id;
    return mulberry(seed);
  }

  /** Synchronous build of a tier (round start, or a first draw without lines). */
  private build(quality: Quality): Built {
    const t0 = performance.now();
    const rand = this.seededRand();
    const raw = new StreamlineBuilder(this.bodies, this.solid, PARAMS[quality], 0, WORLD_H).build(rand);
    return this.finish(quality, raw, rand, performance.now() - t0);
  }

  /** Turns traced lines into drawable lines and bucketed paths, and caches the tier. */
  private finish(quality: Quality, raw: RawLine[], rand: () => number, traceMs: number): Built {
    const t0 = performance.now();
    const lines = prepareLines(raw, this.bodies, PARAMS[quality].swirl, rand);
    const paths: Path2D[] = [], fadePaths: Path2D[] = [], fadeUsed: boolean[] = [];
    for (let b = 0; b < BUCKETS; b++) paths.push(new Path2D());
    for (let i = 0; i < BUCKETS * FADE_LEVELS; i++) { fadePaths.push(new Path2D()); fadeUsed.push(false); }
    for (const ln of lines) {
      // Consecutive segments of one bucket share a subpath; a bucket change starts a new one at
      // the shared point (butt caps, so nothing double-adds in 'lighter'). Segments on a tapered
      // open end go to the fade path of their bucket and opacity level instead.
      let cur = -1;
      for (let i = 1; i < ln.n; i++) {
        const w = (ln.w[i - 1] + ln.w[i]) * 0.5;
        const b = Math.min(BUCKETS - 1, Math.floor(w * BUCKETS));
        const fa = (ln.fade[i - 1] + ln.fade[i]) * 0.5;
        const slot = fa >= 0.97 ? b : BUCKETS + b * FADE_LEVELS + Math.min(FADE_LEVELS - 1, Math.floor(fa * FADE_LEVELS));
        // The outermost few px of a taper are practically invisible: leave them out.
        if (slot >= BUCKETS && fa < 0.06) { cur = -1; continue; }
        const p = slot < BUCKETS ? paths[slot] : fadePaths[slot - BUCKETS];
        if (slot >= BUCKETS) fadeUsed[slot - BUCKETS] = true;
        if (slot !== cur) {
          p.moveTo(ln.xy[(i - 1) * 2], ln.xy[(i - 1) * 2 + 1]);
          cur = slot;
        }
        p.lineTo(ln.xy[i * 2], ln.xy[i * 2 + 1]);
      }
    }
    const built: Built = { quality, lines, paths, fadePaths, fadeUsed, buildMs: traceMs + performance.now() - t0 };
    this.cache.set(quality, built);
    return built;
  }

  private setStyles(biome: BiomeId): void {
    this.layerBuilt = null;
    this.atlas = null;
    const rgb = hexToRgb(BIOMES[biome].palette.accent);
    this.lineStyles = [];
    for (let b = 0; b < BUCKETS; b++) this.lineStyles.push(bucketStyle(rgb, b, BUCKETS));
    this.pulseStyles = [];
    this.headStyles = [];
    for (let g = 0; g < GROUPS; g++) {
      const s = bucketStyle(rgb, (g + 0.5) * (BUCKETS / GROUPS) - 0.5, BUCKETS);
      this.pulseStyles.push({ color: s.color, width: s.width * 1.1, alpha: Math.min(1, 0.1 + s.alpha * 0.8) });
      const h = bucketStyle(rgb, Math.min(BUCKETS - 0.5, (g + 1.5) * (BUCKETS / GROUPS)), BUCKETS);
      this.headStyles.push({ color: h.color, width: s.width * 1.45 + 0.2, alpha: Math.min(1, 0.2 + s.alpha * 0.9) });
    }
  }

  /**
   * Bakes the pulse streak sprites (one atlas row per brightness group): additive light along a
   * capsule, a dim tapering trail (tail at u = 0) rising into a hot, whiter head that ends in a
   * soft round tip at u = 1. Rows are padded so bilinear sampling never bleeds between them.
   */
  private bakeAtlas(): HTMLCanvasElement | null {
    if (this.atlas) return this.atlas;
    if (this.atlasFailed || typeof document === 'undefined') return null;
    try {
      const c = document.createElement('canvas');
      c.width = SPRITE_W;
      c.height = ATLAS_ROW * GROUPS;
      const g = c.getContext('2d');
      if (!g) throw new Error('no 2d context');
      const img = g.createImageData(SPRITE_W, ATLAS_ROW * GROUPS), d = img.data;
      for (let gi = 0; gi < GROUPS; gi++) {
        const s = this.pulseStyles[gi], h = this.headStyles[gi];
        const sc = parseRgb(s.color), hc = parseRgb(h.color);
        // Vertical profiles in head widths (the sprite spans SPRITE_SPAN head widths): Gaussians
        // whose full width at half maximum equals each stroke's width (same light as a stroke).
        const tr = s.width / h.width;
        for (let y = 0; y < SPRITE_H; y++) {
          const v = ((y + 0.5) / SPRITE_H - 0.5) * SPRITE_SPAN;
          const gt = Math.exp(-2.7726 * (v / tr) ** 2), gh = Math.exp(-2.7726 * v * v);
          for (let x = 0; x < SPRITE_W; x++) {
            const u = (x + 0.5) / SPRITE_W;
            const tip = smooth01((1 - u) / 0.07);
            const trail = s.alpha * Math.pow(u, 1.4) * tip * gt;
            const head = h.alpha * smooth01((u - 0.55) / 0.33) * tip * gh;
            const r = sc[0] * trail + hc[0] * head, gg = sc[1] * trail + hc[1] * head, bb = sc[2] * trail + hc[2] * head;
            const m = Math.max(r, gg, bb);
            const o = ((gi * ATLAS_ROW + ATLAS_PAD + y) * SPRITE_W + x) * 4;
            if (m < 0.5) continue;
            const al = Math.min(1, m / 255);
            d[o] = Math.min(255, r / al); d[o + 1] = Math.min(255, gg / al); d[o + 2] = Math.min(255, bb / al);
            d[o + 3] = Math.round(al * 255);
          }
        }
      }
      g.putImageData(img, 0, 0);
      this.atlas = c;
      return c;
    } catch {
      this.atlasFailed = true;
      return null;
    }
  }

  /**
   * Stamps one streak sprite (source columns u0..u1 of row gi) from (x0, y0) to (x1, y1), hw world
   * units tall, composed onto the world matrix m.
   */
  private stamp(ctx: CanvasRenderingContext2D, atlas: HTMLCanvasElement, m: Float64Array, gi: number,
    u0: number, u1: number, x0: number, y0: number, x1: number, y1: number, hw: number): void {
    const dx = x1 - x0, dy = y1 - y0, len = Math.sqrt(dx * dx + dy * dy);
    if (len < 0.25) return;
    const px = (-dy / len) * hw, py = (dx / len) * hw;
    const ox = x0 - px * 0.5, oy = y0 - py * 0.5;
    ctx.setTransform(
      m[0] * dx + m[2] * dy, m[1] * dx + m[3] * dy,
      m[0] * px + m[2] * py, m[1] * px + m[3] * py,
      m[0] * ox + m[2] * oy + m[4], m[1] * ox + m[3] * oy + m[5]);
    const sx = u0 * SPRITE_W;
    ctx.drawImage(atlas, sx, gi * ATLAS_ROW + ATLAS_PAD, (u1 - u0) * SPRITE_W, SPRITE_H, 0, 0, 1, 1);
  }

  private drawPulses(ctx: CanvasRenderingContext2D, lines: readonly FlowLine[], time: number, k: number, ui: number): void {
    const atlas = this.bakeAtlas();
    if (!atlas || k <= 0.003) return;
    const t = ctx.getTransform(), m = this.mat;
    m[0] = t.a; m[1] = t.b; m[2] = t.c; m[3] = t.d; m[4] = t.e; m[5] = t.f;
    const pt = this.pts;
    // Medium and low show every other line's pulses (the static lines still show the whole field).
    const every = this.quality === 'high' ? 1 : 2;
    let drawn = 0;
    for (let li = 0; li < lines.length && drawn < MAX_PULSES; li += every) {
      const ln = lines[li];
      if (ln.period <= 0) continue;
      const end = ln.tau[ln.n - 1];
      let tt = (time + ln.phase) % ln.period;
      for (; tt - PULSE_LEN < end && drawn < MAX_PULSES; tt += ln.period) {
        const head = tt < end ? tt : end;
        const tail = tt - PULSE_LEN > 0 ? tt - PULSE_LEN : 0;
        if (head - tail < 0.02) continue;
        // A pulse sinking into its body dims (drops a group) and loses its hot head instead of
        // leaving a bright stub.
        const sink = tt > end ? (tt - end) / PULSE_LEN : 0;
        const hi = ln.indexAt(head);
        const w = ln.w[hi] * (1 - sink);
        if (w < PULSE_MIN_W) continue;
        const gi = Math.min(GROUPS - 1, Math.floor(w * GROUPS));
        const u1 = sink > 0 ? 0.6 : 1;
        const hw = this.headStyles[gi].width * ui * SPRITE_SPAN;
        // Pulses emerge from the soft open start of their line rather than popping in.
        ctx.globalAlpha = Math.min(1, k * ln.fade[hi]);
        ln.pointAt(tail, pt, 0);
        ln.pointAt((tail + head) * 0.5, pt, 2);
        ln.pointAt(head, pt, 4);
        // A curved span (swirl near a black hole, a bend past a planet) gets two stamps.
        const cx = (pt[0] + pt[4]) * 0.5 - pt[2], cy = (pt[1] + pt[5]) * 0.5 - pt[3];
        if (cx * cx + cy * cy > hw * hw * 0.04) {
          this.stamp(ctx, atlas, m, gi, 0, u1 * 0.5, pt[0], pt[1], pt[2], pt[3], hw);
          this.stamp(ctx, atlas, m, gi, u1 * 0.5, u1, pt[2], pt[3], pt[4], pt[5], hw);
        } else {
          this.stamp(ctx, atlas, m, gi, 0, u1, pt[0], pt[1], pt[4], pt[5], hw);
        }
        drawn++;
      }
    }
    ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
  }
}
