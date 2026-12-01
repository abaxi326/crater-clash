/**
 * The seven newer weapons (src/sim/arsenal): Meteor Rain, Domino, Hydra, Acid Flask, Rampart, Caldera, Sinkhole.
 * Each is checked on a planet surface (classic: collapse, falls) and on interspace rock (no floor, no collapse,
 * anchored tanks), against the behaviour spec in src/core/weapons.ts.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { Game } from '../src/sim/game.ts';
import { flatScenario, runUntil, spaceScenario } from '../src/sim/scenario.ts';
import type { GameEvent } from '../src/core/events.ts';
import { WEAPONS, type WeaponId } from '../src/core/weapons.ts';
import type { PlayerIndex, ProjectileState } from '../src/core/types.ts';
import { TANK_HALF_WIDTH } from '../src/core/constants.ts';
import { skillOf } from '../src/sim/weapons.ts';
import { linkDamage, linkRadius } from '../src/sim/arsenal/domino.ts';
import { METEOR_SPAWN_Y } from '../src/sim/arsenal/meteor.ts';

type Ev = GameEvent;
const record = (g: Game): Ev[] => {
  const out: Ev[] = [];
  g.events.on(e => out.push(e));
  return out;
};
const of = <T extends Ev['type']>(evs: Ev[], type: T) => evs.filter(e => e.type === type) as Extract<Ev, { type: T }>[];
const internal = (g: Game): any => g as any;

/** Launches a projectile of `weapon` as its shell would fly (beacons in beacon mode) and enters flight. */
function launch(g: Game, weapon: WeaponId, x: number, y: number, vx: number, vy: number, owner: PlayerIndex = 0): ProjectileState {
  const mode = WEAPONS[weapon].projectile.style === 'beacon' ? 'beacon' : 'ballistic';
  const p = internal(g).spawnProjectile(weapon, owner, x, y, vx, vy, mode, false);
  internal(g).setPhase('flight');
  return p;
}
const done = (g: Game) => () => g.state.projectiles.length === 0 && g.state.hazards.length === 0;
const solid = (g: Game, x0: number, y0: number, x1: number, y1: number): number => {
  let n = 0;
  for (let x = x0; x < x1; x++) for (let y = y0; y < y1; y++) if (g.state.terrain.isSolid(x, y)) n++;
  return n;
};
/** Classic flat ground at y = 700 with the tanks far from x = 960 unless placed. */
const flat = (x0 = 300, x1 = 1600) => flatScenario({ x0, x1 });
/** A shot dropped from 100 px above the ground at x. */
function drop(g: Game, weapon: WeaponId, x: number, owner: PlayerIndex = 0): { evs: Ev[]; p: ProjectileState } {
  const evs = record(g);
  const p = launch(g, weapon, x, 600, 0, 120, owner);
  runUntil(g, done(g), 20);
  return { evs, p };
}
/** Event stream without object identity, for determinism checks. */
const trace = (evs: Ev[]): string => JSON.stringify(evs.filter(e => e.type !== 'dirtFall'));

// =====================================================================================
// Meteor Rain
// =====================================================================================

test('meteor rain: the beacon plants, then six meteors fall from the sky around the mark', () => {
  const g = flat();
  const P = WEAPONS.meteor.params;
  const { evs } = drop(g, 'meteor', 960);
  const marks = of(evs, 'meteor').filter(e => e.phase === 'mark');
  assert.equal(marks.length, 1);
  assert.equal(marks[0].count, P.meteors);
  assert.ok(Math.abs(marks[0].x - 960) < 1 && Math.abs(marks[0].y - 700) <= 2);
  const spawns = of(evs, 'meteor').filter(e => e.phase === 'spawn');
  assert.equal(spawns.length, P.meteors);
  assert.deepEqual(spawns.map(e => e.count), [5, 4, 3, 2, 1, 0]);
  for (const s of spawns) {
    assert.equal(s.y, METEOR_SPAWN_Y);
    assert.ok(Math.abs(s.x - 960) <= P.spread * 1.2, `spawn x ${s.x}`);
  }
  const ex = of(evs, 'explosion');
  assert.equal(ex.length, P.meteors);
  for (const e of ex) {
    assert.equal(e.kind, 'meteor');
    assert.equal(e.weapon, 'meteor');
    assert.equal(e.radius, WEAPONS.meteor.radius);
    assert.ok(Math.abs(e.x - 960) <= P.spread, `impact x ${e.x}`);
  }
  // Tanks far away: nothing scored (the beacon itself never damages).
  assert.equal(of(evs, 'damage').length, 0);
  assert.ok(solid(g, 850, 690, 1070, 720) < 220 * 30 - 1000, 'meteors cratered the ground');
});

