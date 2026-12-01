/**
 * CPU opponent. Plans with the real ballistics against the real terrain: a coarse angle × power grid,
 * bisection refinement on the landing error, side-tracking the best burrower/sunbeam shots, then a
 * score-mode weapon choice (expected points now vs. later, no self-damage) and difficulty-dependent
 * aiming error. Deterministic given the Rng.
 * Gravity Well: the same search runs on gravity-aware trajectories (body pull, body absorption) over
 * the full angle range, so curved, backward and slingshot shots are found; coarse-step traces search,
 * then the best candidates are re-traced and polished with the live fixed step (bit-exact flights).
 * Every trace uses the weapon's gravity weight (bodyPull); weapons whose path differs from the Ember
 * Shell's are first valued along it, then the leaders are re-solved on their own path (MAX_RESOLVES).
 * Shot values include the trick-shot bonus the path earns (slingshots, orbit, event horizon, long shot,
 * bank shots), and Gravity Well aim ranking prefers a landing trick shot, so hard CPUs pull some off. The
 * Comet is valued with its peak-speed damage scaling. In interspace the CPU never drives off its rock.
 * The newer weapons are valued with their live rules: Meteor Rain's meteors, Hydra's bomblets and minis and
 * Caldera's lava-bomb fan are flown for real (sub-traces, bounded in time), Domino's chain is walked along the
 * surface, Acid Flask's drips are sprayed and crawled, Sinkhole adds its core hit and the fall into the
 * funnel; each also rules out any shot whose footprint would reach our own tank. Rampart raises a wall just
 * in front of us while the rival holds firepower with a clean line, and is otherwise spent harmlessly.
 * Works with any dealt arsenal (state.arsenal); the wind it reads is 0 when the Wind setting is off.
 * Planning cost is bounded by a deterministic work budget (traces in classic, integration steps in
 * Gravity Well), typically ~20 ms.
 */
import {
  BURN_FROM_BLAST, burnPoints, TANK_HULL_HEIGHT, BANK_SHOT_BONUS, FALL_DAMAGE_MAX, FALL_DAMAGE_PER_PX, FALL_DAMAGE_THRESHOLD, MAX_SUBSTEP, PROJECTILE_MAX_AGE_GRAVITY, SKILL_BONUS_CAP, TANK_CENTER_HEIGHT,
  TANK_HALF_WIDTH, TANK_HIT_RADIUS, WORLD_W, powerToSpeed,
} from '../core/constants.ts';
import { muzzlePoint, muzzleVelocity, tankCenter, turretPivot } from '../core/geometry.ts';
import { clamp, type Vec2 } from '../core/math.ts';
import type { Rng } from '../core/rng.ts';
import { availableWeapons, shotsLeft } from '../core/rules.ts';
import type { Difficulty, GameState, PlayerIndex, TankState } from '../core/types.ts';
import { WEAPONS, type WeaponDef, type WeaponId } from '../core/weapons.ts';
import {
  CONTACT_BODY, CONTACT_NONE, CONTACT_TANK, CONTACT_TERRAIN, FlightSkill, MAX_TANK_X, MIN_TANK_X, SUPPORT_OFFSETS, TankTargets,
  rockLanding,
  driveStep, gravityAccel, groundTilt, hullRest, makeTraceResult, skillBonus, stepFlight, supportMask, tipDirection,
  traceBallistic, treadSlope, windAccel, type Body, type SkillSummary, type TraceResult,
} from './physics.ts';
import type { Terrain } from './terrain.ts';
import { RICOCHET_MIN_SPEED, quakeOffset } from './weapons.ts';

export interface ShotPlan {
  angle: number;
  power: number;
  weapon: WeaponId;
  /** Signed distance to drive before aiming (the game re-plans after driving). */
  drive?: number;
  /** Seconds the aim animation should take. */
  thinkTime: number;
}

/** Per-player memory across the turns of a game (normal difficulty brackets in). */
export interface AiMemory {
  shots: number;
  lastMiss: number;
  /** Weapon fired last turn (variety). */
  lastWeapon?: WeaponId;
}

interface Skill {
  /** Fraction of the real wind the CPU accounts for. */
  wind: number;
  angleSigma: number;
  powerSigma: number;
}

const SKILL: Record<Difficulty, Skill> = {
  easy: { wind: 0.35, angleSigma: 3.2, powerSigma: 4.6 },
  normal: { wind: 0.85, angleSigma: 1.9, powerSigma: 2.8 },
  hard: { wind: 1, angleSigma: 0.3, powerSigma: 0.45 },
};

/** Planning trace settings: coarser steps give the same parabola (exact integration). */
const PLAN_STEP = 1 / 60;
const PLAN_PX = 2;
const PLAN_MAX_TIME = 9;
const MAX_TRACES = 330;
/** Gravity Well search traces: curved paths need a finer (approximate) step than parabolas. */
const GPLAN_STEP = 1 / 80;
const GPLAN_PX = 4;
/** Gravity Well exact traces (polish/verification): the live step (collision sampled every 2 px). */
const GFINE_PX = 2;
/** Gravity Well shots loop and hang longer (low surface gravity). */
const GPLAN_MAX_TIME = Math.min(16, PROJECTILE_MAX_AGE_GRAVITY);
/**
 * Gravity Well work budget in integration steps (a deterministic stand-in for a time budget: ~0.15 µs
 * per step incl. collision, so the whole plan stays well under ~35 ms). The search may use
 * SEARCH_SHARE of it; the rest is kept for exact polishing.
 */
const MAX_WORK_GRAVITY = 150_000;
const SEARCH_SHARE = 0.75;
/** Miss value for a shot swallowed by a celestial body (worse than leaving the world). */
const BODY_MISS = 7000;

const BIG = 1e6;

interface Sol {
  angle: number;
  power: number;
  ix: number;
  iy: number;
  miss: number;
  signed: number;
  direct: boolean;
  apexX: number;
  apexY: number;
  /** Flight time to the contact (or the end of the trace). */
  time: number;
  /** Velocity at the contact, and the free point just before it (where bouncers rebound from). */
  vx: number;
  vy: number;
  /** Peak flight speed (launch included). */
  vmax: number;
  fx: number;
  fy: number;
  /** Skill bonus fraction the flight path earns (bounces excluded). */
  bonus: number;
}

/** Cost of the most recent planShot() (all planners): traces and integration steps. For tests/benchmarks. */
export const planStats = { traces: 0, steps: 0 };

const newSol = (): Sol => ({
  angle: 0, power: 0, ix: 0, iy: 0, miss: BIG, signed: 0, direct: false, apexX: 0, apexY: 0, time: 0, vx: 0, vy: 0, vmax: 0,
  fx: 0, fy: 0, bonus: 0,
});
/** Seeker: the homing leg must pass at least this many radii from every body's centre. */
const SEEKER_BODY_CLEAR = 1.6;
/** Scratch flight for apex searches (split points, seeker lock-on). */
const apexBody: Body = { x: 0, y: 0, vx: 0, vy: 0 };
const copySol = (dst: Sol, src: Sol): void => { Object.assign(dst, src); };

/** Shared planning context for one planShot call. */
class Planner {
  readonly targets = new TankTargets();
  readonly trace: TraceResult = makeTraceResult();
  readonly pose: { x: number; y: number; tilt: number; angle: number };
  readonly me: TankState;
  readonly foe: TankState;
  readonly meC: Vec2;
  readonly foeC: Vec2;
  readonly buried: boolean;
  traces = 0;
  /** Integration steps spent (Gravity Well budget). */
  work = 0;
  /**
   * Final verification of the shot about to be fired: chaotic Gravity Well sub-projectiles (Hydra bomblets,
   * Caldera bombs) are also flown at the ends of their live jitter. Option valuation skips that extra work.
   */
  thorough = false;
  /** Celestial bodies in play: plan gravity-aware. */
  readonly gravity: boolean;
  /** Gravity Well (interspace): tanks are anchored to their rocks (no falls; drives stop at rock edges). */
  readonly anchored: boolean;
  // Side-tracked best shots for special weapons.
  readonly burrow = newSol();
  readonly beam = newSol();
  private readonly cur = newSol();
  /** Skill record of the latest shoot() trace. */
  private readonly skill = new FlightSkill();
  private readonly summary: SkillSummary = { sling: 0, orbit: 0, bh: Infinity, path: 0, bounced: false };

  readonly st: GameState;
  readonly player: PlayerIndex;
  readonly windK: number;

  constructor(st: GameState, player: PlayerIndex, windK: number) {
    this.st = st;
    this.player = player;
    this.windK = windK;
    this.gravity = st.bodies.length > 0;
    this.anchored = st.config.mode === 'gravity';
    this.me = st.tanks[player];
    this.foe = st.tanks[1 - player];
    this.targets.refresh(st.tanks);
    this.pose = { x: this.me.x, y: this.me.y, tilt: this.me.tilt, angle: this.me.angle };
    this.meC = tankCenter(this.me);
    this.foeC = tankCenter(this.foe);
    const piv = turretPivot(this.me);
    this.buried = st.terrain.solidCountInCircle(piv.x, piv.y - 6, 12) > 200;
  }

  get terrain(): Terrain { return this.st.terrain; }

  /** Search budget spent (Gravity Well: the share left for exact polishing excluded). */
  exhausted(): boolean {
    return this.gravity ? this.work >= MAX_WORK_GRAVITY * SEARCH_SHARE : this.traces >= MAX_TRACES;
  }

  /** Whole budget spent (Gravity Well polishing). */
  spent(): boolean {
    return this.work >= MAX_WORK_GRAVITY;
  }

  /** Makes room for about `traces` more traces (blink planning after the attack search). */
  grant(traces: number): void {
    this.traces = Math.min(this.traces, MAX_TRACES - traces);
    this.work = Math.min(this.work, MAX_WORK_GRAVITY * SEARCH_SHARE - traces * 300);
  }

  /** Moves the hypothetical firing position (drive evaluation). */
  setPose(x: number, y: number, tilt: number): void {
    this.pose.x = x; this.pose.y = y; this.pose.tilt = tilt;
    // tankCenter() of the hypothetical pose (restoring the real pose restores the real centre exactly).
    const cx = x + TANK_CENTER_HEIGHT * Math.sin(tilt), cy = y - TANK_CENTER_HEIGHT * Math.cos(tilt);
    this.targets.cx[this.player] = cx;
    this.targets.cy[this.player] = cy;
    this.meC.x = cx; this.meC.y = cy;
  }

  /**
   * Flies a shell to its apex the way the live sim detects it (vy turns downward, or 0.3 s without
   * rising) and leaves the state in `apexBody`. Returns the flight age there, or -1 when the shell hits
   * something first (sol.time).
   */
  apex(w: WeaponDef, sol: Sol): number {
    const st = this.st;
    this.pose.angle = sol.angle;
    const m = muzzlePoint(this.pose);
    const v = muzzleVelocity(sol.angle, sol.power);
    const ax = windAccel(w, st.wind * this.windK), ay = gravityAccel(w, st.gravity);
    const b = apexBody;
    b.x = m.x; b.y = m.y; b.vx = v.x; b.vy = v.y;
    const h = this.gravity ? MAX_SUBSTEP : PLAN_STEP;
    for (let age = 0; age < sol.time;) {
      const pvy = b.vy;
      stepFlight(b, ax, ay, st.bodies, h, undefined, w.bodyPull);
      age += h;
      this.work++;
      if (b.vy >= 0 && (pvy < 0 || age > 0.3)) return age < sol.time ? age : -1;
    }
    return -1;
  }

