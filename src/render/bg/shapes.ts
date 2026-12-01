/** Biome-specific silhouette profiles (layer-space top y as a function of x) and baked details. */
import type { BiomeDef } from '../../core/biomes.ts';
import { mixHex, rgba, shadeHex } from '../../core/color.ts';
import { TAU, clamp, smoothstep } from '../../core/math.ts';
import type { LayerCtx } from './layers.ts';
import { PERIOD, mulberry, pfbm, pnoise, pridge, ribbonPath } from './util.ts';

/** Volcano centre (layer space, far layer). */
export const VOLCANO_X = 760;
export const VOLCANO_TOP = 300;
const VOLCANO_CRATER = 46;

/** Signed periodic distance from a to b in [-PERIOD/2, PERIOD/2). */
export function pdx(x: number, cx: number): number {
  let d = (x - cx) % PERIOD;
  if (d < -PERIOD / 2) d += PERIOD;
  else if (d >= PERIOD / 2) d -= PERIOD;
  return d;
}

/** Side-on crater silhouette: two raised rims around a shallow bowl. Returns a y offset (negative = up). */
function crater(dx: number, r: number, rim: number): number {
  const a = Math.abs(dx) / r;
  if (a < 1) {
    const w = a ** 3.2; // flat floor, steep inner wall
    return rim * 0.3 * (1 - w) - rim * w;
  }
  return -rim * Math.exp(-(a - 1) * 3);
}

export function profileFor(b: BiomeDef, index: number, seed: number): (x: number) => number {
  const s = seed;
  switch (b.id) {
    case 'verdant': {
      const base = [415, 480, 545][index], amp = [75, 70, 55][index], cells = [4, 6, 9][index];
      return (x) => base + amp * pfbm(s, x, cells, 4, 0.45);
    }
    case 'dunes': {
      if (index === 2) return (x) => 660 + 38 * pfbm(s, x, 7, 3, 0.35) + 18 * pfbm(s + 5, x, 23, 2);
      const base = [560, 610][index], tall = [190, 140][index], cells = [9, 13][index];
      return (x) => {
        const m = pfbm(s + 77, x, cells, 3, 0.35);
        // Flat-topped mesas with steep walls and an occasional upper tier.
        const plateau = smoothstep(0.2, 0.25, m) * 0.78 + smoothstep(0.4, 0.44, m) * 0.22;
        return base + 16 * pfbm(s, x, 9, 3) - plateau * tall + 3 * pfbm(s + 9, x, 40, 1) * plateau;
      };
    }
    case 'frost': {
      if (index === 2) return (x) => 645 + 42 * pfbm(s, x, 8, 3);
      const base = [590, 625][index], tall = [360, 230][index], cells = [5, 9][index];
      return (x) => base - tall * pridge(s, x, cells, 5, 0.48) + 30 * pfbm(s + 3, x, 3, 2);
    }
    case 'cinder': {
      const base = [600, 650, 690][index], tall = [140, 150, 95][index], cells = [7, 10, 15][index];
      return (x) => {
        let y = base - tall * pridge(s, x, cells, 5, 0.5);
        if (index === 0) {
          const d = Math.abs(pdx(x, VOLCANO_X));
          let cone = VOLCANO_TOP + Math.max(0, d - VOLCANO_CRATER) ** 1.08 * 0.62 + 10 * pnoise(s + 1, d / 30, 9999);
          if (d < VOLCANO_CRATER) cone = VOLCANO_TOP + 14 * (1 - (d / VOLCANO_CRATER) ** 2) - 4;
          y = Math.min(y, cone);
        }
        return y;
      };
    }
    case 'lunar': {
      const base = [585, 630, 680][index], cells = [5, 8, 12][index];
      const rnd = mulberry(s);
      const craters: number[] = [];
      const n = [6, 7, 9][index];
      for (let i = 0; i < n; i++) craters.push(rnd() * PERIOD, 70 + rnd() * [220, 170, 120][index], 10 + rnd() * [30, 24, 18][index]);
      return (x) => {
        let y = base + 22 * pfbm(s, x, cells, 4);
        for (let i = 0; i < craters.length; i += 3) {
          const dx = pdx(x, craters[i]);
          if (Math.abs(dx) < craters[i + 1] * 2.2) y += crater(dx, craters[i + 1], craters[i + 2]);
        }
        return y;
      };
    }
    case 'nebula':
    case 'galaxy':
    default: {
      // Asteroid horizon: low rubble with craters and a scatter of tall, slightly asymmetric rock spires.
      const base = [636, 676, 716][index], cells = [6, 9, 14][index];
      const tall = (b.id === 'galaxy' ? [230, 160, 96] : [200, 140, 84])[index];
      const rnd = mulberry(s + 404);
      const sp: number[] = [];
      const n = [8, 10, 12][index];
      for (let i = 0; i < n; i++) {
        const hw = 16 + rnd() * [44, 34, 26][index];
        sp.push(rnd() * PERIOD, hw, tall * (0.3 + rnd() * rnd() * 0.7 + (i === 0 ? 0.3 : 0)), 0.55 + rnd() * 0.9);
      }
      const cr: number[] = [];
      for (let i = 0; i < 5; i++) cr.push(rnd() * PERIOD, 60 + rnd() * 110, 6 + rnd() * 14);
      return (x) => {
        let y = base + 34 * pfbm(s + 7, x, 3, 2) + 16 * pfbm(s, x, cells, 4) - 26 * pridge(s + 3, x, cells * 2, 3, 0.5) ** 2;
        for (let i = 0; i < cr.length; i += 3) {
          const dx = pdx(x, cr[i]);
          if (Math.abs(dx) < cr[i + 1] * 2.2) y += crater(dx, cr[i + 1], cr[i + 2]);
        }
        for (let i = 0; i < sp.length; i += 4) {
          const dx = pdx(x, sp[i]);
          const hw = sp[i + 1] * (dx < 0 ? 1 : sp[i + 3]);
          const a = Math.abs(dx) / hw;
          if (a >= 1) continue;
          const k = (1 - a) ** 1.7;
          const crag = 1 + 0.12 * pnoise(s + i, x / 9, 99991);
          y = Math.min(y, base + 6 - sp[i + 2] * k * crag);
        }
        return y;
      };
    }
  }
}

