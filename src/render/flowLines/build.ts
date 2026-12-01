/**
 * Evenly spaced streamlines of the bodies' pull (simplified Jobard-Lefebvre): lines are seeded around
 * each body and traced outward against the pull, then gaps are filled by seeding perpendicular to
 * existing lines. The local separation shrinks with the pull (sep ∝ 1/√|a|, i.e. ∝ distance for a
 * single body), so radial lines stay evenly spaced all the way into a well and stronger bodies
 * gather more lines. An occupancy grid keeps lines from bunching or touching.
 */
import { WORLD_W } from '../../core/constants.ts';
import type { GravityBody } from '../../core/types.ts';
import { F, sample } from './field.ts';

export interface BuildParams {
  /** sep = clamp(sepK / √|a|, sepMin, sepMax) in world px. */
  sepK: number;
  sepMin: number;
  sepMax: number;
  /** Every body gets at least about this many lines (caps sep at 2π·d / minLines near small bodies). */
  minLines: number;
  /** A line stops when it comes within dtest × sep of another line. */
  dtest: number;
  /** Decorative inward swirl around black holes. */
  swirl: boolean;
}

/**
 * Coarse rock mask (1 = solid within the cell or right next to it). Lines stop on real rock, so a
 * line passing beneath a floating asteroid keeps going (a per-column 'ground height' would cut it).
 */
export interface SolidMask {
  cell: number;
  cols: number;
  rows: number;
  data: Uint8Array;
}

/**
 * Builds a SolidMask from a column-major ARGB bitmap (Terrain.px layout: px[x * h + y], solid when
 * alpha ≥ minAlpha), dilated by one cell for a small margin. One linear pass over the bitmap.
 */
export function buildSolidMask(w: number, h: number, px: Uint32Array, minAlpha: number, cell: number): SolidMask {
  const cols = Math.ceil(w / cell), rows = Math.ceil(h / cell);
  const raw = new Uint8Array(cols * rows);
  const rowOff = new Int32Array(h);
  for (let y = 0; y < h; y++) rowOff[y] = ((y / cell) | 0) * cols;
  const lim = (minAlpha << 24) >>> 0;
  for (let x = 0; x < w; x++) {
    const base = x * h, cx = (x / cell) | 0;
    for (let y = 0; y < h; y++) {
      if (px[base + y] >= lim) raw[rowOff[y] + cx] = 1;
    }
  }
  const data = new Uint8Array(cols * rows);
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      if (!raw[cy * cols + cx]) continue;
      for (let dy = -1; dy <= 1; dy++) {
        const y = cy + dy;
        if (y < 0 || y >= rows) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const x = cx + dx;
          if (x >= 0 && x < cols) data[y * cols + x] = 1;
        }
      }
    }
  }
  return { cell, cols, rows, data };
}

/** A finished streamline, ordered from its far start to its end (a body, rock, an edge…). */
export interface RawLine {
  /** Interleaved x, y (dense: one point per trace step). */
  pts: number[];
  /** Why the line ended at its far end ('body' = it reached a body). */
  end: 'body' | 'edge' | 'near' | 'stall';
}

/** Lines end this far out from a body's centre (× radius). */
export const BODY_STOP = 1.08;
const CELL = 16;
const MIN_PULL = 0.5;
const MAX_STEPS = 2400;
const MAX_LINES = 700;
/** Lines shorter than this (px) are dropped. */
const MIN_LENGTH = 26;

class Occupancy {
  readonly cols: number;
  readonly rows: number;
  readonly head: Int32Array;
  next = new Int32Array(4096);
  xs = new Float32Array(4096);
  ys = new Float32Array(4096);
  count = 0;

  readonly top: number;

  constructor(top: number, bottom: number) {
    this.top = top;
    this.cols = Math.ceil(WORLD_W / CELL) + 1;
    this.rows = Math.ceil((bottom - top) / CELL) + 1;
    this.head = new Int32Array(this.cols * this.rows).fill(-1);
  }

  add(x: number, y: number): void {
    const cx = Math.floor(x / CELL), cy = Math.floor((y - this.top) / CELL);
    if (cx < 0 || cy < 0 || cx >= this.cols || cy >= this.rows) return;
    if (this.count === this.xs.length) {
      const n = this.count * 2;
      const nx = new Int32Array(n); nx.set(this.next); this.next = nx;
      const xs = new Float32Array(n); xs.set(this.xs); this.xs = xs;
      const ys = new Float32Array(n); ys.set(this.ys); this.ys = ys;
    }
    const i = this.count++, c = cy * this.cols + cx;
    this.xs[i] = x; this.ys[i] = y;
    this.next[i] = this.head[c];
    this.head[c] = i;
  }

