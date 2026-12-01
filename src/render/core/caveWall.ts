/**
 * Cave back walls (classic terrain): hollows under the ground surface (caves, arch and overhang
 * undersides) are backed by a dark rock wall instead of showing the sky through them, so they read
 * as shaded recesses. The wall is computed once per battlefield at half resolution:
 *
 * - covered air = air below the topmost solid pixel of its column;
 * - opacity grows with the distance (through air) from the open sky, so overhang mouths and wide
 *   arch openings stay see-through at their edges and enclosed caves are fully backed;
 * - brightness falls off from the rock edges toward the interior (bounce light on the rims, dark
 *   middles) and follows the biome's strata with depth, with a blotchy texture.
 *
 * Per terrain change only the covered test is re-evaluated for the dirty columns: where a blast
 * opens a cave to the sky, the sky shows through the new opening while the rest stays backed.
 */
import type { BiomeDef } from '../../core/biomes.ts';
import { hexToRgb } from '../../core/color.ts';
import { SOLID_ALPHA, WORLD_H, WORLD_W } from '../../core/constants.ts';
import { hash2 } from '../../core/rng.ts';
import type { Terrain } from '../../sim/terrain.ts';

/** Cell size in world px. */
const D = 2;
const GW = WORLD_W / D, GH = WORLD_H / D;
/** Opacity of a fully backed hollow. */
const WALL_ALPHA = 0.95;
/** World px from the open sky over which the wall fades in (overhang mouths, arch openings). */
const OPEN_FADE = [4, 46] as const;
/** World px from the rock edge over which the bounce light fades into the dark interior. */
const RIM_FADE = [2, 34] as const;
const RIM_BRIGHT = 0.5;
const CORE_BRIGHT = 0.26;
/** World px of each soil stratum used for the wall tint (deeper = later strata). */
const STRATUM = 110;
/**
 * World px: a hollow row whose span between open sky on its left and right is this short is an arch
 * window (fades between); buried caves have long spans of ground on either side.
 */
const WINDOW_REACH = [520, 900] as const;
/** Arch window shadow opacity: open middle, and along the rock. */
const WINDOW_ALPHA = [0.22, 0.62] as const;
/** Cells of vertical blur of the window weight (a window fades into the floor of its hollow). */
const WINDOW_BLUR = 12;
const FAR = 0x7fff;

function smooth(e0: number, e1: number, x: number): number {
  const t = x <= e0 ? 0 : x >= e1 ? 1 : (x - e0) / (e1 - e0);
  return t * t * (3 - 2 * t);
}

