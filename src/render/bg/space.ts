/**
 * Deep-space sky for the Gravity Well biomes (Nebula Drift, Galactic Core): a procedurally shaded
 * nebula / galactic-core image with separate dust lanes (parallax against the glow), three star depths
 * with slow drift and twinkle, a distant spiral galaxy, bright foreground stars with diffraction spikes,
 * and occasional comets and shooting stars. Everything heavy is baked in buildSpace(); the per-frame
 * cost is a handful of drawImage calls.
 */
import type { ViewInfo } from '../../contracts.ts';
import type { BiomeDef } from '../../core/biomes.ts';
import { hexToRgb, mixHex, rgba, type RGB } from '../../core/color.ts';
import { TAU, clamp } from '../../core/math.ts';
import { fbm2D, makeNoise2D } from '../../core/rng.ts';
import { ctx2d, glowSprite, makeCanvas, mulberry, project, type Proj } from './util.ts';

/** Layer-space rectangle covered by the nebula / core image (outside it the sky strip shows). */
const NX0 = -760, NY0 = -700, NW = 3440, NH = 1700;
const NEB_DEPTH = 0.025;
const DUST_DEPTH = 0.04;
const GALAXY_DEPTH = 0.018;
const BRIGHT_DEPTH = 0.06;
/** Star layers: depth, tile width, vertical span, drift (layer units / s). */
const STAR_LAYERS = [
  { depth: 0.012, tile: 2200, y0: -900, h: 1900, drift: 0 },
  { depth: 0.035, tile: 2600, y0: -900, h: 1900, drift: 1.1 },
] as const;
const NEAR_DEPTH = 0.07;
const NEAR_TILE = 2800;
const NEAR_DRIFT = 2.4;
const TWINKLES = 70;
const NEAR_STATIC = 140;

export interface StarLayer {
  canvas: HTMLCanvasElement;
  depth: number;
  tile: number;
  y0: number;
  h: number;
  drift: number;
}

export interface BrightStar { x: number; y: number; size: number; phase: number; sprite: number }

export interface SpaceAssets {
  stars: StarLayer[];
  /** Emission (additive) and dust (normal blend) images over the NX0/NY0/NW/NH rectangle. */
  glow: HTMLCanvasElement;
  dust: HTMLCanvasElement;
  galaxy: { canvas: HTMLCanvasElement; x: number; y: number; w: number; h: number; alpha: number } | null;
  bright: BrightStar[];
  spikes: HTMLCanvasElement[];
  /** Near-layer stars (layer space at NEAR_DEPTH): static dots then twinklers. */
  nearX: Float32Array;
  nearY: Float32Array;
  nearS: Float32Array;
  nearPh: Float32Array;
  nearSp: Float32Array;
  dot: HTMLCanvasElement;
  glint: HTMLCanvasElement;
  comet: HTMLCanvasElement;
  streak: HTMLCanvasElement;
  /** Comet / shooting star tint. */
  tint: string;
}

/** Per-pixel shading result: emission rgb (0..1+) and dust opacity (0..1). */
interface Shade { r: number; g: number; b: number; dust: number; stars: number }

type Shader = (x: number, y: number, out: Shade) => void;

const lerp3 = (a: RGB, b: RGB, t: number, out: number[]): void => {
  out[0] = a[0] + (b[0] - a[0]) * t;
  out[1] = a[1] + (b[1] - a[1]) * t;
  out[2] = a[2] + (b[2] - a[2]) * t;
};

