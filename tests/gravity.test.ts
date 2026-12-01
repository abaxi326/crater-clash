import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/sim/game.ts';
import { flatScenario, runUntil } from '../src/sim/scenario.ts';
import { planShot, planStats } from '../src/sim/ai.ts';
import { BIOMES, BIOME_IDS, SPACE_BIOME_IDS, type BiomeId } from '../src/core/biomes.ts';
import { GRAVITY_AIM_GUIDE_MAX, MAX_SUBSTEP, PROJECTILE_MAX_AGE_GRAVITY, SLINGSHOT_RANGE } from '../src/core/constants.ts';
import type { GameEvent } from '../src/core/events.ts';
import { muzzlePoint, muzzleVelocity } from '../src/core/geometry.ts';
import { Rng } from '../src/core/rng.ts';
import { shotsLeft } from '../src/core/rules.ts';
import type { GravityBody, GravityBodyKind, MatchConfig, PlayerIndex } from '../src/core/types.ts';
import { ALL_WEAPON_IDS, GRAVITY_WEAPON_ORDER, WEAPONS, WEAPON_ORDER, type WeaponId } from '../src/core/weapons.ts';
import type { Vec2 } from '../src/core/math.ts';
import {
  CONTACT_BODY, CONTACT_TERRAIN, TankTargets, makeTraceResult, traceBallistic,
} from '../src/sim/physics.ts';

type Ev = GameEvent;
const record = (g: Game): Ev[] => {
  const out: Ev[] = [];
  g.events.on(e => out.push(e));
  return out;
};
const of = <T extends Ev['type']>(evs: Ev[], type: T) => evs.filter(e => e.type === type) as Extract<Ev, { type: T }>[];
const internal = (g: Game): any => g as any;

const MU: Record<GravityBodyKind, (r: number) => number> = {
  planet: r => 85 * r ** 3, gasGiant: r => 48 * r ** 3, moon: r => 120 * r ** 3, blackHole: () => 2.4e7,
};
const body = (id: number, kind: GravityBodyKind, x: number, y: number, radius: number): GravityBody =>
  ({ id, kind, x, y, radius, mu: MU[kind](radius), seed: 1, ring: false, tilt: 0 });

/** A Gravity Well game on flat ground (row 760) with the given bodies, tanks at 300 / 1600, no wind. */
const space = (bodies: GravityBody[], over: Parameters<typeof flatScenario>[0] = {}): Game =>
  flatScenario({ mode: 'gravity', ground: 760, x0: 300, x1: 1600, bodies, ...over });

function launch(g: Game, weapon: WeaponId, x: number, y: number, vx: number, vy: number, owner: PlayerIndex = 0) {
  const p = internal(g).spawnProjectile(weapon, owner, x, y, vx, vy, 'ballistic', false);
  internal(g).setPhase('flight');
  return p;
}
const flightDone = (g: Game) => () => g.state.projectiles.length === 0 && g.state.hazards.length === 0;

/** The outcome of firing the active tank at (angle, power), traced with the shared physics. */
function traceShot(g: Game, angle: number, power: number, weapon: WeaponId = 'ember', bodies = g.state.bodies) {
  const st = g.state;
  const t = st.tanks[st.activePlayer];
  const m = muzzlePoint({ x: t.x, y: t.y, tilt: t.tilt, angle });
  const v = muzzleVelocity(angle, power);
  const targets = new TankTargets();
  targets.refresh(st.tanks);
  const w = WEAPONS[weapon];
  return traceBallistic(st.terrain, targets, st.activePlayer, m.x, m.y, v.x, v.y, 0, st.gravity * w.gravityScale,
    PROJECTILE_MAX_AGE_GRAVITY, makeTraceResult(), MAX_SUBSTEP, 1, undefined, bodies, w.bodyPull);
}

const PLANET = body(1, 'planet', 960, 430, 48);