  /**
   * Trident / Starfall: traces every fragment from the apex split with the live spawn velocities
   * (Starfall's random up-kick at its mean), through the celestial bodies too. Returns the summed expected
   * damage to the rival, -1 when a fragment would come down on us, or null when the shell strikes
   * before its apex (it then bursts as one plain blast).
   */
  splitDamage(w: WeaponDef, sol: Sol): number | null {
    if (this.apex(w, sol) < 0) return null;
    const st = this.st;
    const sx = apexBody.x, sy = apexBody.y, svx = apexBody.vx, svy = apexBody.vy;
    const ax = windAccel(w, st.wind * this.windK), ay = gravityAccel(w, st.gravity);
    const n = w.params.fragments, spread = w.params.spread;
    const vy = w.id === 'starfall' ? -w.params.upKick * 0.8 : svy;
    const selfReach = w.radius + TANK_HIT_RADIUS + 6;
    let dmg = 0;
    for (let i = 0; i < n; i++) {
      this.traces++;
      const r = this.gravity
        ? traceBallistic(st.terrain, this.targets, -1, sx, sy, svx + (i - (n - 1) / 2) * spread, vy, ax, ay, GPLAN_MAX_TIME,
          this.trace, GPLAN_STEP, GPLAN_PX, undefined, st.bodies, w.bodyPull)
        : traceBallistic(st.terrain, this.targets, -1, sx, sy, svx + (i - (n - 1) / 2) * spread, vy, ax, ay, PLAN_MAX_TIME,
          this.trace, PLAN_STEP, PLAN_PX);
      this.work += r.steps;
      if (r.kind === CONTACT_TANK) {
        if (r.tank === this.player) return -1;
        dmg += w.damage;
      } else if (r.kind === CONTACT_TERRAIN) {
        if (!this.buried && Math.hypot(r.x - this.meC.x, r.y - this.meC.y) < selfReach) return -1;
        dmg += blastDamage(w.damage, w.radius, Math.hypot(r.x - this.foeC.x, r.y - this.foeC.y), false);
      } // swallowed by a body or gone: harmless
    }
    return dmg;
  }

  /**
   * Skipstone / Ricochet: follows the shot past its first terrain contact with the live bounce rules
   * (skip pops, reflections) to its final blast, the legs flown at the live step. Returns the expected
   * damage to the rival over the whole chain, or -1 when a pop, a rebound or the final blast would come
   * near our own tank. Long rebound chains are chaotic, so any contact close to us counts as unsafe.
   */
  reboundDamage(w: WeaponDef, sol: Sol): number {
    const st = this.st, t = this.terrain;
    const skipper = w.id === 'skipper';
    const ax = windAccel(w, st.wind * this.windK), ay = gravityAccel(w, st.gravity);
    let x = sol.ix, y = sol.iy, fx = sol.fx, fy = sol.fy, vx = sol.vx, vy = sol.vy, dmg = 0;
    for (let bounce = 0; ; bounce++) {
      if (!this.buried && Math.abs(x - this.meC.x) < REBOUND_CLEARANCE) return -1;
      const last = bounce >= w.params.bounces;
      if (!last && skipper) {
        if (!this.buried && Math.hypot(x - this.meC.x, y - this.meC.y) < w.params.bounceRadius + TANK_HIT_RADIUS + 6) return -1;
        dmg += blastDamage(w.params.bounceDamage, w.params.bounceRadius, Math.hypot(x - this.foeC.x, y - this.foeC.y), false);
        const n = t.normalAt(fx, fy, 5);
        if (Math.abs(n.x) > 0.75 && n.x * vx < 0) vx = -vx;
        vy = -Math.abs(vy) * w.params.restitution;
        vx *= w.params.friction;
      } else if (!last) {
        const n = t.normalAt(fx, fy, 6);
        const dot = vx * n.x + vy * n.y;
        if (dot < 0) {
          vx = (vx - 2 * dot * n.x) * w.params.restitution;
          vy = (vy - 2 * dot * n.y) * w.params.restitution;
        }
        if (Math.hypot(vx, vy) < RICOCHET_MIN_SPEED) return this.finalBlast(w, x, y, dmg);
        fx += n.x * 0.75; fy += n.y * 0.75; // the live sim restarts just off the surface
      } else {
        return this.finalBlast(w, x, y, dmg);
      }
      this.traces++;
      // Classic legs at the live step (rebound chains are sensitive); Gravity Well legs at the search step
      // (its long curved flights would eat the work budget).
      const r = this.gravity
        ? traceBallistic(t, this.targets, -1, fx, fy, vx, vy, ax, ay, GPLAN_MAX_TIME, this.trace, GPLAN_STEP, GPLAN_PX,
          undefined, st.bodies, w.bodyPull)
        : traceBallistic(t, this.targets, -1, fx, fy, vx, vy, ax, ay, PLAN_MAX_TIME, this.trace, MAX_SUBSTEP, 1);
      this.work += r.steps;
      if (r.kind === CONTACT_TANK) return r.tank === this.player ? -1 : dmg + w.damage;
      if (r.kind !== CONTACT_TERRAIN) return dmg; // gone, or swallowed by a body
      x = r.x; y = r.y; fx = r.fx; fy = r.fy; vx = r.vx; vy = r.vy;
    }
  }

  private finalBlast(w: WeaponDef, x: number, y: number, dmg: number): number {
    if (!this.buried && Math.hypot(x - this.meC.x, y - this.meC.y) < w.radius + TANK_HIT_RADIUS + 14) return -1;
    return dmg + blastDamage(w.damage, w.radius, Math.hypot(x - this.foeC.x, y - this.foeC.y), false);
  }

  /**
   * True when the first moments of the shot (live step) do not strike anything close to us: catches aims
   * that graze the ground by the muzzle, which a hair of hull settling could turn into a point-blank blast.
   */
  clearsMuzzle(w: WeaponDef, angle: number, power: number): boolean {
    if (this.buried) return true;
    const st = this.st;
    this.pose.angle = angle;
    const m = muzzlePoint(this.pose);
    const v = muzzleVelocity(angle, power);
    const r = traceBallistic(st.terrain, this.targets, this.player, m.x, m.y, v.x, v.y, windAccel(w, st.wind * this.windK),
      gravityAccel(w, st.gravity), MUZZLE_CHECK_TIME, this.trace, MAX_SUBSTEP, 1, undefined, st.bodies, w.bodyPull);
    this.work += r.steps;
    if (r.kind === CONTACT_TANK) return r.tank !== this.player;
    if (r.kind !== CONTACT_TERRAIN) return true;
    return Math.hypot(r.x - this.meC.x, r.y - this.meC.y) > Math.max(w.radius, 30) + TANK_HIT_RADIUS + 14;
  }

  /** Seeker: whether the homing leg from the apex lock-on to the rival is clear of terrain. */
  seekerClear(sol: Sol): boolean {
    if (this.apex(WEAPONS.seeker, sol) < 0) return false;
    if (this.terrain.raycast(apexBody.x, apexBody.y, this.foeC.x, this.foeC.y) !== null) return false;
    // Gravity Well: a body hugging the homing leg can still swallow the missile (its avoidance turn is
    // limited): only a leg that passes well clear of every body pays.
    const ax = apexBody.x, ay = apexBody.y, dx = this.foeC.x - ax, dy = this.foeC.y - ay;
    const len2 = dx * dx + dy * dy;
    for (const b of this.st.bodies) {
      const u = len2 > 0 ? clamp(((b.x - ax) * dx + (b.y - ay) * dy) / len2, 0, 1) : 0;
      if (Math.hypot(ax + dx * u - b.x, ay + dy * u - b.y) < b.radius * SEEKER_BODY_CLEAR) return false;
    }
    return true;
  }

  /**
   * Traces a shot; fills `cur` with its outcome against the foe. Gravity Well: `fine` = the live step
   * (exact flight), otherwise a coarser search step.
   */
  shoot(w: WeaponDef, angle: number, power: number, fine = false): Sol {
    this.traces++;
    const st = this.st;
    this.pose.angle = angle;
    const m = muzzlePoint(this.pose);
    const v = muzzleVelocity(angle, power);
    const ax = windAccel(w, st.wind * this.windK), ay = gravityAccel(w, st.gravity);
    const sk = this.skill;
    sk.reset();
    const r = this.gravity
      ? traceBallistic(st.terrain, this.targets, this.player, m.x, m.y, v.x, v.y, ax, ay, GPLAN_MAX_TIME, this.trace,
        fine ? MAX_SUBSTEP : GPLAN_STEP, fine ? GFINE_PX : GPLAN_PX, undefined, st.bodies, w.bodyPull, sk)
      : traceBallistic(st.terrain, this.targets, this.player, m.x, m.y, v.x, v.y, ax, ay,
        PLAN_MAX_TIME, this.trace, fine ? MAX_SUBSTEP : PLAN_STEP, fine ? 1 : PLAN_PX, undefined, undefined, 1, sk);
    this.work += r.steps;
    planStats.traces++;
    planStats.steps += r.steps;
    const s = this.cur;
    s.angle = angle; s.power = power; s.ix = r.x; s.iy = r.y; s.apexX = r.apexX; s.apexY = r.apexY; s.direct = false;
    s.time = r.time; s.vx = r.vx; s.vy = r.vy; s.vmax = r.vmax; s.fx = r.fx; s.fy = r.fy;
    // Trick-shot bonus the path itself earns (slingshots, orbit, event horizon, long shot).
    this.summary.sling = sk.sling; this.summary.orbit = sk.orbit; this.summary.bh = sk.bh; this.summary.path = sk.path;
    s.bonus = r.kind === CONTACT_BODY ? 0 : skillBonus(this.summary);
    const fx = this.foeC.x, fy = this.foeC.y;
    if (r.kind === CONTACT_TANK && r.tank === 1 - this.player) {
      s.miss = 0; s.signed = 0; s.direct = true;
    } else if (r.kind === CONTACT_TANK) {
      s.miss = BIG; s.signed = 0; // own tank
    } else if (r.kind === CONTACT_TERRAIN) {
      s.miss = Math.hypot(r.x - fx, r.y - fy);
      s.signed = r.x - fx;
    } else if (r.kind === CONTACT_BODY) {
      s.miss = BODY_MISS; s.signed = r.x - fx; // swallowed by a planet: harmless, scores nothing
    } else {
      s.miss = 5000 + Math.abs(r.x - fx);
      s.signed = r.x - fx;
    }
    // Side bests: sunbeam lands its column; burrower drills on from the contact.
    if (r.kind !== 0 && r.kind !== CONTACT_BODY && !(r.kind === CONTACT_TANK && r.tank === this.player)) {
      const bm = s.direct ? 0 : Math.abs(r.x - fx);
      if (bm < this.beam.miss && this.safe(s, 30)) { copySol(this.beam, s); this.beam.miss = bm; }
      let dm = s.miss;
      if (r.kind === CONTACT_TERRAIN) dm = this.drillMiss(r, r.vx, r.vy);
      if (dm < this.burrow.miss) {
        const save = s.ix, savey = s.iy;
        if (this.safe(s, WEAPONS.burrower.radius)) { copySol(this.burrow, s); this.burrow.miss = dm; }
        s.ix = save; s.iy = savey;
      }
    }
    return s;
  }