test('meteor rain: meteors arrive spread over spanTime after chargeTime, and the beacon on a tank deals nothing itself', () => {
  const g = flat(300, 960);
  const evs = record(g);
  const P = WEAPONS.meteor.params;
  launch(g, 'meteor', 960, 560, 0, 120);
  let t = 0;
  const times: number[] = [];
  let seen = 0;
  while (t < 12 && !done(g)()) {
    g.update(1 / 120); t += 1 / 120;
    const n = of(evs, 'meteor').filter(e => e.phase === 'spawn').length;
    if (n > seen) { times.push(t); seen = n; }
    if (seen === 0) assert.equal(of(evs, 'damage').length, 0, 'no damage before the first meteor');
  }
  const markT = times[0] - P.chargeTime;
  assert.ok(times.length === P.meteors);
  assert.ok(Math.abs(times[times.length - 1] - times[0] - P.spanTime) < 0.05);
  assert.ok(markT > 0);
  const dmg = of(evs, 'damage');
  assert.ok(dmg.length >= 3, 'a mark on the tank is hit by several meteors');
  assert.ok(dmg.every(d => d.weapon === 'meteor' && d.target === 1));
  assert.ok(dmg.some(d => d.direct), 'a meteor striking the hull is a direct hit');
});

test('meteor rain: meteors carry the beacon\'s skill totals; the shot is deterministic', () => {
  const run = () => {
    const g = flat();
    const evs = record(g);
    const p = launch(g, 'meteor', 600, 300, 300, 0);
    let path = 0, meteorPath = Infinity;
    runUntil(g, () => {
      if (!p.data.dead) path = skillOf(p).path;
      for (const m of g.state.projectiles) if (m.mode === 'meteor' && m.age === 0) meteorPath = Math.min(meteorPath, skillOf(m).path);
      return done(g)();
    }, 20, 1 / 120);
    return { evs, path, meteorPath };
  };
  const a = run(), b = run();
  assert.ok(a.path > 300);
  assert.ok(a.meteorPath >= a.path - 1, `meteor path ${a.meteorPath} vs beacon ${a.path}`);
  assert.equal(trace(a.evs), trace(b.evs));
});

// =====================================================================================
// Domino
// =====================================================================================