test('gravity game setup: space biome, generated bodies; classic games have none', () => {
  const cfg = (over: Partial<MatchConfig>): MatchConfig => ({
    players: [{ name: 'A', kind: 'human', difficulty: 'normal' }, { name: 'B', kind: 'human', difficulty: 'normal' }],
    mode: 'classic', biome: 'random', crates: false, seed: 1, attract: false, ...over,
  });
  const g = new Game();
  assert.deepEqual(g.state.bodies, [], 'placeholder state is classic');
  for (let seed = 1; seed <= 6; seed++) {
    g.newMatch(cfg({ mode: 'gravity', seed }));
    assert.ok(SPACE_BIOME_IDS.includes(g.state.biome), g.state.biome);
    assert.equal(BIOMES[g.state.biome].space, true);
    assert.equal(g.state.terrain.floor, false, 'interspace: floating asteroids, no ground strip');
    assert.ok(g.state.bodies.length >= 2 && g.state.bodies.length <= 5, `bodies ${g.state.bodies.length}`);
    assert.ok(g.state.bodies.filter(b => b.kind === 'blackHole').length <= 1);
    g.newMatch(cfg({ seed }));
    assert.ok(BIOME_IDS.includes(g.state.biome));
    assert.deepEqual(g.state.bodies, []);
  }
  // A missing mode means classic.
  const legacy = cfg({ seed: 3 }) as Partial<MatchConfig>;
  delete legacy.mode;
  g.newMatch(legacy as MatchConfig);
  assert.equal(g.state.config.mode, 'classic');
  assert.deepEqual(g.state.bodies, []);
  // A fixed space biome is honoured in gravity mode.
  g.newMatch(cfg({ mode: 'gravity', biome: 'galaxy' }));
  assert.equal(g.state.biome, 'galaxy');
});

/** Every integration sample of a shot's flight (traced with the live step, the weapon's gravity weight). */
function traceSamples(g: Game, angle: number, power: number, weapon: WeaponId): Vec2[] {
  const out: Vec2[] = [];
  const st = g.state;
  const t = st.tanks[st.activePlayer];
  const m = muzzlePoint({ x: t.x, y: t.y, tilt: t.tilt, angle });
  const v = muzzleVelocity(angle, power);
  const targets = new TankTargets();
  targets.refresh(st.tanks);
  const w = WEAPONS[weapon];
  out.push({ x: m.x, y: m.y });
  traceBallistic(st.terrain, targets, st.activePlayer, m.x, m.y, v.x, v.y, 0, st.gravity * w.gravityScale,
    PROJECTILE_MAX_AGE_GRAVITY, makeTraceResult(), MAX_SUBSTEP, 1, (x, y) => { out.push({ x, y }); return true; },
    st.bodies, w.bodyPull);
  return out;
}

const pathLength = (pts: readonly Vec2[]): number => {
  let n = 0;
  for (let i = 1; i < pts.length; i++) n += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  return n;
};