const smooth = (e0: number, e1: number, x: number): number => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Nebula Drift: violet / magenta gas with a teal lobe, domain-warped filaments, soft dark dust lanes. */
function nebulaShader(b: BiomeDef, seed: number): Shader {
  const n1 = makeNoise2D(seed + 11), n2 = makeNoise2D(seed + 23), n3 = makeNoise2D(seed + 37), n4 = makeNoise2D(seed + 51);
  const violet = hexToRgb('#7440ff'), magenta = hexToRgb('#e04aa8'), teal = hexToRgb('#2ee6e0'), ice = hexToRgb('#c8f6ff');
  const tmp = [0, 0, 0];
  return (x, y, o) => {
    const f = 1 / 640;
    const qx = fbm2D(n1, x * f, y * f, 2), qy = fbm2D(n2, x * f + 5.2, y * f + 1.3, 2);
    const wx = x * f * 1.7 + qx * 2, wy = y * f * 1.7 + qy * 2;
    const d0 = fbm2D(n3, wx, wy, 4, 2.05, 0.55) * 0.7 + fbm2D(n4, x / 330 + 7, y / 330, 3) * 0.45;
    const edge = smooth(-700, -320, x) * smooth(2620, 2240, x) * smooth(-650, -300, y) * smooth(930, 600, y);
    // Main river of violet gas sweeping down from the upper right; a teal lobe low on the left.
    const spine = y - (40 + (x - 960) * -0.26 + 120 * Math.sin(x / 560 + 0.6));
    const lobeA = Math.exp(-(spine * spine) / (2 * 330 * 330)) * smooth(-300, 400, x);
    const tx = (x - 330) / 560, ty = (y - 120) / 340;
    const lobeB = Math.exp(-(tx * tx + ty * ty) * 1.4) * 1.5;
    const cloud = smooth(-0.3, 0.45, d0);
    const dA = (cloud ** 1.4 * 0.88 + 0.12) * lobeA * edge;
    const dB = (0.3 + 0.7 * smooth(-0.3, 0.5, fbm2D(n1, wx * 0.8 + 3, wy * 0.8 - 6, 3)) ** 1.5) * lobeB * edge;
    const hue = smooth(-0.35, 0.35, fbm2D(n4, x / 800, y / 800, 2));
    lerp3(violet, magenta, hue, tmp);
    const hot = smooth(0.62, 1, cloud) * (lobeA + lobeB * 0.8) * edge;
    o.r = (tmp[0] / 255) * dA * 1.05 + (teal[0] / 255) * dB * 0.85 + (ice[0] / 255) * hot * 0.38;
    o.g = (tmp[1] / 255) * dA * 1.05 + (teal[1] / 255) * dB * 0.85 + (ice[1] / 255) * hot * 0.38;
    o.b = (tmp[2] / 255) * dA * 1.05 + (teal[2] / 255) * dB * 0.85 + (ice[2] / 255) * hot * 0.38;
    // Soft dust lanes: a band crossing the gas plus mottled darkness inside the clouds.
    const lane = y - (230 + (x - 960) * 0.1 + 80 * Math.sin(x / 400 + 2));
    const laneMask = Math.exp(-(lane * lane) / (2 * 150 * 150));
    const mott = smooth(0, 0.55, fbm2D(n2, wx * 0.9 + 9, wy * 0.9, 3));
    const ridge = 1 - Math.abs(fbm2D(n1, wx * 1.2 - 4, wy * 1.2, 3));
    o.dust = clamp((laneMask * mott * 0.62 + ridge ** 5 * 0.22 * (lobeA + lobeB)) * edge, 0, 0.75);
    o.stars = 0.6 + (dA + dB) * 1.2;
  };
}

/** Galactic Core: a tilted band of warm light with a golden bulge, split by a dark central dust lane. */
function galaxyShader(b: BiomeDef, seed: number): Shader {
  const n1 = makeNoise2D(seed + 13), n2 = makeNoise2D(seed + 29), n3 = makeNoise2D(seed + 41);
  const cx = 1240, cy = 300, ang = -0.17, ca = Math.cos(ang), sa = Math.sin(ang);
  const coreC = hexToRgb('#ffd08a'), gold = hexToRgb('#ff9433'), rose = hexToRgb('#d43f78'), plum = hexToRgb(mixHex(b.palette.sky[2], '#6a2080', 0.5));
  const tmp = [0, 0, 0];
  return (x, y, o) => {
    const dx = x - cx, dy = y - cy;
    const u = dx * ca + dy * sa, v = -dx * sa + dy * ca;
    const f = 1 / 330;
    const qx = fbm2D(n1, x * f, y * f, 2), qy = fbm2D(n2, x * f + 3.1, y * f - 2.2, 2);
    const clump = smooth(-0.4, 0.5, fbm2D(n3, x * f * 1.8 + qx * 1.3, y * f * 1.8 + qy * 1.3, 4, 2.05, 0.55));
    const bulge = Math.exp(-((u * u) / (2 * 330 * 330) + (v * v) / (2 * 165 * 165)));
    const disk = Math.exp(-Math.abs(v) / (80 + Math.abs(u) * 0.04)) * Math.exp(-Math.abs(u) / 4200);
    const halo = Math.exp(-((u * u) / (2 * 1500 * 1500) + (v * v) / (2 * 620 * 620)));
    const edge = smooth(-740, -320, x) * smooth(2660, 2260, x) * smooth(-680, -320, y) * smooth(960, 660, y);
    const bright = (bulge * 0.7 + disk * (0.2 + 0.7 * clump ** 1.4) + halo * 0.12) * edge;
    const heat = clamp(bulge * 1.25 + disk * 0.22, 0, 1);
    if (heat > 0.55) lerp3(gold, coreC, smooth(0.55, 1, heat), tmp);
    else if (heat > 0.18) lerp3(rose, gold, smooth(0.18, 0.55, heat), tmp);
    else lerp3(plum, rose, smooth(0, 0.18, heat), tmp);
    o.r = (tmp[0] / 255) * bright * 0.64;
    o.g = (tmp[1] / 255) * bright * 0.64;
    o.b = (tmp[2] / 255) * bright * 0.64;
    // Dust: a wavy central lane (strongest across the bulge) plus mottled patches over the disk.
    const v0 = 8 + 18 * fbm2D(n1, u / 380, 3.7, 3);
    const lw = 9 + 13 * smooth(-0.5, 0.5, fbm2D(n2, u / 200, 8.1, 2));
    const broken = smooth(-0.35, 0.25, fbm2D(n3, u / 300, 1.7, 2));
    const lane = Math.exp(-((v - v0) * (v - v0)) / (2 * lw * lw)) * (0.5 + 0.5 * broken) * Math.exp(-Math.abs(u) / 2400);
    const mott = smooth(0.1, 0.65, fbm2D(n3, x / 190 + qx, y / 190 + qy, 3));
    o.dust = clamp((lane * 0.8 + mott * smooth(0.08, 0.5, disk) * (1 - bulge * 0.75) * 0.4) * edge, 0, 0.8);
    o.stars = 0.45 + disk * 2.6 + bulge * 1.6;
  };
}