  /** True when some stored point lies within r of (x, y). */
  near(x: number, y: number, r: number): boolean {
    const r2 = r * r;
    const x0 = Math.max(0, Math.floor((x - r) / CELL)), x1 = Math.min(this.cols - 1, Math.floor((x + r) / CELL));
    const y0 = Math.max(0, Math.floor((y - r - this.top) / CELL)), y1 = Math.min(this.rows - 1, Math.floor((y + r - this.top) / CELL));
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        for (let i = this.head[cy * this.cols + cx]; i >= 0; i = this.next[i]) {
          const dx = this.xs[i] - x, dy = this.ys[i] - y;
          if (dx * dx + dy * dy < r2) return true;
        }
      }
    }
    return false;
  }
}

/** Base-2 radical inverse (van der Corput): a well-spread visiting order for evenly spaced seeds. */
function radicalInverse(i: number): number {
  let r = 0, f = 0.5;
  for (; i > 0; i >>= 1, f *= 0.5) if (i & 1) r += f;
  return r;
}

export class StreamlineBuilder {
  private readonly grid: Occupancy;
  private readonly bodies: readonly GravityBody[];
  /** Rock (lines stop on it); null = no terrain. */
  private readonly solid: SolidMask | null;
  private readonly p: BuildParams;
  private readonly top: number;
  private readonly bottom: number;

  constructor(bodies: readonly GravityBody[], solid: SolidMask | null, p: BuildParams, top: number, bottom: number) {
    this.bodies = bodies;
    this.solid = solid;
    this.p = p;
    this.top = top;
    this.bottom = bottom;
    this.grid = new Occupancy(top, bottom);
  }

  /** Local separation at the last sample() point (uses F.mag and F.center). */
  private sep(): number {
    const s = Math.min(this.p.sepK / Math.sqrt(Math.max(F.mag, 1e-6)), (F.center * Math.PI * 2) / this.p.minLines);
    return s < this.p.sepMin ? this.p.sepMin : s > this.p.sepMax ? this.p.sepMax : s;
  }

  /** Sky test: inside the world band, clear of rock, outside every body's stop radius. */
  private free(x: number, y: number): boolean {
    if (x < 0 || x > WORLD_W || y < this.top || y > this.bottom) return false;
    const m = this.solid;
    if (m) {
      const cx = Math.floor(x / m.cell), cy = Math.floor(y / m.cell);
      if (cx >= 0 && cy >= 0 && cx < m.cols && cy < m.rows && m.data[cy * m.cols + cx]) return false;
    }
    for (const b of this.bodies) {
      const dx = x - b.x, dy = y - b.y, r = b.radius * BODY_STOP;
      if (dx * dx + dy * dy < r * r) return false;
    }
    return true;
  }

  /**
   * Traces from (x, y) with the pull (sgn +1) or against it (-1), appending points to `out`
   * (excluding the start). Returns why it stopped.
   */
  private trace(x: number, y: number, sgn: number, out: number[]): RawLine['end'] {
    const bodies = this.bodies, swirl = this.p.swirl, dtest = this.p.dtest;
    let pdx = 0, pdy = 0;
    // F always holds the sample at (x, y) at the top of the loop (the end-of-step sample is reused).
    sample(bodies, x, y, swirl);
    for (let i = 0; i < MAX_STEPS; i++) {
      if (F.mag < MIN_PULL) return 'stall';
      const d1x = F.dx * sgn, d1y = F.dy * sgn;
      // Saddle between bodies: the direction flips; stop rather than zig-zag.
      if (i > 0 && d1x * pdx + d1y * pdy < 0.6) return 'stall';
      const h = Math.min(3.6, Math.max(1.1, F.near * 0.08));
      sample(bodies, x + d1x * h * 0.5, y + d1y * h * 0.5, swirl);
      const nx = x + F.dx * sgn * h, ny = y + F.dy * sgn * h;
      pdx = d1x; pdy = d1y;
      // Reached a body: end exactly on its stop circle.
      for (const b of bodies) {
        const ox = nx - b.x, oy = ny - b.y, r = b.radius * BODY_STOP;
        if (ox * ox + oy * oy < r * r) {
          const d = Math.hypot(x - b.x, y - b.y) || 1;
          out.push(b.x + ((x - b.x) / d) * r, b.y + ((y - b.y) / d) * r);
          return 'body';
        }
      }
      if (!this.free(nx, ny)) return 'edge';
      sample(bodies, nx, ny, swirl);
      if (this.grid.near(nx, ny, this.sep() * dtest)) return 'near';
      out.push(nx, ny);
      x = nx; y = ny;
    }
    return 'stall';
  }

