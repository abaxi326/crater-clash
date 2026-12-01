import test from 'node:test';
import assert from 'node:assert/strict';
import type { Game } from '../src/sim/game.ts';
import { flatScenario, runUntil } from '../src/sim/scenario.ts';
import type { GameEvent } from '../src/core/events.ts';
import { tankCenter } from '../src/core/geometry.ts';
import type { PlayerIndex } from '../src/core/types.ts';
import {
  BURN_AFTER_LAVA, BURN_DAMAGE, BURN_FROM_BLAST, BURN_TICK, SLINGSHOT_BONUS, burnPoints,
} from '../src/core/constants.ts';

type Ev = GameEvent;
const record = (g: Game): Ev[] => {
  const out: Ev[] = [];
  g.events.on(e => out.push(e));
  return out;
};
const of = <T extends Ev['type']>(evs: Ev[], type: T) => evs.filter(e => e.type === type) as Extract<Ev, { type: T }>[];
const internal = (g: Game): any => g as any;
const burns = (evs: Ev[]) => of(evs, 'damage').filter(e => e.burn);

/** A shot by `owner` is in flight (as after 'fire'). */
function inFlight(g: Game, owner: PlayerIndex = 0): void {
  internal(g).resetShot(owner, true);
  internal(g).setPhase('flight');
}

/** A blast of `kind` by `owner` right on tank `target` (direct hit). */
function blastOn(g: Game, target: PlayerIndex, kind: 'fire' | 'standard', owner: PlayerIndex = 0, damage = 14): void {
  const c = tankCenter(g.state.tanks[target]);
  internal(g).blast(c.x, c.y, 30, damage, 'magma', kind, owner, true, target);
}

/** `n` lava droplets resting on the ground under tank `target`, each living `life` seconds. */
function lavaUnder(g: Game, target: PlayerIndex, n: number, life: number, owner: PlayerIndex = 0): void {
  const t = g.state.tanks[target];
  for (let i = 0; i < n; i++) {
    const h = internal(g).spawnHazard('lava', 'magma', owner, t.x + (i % 5) - 2, t.y, life, 4);
    h.vx = 0; h.vy = 0; h.data.st = 1;
  }
}

test('a fire blast sets the tank it reaches on fire: +BURN_DAMAGE every BURN_TICK until the fire goes out', () => {
  const g = flatScenario();
  const evs = record(g);
  inFlight(g);
  blastOn(g, 1, 'fire');
  const t1 = g.state.tanks[1];
  assert.equal(t1.burn, BURN_FROM_BLAST);
  // Still burning: the shot is not over.
  runUntil(g, () => false, BURN_FROM_BLAST * 0.5);
  assert.equal(g.state.phase, 'flight');
  assert.ok(t1.burn > 0);
  runUntil(g, () => g.state.phase !== 'flight', 5);
  assert.equal(t1.burn, 0);
  const ticks = burns(evs);
  assert.equal(ticks.length, burnPoints(BURN_FROM_BLAST));
  assert.ok(ticks.every(e => e.amount === BURN_DAMAGE && e.target === 1 && e.scorer === 0 && e.by === 0 && e.weapon === 'magma' && !e.direct));
  // Ticks land BURN_TICK apart: each one counts the score up by BURN_DAMAGE.
  for (let i = 1; i < ticks.length; i++) assert.equal(ticks[i].scoreAfter, ticks[i - 1].scoreAfter + BURN_DAMAGE);
  assert.equal(g.state.tanks[0].score, 14 + burnPoints(BURN_FROM_BLAST));
  assert.equal(t1.damageTaken, g.state.tanks[0].score);
});

test('only fire blasts light tanks', () => {
  const g = flatScenario();
  const evs = record(g);
  inFlight(g);
  blastOn(g, 1, 'standard');
  assert.equal(g.state.tanks[1].burn, 0);
  runUntil(g, () => g.state.phase !== 'flight', 3);
  assert.equal(burns(evs).length, 0);
});

test('lava keeps a tank burning for as long as it touches it, then BURN_AFTER_LAVA more (no flat cap)', () => {
  const life = 5;
  const g = flatScenario();
  const evs = record(g);
  inFlight(g);
  lavaUnder(g, 1, 1, life);
  runUntil(g, () => g.state.phase !== 'flight', 15);
  const pts = burns(evs).reduce((s, e) => s + e.amount, 0);
  // One tick every BURN_TICK across the lava's life plus the afterburn (the old rule stopped at 24).
  const want = burnPoints(life + BURN_AFTER_LAVA);
  assert.ok(Math.abs(pts - want) <= 1, `burned ${pts}, want ~${want}`);
  assert.ok(pts > 24);
  assert.equal(g.state.tanks[1].burn, 0);
  assert.equal(g.state.tanks[0].score, pts);
});

