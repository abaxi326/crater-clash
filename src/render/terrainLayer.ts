/**
 * Terrain presentation: keeps an offscreen copy of the destructible bitmap in sync via dirty
 * rects, builds a lit composite (rim light, soft edge occlusion, top-down falloff) whenever the
 * terrain changes, and adds per-frame emissive layers masked to the ground: cooling crater rims
 * and dynamic lights from the FX system.
 */
import type { BiomeDef } from '../core/biomes.ts';
import { hexToRgb, mixHex, rgba, shadeHex } from '../core/color.ts';
import { SOLID_ALPHA, WORLD_H, WORLD_W } from '../core/constants.ts';
import type { ExplosionKind } from '../core/weapons.ts';
import type { LightSource, ViewInfo } from '../contracts.ts';
import type { Terrain } from '../sim/terrain.ts';
import { CaveWall } from './core/caveWall.ts';

const W = WORLD_W, H = WORLD_H;
/** Resolution divisor of the emissive (glow/light) layer. */
const GLOW_DIV = 2;
const MAX_GLOWS = 24;
const GLOW_LIFE = 4.2;
/** Fraction of a glow sprite's radius that lies inside the crater edge. */
const GLOW_INNER = 0.62;
/** Glow sprite radius fraction inside which the sprite is transparent (annulus hole). */
const GLOW_HOLE = 0.4;
/** Cooling speed-up while the crater centre is solid (buried blast or refilled crater): ~1.2-1.4 s. */
const BURIED_COOL = 3.5;
/** Horizontal probe (px) of the steep-wall rim cull; the vertical probe is twice this (slope 2:1). */
const RIM_STEP_X = 3;
/** Width of the mirrored letterbox continuation on each side. */
const EDGE_EXT = 1200;
/**
 * Floating rock (interspace) depth shading: each solid run of a column darkens with depth below
 * its lit top (SHADE_TOP px stay clear, SHADE_MAX at SHADE_SPAN px down) and toward its keel
 * (within KEEL_SPAN px of the underside). Both terms depend only on local distances to the
 * surfaces, so neighbouring columns of different thickness shade continuously (no banding).
 */
const SHADE_TOP = 8;
const SHADE_SPAN = 120;
const SHADE_MAX = 0.6;
const KEEL_SPAN = 34;
const KEEL_MAX = 0.42;
/** Strength of the accent rim light on rock undersides (glow of the nebula/galaxy behind). */
const UNDER_RIM = 0.5;
/** Solid runs per column remembered from the untouched terrain (depth reference of the shading). */
const ORIG_RUNS = 6;
/** Strength of the soft light on rock edges around cave hollows. */
const CAVE_RIM = 0.32;

/** Emissive ground glow styles: a cooling crater rim, corroding acid, a basalt cone's inner fire. */
const G_CRATER = 0, G_ACID = 1, G_BASALT = 2;
export type SpecialGlow = 'acid' | 'basalt';
/** Sprite radius of filled glows (acid, basalt) relative to the requested radius. */
const FILL_REACH = 1.7;

interface CraterGlow {
  active: boolean;
  style: number;
  x: number;
  y: number;
  r: number;
  age: number;
  life: number;
  power: number;
}

export function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  return c;
}

export function ctx2d(c: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  return ctx;
}

/** Radial glow sprite: colour stops given as [offset, r, g, b, a]. */
function radialSprite(size: number, stops: readonly (readonly [number, number, number, number, number])[]): HTMLCanvasElement {
  const c = makeCanvas(size, size);
  const g = ctx2d(c);
  const h = size / 2;
  const grad = g.createRadialGradient(h, h, 0, h, h, h);
  for (const [o, r, gg, b, a] of stops) grad.addColorStop(o, `rgba(${r},${gg},${b},${a})`);
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}

export class TerrainLayer {
  /** Raw terrain pixels. */
  readonly base = makeCanvas(W, H);
  /** Lit composite drawn every frame. */
  readonly lit = makeCanvas(W, H);
  private readonly baseCtx = ctx2d(this.base);
  private readonly litCtx = ctx2d(this.lit);
  private readonly tmp = makeCanvas(W, H);
  private readonly tmpCtx = ctx2d(this.tmp);
  private readonly ao4 = makeCanvas(W / 4, H / 4);
  private readonly ao4Ctx = ctx2d(this.ao4);
  private readonly ao10 = makeCanvas(W / 10, H / 10);
  private readonly ao10Ctx = ctx2d(this.ao10);
  private readonly mask = makeCanvas(W / GLOW_DIV, H / GLOW_DIV);
  private readonly maskCtx = ctx2d(this.mask);
  private readonly glow = makeCanvas(W / GLOW_DIV, H / GLOW_DIV);
  private readonly glowCtx = ctx2d(this.glow);
  private readonly img: ImageData;
  private readonly u32: Uint32Array;

