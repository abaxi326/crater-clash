/** Skill shots (both modes), near misses, gravity weights and the Comet. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/sim/game.ts';
import { flatScenario, runUntil } from '../src/sim/scenario.ts';
import { packRGBA } from '../src/core/color.ts';
import {
  BANK_MIN_BOUNCES, BANK_SHOT_BONUS, EVENT_HORIZON_BONUS, LONG_SHOT_BONUS, MAX_SUBSTEP, NEAR_MISS_DISTANCE, ORBIT_ANGLE, ORBIT_BONUS,
  PROJECTILE_MAX_AGE_GRAVITY, SKILL_BONUS_CAP, SLINGSHOT_BONUS, SLINGSHOT_MIN_TURN, TANK_HIT_RADIUS,
} from '../src/core/constants.ts';
import type { GameEvent } from '../src/core/events.ts';
import { muzzlePoint, muzzleVelocity, tankCenter } from '../src/core/geometry.ts';
import type { GravityBody, GravityBodyKind, PlayerIndex, SkillKind } from '../src/core/types.ts';
import { ALL_WEAPON_IDS, WEAPONS, type WeaponId } from '../src/core/weapons.ts';
import {
  CONTACT_TANK, CONTACT_TERRAIN, FlightSkill, TankTargets, makeTraceResult, skillBonus, traceBallistic,
} from '../src/sim/physics.ts';

type Ev = GameEvent;
const record = (g: Game): Ev[] => {
  const out: Ev[] = [];
  g.events.on(e => out.push(e));
  return out;
};
const of = <T extends Ev['type']>(evs: Ev[], type: T) => evs.filter(e => e.type === type) as Extract<Ev, { type: T }>[];
const internal = (g: Game): any => g as any;
const flightDone = (g: Game) => () => g.state.projectiles.length === 0 && g.state.hazards.length === 0;

const MU: Record<GravityBodyKind, (r: number) => number> = {
  planet: r => 85 * r ** 3, gasGiant: r => 48 * r ** 3, moon: r => 120 * r ** 3, blackHole: () => 2.4e7,
};
const body = (id: number, kind: GravityBodyKind, x: number, y: number, radius: number): GravityBody =>
  ({ id, kind, x, y, radius, mu: MU[kind](radius), seed: 1, ring: false, tilt: 0 });
const space = (bodies: GravityBody[], over: Parameters<typeof flatScenario>[0] = {}): Game =>
  flatScenario({ mode: 'gravity', ground: 760, x0: 300, x1: 1600, bodies, ...over });

function launch(g: Game, weapon: WeaponId, x: number, y: number, vx: number, vy: number, owner: PlayerIndex = 0) {
  const p = internal(g).spawnProjectile(weapon, owner, x, y, vx, vy, 'ballistic', false);
  internal(g).setPhase('flight');
  return p;
}

/** Starts a shot's skill record for player 0 (as 'fire' does) with the given tracked values. */
function shotWith(g: Game, rec: Partial<{ sling: number; orbit: number; bh: number; path: number; bounced: boolean }> = {}): void {
  internal(g).resetShot(0, true);
  Object.assign(internal(g).shot, rec);
}

/** A blast by player 0 right on the rival (direct hit, full damage). */
function hitRival(g: Game, damage = 30): void {
  const c = tankCenter(g.state.tanks[1]);
  internal(g).blast(c.x, c.y, 40, damage, 'ember', 'standard', 0, true, 1);
}

// --- Award rules -----------------------------------------------------------------------