// ----------------------------------------------------------------------------------------
// Details

/** Calls fn at x and at its periodic copies when near a seam, so details tile cleanly. */
function wrapDraw(lc: LayerCtx, x: number, margin: number, fn: (x: number) => void): void {
  fn(x);
  if (x < margin) fn(x + lc.w);
  if (x > lc.w - margin) fn(x - lc.w);
}

/** Canvas-space top of the silhouette at canvas column cx. */
function topAt(lc: LayerCtx, cx: number): number {
  const i = clamp(Math.round(((cx % lc.w) + lc.w) % lc.w), 0, lc.w);
  return (lc.heights[i] - lc.y0) * lc.res;
}

export function decorate(lc: LayerCtx): void {
  switch (lc.b.id) {
    case 'verdant': return verdantDetails(lc);
    case 'dunes': return dunesDetails(lc);
    case 'frost': return frostDetails(lc);
    case 'cinder': return cinderDetails(lc);
    case 'lunar': return lunarDetails(lc);
    case 'nebula':
    case 'galaxy': return spaceDetails(lc);
  }
}

/** Vertical fade strip (opaque at the top) used to shade faces column by column. */
let fadeStrip: HTMLCanvasElement | null = null;
function getFadeStrip(): HTMLCanvasElement {
  if (fadeStrip) return fadeStrip;
  const c = document.createElement('canvas');
  c.width = 1;
  c.height = 128;
  const g = c.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0, '#fff');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.55)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 1, 128);
  fadeStrip = c;
  return c;
}

/** Tinted copy of the fade strip. */
function tintedStrip(color: string): HTMLCanvasElement {
  const src = getFadeStrip();
  const c = document.createElement('canvas');
  c.width = 1;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.drawImage(src, 0, 0);
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = color;
  g.fillRect(0, 0, 1, 128);
  return c;
}

/**
 * Faceted face shading: columns whose slope faces the light get a soft highlight, the others a shadow,
 * both fading downward from the crest. lightDir = -1 means the light is on the left.
 */
function shadeFaces(lc: LayerCtx, lightDir: number, lit: string, shade: string, litA: number, shadeA: number, depth: number): void {
  const { g, w, heights, res, y0 } = lc;
  const ls = tintedStrip(lit), ss = tintedStrip(shade);
  const k = Math.max(1, Math.round(6 * res));
  const len = depth * res;
  g.save();
  g.globalCompositeOperation = 'source-atop';
  for (let i = 0; i < w; i++) {
    const a = heights[Math.max(0, i - k)], b = heights[Math.min(w, i + k)];
    const slope = (b - a) / (2 * k / res); // dy/dx in layer units; > 0 means descending to the right
    const facing = clamp(slope * lightDir * -1 * 2.2, -1, 1); // > 0 faces the light
    const top = (heights[i] - y0) * res;
    if (facing > 0.04) {
      g.globalAlpha = facing * litA;
      g.drawImage(ls, i, top, 1, len);
    } else if (facing < -0.04) {
      g.globalAlpha = -facing * shadeA;
      g.drawImage(ss, i, top, 1, len * 1.3);
    }
  }
  g.restore();
}