  private terrain: Terrain | null = null;
  private litVersion = -1;
  private sinceRebuild = 1;
  private biome: BiomeDef | null = null;
  private falloff: CanvasGradient | null = null;
  private bedrockFill = '#1a1412';
  private rimColor = '#ffffff';
  private aoColor = '#000000';
  private lowQuality = false;
  private readonly edgeL = makeCanvas(EDGE_EXT, H);
  private readonly edgeR = makeCanvas(EDGE_EXT, H);
  private edgesWanted = false;
  private edgeVersion = -2;
  private below: CanvasGradient | null = null;
  /** Interspace terrain (no floor): floating-rock shading, no letterbox ground continuation. */
  private floating = false;
  private shadeImg: ImageData | null = null;
  private shadeU32: Uint32Array | null = null;
  private shadeCanvas: HTMLCanvasElement | null = null;
  /** Column range whose depth shading is stale (x0 > x1 = clean). */
  private shadeX0 = W;
  private shadeX1 = -1;
  /** Packed RGB (little-endian ABGR without alpha) of the underside shade and the rim accent. */
  private shadeRGB = 0;
  /**
   * Per column, the [top, bottom) of up to ORIG_RUNS solid runs of the terrain as it was at reset.
   * Depth shading measures from the ORIGINAL top of the rock a run belongs to, so a crater only
   * removes pixels and never resets the darkening ramp below it (no lighter column under craters).
   */
  private readonly origRuns = new Int16Array(W * ORIG_RUNS * 2);
  private readonly origCount = new Uint8Array(W);
  private underRim = '#88ccff';
  private caveRim = '#ffffff';
  private readonly glowSmall = makeCanvas(W / 4, H / 4);
  private readonly glowSmallCtx = ctx2d(this.glowSmall);

  /** Classic: dark back walls behind caves and overhang hollows (created on first use). */
  private cave: CaveWall | null = null;
  private caveLive = false;
  private seed = 0;

  private readonly glows: CraterGlow[] = [];
  private readonly hotSprite: HTMLCanvasElement;
  private readonly warmSprite: HTMLCanvasElement;
  private readonly redSprite: HTMLCanvasElement;
  private readonly acidSprite: HTMLCanvasElement;
  private readonly basaltSprite: HTMLCanvasElement;
  private readonly basaltCoolSprite: HTMLCanvasElement;
  private readonly lightBase: HTMLCanvasElement;
  private readonly lightSprites = new Map<string, HTMLCanvasElement>();

  constructor() {
    this.img = new ImageData(W, H);
    this.u32 = new Uint32Array(this.img.data.buffer);
    for (let i = 0; i < MAX_GLOWS; i++) this.glows.push({ active: false, style: G_CRATER, x: 0, y: 0, r: 0, age: 0, life: 1, power: 1 });
    // Annuli: the glow lives on the crater wall. Clean craters are air inside anyway, but when the
    // blast was buried or collapsing dirt refills the hole, only a hot ring shows, never a disc.
    const k = GLOW_INNER, h = GLOW_HOLE;
    this.hotSprite = radialSprite(256, [[0, 255, 250, 225, 0], [h, 255, 250, 225, 0], [k - 0.08, 255, 248, 215, 1], [k + 0.04, 255, 196, 96, 0.95], [k + 0.16, 255, 112, 30, 0.5], [k + 0.28, 200, 40, 10, 0.16], [1, 120, 10, 0, 0]]);
    this.warmSprite = radialSprite(256, [[0, 255, 150, 50, 0], [h, 255, 150, 50, 0], [k - 0.08, 255, 150, 50, 1], [k + 0.05, 255, 102, 24, 0.8], [k + 0.18, 210, 46, 8, 0.32], [1, 120, 10, 0, 0]]);
    this.redSprite = radialSprite(256, [[0, 200, 40, 12, 0], [h, 200, 40, 12, 0], [k - 0.08, 200, 40, 12, 1], [k + 0.06, 160, 24, 8, 0.6], [k + 0.2, 90, 10, 4, 0.2], [1, 40, 0, 0, 0]]);
    this.acidSprite = radialSprite(128, [[0, 214, 255, 120, 0.95], [0.3, 160, 255, 60, 0.7], [0.62, 90, 220, 30, 0.28], [1, 40, 120, 10, 0]]);
    this.basaltSprite = radialSprite(128, [[0, 255, 196, 100, 1], [0.3, 255, 120, 36, 0.85], [0.6, 200, 50, 10, 0.36], [1, 90, 12, 0, 0]]);
    this.basaltCoolSprite = radialSprite(128, [[0, 210, 52, 14, 0.8], [0.45, 150, 26, 6, 0.4], [1, 60, 4, 0, 0]]);
    this.lightBase = radialSprite(128, [[0, 255, 255, 255, 1], [0.25, 255, 255, 255, 0.55], [0.55, 255, 255, 255, 0.18], [1, 255, 255, 255, 0]]);
    this.ao4Ctx.imageSmoothingQuality = 'high';
    this.ao10Ctx.imageSmoothingQuality = 'high';
  }

