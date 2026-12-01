/**
 * Shared physics: the flight integrator (exact for constant acceleration, velocity Verlet once
 * Gravity Well bodies add their pull), swept collision against terrain, tanks and celestial bodies,
 * ballistic tracing (aim guide + CPU planning use the very same code as real shots), and tank/ground
 * helpers. Allocation-free in the hot paths.
 */
import {
  BANK_SHOT_BONUS, EDGE_PADDING, EVENT_HORIZON_BONUS, EVENT_HORIZON_RANGE, LONG_SHOT_BONUS, LONG_SHOT_DISTANCE,
  MAX_CLIMB_SLOPE, MAX_SUBSTEP, ORBIT_ANGLE, ORBIT_BONUS, ORBIT_RANGE, OUT_OF_BOUNDS_MARGIN, SKILL_BONUS_CAP,
  SLINGSHOT_BONUS, SLINGSHOT_MAX, SLINGSHOT_MIN_TURN, SLINGSHOT_RANGE, TANK_CENTER_HEIGHT, TANK_HALF_WIDTH, TANK_HIT_RADIUS, WIND_ACCEL,
  WORLD_H, WORLD_W,
} from '../core/constants.ts';
import { bodyAccel } from '../core/gravity.ts';
import type { Vec2 } from '../core/math.ts';
import type { GravityBody, SkillKind, TankState } from '../core/types.ts';
import type { WeaponDef } from '../core/weapons.ts';
import type { Terrain } from './terrain.ts';

/** Projectiles cannot hit their own tank during their first OWNER_IMMUNITY seconds. */
export const OWNER_IMMUNITY = 0.15;

export interface Body { x: number; y: number; vx: number; vy: number }

/** Exact integration for constant acceleration: identical results for any step split (up to rounding). */
export function integrate(b: Body, ax: number, ay: number, dt: number): void {
  const hdt2 = 0.5 * dt * dt;
  b.x += b.vx * dt + ax * hdt2;
  b.y += b.vy * dt + ay * hdt2;
  b.vx += ax * dt;
  b.vy += ay * dt;
}

/** Shared empty body list (classic games). */
export const NO_BODIES: readonly GravityBody[] = [];

const g0: Vec2 = { x: 0, y: 0 };
const g1: Vec2 = { x: 0, y: 0 };

/**
 * One flight step: constant base acceleration (ax, ay) plus the celestial bodies' pull.
 * Without bodies this is exactly integrate(). With bodies it is velocity Verlet (symplectic: orbits
 * neither spiral in nor fly off over the projectile lifetime). Every flight (live projectiles, aim
 * guide, CPU planning) goes through here, so equal inputs give bit-identical paths.
 * `pull` (optional cache): on entry the bodies' pull at (b.x, b.y), on exit the pull at the new position
 * (saves one bodyAccel per step in long traces; bodyAccel is pure, so the result is identical; the cache
 * always holds the unscaled pull).
 * `k`: the weapon's gravity weight (WeaponDef.bodyPull), multiplying the bodies' pull (not base gravity).
 */
export function stepFlight(b: Body, ax: number, ay: number, bodies: readonly GravityBody[], dt: number, pull?: Vec2,
  k = 1): void {
  if (bodies.length === 0) { integrate(b, ax, ay, dt); return; }
  const p0 = pull ?? bodyAccel(bodies, b.x, b.y, g0);
  const p0x = p0.x * k, p0y = p0.y * k;
  const hdt2 = 0.5 * dt * dt;
  b.x += b.vx * dt + (ax + p0x) * hdt2;
  b.y += b.vy * dt + (ay + p0y) * hdt2;
  const p1 = bodyAccel(bodies, b.x, b.y, pull ?? g1);
  b.vx += (ax + 0.5 * (p0x + p1.x * k)) * dt;
  b.vy += (ay + 0.5 * (p0y + p1.y * k)) * dt;
}

export interface BodyContact {
  /** The struck body (null = none). */
  body: GravityBody | null;
  /** Segment parameter of the first contact in [0, 1]. */
  t: number;
  /** Contact point on the body's surface. */
  x: number;
  y: number;
}

export const makeBodyContact = (): BodyContact => ({ body: null, t: 1, x: 0, y: 0 });

/**
 * Swept test of the segment (x0,y0)→(x1,y1) against every body's solid circle (the continuous form of
 * bodyAt() along the segment). Reports the earliest contact; a start inside a body is contact at t = 0.
 */