test('domino: links march toward the rival with growing damage and radius', () => {
  const g = flat(300, 1600);
  const { evs } = drop(g, 'domino', 900);
  const P = WEAPONS.domino.params;
  const chain = of(evs, 'chain');
  assert.equal(chain.length, P.links + 1);
  assert.deepEqual(chain.map(c => c.step), [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(chain.map(c => c.last), [false, false, false, false, false, false, true]);
  for (let k = 1; k < chain.length; k++) {
    assert.ok(Math.abs(chain[k].x - chain[k - 1].x - P.step) < 1e-6, 'one step toward the rival (to the right)');
  }
  const ex = of(evs, 'explosion');
  assert.equal(ex.length, P.links + 1);
  assert.equal(ex[0].primary, true);
  assert.equal(ex[0].radius, WEAPONS.domino.radius);
  for (let k = 1; k <= P.links; k++) {
    assert.equal(ex[k].radius, linkRadius(k));
    assert.equal(ex[k].primary, false);
    assert.equal(ex[k].kind, 'standard');
  }
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(linkDamage), [9, 10, 12, 13, 14, 16]);
  assert.equal(of(evs, 'damage').length, 0);
});

test('domino: the chain ends with the link that reaches the rival', () => {
  const g = flat(300, 1100);
  const { evs } = drop(g, 'domino', 900);
  const chain = of(evs, 'chain');
  const dmg = of(evs, 'damage').filter(d => d.target === 1);
  assert.equal(dmg.length, 1);
  assert.equal(chain[chain.length - 1].last, true);
  assert.ok(chain.length < WEAPONS.domino.params.links + 1);
  const k = chain[chain.length - 1].step;
  assert.ok(dmg[0].amount <= linkDamage(k));
});

test('domino: climbs ledges up to `climb`, stops at a taller wall and at a deep gap', () => {
  const P = WEAPONS.domino.params;
  // A 40 px step up at x = 1000: climbed.
  let g = flat(300, 1700);
  for (let x = 1000; x < 1920; x++) for (let y = 660; y < 700; y++) g.state.terrain.setPixel(x, y, 0xff3c5c7a);
  let chain = of(drop(g, 'domino', 900).evs, 'chain');
  assert.ok(chain.length === P.links + 1, 'the chain climbed the ledge');
  assert.ok(chain.some(c => c.y < 665));
  // A 200 px wall at x = 1010: the chain stops before it.
  g = flat(300, 1700);
  for (let x = 1010; x < 1040; x++) for (let y = 500; y < 700; y++) g.state.terrain.setPixel(x, y, 0xff3c5c7a);
  chain = of(drop(g, 'domino', 900).evs, 'chain');
  assert.ok(chain.every(c => c.x < 1010));
  assert.equal(chain[chain.length - 1].last, true);
  // A gap deeper than `climb` at x = 990..1060: stops at its lip.
  g = flat(300, 1700);
  g.state.terrain.carveRect(990, 600, 1060, 900);
  chain = of(drop(g, 'domino', 900).evs, 'chain');
  assert.ok(chain.every(c => c.x < 990));
});

// =====================================================================================
// Hydra
// =====================================================================================

test('hydra: three bomblets, each splitting into two minis that do not split again', () => {
  const g = flat();
  const P = WEAPONS.hydra.params;
  const { evs } = drop(g, 'hydra', 960);
  const splits = of(evs, 'split');
  assert.equal(splits.length, 1 + P.heads);
  assert.equal(splits[0].count, P.heads);
  assert.ok(splits.slice(1).every(s => s.count === P.subHeads && s.weapon === 'hydra'));
  const ex = of(evs, 'explosion');
  assert.equal(ex.length, 1 + P.heads + P.heads * P.subHeads);
  assert.equal(ex.filter(e => e.primary).length, 1);
  assert.equal(ex.filter(e => e.radius === P.bombletRadius).length, P.heads);
  assert.equal(ex.filter(e => e.radius === P.miniRadius).length, P.heads * P.subHeads);
  assert.ok(ex.slice(1).every(e => e.kind === 'small'));
});

test('hydra: bomblets fan upward around the surface normal and inherit the skill record', () => {
  const g = flat();
  const P = WEAPONS.hydra.params;
  const evs = record(g);
  const p = launch(g, 'hydra', 960, 600, 0, 120);
  let checked = false;
  runUntil(g, () => {
    const heads = g.state.projectiles.filter(q => q.mode === 'bomblet');
    if (!checked && heads.length === P.heads) {
      checked = true;
      for (const h of heads) {
        const off = Math.atan2(h.vx, -h.vy) * 180 / Math.PI;
        assert.ok(Math.abs(off) <= P.fan + 5, `head ${off} deg off vertical`);
        assert.ok(Math.abs(Math.hypot(h.vx, h.vy) - P.kick) <= P.kick * 0.1);
        assert.ok(skillOf(h).path >= skillOf(p).path - 1e-6);
      }
    }
    return done(g)();
  }, 20);
  assert.ok(checked);
  assert.ok(of(evs, 'explosion').length > 0);
});

test('hydra: a direct hit releases its heads clear of the hull (no instant triple hit)', () => {
  const g = flat(300, 960);
  const { evs } = drop(g, 'hydra', 960);
  const dmg = of(evs, 'damage').filter(d => d.target === 1);
  assert.ok(dmg[0].direct && dmg[0].amount === WEAPONS.hydra.damage);
  const total = dmg.reduce((s, d) => s + d.amount, 0);
  const P = WEAPONS.hydra.params;
  assert.ok(total < WEAPONS.hydra.damage + P.heads * P.bombletDamage + P.heads * P.subHeads * P.miniDamage);
});

// =====================================================================================
// Acid Flask
// =====================================================================================

test('acid flask: splash, drips that eat channels, then dry; shallow splash', () => {
  const g = flat();
  const before = solid(g, 760, 690, 1160, 900);
  const { evs } = drop(g, 'acid', 960);
  const acid = of(evs, 'acid');
  assert.equal(acid[0].phase, 'splash');
  assert.equal(acid.filter(a => a.phase === 'dry').length, 1);
  assert.ok(acid.filter(a => a.phase === 'drip').length >= WEAPONS.acid.params.drips, 'every drip landed');
  const ex = of(evs, 'explosion');
  assert.equal(ex.length, 1);
  assert.equal(ex[0].kind, 'acid');
  const eaten = before - solid(g, 760, 690, 1160, 900);
  assert.ok(eaten > 3000, `acid ate ${eaten} px`);
  assert.equal(of(evs, 'damage').length, 0);
});

test('acid flask: drips burn a tank at most once per hitInterval, tickDamage each', () => {
  const g = flat(300, 1000);
  const P = WEAPONS.acid.params;
  const evs = record(g);
  launch(g, 'acid', 960, 600, 0, 120);
  const at: number[] = [];
  let t = 0;
  g.events.on(e => { if (e.type === 'damage' && e.weapon === 'acid') at.push(t); });
  while (t < 10 && !done(g)()) { g.update(1 / 120); t += 1 / 120; }
  const burns = of(evs, 'damage').filter(d => d.weapon === 'acid' && d.target === 1);
  assert.ok(burns.length >= 3, `burns ${burns.length}`);
  // The splash is the first instance; every later one is a drip burn of tickDamage.
  assert.ok(burns.slice(1).every(d => d.amount === P.tickDamage));
  const drips = at.slice(1);
  for (let i = 1; i < drips.length; i++) assert.ok(drips[i] - drips[i - 1] >= P.hitInterval - 1e-6);
  const total = burns.reduce((s, d) => s + d.amount, 0);
  assert.ok(total <= WEAPONS.acid.damage + Math.ceil(P.life / P.hitInterval) * P.tickDamage);
});

// =====================================================================================
// Rampart
// =====================================================================================

test('rampart: a stone wall rises `height` above the ground, no blast, no damage', () => {
  const g = flat();
  const P = WEAPONS.rampart.params;
  const { evs } = drop(g, 'rampart', 960);
  assert.equal(of(evs, 'explosion').length, 0);
  assert.equal(of(evs, 'damage').length, 0);
  const walls = of(evs, 'wall');
  assert.deepEqual(walls.map(w => w.phase), ['rise', 'done']);
  assert.equal(walls[0].width, P.thickness);
  assert.equal(walls[0].height, P.height);
  assert.ok(Math.abs(walls[0].y - 700) <= 1);
  // Solid from the ground to the top (outside the crenel), air just above it and beside it.
  for (const x of [960 - P.thickness / 2 + 1, 960 + P.thickness / 2 - 1]) {
    assert.ok(g.state.terrain.isSolid(x, 700 - P.height + 1), `top at ${x}`);
    assert.ok(g.state.terrain.isSolid(x, 650));
    assert.ok(!g.state.terrain.isSolid(x, 700 - P.height - 2));
  }
  assert.ok(!g.state.terrain.isSolid(960 + P.thickness / 2 + 2, 650));
  assert.ok(!g.state.terrain.isSolid(960, 700 - P.height + 2), 'the crenel');
});

test('rampart: grows over riseTime and a tank standing there splits the wall', () => {
  const g = flat(300, 960);
  const P = WEAPONS.rampart.params;
  const evs = record(g);
  // Aimed at the hull's edge: the part of the wall over the hull is left out.
  const cx = 960 + TANK_HALF_WIDTH;
  launch(g, 'rampart', cx, 560, 0, 120);
  runUntil(g, () => of(evs, 'wall').length > 0, 5, 1 / 240);
  runUntil(g, () => false, P.riseTime * 0.4, 1 / 240);
  const x = cx + P.thickness / 2 - 2;
  let top = 700;
  while (g.state.terrain.isSolid(x, top - 1)) top--;
  assert.ok(top < 700 - 20 && top > 700 - P.height, `half-risen top ${top}`);
  runUntil(g, done(g), 5);
  assert.deepEqual(of(evs, 'wall').map(w => w.phase), ['rise', 'done']);
  // The hull column stays clear from the treads to the sky.
  const tank = g.state.tanks[1];
  for (let y = 520; y < tank.y - 1; y += 10) {
    assert.ok(!g.state.terrain.isSolid(tank.x, y), `hull column at ${y}`);
    assert.ok(!g.state.terrain.isSolid(tank.x + TANK_HALF_WIDTH, y), `hull edge at ${y}`);
  }
  assert.ok(g.state.terrain.isSolid(x, 700 - P.height + 2), 'the rest of the wall stands');
  assert.equal(of(evs, 'damage').length, 0);
});

test('rampart: the wall is ordinary terrain that blasts cut', () => {
  const g = flat();
  drop(g, 'rampart', 960);
  const P = WEAPONS.rampart.params;
  const before = solid(g, 940, 700 - P.height, 980, 700);
  assert.ok(before > 2000);
  internal(g).setPhase('aiming');
  drop(g, 'ember', 960);
  runUntil(g, () => !g.state.terrain.settling, 10);
  assert.ok(solid(g, 940, 700 - P.height, 980, 700) < before, 'blasted');
});

// =====================================================================================
// Caldera
// =====================================================================================

test('caldera: blast, basalt cone, seven lava bombs from the vent, lava droplets', () => {
  const g = flat();
  const P = WEAPONS.caldera.params;
  const evs = record(g);
  launch(g, 'caldera', 960, 600, 0, 120);
  let bombs = 0, maxLava = 0;
  const seen = new Set<number>();
  runUntil(g, () => {
    for (const p of g.state.projectiles) {
      if (p.weapon === 'caldera' && p.mode === 'bomb' && !seen.has(p.id)) { seen.add(p.id); bombs++; assert.ok(p.fragment); }
    }
    maxLava = Math.max(maxLava, g.state.hazards.filter(h => h.kind === 'lava' && h.weapon === 'caldera').length);
    return done(g)();
  }, 20);
  assert.equal(bombs, P.bombs);
  const er = of(evs, 'eruption');
  assert.deepEqual(er.map(e => e.phase), ['rise', ...Array(P.bombs).fill('burst'), 'end']);
  assert.ok(Math.abs(er[0].y - (700 - P.coneHeight + 6)) <= 2, 'vent at the cone tip');
  const ex = of(evs, 'explosion');
  assert.equal(ex.length, 1 + P.bombs);
  assert.ok(ex.every(e => e.kind === 'fire'));
  assert.equal(ex.filter(e => e.primary).length, 1);
  assert.ok(maxLava > 0, 'bombs leave lava');
});

test('caldera: the cone is basalt raised over the crater', () => {
  const g = flat();
  const P = WEAPONS.caldera.params;
  const evs = record(g);
  launch(g, 'caldera', 960, 600, 0, 120);
  runUntil(g, () => of(evs, 'eruption').length > 0, 5, 1 / 240);
  const t = g.state.terrain;
  assert.ok(t.isSolid(960 + 10, 700 - P.coneHeight * 0.55), 'cone flank');
  assert.ok(t.isSolid(960, 705), 'crater filled under the cone');
  assert.ok(!t.isSolid(960 + P.coneRadius + 4, 698), 'cone foot ends');
  const c = t.colorAt(965, 690);
  assert.ok((c & 255) < 90 && ((c >>> 8) & 255) < 90, 'dark basalt');
});

// =====================================================================================
// Sinkhole
// =====================================================================================

test('sinkhole: a funnel opens from the centre outward; no damage outside the core', () => {
  const g = flat();
  const w = WEAPONS.sinkhole;
  const evs = record(g);
  launch(g, 'sinkhole', 960, 600, 0, 120);
  runUntil(g, () => of(evs, 'sinkhole').length > 0, 5, 1 / 240);
  runUntil(g, () => false, w.params.openTime * 0.3, 1 / 240);
  const t = g.state.terrain;
  assert.ok(!t.isSolid(960, 720), 'centre open early');
  assert.ok(t.isSolid(960 + w.radius * 0.85, 703), 'rim not yet');
  runUntil(g, done(g), 5);
  assert.ok(!t.isSolid(960 + w.radius * 0.85, 703), 'rim open');
  assert.ok(!t.isSolid(960, 700 + w.params.depth - 5), 'depth');
  assert.ok(t.isSolid(960 + w.radius * 0.5, 700 + w.params.depth * 0.6), 'funnel walls');
  const ex = of(evs, 'explosion');
  assert.equal(ex.length, 1);
  assert.equal(ex[0].kind, 'dirt');
  assert.deepEqual(of(evs, 'sinkhole').map(s => s.phase), ['open', 'end']);
  assert.equal(of(evs, 'damage').length, 0);
});

test('sinkhole: a tank on the core takes `damage` once and falls in (classic)', () => {
  const w = WEAPONS.sinkhole;
  const g = flat(300, 1000);
  const evs = record(g);
  launch(g, 'sinkhole', 960, 600, 0, 120);
  runUntil(g, () => g.state.phase === 'turnEnd' || g.state.phase === 'aiming', 15);
  const hits = of(evs, 'damage').filter(d => d.weapon === 'sinkhole');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].amount, w.damage);
  assert.ok(g.state.tanks[1].y > 740, `fell into the funnel (y ${g.state.tanks[1].y})`);
  // Hull outside the core: untouched by the sinkhole itself.
  const g2 = flat(300, 960 + w.radius * w.params.coreFraction + TANK_HALF_WIDTH + 4);
  const evs2 = drop(g2, 'sinkhole', 960).evs;
  assert.equal(of(evs2, 'damage').filter(d => d.weapon === 'sinkhole').length, 0);
});