  setBiome(biome: BiomeDef): void {
    this.biome = biome;
    const p = biome.palette;
    this.rimColor = p.rim;
    this.aoColor = mixHex(p.bedrock, '#000000', 0.55);
    this.bedrockFill = shadeHex(p.bedrock, 0.82);
    const g = this.litCtx.createLinearGradient(0, 0, 0, H);
    const top = biome.terrain.base * H - biome.terrain.amplitude;
    g.addColorStop(0, rgba(p.ambientLight, 0.14));
    g.addColorStop(Math.max(0.05, top / H), rgba(p.ambientLight, 0.07));
    g.addColorStop(Math.min(0.95, (biome.terrain.base * H + 60) / H), 'rgba(0,0,0,0)');
    g.addColorStop(1, rgba(mixHex(p.bedrock, '#000000', 0.5), 0.34));
    this.falloff = g;
    this.below = null;
    // Floating rock: undersides sink toward a cool deep-space shade and catch the accent glow.
    const deep = hexToRgb(mixHex(mixHex(p.bedrock, '#000000', 0.55), p.accent, 0.08));
    this.shadeRGB = (deep[2] << 16) | (deep[1] << 8) | deep[0];
    this.underRim = mixHex(p.accent, '#ffffff', 0.18);
    this.caveRim = mixHex(p.rim, p.ambientLight, 0.5);
    this.shadeX0 = 0;
    this.shadeX1 = W - 1;
  }

  setQuality(low: boolean): void {
    this.lowQuality = low;
  }

  /** Full upload of a (new) terrain, e.g. at round start. */
  reset(terrain: Terrain, seed = 0): void {
    this.terrain = terrain;
    this.floating = !terrain.floor;
    this.seed = seed;
    this.captureOrigRuns(terrain);
    this.caveLive = false;
    if (!this.floating && this.biome) {
      if (!this.cave) this.cave = new CaveWall();
      this.caveLive = this.cave.build(terrain, this.biome, seed);
    }
    this.shadeX0 = 0;
    this.shadeX1 = W - 1;
    terrain.takeDirty();
    this.upload(0, 0, W, H);
    this.litVersion = -1;
    // A fresh terrain can share its version number with the previous one: rebuild the letterbox.
    this.edgeVersion = -2;
    for (const g of this.glows) g.active = false;
  }

  get current(): Terrain | null {
    return this.terrain;
  }

  /** Copies a terrain region (column-major) into the row-major ImageData and pushes it to the canvas. */
  private upload(x0: number, y0: number, x1: number, y1: number): void {
    const t = this.terrain;
    if (!t) return;
    x0 = Math.max(0, x0 | 0); y0 = Math.max(0, y0 | 0);
    x1 = Math.min(W, Math.ceil(x1)); y1 = Math.min(H, Math.ceil(y1));
    if (x1 <= x0 || y1 <= y0) return;
    const px = t.px, th = t.h, out = this.u32;
    for (let x = x0; x < x1; x++) {
      const base = x * th;
      for (let y = y0, o = y0 * W + x; y < y1; y++, o += W) out[o] = px[base + y];
    }
    this.baseCtx.putImageData(this.img, 0, 0, x0, y0, x1 - x0, y1 - y0);
  }

  /** Pulls dirty rects and rebuilds the lit composite when the terrain changed (≤ once per call). */
  sync(dt: number): void {
    const t = this.terrain;
    if (!t) return;
    const d = t.takeDirty();
    if (d) {
      this.upload(d.x0, d.y0, d.x1, d.y1);
      if (d.x0 < this.shadeX0) this.shadeX0 = Math.max(0, Math.floor(d.x0));
      if (d.x1 > this.shadeX1) this.shadeX1 = Math.min(W - 1, Math.ceil(d.x1));
    }
    this.sinceRebuild += dt;
    if (t.version !== this.litVersion) {
      // Low quality: rebuild lighting at most ~30 times per second while dirt collapses.
      if (this.lowQuality && this.litVersion >= 0 && this.sinceRebuild < 1 / 30) return;
      this.rebuild();
      this.litVersion = t.version;
      this.sinceRebuild = 0;
    }
  }