interface Baked { glow: HTMLCanvasElement; dust: HTMLCanvasElement; density: Float32Array; dw: number; dh: number }

/** Runs the shader over the nebula rectangle at low resolution (it is soft by nature) with dithering. */
function bake(shader: Shader, b: BiomeDef, gres: number, seed: number): Baked {
  const w = Math.max(8, Math.round(NW * gres)), h = Math.max(4, Math.round(NH * gres));
  const glow = makeCanvas(w, h), dust = makeCanvas(w, h);
  const gi = new ImageData(w, h), di = new ImageData(w, h);
  const density = new Float32Array(w * h);
  const dc = hexToRgb(b.id === 'galaxy' ? mixHex(b.palette.sky[0], '#2a0c0a', 0.5) : mixHex(b.palette.sky[0], '#000000', 0.35));
  const o: Shade = { r: 0, g: 0, b: 0, dust: 0, stars: 0 };
  const rnd = mulberry(seed ^ 0x2f6b);
  for (let j = 0; j < h; j++) {
    const y = NY0 + (j + 0.5) / gres;
    for (let i = 0; i < w; i++) {
      const x = NX0 + (i + 0.5) / gres;
      shader(x, y, o);
      const k = (j * w + i) * 4;
      const dith = (rnd() - 0.5) * 2.2;
      // Soft shoulder so the brightest cores do not clip harshly.
      gi.data[k] = clamp(255 * (o.r / (1 + o.r * 0.35)) + dith, 0, 255);
      gi.data[k + 1] = clamp(255 * (o.g / (1 + o.g * 0.35)) + dith, 0, 255);
      gi.data[k + 2] = clamp(255 * (o.b / (1 + o.b * 0.35)) + dith, 0, 255);
      gi.data[k + 3] = 255;
      di.data[k] = dc[0];
      di.data[k + 1] = dc[1];
      di.data[k + 2] = dc[2];
      di.data[k + 3] = clamp(o.dust * 255 + dith, 0, 255);
      density[j * w + i] = o.stars;
    }
  }
  // Softening pass: the raw bake is upscaled ~3-4x on screen; a small blur removes any blockiness.
  const soften = (dst: HTMLCanvasElement, img: ImageData, px: number): void => {
    const tmp = makeCanvas(w, h);
    ctx2d(tmp).putImageData(img, 0, 0);
    const g = ctx2d(dst);
    g.filter = `blur(${px}px)`;
    g.drawImage(tmp, 0, 0);
    g.filter = 'none';
  };
  soften(glow, gi, 0.8);
  soften(dust, di, 1.2);
  return { glow, dust, density, dw: w, dh: h };
}

function densityAt(bk: Baked, x: number, y: number): number {
  const i = Math.floor(((x - NX0) / NW) * bk.dw), j = Math.floor(((y - NY0) / NH) * bk.dh);
  if (i < 0 || j < 0 || i >= bk.dw || j >= bk.dh) return 0.5;
  return bk.density[j * bk.dw + i];
}