test('aim guide follows the real gravity-bent flight exactly (gravity weight included, any frame rate), capped in Gravity Well', () => {
  const runs: [WeaponId, number][] = [['ember', 60], ['skipper', 144], ['thunderhead', 37]];
  for (const [weapon, fps] of runs) {
    const g = space([PLANET]);
    const st = g.state;
    for (const id of ALL_WEAPON_IDS) st.tanks[0].ammo[id] = id === weapon ? 1 : 0;
    st.tanks[0].weapon = weapon;
    // A shot that lands on the ground after bending visibly around the planet.
    let pick: { angle: number; power: number } | null = null;
    for (let a = 30; a <= 80 && !pick; a += 2.5) {
      for (let p = 45; p <= 95 && !pick; p += 5) {
        const r = traceShot(g, a, p, weapon);
        if (r.kind !== CONTACT_TERRAIN || r.x < 700) continue;
        const flat = traceShot(g, a, p, weapon, []);
        if (Math.abs(flat.x - r.x) > 80) pick = { angle: a, power: p };
      }
    }
    assert.ok(pick, `${weapon}: found a bent shot`);
    g.setAngle(pick.angle);
    g.setPower(pick.power);
    const guide = g.aimGuide(1e9).map(v => ({ x: v.x, y: v.y }));
    const samples = traceSamples(g, pick.angle, pick.power, weapon);
    // Capped: the guide shows the launch only, and every guide point is a point of the real flight, in order.
    assert.ok(pathLength(guide) <= GRAVITY_AIM_GUIDE_MAX + 8, `${weapon}: guide ${pathLength(guide).toFixed(0)} px`);
    assert.ok(pathLength(guide) > GRAVITY_AIM_GUIDE_MAX - 12, `${weapon}: guide too short`);
    let k = 0;
    for (const q of guide) {
      while (k < samples.length && (samples[k].x !== q.x || samples[k].y !== q.y)) k++;
      assert.ok(k < samples.length, `${weapon}: guide point (${q.x.toFixed(1)}, ${q.y.toFixed(1)}) is not on the flight`);
    }
    const end = samples[samples.length - 1];
    const evs = record(g);
    assert.equal(g.fire(), true);
    runUntil(g, () => of(evs, 'explosion').length > 0 || st.phase !== 'flight', 30, 1 / fps);
    const ex = of(evs, 'explosion')[0];
    assert.ok(ex, `${weapon}: the shot exploded`);
    assert.equal(ex.x, end.x, `${weapon} @ ${fps} fps: x`);
    assert.equal(ex.y, end.y, `${weapon} @ ${fps} fps: y`);
    // The recorded flight path follows the traced curve (up to the first contact: a Skipstone skips on).
    if (weapon === 'skipper') continue;
    for (const q of g.lastShotPath(0)) {
      const d = Math.min(...samples.map(v => Math.hypot(v.x - q.x, v.y - q.y)));
      assert.ok(d < 1e-6, `${weapon}: path point off the flight by ${d.toFixed(2)}`);
    }
  }
});

test('aim guide stops on the planet surface', () => {
  const near = body(1, 'planet', 560, 560, 48); // within the capped guide's reach
  const g = space([near]);
  let hit: { angle: number; power: number } | null = null;
  for (let a = 10; a <= 80 && !hit; a += 1) {
    for (let p = 30; p <= 100 && !hit; p += 2) {
      if (traceShot(g, a, p).kind === CONTACT_BODY && pathLength(traceSamples(g, a, p, 'ember')) < GRAVITY_AIM_GUIDE_MAX - 20) hit = { angle: a, power: p };
    }
  }
  assert.ok(hit);
  g.setAngle(hit.angle);
  g.setPower(hit.power);
  const guide = g.aimGuide(1e9);
  const end = guide[guide.length - 1];
  assert.ok(Math.abs(Math.hypot(end.x - near.x, end.y - near.y) - near.radius) < 1e-6);
});

test('a shot into a planet is absorbed: bodyImpact on the surface, no crater, no damage, no hazards', () => {
  for (const weapon of ['ember', 'magma', 'tesla', 'singularity', 'blink', 'sunbeam', 'thunderhead'] as WeaponId[]) {
    const g = space([PLANET]);
    const st = g.state;
    const before = st.terrain.px.slice();
    const tankX = st.tanks[0].x;
    const evs = record(g);
    // Straight down onto the planet's top from above.
    launch(g, weapon, PLANET.x + 5, PLANET.y - 200, 0, 50);
    runUntil(g, flightDone(g), 10);
    const hits = of(evs, 'bodyImpact');
    assert.equal(hits.length, 1, weapon);
    const h = hits[0];
    assert.equal(h.bodyId, PLANET.id);
    assert.equal(h.kind, 'planet');
    assert.equal(h.weapon, weapon);
    assert.equal(h.owner, 0);
    assert.ok(Math.abs(Math.hypot(h.x - PLANET.x, h.y - PLANET.y) - PLANET.radius) < 1e-6, 'contact on the surface');
    assert.ok(h.y < PLANET.y);
    for (const t of ['explosion', 'damage', 'lava', 'singularity', 'beam', 'teleport', 'quake'] as const) {
      assert.equal(of(evs, t).length, 0, `${weapon}: no ${t}`);
    }
    assert.equal(st.hazards.length, 0);
    assert.equal(st.tanks[0].x, tankX);
    assert.ok(st.terrain.px.every((v, i) => v === before[i]), `${weapon}: terrain untouched`);
  }
});