  /** Lit composite: AO (soft, blurred via downsampling), under-edge shadow, falloff, rim light. */
  private rebuild(): void {
    const g = this.litCtx, base = this.base;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'copy';
    g.drawImage(base, 0, 0);

    // Air silhouettes at low resolution: bilinear upscaling turns them into soft blurs for free.
    const a4 = this.ao4Ctx, a10 = this.ao10Ctx;
    a4.globalCompositeOperation = 'copy';
    a4.fillStyle = this.aoColor;
    a4.fillRect(0, 0, W / 4, H / 4);
    a4.globalCompositeOperation = 'destination-out';
    a4.drawImage(base, 0, 0, W / 4, H / 4);
    a10.globalCompositeOperation = 'copy';
    a10.drawImage(this.ao4, 0, 0, W / 10, H / 10);

    g.globalCompositeOperation = 'source-atop';
    // Broad ambient occlusion along every exposed edge.
    g.globalAlpha = 0.34;
    g.drawImage(this.ao10, 0, 0, W, H);
    // Tighter, darker shadow under overhangs and tunnel ceilings (air below → shadow cast upward).
    g.globalAlpha = 0.5;
    g.drawImage(this.ao4, 0, -5, W, H);
    if (this.floating) {
      // Each floating rock darkens from its lit top down to its keel.
      this.updateShade();
      if (this.shadeCanvas) {
        g.globalAlpha = 1;
        g.drawImage(this.shadeCanvas, 0, 0);
      }
    } else {
      if (this.falloff) {
        // Gentle top-down light falloff.
        g.globalAlpha = 1;
        g.fillStyle = this.falloff;
        g.fillRect(0, 0, W, H);
      }
      if (this.caveLive && this.cave && this.terrain && this.shadeX1 >= this.shadeX0) {
        this.cave.update(this.terrain, this.shadeX0, this.shadeX1);
        this.shadeX0 = W;
        this.shadeX1 = -1;
      }
    }

    // Rim light: terrain minus terrain shifted down = exposed top band.
    const t = this.tmpCtx;
    t.globalAlpha = 1;
    t.globalCompositeOperation = 'copy';
    t.drawImage(base, 0, 0);
    t.globalCompositeOperation = 'source-in';
    t.fillStyle = this.rimColor;
    t.fillRect(0, 0, W, H);
    t.globalCompositeOperation = 'destination-out';
    t.drawImage(base, 0, 3);
    this.cullSteepRims(t, base);
    this.dimCaveRims(t);
    g.globalCompositeOperation = 'source-atop';
    g.globalAlpha = 0.62;
    g.drawImage(this.tmp, 0, 0);
    // Bright 1-px lip on top of the band.
    t.globalCompositeOperation = 'copy';
    t.drawImage(base, 0, 0);
    t.globalCompositeOperation = 'source-in';
    t.fillRect(0, 0, W, H);
    t.globalCompositeOperation = 'destination-out';
    t.drawImage(base, 0, 1.25);
    this.cullSteepRims(t, base);
    this.dimCaveRims(t);
    g.globalCompositeOperation = 'lighter';
    g.globalAlpha = 0.42;
    g.drawImage(this.tmp, 0, 0);
    if (this.floating) this.drawUnderRim(g, base);
    else if (this.caveLive && this.cave) {
      // Lit rims: the rock band bordering each hollow (the wall image reaches one cell into the rock)
      // catches a soft light, so cave and arch outlines read crisply against the dark interiors.
      t.globalAlpha = 1;
      t.globalCompositeOperation = 'copy';
      t.imageSmoothingEnabled = true;
      t.drawImage(this.cave.canvas, 0, 0, W, H);
      t.globalCompositeOperation = 'destination-in';
      t.drawImage(base, 0, 0);
      t.globalCompositeOperation = 'source-in';
      t.fillStyle = this.caveRim;
      t.fillRect(0, 0, W, H);
      g.globalCompositeOperation = 'lighter';
      g.globalAlpha = CAVE_RIM;
      g.drawImage(this.tmp, 0, 0);
      // Cave back walls go behind the finished rock.
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'destination-over';
      g.imageSmoothingEnabled = true;
      g.drawImage(this.cave.canvas, 0, 0, W, H);
    }

    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';

    // Half-resolution coverage mask for the emissive layer.
    const m = this.maskCtx;
    m.globalCompositeOperation = 'copy';
    m.drawImage(base, 0, 0, W / GLOW_DIV, H / GLOW_DIV);
  }