export function sweepBodies(bodies: readonly GravityBody[], x0: number, y0: number, x1: number, y1: number,
  out: BodyContact): boolean {
  out.body = null;
  out.t = 2;
  const dx = x1 - x0, dy = y1 - y0;
  const a = dx * dx + dy * dy;
  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    const fx = x0 - b.x, fy = y0 - b.y;
    const c = fx * fx + fy * fy - b.radius * b.radius;
    let t: number;
    if (c <= 0) {
      t = 0;
    } else {
      if (a === 0) continue;
      const hb = fx * dx + fy * dy;
      if (hb >= 0) continue; // moving away
      const disc = hb * hb - a * c;
      if (disc < 0) continue;
      t = (-hb - Math.sqrt(disc)) / a;
      if (t > 1) continue;
    }
    if (t < out.t) { out.t = t; out.body = b; }
  }
  if (!out.body) { out.t = 1; return false; }
  const b = out.body;
  let cx = x0 + dx * out.t - b.x, cy = y0 + dy * out.t - b.y;
  const len = Math.hypot(cx, cy);
  if (len > 1e-9) { cx *= b.radius / len; cy *= b.radius / len; } else { cx = 0; cy = -b.radius; }
  out.x = b.x + cx;
  out.y = b.y + cy;
  return true;
}

/** Horizontal acceleration from wind for a weapon. */
export const windAccel = (weapon: WeaponDef, wind: number): number => wind * WIND_ACCEL * weapon.windScale;
/** Vertical acceleration from gravity for a weapon. */
export const gravityAccel = (weapon: WeaponDef, gravity: number): number => gravity * weapon.gravityScale;

/**
 * Beyond the left/right/bottom removal margin. The sky is unbounded on planet surfaces; in interspace
 * (`top` = true: floating rocks, no floor) the margin applies on every side, top included.
 */
export const outOfWorld = (x: number, y: number, top = false): boolean =>
  x < -OUT_OF_BOUNDS_MARGIN || x > WORLD_W + OUT_OF_BOUNDS_MARGIN || y > WORLD_H + OUT_OF_BOUNDS_MARGIN ||
  (top && y < -OUT_OF_BOUNDS_MARGIN);

/** Interspace battlefield (Gravity Well floating rocks): no floor below the world, so the void is open on every side. */
export const isInterspace = (terrain: Terrain): boolean => !terrain.floor;

// --- Swept collision --------------------------------------------------------------

/** Cached tank hit circles for one substep (avoid recomputing tankCenter per sample). */
export class TankTargets {
  readonly cx = new Float64Array(2);
  readonly cy = new Float64Array(2);
  readonly alive = new Uint8Array(2);

  refresh(tanks: readonly TankState[]): void {
    for (let i = 0; i < 2; i++) {
      const t = tanks[i];
      // tankCenter() inlined (hullPoint at TANK_CENTER_HEIGHT) to stay allocation-free per substep.
      this.cx[i] = t.x + TANK_CENTER_HEIGHT * Math.sin(t.tilt);
      this.cy[i] = t.y - TANK_CENTER_HEIGHT * Math.cos(t.tilt);
      this.alive[i] = t.alive ? 1 : 0;
    }
  }
}

export const CONTACT_NONE = 0;
export const CONTACT_TERRAIN = 1;
export const CONTACT_TANK = 2;

export interface Contact {
  kind: number;
  /** Contact sample. */
  x: number;
  y: number;
  /** Last free sample before the contact (where the body can safely be put back). */
  fx: number;
  fy: number;
  /** Tank index for CONTACT_TANK, else -1. */
  tank: number;
}

export const makeContact = (): Contact => ({ kind: CONTACT_NONE, x: 0, y: 0, fx: 0, fy: 0, tank: -1 });

/**
 * Samples the segment (x0,y0)→(x1,y1) at ≤ stepPx spacing (excluding the start) and reports the first
 * contact with a tank hit circle (skipping `ignoreTank`) or solid terrain. Returns true on contact.
 */
export function sweep(
  terrain: Terrain, targets: TankTargets | null, x0: number, y0: number, x1: number, y1: number,
  ignoreTank: number, checkTerrain: boolean, out: Contact, stepPx = 1,
): boolean {
  const dx = x1 - x0, dy = y1 - y0;
  const n = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / stepPx));
  const r2 = TANK_HIT_RADIUS * TANK_HIT_RADIUS;
  let fx = x0, fy = y0;
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const x = x0 + dx * t, y = y0 + dy * t;
    if (targets) {
      for (let k = 0; k < 2; k++) {
        if (k === ignoreTank || !targets.alive[k]) continue;
        const ex = x - targets.cx[k], ey = y - targets.cy[k];
        if (ex * ex + ey * ey < r2) {
          out.kind = CONTACT_TANK; out.x = x; out.y = y; out.fx = fx; out.fy = fy; out.tank = k;
          return true;
        }
      }
    }
    if (checkTerrain && terrain.isSolid(x, y)) {
      out.kind = CONTACT_TERRAIN; out.x = x; out.y = y; out.fx = fx; out.fy = fy; out.tank = -1;
      return true;
    }
    fx = x; fy = y;
  }
  out.kind = CONTACT_NONE;
  out.tank = -1;
  return false;
}

// --- Skill-shot tracking -------------------------------------------------------------
//
// One FlightSkill per projectile (live shots, aim guide, CPU traces share the code). Fragments copy their
// parent's record. The Game merges every projectile's record into the shot's record (see DESIGN §4).