const WARM = ['255,226,190', '255,240,220', '255,255,255'];
const COOL = ['190,236,255', '220,240,255', '255,255,255'];

/** A tiling star layer; star placement follows the baked density so the band / clouds look crowded. */
function starLayer(def: typeof STAR_LAYERS[number], index: number, bk: Baked, b: BiomeDef, res: number, seed: number): StarLayer {
  const sr = clamp(res * (index === 0 ? 0.78 : 0.62), 0.16, 0.9);
  const c = makeCanvas(def.tile * sr, def.h * sr);
  const g = ctx2d(c);
  const r = mulberry(seed + index * 977);
  const warm = b.id === 'galaxy';
  const pal = warm ? WARM : COOL;
  const count = Math.round((index === 0 ? (warm ? 11000 : 9000) : warm ? 1500 : 1300) * (def.tile / 2400));
  const px = Math.max(0.7, sr);
  let lastCol = '';
  for (let n = 0; n < count; n++) {
    const x = r() * def.tile, y = def.y0 + r() * def.h;
    const d = densityAt(bk, x, y);
    if (r() * 2.4 > d) continue;
    const m = r();
    const size = (index === 0 ? (m > 0.97 ? 1.7 : m > 0.8 ? 1.25 : 0.9) : m > 0.93 ? 2.4 : m > 0.6 ? 1.7 : 1.3) * px;
    const col = r() < 0.22 ? (warm ? '255,190,150' : '200,180,255') : pal[Math.floor(r() * pal.length)];
    const a = (index === 0 ? 0.25 + r() * 0.6 : 0.45 + r() * 0.55) * clamp(1.15 - Math.max(0, y - 520) / 380, 0.25, 1);
    const xx = x * sr, yy = (y - def.y0) * sr;
    if (size > 2 * px) {
      g.globalAlpha = 1;
      const rg = g.createRadialGradient(xx, yy, 0, xx, yy, size * 1.4);
      rg.addColorStop(0, `rgba(${col},${a.toFixed(3)})`);
      rg.addColorStop(1, `rgba(${col},0)`);
      g.fillStyle = rg;
      g.fillRect(xx - size * 1.4, yy - size * 1.4, size * 2.8, size * 2.8);
      continue;
    }
    if (col !== lastCol) { g.fillStyle = `rgb(${col})`; lastCol = col; }
    g.globalAlpha = a;
    g.fillRect(xx - size * 0.5, yy - size * 0.5, size, size);
  }
  g.globalAlpha = 1;
  if (index === 0 && b.id === 'nebula') {
    // Young star clusters: tight knots of cyan-white stars with a faint shared glow.
    for (let k = 0; k < 5; k++) {
      const cx = 200 + r() * (def.tile - 400), cy = -380 + r() * 760;
      const rg = g.createRadialGradient(cx * sr, (cy - def.y0) * sr, 0, cx * sr, (cy - def.y0) * sr, 70 * sr);
      rg.addColorStop(0, 'rgba(170,235,255,0.2)');
      rg.addColorStop(1, 'rgba(160,230,255,0)');
      g.fillStyle = rg;
      g.fillRect((cx - 70) * sr, (cy - 70 - def.y0) * sr, 140 * sr, 140 * sr);
      for (let s = 0; s < 26; s++) {
        const a = r() * TAU, rr = Math.abs(r() + r() - 1) * 55;
        g.fillStyle = `rgba(${r() < 0.6 ? '200,240,255' : '255,255,255'},${(0.5 + r() * 0.5).toFixed(3)})`;
        g.beginPath();
        g.arc((cx + Math.cos(a) * rr) * sr, (cy + Math.sin(a) * rr * 0.8 - def.y0) * sr, px * (0.6 + r() * r() * 1.4), 0, TAU);
        g.fill();
      }
    }
  }
  return { canvas: c, depth: def.depth, tile: def.tile, y0: def.y0, h: def.h, drift: def.drift };
}