test('a black hole captures a nearby pass that would otherwise miss', () => {
  const bh = body(1, 'blackHole', 960, 400, 16);
  const g = space([bh]);
  const evs = record(g);
  // Straight-line closest approach 70 px (> radius 16).
  launch(g, 'ember', 600, bh.y - 70, 320, 0);
  runUntil(g, flightDone(g), 10);
  const hits = of(evs, 'bodyImpact');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].kind, 'blackHole');
  assert.equal(of(evs, 'explosion').length, 0);
  // Without bodies the same launch flies on and lands on the ground.
  const g2 = space([]);
  const evs2 = record(g2);
  launch(g2, 'ember', 600, bh.y - 70, 320, 0);
  runUntil(g2, flightDone(g2), 10);
  assert.equal(of(evs2, 'bodyImpact').length, 0);
  assert.equal(of(evs2, 'explosion').length, 1);
});

test('slingshot: emitted once per body when a pass through its range really bends the shot', () => {
  // A fast, near-straight graze well inside 2.2 × radius: pulled down, but no slingshot.
  const fly = (gap: number, speed: number) => {
    const g = space([PLANET, body(2, 'moon', 1500, 300, 20)]);
    const evs = record(g);
    const p = launch(g, 'ember', 500, PLANET.y - PLANET.radius - gap, speed, 0);
    let minD = Infinity, maxVy = -Infinity;
    runUntil(g, () => {
      if (g.state.projectiles.includes(p)) {
        minD = Math.min(minD, Math.hypot(p.x - PLANET.x, p.y - PLANET.y));
        if (p.x < PLANET.x) maxVy = Math.max(maxVy, p.vy);
      }
      return flightDone(g)();
    }, 10);
    return { g, evs, minD, maxVy };
  };
  const graze = fly(45, 1200);
  assert.ok(graze.minD > PLANET.radius && graze.minD < PLANET.radius * SLINGSHOT_RANGE);
  // Pulled down towards the planet far more than the battlefield's drift gravity alone could manage.
  assert.ok(graze.maxVy > graze.g.state.gravity * (PLANET.x - 500) / 1200 * 1.5, `vy ${graze.maxVy}`);
  assert.equal(of(graze.evs, 'slingshot').length, 0, 'a near-straight graze is no slingshot');
  // A slower, deep swing-by turns well past SLINGSHOT_MIN_TURN: one slingshot, inside the range.
  const swing = fly(50, 600);
  const ss = of(swing.evs, 'slingshot').filter(e => e.bodyId === PLANET.id);
  assert.equal(ss.length, 1);
  assert.ok(Math.hypot(ss[0].x - PLANET.x, ss[0].y - PLANET.y) <= PLANET.radius * SLINGSHOT_RANGE + 1e-9);
  assert.ok(ss[0].speed > 600);
  assert.equal(of(swing.evs, 'bodyImpact').length, 0);
  // A shot absorbed by the planet in the step it enters range emits no slingshot.
  const moon = body(1, 'moon', 960, 400, 16);
  const g2 = space([moon]);
  const evs2 = record(g2);
  launch(g2, 'ember', moon.x, moon.y - moon.radius * SLINGSHOT_RANGE - 1, 0, 6000); // 25 px per step
  runUntil(g2, flightDone(g2), 5);
  assert.equal(of(evs2, 'bodyImpact').length, 1);
  assert.equal(of(evs2, 'slingshot').length, 0);
});