  /**
   * Accent rim light along the undersides of floating rock (edges with open space below), as if
   * the nebula/galaxy glow behind lit them: a crisp 2 px band plus a soft inner bleed.
   */
  private drawUnderRim(g: CanvasRenderingContext2D, base: HTMLCanvasElement): void {
    const t = this.tmpCtx;
    t.globalAlpha = 1;
    t.globalCompositeOperation = 'copy';
    t.drawImage(base, 0, 0);
    t.globalCompositeOperation = 'source-in';
    t.fillStyle = this.underRim;
    t.fillRect(0, 0, W, H);
    t.globalCompositeOperation = 'destination-out';
    t.drawImage(base, 0, -2.5);
    // Soft bleed: the band blurred by a down/up-sample, kept inside the rock (source-atop).
    const s = this.glowSmallCtx;
    s.globalCompositeOperation = 'copy';
    s.drawImage(this.tmp, 0, 0, W / 4, H / 4);
    g.globalCompositeOperation = 'source-atop';
    g.globalAlpha = UNDER_RIM * 0.55;
    g.drawImage(this.glowSmall, 0, -3, W, H);
    g.globalCompositeOperation = 'lighter';
    g.globalAlpha = UNDER_RIM;
    g.drawImage(this.tmp, 0, 0);
  }

  /** Remembers the solid runs of every column of a freshly set terrain (see origRuns). */
  private captureOrigRuns(t: Terrain): void {
    const px = t.px, th = Math.min(t.h, H), lim = (SOLID_ALPHA << 24) >>> 0;
    const runs = this.origRuns, count = this.origCount;
    count.fill(0);
    const xn = Math.min(W, t.w);
    for (let x = 0; x < xn; x++) {
      const base = x * t.h;
      let y = 0, n = 0;
      while (y < th && n < ORIG_RUNS) {
        while (y < th && px[base + y] < lim) y++;
        if (y >= th) break;
        const top = y;
        while (y < th && px[base + y] >= lim) y++;
        const o = (x * ORIG_RUNS + n) * 2;
        runs[o] = top;
        runs[o + 1] = y;
        n++;
      }
      count[x] = n;
    }
  }

  /**
   * Depth reference of the current solid run [top, bottom) of column x: the original top of the
   * first original run it overlaps. A crater floor keeps the ramp of the rock it was cut into;
   * dirt piled above the original surface (reference below its top) stays unshaded; a run in
   * originally empty space (no overlap) measures from its own top.
   */
  private shadeRef(x: number, top: number, bottom: number): number {
    const runs = this.origRuns, n = this.origCount[x];
    for (let i = 0, o = x * ORIG_RUNS * 2; i < n; i++, o += 2) {
      if (runs[o] < bottom && runs[o + 1] > top) return runs[o];
    }
    return top;
  }

  /** Recomputes the per-column depth shading of floating rock over the stale column range. */
  private updateShade(): void {
    const t = this.terrain;
    if (!t || this.shadeX1 < this.shadeX0) return;
    if (!this.shadeImg) {
      this.shadeImg = new ImageData(W, H);
      this.shadeU32 = new Uint32Array(this.shadeImg.data.buffer);
      this.shadeCanvas = makeCanvas(W, H);
    }
    const out = this.shadeU32 as Uint32Array, px = t.px, th = Math.min(t.h, H);
    const lim = (SOLID_ALPHA << 24) >>> 0, rgb = this.shadeRGB;
    const x0 = this.shadeX0, x1 = Math.min(this.shadeX1, W - 1, t.w - 1);
    for (let x = x0; x <= x1; x++) {
      const base = x * t.h;
      let y = 0;
      while (y < th) {
        // Skip air.
        while (y < th && px[base + y] < lim) { out[y * W + x] = 0; y++; }
        if (y >= th) break;
        const top = y;
        while (y < th && px[base + y] >= lim) y++;
        const bottom = y;
        const ref = this.shadeRef(x, top, bottom);
        for (let k = top, o = top * W + x; k < bottom; k++, o += W) {
          const d = (k - ref - SHADE_TOP) / SHADE_SPAN;
          const u = d <= 0 ? 0 : d >= 1 ? 1 : d;
          let a = SHADE_MAX * u * u * (3 - 2 * u);
          const kb = 1 - (bottom - k) / KEEL_SPAN;
          // The keel term never darkens the lit top lip of a thin rock.
          if (kb > 0 && k - top > SHADE_TOP) {
            const ka = KEEL_MAX * kb * kb;
            if (ka > a) a = ka;
          }
          out[o] = a > 0.004 ? ((((a * 255) | 0) << 24) >>> 0 | rgb) : 0;
        }
      }
    }
    const c = ctx2d(this.shadeCanvas as HTMLCanvasElement);
    c.putImageData(this.shadeImg as ImageData, 0, 0, x0, 0, x1 - x0 + 1, H);
    this.shadeX0 = W;
    this.shadeX1 = -1;
  }