  private lines: RawLine[] = [];

  /** Traces both ways from a seed and stores the line if it is long enough. */
  private grow(x: number, y: number, forward: boolean): RawLine | null {
    const back: number[] = [];
    this.trace(x, y, -1, back);
    const fwd: number[] = [];
    const end = forward ? this.trace(x, y, 1, fwd) : 'body';
    const pts: number[] = [];
    for (let i = back.length - 2; i >= 0; i -= 2) pts.push(back[i], back[i + 1]);
    pts.push(x, y);
    for (let i = 0; i < fwd.length; i++) pts.push(fwd[i]);
    let len = 0;
    for (let i = 2; i < pts.length; i += 2) len += Math.hypot(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1]);
    if (len < MIN_LENGTH) return null;
    for (let i = 0; i < pts.length; i += 2) this.grid.add(pts[i], pts[i + 1]);
    const line: RawLine = { pts, end };
    this.lines.push(line);
    return line;
  }

  private trySeed(x: number, y: number, forward: boolean): void {
    if (this.lines.length >= MAX_LINES || !this.free(x, y)) return;
    sample(this.bodies, x, y, this.p.swirl);
    if (F.mag < MIN_PULL || this.grid.near(x, y, this.sep() * 0.92)) return;
    this.grow(x, y, forward);
  }

  build(rand: () => number): RawLine[] {
    const it = this.steps(rand);
    for (let r = it.next(); ; r = it.next()) if (r.done) return r.value;
  }

  /**
   * The same build as a generator that yields after every seed attempt (each well under a
   * millisecond), so a caller can spread it over frames (see FlowLines' sliced tier builds).
   */
  *steps(rand: () => number): Generator<void, RawLine[], void> {
    // 1. Lines into each body: seeds evenly spaced on a circle just outside the stop radius, traced
    //    outward against the pull. Bodies take turns (strongest first in each round, seeds in a
    //    spread-out order) so a small moon still claims its own basin before a giant's lines fill it.
    const order = [...this.bodies].sort((a, b) => b.mu - a.mu);
    const seeds = order.map(b => {
      const r0 = b.radius * BODY_STOP + 1.5;
      sample(this.bodies, b.x + r0, b.y, this.p.swirl);
      const n = Math.max(3, Math.round((Math.PI * 2 * r0) / this.sep()));
      const rot = rand() * Math.PI * 2;
      const idx = Array.from({ length: n }, (_, k) => k).sort((a, c) => radicalInverse(a) - radicalInverse(c));
      return idx.map(k => [b.x + Math.cos(rot + (k / n) * Math.PI * 2) * r0, b.y + Math.sin(rot + (k / n) * Math.PI * 2) * r0]);
    });
    const rounds = Math.max(...seeds.map(s => s.length));
    for (let k = 0; k < rounds; k++) {
      for (const list of seeds) if (k < list.length) { this.trySeed(list[k][0], list[k][1], false); yield; }
    }
    // 2. Fill the gaps: seeds one separation to either side of every existing line.
    const self = this;
    function* fill(from: number): Generator<void, void, void> {
      for (let li = from; li < self.lines.length && self.lines.length < MAX_LINES; li++) {
        const pts = self.lines[li].pts;
        for (let i = 2; i < pts.length - 2; i += 8) {
          const x = pts[i], y = pts[i + 1];
          let tx = pts[i + 2] - pts[i - 2], ty = pts[i + 3] - pts[i - 1];
          const tl = Math.hypot(tx, ty) || 1;
          tx /= tl; ty /= tl;
          sample(self.bodies, x, y, self.p.swirl);
          const s = self.sep();
          self.trySeed(x - ty * s, y + tx * s, true);
          self.trySeed(x + ty * s, y - tx * s, true);
          yield;
        }
      }
    }
    yield* fill(0);
    // 3. Regions no line reached (cut off by rock or the edges): coarse grid seeds.
    const step = this.p.sepMax;
    for (let y = this.top + step * 0.5; y < this.bottom; y += step) {
      for (let x = step * 0.5; x < WORLD_W; x += step) {
        const before = this.lines.length;
        this.trySeed(x, y, true);
        if (this.lines.length > before) yield* fill(before);
        yield;
      }
    }
    return this.lines;
  }
}
