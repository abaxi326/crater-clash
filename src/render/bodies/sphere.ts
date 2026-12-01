/**
 * A lit, slowly rotating sphere sprite. Everything that depends only on the screen position
 * (normal, lighting, rim, specular, tangent frame for bump lighting) is precomputed per pixel at
 * build time; a rotation update is then a texture lookup + a few multiply-adds per pixel and
 * only runs when the surface has turned by at least one texel.
 */
import { clamp01, smoothstep, TAU } from '../../core/math.ts';
import { ctx2d, makeCanvas } from '../terrainLayer.ts';
import type { BodyLook } from './looks.ts';
import type { SurfaceMap } from './surfaces.ts';

/** Light direction in screen space (from the upper left, toward the viewer). Shared by all bodies. */
export const LIGHT = (() => {
  const x = -0.8, y = -0.42, z = 0.43, m = Math.hypot(x, y, z);
  return { x: x / m, y: y / m, z: z / m };
})();

export class SphereSprite {
  readonly canvas: HTMLCanvasElement;
  /** Sprite size in px and world radius covered by the sprite (disc + halo). */
  readonly size: number;
  readonly extent: number;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly img: ImageData;
  private readonly map: SurfaceMap;
  private readonly look: BodyLook;
  private readonly radius: number;
  private readonly ss: number;
  private readonly haloScale: number;
  // Per-pixel tables, filled by build().
  private n = 0;
  private pix = new Int32Array(0);
  private col = new Int32Array(0);
  private row = new Int32Array(0);
  private diff = new Float32Array(0);
  private le = new Float32Array(0);
  private ld = new Float32Array(0);
  private spec = new Float32Array(0);
  private rim = new Float32Array(0);
  private limb = new Float32Array(0);
  private cover = new Float32Array(0);
  private halo = new Float32Array(0);
  private bx0 = 0;
  private bw = 1;
  private lastShift = -1;
  private uploaded = false;

  /** Cheap: allocates the sprite; run build() to completion before drawing. */
  constructor(look: BodyLook, map: SurfaceMap, radius: number, ss: number, haloScale: number) {
    this.look = look;
    this.map = map;
    this.radius = radius;
    this.ss = ss;
    this.haloScale = haloScale;
    this.extent = radius * haloScale;
    this.size = Math.ceil(this.extent * 2 * ss);
    this.canvas = makeCanvas(this.size, this.size);
    this.ctx = ctx2d(this.canvas);
    this.img = this.ctx.createImageData(this.size, this.size);
  }