/**
 * Stylised facet shading for ridged ranges: every prominent peak gets a lit face toward the light and a
 * shadow face away from it, bounded by a ridge line running down from the summit (low-poly painterly look).
 */
function facetShade(lc: LayerCtx, lightDir: number, lit: string, shade: string, litA: number, shadeA: number, minProm: number, depth: number): void {
  const { g, w, heights, res, y0 } = lc;
  const step = Math.max(1, Math.round(3 * res));
  const ext = Math.round(w * 0.2);
  const xs: number[] = [], ys: number[] = [];
  for (let i = -ext; i <= w + ext; i += step) {
    xs.push(i);
    ys.push((heights[((i % w) + w) % w] - y0) * res);
  }
  // Zigzag extrema with a prominence threshold (canvas px; smaller y = higher).
  const thr = minProm * res;
  const ext_: number[] = []; // indices alternating peak/valley, starting with whatever comes first
  const kinds: number[] = []; // 1 = peak, 0 = valley
  let mode = 0, hi = 0, lo = 0;
  for (let i = 1; i < xs.length; i++) {
    if (ys[i] < ys[hi]) hi = i;
    if (ys[i] > ys[lo]) lo = i;
    if (mode !== -1 && ys[i] > ys[hi] + thr) {
      ext_.push(hi); kinds.push(1); mode = -1; lo = i;
    } else if (mode !== 1 && ys[i] < ys[lo] - thr) {
      ext_.push(lo); kinds.push(0); mode = 1; hi = i;
    }
  }
  const D = depth * res;
  g.save();
  g.globalCompositeOperation = 'source-atop';
  for (let k = 0; k < ext_.length; k++) {
    if (kinds[k] !== 1) continue;
    const pi = ext_[k];
    for (const side of [-1, 1]) {
      const vk = k + side;
      const vi = vk >= 0 && vk < ext_.length ? ext_[vk] : side < 0 ? 0 : xs.length - 1;
      const px = xs[pi], py = ys[pi], vx = xs[vi], vy = ys[vi];
      const away = side === -lightDir; // side facing away from the light -> shadow
      const Dp = clamp((vy - py) * 2.4, 30 * res, D); // fade length scales with the peak's size
      const qx = px + (vx - px) * 0.22, qy = Math.min(py + Dp, py + Math.max(vy - py, 10) * 1.5);
      const grad = g.createLinearGradient(0, py, 0, py + Dp);
      const col = away ? shade : lit;
      const a = away ? shadeA : litA;
      grad.addColorStop(0, rgba(col, a));
      grad.addColorStop(0.6, rgba(col, a * 0.6));
      grad.addColorStop(1, rgba(col, 0));
      g.fillStyle = grad;
      g.beginPath();
      g.moveTo(px, py);
      const s = side;
      for (let i = pi; i !== vi + s; i += s) g.lineTo(xs[i], ys[i]);
      g.lineTo(vx + (vx - px) * 0.35, py + Dp);
      g.lineTo(qx, py + Dp);
      g.lineTo(qx, qy);
      g.closePath();
      g.fill();
    }
  }
  g.restore();
}

/** Patchwork meadows: bands following the hill contours, alternately lighter/darker, edged by hedgerows. */
function fieldBands(lc: LayerCtx, spacing: number): void {
  const { g, w, heights, res, y0, seed, color } = lc;
  const rows = 6;
  const off = new Float32Array(w + 1);
  g.save();
  g.globalCompositeOperation = 'source-atop';
  for (let k = 1; k <= rows; k++) {
    g.beginPath();
    for (let i = 0; i <= w; i += 2) {
      const lx = (i / w) * PERIOD;
      const o = (spacing * k + 8 * pnoise(seed + k * 13, (lx / PERIOD) * 40, 40)) * res;
      const y = (heights[i] - y0) * res + o;
      if (i === 0) g.moveTo(i, y); else g.lineTo(i, y);
      off[i] = y;
    }
    // Band below this contour, until the next one: fill to the bottom, the next band paints over it.
    g.lineTo(w, lc.h);
    g.lineTo(0, lc.h);
    g.closePath();
    g.fillStyle = k % 2 ? rgba(mixHex(color, '#e8f59a', 0.4), 0.2) : rgba(shadeHex(color, 0.85), 0.16);
    g.fill();
    g.strokeStyle = rgba(shadeHex(color, 0.65), 0.3);
    g.lineWidth = Math.max(1, 1.6 * res);
    g.beginPath();
    for (let i = 0; i <= w; i += 2) {
      if (i === 0) g.moveTo(i, off[i]); else g.lineTo(i, off[i]);
    }
    g.stroke();
  }
  g.restore();
}