  /**
   * Erases rim pixels that have solid ground diagonally above them (RIM_STEP_X across, twice as
   * far up), i.e. where the surface is steeper than ~2:1. Collapsed shaft walls are column
   * staircases; without this every 1-3 px tread got its own bright lip. Gentle slopes keep their rim.
   */
  private cullSteepRims(t: CanvasRenderingContext2D, base: HTMLCanvasElement): void {
    t.globalCompositeOperation = 'destination-out';
    t.drawImage(base, RIM_STEP_X, RIM_STEP_X * 2);
    t.drawImage(base, -RIM_STEP_X, RIM_STEP_X * 2);
  }

  /**
   * Sky light barely reaches inside caves: rim pixels on floors under cover (the cave wall image,
   * nudged down onto the floor's top rows) keep only a soft glow.
   */
  private dimCaveRims(t: CanvasRenderingContext2D): void {
    if (!this.caveLive || !this.cave) return;
    t.globalCompositeOperation = 'destination-out';
    t.globalAlpha = 0.6;
    t.drawImage(this.cave.canvas, 0, 4, W, H);
    t.globalAlpha = 1;
  }

  private freeGlow(): CraterGlow {
    let slot = this.glows[0];
    for (const g of this.glows) {
      if (!g.active) return g;
      if (g.age / g.life > slot.age / slot.life) slot = g;
    }
    return slot;
  }

  /** Hot crater rim that cools over ~4 s (acid splashes fizz green instead). */
  addCraterGlow(x: number, y: number, radius: number, kind: ExplosionKind): void {
    if (kind === 'none' || kind === 'dirt' || kind === 'electric' || kind === 'void' || radius < 4) return;
    if (kind === 'acid') {
      this.addSpecialGlow(x, y, radius, 'acid');
      return;
    }
    const slot = this.freeGlow();
    slot.active = true;
    slot.style = G_CRATER;
    slot.x = x;
    slot.y = y;
    slot.r = radius;
    slot.age = 0;
    const big = kind === 'heavy' || kind === 'beam' || kind === 'fire' || kind === 'meteor';
    slot.life = kind === 'small' || kind === 'firework' ? GLOW_LIFE * 0.6 : big ? GLOW_LIFE * 1.15 : GLOW_LIFE;
    slot.power = kind === 'small' || kind === 'firework' ? 0.7 : kind === 'meteor' ? 1.25 : big ? 1.15 : 1;
  }

  /**
   * Filled emissive patch on the ground: 'acid' (green fizz where drips eat, ~2.4 s) or 'basalt'
   * (a fresh basalt cone glowing from inside, cooling over ~6 s). A new patch near an active one of
   * the same style refreshes it instead of stacking.
   */
  addSpecialGlow(x: number, y: number, radius: number, kind: SpecialGlow): void {
    if (radius < 2) return;
    const style = kind === 'acid' ? G_ACID : G_BASALT;
    for (const g of this.glows) {
      if (!g.active || g.style !== style) continue;
      const reach = Math.max(g.r, radius) * 0.6;
      if ((g.x - x) * (g.x - x) + (g.y - y) * (g.y - y) < reach * reach) {
        g.age = Math.min(g.age, g.life * 0.15);
        g.r = Math.max(g.r, radius);
        return;
      }
    }
    const slot = this.freeGlow();
    slot.active = true;
    slot.style = style;
    slot.x = x;
    slot.y = y;
    slot.r = radius;
    slot.age = 0;
    slot.life = style === G_ACID ? 2.4 : 6;
    slot.power = 1;
  }

  update(dt: number): void {
    const t = this.terrain;
    for (const g of this.glows) {
      if (!g.active) continue;
      // Buried or refilled: the rim is under dirt, so it cools fast instead of glowing for seconds.
      g.age += g.style === G_CRATER && t && t.isSolid(g.x, g.y) ? dt * BURIED_COOL : dt;
      if (g.age >= g.life) g.active = false;
    }
  }