  /**
   * Precomputes the per-pixel tables in slices (yields every few thousand pixels so a game start
   * can spread the work over frames), then shades and uploads the first frame.
   */
  *build(): Generator<void, void, void> {
    const look = this.look, map = this.map, haloScale = this.haloScale;
    const S = this.size, c = S / 2, pr = this.radius * this.ss;
    const L = LIGHT;
    const ca = Math.cos(look.axis), sa = Math.sin(look.axis);
    // Body-frame light (rotated by -axis around the view axis).
    const lbx = L.x * ca + L.y * sa, lby = -L.x * sa + L.y * ca, lbz = L.z;
    // Half vector for the specular glint (viewer along +z).
    const hm = Math.hypot(L.x, L.y, L.z + 1);
    const hx = L.x / hm, hy = L.y / hm, hz = (L.z + 1) / hm;
    const lxy = Math.hypot(L.x, L.y);
    const discPx: number[] = [];
    const data = this.img.data;
    const atmo = look.atmo;
    const isGas = look.style === 'gas';
    for (let y = 0; y < S; y++) {
      if ((y & 31) === 31) yield;
      for (let x = 0; x < S; x++) {
        const dx = (x + 0.5 - c) / pr, dy = (y + 0.5 - c) / pr;
        const d = Math.sqrt(dx * dx + dy * dy);
        const cover = clamp01((1 - d) * pr + 0.5);
        // Outer atmosphere haze (static), brighter on the lit side.
        const side = d > 0 ? clamp01(((dx * L.x + dy * L.y) / (d * lxy)) * 0.5 + 0.5) : 1;
        const fall = Math.exp(-Math.max(0, d - 1) * (isGas ? 9 : 7.5));
        const edgeFade = smoothstep(haloScale, 1 + (haloScale - 1) * 0.4, d);
        const glow = d >= 1 - 1 / pr ? look.atmoStrength * fall * edgeFade * (0.06 + 0.94 * side * side) * 0.75 : 0;
        const o = (y * S + x) * 4;
        data[o] = atmo[0];
        data[o + 1] = atmo[1];
        data[o + 2] = atmo[2];
        data[o + 3] = glow * 255;
        if (cover > 0) discPx.push(y * S + x, cover * 1000, glow * 1000);
      }
    }
    const n = discPx.length / 3;
    this.n = n;
    this.pix = new Int32Array(n);
    this.col = new Int32Array(n);
    this.row = new Int32Array(n);
    this.diff = new Float32Array(n);
    this.le = new Float32Array(n);
    this.ld = new Float32Array(n);
    this.spec = new Float32Array(n);
    this.rim = new Float32Array(n);
    this.limb = new Float32Array(n);
    this.cover = new Float32Array(n);
    this.halo = new Float32Array(n);
    let minX = S, maxX = 0;
    for (let k = 0; k < n; k++) {
      if ((k & 8191) === 8191) yield;
      const p = discPx[k * 3];
      const x = p % S, y = (p - x) / S;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      let nx = (x + 0.5 - c) / pr, ny = (y + 0.5 - c) / pr;
      const d = Math.sqrt(nx * nx + ny * ny);
      if (d > 0.999) { nx *= 0.999 / d; ny *= 0.999 / d; }
      const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
      const bx = nx * ca + ny * sa, by = -nx * sa + ny * ca, bz = nz;
      const lat = Math.asin(Math.max(-1, Math.min(1, by)));
      let lon = Math.atan2(bx, bz);
      if (lon < 0) lon += TAU;
      const sl = Math.sin(lat), cl = Math.cos(lat), so = Math.sin(lon), co = Math.cos(lon);
      this.pix[k] = p;
      this.col[k] = Math.floor((lon / TAU) * map.tw) % map.tw;
      this.row[k] = Math.min(map.th - 1, Math.floor((lat / Math.PI + 0.5) * map.th)) * map.tw;
      this.diff[k] = nx * L.x + ny * L.y + nz * L.z;
      // Tangent frame in body space: east = d p/d lon, down = d p/d lat.
      this.le[k] = (co * lbx - so * lbz) / 127;
      this.ld[k] = (-sl * so * lbx + cl * lby - sl * co * lbz) / 127;
      const nh = Math.max(0, nx * hx + ny * hy + nz * hz);
      this.spec[k] = Math.pow(nh, 70) * 0.75 + Math.pow(nh, 12) * 0.07;
      const fres = Math.pow(1 - nz, 2.6);
      this.rim[k] = fres * look.atmoStrength * (0.12 + 0.88 * smoothstep(-0.35, 0.5, this.diff[k]));
      this.limb[k] = isGas ? 0.42 + 0.5 * Math.pow(nz, 0.6) : 0.82 + 0.2 * Math.pow(nz, 0.4);
      this.cover[k] = discPx[k * 3 + 1] / 1000;
      this.halo[k] = discPx[k * 3 + 2] / 1000;
    }
    this.bx0 = Math.max(0, minX);
    this.bw = Math.max(1, maxX - minX + 1);
    yield;
    this.update(0);
  }

  /** Re-shades the disc for a rotation (turns); cheap no-op until the shift reaches a new texel. */
  update(turns: number): void {
    const map = this.map, tw = map.tw;
    let shift = Math.floor((turns - Math.floor(turns)) * tw);
    if (shift >= tw) shift = 0;
    if (shift === this.lastShift) return;
    this.lastShift = shift;
    const look = this.look, data = this.img.data;
    const rgb = map.rgb, sm = map.spec, em = map.emit, gu = map.gu, gv = map.gv;
    const style = look.style;
    const lo = style === 'moon' ? -0.03 : style === 'gas' ? -0.22 : -0.16;
    const hi = style === 'moon' ? 0.16 : style === 'gas' ? 0.62 : 0.5;
    const ar = look.atmo[0], ag = look.atmo[1], ab = look.atmo[2];
    const er = look.emit ? look.emit[0] : 0, eg = look.emit ? look.emit[1] : 0, eb = look.emit ? look.emit[2] : 0;
    const amb = style === 'moon' ? 0.07 : 0.045;
    for (let k = 0; k < this.n; k++) {
      let u = this.col[k] + shift;
      if (u >= tw) u -= tw;
      const t = this.row[k] + u;
      const dl = this.diff[k] - gu[t] * this.le[k] - gv[t] * this.ld[k];
      const lit = smoothstep(lo, hi, dl) * (0.42 + 0.5 * (dl > 0 ? dl : 0));
      const night = smoothstep(0.05, -0.25, this.diff[k]);
      const shade = (lit + amb) * this.limb[k];
      const s = (sm[t] / 255) * this.spec[k] * lit * 255;
      const e = (em[t] / 255) * night;
      const rim = this.rim[k] * 0.9;
      const t3 = t * 3, o = this.pix[k] * 4;
      const cv = this.cover[k];
      data[o] = rgb[t3] * shade + s + er * e + ar * rim;
      data[o + 1] = rgb[t3 + 1] * shade + s + eg * e + ag * rim;
      data[o + 2] = rgb[t3 + 2] * shade + s * 1.05 + eb * e + ab * rim;
      data[o + 3] = (cv + (1 - cv) * this.halo[k]) * 255;
    }
    // First upload includes the static halo; later ones only the disc.
    if (this.uploaded) this.ctx.putImageData(this.img, 0, 0, this.bx0, this.bx0, this.bw, this.bw);
    else this.ctx.putImageData(this.img, 0, 0);
    this.uploaded = true;
  }
}