test('each skill-shot kind awards its bonus on rival damage and emits skillShot right after the damage', () => {
  const cases: [Partial<{ sling: number; orbit: number; bh: number; path: number; bounced: boolean }>, SkillKind[], number][] = [
    [{ sling: 0b1 }, ['slingshot'], SLINGSHOT_BONUS],
    [{ sling: 0b1011 }, ['slingshot', 'slingshot', 'slingshot'], 3 * SLINGSHOT_BONUS],
    [{ sling: 0b11111 }, ['slingshot', 'slingshot', 'slingshot'], 3 * SLINGSHOT_BONUS], // at most SLINGSHOT_MAX
    [{ orbit: ORBIT_ANGLE + 0.01 }, ['orbit'], ORBIT_BONUS],
    [{ orbit: ORBIT_ANGLE - 0.05 }, [], 0],
    [{ bh: 1.6 }, ['eventHorizon'], EVENT_HORIZON_BONUS],
    [{ bh: 1.8 }, [], 0],
    [{ path: 2650 }, ['longShot'], LONG_SHOT_BONUS],
    [{ path: 2500 }, [], 0],
    [{ bounced: true }, ['bankShot'], BANK_SHOT_BONUS],
    [{ sling: 0b111, orbit: 5, bh: 1.2, path: 3000, bounced: true },
      ['slingshot', 'slingshot', 'slingshot', 'orbit', 'eventHorizon', 'longShot', 'bankShot'], SKILL_BONUS_CAP],
  ];
  for (const [rec, kinds, bonus] of cases) {
    const g = space([]);
    const evs = record(g);
    shotWith(g, rec);
    hitRival(g, 30);
    const dmg = of(evs, 'damage');
    assert.equal(dmg.length, 1);
    assert.equal(dmg[0].amount, 30);
    assert.equal(dmg[0].scoreAfter, 30, 'damage.scoreAfter excludes the bonus');
    const ss = of(evs, 'skillShot');
    const t0 = g.state.tanks[0];
    if (bonus === 0) {
      assert.equal(ss.length, 0, JSON.stringify(rec));
      assert.equal(t0.score, 30);
      assert.equal(t0.stats.skillPoints, 0);
      assert.equal(t0.stats.bestShot, null);
      continue;
    }
    assert.equal(ss.length, 1, JSON.stringify(rec));
    const e = ss[0];
    assert.equal(evs.indexOf(e), evs.indexOf(dmg[0]) + 1, 'right after its damage event');
    assert.deepEqual(e.kinds, kinds);
    assert.ok(Math.abs(e.bonus - bonus) < 1e-9, `bonus ${e.bonus}`);
    assert.equal(e.points, Math.round(30 * bonus));
    assert.equal(e.player, 0);
    assert.equal(e.x, dmg[0].x);
    assert.equal(e.y, dmg[0].y);
    assert.equal(t0.score, 30 + e.points);
    assert.equal(t0.stats.skillPoints, e.points);
    assert.deepEqual(t0.stats.bestShot, { points: e.points, kinds });
  }
});

test('skill bonus: every rival damage instance of the shot earns it; self-damage, shields and other shots do not', () => {
  const g = space([]);
  const evs = record(g);
  const t0 = g.state.tanks[0], t1 = g.state.tanks[1];
  shotWith(g, { sling: 0b1 });
  hitRival(g, 30);
  hitRival(g, 18); // a second instance (fragment, hazard pulse...) of the same shot
  const a = Math.round(30 * SLINGSHOT_BONUS), b = Math.round(18 * SLINGSHOT_BONUS);
  assert.deepEqual(of(evs, 'skillShot').map(e => e.points), [a, b]);
  assert.equal(t0.stats.skillPoints, a + b);
  assert.equal(t0.stats.bestShot?.points, a + b);
  // Self-damage never earns a bonus (it scores for the rival as usual).
  const c0 = tankCenter(t0);
  internal(g).blast(c0.x, c0.y, 40, 20, 'ember', 'standard', 0, true, 0);
  assert.equal(of(evs, 'skillShot').length, 2);
  assert.equal(t1.score, 20);
  // Damage soaked by a shield scores nothing, so earns nothing.
  t1.shield = 60;
  hitRival(g, 30);
  assert.equal(of(evs, 'skillShot').length, 2);
  t1.shield = 0;
  // The rival's damage to us during our shot is not our trick.
  internal(g).blast(c0.x, c0.y, 40, 10, 'ember', 'standard', 1, true, 0);
  assert.equal(of(evs, 'skillShot').length, 2);
  // A new shot starts a new record: no tricks, no bonus; a better trick shot replaces bestShot.
  shotWith(g, {});
  hitRival(g, 30);
  assert.equal(of(evs, 'skillShot').length, 2);
  shotWith(g, { orbit: 5, bounced: true });
  hitRival(g, 30);
  const c = Math.round(30 * (ORBIT_BONUS + BANK_SHOT_BONUS));
  assert.ok(c > a + b);
  assert.equal(of(evs, 'skillShot').at(-1)!.points, c);
  assert.deepEqual(t0.stats.bestShot, { points: c, kinds: ['orbit', 'bankShot'] });
  assert.equal(t0.stats.skillPoints, a + b + c);
});