/** Distant two-armed spiral galaxy seen at an angle (baked tilt). */
function spiralGalaxy(b: BiomeDef, px: number, seed: number): HTMLCanvasElement {
  const size = Math.max(32, Math.round(px));
  const face = makeCanvas(size, size);
  const g = ctx2d(face);
  const h = size / 2, R = size * 0.46;
  const r = mulberry(seed);
  const armCol = b.id === 'galaxy' ? '255,200,180' : '150,190,255';
  const core = g.createRadialGradient(h, h, 0, h, h, R * 0.32);
  core.addColorStop(0, 'rgba(255,246,225,0.95)');
  core.addColorStop(0.35, 'rgba(255,220,180,0.45)');
  core.addColorStop(1, 'rgba(255,200,160,0)');
  g.globalCompositeOperation = 'lighter';
  const halo = g.createRadialGradient(h, h, 0, h, h, R);
  halo.addColorStop(0, `rgba(${armCol},0.18)`);
  halo.addColorStop(1, `rgba(${armCol},0)`);
  g.fillStyle = halo;
  g.fillRect(0, 0, size, size);
  for (let arm = 0; arm < 2; arm++) {
    for (let k = 0; k < 220; k++) {
      const t = k / 220;
      const th = t * 3.4 * Math.PI + arm * Math.PI + (r() - 0.5) * 0.35;
      const rr = R * (0.1 + 0.9 * t) * (0.92 + r() * 0.16);
      const x = h + Math.cos(th) * rr, y = h + Math.sin(th) * rr;
      const br = R * (0.03 + 0.07 * (1 - t)) * (0.6 + r() * 0.8);
      const a = (0.16 + 0.22 * (1 - t)) * (0.5 + r() * 0.5);
      const gg = g.createRadialGradient(x, y, 0, x, y, br);
      const col = r() < 0.18 ? '255,160,210' : armCol;
      gg.addColorStop(0, `rgba(${col},${a.toFixed(3)})`);
      gg.addColorStop(1, `rgba(${col},0)`);
      g.fillStyle = gg;
      g.fillRect(x - br, y - br, br * 2, br * 2);
    }
  }
  g.fillStyle = core;
  g.fillRect(0, 0, size, size);
  // Tilt: squash and rotate the face-on disc.
  const out = makeCanvas(size, size);
  const o = ctx2d(out);
  o.translate(h, h);
  o.rotate(-0.42);
  o.scale(1, 0.36);
  o.filter = `blur(${Math.max(0.4, size / 400).toFixed(2)}px)`;
  o.drawImage(face, -h, -h);
  return out;
}

/** Bright star with four diffraction spikes and a soft coloured halo. */
function spikeSprite(core: string, tint: string): HTMLCanvasElement {
  const s = 160, c = makeCanvas(s, s), g = ctx2d(c), h = s / 2;
  g.globalCompositeOperation = 'lighter';
  const halo = g.createRadialGradient(h, h, 0, h, h, h * 0.42);
  halo.addColorStop(0, rgba(core, 1));
  halo.addColorStop(0.08, rgba(core, 0.8));
  halo.addColorStop(0.25, rgba(tint, 0.25));
  halo.addColorStop(1, rgba(tint, 0));
  g.fillStyle = halo;
  g.fillRect(0, 0, s, s);
  for (const [ang, len, wd, a] of [[0, 1, 1.6, 0.9], [Math.PI / 2, 1, 1.6, 0.9], [Math.PI / 4, 0.42, 1, 0.3], [-Math.PI / 4, 0.42, 1, 0.3]] as const) {
    g.save();
    g.translate(h, h);
    g.rotate(ang);
    const lg = g.createLinearGradient(-h * len, 0, h * len, 0);
    lg.addColorStop(0, rgba(tint, 0));
    lg.addColorStop(0.42, rgba(tint, a * 0.35));
    lg.addColorStop(0.5, rgba(core, a));
    lg.addColorStop(0.58, rgba(tint, a * 0.35));
    lg.addColorStop(1, rgba(tint, 0));
    g.fillStyle = lg;
    g.beginPath();
    g.moveTo(-h * len, 0);
    g.lineTo(0, -wd);
    g.lineTo(h * len, 0);
    g.lineTo(0, wd);
    g.closePath();
    g.fill();
    g.restore();
  }
  return c;
}