function verdantDetails(lc: LayerCtx): void {
  const { g, index, res, seed, color, w } = lc;
  const rnd = mulberry(seed + 404);
  const size = [3.2, 6, 10][index];
  const step = size * res * [1.15, 1.25, 1.35][index];
  const dark = shadeHex(color, index === 0 ? 0.9 : 0.8);
  const light = mixHex(color, lc.b.palette.rim, 0.3);
  if (index > 0) fieldBands(lc, [0, 26, 34][index]);
  for (let cx = 0; cx < w; cx += step * (0.6 + rnd() * 0.8)) {
    const lx = (cx / w) * PERIOD;
    const forest = pfbm(seed + 51, lx, 10 + index * 4, 2);
    if (forest < -0.05 + index * 0.05) continue;
    const r = size * res * (0.75 + rnd() * 0.5);
    const poplar = index > 0 && rnd() < 0.18;
    const x = cx;
    wrapDraw(lc, x, r * 3, (xx) => {
      const top = topAt(lc, xx) + r * 0.5;
      g.fillStyle = dark;
      if (poplar) {
        g.beginPath();
        g.ellipse(xx, top - r * 1.6, r * 0.55, r * 1.9, 0, 0, TAU);
        g.fill();
        g.fillStyle = light;
        g.beginPath();
        g.ellipse(xx + r * 0.18, top - r * 2.1, r * 0.25, r * 1.1, 0, 0, TAU);
        g.fill();
        return;
      }
      g.beginPath();
      g.arc(xx - r * 0.55, top - r * 0.6, r * 0.75, 0, TAU);
      g.arc(xx + r * 0.5, top - r * 0.55, r * 0.7, 0, TAU);
      g.arc(xx, top - r * 1.15, r * 0.9, 0, TAU);
      g.fill();
      if (index > 0) {
        g.fillStyle = light;
        g.beginPath();
        g.arc(xx + r * 0.25, top - r * 1.45, r * 0.42, 0, TAU);
        g.fill();
      }
    });
  }
  shadeFaces(lc, 1, lc.b.palette.rim, shadeHex(color, 0.6), 0.12, 0.12, 120);
}

function dunesDetails(lc: LayerCtx): void {
  const { g, index, res, seed, color, w, h } = lc;
  const p = lc.b.palette;
  if (index < 2) {
    // Strata bands on mesa walls.
    g.save();
    g.globalCompositeOperation = 'source-atop';
    const rnd = mulberry(seed + 7);
    let minY = Infinity;
    for (let i = 0; i < w; i++) minY = Math.min(minY, lc.heights[i]);
    const y1 = (minY + (index === 0 ? 170 : 130) - lc.y0) * res;
    for (let y = (minY - lc.y0 + 8) * res; y < y1; y += (9 + rnd() * 16) * res) {
      g.fillStyle = rnd() < 0.5 ? rgba(p.rim, 0.035 + rnd() * 0.04) : rgba(shadeHex(color, 0.7), 0.05 + rnd() * 0.06);
      g.fillRect(0, y, w, (1.5 + rnd() * 4) * res);
    }
    g.restore();
    shadeFaces(lc, 1, p.celestialGlow, shadeHex(color, 0.55), 0.3, 0.32, 260);
    return;
  }
  // Near dunes: sparse cacti and boulders.
  shadeFaces(lc, 1, p.celestialGlow, shadeHex(color, 0.6), 0.18, 0.2, 120);
  const rnd = mulberry(seed + 99);
  const dark = shadeHex(color, 0.9);
  for (let cx = rnd() * 200; cx < w; cx += (110 + rnd() * 260) * res) {
    const r = (5 + rnd() * 4) * res;
    const kind = rnd();
    wrapDraw(lc, cx, r * 6, (xx) => {
      const top = topAt(lc, xx) + r * 0.4;
      g.fillStyle = dark;
      g.strokeStyle = dark;
      g.lineCap = 'round';
      if (kind < 0.6) {
        const hh = r * (5 + rnd() * 3);
        g.lineWidth = r * 1.1;
        g.beginPath();
        g.moveTo(xx, top);
        g.lineTo(xx, top - hh);
        g.moveTo(xx, top - hh * 0.45);
        g.lineTo(xx - r * 1.6, top - hh * 0.5);
        g.lineTo(xx - r * 1.6, top - hh * 0.8);
        g.moveTo(xx, top - hh * 0.6);
        g.lineTo(xx + r * 1.4, top - hh * 0.62);
        g.lineTo(xx + r * 1.4, top - hh * 0.9);
        g.stroke();
      } else {
        g.beginPath();
        g.ellipse(xx, top, r * 2.2, r * 1.3, 0, Math.PI, TAU);
        g.fill();
      }
    });
  }
}