/** Bodies tracked per flight (a game has at most 5). */
export const SKILL_MAX_BODIES = 8;
const TWO_PI = Math.PI * 2;

export class FlightSkill {
  /** Bit mask of body indices the flight slingshotted round (turned ≥ SLINGSHOT_MIN_TURN within SLINGSHOT_RANGE × radius). */
  sling = 0;
  /** Largest |signed heading change| on one pass within ORBIT_RANGE × radius of one body (radians). */
  orbit = 0;
  /** Closest committed black-hole approach (distance from centre / radius); Infinity = none. */
  bh = Infinity;
  /** Closest approach still falling in (committed once it recedes or the flight ends elsewhere). */
  bhPending = Infinity;
  /** Flight path length (world units). */
  path = 0;
  /** Per body: signed heading change on the current pass within SLINGSHOT_RANGE (reset on exit). */
  private readonly slingTurn = new Float64Array(SKILL_MAX_BODIES);
  /** Per body: signed heading change on the current pass within ORBIT_RANGE (reset on exit). */
  private readonly orbitTurn = new Float64Array(SKILL_MAX_BODIES);
  /** Heading at the end of the previous step (NaN = none yet; used when a caller gives no start velocity). */
  private lastHeading = NaN;

  reset(): void {
    this.sling = 0; this.orbit = 0; this.bh = Infinity; this.bhPending = Infinity; this.path = 0;
    this.slingTurn.fill(0);
    this.orbitTurn.fill(0);
    this.lastHeading = NaN;
  }

  copyFrom(o: FlightSkill): void {
    this.sling = o.sling; this.orbit = o.orbit; this.bh = o.bh; this.bhPending = o.bhPending; this.path = o.path;
    this.slingTurn.set(o.slingTurn);
    this.orbitTurn.set(o.orbitTurn);
    this.lastHeading = o.lastHeading;
  }

  /**
   * One flight step from (px, py) to (x, y) with velocity (vx, vy) at the end and (pvx, pvy) at the start
   * (after any steering or rebound, so only the flight itself turns the heading; omitted = the previous
   * step's end velocity). Turning is measured on the heading (velocity angle), per body, on each pass
   * through its range: a near-straight graze earns nothing, a real swing-by does. Returns the bit mask of
   * bodies whose slingshot was earned on this step (0 = none).
   */
  step(bodies: readonly GravityBody[], px: number, py: number, x: number, y: number, vx: number, vy: number,
    pvx?: number, pvy?: number): number {
    const dx = x - px, dy = y - py;
    this.path += Math.sqrt(dx * dx + dy * dy);
    const h1 = Math.atan2(vy, vx);
    const h0 = pvx !== undefined && pvy !== undefined ? Math.atan2(pvy, pvx) : this.lastHeading;
    this.lastHeading = h1;
    let turn = 0;
    if (h0 === h0 && (vx !== 0 || vy !== 0)) {
      turn = h1 - h0;
      if (turn > Math.PI) turn -= TWO_PI; else if (turn < -Math.PI) turn += TWO_PI;
    }
    let fresh = 0;
    const n = bodies.length < SKILL_MAX_BODIES ? bodies.length : SKILL_MAX_BODIES;
    for (let i = 0; i < n; i++) {
      const b = bodies[i];
      const ox = x - b.x, oy = y - b.y;
      const d2 = ox * ox + oy * oy;
      const r = b.radius;
      const sr = r * SLINGSHOT_RANGE;
      if (d2 <= sr * sr) {
        const s = this.slingTurn[i] + turn;
        this.slingTurn[i] = s;
        if ((s >= SLINGSHOT_MIN_TURN || s <= -SLINGSHOT_MIN_TURN) && !(this.sling & (1 << i))) {
          this.sling |= 1 << i;
          fresh |= 1 << i;
        }
      } else {
        this.slingTurn[i] = 0;
      }
      const orr = r * ORBIT_RANGE;
      if (d2 <= orr * orr) {
        const s = this.orbitTurn[i] + turn;
        this.orbitTurn[i] = s;
        const m = s < 0 ? -s : s;
        if (m > this.orbit) this.orbit = m;
      } else {
        this.orbitTurn[i] = 0;
      }
      if (b.kind === 'blackHole') {
        const ratio = Math.sqrt(d2) / r;
        if (ratio < this.bhPending) this.bhPending = ratio;
        // Past the closest point and climbing out: it escaped, the approach counts.
        if (ox * vx + oy * vy >= 0) this.commitBlackHole();
      }
    }
    return fresh;
  }

  /** The flight survived its closest black-hole approach (receding, or ended somewhere other than the hole). */
  commitBlackHole(): void {
    if (this.bhPending < this.bh) this.bh = this.bhPending;
    this.bhPending = Infinity;
  }
}