test('a pool of lava burns no faster than a single droplet', () => {
  const count = (n: number): number => {
    const g = flatScenario();
    const evs = record(g);
    inFlight(g);
    lavaUnder(g, 1, n, 3);
    runUntil(g, () => g.state.phase !== 'flight', 15);
    return burns(evs).reduce((s, e) => s + e.amount, 0);
  };
  const one = count(1), many = count(16);
  assert.ok(Math.abs(many - one) <= 1, `1 droplet ${one}, 16 droplets ${many}`);
});

test('more fire keeps the same fire going instead of stacking', () => {
  const g = flatScenario();
  const evs = record(g);
  inFlight(g);
  blastOn(g, 1, 'fire');
  runUntil(g, () => false, 1);
  blastOn(g, 1, 'fire'); // re-lit with 0.6 s left: burns BURN_FROM_BLAST from now, no faster
  assert.equal(g.state.tanks[1].burn, BURN_FROM_BLAST);
  runUntil(g, () => g.state.phase !== 'flight', 5);
  const ticks = burns(evs);
  assert.ok(Math.abs(ticks.length - burnPoints(1 + BURN_FROM_BLAST)) <= 1, `${ticks.length} ticks`);
});

test('a tank set on fire by its own shot burns for the rival', () => {
  const g = flatScenario();
  const evs = record(g);
  inFlight(g, 0);
  blastOn(g, 0, 'fire', 0);
  runUntil(g, () => g.state.phase !== 'flight', 5);
  const ticks = burns(evs);
  assert.equal(ticks.length, burnPoints(BURN_FROM_BLAST));
  assert.ok(ticks.every(e => e.target === 0 && e.scorer === 1 && e.by === 0));
  assert.equal(g.state.tanks[1].score, 14 + ticks.length);
  assert.equal(g.state.tanks[0].stats.damageDealt, 0, 'self-damage is not damage dealt');
});

test('a shield soaks fire ticks before they score', () => {
  const g = flatScenario();
  const evs = record(g);
  inFlight(g);
  g.state.tanks[1].shield = 3;
  const c = tankCenter(g.state.tanks[1]);
  internal(g).ignite(1, BURN_FROM_BLAST, 'magma', 0);
  runUntil(g, () => g.state.phase !== 'flight', 5);
  const ticks = burns(evs);
  assert.equal(ticks.length, burnPoints(BURN_FROM_BLAST));
  assert.deepEqual(ticks.slice(0, 3).map(e => [e.amount, e.absorbed]), [[0, 1], [0, 1], [0, 1]]);
  assert.ok(ticks.slice(3).every(e => e.amount === BURN_DAMAGE && e.absorbed === 0));
  assert.equal(g.state.tanks[0].score, ticks.length - 3);
  assert.ok(Math.abs(ticks[0].x - c.x) < 1e-6);
});

test('fire ticks earn the shot\'s skill bonus exactly (fractions carry over to whole points)', () => {
  const g = flatScenario();
  const evs = record(g);
  inFlight(g);
  Object.assign(internal(g).shot, { sling: 0b1 }); // a slingshot shot: bonus SLINGSHOT_BONUS
  internal(g).ignite(1, BURN_FROM_BLAST, 'magma', 0);
  runUntil(g, () => g.state.phase !== 'flight', 5);
  const ticks = burns(evs).length;
  const bonus = of(evs, 'skillShot').reduce((s, e) => s + e.points, 0);
  assert.equal(bonus, Math.floor(ticks * BURN_DAMAGE * SLINGSHOT_BONUS + 1e-9));
  assert.equal(g.state.tanks[0].score, ticks * BURN_DAMAGE + bonus);
});

test('the flight timeout puts every fire out', () => {
  const g = flatScenario();
  const evs = record(g);
  inFlight(g);
  internal(g).ignite(1, 1000, 'magma', 0);
  runUntil(g, () => g.state.phase !== 'flight', 30);
  assert.equal(g.state.tanks[1].burn, 0);
  assert.ok(burns(evs).length > 0);
  assert.ok(g.state.phaseTime < 30);
});

test('a new game starts with no tank on fire', () => {
  const g = flatScenario();
  internal(g).ignite(0, 2, 'caldera', 1);
  internal(g).ignite(1, 2, 'magma', 0);
  g.newMatch(g.state.config);
  assert.equal(g.state.tanks[0].burn, 0);
  assert.equal(g.state.tanks[1].burn, 0);
  assert.equal(BURN_TICK > 0, true);
});