test('nearMiss: once per shot, when it settles: its closest blast just short of the rival, only if nothing of it scored', () => {
  const g = space([]);
  const evs = record(g);
  const c = tankCenter(g.state.tanks[1]);
  const R = 40;
  const at = (gap: number) => internal(g).blast(c.x - (R + TANK_HIT_RADIUS + gap), c.y, R, 30, 'ember', 'standard', 0, false, -1);
  const settle = () => internal(g).settleShot();
  shotWith(g);
  at(NEAR_MISS_DISTANCE + 5); // too far
  settle();
  assert.equal(of(evs, 'nearMiss').length, 0);
  shotWith(g);
  at(40);
  at(20);
  at(55);
  assert.equal(of(evs, 'nearMiss').length, 0, 'nothing announced mid-shot');
  settle();
  settle(); // only once per shot
  const nm = of(evs, 'nearMiss');
  assert.equal(nm.length, 1);
  assert.equal(nm[0].player, 0);
  assert.ok(Math.abs(nm[0].distance - 20) < 1e-6, 'the closest blast of the shot');
  assert.equal(nm[0].x, c.x - (R + TANK_HIT_RADIUS + 20));
  assert.equal(of(evs, 'damage').length, 0);
  // A shot that scores on the rival after a close blast (a Tesla arc, a firework star) is no near miss.
  shotWith(g);
  at(30);
  hitRival(g, 10);
  settle();
  assert.equal(of(evs, 'nearMiss').length, 1);
  // Nor one whose blast made the rival fall (fall damage credited to the shooter).
  shotWith(g);
  at(30);
  internal(g).damageTank(1, 6, 'fall', false, 0, c.x, c.y);
  settle();
  assert.equal(of(evs, 'nearMiss').length, 1);
  // The rival's own blasts and harmless (Earthmaker) blasts are not our near misses.
  shotWith(g);
  internal(g).blast(c.x - (R + TANK_HIT_RADIUS + 30), c.y, R, 0, 'earthmaker', 'dirt', 0, true, -1, false);
  internal(g).blast(c.x - (R + TANK_HIT_RADIUS + 30), c.y, R, 30, 'ember', 'standard', 1, true, -1);
  settle();
  assert.equal(of(evs, 'nearMiss').length, 1);
  shotWith(g);
  at(30);
  settle();
  assert.equal(of(evs, 'nearMiss').length, 2);
});

test('nearMiss live: announced once the shot has settled, after its explosion and before turnEnd', () => {
  let found = false;
  for (let power = 53; power <= 64 && !found; power += 1) {
    const g = flatScenario({ ground: 700, x0: 400, x1: 1500 });
    const evs = record(g);
    g.setAngle(45);
    g.setPower(power);
    g.fire();
    runUntil(g, () => g.state.phase === 'turnEnd', 15);
    const nm = of(evs, 'nearMiss');
    if (nm.length === 0) continue;
    found = true;
    assert.equal(nm.length, 1);
    assert.equal(of(evs, 'damage').filter(d => d.target === 1).length, 0);
    const iNm = evs.indexOf(nm[0]);
    assert.ok(evs.findIndex(e => e.type === 'explosion') < iNm);
    assert.equal(evs.findIndex(e => e.type === 'turnEnd'), iNm + 1, 'right before turnEnd');
    assert.ok(nm[0].distance > 0 && nm[0].distance <= NEAR_MISS_DISTANCE);
  }
  assert.ok(found, 'some Ember power lands just short of the rival');
});

// --- Tracking ------------------------------------------------------------------------

/** Feeds `sk` a circular arc around (0, 0) at distance d from angle a0 to a1 (degrees, 1 degree steps), heading tangent. */
function arc(sk: FlightSkill, bodies: GravityBody[], d: number, a0: number, a1: number): number {
  let fresh = 0;
  const dir = a1 >= a0 ? 1 : -1;
  for (let i = a0 + dir; dir > 0 ? i <= a1 : i >= a1; i += dir) {
    const a = (i * Math.PI) / 180, b = ((i - dir) * Math.PI) / 180;
    fresh |= sk.step(bodies, d * Math.cos(b), d * Math.sin(b), d * Math.cos(a), d * Math.sin(a),
      -Math.sin(a) * dir, Math.cos(a) * dir, -Math.sin(b) * dir, Math.cos(b) * dir);
  }
  return fresh;
}