test('projectiles fizzle after PROJECTILE_MAX_AGE_GRAVITY in Gravity Well games', () => {
  const g = space([PLANET]);
  const evs = record(g);
  const p = launch(g, 'ember', 150, 600, 0, -5200); // far from the planet, climbs for ~22 s
  let age = 0;
  runUntil(g, () => { if (g.state.projectiles.includes(p)) age = p.age; return flightDone(g)(); }, 40);
  const fz = of(evs, 'fizzle');
  assert.equal(fz.length, 1);
  assert.ok(age > 14 && age <= PROJECTILE_MAX_AGE_GRAVITY + 1e-9, `age ${age}`);
});

test('hazards stay ground effects: lava ignores the bodies', () => {
  const g = space([body(1, 'blackHole', 760, 480, 16)]);
  const evs = record(g);
  launch(g, 'magma', 1150, 700, 0, 200);
  runUntil(g, flightDone(g), 12);
  assert.ok(of(evs, 'lava').length > 0);
  assert.equal(of(evs, 'bodyImpact').length, 0);
});

test('Gravity Well games are deterministic', () => {
  const play = (): string => {
    const g = new Game();
    const log: string[] = [];
    g.events.on(e => log.push(JSON.stringify(e)));
    g.newMatch({
      players: [{ name: 'A', kind: 'cpu', difficulty: 'normal' }, { name: 'B', kind: 'cpu', difficulty: 'hard' }],
      mode: 'gravity', biome: 'random', crates: true, seed: 77, attract: false,
    });
    log.push(JSON.stringify(g.state.bodies));
    runUntil(g, () => false, 90);
    return log.join('\n');
  };
  const a = play();
  assert.ok(a.includes('"fire"'));
  assert.equal(a, play());
});

test('hard CPU finds gravity-bent hits around a planet', () => {
  let hits = 0;
  const trials = 6;
  for (let i = 0; i < trials; i++) {
    const g = space([body(1, 'planet', 900 + i * 25, 470 - i * 10, 52)], { x0: 330 + i * 15, x1: 1450 + i * 20, seed: 3 + i });
    for (const id of ALL_WEAPON_IDS) if (id !== 'ember') g.state.tanks[0].ammo[id] = 0;
    const plan = planShot(g.state, 0, 'hard', new Rng(50 + i));
    assert.ok(planStats.steps <= 200_000, `planning work ${planStats.steps}`);
    assert.equal(plan.weapon, 'ember');
    g.setAngle(plan.angle);
    g.setPower(plan.power);
    g.fire();
    runUntil(g, () => g.state.phase !== 'flight', 30);
    if (g.state.tanks[1].damageTaken > 0) hits++;
  }
  assert.ok(hits >= trials - 1, `hits ${hits}/${trials}`);
});

test('CPU planning in Gravity Well stays within its work budget', () => {
  const times: number[] = [];
  for (const biome of SPACE_BIOME_IDS) {
    for (let seed = 1; seed <= 3; seed++) {
      const g = new Game();
      g.newMatch({
        players: [{ name: 'A', kind: 'human', difficulty: 'hard' }, { name: 'B', kind: 'human', difficulty: 'hard' }],
        mode: 'gravity', biome, crates: false, seed, attract: false,
      });
      runUntil(g, () => g.state.phase === 'aiming', 10);
      const t0 = performance.now();
      planShot(g.state, 0, 'hard', new Rng(seed));
      const ms = performance.now() - t0;
      assert.ok(planStats.steps <= 200_000, `${biome}/${seed}: ${planStats.steps} steps`);
      times.push(ms);
    }
  }
  // The counted budget above is the real check; time only as a loose median (a loaded machine varies).
  times.sort((a, b) => a - b);
  assert.ok(times[times.length >> 1] < 400, `median ${times[times.length >> 1].toFixed(0)} ms`);
});