  /** Where a burrower entering at the trace contact would detonate, as distance to the foe. */
  private drillMiss(r: TraceResult, vx: number, vy: number): number {
    const p = WEAPONS.burrower.params;
    const len = Math.hypot(vx, vy) || 1;
    const ux = vx / len, uy = vy / len;
    const t = this.terrain;
    let x = r.x, y = r.y, d = 0;
    const fx = this.foeC.x, fy = this.foeC.y, hr2 = TANK_HIT_RADIUS * TANK_HIT_RADIUS;
    while (d < p.drillDistance) {
      x += ux * 3; y += uy * 3; d += 3;
      if ((x - fx) ** 2 + (y - fy) ** 2 < hr2) return 0;
      if (y >= t.bedrockTop - p.tunnelRadius || x < 1 || x > WORLD_W - 1) break;
      if (d > 20 && !t.isSolid(x + ux * (p.tunnelRadius + 3), y + uy * (p.tunnelRadius + 3))) break;
    }
    return Math.hypot(x - fx, y - fy);
  }

  /**
   * Whether `s` beats `best`. Classic: the smaller miss. Gravity Well: the higher expected value of an Ember
   * blast there including the path's trick-shot bonus (so a slingshot that still lands is preferred to a
   * plain hit), ties to the smaller miss.
   */
  better(s: Sol, best: Sol): boolean {
    if (!this.gravity) return s.miss < best.miss;
    const vs = aimValue(s), vb = aimValue(best);
    return vs !== vb ? vs > vb : s.miss < best.miss;
  }

  /** The impact keeps the CPU outside its own blast (unless buried, where anything goes). */
  safe(s: Sol, radius: number): boolean {
    if (this.buried) return true;
    if (s.miss >= BIG) return false;
    return Math.hypot(s.ix - this.meC.x, s.iy - this.meC.y) > radius + TANK_HIT_RADIUS + 14;
  }

  /**
   * Best shot for a weapon's ballistics: coarse grid over `angles`, then bisection on the signed
   * landing error around the best power for the best few angles.
   */
  solve(w: WeaponDef, angles: readonly number[], powerStep: number, refine: boolean, best: Sol,
    minPower = 18, maxPower = 100): Sol {
    best.miss = BIG;
    const cand: Sol[] = [];
    const tops: Sol[] = [];
    for (const a of angles) {
      const row: Sol[] = [];
      for (let pw = minPower; pw <= maxPower + 0.001; pw += powerStep) {
        if (this.exhausted()) break;
        const s = this.shoot(w, a, pw);
        const keep = newSol();
        copySol(keep, s);
        row.push(keep);
        if (this.safe(keep, w.radius) && this.better(keep, best)) copySol(best, keep);
        if (this.gravity) this.consider(tops, keep, w.radius);
      }
      // Brackets where the landing error changes sign: refine later.
      for (let i = 1; i < row.length; i++) {
        const a0 = row[i - 1], a1 = row[i];
        if (a0.miss < 4000 && a1.miss < 6000 && Math.sign(a0.signed) !== Math.sign(a1.signed)) {
          cand.push(a0, a1);
        }
      }
    }
    if (!refine) return best;
    // Refine the most promising brackets (sorted by the better end's miss).
    const pairs: [Sol, Sol][] = [];
    for (let i = 0; i < cand.length; i += 2) pairs.push([cand[i], cand[i + 1]]);
    pairs.sort((p, q) => Math.min(p[0].miss, p[1].miss) - Math.min(q[0].miss, q[1].miss));
    for (let k = 0; k < Math.min(5, pairs.length); k++) {
      const lo = pairs[k][0];
      let lp = lo.power, hp = pairs[k][1].power, ls = lo.signed;
      for (let it = 0; it < 8 && !this.exhausted(); it++) {
        const mp = (lp + hp) / 2;
        const s = this.shoot(w, lo.angle, mp);
        if (this.safe(s, w.radius) && this.better(s, best)) copySol(best, s);
        if (this.gravity) this.consider(tops, s, w.radius);
        if (s.direct) break;
        if (Math.sign(s.signed) === Math.sign(ls)) { lp = mp; ls = s.signed; } else { hp = mp; }
      }
    }
    if (this.gravity) this.polish(w, tops, best);
    return best;
  }

  /** Gravity Well: keeps the best few distinct safe search results (candidates for exact polishing). */
  private consider(tops: Sol[], s: Sol, radius: number): void {
    if (s.miss >= 4000 || !this.safe(s, radius)) return;
    for (const t of tops) {
      if (Math.abs(t.angle - s.angle) < 2.5 && Math.abs(t.power - s.power) < 4) {
        if (s.miss < t.miss) copySol(t, s);
        tops.sort((p, q) => p.miss - q.miss);
        return;
      }
    }
    if (tops.length < POLISH_CANDIDATES) {
      tops.push(copyOf(s));
    } else if (s.miss < tops[tops.length - 1].miss) {
      copySol(tops[tops.length - 1], s);
    } else {
      return;
    }
    tops.sort((p, q) => p.miss - q.miss);
  }

  /**
   * Gravity Well: re-traces the best search candidates with the live step (search traces are only
   * approximate near bodies), then a small exact pattern search around the best. `best` ends exact.
   */
  private polish(w: WeaponDef, tops: Sol[], best: Sol): void {
    best.miss = BIG;
    for (let i = 0; i < tops.length && (i === 0 || !this.spent()); i++) {
      const t = tops[i];
      const s = this.shoot(w, t.angle, t.power, true);
      if (this.safe(s, w.radius) && this.better(s, best)) copySol(best, s);
    }
    if (best.miss >= 4000) return;
    let da = 0.8, dp = 1.6, left = POLISH_TRACES;
    for (let round = 0; round < 3 && !best.direct; round++) {
      let improved = true;
      for (let guard = 0; improved && guard < 3 && !best.direct; guard++) {
        improved = false;
        const a0 = best.angle, p0 = best.power;
        for (let k = 0; k < 4 && left > 0 && !this.spent(); k++, left--) {
          const a = clamp(a0 + (k === 0 ? da : k === 1 ? -da : 0), 0, 180);
          const pw = clamp(p0 + (k === 2 ? dp : k === 3 ? -dp : 0), 5, 100);
          const s = this.shoot(w, a, pw, true);
          if (this.safe(s, w.radius) && this.better(s, best)) {
            copySol(best, s);
            improved = true;
            if (s.direct) break;
          }
        }
      }
      da *= 0.5;
      dp *= 0.5;
    }
  }
}

/** Gravity Well: search candidates re-traced exactly per solve. */
const POLISH_CANDIDATES = 3;
/** Gravity Well: exact pattern-search traces per solve. */
const POLISH_TRACES = 14;

/** Ranking value of an aimed shot (Gravity Well): an Ember blast there, with the path's skill bonus. */
const aimValue = (s: Sol): number =>
  s.miss >= 4000 ? 0 : blastDamage(WEAPONS.ember.damage, WEAPONS.ember.radius, s.miss, s.direct) * (1 + s.bonus);

/** Expected damage of a blast landing `miss` from the target centre (blast model of DESIGN §4). */
function blastDamage(damage: number, radius: number, miss: number, direct: boolean): number {
  if (direct) return damage;
  const reach = radius + TANK_HIT_RADIUS;
  if (miss > reach) return 0;
  return damage * (0.25 + 0.75 * (1 - Math.max(0, miss - 6) / reach));
}

/**
 * Random preference added to every option's score (attacks scale it by aiWeight). Utilities get the
 * same spread as attacks, so a noisy (easy) CPU does not push Aegis / Earthmaker / Blink to the end.
 */
const jitter = (rng: Rng, noise: number): number => rng.range(0, noise);

/** Weapons the CPU aims at the rival. */
const ATTACK_WEAPONS: readonly WeaponId[] = [
  'ember', 'thunderhead', 'trident', 'starfall', 'fireworks', 'skipper', 'ricochet', 'burrower',
  'seeker', 'magma', 'tesla', 'singularity', 'sunbeam', 'faultline', 'comet',
  'meteor', 'domino', 'hydra', 'acid', 'caldera', 'sinkhole',
];

/**
 * Points a weapon typically scores from a good firing position: the opportunity cost of spending it
 * now. Every weapon must be fired by the end of the game, so this only shapes the order. Calibrated at
 * ~0.85 × the best measured score per weapon (scripts/qa-weapons-balance.mjs); Skipstone and Ricochet
 * only score on a direct hit, Fireworks mostly on a near miss. Magma Bloom and Caldera were raised by
 * what their fires measured once a burning tank kept scoring until the fire goes out (Magma ~30 fire
 * points of 47, Caldera ~21 of 50 on its best shots; Caldera's spread is wide, so it stays below 0.85×).
 */
const POTENTIAL: Record<WeaponId, number> = {
  ember: 26, thunderhead: 43, trident: 36, starfall: 30, fireworks: 20, skipper: 22, ricochet: 22,
  burrower: 36, seeker: 30, magma: 40, tesla: 32, singularity: 38, sunbeam: 48, faultline: 28,
  earthmaker: 0, aegis: 0, blink: 0, comet: 34,
  meteor: 44, domino: 21, hydra: 26, acid: 20, rampart: 0, caldera: 32, sinkhole: 30,
};

/** Share of the rival's remaining potential expected to land on us (Aegis valuation). */
const AEGIS_HIT_RATE = 0.45;

/** Rival weapons an Aegis shield is worth raising against. */
const HEAVY: readonly WeaponId[] = ['thunderhead', 'singularity', 'sunbeam', 'burrower', 'tesla', 'seeker', 'meteor', 'sinkhole'];

/**
 * A candidate for this turn. sol = null: no safe aimed shot, fire it harmlessly away ("dump").
 * luck = its random preference; approx = valued along another weapon's path (Gravity Well, not yet re-solved).
 */
interface Option {
  id: WeaponId; sol: Sol | null; exp: number; score: number; luck?: number; approx?: boolean;
  /** Rampart: where the wall should rise (NaN: nowhere useful), aimed lazily once chosen. */
  wallX?: number; wallY?: number;
}