/** Feeds `sk` a straight line from (x0, y) to (x1, y) in 4 px steps. */
function line(sk: FlightSkill, bodies: GravityBody[], x0: number, x1: number, y: number): void {
  for (let x = x0 + 4; x <= x1; x += 4) sk.step(bodies, x - 4, y, x, y, 1000, 0, 1000, 0);
}

test('slingshot: a near-straight graze earns nothing; a swing-by that turns the heading ≥ SLINGSHOT_MIN_TURN does', () => {
  const planet = body(1, 'planet', 0, 0, 40);
  // Straight past at 1.9 radii (well inside SLINGSHOT_RANGE): no bend, no slingshot.
  const graze = new FlightSkill();
  line(graze, [planet], -300, 300, 76);
  assert.equal(graze.sling, 0);
  // Swinging 20 degrees round it at 2 radii: not enough; 30 degrees: a slingshot, earned the moment it bends that far.
  const shallow = new FlightSkill();
  assert.equal(arc(shallow, [planet], 80, 70, 90), 0);
  assert.equal(shallow.sling, 0);
  const deep = new FlightSkill();
  let at = -1;
  for (let i = 70; i < 100 && at < 0; i++) if (arc(deep, [planet], 80, i, i + 1)) at = i + 1;
  assert.equal(deep.sling, 0b1);
  assert.ok(Math.abs(at - 70 - (SLINGSHOT_MIN_TURN * 180) / Math.PI) <= 1.01, `earned after ${at - 70} degrees`);
  // The turn is per pass: leaving the range resets it.
  const twice = new FlightSkill();
  arc(twice, [planet], 80, 0, 15);
  line(twice, [planet], 200, 260, 0); // out of range
  arc(twice, [planet], 80, 0, 15);
  assert.equal(twice.sling, 0);
  // A fragment carries its parent's turn so far (copyFrom), and finishes the slingshot.
  const parent = new FlightSkill();
  arc(parent, [planet], 80, 0, 15);
  const frag = new FlightSkill();
  frag.copyFrom(parent);
  assert.equal(arc(frag, [planet], 80, 15, 30), 0b1);
  // Steering or a rebound between steps (start velocity given) is no turn of the flight.
  const steer = new FlightSkill();
  for (let i = 0; i < 40; i++) {
    const a = (i * Math.PI) / 90;
    steer.step([planet], 60, 0, 60, 0, Math.cos(a), Math.sin(a), Math.cos(a), Math.sin(a));
  }
  assert.equal(steer.sling, 0);
  assert.equal(steer.orbit, 0);
});

test('tracking: orbit (heading turn on one pass), black-hole approach (only when it escapes) and path length', () => {
  const planet = body(1, 'planet', 0, 0, 40);
  // A 120 degree arc at 100 px (inside ORBIT_RANGE x radius, outside SLINGSHOT_RANGE).
  const sk = new FlightSkill();
  arc(sk, [planet], 100, 0, 120);
  assert.ok(sk.orbit >= ORBIT_ANGLE && Math.abs(sk.orbit - (120 * Math.PI) / 180) < 0.02, `turned ${sk.orbit}`);
  assert.equal(sk.sling, 0); // 2.5 radii: an orbit, but outside slingshot range
  assert.ok(Math.abs(sk.path - 100 * (120 * Math.PI) / 180) < 1);
  // Just short of ORBIT_ANGLE: no orbit.
  const short = new FlightSkill();
  arc(short, [planet], 100, 0, Math.floor((ORBIT_ANGLE * 180) / Math.PI) - 1);
  assert.ok(short.orbit < ORBIT_ANGLE);
  // The same arc outside ORBIT_RANGE counts nothing.
  const far = new FlightSkill();
  arc(far, [planet], 200, 0, 300);
  assert.equal(far.orbit, 0);
  // A straight pass 1.5 radii from a black hole: committed once it climbs out.
  const bh = body(2, 'blackHole', 500, 500, 16);
  const pass = new FlightSkill();
  for (let x = 300; x < 700; x += 4) pass.step([bh], x - 4, 476, x, 476, 1000, 0);
  assert.ok(Math.abs(pass.bh - 1.5) < 0.02, `approach ${pass.bh}`);
  // Falling straight in: never committed (it was captured).
  const fall = new FlightSkill();
  for (let x = 300; x < 484; x += 4) fall.step([bh], x - 4, 500, x, 500, 1000, 0);
  assert.equal(fall.bh, Infinity);
  // Falling straight in never turned: no trick at all.
  assert.equal(skillBonus({ sling: fall.sling, orbit: fall.orbit, bh: fall.bh, path: fall.path, bounced: false }), 0);
});