/** Number of set bits (distinct bodies in a sling mask). */
export function bitCount(m: number): number {
  let n = 0;
  for (; m; m &= m - 1) n++;
  return n;
}

/** A shot's skill summary (merged from all its projectiles). */
export interface SkillSummary { sling: number; orbit: number; bh: number; path: number; bounced: boolean }

/**
 * Bonus fraction of a shot (DESIGN §4 'Skill shots'), capped at SKILL_BONUS_CAP. When `kinds` is given it
 * receives the earned kinds in display order ('slingshot' repeated once per distinct body, up to SLINGSHOT_MAX).
 */
export function skillBonus(s: SkillSummary, kinds?: SkillKind[]): number {
  if (kinds) kinds.length = 0;
  let bonus = 0;
  const sl = Math.min(SLINGSHOT_MAX, bitCount(s.sling));
  if (sl > 0) {
    bonus += sl * SLINGSHOT_BONUS;
    if (kinds) for (let i = 0; i < sl; i++) kinds.push('slingshot');
  }
  if (s.orbit >= ORBIT_ANGLE) { bonus += ORBIT_BONUS; kinds?.push('orbit'); }
  if (s.bh <= EVENT_HORIZON_RANGE) { bonus += EVENT_HORIZON_BONUS; kinds?.push('eventHorizon'); }
  if (s.path >= LONG_SHOT_DISTANCE) { bonus += LONG_SHOT_BONUS; kinds?.push('longShot'); }
  if (s.bounced) { bonus += BANK_SHOT_BONUS; kinds?.push('bankShot'); }
  return Math.min(SKILL_BONUS_CAP, bonus);
}

// --- Ballistic tracing -------------------------------------------------------------

export const CONTACT_BODY = 3;

export interface TraceResult {
  kind: number;
  x: number;
  y: number;
  /** Last free (non-solid) sample before a terrain/tank contact (where bouncers rebound from). */
  fx: number;
  fy: number;
  /** Tank index on a tank hit, else -1. */
  tank: number;
  /** Struck celestial body id (CONTACT_BODY), else -1. */
  body: number;
  /** Flight time (s). */
  time: number;
  /** Velocity at the end of the trace. */
  vx: number;
  vy: number;
  /** Peak speed over the trace, launch included (Comet damage scaling). */
  vmax: number;
  /** Apex (lowest y) reached and where. */
  apexX: number;
  apexY: number;
  /** True when the shot left the world (no contact). */
  out: boolean;
  /** Integration steps taken (CPU work budget). */
  steps: number;
}

export const makeTraceResult = (): TraceResult => ({
  kind: 0, x: 0, y: 0, fx: 0, fy: 0, tank: -1, body: -1, time: 0, vx: 0, vy: 0, vmax: 0, apexX: 0, apexY: 0, out: false, steps: 0,
});

const traceBody: Body = { x: 0, y: 0, vx: 0, vy: 0 };
const traceContact = makeContact();
const traceBodyContact = makeBodyContact();
const tracePull: Vec2 = { x: 0, y: 0 };

/**
 * Integrates a plain ballistic shot exactly like the live simulation (same stepFlight integrator,
 * same body/terrain/tank sweeps in the same order, same owner immunity). `onSample(x, y)` is called
 * after every step; return false to stop. With `step` = MAX_SUBSTEP (the default) the path is
 * bit-identical to a live projectile; coarser steps are exact without bodies and approximate with them.
 * `pullK` = the weapon's gravity weight (bodyPull). `skill` (optional) is fed every step like a live
 * projectile's record (a terrain/tank contact commits its pending black-hole approach). Interspace terrain
 * (no floor) ends the trace beyond the margin on every side, like the live sim.
 */