function pine(g: CanvasRenderingContext2D, x: number, base: number, hgt: number, wid: number, fill: string, snow: string | null): void {
  g.fillStyle = fill;
  g.beginPath();
  // Three stacked tiers.
  for (let t = 0; t < 3; t++) {
    const ty = base - hgt * (0.12 + t * 0.28);
    const tw = wid * (1 - t * 0.26);
    g.moveTo(x - tw, ty);
    g.lineTo(x, ty - hgt * 0.5);
    g.lineTo(x + tw, ty);
  }
  g.closePath();
  g.fill();
  g.fillRect(x - wid * 0.12, base - hgt * 0.14, wid * 0.24, hgt * 0.16);
  if (snow) {
    g.fillStyle = snow;
    for (let t = 0; t < 3; t++) {
      const ty = base - hgt * (0.12 + t * 0.28);
      const tw = wid * (1 - t * 0.26);
      g.beginPath();
      g.moveTo(x - tw * 0.55, ty - hgt * 0.2);
      g.lineTo(x, ty - hgt * 0.5);
      g.lineTo(x + tw * 0.15, ty - hgt * 0.4);
      g.closePath();
      g.fill();
    }
  }
}

function frostDetails(lc: LayerCtx): void {
  const { g, index, res, seed, color, w, heights, y0 } = lc;
  const p = lc.b.palette;
  if (index < 2) {
    // Snow caps: deeper on higher peaks, ragged lower edge.
    const snowline = [400, 520][index];
    const snow = mixHex('#ffffff', p.haze, [0.25, 0.12][index]);
    g.fillStyle = snow;
    for (let i = 0; i < w; i++) {
      const hy = heights[i];
      const lx = (i / w) * PERIOD;
      const depth = clamp((snowline - hy) * 0.6 + 22 * pnoise(seed + 3, (lx / PERIOD) * 90, 90) + 6 * pnoise(seed + 4, (lx / PERIOD) * 300, 300), 0, 220);
      if (depth > 0) g.fillRect(i, (hy - y0) * res, 1, depth * res);
    }
    facetShade(lc, -1, '#ffffff', shadeHex(color, 0.5), 0.3, 0.42, 18, 420);
    if (index === 1) {
      const rnd = mulberry(seed + 5);
      const dark = shadeHex(color, 0.82);
      for (let cx = 0; cx < w; cx += (4 + rnd() * 6) * res) {
        const lx = (cx / w) * PERIOD;
        if (pfbm(seed + 8, lx, 14, 2) < 0.12) continue;
        const top = topAt(lc, cx);
        if ((heights[Math.round(cx)] ?? 0) < snowline + 30) continue;
        const hh = (8 + rnd() * 7) * res;
        pine(g, cx, top + hh * 0.35, hh, hh * 0.32, dark, null);
      }
    }
    return;
  }
  // Near: snowy hills with a dense pine line.
  shadeFaces(lc, -1, '#ffffff', shadeHex(color, 0.6), 0.2, 0.2, 140);
  const rnd = mulberry(seed + 6);
  const dark = shadeHex(color, 0.78);
  const snow = rgba(mixHex('#ffffff', p.haze, 0.3), 0.85);
  for (let cx = 0; cx < w; cx += (5 + rnd() * 7) * res) {
    const lx = (cx / w) * PERIOD;
    if (pfbm(seed + 18, lx, 11, 3) < -0.15) continue;
    const hh = (16 + rnd() * 18) * res;
    wrapDraw(lc, cx, hh, (xx) => pine(g, xx, topAt(lc, xx) + hh * 0.28, hh, hh * 0.3, dark, snow));
  }
}