/** Comet: glowing head with a long fading tail (pointing to -x in sprite space). */
function cometSprite(tint: string): HTMLCanvasElement {
  const c = makeCanvas(320, 40), g = ctx2d(c);
  g.globalCompositeOperation = 'lighter';
  const tail = g.createLinearGradient(0, 0, 300, 0);
  tail.addColorStop(0, rgba(tint, 0));
  tail.addColorStop(0.7, rgba(tint, 0.22));
  tail.addColorStop(1, rgba('#ffffff', 0.55));
  g.fillStyle = tail;
  g.beginPath();
  g.moveTo(0, 20);
  g.quadraticCurveTo(150, 6, 300, 15);
  g.lineTo(300, 25);
  g.quadraticCurveTo(150, 34, 0, 20);
  g.fill();
  const ion = g.createLinearGradient(40, 0, 300, 0);
  ion.addColorStop(0, 'rgba(140,200,255,0)');
  ion.addColorStop(1, 'rgba(170,220,255,0.6)');
  g.fillStyle = ion;
  g.fillRect(40, 19.2, 260, 1.6);
  const head = g.createRadialGradient(300, 20, 0, 300, 20, 18);
  head.addColorStop(0, 'rgba(255,255,255,1)');
  head.addColorStop(0.2, rgba(tint, 0.7));
  head.addColorStop(1, rgba(tint, 0));
  g.fillStyle = head;
  g.fillRect(282, 2, 36, 36);
  return c;
}

function streakSprite(tint: string): HTMLCanvasElement {
  const c = makeCanvas(256, 8), g = ctx2d(c);
  const lg = g.createLinearGradient(0, 0, 256, 0);
  lg.addColorStop(0, rgba(tint, 0));
  lg.addColorStop(0.85, rgba(tint, 0.7));
  lg.addColorStop(1, 'rgba(255,255,255,1)');
  g.fillStyle = lg;
  g.beginPath();
  g.moveTo(0, 4);
  g.lineTo(250, 2.4);
  g.arc(250, 4, 1.6, -Math.PI / 2, Math.PI / 2);
  g.closePath();
  g.fill();
  return c;
}

function glintSprite(tint: string): HTMLCanvasElement {
  const s = 32, c = makeCanvas(s, s), g = ctx2d(c), h = s / 2;
  const core = g.createRadialGradient(h, h, 0, h, h, h * 0.5);
  core.addColorStop(0, 'rgba(255,255,255,1)');
  core.addColorStop(0.3, rgba(tint, 0.6));
  core.addColorStop(1, rgba(tint, 0));
  g.fillStyle = core;
  g.fillRect(0, 0, s, s);
  const lg = g.createLinearGradient(0, 0, s, 0);
  lg.addColorStop(0, rgba(tint, 0));
  lg.addColorStop(0.5, 'rgba(255,255,255,0.85)');
  lg.addColorStop(1, rgba(tint, 0));
  g.fillStyle = lg;
  g.fillRect(0, h - 0.5, s, 1);
  g.fillRect(h - 0.5, 0, 1, s);
  return c;
}

export function buildSpace(b: BiomeDef, res: number, seed: number): SpaceAssets {
  const galaxyBiome = b.id === 'galaxy';
  const shader = galaxyBiome ? galaxyShader(b, seed) : nebulaShader(b, seed);
  const bk = bake(shader, b, clamp(res * 0.2, 0.05, 0.2), seed);
  const stars = STAR_LAYERS.map((d, i) => starLayer(d, i, bk, b, res, seed));
  const tint = galaxyBiome ? '#ffd2a0' : '#9fe8ff';
  const r = mulberry(seed + 5);
  // Distant spiral galaxy: prominent in the nebula sky, a small far one beside the core.
  const gw = galaxyBiome ? 150 : 300;
  const galaxy = {
    canvas: spiralGalaxy(b, gw * res * 0.8, seed + 3),
    x: galaxyBiome ? 300 : 420, y: galaxyBiome ? 40 : 110, w: gw, h: gw, alpha: galaxyBiome ? 0.6 : 0.85,
  };
  // Bright foreground stars with diffraction spikes.
  const bright: BrightStar[] = [];
  const nBright = galaxyBiome ? 6 : 4;
  for (let i = 0; i < nBright; i++) {
    bright.push({ x: 120 + ((i + 0.15 + r() * 0.7) / nBright) * 1700, y: -260 + r() * 640, size: (galaxyBiome ? 40 : 34) + r() * 34, phase: r() * TAU, sprite: i % 2 });
  }
  const spikes = galaxyBiome
    ? [spikeSprite('#fff6e6', '#ffc27a'), spikeSprite('#ffffff', '#ff9ac0')]
    : [spikeSprite('#f2fdff', '#7fe6ff'), spikeSprite('#ffffff', '#c3a2ff')];
  const n = NEAR_STATIC + TWINKLES;
  const nearX = new Float32Array(n), nearY = new Float32Array(n), nearS = new Float32Array(n), nearPh = new Float32Array(n), nearSp = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    nearX[i] = r() * NEAR_TILE;
    nearY[i] = -820 + r() * 1500;
    nearS[i] = i < NEAR_STATIC ? 1.8 + r() * 1.8 : 6 + r() * 9;
    nearPh[i] = r() * TAU;
    nearSp[i] = 0.5 + r() * 2;
  }
  return {
    stars, glow: bk.glow, dust: bk.dust, galaxy, bright, spikes, nearX, nearY, nearS, nearPh, nearSp,
    dot: glowSprite(16, [[0, 'rgba(255,255,255,1)'], [0.22, 'rgba(255,255,255,0.9)'], [0.45, rgba(tint, 0.25)], [1, rgba(tint, 0)]]),
    glint: glintSprite(tint), comet: cometSprite(tint), streak: streakSprite(tint), tint,
  };
}