export function traceBallistic(
  terrain: Terrain, targets: TankTargets | null, owner: number,
  x: number, y: number, vx: number, vy: number, ax: number, ay: number,
  maxTime: number, out: TraceResult, step = MAX_SUBSTEP, stepPx = 1,
  onSample?: (x: number, y: number) => boolean,
  bodies: readonly GravityBody[] = NO_BODIES,
  pullK = 1,
  skill?: FlightSkill,
): TraceResult {
  const top = isInterspace(terrain);
  const b = traceBody;
  b.x = x; b.y = y; b.vx = vx; b.vy = vy;
  out.kind = CONTACT_NONE; out.tank = -1; out.body = -1; out.out = false; out.steps = 0;
  out.apexX = x; out.apexY = y;
  const bc = traceBodyContact;
  if (bodies.length > 0) bodyAccel(bodies, x, y, tracePull);
  let v2max = vx * vx + vy * vy;
  let t = 0;
  while (t < maxTime) {
    const px = b.x, py = b.y, pvx = b.vx, pvy = b.vy;
    // Match the live sim: immunity is judged at the start of the step.
    const ignore = t < OWNER_IMMUNITY ? owner : -1;
    stepFlight(b, ax, ay, bodies, step, tracePull, pullK);
    t += step;
    if (skill) skill.step(bodies, px, py, b.x, b.y, b.vx, b.vy, pvx, pvy);
    out.steps++;
    const v2 = b.vx * b.vx + b.vy * b.vy;
    if (v2 > v2max) v2max = v2;
    if (b.y < out.apexY) { out.apexY = b.y; out.apexX = b.x; }
    const hitBody = bodies.length > 0 && sweepBodies(bodies, px, py, b.x, b.y, bc);
    const ex = hitBody ? bc.x : b.x, ey = hitBody ? bc.y : b.y;
    if (sweep(terrain, targets, px, py, ex, ey, ignore, true, traceContact, stepPx)) {
      out.kind = traceContact.kind; out.tank = traceContact.tank;
      out.x = traceContact.x; out.y = traceContact.y; out.time = t;
      out.fx = traceContact.fx; out.fy = traceContact.fy;
      out.vx = b.vx; out.vy = b.vy; out.vmax = Math.sqrt(v2max);
      if (skill) skill.commitBlackHole();
      if (onSample) onSample(out.x, out.y);
      return out;
    }
    if (hitBody) {
      out.kind = CONTACT_BODY; out.body = bc.body!.id;
      out.x = ex; out.y = ey; out.fx = ex; out.fy = ey; out.time = t;
      out.vx = b.vx; out.vy = b.vy; out.vmax = Math.sqrt(v2max);
      if (onSample) onSample(ex, ey);
      return out;
    }
    if (outOfWorld(b.x, b.y, top)) { out.out = true; break; }
    if (onSample && !onSample(b.x, b.y)) break;
  }
  out.x = b.x; out.y = b.y; out.fx = b.x; out.fy = b.y; out.time = t;
  out.vx = b.vx; out.vy = b.vy; out.vmax = Math.sqrt(v2max);
  return out;
}

// --- Tanks and ground ----------------------------------------------------------------
//
// A tank rests on a "tread line" through its contact point (x, y) with slope tan(tilt).
// Samples across ±0.7 half-width test the ground along that line, so tanks sit flush on
// slopes yet bridge narrow holes instead of sinking into them. Support and falling also test
// the hull's ends (±TANK_HALF_WIDTH), so a hull wedged between walls is held, not dropped.

/** Horizontal tread sample offsets. */
export const TREAD_OFFSETS: readonly number[] = [-0.7, -0.35, 0, 0.35, 0.7].map(f => f * TANK_HALF_WIDTH);
/**
 * Support samples: the whole hull length (±TANK_HALF_WIDTH) about every 6 px, so a thin spire is felt
 * (and tipped off) instead of passing through the hull, and walls touching the hull's ends hold it.
 * Landing (hullRest) and support (supportMask) use the same samples, so a landed tank is always supported.
 */
export const SUPPORT_OFFSETS: readonly number[] = Array.from({ length: 13 }, (_, k) => ((k - 6) / 6) * TANK_HALF_WIDTH);
/** Hull tilt limit (radians). */
export const MAX_TILT = 0.8;
const MAX_TREAD_SLOPE = Math.tan(MAX_TILT);

export const treadSlope = (tilt: number): number => {
  const s = Math.tan(tilt);
  return s < -MAX_TREAD_SLOPE ? -MAX_TREAD_SLOPE : s > MAX_TREAD_SLOPE ? MAX_TREAD_SLOPE : s;
};

/**
 * Contact y where the tread line (slope) first touches ground when lowered from fromY.
 * Returns ≥ terrain.h when there is nothing below.
 */
export function treadRest(terrain: Terrain, x: number, fromY: number, slope: number): number {
  let best = Infinity;
  for (let i = 0; i < TREAD_OFFSETS.length; i++) {
    const o = TREAD_OFFSETS[i], off = o * slope;
    const s = terrain.surfaceY(x + o, fromY + off) - off;
    if (s < best) best = s;
  }
  return best;
}

/**
 * Like treadRest, but the hull's ends count too: a falling tank comes to rest across a slot narrower than
 * itself (on the rims, or wedged between the walls) instead of sinking into it with its hull in the dirt.
 */
export function hullRest(terrain: Terrain, x: number, fromY: number, slope: number): number {
  let best = Infinity;
  for (let i = 0; i < SUPPORT_OFFSETS.length; i++) {
    const o = SUPPORT_OFFSETS[i], off = o * slope;
    const s = terrain.surfaceY(x + o, fromY + off) - off;
    if (s < best) best = s;
  }
  return best;
}

/** True when ground touches the tread line. */
export function hasSupport(terrain: Terrain, x: number, y: number, slope: number): boolean {
  for (let i = 0; i < TREAD_OFFSETS.length; i++) {
    const o = TREAD_OFFSETS[i];
    if (terrain.isSolid(x + o, y + o * slope + 0.5)) return true;
  }
  return false;
}

/** First solid row at or below y - up in column x (y - up when that point is already solid). */
export const groundNear = (terrain: Terrain, x: number, y: number, up: number): number => terrain.surfaceY(x, y - up);