export class CaveWall {
  /** Half-resolution wall image (drawn scaled ×2 behind the terrain). */
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly img: ImageData;
  private readonly out: Uint32Array;
  /** Wall colour (ABGR) of every cell that may show it (0 = never). */
  private readonly wall = new Uint32Array(GW * GH);
  private readonly solid = new Uint8Array(GW * GH);
  private readonly dOpen = new Uint16Array(GW * GH);
  private readonly dRim = new Uint16Array(GW * GH);
  private readonly dWin = new Uint16Array(GW * GH);
  private readonly winF = new Float32Array(GW * GH);
  private readonly winMask = new Float32Array(GW * GH);
  private readonly winTmp = new Float32Array(Math.max(GW, GH) + 2);
  private readonly queue = new Int32Array(GW * GH);
  /** The battlefield has hollows (nothing to draw otherwise). */
  active = false;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = GW;
    this.canvas.height = GH;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas unavailable');
    this.ctx = ctx;
    this.img = new ImageData(GW, GH);
    this.out = new Uint32Array(this.img.data.buffer);
  }

  /** Builds the static wall of a fresh battlefield. Returns whether it has any hollow. */
  build(t: Terrain, biome: BiomeDef, seed: number): boolean {
    const solid = this.solid, dOpen = this.dOpen, dRim = this.dRim, q = this.queue, wall = this.wall;
    const px = t.px, th = t.h, lim = (SOLID_ALPHA << 24) >>> 0;
    const xn = Math.min(GW, Math.floor(t.w / D)), yn = Math.min(GH, Math.floor(th / D));
    wall.fill(0);
    solid.fill(1);
    dOpen.fill(FAR);
    dRim.fill(FAR);
    // Classify cells and seed the open-sky distance with every air cell above its column's top.
    let qn = 0, covered = 0;
    for (let cx = 0; cx < xn; cx++) {
      const base = (cx * D + 1) * th;
      let seenSolid = false;
      for (let cy = 0; cy < yn; cy++) {
        const i = cy * GW + cx;
        const s = px[base + cy * D + 1] >= lim;
        solid[i] = s ? 1 : 0;
        if (s) seenSolid = true;
        else if (!seenSolid) { dOpen[i] = 0; q[qn++] = i; }
        else covered++;
      }
    }
    this.active = covered > 0;
    if (!this.active) {
      this.clearImage();
      return false;
    }
    bfs(q, qn, dOpen, solid);
    // Rock-edge distance: covered air cells touching rock, expanded through covered air.
    qn = 0;
    for (let cy = 1; cy < yn - 1; cy++) {
      for (let cx = 1; cx < xn - 1; cx++) {
        const i = cy * GW + cx;
        if (solid[i] || dOpen[i] === 0) continue;
        if (solid[i - 1] || solid[i + 1] || solid[i - GW] || solid[i + GW]) { dRim[i] = 1; q[qn++] = i; }
      }
    }
    bfs(q, qn, dRim, solid);
    // Colours.
    // Arch windows: rows where open sky lies close on both sides of the hollow (a natural bridge
    // over a gap, seen side-on) stay see-through, only shaded; buried caves have ground all along.
    const hWin = this.dWin;
    for (let cy = 0; cy < yn; cy++) {
      const row = cy * GW;
      let d = FAR;
      for (let cx = 0; cx < xn; cx++) {
        const i = row + cx;
        d = dOpen[i] === 0 ? 0 : Math.min(FAR, d + 1);
        hWin[i] = d;
      }
      d = FAR;
      for (let cx = xn - 1; cx >= 0; cx--) {
        const i = row + cx;
        d = dOpen[i] === 0 ? 0 : Math.min(FAR, d + 1);
        // Span of rock and hollow between the open sky on either side of this row.
        hWin[i] = Math.min(FAR, hWin[i] + d);
      }
    }
    // Window weight per hollow cell, then a normalized 2D box blur over hollow cells only, so windows
    // fade smoothly into backed parts of the same hollow and open sky never bleeds into a cave.
    const winF = this.winF, mask = this.winMask, tmp = this.winTmp;
    for (let i = 0; i < GW * GH; i++) {
      const hollow = !solid[i] && dOpen[i] !== 0;
      mask[i] = hollow ? 1 : 0;
      winF[i] = hollow ? 1 - smooth(WINDOW_REACH[0], WINDOW_REACH[1], hWin[i] * D) : 0;
    }
    boxBlur(winF, tmp, xn, yn, WINDOW_BLUR);
    boxBlur(mask, tmp, xn, yn, WINDOW_BLUR);
    for (let i = 0; i < GW * GH; i++) winF[i] = mask[i] > 0.001 ? Math.min(1, winF[i] / mask[i]) : 0;
    const strata = biome.palette.strata.map(hexToRgb);
    for (let cx = 0; cx < xn; cx++) {
      let top = -1;
      for (let cy = 0; cy < yn; cy++) {
        const i = cy * GW + cx;
        if (solid[i]) { if (top < 0) top = cy; continue; }
        if (top < 0 || dOpen[i] === 0) continue;
        const open = dOpen[i] === FAR ? 1 : smooth(OPEN_FADE[0], OPEN_FADE[1], dOpen[i] * D);
        const rim = dRim[i] === FAR ? 1 : smooth(RIM_FADE[0], RIM_FADE[1], dRim[i] * D);
        const win = winF[i];
        // Window: a translucent shadow, deepest along the rock (under the bridge), sky in the middle.
        const wa = WINDOW_ALPHA[0] + (WINDOW_ALPHA[1] - WINDOW_ALPHA[0]) * (1 - rim);
        const a = open * (WALL_ALPHA * (1 - win) + wa * win);
        if (a < 0.02) continue;
        const depth = (cy - top) * D;
        const k = Math.min(strata.length - 1, Math.floor(depth / STRATUM + vnoise(seed ^ 0x5a7a, cx, 0, 40) * 0.6));
        const c = strata[k];
        // Blotchy rock texture: coarse patches plus fine grain, and faint horizontal bedding.
        const blot = vnoise(seed ^ 0xca7e, cx, cy, 7) * 0.65 + vnoise(seed ^ 0x3b1f, cx, cy, 3) * 0.35;
        const grain = hash2(seed ^ 0x9a1d, cx, cy);
        const bed = 0.93 + 0.07 * Math.sin((cy * D + blot * 14) * 0.19);
        const v = (RIM_BRIGHT + (CORE_BRIGHT - RIM_BRIGHT) * rim) * (0.8 + 0.3 * blot + 0.06 * grain) * bed;
        wall[i] = pack(c[0] * v, c[1] * v, c[2] * v, a);
      }
    }
    // Dilate one cell into the rock so the upscaled wall never leaves a sky seam along rock edges.
    for (let cy = 1; cy < yn - 1; cy++) {
      for (let cx = 1; cx < xn - 1; cx++) {
        const i = cy * GW + cx;
        if (!solid[i]) continue;
        let best = 0;
        for (let k = 0; k < 4; k++) {
          const j = k === 0 ? i - 1 : k === 1 ? i + 1 : k === 2 ? i - GW : i + GW;
          if (solid[j]) continue;
          const w = wall[j];
          if (w >>> 24 > best >>> 24) best = w;
        }
        if (best) wall[i] = best;
      }
    }
    this.update(t, 0, WORLD_W - 1);
    return true;
  }

  /** Re-applies the covered test (air below the column's current top) over world columns x0..x1. */
  update(t: Terrain, x0: number, x1: number): void {
    if (!this.active) return;
    const px = t.px, th = t.h, lim = (SOLID_ALPHA << 24) >>> 0, out = this.out, wall = this.wall;
    const c0 = Math.max(0, Math.floor(x0 / D) - 1), c1 = Math.min(GW - 1, Math.min(Math.floor(t.w / D) - 1, Math.ceil(x1 / D) + 1));
    if (c1 < c0) return;
    const yn = Math.min(GH, Math.floor(th / D));
    for (let cx = c0; cx <= c1; cx++) {
      const base = (cx * D + 1) * th;
      let top = yn;
      for (let cy = 0; cy < yn; cy++) {
        if (px[base + cy * D + 1] >= lim) { top = cy; break; }
      }
      for (let cy = 0, i = cx; cy < GH; cy++, i += GW) out[i] = cy > top ? wall[i] : 0;
    }
    this.ctx.putImageData(this.img, 0, 0, c0, 0, c1 - c0 + 1, GH);
  }

  private clearImage(): void {
    this.out.fill(0);
    this.ctx.putImageData(this.img, 0, 0);
  }
}