function cinderDetails(lc: LayerCtx): void {
  const { g, index, res, seed, color, w, heights, y0 } = lc;
  const p = lc.b.palette;
  const rnd = mulberry(seed + 31);
  facetShade(lc, 1, p.rim, '#000000', [0.14, 0.12, 0.1][index], 0.3, 14, 300);
  const gl = lc.needGlow();
  if (index === 0) {
    const cx = (VOLCANO_X / PERIOD) * w;
    const cy = (VOLCANO_TOP - y0) * res;
    lc.marks.push({ kind: 'crater', x: VOLCANO_X, y: VOLCANO_TOP + 4, p: VOLCANO_CRATER });
    // Crater lip glow.
    const cr = VOLCANO_CRATER * res;
    const rg = gl.createRadialGradient(cx, cy + cr * 0.2, 0, cx, cy + cr * 0.2, cr * 2.2);
    rg.addColorStop(0, rgba('#ffd27a', 0.9));
    rg.addColorStop(0.25, rgba(p.accent, 0.6));
    rg.addColorStop(1, rgba(p.accent, 0));
    gl.fillStyle = rg;
    gl.fillRect(cx - cr * 2.5, cy - cr * 2.5, cr * 5, cr * 5);
    // Lava streams: 2-3 tapered ribbons leaving the crater lip at different points and meandering gently
    // down the flank. Each has a cooled crust channel (base layer), a bright core broken by crust plates and
    // a wide dim halo (glow layer), and cools into dark rock before it reaches the foot.
    const xs = new Float32Array(200), ys = new Float32Array(200), hw = new Float32Array(200);
    const rock = mixHex(color, '#0d0503', 0.45);
    const streams = rnd() < 0.6 ? 3 : 2;
    for (let s = 0; s < streams; s++) {
      const side = streams === 2 ? s * 2 - 1 : s - 1;
      const x0 = cx + (side * (0.42 + rnd() * 0.28) + (rnd() - 0.5) * 0.15) * cr;
      const top = Math.max(cy + cr * 0.1, topAt(lc, x0) + 2 * res);
      const bottom = Math.min(top + (side === 0 ? 250 : 190 + rnd() * 120) * res, (650 - y0) * res);
      const drift = side * (0.32 + rnd() * 0.25) + (rnd() - 0.5) * 0.14;
      const a1 = (12 + rnd() * 12) * res, f1 = (0.009 + rnd() * 0.007) / res, p1 = rnd() * TAU;
      const a2 = (2 + rnd() * 3) * res, f2 = (0.028 + rnd() * 0.02) / res, p2 = rnd() * TAU;
      let n = 0;
      for (let y = top; y < bottom && n < 200; y += 4 * res) {
        const d = y - top;
        // Sway eases in from the vent so every stream leaves the lip cleanly, then meanders about its drift.
        const ease = Math.min(1, d / (50 * res));
        const x = x0 + drift * d + ease * (a1 * Math.sin(d * f1 + p1) + a2 * Math.sin(d * f2 + p2));
        xs[n] = x;
        ys[n] = Math.max(y, topAt(lc, x) + 2 * res);
        n++;
      }
      if (n < 4) continue;
      const y1 = ys[n - 1];
      const taper = (t: number, w0: number, w1: number) => res * (w0 + (w1 - w0) * t) * Math.min(1, (1 - t) * 7);
      // Crust channel: warm at the vent, cooled dark rock along the rest.
      for (let j = 0; j < n; j++) hw[j] = taper(j / (n - 1), 7, 3.2);
      const crust = g.createLinearGradient(0, top, 0, y1);
      crust.addColorStop(0, rgba(shadeHex(p.accent, 0.5), 0.95));
      crust.addColorStop(0.45, rgba(rock, 0.92));
      crust.addColorStop(1, rgba(rock, 0.25));
      g.fillStyle = crust;
      ribbonPath(g, xs, ys, hw, n);
      g.fill();
      // Bright core, fading out well before the foot.
      for (let j = 0; j < n; j++) hw[j] = taper(j / (n - 1), 3.6, 1.1) * (0.85 + 0.15 * Math.sin(j * 0.6 + s * 2));
      const core = gl.createLinearGradient(0, top, 0, y1);
      core.addColorStop(0, rgba('#ffe4a8', 0.95));
      core.addColorStop(0.3, rgba('#ffc45e', 0.85));
      core.addColorStop(0.62, rgba(p.accent, 0.5));
      core.addColorStop(0.85, rgba(p.accent, 0));
      gl.fillStyle = core;
      ribbonPath(gl, xs, ys, hw, n);
      gl.fill();
      // Crust plates floating on the flow: irregular, partly translucent gaps in the glow over dark plates
      // on the base layer, drifting off-centre so they read as cooling skin rather than a dashed line.
      for (let k = 0, m = 3 + Math.floor(rnd() * 3); k < m; k++) {
        const j = Math.floor((0.25 + 0.6 * (k + 0.2 + rnd() * 0.6) / m) * (n - 1));
        const t = j / (n - 1), a = Math.atan2(ys[j + 1] - ys[j], xs[j + 1] - xs[j]);
        const cw = taper(t, 3.6, 1.1), off = (rnd() - 0.5) * cw * 0.9;
        const px = xs[j] - Math.sin(a) * off, py = ys[j] + Math.cos(a) * off;
        for (let q = 0, qn = 1 + Math.floor(rnd() * 2); q < qn; q++) {
          const pl = (2 + rnd() * 4.5) * res, pw = cw * (0.5 + rnd() * 0.5), dq = (q - (qn - 1) / 2) * pl * 1.6;
          const ex = px + Math.cos(a) * dq, ey = py + Math.sin(a) * dq, ea = a + (rnd() - 0.5) * 0.7;
          for (const [ctx, op, col] of [[gl, 'destination-out', 'rgba(0,0,0,0.75)'], [g, 'source-over', rgba(rock, 0.7)]] as const) {
            ctx.globalCompositeOperation = op;
            ctx.fillStyle = col;
            ctx.beginPath();
            ctx.ellipse(ex, ey, pl, pw, ea, 0, TAU);
            ctx.fill();
          }
        }
      }
      // Halo behind everything already on the glow layer, so plate gaps still glow faintly.
      gl.globalCompositeOperation = 'destination-over';
      for (let j = 0; j < n; j++) hw[j] = taper(j / (n - 1), 15, 6);
      const halo = gl.createLinearGradient(0, top, 0, y1);
      halo.addColorStop(0, rgba(p.accent, 0.3));
      halo.addColorStop(0.5, rgba(p.accent, 0.12));
      halo.addColorStop(0.9, rgba(p.accent, 0));
      gl.fillStyle = halo;
      ribbonPath(gl, xs, ys, hw, n);
      gl.fill();
      gl.globalCompositeOperation = 'source-over';
    }
  }
  // Glowing fissures just under the crests: short, gently curved cracks with a dark rim.
  const count = [4, 9, 12][index];
  const fx = new Float32Array(6), fy = new Float32Array(6), fw = new Float32Array(6);
  const rim = rgba(mixHex(color, '#0d0503', 0.6), 0.55);
  for (let k = 0; k < count; k++) {
    let x = rnd() * w;
    let y = topAt(lc, x) + (8 + rnd() * 26) * res;
    let ang = Math.PI / 2 + (rnd() - 0.5) * 1.3;
    const m = 4 + Math.floor(rnd() * 3), wd = (0.7 + rnd() * 0.6) * res;
    for (let j = 0; j < m; j++) {
      fx[j] = x; fy[j] = y;
      fw[j] = wd * (0.3 + 0.7 * Math.sin((Math.PI * (j + 0.5)) / m));
      ang += (rnd() - 0.5) * 0.6;
      const step = (3.5 + rnd() * 2.5) * res;
      x += Math.cos(ang) * step;
      y += Math.sin(ang) * step;
    }
    for (let j = 0; j < m; j++) fw[j] = fw[j] * 2.4 + 0.5 * res;
    g.fillStyle = rim;
    ribbonPath(g, fx, fy, fw, m);
    g.fill();
    for (let j = 0; j < m; j++) fw[j] = (fw[j] - 0.5 * res) / 2.4;
    gl.fillStyle = rgba(p.accent, 0.4 + rnd() * 0.15);
    ribbonPath(gl, fx, fy, fw, m);
    gl.fill();
  }
  // Lava rivers glimmering along the horizon at the base of the near ridges.
  if (index === 2) {
    gl.fillStyle = rgba(p.accent, 0.25);
    for (let i = 0; i < w; i += 2) {
      const hy = heights[i];
      if (hy > 700) gl.fillRect(i, (hy - y0) * res, 2, 4 * res);
    }
  }
  void color;
}