  get activeGlows(): number {
    let n = 0;
    for (const g of this.glows) if (g.active) n++;
    return n;
  }

  private lightSprite(color: string): HTMLCanvasElement {
    let s = this.lightSprites.get(color);
    if (!s) {
      s = makeCanvas(128, 128);
      const c = ctx2d(s);
      c.drawImage(this.lightBase, 0, 0);
      c.globalCompositeOperation = 'source-in';
      c.fillStyle = color;
      c.fillRect(0, 0, 128, 128);
      if (this.lightSprites.size > 64) this.lightSprites.clear();
      this.lightSprites.set(color, s);
    }
    return s;
  }

  /**
   * World-space draw: letterbox extensions beyond the world edges, the lit terrain and the
   * emissive layer (crater rims + dynamic lights) masked to solid ground.
   */
  draw(ctx: CanvasRenderingContext2D, view: ViewInfo, lights: readonly LightSource[]): void {
    const lit = this.lit;
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    // Letterbox: the terrain continues mirrored beyond the world edges (seamless at the edge),
    // pre-shaded darker outward so the play bounds still read.
    if (!this.floating && (view.left < 0 || view.right > W)) {
      if (!this.edgesWanted || this.edgeVersion !== this.litVersion) {
        this.edgesWanted = true;
        this.buildEdges();
      }
      if (view.left < 0) {
        const ext = Math.min(EDGE_EXT, Math.ceil(-view.left) + 2);
        ctx.drawImage(this.edgeL, EDGE_EXT - ext, 0, ext, H, -ext, 0, ext, H);
      }
      if (view.right > W) {
        const ext = Math.min(EDGE_EXT, Math.ceil(view.right - W) + 2);
        ctx.drawImage(this.edgeR, 0, 0, ext, H, W, 0, ext, H);
      }
    }
    if (!this.floating && view.bottom > H) {
      if (!this.below) {
        const g = ctx.createLinearGradient(0, H, 0, H + 700);
        g.addColorStop(0, this.bedrockFill);
        g.addColorStop(1, shadeHex(this.bedrockFill, 0.45));
        this.below = g;
      }
      ctx.fillStyle = this.below;
      ctx.fillRect(Math.min(0, view.left) - 2, H - 1, Math.max(W, view.right) - Math.min(0, view.left) + 4, view.bottom - H + 3);
    }
    ctx.drawImage(lit, 0, 0);
    this.drawEmissive(ctx, view, lights);
  }

  /** Mirrored, outward-darkened copies of the terrain for letterbox areas beside the world. */
  private buildEdges(): void {
    const lit = this.lit;
    for (const left of [true, false]) {
      const c = left ? this.edgeL : this.edgeR;
      const g = ctx2d(c);
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
      g.clearRect(0, 0, EDGE_EXT, H);
      if (left) {
        g.setTransform(-1, 0, 0, 1, EDGE_EXT, 0);
        g.drawImage(lit, 0, 0, EDGE_EXT, H, 0, 0, EDGE_EXT, H);
      } else {
        g.setTransform(-1, 0, 0, 1, EDGE_EXT, 0);
        g.drawImage(lit, W - EDGE_EXT, 0, EDGE_EXT, H, 0, 0, EDGE_EXT, H);
      }
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalCompositeOperation = 'source-atop';
      const grad = g.createLinearGradient(left ? EDGE_EXT : 0, 0, left ? 0 : EDGE_EXT, 0);
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(0.35, 'rgba(0,0,0,0.3)');
      grad.addColorStop(1, 'rgba(0,0,0,0.55)');
      g.fillStyle = grad;
      g.fillRect(0, 0, EDGE_EXT, H);
      g.globalCompositeOperation = 'source-over';
    }
    this.edgeVersion = this.litVersion;
  }