/** Target hull tilt (radians, clockwise positive) from the ground either side of x. */
export function groundTilt(terrain: Terrain, x: number, y: number): number {
  const span = TANK_HALF_WIDTH * 0.62;
  let gl = groundNear(terrain, x - span, y, 22);
  let gr = groundNear(terrain, x + span, y, 22);
  if (gl > y + 30) gl = y + 30;
  if (gr > y + 30) gr = y + 30;
  const a = Math.atan2(gr - gl, span * 2);
  return a < -MAX_TILT ? -MAX_TILT : a > MAX_TILT ? MAX_TILT : a;
}

export const MIN_TANK_X = EDGE_PADDING;
export const MAX_TANK_X = WORLD_W - EDGE_PADDING;

/**
 * Moves a grounded tank horizontally by dx along the surface. Returns the new contact y, or NaN when
 * blocked (world edge, wall, or a slope steeper than MAX_CLIMB_SLOPE). A drop is allowed: the caller
 * notices missing support and lets the tank fall.
 */
export function surfaceStep(terrain: Terrain, x: number, y: number, dx: number, slope: number): number {
  const nx = x + dx;
  if (nx < MIN_TANK_X || nx > MAX_TANK_X) return NaN;
  const dir = dx > 0 ? 1 : -1;
  // Slope of the ground just ahead of the treads, relative to the contact point.
  const span = TANK_HALF_WIDTH * 0.6;
  const up = span * (MAX_CLIMB_SLOPE + 0.25);
  const ahead = groundNear(terrain, nx + dir * span, y, up);
  if ((y - ahead) / span > MAX_CLIMB_SLOPE) return NaN;
  const climb = MAX_CLIMB_SLOPE * Math.abs(dx) + 1.25;
  // Ground (along the tread line) above the allowed step: a wall.
  for (let i = 0; i < TREAD_OFFSETS.length; i++) {
    const o = TREAD_OFFSETS[i];
    if (o * dir < 0) continue; // only the leading half can hit a wall
    if (terrain.isSolid(nx + o, y - climb + o * slope)) return NaN;
  }
  const ny = treadRest(terrain, nx, y - climb, slope);
  return ny > terrain.h ? terrain.h : ny;
}

export const SUPPORT_LEFT = 1;
export const SUPPORT_CENTER = 2;
export const SUPPORT_RIGHT = 4;

/**
 * Which parts of the hull's underside touch ground (bit mask of SUPPORT_*). The samples reach the hull's
 * ends, so a hull wedged between two walls (a slot narrower than the tank) is bridged, not dropped.
 */
export function supportMask(terrain: Terrain, x: number, y: number, slope: number): number {
  let m = 0;
  for (let i = 0; i < SUPPORT_OFFSETS.length; i++) {
    const o = SUPPORT_OFFSETS[i];
    if (terrain.isSolid(x + o, y + o * slope + 0.5)) m |= o < 0 ? SUPPORT_LEFT : o > 0 ? SUPPORT_RIGHT : SUPPORT_CENTER;
  }
  return m;
}

/** Ground this far below the tread line still steadies a tank (a gentle crown or a small step). */
const STEADY_DEPTH = 6;
/** A tank is steady when ground holds it at least this far out on both sides of its centre. */
const STEADY_SPAN = TANK_HALF_WIDTH * 0.3;

/** True when the hull side facing dir is pressed against a wall (ground just past the hull's end at hull height). */
export function hullWalled(terrain: Terrain, x: number, y: number, slope: number, dir: -1 | 1): boolean {
  const ex = x + dir * (TANK_HALF_WIDTH + 1);
  const ey = y + dir * TANK_HALF_WIDTH * slope;
  for (let k = 2; k <= 26; k += 6) if (terrain.isSolid(ex, ey - k)) return true;
  return false;
}

const steadyAt = (terrain: Terrain, x: number, y: number): boolean => {
  for (let k = 0.5; k <= STEADY_DEPTH; k += 1) if (terrain.isSolid(x, y + k)) return true;
  return false;
};

/**
 * Which way a grounded tank tips over (-1 left, +1 right, 0 = it rests). It rests when ground at or just
 * under the tread line holds it on both sides of its centre (≥ STEADY_SPAN out), or when the hull leans on
 * a wall the way it would tip. Otherwise it slides off a one-sided ledge away from the ground, and off a
 * thin spire away from the side holding more of it (ties follow the hull tilt).
 */