// =====================================================================================
// Flight timeout and determinism
// =====================================================================================

test('flight timeout: walls finish, funnels open fully, acid dries, calls and eruptions end', () => {
  for (const weapon of ['rampart', 'sinkhole', 'acid', 'meteor', 'caldera', 'domino'] as WeaponId[]) {
    const g = flat();
    const evs = record(g);
    launch(g, weapon, 960, 600, 0, 120);
    runUntil(g, () => g.state.hazards.length > 0, 5, 1 / 240);
    assert.ok(g.state.hazards.length > 0, weapon);
    internal(g).forceResolve();
    assert.equal(g.state.hazards.length, 0);
    if (weapon === 'rampart') assert.equal(of(evs, 'wall').at(-1)!.phase, 'done');
    if (weapon === 'sinkhole') assert.equal(of(evs, 'sinkhole').at(-1)!.phase, 'end');
    if (weapon === 'acid') assert.equal(of(evs, 'acid').at(-1)!.phase, 'dry');
    if (weapon === 'caldera') assert.equal(of(evs, 'eruption').at(-1)!.phase, 'end');
  }
});

test('every new weapon is deterministic for a seed', () => {
  for (const weapon of ['meteor', 'domino', 'hydra', 'acid', 'rampart', 'caldera', 'sinkhole'] as WeaponId[]) {
    const a = drop(flat(300, 1080), weapon, 960).evs, b = drop(flat(300, 1080), weapon, 960).evs;
    assert.equal(trace(a), trace(b), weapon);
  }
});

