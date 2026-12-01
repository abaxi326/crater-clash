/**
 * Drawable streamlines: decimated points with per-point visual weight (pull strength with soft
 * line ends) and cumulative travel time (flow speed grows with the pull), used to place the moving
 * pulses without allocating.
 */
import type { GravityBody } from '../../core/types.ts';
import type { RawLine } from './build.ts';
import { F, sample, strengthOf } from './field.ts';

/** Kept points are at least this far apart (px); lines are smooth so this is invisible. */
const DECIMATE = 5;
/** Lines fade in over this length from their far start (px). */
const FADE_IN = 90;
/** Lines that stop short of a body fade out over this length (px). */
const FADE_OUT = 40;
/** Flow speed (px/s) in the faint far field and its gain at full strength. */
const SPEED_MIN = 22;
const SPEED_GAIN = 150;
/** Lines shorter than this get no pulses. */
const PULSE_MIN_LENGTH = 70;
/**
 * Open ends (every far start, and ends on rock / at an edge / beside another line) also taper
 * their opacity to zero over this length (px). The weight fade alone bottoms out at the faintest
 * stroke, which leaves a visible hard stop where rock was later blasted away (lines are traced
 * once per game and stop on the rock as it was).
 */
const TIP = 26;
/** Black-hole rays beyond this many horizon radii are held to the faint far-field weight. */
const HOLE_RAY_REACH = 4;

function smooth01(t: number): number {
  return t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
}

/** Lines dim as they plunge toward a black hole's horizon, vanishing into the dark. */
function holeFade(bodies: readonly GravityBody[], x: number, y: number): number {
  let f = 1;
  for (const b of bodies) {
    if (b.kind !== 'blackHole') continue;
    const d = Math.hypot(x - b.x, y - b.y);
    f = Math.min(f, 0.15 + 0.85 * smooth01((d - b.radius * 1.1) / (b.radius * 3.2)));
  }
  return f;
}

/**
 * Upper weight bound for a point whose pull is dominated by a black hole: a tiny horizon with a
 * huge mu throws bright rays hundreds of px out (over 20x its radius), where they compete with the
 * aim guide. Beyond HOLE_RAY_REACH radii the bound eases down to the far-field weight, so the
 * rays read as a compact, intense vortex. 1 = no bound.
 */
function holeCap(bodies: readonly GravityBody[], x: number, y: number, mag: number): number {
  let cap = 1;
  for (const b of bodies) {
    if (b.kind !== 'blackHole') continue;
    const r = Math.hypot(x - b.x, y - b.y), d = r / b.radius;
    if (d <= HOLE_RAY_REACH) return 1;
    // 1 at the reach radius, about 0.2 (far-field weight) by 3x that distance...
    const c = 0.2 + 0.8 * (1 - smooth01((d - HOLE_RAY_REACH) / (HOLE_RAY_REACH * 2)));
    // ...applied in proportion to the hole's share of the pull (a planet's own lines stay bright).
    const share = mag > 0 ? Math.min(1, b.mu / (r * r) / mag) : 0;
    const k = 1 - share * (1 - c);
    if (k < cap) cap = k;
  }
  return cap;
}

export class FlowLine {
  /** Interleaved x, y. */
  readonly xy: Float32Array;
  readonly n: number;
  /** Visual weight 0..1 per point. */
  readonly w: Float32Array;
  /** Cumulative travel time (s) per point; tau[0] = 0. */
  readonly tau: Float32Array;
  /** Seconds between pulses (0 = no pulses) and the pulse phase offset. */
  readonly period: number;
  readonly phase: number;
  /** Opacity 0..1 per point: < 1 only on the soft taper of open (non-body) line ends. */
  readonly fade: Float32Array;

  constructor(xy: Float32Array, n: number, w: Float32Array, tau: Float32Array, period: number, phase: number, fade?: Float32Array) {
    this.xy = xy;
    this.n = n;
    this.w = w;
    this.tau = tau;
    this.period = period;
    this.phase = phase;
    this.fade = fade ?? new Float32Array(n).fill(1);
  }