/** Smooth value noise in [0, 1] on a lattice of `cell` cells. */
function vnoise(seed: number, x: number, y: number, cell: number): number {
  const fx = x / cell, fy = y / cell, ix = Math.floor(fx), iy = Math.floor(fy);
  let tx = fx - ix, ty = fy - iy;
  tx = tx * tx * (3 - 2 * tx);
  ty = ty * ty * (3 - 2 * ty);
  const a = hash2(seed, ix, iy), b = hash2(seed, ix + 1, iy), c = hash2(seed, ix, iy + 1), d = hash2(seed, ix + 1, iy + 1);
  const top = a + (b - a) * tx, bottom = c + (d - c) * tx;
  return top + (bottom - top) * ty;
}

/** In-place separable box blur (radius r cells) of a GW-strided field over xn × yn cells. */
function boxBlur(f: Float32Array, tmp: Float32Array, xn: number, yn: number, r: number): void {
  const n = 2 * r + 1;
  for (let cy = 0; cy < yn; cy++) {
    const row = cy * GW;
    let sum = 0;
    for (let cx = -r; cx < xn + r; cx++) {
      if (cx + r < xn) sum += f[row + cx + r];
      if (cx - r - 1 >= 0) sum -= f[row + cx - r - 1];
      if (cx >= 0 && cx < xn) tmp[cx] = sum / n;
    }
    for (let cx = 0; cx < xn; cx++) f[row + cx] = tmp[cx];
  }
  for (let cx = 0; cx < xn; cx++) {
    let sum = 0;
    for (let cy = -r; cy < yn + r; cy++) {
      if (cy + r < yn) sum += f[(cy + r) * GW + cx];
      if (cy - r - 1 >= 0) sum -= f[(cy - r - 1) * GW + cx];
      if (cy >= 0 && cy < yn) tmp[cy] = sum / n;
    }
    for (let cy = 0; cy < yn; cy++) f[cy * GW + cx] = tmp[cy];
  }
}

/** Little-endian ImageData pixel (ABGR). */
function pack(r: number, g: number, b: number, a: number): number {
  const R = Math.max(0, Math.min(255, r | 0)), G = Math.max(0, Math.min(255, g | 0)), B = Math.max(0, Math.min(255, b | 0));
  return ((Math.round(a * 255) << 24) | (B << 16) | (G << 8) | R) >>> 0;
}

/** Breadth-first distance (8-neighbour steps, in cells) through air cells from the queued seeds. */
function bfs(q: Int32Array, n: number, dist: Uint16Array, solid: Uint8Array): void {
  let head = 0;
  while (head < n) {
    const i = q[head++];
    const d = dist[i] + 1;
    const cx = i % GW;
    for (let oy = -GW; oy <= GW; oy += GW) {
      for (let ox = -1; ox <= 1; ox++) {
        if ((ox < 0 && cx === 0) || (ox > 0 && cx === GW - 1)) continue;
        const j = i + oy + ox;
        if (j < 0 || j >= dist.length || j === i || solid[j] || dist[j] <= d) continue;
        dist[j] = d;
        q[n++] = j;
      }
    }
  }
}