/** Runtime: draws the baked space sky with drift, twinkle, comets and shooting stars. */
export class SpaceSky {
  private rnd = mulberry(7);
  private time = 0;
  // Comet (slow, layer space at the nebula depth).
  private cT = -1;
  private cNext = 6;
  private cLife = 20;
  private cX = 0;
  private cY = 0;
  private cA = 0;
  private cV = 0;
  private cLen = 0;
  // Shooting star (fast).
  private sT = -1;
  private sNext = 3;
  private sX = 0;
  private sY = 0;
  private sA = 0;
  private sLen = 0;

  reset(seed: number): void {
    this.rnd = mulberry(seed ^ 0x51ed);
    this.cT = -1;
    this.sT = -1;
    this.cNext = 5 + this.rnd() * 10;
    this.sNext = 3 + this.rnd() * 5;
  }

  update(dt: number, time: number, reducedMotion: boolean): void {
    this.time = time;
    const r = this.rnd;
    if (reducedMotion) {
      // Nothing streaks across the sky under Reduced Motion, including a comet already in flight.
      this.cT = -1;
      this.sT = -1;
    }
    if (this.cT >= 0) {
      this.cT += dt;
      if (this.cT > this.cLife) this.cT = -1;
    } else if ((this.cNext -= dt) <= 0 && !reducedMotion) {
      this.cT = 0;
      this.cNext = 28 + r() * 30;
      this.cLife = 16 + r() * 8;
      const dir = r() < 0.5 ? 1 : -1;
      this.cX = dir > 0 ? -200 + r() * 500 : 1600 + r() * 500;
      this.cY = -200 + r() * 380;
      this.cA = (dir > 0 ? 0 : Math.PI) + (0.12 + r() * 0.22) * dir;
      this.cV = 40 + r() * 30;
      this.cLen = 150 + r() * 120;
    }
    if (this.sT >= 0) {
      this.sT += dt;
      if (this.sT > 0.9) this.sT = -1;
    } else if ((this.sNext -= dt) <= 0 && !reducedMotion) {
      this.sT = 0;
      this.sNext = 7 + r() * 11;
      this.sX = 100 + r() * 1700;
      this.sY = -300 + r() * 600;
      this.sA = (r() < 0.5 ? 0.4 : Math.PI - 0.4) + (r() - 0.5) * 0.5;
      this.sLen = 140 + r() * 140;
    }
  }