/** Expected damage and self-safety of a weapon fired along `sol`. Returns -1 when unsafe. */
function expectedDamage(pl: Planner, id: WeaponId, sol: Sol): number {
  const w = WEAPONS[id];
  if (sol.miss >= 4000) return 0;
  // Blink and Rampart have no blast: only striking our own tank is out (it wastes the shot).
  if (w.damage === 0 && w.radius === 0) return sol.miss >= BIG ? -1 : 0;
  if (!pl.safe(sol, w.radius)) return -1;
  const meX = pl.meC.x, foeX = pl.foeC.x;
  const dxFoe = Math.abs(sol.ix - foeX), dxMe = Math.abs(sol.ix - meX);
  const base = blastDamage(w.damage, w.radius, sol.miss, sol.direct);
  switch (id) {
    case 'trident': case 'starfall': {
      // The fragments are what score: fly them (Gravity Well: past the bodies that may swallow them).
      const split = pl.splitDamage(w, sol);
      return split === null ? base : split;
    }
    // Rebounds and skips carry on past the first contact: follow them (bank shots count, and so do
    // rebounds that would come back at us).
    case 'skipper': case 'ricochet': return sol.direct ? w.damage : pl.reboundDamage(w, sol);
    case 'seeker': {
      // It locks on at the apex and flies straight at the rival: only a clear line from there pays.
      if (sol.miss >= 450 || sol.apexY > pl.foeC.y - 60) return base * 0.5;
      return pl.seekerClear(sol) ? w.damage * 0.8 : base * 0.5;
    }
    case 'magma': {
      // Lava splashes about ±120 px and runs downhill: never near our own tank.
      if (dxMe < LAVA_REACH && !pl.buried) return -1;
      // Fire: lava pooling at the rival keeps it burning a few seconds; the blast alone lights it briefly.
      return base + (sol.miss < 100 ? burnPoints(LAVA_BURN_S) : base > 0 ? burnPoints(BURN_FROM_BLAST) : 0);
    }
    case 'tesla': {
      const r = w.params.arcRange;
      if (Math.hypot(sol.ix - pl.meC.x, sol.iy - pl.meC.y) < r + 15 && !pl.buried) return -1;
      return base + (Math.hypot(sol.ix - foeX, sol.iy - pl.foeC.y) < r - 10 ? w.params.pulses * w.params.arcDamage : 0);
    }
    case 'singularity': {
      // The void eats the ground under a nearby rival, who sinks in and takes the full collapse.
      // Its pull drags tanks within pullRadius toward the hole: keep ours well clear of both.
      if (dxMe < w.params.maxRadius + TANK_HALF_WIDTH + 70 && !pl.buried) return -1;
      if (dxFoe < w.params.maxRadius + TANK_HALF_WIDTH * 0.5 && sol.iy > pl.foeC.y - 40) return w.damage * 0.95;
      return base;
    }
    case 'sunbeam': {
      // The live rule: damage scales with how much of the hull the column overlaps.
      const hw = w.params.halfWidth, reach = TANK_HALF_WIDTH + hw;
      if (dxMe < reach + 12 && !pl.buried) return -1;
      if (dxFoe >= reach) return 0;
      return w.damage * (0.5 + 0.5 * Math.min(1, (reach - dxFoe) / (2 * Math.min(TANK_HALF_WIDTH, hw))));
    }
    case 'faultline': {
      const er = w.params.eruptionRadius + TANK_HIT_RADIUS;
      let quake = 0;
      for (let k = 1; k <= w.params.eruptions; k++) {
        const off = quakeOffset(k);
        if (Math.abs(dxMe - off) < er + 8 && !pl.buried) return -1;
        if (Math.abs(dxFoe - off) < er) quake += w.params.eruptionDamage * 0.6;
      }
      return base + quake;
    }
    case 'comet': {
      // The live damage scaling: peak flight speed over launch speed (a swing-by through a well).
      const top = Math.max(sol.vmax, Math.hypot(sol.vx, sol.vy));
      const k = clamp(top / powerToSpeed(sol.power), w.params.minScale, w.params.maxScale);
      return blastDamage(Math.round(w.damage * k), w.radius, sol.miss, sol.direct);
    }
    // The new families are flown (or walked) with the live rules: see their helpers below.
    case 'meteor': return meteorDamage(pl, w, sol);
    case 'domino': return chainDamage(pl, w, sol, base);
    case 'hydra': return hydraDamage(pl, w, sol, base);
    case 'acid': return acidDamage(pl, w, sol, base);
    case 'caldera': return calderaDamage(pl, w, sol, base);
    case 'sinkhole': return sinkholeDamage(pl, w, sol);
    // Stars burst ~100-150 px out from the impact: they reward a near miss more than a direct hit.
    case 'fireworks': {
      if (dxMe < STAR_REACH && !pl.buried) return -1;
      return base + (sol.miss > 60 && sol.miss < 190 ? 8 : 0);
    }
    default: return base;
  }
}

// --- Sky strikes, clusters and terrain shapers ---------------------------------------------------

/** Scratch trace for sub-projectiles (meteors, bomblets, lava bombs); never the planner's own trace. */
const subTrace: TraceResult = makeTraceResult();

/**
 * Flies a sub-projectile of `w` from (x, y) the way the live sim does (Gravity Well: through the bodies) for at
 * most `maxTime` s (sub-projectiles that take longer have strayed far off: harmless, and not worth the work).
 */
function fly(pl: Planner, w: WeaponDef, x: number, y: number, vx: number, vy: number, maxTime: number,
  wind = true): TraceResult {
  const st = pl.st;
  const ax = wind ? windAccel(w, st.wind * pl.windK) : 0, ay = gravityAccel(w, st.gravity);
  pl.traces++;
  const r = pl.gravity
    ? traceBallistic(st.terrain, pl.targets, -1, x, y, vx, vy, ax, ay, maxTime, subTrace, GPLAN_STEP, GPLAN_PX,
      undefined, st.bodies, w.bodyPull)
    : traceBallistic(st.terrain, pl.targets, -1, x, y, vx, vy, ax, ay, maxTime, subTrace, PLAN_STEP, PLAN_PX);
  pl.work += r.steps;
  planStats.traces++;
  planStats.steps += r.steps;
  return r;
}

/**
 * Expected points of one sub-blast that ended trace `r` (`damage` / `radius`), or -1 when it would strike
 * our own tank or burst within reach of it. Swallowed or lost sub-projectiles are harmless (0).
 */
function subBlast(pl: Planner, r: TraceResult, damage: number, radius: number, margin = SUB_MARGIN): number {
  if (r.kind === CONTACT_TANK) return r.tank === pl.player ? (pl.buried ? 0 : -1) : damage;
  if (r.kind === CONTACT_NONE && !r.out && !pl.buried && Math.hypot(r.x - pl.meC.x, r.y - pl.meC.y) < STRAY_CLEAR) {
    return -1; // still flying near us when the trace gave up: it may well come down on us
  }
  if (r.kind !== CONTACT_TERRAIN) return 0;
  if (!pl.buried && Math.hypot(r.x - pl.meC.x, r.y - pl.meC.y) < radius + TANK_HIT_RADIUS + margin) return -1;
  return blastDamage(damage, radius, Math.hypot(r.x - pl.foeC.x, r.y - pl.foeC.y), false);
}

/** Extra clearance (px) every sub-blast keeps from our own tank (spawn jitter, terrain changes in between). */
const SUB_MARGIN = 12;
/**
 * Sub-projectile flights are followed for at most this long (s): meteors land in ~1 s, bomblets in ~2 s on a
 * planet surface; Gravity Well's weak gravity and swing-bys keep them up much longer.
 */
const SUB_TIME = 3.5;
const SUB_TIME_GRAVITY = 8;
/** A sub-projectile still in flight this close to us when its trace ends counts as unsafe. */
const STRAY_CLEAR = 450;
const subTime = (pl: Planner): number => (pl.gravity ? SUB_TIME_GRAVITY : SUB_TIME);
/** Sub-projectiles whose live spawn has a small seeded jitter are valued at this share. */
const SCATTER = 0.9;

/**
 * Meteor Rain: the beacon plants at the contact; `meteors` meteors fall from the world top at markX + offset
 * (offsets evenly over ±spread) toward (markX + offset × 0.35, markY) at fallSpeed (no wind drift). Each is
 * flown for real.
 * The beacon itself is harmless.
 */
function meteorDamage(pl: Planner, w: WeaponDef, sol: Sol): number {
  const p = w.params, n = Math.max(1, p.meteors);
  const mx = sol.ix, my = sol.iy;
  const reach = p.spread + w.radius + TANK_HIT_RADIUS + 60;
  // Far from both tanks: nothing to gain or fear (no traces spent).
  if (Math.abs(mx - pl.foeC.x) > reach && (pl.buried || Math.abs(mx - pl.meC.x) > reach)) return 0;
  let dmg = 0;
  for (let i = 0; i < n; i++) {
    const off = n > 1 ? -p.spread + (2 * p.spread * i) / (n - 1) : 0;
    const sx = mx + off, sy = -40, tx = mx + off * 0.35, ty = my;
    const d = Math.hypot(tx - sx, ty - sy) || 1;
    const r = fly(pl, w, sx, sy, ((tx - sx) / d) * p.fallSpeed, ((ty - sy) / d) * p.fallSpeed, subTime(pl), false);
    const v = subBlast(pl, r, w.damage, w.radius);
    if (v < 0) return -1;
    dmg += v;
  }
  return dmg * SCATTER;
}

/**
 * Domino: walks the live chain from the impact toward the rival (direction fixed at the impact; away from us
 * when the rival is within 20 px). Each link creeps `step` px along the surface in CHAIN_PROBE px moves,
 * climbing or dropping at most `climb` px from the previous link and stopping at overhangs, cliffs, gaps and
 * asteroid edges. Adds each link's blast until one reaches the rival. -1 when a link would burst by us.
 */
function chainDamage(pl: Planner, w: WeaponDef, sol: Sol, base: number): number {
  const p = w.params, t = pl.terrain;
  let x = sol.ix, y = sol.iy, dmg = base;
  // Far from both tanks (more than the whole chain's length): nothing to gain or fear.
  const run = p.links * p.step + p.linkRadius + 2 * p.links + TANK_HIT_RADIUS + 20;
  if (Math.abs(x - pl.foeC.x) > run && (pl.buried || Math.abs(x - pl.meC.x) > run)) return base;
  let dir = Math.abs(pl.foe.x - x) >= 20 ? Math.sign(pl.foe.x - x) : Math.sign(x - pl.me.x);
  if (dir === 0) dir = x < WORLD_W / 2 ? 1 : -1;
  // Seat the start on the ground under (or at the top of the rock around) the impact.
  let yy = Math.floor(y);
  if (t.isSolid(x, yy)) { while (yy > y - 40 && t.isSolid(x, yy - 1)) yy--; } else { while (yy < y + 40 && !t.isSolid(x, yy)) yy++; }
  y = yy;
  for (let k = 1; k <= p.links; k++) {
    // Creep to the next link along the surface.
    const y0 = y;
    let cx = x, cy = y, ok = true;
    for (let d = CHAIN_PROBE; ok && d <= p.step + 1e-6; d += CHAIN_PROBE) {
      cx = x + dir * Math.min(p.step, d);
      if (cx < 0 || cx >= WORLD_W) { ok = false; break; }
      let sy = Math.floor(cy);
      if (t.isSolid(cx, sy - 1)) {
        sy--;
        while (sy > y0 - p.climb && t.isSolid(cx, sy - 1)) sy--;
        if (t.isSolid(cx, sy - 1)) ok = false; // a wall taller than the climb, or an overhang
      } else {
        while (sy <= y0 + p.climb && !t.isSolid(cx, sy)) sy++;
        if (sy > y0 + p.climb) ok = false; // a cliff or a gap
      }
      cy = sy;
    }
    if (!ok) break;
    x = cx; y = cy;
    const ld = Math.round(p.linkDamage * (1 + p.growth * (k - 1))), lr = p.linkRadius + 2 * (k - 1);
    if (!pl.buried && Math.hypot(x - pl.meC.x, y - pl.meC.y) < lr + TANK_HIT_RADIUS + SUB_MARGIN) return -1;
    const dFoe = Math.hypot(x - pl.foeC.x, y - pl.foeC.y);
    if (dFoe <= lr + TANK_HIT_RADIUS) { dmg += blastDamage(ld, lr, dFoe, false); break; }
  }
  return dmg;
}

/** Domino: the chain creeps along the surface in moves of this many px (as the live walk). */
const CHAIN_PROBE = 4;

/** Velocity `speed` along the outward normal (nx, ny) turned by `deg` degrees. */
function fanned(nx: number, ny: number, deg: number, speed: number): Vec2 {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return { x: (nx * c - ny * s) * speed, y: (nx * s + ny * c) * speed };
}

/** Where (x, y) and along which outward normal (nx, ny) a cluster releases its bomblets (the live rule). */
const release = { x: 0, y: 0, nx: 0, ny: -1 };

/**
 * Hydra's release point for a contact at (x, y) (free point fx, fy) with tank `tank` (-1: terrain): off a
 * tank, up and away from its centre, just outside its hit circle; off the ground, along its normal.
 */