// =====================================================================================
// Interspace (Gravity Well floating rocks: no floor, no collapse, anchored tanks)
// =====================================================================================

/** A Gravity Well game with no bodies; returns the struck pad's rock extent around tank `index`. */
function space(seed = 1) {
  const g = spaceScenario({ seed, bodies: [] });
  const t = g.state.terrain;
  const rock = (index: number) => {
    const tk = g.state.tanks[index];
    const y = Math.round(tk.y) + 2;
    let l = Math.round(tk.x), r = l;
    while (t.isSolid(l - 1, y)) l--;
    while (t.isSolid(r + 1, y)) r++;
    return { l, r, top: Math.round(tk.y) };
  };
  return { g, rock };
}
/** Drops a shot of `weapon` onto the rock under tank `index`, `dx` px from the tank. */
function dropOnRock(g: Game, weapon: WeaponId, index: number, dx: number, owner: PlayerIndex = 0) {
  const tk = g.state.tanks[index];
  const evs = record(g);
  const p = launch(g, weapon, tk.x + dx, tk.y - 120, 0, 120, owner);
  runUntil(g, done(g), 25);
  return { evs, p };
}
/** Anchored tanks never fall (they may re-seat a few px on carved rock). */
const anchoredStill = (g: Game, ys: number[]) => g.state.tanks.forEach((t, i) => {
  assert.ok(!t.airborne, `tank ${i} anchored`);
  assert.ok(Math.abs(t.y - ys[i]) < 6, `tank ${i} held (${ys[i]} -> ${t.y})`);
});