test('a live slingshot shot that hits the rival scores its bonus (fragments and projectiles feed the shot record)', () => {
  const planet = body(1, 'planet', 1100, 500, 40);
  const g = space([planet], { x0: 360, x1: 1500 });
  const st = g.state;
  const t = st.tanks[0];
  for (const id of ALL_WEAPON_IDS) t.ammo[id] = id === 'ember' ? 1 : 0;
  t.weapon = 'ember';
  // Find an ember shot that passes the planet within slingshot range and lands on the rival.
  const targets = new TankTargets();
  targets.refresh(st.tanks);
  const foe = tankCenter(st.tanks[1]);
  let pick: { angle: number; power: number } | null = null;
  for (let a = 10; a <= 85 && !pick; a += 1) {
    for (let p = 5; p <= 60 && !pick; p += 1) {
      const sk = new FlightSkill();
      const m = muzzlePoint({ x: t.x, y: t.y, tilt: t.tilt, angle: a });
      const v = muzzleVelocity(a, p);
      const r = traceBallistic(st.terrain, targets, 0, m.x, m.y, v.x, v.y, 0, st.gravity, PROJECTILE_MAX_AGE_GRAVITY,
        makeTraceResult(), MAX_SUBSTEP, 1, undefined, st.bodies, 1, sk);
      if (!sk.sling) continue;
      if ((r.kind === CONTACT_TANK && r.tank === 1) || (r.kind === CONTACT_TERRAIN && Math.hypot(r.x - foe.x, r.y - foe.y) < 40)) {
        pick = { angle: a, power: p };
      }
    }
  }
  assert.ok(pick, 'found a slingshot hit');
  g.setAngle(pick.angle);
  g.setPower(pick.power);
  const evs = record(g);
  g.fire();
  runUntil(g, () => st.phase !== 'flight', 30);
  assert.ok(of(evs, 'slingshot').length >= 1);
  const dmg = of(evs, 'damage').filter(d => d.target === 1);
  const ss = of(evs, 'skillShot');
  assert.ok(dmg.length >= 1 && ss.length === dmg.length, `${dmg.length} hits, ${ss.length} skill shots`);
  assert.ok(ss[0].kinds.includes('slingshot'));
  assert.equal(ss[0].points, Math.round(dmg[0].amount * ss[0].bonus));
  assert.equal(t.score, dmg.reduce((n, d) => n + d.amount, 0) + ss.reduce((n, e) => n + e.points, 0));
});

test('bank shot: skipping along flat ground is no bank; a rebound off a wall is (classic too)', () => {
  const ricochet = (vx: number, vy: number, wall: boolean) => {
    const g = flatScenario({ ground: 760, x0: 300, x1: 1600 });
    const t = g.state.terrain;
    if (wall) {
      for (let x = 1700; x < 1760; x++) for (let y = 450; y < 760; y++) t.setPixel(x, y, packRGBA(120, 90, 60));
      t.markAllDirty();
    }
    const evs = record(g);
    shotWith(g);
    launch(g, 'ricochet', 1450, 600, vx, vy);
    runUntil(g, flightDone(g), 10);
    return evs;
  };
  // One or two rebounds off flat ground straight into the rival: a plain Ricochet hit.
  for (const [vx, vy] of [[100, 0], [60, 0]]) {
    const evs = ricochet(vx, vy, false);
    assert.ok(of(evs, 'bounce').length >= 1);
    assert.ok(of(evs, 'damage').some(d => d.target === 1), `${vx},${vy} reaches the rival`);
    assert.equal(of(evs, 'skillShot').length, 0);
  }
  // Banked off a wall behind the rival: the bonus.
  const evs = ricochet(200, -200, true);
  assert.ok(of(evs, 'damage').some(d => d.target === 1), 'the bank reaches the rival');
  const ss = of(evs, 'skillShot');
  assert.equal(ss.length, 1);
  assert.deepEqual(ss[0].kinds, ['bankShot']);
  // Skipstone: no bonus before its third skip on flat ground.
  const g = flatScenario({ ground: 760, x0: 300, x1: 1600 });
  const sk = record(g);
  shotWith(g);
  launch(g, 'skipper', 1490, 700, 140, 220);
  runUntil(g, flightDone(g), 10);
  assert.ok(of(sk, 'damage').some(d => d.target === 1), 'the skips reach the rival');
  const third = sk.filter(e => e.type === 'bounce')[BANK_MIN_BOUNCES - 1];
  const firstBank = sk.findIndex(e => e.type === 'skillShot');
  if (firstBank >= 0) assert.ok(third && sk.indexOf(third) < firstBank, 'only after the third skip');
});