export function tipDirection(terrain: Terrain, x: number, y: number, slope: number, tilt: number): -1 | 0 | 1 {
  let left = false, right = false;
  for (let i = 0; i < SUPPORT_OFFSETS.length; i++) {
    const o = SUPPORT_OFFSETS[i];
    if (o > -STEADY_SPAN && o < STEADY_SPAN) continue;
    if (o < 0 ? left : right) continue;
    if (steadyAt(terrain, x + o, y + o * slope)) {
      if (o < 0) left = true; else right = true;
      if (left && right) return 0;
    }
  }
  let dir: -1 | 1;
  if (left) dir = 1;
  else if (right) dir = -1;
  else {
    let bias = 0;
    for (let o = 3; o <= 9; o += 3) {
      if (steadyAt(terrain, x - o, y - o * slope)) bias--;
      if (steadyAt(terrain, x + o, y + o * slope)) bias++;
    }
    dir = bias > 0 ? -1 : bias < 0 ? 1 : tilt < 0 ? -1 : 1;
  }
  return hullWalled(terrain, x, y, slope, dir) ? 0 : dir;
}

/** Interspace: the tank's middle must stay over rock within this depth below the treads. */
const ROCK_EDGE_DEPTH = 10;
/** Interspace: a drive step may drop at most this much (more would mean driving off the rock). */
const ROCK_STEP_DOWN = 8;
/** Interspace: the middle 60% of the hull must stay over rock (a rounded rim stops the tank in time). */
const ROCK_HOLD_OFFSETS: readonly number[] = [-0.6, -0.3, 0, 0.3, 0.6].map(f => f * TANK_HALF_WIDTH);

/** Interspace: steepest ground (radians, ~17 degrees) a tank drives onto; a domed rim stops it before it leans out. */
export const ROCK_MAX_TILT = 0.3;
/** Interspace: the hull's ends (± this × half-width) must have rock within ROCK_END_DEPTH below a level line. */
const ROCK_END_REACH = 0.85;
const ROCK_END_DEPTH = 8;
/** Interspace: at least this many of the 13 SUPPORT_OFFSETS samples touch rock within ROCK_SUPPORT_DEPTH of the tread line. */
export const ROCK_MIN_SUPPORT = 9;
const ROCK_SUPPORT_DEPTH = 3;

/**
 * Interspace footing score at (x, y): the number of the 13 support samples touching rock within
 * ROCK_SUPPORT_DEPTH of the tread line the hull settles to (slope from groundTilt, resting on the rock), minus 4 per hull end
 * (± ROCK_END_REACH × half-width) with no rock within ROCK_END_DEPTH below a level line, minus 40 per
 * radian of tilt beyond ROCK_MAX_TILT. Good footing (rockFooting) = a score ≥ ROCK_MIN_SUPPORT with gentle
 * ground and both ends over rock.
 */
export function rockFootingScore(terrain: Terrain, x: number, y: number): number {
  const a = groundTilt(terrain, x, y);
  const slope = Math.tan(a);
  // Where the treads come to rest once the hull has settled to that slope.
  const yr = Math.min(treadRest(terrain, x, y - 8, slope), y + 8);
  let score = 0;
  for (let i = 0; i < SUPPORT_OFFSETS.length; i++) {
    const o = SUPPORT_OFFSETS[i], ly = yr + o * slope;
    for (let k = 0.5; k <= ROCK_SUPPORT_DEPTH; k += 0.5) if (terrain.isSolid(x + o, ly + k)) { score++; break; }
  }
  for (let side = -1; side <= 1; side += 2) {
    const ex = x + side * ROCK_END_REACH * TANK_HALF_WIDTH;
    let held = false;
    for (let k = 0.5; k <= ROCK_END_DEPTH; k += 1.5) if (terrain.isSolid(ex, y + k)) { held = true; break; }
    if (!held) score -= 4;
  }
  const over = (a < 0 ? -a : a) - ROCK_MAX_TILT;
  if (over > 0) score -= 40 * over;
  return score;
}

/** Interspace: a tank at (x, y) stands level enough with its hull over rock (see rockFootingScore). */
export const rockFooting = (terrain: Terrain, x: number, y: number): boolean =>
  rockFootingScore(terrain, x, y) >= ROCK_MIN_SUPPORT && Math.abs(groundTilt(terrain, x, y)) <= ROCK_MAX_TILT;

/**
 * Drive step for anchored interspace tanks: like surfaceStep, but blocked at a rock's edge (the tank never
 * drives off into the void): ground must stay within ROCK_EDGE_DEPTH under the hull's middle 60%, the
 * step may not drop more than ROCK_STEP_DOWN, and it may not leave good footing (rockFooting: a domed rim
 * stops the tank nearly level with its hull over rock). From a spot without good footing (an uneven
 * landing, a blasted rim) it may only drive where the footing gets better. Returns the new contact y or
 * NaN when blocked.
 */
export function rockStep(terrain: Terrain, x: number, y: number, dx: number, slope: number): number {
  const ny = surfaceStep(terrain, x, y, dx, slope);
  if (ny !== ny || ny - y > ROCK_STEP_DOWN) return NaN;
  const nx = x + dx;
  for (let i = 0; i < ROCK_HOLD_OFFSETS.length; i++) {
    const o = ROCK_HOLD_OFFSETS[i];
    let held = false;
    for (let k = 0.5; k <= ROCK_EDGE_DEPTH; k += 1.5) if (terrain.isSolid(nx + o, ny + o * slope + k)) { held = true; break; }
    if (!held) return NaN;
  }
  if (!rockFooting(terrain, nx, ny) && rockFootingScore(terrain, nx, ny) <= rockFootingScore(terrain, x, y)) return NaN;
  return ny;
}