test('interspace: meteor rain falls on the marked rock; meteors that miss leave the world', () => {
  const { g } = space(1);
  const ys = g.state.tanks.map(t => t.y);
  const { evs } = dropOnRock(g, 'meteor', 1, 50);
  assert.equal(of(evs, 'meteor').filter(m => m.phase === 'spawn').length, WEAPONS.meteor.params.meteors);
  const booms = of(evs, 'explosion').length, gone = of(evs, 'outOfBounds').length;
  assert.equal(booms + gone, WEAPONS.meteor.params.meteors, 'every meteor exploded or left the world');
  assert.ok(booms >= 3);
  assert.equal(g.state.terrain.collapse, false);
  anchoredStill(g, ys);
});

test('interspace: an off-world meteor beacon fizzles without calling meteors', () => {
  const { g } = space(1);
  const evs = record(g);
  launch(g, 'meteor', 960, 100, 0, -900);
  runUntil(g, done(g), 10);
  assert.equal(of(evs, 'fizzle').length, 1);
  assert.equal(of(evs, 'meteor').length, 0);
});

test('interspace: the domino chain follows the rock top and stops at its edge', () => {
  const { g, rock } = space(1);
  const r = rock(1);
  // The rock's full extent within the chain's climb band (asteroids widen below their tops).
  let l = Infinity, rr = -Infinity;
  for (let y = r.top; y < r.top + WEAPONS.domino.params.climb + 40; y++) {
    for (let x = r.l - 120; x <= r.r + 120; x++) if (g.state.terrain.isSolid(x, y)) { l = Math.min(l, x); rr = Math.max(rr, x); }
  }
  // Player 1 shoots its own rock's right end: the chain walks left toward player 0 and must stop at the rim.
  const { evs } = dropOnRock(g, 'domino', 1, r.r - g.state.tanks[1].x - 12, 1);
  const chain = of(evs, 'chain');
  assert.ok(chain.length >= 2);
  assert.ok(chain.length < WEAPONS.domino.params.links + 1, 'the rim ended it');
  for (const c of chain) {
    assert.ok(c.x >= l - 2 && c.x <= rr + 2, `link at ${c.x} on the rock ${l}..${rr}`);
    assert.ok(Math.abs(c.y - r.top) < 2 * WEAPONS.domino.params.climb, `link y ${c.y}`);
  }
  assert.equal(chain.at(-1)!.last, true);
});