function releaseAt(pl: Planner, x: number, y: number, fx: number, fy: number, tank: number): void {
  if (tank >= 0) {
    const cx = pl.targets.cx[tank], cy = pl.targets.cy[tank];
    let nx = x - cx, ny = y - cy;
    const len = Math.hypot(nx, ny) || 1;
    nx = (nx / len) * 0.6; ny = Math.min(ny / len, 0) - 0.8;
    const l2 = Math.hypot(nx, ny);
    release.nx = nx / l2; release.ny = ny / l2;
    release.x = cx + release.nx * (TANK_HIT_RADIUS + 4);
    release.y = cy + release.ny * (TANK_HIT_RADIUS + 4);
    return;
  }
  const n = pl.terrain.normalAt(fx, fy, 6);
  if (n.x === 0 && n.y === 0) { release.nx = 0; release.ny = -1; } else { release.nx = n.x; release.ny = n.y; }
  release.x = fx + release.nx * 3;
  release.y = fy + release.ny * 3;
}

/** Hydra: the live spread jitters each bomblet's angle by up to this much (deg); Gravity Well checks both ends. */
const HYDRA_JITTER = 4;

/**
 * Hydra: the impact blast releases `heads` bomblets fanned around the upward surface normal (±fan at kick),
 * each bursting on contact into `subHeads` minis (±0.75 fan at 0.7 kick). All of them are flown for real.
 * In Gravity Well a bomblet's swing-by is chaotic: each is also flown at both ends of its angle jitter, and
 * any of those coming down on us makes the shot unsafe.
 */
function hydraDamage(pl: Planner, w: WeaponDef, sol: Sol, base: number): number {
  const p = w.params;
  // Bomblets fly ~250 px at most (minis ~150 more) on a planet: far from both tanks nothing changes.
  const reach = pl.gravity && !pl.thorough ? 800 : 520;
  if ((!pl.gravity || !pl.thorough) && Math.abs(sol.ix - pl.foeC.x) > reach && (pl.buried || Math.abs(sol.ix - pl.meC.x) > reach)) {
    return base;
  }
  releaseAt(pl, sol.ix, sol.iy, sol.fx, sol.fy, sol.direct ? 1 - pl.player : -1);
  const ox = release.x, oy = release.y, nx0 = release.nx, ny0 = release.ny;
  const heads = Math.max(1, p.heads), subs = Math.max(0, p.subHeads);
  let dmg = 0;
  for (let i = 0; i < heads; i++) {
    const deg = heads > 1 ? -p.fan + (2 * p.fan * i) / (heads - 1) : 0;
    if (pl.gravity && pl.thorough) {
      for (const j of [-HYDRA_JITTER, HYDRA_JITTER]) {
        const v = fanned(nx0, ny0, deg + j, p.kick);
        if (subBlast(pl, fly(pl, w, ox, oy, v.x, v.y, subTime(pl)), p.bombletDamage, p.bombletRadius) < 0) return -1;
      }
    }
    const v = fanned(nx0, ny0, deg, p.kick);
    const r = fly(pl, w, ox, oy, v.x, v.y, subTime(pl));
    const kind = r.kind, x = r.x, y = r.y, fx = r.fx, fy = r.fy, tank = kind === CONTACT_TANK ? r.tank : -1;
    const b = subBlast(pl, r, p.bombletDamage, p.bombletRadius);
    if (b < 0) return -1;
    dmg += b;
    if (kind !== CONTACT_TERRAIN && kind !== CONTACT_TANK) continue; // lost or swallowed: no minis
    releaseAt(pl, x, y, fx, fy, tank);
    const mx = release.x, my = release.y, nx1 = release.nx, ny1 = release.ny;
    const fan = p.fan * 0.75;
    for (let j = 0; j < subs; j++) {
      const u = fanned(nx1, ny1, subs > 1 ? -fan + (2 * fan * j) / (subs - 1) : 0, p.kick * 0.7);
      const m = subBlast(pl, fly(pl, w, mx, my, u.x, u.y, subTime(pl)), p.miniDamage, p.miniRadius);
      if (m < 0) return -1;
      dmg += m;
    }
  }
  return base + dmg * SCATTER;
}

/** Acid Flask: a drip within this many px of a hull's side counts as touching it (the live rule). */
const ACID_TOUCH = 4;
/** Acid Flask: our own hull keeps this much more clearance from every drip's path. */
const ACID_CLEAR = 24;
/** Acid Flask: points expected per drip that crawls through the rival (a couple of burns), at most ACID_MAX_DRIPS. */
const ACID_PER_DRIP = 2.5;
const ACID_MAX_DRIPS = 3;

/**
 * Acid Flask: each drip is sprayed out of the splash (the live mean spray: vx = u × 140 for u over [-1, 1],
 * vy = -115, no wind, no body pull), flown to where it lands, then crawls along the surface in its direction
 * (downhill where the slope says so) at 0.8 × dripSpeed for the rest of its life, stopping at walls, gaps
 * and the world's edge. A drip whose path crosses a hull at about its level burns it. -1 when any drip's
 * path would reach our own hull.
 */
function acidDamage(pl: Planner, w: WeaponDef, sol: Sol, base: number): number {
  const p = w.params, t = pl.terrain, st = pl.st;
  const crawl = p.dripSpeed * 0.8 * p.life;
  const reach = 180 + crawl + TANK_HALF_WIDTH + ACID_TOUCH + ACID_CLEAR;
  if (Math.abs(sol.ix - pl.foe.x) > reach && (pl.buried || Math.abs(sol.ix - pl.me.x) > reach)) return base;
  const n = Math.max(1, Math.round(p.drips));
  const step = p.dripSpeed * p.tickInterval;
  let touching = 0;
  for (let i = 0; i < n; i++) {
    const u = n > 1 ? (i / (n - 1)) * 2 - 1 : 0;
    const vx = u * 140;
    pl.traces++;
    const r = pl.gravity
      ? traceBallistic(t, null, -1, sol.fx + u * 4, sol.fy - 2, vx, -115, 0, st.gravity, 2.5, subTrace, GPLAN_STEP, GPLAN_PX)
      : traceBallistic(t, null, -1, sol.fx + u * 4, sol.fy - 2, vx, -115, 0, st.gravity, 2.5, subTrace, PLAN_STEP, PLAN_PX);
    pl.work += r.steps;
    if (r.kind !== CONTACT_TERRAIN) continue; // lost off the world or an asteroid's edge
    let x = r.fx, y = Math.floor(r.y);
    const probe = p.eatRadius + 6;
    const gl = t.surfaceY(x - probe, y - 40), gr = t.surfaceY(x + probe, y - 40);
    const dir = Math.abs(gr - gl) > 3 ? (gr > gl ? 1 : -1) : vx >= 0 ? 1 : -1;
    // Crawl along the surface; a drip at about a hull's level and within its sides burns it.
    const ticks = Math.floor(Math.max(0, p.life - r.time) / p.tickInterval);
    const meX = pl.me.x, meY = pl.me.y, foeX = pl.foe.x, foeY = pl.foe.y;
    const meReach = TANK_HALF_WIDTH + ACID_TOUCH + ACID_CLEAR, foeReach = TANK_HALF_WIDTH + ACID_TOUCH;
    let burns = false;
    for (let k = 0; k <= ticks; k++) {
      if (!pl.buried && Math.abs(x - meX) < meReach && y > meY - TANK_HULL_HEIGHT - 30 && y < meY + 30) return -1;
      if (Math.abs(x - foeX) < foeReach && y > foeY - TANK_HULL_HEIGHT - ACID_TOUCH && y < foeY + 20) burns = true;
      if (k === ticks) break;
      const nx = x + dir * step * 0.8;
      if (nx < 0 || nx >= WORLD_W) break;
      const ng = t.surfaceY(nx, y - step);
      if (ng <= Math.floor(y - step)) break; // a wall
      if (ng - y > 60) break; // over an edge: it falls (lost in the void, or lands far below: ignored)
      x = nx; y = ng;
    }
    if (burns) touching++;
  }
  if (touching === 0) return base;
  return base + Math.min(ACID_MAX_DRIPS, touching) * ACID_PER_DRIP + (pl.anchored ? 0 : 2);
}

/** Caldera: lava-bomb launch angles sampled across the fan (each at the slowest and fastest speed). */
const CALDERA_SAMPLES = 5;
/** Caldera: how far a bomb's lava droplets may splash and run from where it bursts (self-safety). */
const CALDERA_LAVA_RUN = 170;
const CALDERA_CLEAR_GRAVITY = 380;

/**
 * Caldera: the lava bombs leave the cone's tip at seeded angles within ±fan of vertical and seeded speeds, so
 * the fan is sampled (CALDERA_SAMPLES angles × the slowest and fastest speed, each flown for real) and the
 * expected bomb count is spread over the samples. The bombs cover one contiguous stretch either side of the
 * cone: our tank must stand clear of the stretch on its side, or the shot is unsafe (-1).
 */
function calderaDamage(pl: Planner, w: WeaponDef, sol: Sol, base: number): number {
  const p = w.params;
  const cx = sol.ix, tipY = sol.iy - p.coneHeight; // the vent atop the cone raised over the impact
  const meSide = pl.me.x >= cx ? 1 : -1;
  // Each bomb also splashes lava droplets that run on downhill: keep well clear of where they land.
  // Gravity Well: weak gravity flings the droplets far, and the bombs' random swing-bys between the samples
  // are chaotic: no sample may come down anywhere near us.
  const margin = SUB_MARGIN + (pl.gravity ? CALDERA_CLEAR_GRAVITY : CALDERA_LAVA_RUN);
  const reach = p.bombRadius + TANK_HIT_RADIUS + margin;
  if (!pl.gravity) {
    // Planet surface: no bomb flies further than its flat-ground range (plus slopes): far from both tanks
    // nothing changes (no traces spent).
    const range = (p.bombSpeedMax * p.bombSpeedMax) / Math.max(1, pl.st.gravity) * 1.25 + 80;
    if (Math.abs(cx - pl.foe.x) > range + reach && Math.abs(cx - pl.me.x) > range + reach) return base;
  }
  let sum = 0, mine = 0, samples = 0, lit = 0;
  // Gravity Well: swing-bys make the spray chaotic, so the fan is also flown from vents a few px either side
  // (safety only): a bomb that comes down near us from any of them rules the shot out.
  for (const dx of pl.gravity && pl.thorough ? CALDERA_VENT_JITTER : NO_JITTER) {
    for (const speed of [p.bombSpeedMin, p.bombSpeedMax]) {
      for (let i = 0; i < CALDERA_SAMPLES; i++) {
        const deg = -p.fan + (2 * p.fan * i) / (CALDERA_SAMPLES - 1);
        const a = (deg * Math.PI) / 180;
        const r = fly(pl, w, cx + dx, tipY, Math.sin(a) * speed, -Math.cos(a) * speed, subTime(pl));
        // How far toward our side the bombs reach (lost ones count where they left).
        if ((r.x - cx) * meSide > mine) mine = (r.x - cx) * meSide;
        const b = subBlast(pl, r, p.bombDamage, p.bombRadius, margin);
        if (b < 0) return -1;
        if (dx !== 0) continue;
        sum += b + (r.kind === CONTACT_TERRAIN && Math.abs(r.x - pl.foe.x) < 40 ? p.lavaDroplets * 1.5 : 0);
        if (b > 0) lit++;
        samples++;
      }
    }
  }
  if (!pl.buried && Math.abs(pl.me.x - cx) < mine + reach) return -1;
  // Fire: the rock's blast or any bomb that reaches the rival sets it burning (fires never stack, so once).
  const fire = burnPoints(BURN_FROM_BLAST) * (base > 0 ? 1 : Math.min(1, (lit / samples) * p.bombs));
  return base + (sum / samples) * p.bombs + fire;
}

/** Caldera (Gravity Well): vent offsets (px) the bomb fan is flown from; the centre one is valued. */
const CALDERA_VENT_JITTER: readonly number[] = [0, -8, 8];
const NO_JITTER: readonly number[] = [0];