/**
 * Interspace: the top of the floating rock that holds (x, y): from the first solid row at or just below y,
 * up through the solid column (a beacon that struck a rock's underside marks that rock's top).
 */
export function rockTop(t: Terrain, x: number, y: number): number {
  let yy = Math.floor(y);
  for (let k = 0; k < 8 && !t.isSolid(x, yy); k++) yy++;
  if (!t.isSolid(x, yy)) return Math.floor(y);
  while (yy > 0 && t.isSolid(x, yy - 1)) yy--;
  return yy;
}

/** Interspace landing (Blink): how far either side of the beacon a steady spot is searched (3 hull widths). */
export const ROCK_LANDING_REACH = TANK_HALF_WIDTH * 6;

/** Result of rockLanding(): where the tank stands (NaN = no rock near), and whether that spot is steady. */
export interface RockLanding { x: number; y: number; steady: boolean }

/**
 * Interspace: the tread contact y of a tank standing at column x on the rock top `s` (a surface row with
 * open space above), with the hull settled to the ground's slope, or NaN when the hull's middle would not
 * sit on rock there. `steady` (out) = good footing (rockFooting) and no tipping; `score` = rockFootingScore.
 */
export function rockSpot(terrain: Terrain, x: number, s: number, out: { steady: boolean; score: number }): number {
  const a = groundTilt(terrain, x, s);
  const slope = Math.tan(a);
  const y = Math.min(treadRest(terrain, x, s - 8, slope), s + 8);
  out.steady = false;
  out.score = -Infinity;
  for (let i = 0; i < ROCK_HOLD_OFFSETS.length; i++) {
    const o = ROCK_HOLD_OFFSETS[i];
    let held = false;
    for (let d = 0.5; d <= ROCK_EDGE_DEPTH; d += 1.5) if (terrain.isSolid(x + o, y + o * slope + d)) { held = true; break; }
    if (!held) return NaN;
  }
  out.score = rockFootingScore(terrain, x, y);
  out.steady = out.score >= ROCK_MIN_SUPPORT && a <= ROCK_MAX_TILT && a >= -ROCK_MAX_TILT &&
    tipDirection(terrain, x, y, slope, a) === 0;
  return y;
}

const spotScratch = { steady: false, score: 0 };

/**
 * Interspace: where a tank re-forms on the floating rock holding (tx, ty) (a beacon may strike its top, a
 * side wall or its underside). Scans the rock's top within ROCK_LANDING_REACH of tx, nearest first (every
 * 3 px; spots within `gap` of `avoidX`, the rival, are skipped), for a steady spot (rockSpot). Without one
 * it takes the best-supported spot that still has rock under the hull's middle, never a hull centre over
 * the void. y = the tread contact with the hull settled to the ground's slope. x = NaN when there is no
 * rock near at all.
 */
export function rockLanding(terrain: Terrain, tx: number, ty: number, avoidX: number, gap: number, out: RockLanding): RockLanding {
  out.x = NaN; out.y = NaN; out.steady = false;
  const top = rockTop(terrain, clampX(tx), ty);
  let bestScore = -Infinity;
  const n = Math.ceil(ROCK_LANDING_REACH / 3);
  for (let k = 0; k <= 2 * n; k++) {
    const cx = tx + (k & 1 ? 1 : -1) * Math.ceil(k / 2) * 3;
    if (cx < MIN_TANK_X || cx > MAX_TANK_X || Math.abs(cx - avoidX) < gap) continue;
    const s = terrain.surfaceY(cx, top - 60);
    if (s >= terrain.h || s > top + 60 || terrain.isSolid(cx, s - 1)) continue; // no open top here
    const y = rockSpot(terrain, cx, s, spotScratch);
    if (y !== y) continue;
    if (spotScratch.steady) {
      out.x = cx; out.y = y; out.steady = true;
      return out;
    }
    const sc = spotScratch.score - Math.abs(cx - tx) * 0.01;
    if (sc > bestScore) { bestScore = sc; out.x = cx; out.y = y; }
  }
  return out;
}

const clampX = (x: number): number => (x < MIN_TANK_X ? MIN_TANK_X : x > MAX_TANK_X ? MAX_TANK_X : x);

/** A drive step on this terrain: rockStep on interspace (anchored) battlefields, surfaceStep elsewhere. */
export const driveStep = (terrain: Terrain, x: number, y: number, dx: number, slope: number, anchored: boolean): number =>
  anchored ? rockStep(terrain, x, y, dx, slope) : surfaceStep(terrain, x, y, dx, slope);