test('interspace: hydra fragments that leave the world are removed', () => {
  const { g } = space(1);
  const { evs } = dropOnRock(g, 'hydra', 1, 60);
  const P = WEAPONS.hydra.params;
  assert.equal(of(evs, 'split')[0].count, P.heads);
  // Every fragment released either burst or left the world (off a small pad most fly into the void).
  const ex = of(evs, 'explosion'), lost = of(evs, 'outOfBounds').filter(o => o.weapon === 'hydra').length;
  const bomblets = ex.filter(e => e.radius === P.bombletRadius).length;
  assert.equal(ex.filter(e => e.primary).length, 1);
  assert.equal(of(evs, 'split').length, 1 + bomblets);
  assert.equal(ex.length - 1 + lost, P.heads + bomblets * P.subHeads);
  assert.equal(g.state.projectiles.length, 0);
});

test('interspace: acid eats the rock, drips running off it are lost, anchored tanks hold', () => {
  const { g, rock } = space(1);
  const r = rock(1);
  const ys = g.state.tanks.map(t => t.y);
  const before = solid(g, r.l, r.top - 10, r.r + 1, r.top + 200);
  const { evs } = dropOnRock(g, 'acid', 1, 55);
  assert.ok(before - solid(g, r.l, r.top - 10, r.r + 1, r.top + 200) > 1000, 'rock dissolved');
  assert.equal(of(evs, 'acid').filter(a => a.phase === 'dry').length, 1);
  anchoredStill(g, ys);
});