/** Sinkhole: the funnel also clears this much above the ground it opens in (the live rule). */
const SINK_ABOVE = 80;

/** Fall damage of a drop of `fall` px (the live rule). */
const fallDamage = (fall: number): number =>
  fall <= FALL_DAMAGE_THRESHOLD ? 0 : Math.min(FALL_DAMAGE_MAX, Math.round((fall - FALL_DAMAGE_THRESHOLD) * FALL_DAMAGE_PER_PX));

/**
 * Sinkhole: a funnel `radius` wide at the ground surface by the contact narrowing to `depth` below it. A hull
 * over the core takes `damage`; on a planet surface a tank on the funnel also drops into it (fall damage).
 * -1 when our own hull is within the funnel's reach (it caves in under us).
 */
function sinkholeDamage(pl: Planner, w: WeaponDef, sol: Sol): number {
  const p = w.params, R = w.radius;
  const cx = sol.ix, ground = sol.iy;
  const above = SINK_ABOVE + TANK_HULL_HEIGHT;
  const myDy = pl.me.y - ground;
  if (!pl.buried && Math.abs(pl.me.x - cx) < R + TANK_HALF_WIDTH + 40 && myDy > -above - 30 && myDy < p.depth + 10) return -1;
  const dx = Math.abs(pl.foe.x - cx), dy = pl.foe.y - ground;
  // The funnel opens at the contact (and carves SINK_ABOVE px above it): a rival well above or below is untouched.
  if (dy < -above || dy > p.depth) return 0;
  let dmg = dx < R * p.coreFraction + TANK_HALF_WIDTH ? w.damage : 0;
  if (!pl.anchored && dx < R) {
    // The hull settles where the funnel wall under its nearer tread lies.
    const near = Math.max(0, dx - TANK_HALF_WIDTH * 0.5);
    dmg += fallDamage(p.depth * (1 - near / R) - Math.max(0, dy)) * 0.8;
  }
  return dmg;
}

/** Gravity Well: weapons re-solved on their own path per plan (each costs about RESOLVE_TRACES traces). */
const MAX_RESOLVES = 3;
const RESOLVE_TRACES = 90;
/** Gravity Well: traces granted for the whole-sky search of a weapon about to be dumped. */
const SKY_TRACES = 170;
/** Light weapons (gravity weight at least LIGHT_PULL) are re-solved in a wider window. */
const LIGHT_PULL = 1.3;
const RESOLVE_TRACES_LIGHT = 150;

/** The weapon flies a different path from the Ember Shell in Gravity Well (gravity weight or drift gravity). */
const flightDiffers = (id: WeaponId): boolean => WEAPONS[id].bodyPull !== 1 || WEAPONS[id].gravityScale !== 1;

/**
 * Trick-shot bonus the CPU expects from firing `id` along `sol`. Rebounding weapons bank only on a third
 * skip/rebound or one off a slope or wall (about one hit in five): counted at that expectation.
 */
function shotBonus(id: WeaponId, sol: Sol): number {
  if (sol.miss >= 4000) return 0;
  const bank = (id === 'skipper' || id === 'ricochet') && !sol.direct ? BANK_SHOT_BONUS * 0.2 : 0;
  return Math.min(SKILL_BONUS_CAP, sol.bonus + bank);
}

/** Gravity Well side-tracked bests come from approximate search traces: confirm the impact with the exact flight. */
function confirmSide(pl: Planner, id: WeaponId, sol: Sol): Sol {
  const side = copyOf(sol);
  if (sol.miss >= BIG) return side;
  const exact = pl.shoot(WEAPONS[id], side.angle, side.power, true);
  if (exact.direct === side.direct && Math.hypot(exact.ix - side.ix, exact.iy - side.iy) < 14) {
    side.ix = exact.ix; side.iy = exact.iy; side.bonus = exact.bonus;
  } else {
    side.miss = BIG;
  }
  return side;
}

/**
 * Gravity Well: solves weapon `id` on its own path (its gravity weight) in a window around the Ember
 * solution (heavier and lighter shells leave along nearly the same line).
 */
function resolveNear(pl: Planner, id: WeaponId, emberSol: Sol, dir: number): Sol {
  // Light shells (Starfall, Blink...) bend much more than the Ember Shell: search a wider window.
  const light = WEAPONS[id].bodyPull >= LIGHT_PULL;
  const da = light ? 12 : 6, dp = light ? 20 : 12;
  pl.grant(light ? RESOLVE_TRACES_LIGHT : RESOLVE_TRACES);
  const a0 = emberSol.miss < BIG ? (dir > 0 ? emberSol.angle : 180 - emberSol.angle) : 45;
  const p0 = emberSol.miss < BIG ? emberSol.power : 60;
  if (id === 'burrower') pl.burrow.miss = BIG; // re-tracked along the burrower's own traces
  const sol = pl.solve(WEAPONS[id], angleList(dir, clamp(a0 - da, 4, 170), clamp(a0 + da, 10, 176), 3), light ? 5 : 4, true,
    newSol(), clamp(p0 - dp, 10, 88), clamp(p0 + dp, 22, 100));
  return id === 'burrower' ? confirmSide(pl, id, pl.burrow) : sol;
}

/** Skipstone / Ricochet: no contact of the rebound chain may come closer than this to us (x distance). */
const REBOUND_CLEARANCE = 220;
/** Fireworks: its stars burst up to ~170 px from the impact (self-safety). */
const STAR_REACH = 220;
/** Magma Bloom: lava splash plus downhill run from the impact (self-safety). */
const LAVA_REACH = 190;
/** Magma Bloom: seconds a rival with lava pooling round it is expected to stay on fire (some droplets run off). */
const LAVA_BURN_S = 3;

function angleList(dir: number, from: number, to: number, step: number): number[] {
  const out: number[] = [];
  for (let a = from; a <= to + 1e-6; a += step) out.push(dir > 0 ? a : 180 - a);
  return out;
}

/**
 * Plans the CPU's shot for `player` (score mode). Every weapon with shots left is a candidate, valued
 * by the points it is expected to score this turn minus what it could score later (`POTENTIAL`, a
 * reserve that fades as the arsenal runs out): big guns wait for a clean line, cheap ones are spent
 * when blocked, Earthmaker buries the rival, Blink relocates out of a bad spot, Aegis goes up while the
 * rival still holds heavy weapons. Own-blast shots are never chosen (self-damage scores for the
 * rival): a weapon without a safe aimed shot is fired harmlessly away. `memory` lets normal difficulty
 * tighten its aim as the game goes on; allowDrive=false after the CPU already drove this turn.
 */