function lunarDetails(lc: LayerCtx): void {
  const { g, index, res, seed, color, w } = lc;
  const p = lc.b.palette;
  facetShade(lc, -1, p.accent, '#000000', [0.12, 0.1, 0.1][index], 0.28, 10, 200);
  const rnd = mulberry(seed + 61);
  // Pockmarks.
  g.save();
  g.globalCompositeOperation = 'source-atop';
  for (let i = 0; i < 70; i++) {
    const x = rnd() * w;
    const y = topAt(lc, x) + (10 + rnd() * 120) * res;
    const r = (3 + rnd() * 10) * res;
    g.fillStyle = rgba(shadeHex(color, 0.6), 0.5);
    g.beginPath();
    g.ellipse(x, y, r, r * 0.3, 0, 0, TAU);
    g.fill();
    g.fillStyle = rgba(mixHex(color, p.accent, 0.3), 0.25);
    g.beginPath();
    g.ellipse(x, y + r * 0.12, r * 0.9, r * 0.2, 0, 0, Math.PI);
    g.fill();
  }
  g.restore();
  if (index === 0) return;
  // Distant outposts: domes, masts and window lights; beacons blink at draw time.
  const gl = lc.needGlow();
  const n = index === 1 ? 3 : 2;
  for (let k = 0; k < n; k++) {
    const x = ((k + 0.2 + rnd() * 0.6) / n) * w;
    const base = topAt(lc, x) + 2 * res;
    const sc = (index === 1 ? 1 : 1.5) * res;
    const domeCol = mixHex(color, p.accent, 0.18);
    g.fillStyle = domeCol;
    for (let d = 0; d < 3; d++) {
      const dx = x + (d - 1) * 14 * sc, dr = (6 + rnd() * 5) * sc;
      g.beginPath();
      g.arc(dx, base, dr, Math.PI, TAU);
      g.fill();
      gl.fillStyle = rgba('#ffd9a0', 0.9);
      for (let wnd = 0; wnd < 3; wnd++) gl.fillRect(dx - dr * 0.5 + wnd * dr * 0.4, base - dr * 0.35, sc * 1.4, sc * 1);
    }
    g.fillRect(x + 22 * sc, base - 34 * sc, 1.4 * sc, 34 * sc);
    lc.marks.push({ kind: 'beacon', x: ((x + 22.7 * sc) / w) * PERIOD, y: lc.y0 + (base - 35 * sc) / res, p: rnd() * TAU });
  }
}