  /** Everything behind the silhouette layers. `live` = false renders a still (thumbnails). */
  draw(ctx: CanvasRenderingContext2D, view: ViewInfo, a: SpaceAssets, p: Proj, live: boolean): void {
    const t = live ? this.time : 0;
    this.drawStars(ctx, view, a.stars[0], p, t);
    // Nebula / core emission (additive), breathing very slowly and drifting a touch against the dust.
    project(view, NEB_DEPTH, p);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.94 + 0.06 * Math.sin(t * 0.09);
    const gx = 14 * Math.sin(t * 0.011);
    ctx.drawImage(a.glow, p.ox + (NX0 + gx) * p.s, p.oy + NY0 * p.s, NW * p.s, NH * p.s);
    if (a.galaxy) {
      const gp = project(view, GALAXY_DEPTH, p), G = a.galaxy;
      ctx.globalAlpha = G.alpha;
      ctx.drawImage(G.canvas, gp.ox + (G.x - G.w / 2) * gp.s, gp.oy + (G.y - G.h / 2) * gp.s, G.w * gp.s, G.h * gp.s);
    }
    ctx.globalCompositeOperation = 'source-over';
    project(view, DUST_DEPTH, p);
    ctx.globalAlpha = 1;
    const dx = -22 * Math.sin(t * 0.011 + 0.4);
    ctx.drawImage(a.dust, p.ox + (NX0 + dx) * p.s, p.oy + NY0 * p.s, NW * p.s, NH * p.s);
    this.drawStars(ctx, view, a.stars[1], p, t);
    ctx.globalCompositeOperation = 'lighter';
    // Bright spiked stars.
    project(view, BRIGHT_DEPTH, p);
    for (const s of a.bright) {
      const tw = live ? 0.88 + 0.12 * Math.sin(t * 1.3 + s.phase) : 1;
      const sz = s.size * p.s * (0.92 + 0.08 * tw);
      ctx.globalAlpha = tw;
      ctx.drawImage(a.spikes[s.sprite], p.ox + s.x * p.s - sz / 2, p.oy + s.y * p.s - sz / 2, sz, sz);
    }
    this.drawNear(ctx, view, a, p, t, live);
    if (live) this.drawTransients(ctx, view, a, p);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  private drawStars(ctx: CanvasRenderingContext2D, view: ViewInfo, L: StarLayer, p: Proj, t: number): void {
    project(view, L.depth, p);
    const tile = L.tile * p.s;
    const y = p.oy + L.y0 * p.s, h = L.h * p.s;
    if (y > view.ch || y + h < 0) return;
    const ox = p.ox - L.drift * t * p.s;
    const x0 = ox - Math.ceil(ox / tile) * tile;
    ctx.globalAlpha = 1;
    for (let x = x0; x < view.cw; x += tile) ctx.drawImage(L.canvas, Math.floor(x), y, Math.ceil(tile) + 1, h);
  }

  private drawNear(ctx: CanvasRenderingContext2D, view: ViewInfo, a: SpaceAssets, p: Proj, t: number, live: boolean): void {
    project(view, NEAR_DEPTH, p);
    const tile = NEAR_TILE * p.s;
    const ox = p.ox - NEAR_DRIFT * t * p.s;
    const n = a.nearX.length;
    for (let i = 0; i < n; i++) {
      const twk = i >= NEAR_STATIC;
      let s = a.nearS[i] * p.s;
      if (twk) {
        const tw = live ? 0.5 + 0.5 * Math.sin(t * a.nearSp[i] + a.nearPh[i]) : 0.6;
        ctx.globalAlpha = 0.2 + 0.8 * tw * tw;
        s *= 0.7 + 0.3 * tw;
      } else ctx.globalAlpha = 0.55 + 0.35 * Math.sin(a.nearPh[i]);
      let sx = ox + a.nearX[i] * p.s;
      sx -= Math.floor(sx / tile) * tile;
      const sy = p.oy + a.nearY[i] * p.s;
      if (sy < -s || sy > view.ch + s) continue;
      const spr = twk ? a.glint : a.dot;
      for (let x = sx - tile; x < view.cw + s; x += tile) if (x > -s) ctx.drawImage(spr, x - s / 2, sy - s / 2, s, s);
    }
  }

  private drawTransients(ctx: CanvasRenderingContext2D, view: ViewInfo, a: SpaceAssets, p: Proj): void {
    if (this.cT >= 0) {
      project(view, NEB_DEPTH, p);
      const k = this.cT / this.cLife;
      const d = this.cV * this.cT;
      const hx = p.ox + (this.cX + Math.cos(this.cA) * d) * p.s, hy = p.oy + (this.cY + Math.sin(this.cA) * d) * p.s;
      const len = this.cLen * p.s, wd = len * 0.125;
      const cs = Math.cos(this.cA), sn = Math.sin(this.cA);
      ctx.globalAlpha = Math.min(1, k * 6, (1 - k) * 6) * 0.85;
      ctx.setTransform(cs, sn, -sn, cs, hx, hy);
      ctx.drawImage(a.comet, -len, -wd / 2, len * (320 / 300), wd);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
    if (this.sT >= 0) {
      project(view, BRIGHT_DEPTH, p);
      const k = this.sT / 0.9;
      const len = this.sLen * p.s * Math.min(1, k * 3);
      const dist = this.sLen * 2 * k;
      const hx = p.ox + (this.sX + Math.cos(this.sA) * dist) * p.s, hy = p.oy + (this.sY + Math.sin(this.sA) * dist) * p.s;
      const cs = Math.cos(this.sA), sn = Math.sin(this.sA);
      ctx.globalAlpha = Math.sin(k * Math.PI) * 0.9;
      ctx.setTransform(cs, sn, -sn, cs, hx, hy);
      ctx.drawImage(a.streak, -len, -2.5 * p.s, len, 5 * p.s);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
  }
}