  /** Position at travel time t (clamped to the line), written to out[o], out[o + 1]. */
  pointAt(t: number, out: Float32Array, o: number): void {
    const xy = this.xy, tau = this.tau, last = this.n - 1;
    const i = this.indexAt(t);
    if (i >= last) { out[o] = xy[last * 2]; out[o + 1] = xy[last * 2 + 1]; return; }
    let f = (t - tau[i]) / (tau[i + 1] - tau[i] || 1);
    f = f < 0 ? 0 : f > 1 ? 1 : f;
    out[o] = xy[i * 2] + (xy[i * 2 + 2] - xy[i * 2]) * f;
    out[o + 1] = xy[i * 2 + 1] + (xy[i * 2 + 3] - xy[i * 2 + 1]) * f;
  }

  /** Index of the last point with tau ≤ t (binary search). */
  indexAt(t: number): number {
    const tau = this.tau;
    let lo = 0, hi = this.n - 1;
    if (t >= tau[hi]) return hi;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (tau[mid] <= t) lo = mid; else hi = mid;
    }
    return lo;
  }

  /** Appends the sub-polyline between travel times a < b to the current path. */
  span(ctx: CanvasRenderingContext2D, a: number, b: number): void {
    const xy = this.xy, tau = this.tau, last = this.n - 1;
    let i = this.indexAt(a);
    const j = this.indexAt(b);
    let f = i < last ? (a - tau[i]) / (tau[i + 1] - tau[i] || 1) : 0;
    ctx.moveTo(xy[i * 2] + (i < last ? (xy[i * 2 + 2] - xy[i * 2]) * f : 0), xy[i * 2 + 1] + (i < last ? (xy[i * 2 + 3] - xy[i * 2 + 1]) * f : 0));
    for (i = i + 1; i <= j; i++) ctx.lineTo(xy[i * 2], xy[i * 2 + 1]);
    if (j < last) {
      f = (b - tau[j]) / (tau[j + 1] - tau[j] || 1);
      ctx.lineTo(xy[j * 2] + (xy[j * 2 + 2] - xy[j * 2]) * f, xy[j * 2 + 1] + (xy[j * 2 + 3] - xy[j * 2 + 1]) * f);
    }
  }
}

export function prepareLines(raw: readonly RawLine[], bodies: readonly GravityBody[], swirl: boolean, rand: () => number): FlowLine[] {
  const out: FlowLine[] = [];
  for (const r of raw) {
    const p = r.pts;
    // Decimate (always keep both ends).
    const keep: number[] = [p[0], p[1]];
    let lx = p[0], ly = p[1];
    for (let i = 2; i < p.length - 2; i += 2) {
      if (Math.hypot(p[i] - lx, p[i + 1] - ly) >= DECIMATE) {
        keep.push(p[i], p[i + 1]);
        lx = p[i]; ly = p[i + 1];
      }
    }
    keep.push(p[p.length - 2], p[p.length - 1]);
    const n = keep.length / 2;
    const xy = Float32Array.from(keep);
    const s = new Float32Array(n), st = new Float32Array(n), cap = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      if (i > 0) s[i] = s[i - 1] + Math.hypot(xy[i * 2] - xy[i * 2 - 2], xy[i * 2 + 1] - xy[i * 2 - 1]);
      sample(bodies, xy[i * 2], xy[i * 2 + 1], swirl);
      st[i] = strengthOf(F.mag);
      cap[i] = holeCap(bodies, xy[i * 2], xy[i * 2 + 1], F.mag);
    }
    const len = s[n - 1];
    const w = new Float32Array(n), tau = new Float32Array(n), fade = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const fin = smooth01(s[i] / FADE_IN);
      const fout = r.end === 'body' ? 1 : smooth01((len - s[i]) / FADE_OUT);
      const x = xy[i * 2], y = xy[i * 2 + 1];
      w[i] = Math.min(0.12 + 0.88 * st[i] ** 1.6, cap[i]) * fin * fout * holeFade(bodies, x, y);
      fade[i] = smooth01(s[i] / TIP) * (r.end === 'body' ? 1 : smooth01((len - s[i]) / TIP));
      if (i > 0) {
        const sm = (st[i] + st[i - 1]) * 0.5;
        tau[i] = tau[i - 1] + (s[i] - s[i - 1]) / (SPEED_MIN + SPEED_GAIN * sm ** 1.6);
      }
    }
    const period = len >= PULSE_MIN_LENGTH ? 2.6 + rand() * 1.8 : 0;
    out.push(new FlowLine(xy, n, w, tau, period, rand() * 10, fade));
  }
  return out;
}