/** Asteroid spires: facet light from the sky glow, embedded crystal glints, a distant mining beacon. */
function spaceDetails(lc: LayerCtx): void {
  const { g, index, res, seed, color, w } = lc;
  const p = lc.b.palette;
  const lightDir = lc.b.id === 'galaxy' ? 1 : -1;
  facetShade(lc, lightDir, p.celestialGlow, '#000000', [0.1, 0.12, 0.13][index], 0.3, 14, 220);
  const rnd = mulberry(seed + 97);
  // Pits and ledges on the rock faces.
  g.save();
  g.globalCompositeOperation = 'source-atop';
  for (let i = 0; i < 60; i++) {
    const x = rnd() * w;
    const y = topAt(lc, x) + (8 + rnd() * 140) * res;
    const r = (2 + rnd() * 8) * res;
    g.fillStyle = rgba(shadeHex(color, 0.55), 0.45);
    g.beginPath();
    g.ellipse(x, y, r, r * 0.32, 0, 0, TAU);
    g.fill();
  }
  g.restore();
  if (index === 0) return;
  // Crystal glints catching the light just below the crests (emissive, pulses gently at draw time).
  const gl = lc.needGlow();
  const glints = index === 1 ? 12 : 18;
  for (let i = 0; i < glints; i++) {
    const x = rnd() * w;
    const y = topAt(lc, x) + (4 + rnd() * 40) * res;
    const sz = (1.2 + rnd() * (index === 2 ? 2.6 : 1.8)) * res;
    const rg = gl.createRadialGradient(x, y, 0, x, y, sz * 4);
    rg.addColorStop(0, rgba(mixHex(p.accent, '#ffffff', 0.5), 0.55));
    rg.addColorStop(0.3, rgba(p.accent, 0.22));
    rg.addColorStop(1, rgba(p.accent, 0));
    gl.fillStyle = rg;
    gl.fillRect(x - sz * 4, y - sz * 4, sz * 8, sz * 8);
    gl.fillStyle = rgba(mixHex(p.accent, '#ffffff', 0.6), 0.9);
    gl.beginPath();
    gl.moveTo(x, y - sz * 1.6);
    gl.lineTo(x + sz * 0.6, y);
    gl.lineTo(x, y + sz * 0.8);
    gl.lineTo(x - sz * 0.6, y);
    gl.closePath();
    gl.fill();
  }
  if (index !== 2) return;
  // One distant mining mast with a blinking beacon.
  const x = (0.35 + rnd() * 0.3) * w;
  const base = topAt(lc, x) + 2 * res;
  const sc = 1.4 * res;
  g.fillStyle = mixHex(color, p.rim, 0.12);
  g.fillRect(x - 0.8 * sc, base - 40 * sc, 1.6 * sc, 40 * sc);
  g.fillRect(x - 7 * sc, base - 26 * sc, 14 * sc, 1.2 * sc);
  g.beginPath();
  g.arc(x, base, 8 * sc, Math.PI, TAU);
  g.fill();
  gl.fillStyle = rgba('#ffd9a0', 0.85);
  for (let k = 0; k < 3; k++) gl.fillRect(x - 5 * sc + k * 3.6 * sc, base - 3.5 * sc, 1.3 * sc, 1 * sc);
  lc.marks.push({ kind: 'beacon', x: (x / w) * PERIOD, y: lc.y0 + (base - 41 * sc) / res, p: rnd() * TAU });
}