test('interspace: rampart rises on the rock it hits, even from below', () => {
  const { g, rock } = space(1);
  const r = rock(1);
  const P = WEAPONS.rampart.params;
  const tk = g.state.tanks[1];
  const x = Math.round(tk.x + 60);
  // Fired upward into the rock's underside.
  let bottom = r.top + 4;
  while (g.state.terrain.isSolid(x, bottom + 1)) bottom++;
  const evs = record(g);
  launch(g, 'rampart', x, bottom + 80, 0, -300);
  runUntil(g, done(g), 10);
  const wall = of(evs, 'wall');
  assert.deepEqual(wall.map(w => w.phase), ['rise', 'done']);
  assert.ok(Math.abs(wall[0].y - r.top) <= 6, `base ${wall[0].y} at the rock top ${r.top}`);
  assert.ok(g.state.terrain.isSolid(x + P.thickness / 2 - 2, r.top - P.height + 3), 'wall above the rock');
  assert.ok(!g.state.terrain.isSolid(x, bottom + 40), 'nothing below the rock');
});

test('interspace: caldera cone on the rock, bombs that miss leave the world', () => {
  const { g } = space(1);
  const ys = g.state.tanks.map(t => t.y);
  const { evs } = dropOnRock(g, 'caldera', 1, 65);
  const P = WEAPONS.caldera.params;
  const er = of(evs, 'eruption');
  assert.equal(er.filter(e => e.phase === 'burst').length, P.bombs);
  assert.equal(of(evs, 'explosion').length - 1 + of(evs, 'outOfBounds').filter(o => o.weapon === 'caldera').length, P.bombs);
  anchoredStill(g, ys);
});

test('interspace: a sinkhole carves its funnel into the rock; an anchored tank on the core is hit but holds', () => {
  const { g, rock } = space(1);
  const r = rock(1);
  const ys = g.state.tanks.map(t => t.y);
  const before = solid(g, r.l, r.top - 5, r.r + 1, r.top + 200);
  const { evs } = dropOnRock(g, 'sinkhole', 1, 20);
  assert.ok(before - solid(g, r.l, r.top - 5, r.r + 1, r.top + 200) > 5000, 'funnel cut');
  const hits = of(evs, 'damage').filter(d => d.weapon === 'sinkhole');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].target, 1);
  anchoredStill(g, ys);
});

// =====================================================================================
// Skill shots: hazard and fragment damage counts for the shot
// =====================================================================================

test('skill shots: damage from the new hazards and fragments earns the shot\'s bonus', () => {
  for (const weapon of ['sinkhole', 'domino', 'acid', 'meteor', 'hydra'] as WeaponId[]) {
    const g = flat(300, 1000);
    const evs = record(g);
    internal(g).resetShot(0, true);
    internal(g).shot.bounced = true; // a planned bank: bonus 0.2
    launch(g, weapon, weapon === 'domino' ? 900 : 960, 600, 0, 120);
    runUntil(g, done(g), 20);
    const dmg = of(evs, 'damage').filter(d => d.target === 1 && d.weapon === weapon && d.amount > 0);
    assert.ok(dmg.length > 0, `${weapon} damaged the rival`);
    const skill = of(evs, 'skillShot');
    assert.ok(skill.length > 0 && skill.every(s => s.kinds.includes('bankShot')), weapon);
  }
});