// --- Gravity weights & Comet ---------------------------------------------------------------

test('gravity weight: heavy shells bend less around a body, light ones more', () => {
  const planet = body(1, 'planet', 960, 400, 48);
  const pullAt = (weapon: WeaponId): number => {
    const g = space([planet]);
    const p = launch(g, weapon, 600, 400 - 48 * 3, 900, 0);
    let vy = NaN;
    runUntil(g, () => { if (Number.isNaN(vy) && p.x >= 960) vy = p.vy; return !Number.isNaN(vy) || flightDone(g)(); }, 3);
    g.state.projectiles.length = 0;
    return vy - g.state.gravity * (360 / 900); // the bodies' part of the bend
  };
  const ember = pullAt('ember'), burrower = pullAt('burrower'), skipper = pullAt('skipper');
  assert.ok(ember > 40, `ember bend ${ember}`);
  assert.ok(Math.abs(burrower / ember - WEAPONS.burrower.bodyPull) < 0.03, `heavy ${burrower / ember}`);
  assert.ok(Math.abs(skipper / ember - WEAPONS.skipper.bodyPull) < 0.03, `light ${skipper / ember}`);
});

test('Comet: damage scales with peak flight speed over launch speed (clamped), a swing-by makes it hit harder', () => {
  const { damage, params } = WEAPONS.comet;
  const directHit = (v0: number | null): number => {
    const g = space([]);
    const evs = record(g);
    const c = tankCenter(g.state.tanks[1]);
    const p = launch(g, 'comet', c.x, c.y - 60, 0, 400);
    if (v0 !== null) p.data.v0 = v0;
    runUntil(g, flightDone(g), 3);
    const d = of(evs, 'damage').find(e => e.target === 1);
    assert.ok(d && d.direct);
    return d.amount;
  };
  assert.equal(directHit(1e5), Math.round(damage * params.minScale)); // slowed down: floor
  assert.equal(directHit(50), Math.round(damage * params.maxScale)); // whipped up: ceiling
  const mid = directHit(205);
  assert.ok(mid > damage * 1.9 && mid < damage * 2.15, `x2 → ${mid}`);
  const plain = directHit(null); // no recorded launch speed: x1
  assert.equal(plain, damage);
  // The route counts, not just where it ends: a dive straight down between two planets (symmetric, so the
  // path stays straight and the impact speed is the same) peaks faster and hits harder than without them.
  const dive = (moons: boolean): { amount: number; impact: number; scale: number } => {
    const g0 = space([]);
    const c = tankCenter(g0.state.tanks[1]);
    const g = moons ? space([body(1, 'planet', c.x - 62, c.y - 260, 30), body(2, 'planet', c.x + 62, c.y - 260, 30)]) : g0;
    const evs = record(g);
    const p = launch(g, 'comet', c.x, c.y - 520, 0, 250);
    p.data.v0 = 250;
    let impact = 0;
    runUntil(g, () => { if (g.state.projectiles.includes(p)) impact = Math.hypot(p.vx, p.vy); return flightDone(g)(); }, 5);
    const d = of(evs, 'damage').find(e => e.target === 1);
    assert.ok(d && d.direct, 'a direct hit');
    return { amount: d.amount, impact, scale: p.data.impactScale };
  };
  const straight = dive(false), swing = dive(true);
  assert.ok(Math.abs(swing.impact - straight.impact) < straight.impact * 0.03, `impact ${swing.impact} vs ${straight.impact}`);
  assert.ok(swing.scale > straight.scale + 0.1, `scale ${swing.scale} vs ${straight.scale}`);
  assert.ok(swing.amount > straight.amount, `${swing.amount} vs ${straight.amount}`);
  // Fired normally the launch speed is recorded.
  const g = space([]);
  g.selectWeapon('comet');
  g.setPower(70);
  g.fire();
  const p = g.state.projectiles[0];
  assert.equal(p.weapon, 'comet');
  assert.ok(Math.abs(p.data.v0 - Math.hypot(p.vx, p.vy)) < 30);
});