  private drawEmissive(ctx: CanvasRenderingContext2D, view: ViewInfo, lights: readonly LightSource[]): void {
    // Union bounds of everything emissive, clipped to the view and the world.
    let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
    for (const g of this.glows) {
      if (!g.active) continue;
      const s = g.style === G_CRATER ? g.r / GLOW_INNER : g.r * FILL_REACH;
      if (g.x - s < bx0) bx0 = g.x - s;
      if (g.y - s < by0) by0 = g.y - s;
      if (g.x + s > bx1) bx1 = g.x + s;
      if (g.y + s > by1) by1 = g.y + s;
    }
    for (let i = 0; i < lights.length; i++) {
      const l = lights[i];
      if (l.intensity <= 0.02 || l.radius <= 1) continue;
      if (l.x - l.radius < bx0) bx0 = l.x - l.radius;
      if (l.y - l.radius < by0) by0 = l.y - l.radius;
      if (l.x + l.radius > bx1) bx1 = l.x + l.radius;
      if (l.y + l.radius > by1) by1 = l.y + l.radius;
    }
    const D = GLOW_DIV;
    bx0 = Math.max(bx0, view.left, 0); by0 = Math.max(by0, view.top, 0);
    bx1 = Math.min(bx1, view.right, W); by1 = Math.min(by1, view.bottom, H);
    // Snap to the glow canvas grid.
    bx0 = Math.floor(bx0 / D) * D; by0 = Math.floor(by0 / D) * D;
    bx1 = Math.ceil(bx1 / D) * D; by1 = Math.ceil(by1 / D) * D;
    if (bx1 <= bx0 || by1 <= by0) return;
    const bw = bx1 - bx0, bh = by1 - by0;

    const g = this.glowCtx;
    g.setTransform(1 / D, 0, 0, 1 / D, 0, 0);
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    g.clearRect(bx0, by0, bw, bh);
    g.globalCompositeOperation = 'lighter';
    for (const c of this.glows) {
      if (!c.active) continue;
      const t = c.age / c.life;
      if (c.style !== G_CRATER) {
        const s = c.r * FILL_REACH;
        const flick = 0.85 + 0.15 * Math.sin(view.time * (c.style === G_ACID ? 23 : 9) + c.x * 0.7);
        if (c.style === G_ACID) {
          g.globalAlpha = Math.min(1, smooth(0, 0.06, t) * (1 - smooth(0.45, 1, t)) * flick * 0.9);
          g.drawImage(this.acidSprite, c.x - s, c.y - s, s * 2, s * 2);
        } else {
          // Inner fire while it erupts, then a slow cool through deep red.
          const fire = smooth(0, 0.05, t) * (1 - smooth(0.35, 0.75, t)) * flick;
          const red = smooth(0.25, 0.5, t) * (1 - smooth(0.7, 1, t));
          if (fire > 0.01) { g.globalAlpha = Math.min(1, fire); g.drawImage(this.basaltSprite, c.x - s, c.y - s, s * 2, s * 2); }
          if (red > 0.01) { g.globalAlpha = Math.min(1, red * 0.8); g.drawImage(this.basaltCoolSprite, c.x - s, c.y - s, s * 2, s * 2); }
        }
        continue;
      }
      const s = c.r / GLOW_INNER;
      // White-hot → orange → deep red → gone.
      const hot = (1 - smooth(0, 0.2, t)) * c.power;
      const warm = smooth(0, 0.1, t) * (1 - smooth(0.22, 0.55, t)) * c.power;
      const red = smooth(0.12, 0.38, t) * (1 - smooth(0.5, 1, t)) * c.power;
      const flare = 1 + 0.12 * (1 - smooth(0, 0.08, t));
      const ss = s * flare;
      if (hot > 0.01) { g.globalAlpha = Math.min(1, hot); g.drawImage(this.hotSprite, c.x - ss, c.y - ss, ss * 2, ss * 2); }
      if (warm > 0.01) { g.globalAlpha = Math.min(1, warm); g.drawImage(this.warmSprite, c.x - s, c.y - s, s * 2, s * 2); }
      if (red > 0.01) { g.globalAlpha = Math.min(1, red); g.drawImage(this.redSprite, c.x - s, c.y - s, s * 2, s * 2); }
    }
    for (let i = 0; i < lights.length; i++) {
      const l = lights[i];
      if (l.intensity <= 0.02 || l.radius <= 1) continue;
      g.globalAlpha = Math.min(1, l.intensity * 0.55);
      g.drawImage(this.lightSprite(l.color), l.x - l.radius, l.y - l.radius, l.radius * 2, l.radius * 2);
    }
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'destination-in';
    g.drawImage(this.mask, bx0 / D, by0 / D, bw / D, bh / D, bx0, by0, bw, bh);
    g.globalCompositeOperation = 'source-over';

    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(this.glow, bx0 / D, by0 / D, bw / D, bh / D, bx0, by0, bw, bh);
    ctx.globalCompositeOperation = 'source-over';
  }

  /** Bedrock colour for letterbox areas below the world. */
  get bedrock(): string {
    return this.bedrockFill;
  }

  get rim(): string {
    return this.rimColor;
  }

  get palette(): BiomeDef | null {
    return this.biome;
  }
}

function smooth(e0: number, e1: number, x: number): number {
  const t = x <= e0 ? 0 : x >= e1 ? 1 : (x - e0) / (e1 - e0);
  return t * t * (3 - 2 * t);
}