export function planShot(state: GameState, player: PlayerIndex, difficulty: Difficulty, rng: Rng,
  memory?: AiMemory, allowDrive = true): ShotPlan {
  const skill = SKILL[difficulty] ?? SKILL.normal;
  planStats.traces = 0;
  planStats.steps = 0;
  const me = state.tanks[player], foe = state.tanks[1 - player];
  const thinkTime = rng.range(0.9, 1.6);
  const avail = availableWeapons(me);
  const current = avail.includes(me.weapon) ? me.weapon : (avail[0] ?? me.weapon);
  const keep: ShotPlan = { angle: me.angle, power: me.power, weapon: current, thinkTime };
  if (avail.length === 0) return keep;

  const left = shotsLeft(me);
  const reserve = 0.55 * clamp((left - 1) / 6, 0, 1);
  const noise = difficulty === 'easy' ? 16 : difficulty === 'normal' ? 6 : 3;
  const pl = new Planner(state, player, skill.wind);
  const dir = foe.x >= me.x ? 1 : -1;
  const needsAim = avail.some(id => ATTACK_WEAPONS.includes(id) || id === 'earthmaker');
  // Gravity Well: bodies bend shots, so search the whole sky (backward lobs can slingshot round a planet).
  const emberSol = !needsAim ? newSol()
    : pl.gravity ? pl.solve(WEAPONS.ember, angleList(dir, 10, 170, 10), 10, true, newSol())
      : pl.solve(WEAPONS.ember, angleList(dir, 16, 88, 6), 8.2, true, newSol());

  const options: Option[] = [];
  /** Option for weapon `id` fired along `sol`: expected points this turn (trick-shot bonus included). */
  const option = (id: WeaponId, sol: Sol, luck: number, approx: boolean): Option => {
    const raw = sol.miss < BIG ? expectedDamage(pl, id, sol) : -1;
    const exp = Math.max(0, raw) * (1 + shotBonus(id, sol));
    return { id, sol: raw >= 0 ? copyOf(sol) : null, exp, score: exp - reserve * POTENTIAL[id] + luck, luck, approx };
  };
  for (const id of avail) {
    if (!ATTACK_WEAPONS.includes(id)) continue;
    let sol = emberSol;
    // Gravity Well: a weapon whose gravity weight (or drift gravity) differs flies its own path. It is
    // first valued along the ember path, then re-solved lazily below only if it is in contention.
    const approx = pl.gravity && id !== 'sunbeam' && flightDiffers(id);
    if (id === 'burrower') sol = pl.burrow;
    else if (id === 'sunbeam') sol = pl.beam;
    else if (!pl.gravity && (id === 'thunderhead' || id === 'singularity')) {
      const a0 = emberSol.miss < BIG ? (dir > 0 ? emberSol.angle : 180 - emberSol.angle) : 45;
      sol = pl.solve(WEAPONS[id], angleList(dir, clamp(a0 - 9, 8, 80), clamp(a0 + 9, 16, 89), 3), 8.2, true, newSol());
    }
    if (pl.gravity && id === 'sunbeam') sol = confirmSide(pl, id, sol);
    options.push(option(id, sol, jitter(rng, noise) * WEAPONS[id].aiWeight, approx));
  }
  if (pl.gravity) {
    // Re-solve the leading weapons that fly their own path (heavy shells bend less, light ones more) in a
    // window around the ember solution, until the leader is exactly planned (bounded work).
    for (let k = 0; k < MAX_RESOLVES; k++) {
      let lead: Option | null = null;
      for (const o of options) if (!lead || o.score > lead.score) lead = o;
      if (!lead || !lead.approx) break;
      const i = options.indexOf(lead);
      options[i] = option(lead.id, resolveNear(pl, lead.id, emberSol, dir), lead.luck ?? 0, false);
    }
  }
  let bestAttack = 0;
  for (const o of options) if (o.exp > bestAttack) bestAttack = o.exp;
  const blocked = bestAttack < 8;
  const close = Math.abs(foe.x - me.x) < 260;

  // Driving (normal/hard): off a ledge it is about to lose (a fall scores for the rival), or to a better
  // spot when blocked or when the shot from here is poor.
  const precarious = !pl.anchored && onLedge(pl.terrain, me.x, me.y);
  if (allowDrive && difficulty !== 'easy' && options.length > 0 && me.fuel > 30 &&
    (precarious || (blocked && rng.chance(difficulty === 'hard' ? 0.9 : 0.6)) || (bestAttack < 18 && rng.chance(0.35)))) {
    const drive = bestDrive(pl, dir, emberSol, precarious);
    if (drive !== 0) return { ...keep, drive, thinkTime };
  }

  if (me.ammo.aegis > 0) {
    // The shield lasts the game: it is worth the damage it will soak up, i.e. its full strength while the
    // rival still holds enough firepower to break it (heavy weapons most of all), fading only once the
    // rival's remaining arsenal could no longer get through it. So it goes up early to mid game, not last.
    let heavy = 0, incoming = 0;
    for (const id of ATTACK_WEAPONS) {
      const v = Math.max(0, foe.ammo[id] ?? 0) * POTENTIAL[id];
      if (HEAVY.includes(id)) heavy += v;
      incoming += v * AEGIS_HIT_RATE;
    }
    const soak = Math.min(WEAPONS.aegis.params.shield, incoming);
    const exp = me.shield > 0 ? 0.5 : soak * 0.6 + (heavy > 0 ? 4 : 0);
    // Like an attack it keeps much of its worth if raised a turn later (the rival's next shot is what a
    // delay risks): the same fading reserve applies to half its value, so a clean big hit goes first.
    options.push({ id: 'aegis', sol: null, exp, score: exp - reserve * 0.5 * soak * 0.6 + jitter(rng, noise) });
  }
  if (me.ammo.earthmaker > 0) {
    // Burying the rival makes its next shots blow up in its own face.
    const ok = emberSol.miss < BIG && pl.safe(emberSol, WEAPONS.earthmaker.radius + 20);
    const exp = ok ? (emberSol.miss < 90 ? 7 : 2.5) : 0.5;
    options.push({ id: 'earthmaker', sol: ok ? copyOf(emberSol) : null, exp, score: exp + jitter(rng, noise) });
  }
  if (me.ammo.blink > 0) {
    const plan = pl.anchored ? planBlinkRock(pl, foe) : { sol: planBlink(pl, foe), hop: false };
    const sol = plan.sol;
    const exp = !sol ? 0.3 : plan.hop ? 0.8 : 1.5 + (blocked ? 7 : 0) + (close ? 10 : 0);
    options.push({ id: 'blink', sol, exp, score: exp + jitter(rng, noise) });
  }

  if (me.ammo.rampart > 0) {
    // A wall in front of us while the rival has a clean line and firepower left; otherwise dumped harmlessly.
    const wall = rampartValue(pl, foe, dir);
    options.push({ id: 'rampart', sol: null, exp: wall.exp, score: wall.exp + jitter(rng, noise), wallX: wall.x, wallY: wall.y });
  }

  let choice = options[0];
  for (const o of options) if (o.score > choice.score) choice = o;
  if (choice.id === 'rampart' && choice.wallX !== undefined && choice.wallX === choice.wallX) {
    // Aimed only now that it is chosen (no spot reachable: spent harmlessly away).
    choice = { ...choice, sol: aimRampart(pl, choice.wallX, choice.wallY ?? 0, dir) };
  }
  if (pl.gravity && choice.id === 'earthmaker' && choice.sol && flightDiffers('earthmaker')) {
    // Earthmaker was valued along the Ember path; it flies its own (gravity weight): aim it on that.
    const own = resolveNear(pl, 'earthmaker', emberSol, dir);
    choice = { ...choice, sol: own.miss < 400 && pl.safe(own, WEAPONS.earthmaker.radius + 20) ? copyOf(own) : null };
  }
  const w = WEAPONS[choice.id];
  if (w.instant) return { ...keep, weapon: choice.id, thinkTime: 0.9 };
  if (!choice.sol && pl.gravity && ATTACK_WEAPONS.includes(choice.id)) {
    // Gravity Well: no hit near the Ember line (a light or heavy shell bends its own way): one coarse
    // whole-sky search for this weapon before spending it harmlessly.
    pl.grant(SKY_TRACES);
    const sky = pl.solve(w, angleList(dir, 10, 170, 10), 10, true, newSol());
    if (sky.miss < BIG && expectedDamage(pl, choice.id, sky) > 0) choice = { ...choice, sol: copyOf(sky) };
  }
  if (!choice.sol) {
    const dump = dumpShot(pl, w, dir);
    if (memory) { memory.lastMiss = BIG; memory.lastWeapon = choice.id; }
    return { angle: dump.angle, power: dump.power, weapon: choice.id, thinkTime };
  }
  let angle = choice.sol.angle;
  let power = choice.sol.power;
  if (pl.gravity && (choice.id === 'trident' || choice.id === 'starfall')) {
    // The parent path was aimed at the rival, but the fragments are what score, and bodies near the apex
    // can swallow them: nudge the lob for the best fragment rain.
    const better = bestSplitAim(pl, w, choice.sol, choice.exp);
    if (better) { angle = better.angle; power = better.power; }
  }

  // Aiming error (normal tightens with every shot this game), never into its own blast. The error is
  // re-flown: a slip that would throw an on-target shot out of the world or into a celestial body (a
  // slingshot amplifies small errors) is retried smaller, then dropped for the clean aim.
  const factor = difficulty === 'normal' ? Math.max(0.3, 1 - 0.12 * (memory?.shots ?? 0)) : 1;
  const aimed = choice.id !== 'blink' && choice.id !== 'earthmaker' && choice.id !== 'rampart';
  const onTarget = choice.sol.miss < 4000;
  // Every candidate is verified as it will really be fired: the live flight step (planning traces are
  // coarser, and a shot grazing the ground by the muzzle can differ) at the 0.1-rounded aim the turn uses.
  const check = new Planner(state, player, 1);
  check.thorough = true;
  let verified = false;
  // Gravity Well Hydra / Caldera: a chaotic footprint. When even the clean aim is unsafe, no slip will do.
  const chaotic = check.gravity && (choice.id === 'hydra' || choice.id === 'caldera');
  const hopeless = chaotic && expectedDamage(check, choice.id, check.shoot(w, round1(angle), round1(power), true)) < 0;
  for (let k = 0; k <= 4 && !verified && !hopeless; k++) {
    // Four noisy tries with shrinking error, then the clean aim.
    const shrink = k < 4 ? factor * (1 - k * 0.3) : 0;
    const a = round1(clamp(angle + rng.gaussian() * skill.angleSigma * shrink, 0, 180));
    const p = round1(clamp(power + rng.gaussian() * skill.powerSigma * shrink, 5, 100));
    const s = check.shoot(w, a, p, true);
    // The slip must stay safe for this weapon's whole footprint (beam column, rebounds, lava, fragments...).
    // Hard never lets its (small) jitter turn a hit into a graze off an obstacle.
    const ok = (k === 4 || (!(onTarget && s.miss >= 4000) &&
      (difficulty !== 'hard' || !aimed || s.miss < Math.max(70, choice.sol.miss * 2 + 30)))) &&
      // Interspace Blink: the slip must still re-form the tank on a steady spot.
      (choice.id !== 'blink' || !check.anchored || blinkLands(check, s, k < 4));
    // A shot that only just clears the ground by the muzzle is a knife edge (the hull may still settle a
    // hair before firing): its neighbours must clear it too.
    // The footprint check (the costliest) comes last.
    if (ok && check.clearsMuzzle(w, clamp(a - EDGE_BAND, 0, 180), p) && check.clearsMuzzle(w, clamp(a + EDGE_BAND, 0, 180), p) &&
      expectedDamage(check, choice.id, s) >= 0) {
      angle = a; power = p; verified = true;
    }
  }
  if (!verified) {
    // Even the clean aim would hurt us as really flown: spend the weapon harmlessly instead.
    const dump = dumpShot(check, w, dir);
    if (memory) { memory.lastMiss = BIG; memory.lastWeapon = choice.id; }
    return { angle: dump.angle, power: dump.power, weapon: choice.id, thinkTime };
  }
  if (memory) { memory.lastMiss = choice.sol.miss; memory.lastWeapon = choice.id; }
  return { angle, power, weapon: choice.id, thinkTime };
}

const round1 = (v: number): number => Math.round(v * 10) / 10;
/** Aim verification: the shot must also clear the muzzle this many degrees either side... */
const EDGE_BAND = 0.25;
/** ...over its first this-many seconds of flight. */
const MUZZLE_CHECK_TIME = 0.6;

/** Gravity Well split aim: (angle, power) nudges tried around the parent solution. */
const SPLIT_NUDGES: readonly (readonly [number, number])[] = [[-5, 0], [5, 0], [-10, 0], [10, 0], [0, -7], [0, 7], [5, 7], [-5, -7]];

/** The nudged lob whose fragments are expected to score more than `exp`, or null. */
function bestSplitAim(pl: Planner, w: WeaponDef, sol: Sol, exp: number): { angle: number; power: number } | null {
  let best: { angle: number; power: number } | null = null, bestExp = exp + 2;
  for (const [da, dp] of SPLIT_NUDGES) {
    const s = pl.shoot(w, clamp(sol.angle + da, 0, 180), clamp(sol.power + dp, 5, 100));
    if (s.miss >= BIG || !pl.safe(s, w.radius)) continue;
    const a = s.angle, p = s.power;
    const d = pl.splitDamage(w, s);
    const e = d === null ? blastDamage(w.damage, w.radius, s.miss, s.direct) : d;
    if (e > bestExp) { bestExp = e; best = { angle: a, power: p }; }
  }
  return best;
}

function copyOf(s: Sol): Sol {
  const o = newSol();
  copySol(o, s);
  return o;
}

/**
 * Blink: a flat, high spot at a comfortable distance from the rival, close to where we are; returns the
 * shot that lands the beacon there (or null when no reachable spot was found).
 */
function planBlink(pl: Planner, foe: TankState): Sol | null {
  const t = pl.terrain;
  let bx = -1, by = 0, bv = -Infinity;
  for (let x = MIN_TANK_X + 30; x <= MAX_TANK_X - 30; x += 36) {
    const d = Math.abs(x - foe.x);
    if (d < 380 || d > 950) continue;
    const y = t.heightAt(x);
    if (y >= t.bedrockTop - 6) continue;
    const slope = Math.abs(t.heightAt(x + 24) - t.heightAt(x - 24)) / 48;
    if (slope > 0.6) continue;
    const v = (t.h - y) * 0.5 - Math.abs(x - pl.me.x) * 0.2 - slope * 120;
    if (v > bv) { bv = v; bx = x; by = y; }
  }
  if (bx < 0) return null;
  // Aim at the spot instead of the rival (the side-tracked bests are no longer needed at this point).
  const fx = pl.foeC.x, fy = pl.foeC.y;
  pl.foeC.x = bx; pl.foeC.y = by - 2;
  pl.grant(110);
  const d = bx >= pl.me.x ? 1 : -1;
  const sol = pl.solve(WEAPONS.blink, angleList(d, 30, 82, 8), 10, true, newSol());
  pl.foeC.x = fx; pl.foeC.y = fy;
  return sol.miss < 70 ? copyOf(sol) : null;
}

/**
 * Interspace Blink: the bodies bend a light beacon hard, so instead of aiming at a chosen spot the CPU
 * sweeps the whole sky once (coarse step) and keeps the beacons that strike rock, valued by where the live
 * re-forming rule (rockLanding) puts the tank: steady spots off the rival's doorstep first (a chewed-up
 * spot only as a last resort), near where it is, a comfortable distance from the rival and high up. The
 * pick is confirmed with the exact flight.
 * `hop` = only spots close to our own position were found (a harmless relocation, low value).
 */