for (const biome of SPACE_BIOME_IDS as BiomeId[]) {
  test(`CPU vs CPU Gravity Well game on ${biome} plays every weapon to matchOver without stalls`, () => {
    const g = new Game();
    const evs = record(g);
    g.newMatch({
      players: [{ name: 'A', kind: 'cpu', difficulty: 'hard' }, { name: 'B', kind: 'cpu', difficulty: 'normal' }],
      mode: 'gravity', biome, crates: true, seed: biome === 'nebula' ? 11 : 23, attract: false,
    });
    assert.ok(g.state.bodies.length >= 2);
    let clock = 0, lastTurn = 0, longest = 0;
    g.events.on(e => {
      if (e.type === 'turnStart') { longest = Math.max(longest, clock - lastTurn); lastTurn = clock; }
    });
    while (clock < 1200 && g.state.phase !== 'matchOver') { g.update(1 / 60); clock += 1 / 60; }
    assert.equal(g.state.phase, 'matchOver');
    assert.equal(g.state.biome, biome);
    for (const t of g.state.tanks) assert.equal(shotsLeft(t), 0);
    assert.ok(of(evs, 'fire').length >= WEAPON_ORDER.length * 2);
    assert.ok(longest < 30, `longest turn ${longest.toFixed(1)} s`);
    assert.ok(g.state.tanks[0].score + g.state.tanks[1].score > 0);
    assert.equal(of(evs, 'matchOver').length, 1);
    // The bodies actually took part.
    assert.ok(of(evs, 'slingshot').length + of(evs, 'bodyImpact').length > 0);
    // Interspace: anchored tanks (only the intro landings, no fall damage), no crates, the Comet arsenal.
    assert.equal(g.state.terrain.floor, false);
    assert.ok(of(evs, 'tankLanded').every(e => e.intro || e.fallDistance === 0), 'no falls after the intro');
    assert.equal(of(evs, 'damage').filter(d => d.weapon === 'fall').length, 0);
    assert.equal(of(evs, 'crate').length, 0);
    const fired = of(evs, 'fire');
    for (const p of [0, 1] as const) {
      const used = new Set(fired.filter(f => f.player === p).map(f => f.weapon));
      for (const id of GRAVITY_WEAPON_ORDER) assert.ok(used.has(id), `${biome}: CPU ${p} never fired ${id}`);
      assert.ok(!used.has('faultline'));
      const t = g.state.tanks[p];
      const bonus = of(evs, 'skillShot').filter(e => e.player === p).reduce((n, e) => n + e.points, 0);
      assert.equal(t.stats.skillPoints, bonus);
      assert.equal(t.score, of(evs, 'damage').filter(d => d.scorer === p).reduce((n, d) => n + d.amount, 0) + bonus);
    }
  });
}

test('a homing Seeker steers round a planet between it and the rival instead of diving in', () => {
  const planet = body(1, 'planet', 1200, 600, 40);
  for (const [x, y] of [[800, 500], [700, 450], [900, 560]]) {
    // The straight line to the rival runs through the planet.
    const g = space([planet], { x1: 1600 });
    const evs = record(g);
    const dx = 1600 - x, dy = 740 - y, d = Math.hypot(dx, dy);
    const p = internal(g).spawnProjectile('seeker', 0, x, y, (dx / d) * 420, (dy / d) * 420, 'homing', false);
    p.data.homeT = 0; p.data.apex = 1;
    internal(g).setPhase('flight');
    runUntil(g, flightDone(g), 8);
    assert.equal(of(evs, 'bodyImpact').length, 0, `from ${x},${y}: swallowed`);
    assert.ok(of(evs, 'damage').some(e => e.target === 1), `from ${x},${y}: reaches the rival`);
  }
});