function planBlinkRock(pl: Planner, foe: TankState): { sol: Sol | null; hop: boolean } {
  const t = pl.terrain;
  const w = WEAPONS.blink;
  const landing = { x: 0, y: 0, steady: false };
  const value = (s: Sol): number => {
    if (s.miss >= BIG || s.direct || pl.trace.kind !== CONTACT_TERRAIN) return -Infinity;
    const l = rockLanding(t, s.ix, s.iy, foe.x, BLINK_GAP, landing);
    if (l.x !== l.x) return -Infinity;
    const dFoe = Math.abs(l.x - foe.x);
    if (dFoe < BLINK_MIN_FOE) return -Infinity;
    // A steady spot off the rival's doorstep if at all possible; a worse one (late in a game the rocks are
    // chewed up) only as a last resort, still better than a beacon lost in the void.
    return -Math.abs(l.x - pl.me.x) * 0.15 - Math.abs(dFoe - 650) * 0.05 + (t.h - l.y) * 0.05 -
      (dFoe < 300 ? 200 : 0) - (l.steady ? 0 : 400);
  };
  pl.grant(BLINK_TRACES);
  const found: { angle: number; power: number; v: number }[] = [];
  // Soft shots first: short, cheap flights that land near us (long ones may run out of budget).
  for (let p = 10; p <= 90 && !pl.exhausted(); p += 10) {
    for (let a = 10; a <= 170; a += 10) {
      if (pl.exhausted()) break;
      const v = value(pl.shoot(w, a, p));
      if (v > -Infinity) found.push({ angle: a, power: p, v });
    }
  }
  found.sort((x, y) => y.v - x.v);
  // Coarse search flights near rock edges can differ from the exact one: confirm the best few in turn.
  for (let k = 0; k < Math.min(BLINK_CONFIRM, found.length); k++) {
    const f = found[k];
    const s = pl.shoot(w, f.angle, f.power, true); // the exact flight
    if (value(s) > -Infinity) {
      const near = Math.abs(landing.x - pl.me.x) < 160 || !landing.steady;
      return { sol: copyOf(s), hop: near };
    }
  }
  return { sol: null, hop: false };
}

/** Rampart: the wall goes up this far in front of our hull centre (toward the rival). */
const RAMPART_OFFSET = TANK_HALF_WIDTH + 52;
/** Rampart: the beacon must plant this far ahead of our hull centre (x, toward the rival). */
const RAMPART_MIN_AHEAD = TANK_HALF_WIDTH + 22;
const RAMPART_MAX_AHEAD = TANK_HALF_WIDTH + 170;
/** Rampart: the rival's remaining potential (points) below which a wall is not worth raising (one light shot). */
const RAMPART_MIN_THREAT = 30;
/** Rampart: traces granted for aiming the beacon. */
const RAMPART_TRACES = 160;

/**
 * Rampart: a wall just in front of our tank is worth raising while the rival still holds real firepower
 * and has a clean line at us (the straight line from its turret reaches our hull, passing below the
 * future wall's top). Returns its value and the wall's spot (x = NaN: no useful spot; spend it harmlessly).
 * Aiming the beacon (aimRampart) is left until the Rampart is actually chosen.
 */
function rampartValue(pl: Planner, foe: TankState, dir: number): { exp: number; x: number; y: number } {
  const t = pl.terrain;
  const none = (exp: number) => ({ exp, x: NaN, y: 0 });
  let threat = 0;
  for (const id of ATTACK_WEAPONS) threat += Math.max(0, foe.ammo[id] ?? 0) * POTENTIAL[id];
  if (threat < RAMPART_MIN_THREAT) return none(0.2);
  const wx = pl.me.x + dir * RAMPART_OFFSET;
  if (wx < 4 || wx > WORLD_W - 4) return none(0.2);
  const wy = t.surfaceY(wx, pl.me.y - 80);
  // Only on the ground about our level (not off a cliff edge or up a wall).
  if (wy >= t.h || Math.abs(wy - pl.me.y) > 50) return none(0.2);
  const piv = turretPivot(foe);
  if (t.raycast(piv.x, piv.y, pl.meC.x, pl.meC.y) !== null) return none(0.3); // already covered
  const u = (wx - piv.x) / (pl.meC.x - piv.x || 1);
  const lineY = piv.y + (pl.meC.y - piv.y) * u;
  if (lineY < wy - WEAPONS.rampart.params.height + 10) return none(0.3); // it fires down over any wall
  return { exp: Math.min(9, 3 + threat * 0.025), x: wx, y: wy };
}

/** Rampart: the beacon shot that plants at (wx, wy), or null. */
function aimRampart(pl: Planner, wx: number, wy: number, dir: number): Sol | null {
  const w = WEAPONS.rampart;
  // Aim the beacon at the spot (the side-tracked bests are no longer needed at this point).
  // The rival is no target here (a beacon striking it would rank as a 'direct hit').
  const fx = pl.foeC.x, fy = pl.foeC.y, foe = 1 - pl.player, alive = pl.targets.alive[foe];
  pl.foeC.x = wx; pl.foeC.y = wy - 2;
  pl.targets.alive[foe] = 0;
  pl.grant(RAMPART_TRACES);
  // Flat shots plant it quickly just ahead; lobs suit planet surfaces (in Gravity Well the bodies carry them off).
  const sol = pl.gravity
    ? pl.solve(w, angleList(dir, 0, 60, 5), 4, true, newSol(), 0, 36)
    : pl.solve(w, angleList(dir, 4, 86, 6), 8, true, newSol(), 6, 78);
  pl.foeC.x = fx; pl.foeC.y = fy;
  pl.targets.alive[foe] = alive;
  // Anywhere between just clear of our hull and a short way ahead, about our level, still shields us.
  const ahead = (sol.ix - pl.me.x) * dir;
  if (sol.miss >= BIG || sol.direct || ahead < RAMPART_MIN_AHEAD || ahead > RAMPART_MAX_AHEAD || Math.abs(sol.iy - wy) > 40) return null;
  return copyOf(sol);
}

/** Interspace Blink: never re-form closer than this to the rival. */
const BLINK_MIN_FOE = 170;
/** Interspace Blink: sweep candidates re-flown exactly (best first) until one lands as planned. */
const BLINK_CONFIRM = 8;
/** Interspace Blink: traces granted for its whole-sky sweep. */
const BLINK_TRACES = 260;
/** Interspace Blink: the re-formed tank keeps this gap from the rival (as the live teleport). */
const BLINK_GAP = TANK_HALF_WIDTH * 2 + 6;

/**
 * Interspace Blink: whether a beacon traced into `s` (pl.trace = its trace) re-forms the tank on rock at
 * least BLINK_MIN_FOE from the rival (steady, when `steady`).
 */
function blinkLands(pl: Planner, s: Sol, steady: boolean): boolean {
  if (s.miss >= BIG || s.direct || pl.trace.kind !== CONTACT_TERRAIN) return false;
  const l = rockLanding(pl.terrain, s.ix, s.iy, pl.foe.x, BLINK_GAP, blinkScratch);
  return l.x === l.x && Math.abs(l.x - pl.foe.x) >= BLINK_MIN_FOE && (l.steady || !steady);
}
const blinkScratch = { x: 0, y: 0, steady: false };

/** A harmless way to spend a weapon: the shot that lands farthest from our own tank (rival side first). */
function dumpShot(pl: Planner, w: WeaponDef, dir: number): { angle: number; power: number } {
  const cands: { angle: number; power: number; d: number; sol: Sol }[] = [];
  // A wall is best raised far behind us (or lost off the world): it then blocks nobody's line.
  const sides = w.id === 'rampart' ? [-dir, dir] : [dir, -dir];
  for (const side of sides) {
    for (const a of [62, 48, 76]) {
      for (const p of [96, 78]) {
        const angle = side > 0 ? a : 180 - a;
        const s = pl.shoot(w, angle, p, true);
        if (s.miss >= BIG) continue; // own tank
        const d = s.miss >= 5000 ? 5000 : Math.hypot(s.ix - pl.meC.x, s.iy - pl.meC.y) + (side === sides[0] ? 40 : 0);
        cands.push({ angle, power: p, d, sol: copyOf(s) });
      }
    }
    if (cands.some(c => c.d >= 5000)) break;
  }
  // Farthest first; its footprint (bomb fans, chains, drips, meteors...) must stay clear of us too.
  cands.sort((x, y) => y.d - x.d);
  const footprint = ATTACK_WEAPONS.includes(w.id);
  for (const c of cands) {
    if (c.d >= 5000 || !footprint || expectedDamage(pl, w.id, c.sol) >= 0) return { angle: c.angle, power: c.power };
  }
  return cands.length ? { angle: cands[0].angle, power: cands[0].power } : { angle: dir > 0 ? 60 : 120, power: 90 };
}

/**
 * True when a tank at (x, y) stands at the brink of a damaging drop with part of that side of its hull
 * already over thin air: the next blast nearby will tip it over the edge.
 */
function onLedge(t: Terrain, x: number, y: number): boolean {
  for (const side of [-1, 1]) {
    const drop = t.surfaceY(x + side * (TANK_HALF_WIDTH + 14), y - 30) - y;
    if (drop <= FALL_DAMAGE_THRESHOLD) continue;
    for (const o of SUPPORT_OFFSETS) {
      if (o * side <= 0) continue;
      if (t.surfaceY(x + o, y - 2) - y > 6) return true;
    }
  }
  return false;
}

const DRIVE_PROBE_STEP = 2;

/**
 * Walks a drive of `off` px the way the live sim moves a tank (surfaceStep up slopes, small drops
 * stepped down, bigger ones fallen). Returns where the tank stops (a wall or steep slope stops it
 * early), or null when the path drops it far enough to hurt or it would not rest at the end.
 */
function drivePath(t: Terrain, me: TankState, off: number, anchored: boolean): Vec2 | null {
  let x = me.x, y = me.y;
  const dir = off > 0 ? 1 : -1;
  const n = Math.floor(Math.abs(off) / DRIVE_PROBE_STEP);
  for (let i = 0; i < n; i++) {
    const slope = treadSlope(groundTilt(t, x, y));
    // Interspace: the live drive stops at the rock's edge, and an anchored tank never falls.
    const ny = driveStep(t, x, y, dir * DRIVE_PROBE_STEP, slope, anchored);
    if (ny !== ny) break; // blocked: the drive ends here
    x += dir * DRIVE_PROBE_STEP;
    if (anchored) { y = ny; continue; }
    if (ny <= y + 2.5) { y = ny; continue; }
    if (supportMask(t, x, y, slope) !== 0) continue;
    const rest = Math.min(hullRest(t, x, y, slope), t.bedrockTop);
    if (rest - y > FALL_DAMAGE_THRESHOLD) return null;
    y = rest;
  }
  if (!anchored && (tipDirection(t, x, y, treadSlope(groundTilt(t, x, y)), 0) !== 0 || onLedge(t, x, y))) return null;
  return { x, y };
}

/**
 * Tries short drives either way (each walked like the real drive); returns the signed distance to a
 * spot with a clearly better shot, or 0. Off a ledge any safe spot will do (falling would cost more).
 */
function bestDrive(pl: Planner, dir: number, current: Sol, precarious: boolean): number {
  const t = pl.terrain;
  const me = pl.me;
  const reach = Math.min(me.fuel - 6, 120);
  const baseExp = blastDamage(WEAPONS.ember.damage, WEAPONS.ember.radius, current.miss, current.direct);
  let bestOff = 0, bestExp = precarious ? -1 : baseExp + 6;
  const ox = me.x, oy = me.y, otilt = me.tilt;
  // A coarse grid is enough to compare spots (and keeps the planning frame short).
  pl.grant(3 * 25);
  for (const off of [reach * dir, -reach * dir, reach * 0.5 * dir]) {
    const end = drivePath(t, me, off, pl.anchored);
    if (!end || Math.abs(end.x - ox) < 20) continue;
    pl.setPose(end.x, end.y, groundTilt(t, end.x, end.y));
    const s = pl.solve(WEAPONS.ember, angleList(dir, 24, 84, 15), 15, false, newSol(), 28, 100);
    const exp = blastDamage(WEAPONS.ember.damage, WEAPONS.ember.radius, s.miss, s.direct);
    if (exp > bestExp) { bestExp = exp; bestOff = end.x - ox; }
  }
  pl.setPose(ox, oy, otilt);
  return Math.round(bestOff);
}
