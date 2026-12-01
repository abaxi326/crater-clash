import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/sim/game.ts';
import { flatScenario, placeTank, runUntil } from '../src/sim/scenario.ts';
import { BIOME_IDS, SPACE_BIOME_IDS } from '../src/core/biomes.ts';
import {
  ATTRACT_NEXT_GAME_DELAY, FALL_DAMAGE_THRESHOLD, FUEL_PER_GAME, GAME_OVER_DELAY, INTRO_TIME, MAX_WIND,
  SETTLE_MIN_TIME, TANK_HIT_RADIUS,
} from '../src/core/constants.ts';
import type { GameEvent } from '../src/core/events.ts';
import { tankCenter } from '../src/core/geometry.ts';
import { shotsLeft } from '../src/core/rules.ts';
import type { MatchConfig } from '../src/core/types.ts';
import { WEAPON_ORDER } from '../src/core/weapons.ts';

type Ev = GameEvent;
const record = (g: Game): Ev[] => {
  const out: Ev[] = [];
  g.events.on(e => out.push(e));
  return out;
};
const of = <T extends Ev['type']>(evs: Ev[], type: T) => evs.filter(e => e.type === type) as Extract<Ev, { type: T }>[];
// Internal access for white-box checks.
const internal = (g: Game): any => g as any;

const cfg = (over: Partial<MatchConfig> = {}): MatchConfig => ({
  players: [{ name: 'A', kind: 'human', difficulty: 'normal' }, { name: 'B', kind: 'human', difficulty: 'normal' }],
  mode: 'classic', biome: 'verdant', crates: false, seed: 42, attract: false, ...over,
});

const ARSENAL = WEAPON_ORDER.length;

/** Humans who fire every shot harmlessly off their own edge of the world (no damage, fast flights). */
function fireAway(g: Game): void {
  const st = g.state;
  if (st.phase !== 'aiming' || !g.canControl()) return;
  st.wind = 0;
  g.setAngle(st.activePlayer === 0 ? 180 : 0);
  g.setPower(100);
  assert.equal(g.fire(), true);
}

test('constructor builds a valid idle state', () => {
  const g = new Game();
  const st = g.state;
  assert.equal(st.phase, 'intro');
  assert.ok(st.terrain.w > 0);
  assert.equal(st.tanks.length, 2);
  for (const t of st.tanks) assert.ok(Number.isFinite(t.x) && Number.isFinite(t.y));
  assert.equal(g.aimGuide(500).length > 0, true);
  assert.equal(st.config.mode, 'classic');
  assert.deepEqual(st.bodies, []);
});

test('fixed timestep: a classic shot lands on the same spot at any frame rate', () => {
  const land = (fps: number): string => {
    const g = flatScenario({ wind: 4 });
    const evs = record(g);
    g.setAngle(58);
    g.setPower(72);
    const guide = g.aimGuide(1e9);
    const end = guide[guide.length - 1];
    g.fire();
    runUntil(g, () => g.state.phase !== 'flight', 20, 1 / fps);
    const ex = of(evs, 'explosion')[0];
    assert.equal(ex.x, end.x);
    assert.equal(ex.y, end.y);
    assert.deepEqual(g.state.bodies, []);
    return `${ex.x},${ex.y}`;
  };
  const a = land(60);
  assert.equal(land(144), a);
  assert.equal(land(23), a);
});

test('newMatch: full arsenal, intro drop lands, then the first turn starts with player 0 and rolled wind', () => {
  const g = new Game();
  const evs = record(g);
  g.newMatch(cfg());
  assert.deepEqual(evs.slice(0, 2).map(e => e.type), ['matchStart', 'roundStart']);
  assert.equal(of(evs, 'roundStart')[0].round, 1);
  const st = g.state;
  assert.equal(st.round, 1);
  for (const t of st.tanks) {
    assert.equal(shotsLeft(t), ARSENAL);
    assert.ok(WEAPON_ORDER.every(id => t.ammo[id] === 1));
    assert.equal(t.score, 0);
    assert.equal(t.damageTaken, 0);
    assert.equal(t.fuel, FUEL_PER_GAME);
    assert.equal(t.alive, true);
  }
  assert.equal(st.tanks[0].airborne, true);
  runUntil(g, () => st.phase === 'aiming', 10);
  const landed = of(evs, 'tankLanded');
  assert.equal(landed.length, 2);
  assert.ok(landed.every(e => e.intro && e.damage === 0));
  assert.ok(st.phaseTime < 1);
  const ts = of(evs, 'turnStart');
  assert.equal(ts.length, 1);
  assert.equal(ts[0].player, 0);
  assert.equal(ts[0].turn, 1);
  assert.deepEqual(ts[0].shotsLeft, [ARSENAL, ARSENAL]);
  assert.ok(Math.abs(st.wind) <= MAX_WIND);
  assert.equal(Math.round(st.wind * 10) / 10, st.wind);
  assert.ok(g.canControl());
});

test('turn flow: fire → flight → settle → turnEnd → next player, wind drifts', () => {
  const g = flatScenario();
  const evs = record(g);
  const st = g.state;
  g.setAngle(60);
  g.setPower(55);
  assert.equal(g.fire(), true);
  assert.equal(st.phase, 'flight');
  assert.equal(g.fire(), false);
  runUntil(g, () => st.phase === 'aiming');
  const types = evs.map(e => e.type);
  assert.ok(types.indexOf('fire') < types.indexOf('explosion'));
  assert.ok(types.indexOf('explosion') < types.indexOf('turnEnd'));
  assert.ok(types.indexOf('turnEnd') < types.indexOf('turnStart'));
  assert.equal(st.activePlayer, 1);
  assert.equal(st.turn, 2);
  const ts = of(evs, 'turnStart')[0];
  assert.ok(Math.abs(ts.wind - ts.previousWind) <= 3.0001);
  assert.deepEqual(ts.shotsLeft, [ARSENAL - 1, ARSENAL]);
  assert.equal(of(evs, 'lastShot').length, 0);
});

test('every weapon fires once: used weapons cannot be selected and the selection moves on', () => {
  const g = flatScenario();
  const evs = record(g);
  const st = g.state;
  const t = st.tanks[0];
  g.selectWeapon('thunderhead');
  assert.equal(t.weapon, 'thunderhead');
  assert.equal(of(evs, 'weaponSelect').length, 1);
  g.fire();
  assert.equal(t.ammo.thunderhead, 0);
  assert.equal(shotsLeft(t), ARSENAL - 1);
  assert.equal(t.recoil, 1);
  assert.equal(t.stats.shots, 1);
  g.update(0.25);
  assert.ok(t.recoil < 1 && t.recoil > 0);
  runUntil(g, () => st.phase === 'aiming');
  // Player 1 cannot pick a weapon it no longer has.
  const t1 = st.tanks[1];
  t1.ammo.singularity = 0;
  g.selectWeapon('singularity');
  assert.equal(t1.weapon, 'ember');
  g.fire();
  assert.equal(t1.ammo.ember, 0);
  runUntil(g, () => st.phase === 'aiming');
  // Player 0's next turn: thunderhead is spent, so the selection moved to the next weapon with a shot.
  assert.equal(st.activePlayer, 0);
  assert.ok(t.ammo[t.weapon] > 0);
  g.selectWeapon('thunderhead');
  assert.notEqual(t.weapon, 'thunderhead');
  // Cycling skips spent weapons.
  for (let k = 0; k < ARSENAL * 2; k++) {
    g.cycleWeapon(1);
    assert.ok(t.ammo[t.weapon] > 0, `cycled onto spent ${t.weapon}`);
  }
});

test('controls are ignored without control and values are clamped/rounded', () => {
  const g = flatScenario();
  const t = g.state.tanks[0];
  g.setAngle(200);
  assert.equal(t.angle, 180);
  g.setAngle(33.333);
  assert.equal(t.angle, 33.3);
  g.adjustPower(1000);
  assert.equal(t.power, 100);
  g.setPaused(true);
  assert.equal(g.canControl(), false);
  g.setAngle(10);
  assert.equal(t.angle, 33.3);
  g.update(1);
  g.setPaused(false);
  g.cycleWeapon(1);
  assert.equal(t.weapon, WEAPON_ORDER[1]);
  g.cycleWeapon(-1);
  assert.equal(t.weapon, WEAPON_ORDER[0]);
});

// --- Scoring ----------------------------------------------------------------------------------

test('scoring: a direct hit scores its full damage for the shooter', () => {
  const g = flatScenario();
  const evs = record(g);
  const [a, b] = g.state.tanks;
  const cb = tankCenter(b);
  internal(g).blast(cb.x, cb.y, 42, 30, 'ember', 'standard', 0, true, 1);
  assert.equal(a.score, 30);
  assert.equal(b.score, 0);
  assert.equal(b.damageTaken, 30);
  assert.equal(b.alive, true);
  const d = of(evs, 'damage').at(-1)!;
  assert.equal(d.direct, true);
  assert.equal(d.amount, 30);
  assert.equal(d.absorbed, 0);
  assert.equal(d.by, 0);
  assert.equal(d.scorer, 0);
  assert.equal(d.scoreAfter, 30);
  assert.equal(a.stats.hits, 1);
  assert.equal(a.stats.damageDealt, 30);
});

test('scoring: splash damage falls off with distance; outside the reach scores nothing', () => {
  const g = flatScenario();
  const evs = record(g);
  const st = g.state;
  const [a, b] = st.tanks;
  const cb = tankCenter(b);
  internal(g).blast(cb.x + 40, cb.y, 42, 30, 'ember', 'standard', 0, true, -1);
  const expected = Math.round(30 * (0.25 + 0.75 * (1 - (40 - 6) / (42 + TANK_HIT_RADIUS))));
  assert.equal(a.score, expected);
  assert.equal(b.damageTaken, expected);
  const d = of(evs, 'damage').at(-1)!;
  assert.equal(d.direct, false);
  assert.equal(d.scoreAfter, expected);
  const n = of(evs, 'damage').length;
  internal(g).blast(cb.x + 42 + TANK_HIT_RADIUS + 1, cb.y, 42, 30, 'ember', 'standard', 0, true, -1);
  assert.equal(of(evs, 'damage').length, n);
  assert.equal(a.score, expected);
  // Blasts carve terrain.
  assert.equal(st.terrain.isSolid(cb.x + 40, cb.y), false);
});

test('scoring: hitting yourself scores for the rival and is not a hit in your stats', () => {
  const g = flatScenario();
  const evs = record(g);
  const [a, b] = g.state.tanks;
  const ca = tankCenter(a);
  internal(g).blast(ca.x, ca.y - 10, 42, 30, 'ember', 'standard', 0, true, -1);
  const d = of(evs, 'damage').at(-1)!;
  assert.equal(d.target, 0);
  assert.equal(d.by, 0);
  assert.equal(d.scorer, 1);
  assert.ok(d.amount > 0);
  assert.equal(b.score, d.amount);
  assert.equal(d.scoreAfter, b.score);
  assert.equal(a.score, 0);
  assert.equal(a.damageTaken, d.amount);
  assert.equal(a.stats.hits, 0);
  assert.equal(a.stats.damageDealt, 0);
  assert.equal(a.alive, true);
});

test('scoring: shields absorb first, deny those points, and break', () => {
  const g = flatScenario();
  const evs = record(g);
  const [a, b] = g.state.tanks;
  b.shield = 20;
  const c = tankCenter(b);
  internal(g).blast(c.x, c.y, 42, 30, 'ember', 'standard', 0, true, 1);
  const d = of(evs, 'damage').at(-1)!;
  assert.equal(d.absorbed, 20);
  assert.equal(d.amount, 10);
  assert.equal(d.scoreAfter, 10);
  assert.equal(a.score, 10);
  assert.equal(b.damageTaken, 10);
  assert.equal(b.shield, 0);
  assert.equal(of(evs, 'shieldBreak').length, 1);
  // A shield that soaks everything gives the shooter nothing.
  b.shield = 45;
  internal(g).blast(c.x, c.y, 42, 30, 'ember', 'standard', 0, true, 1);
  const d2 = of(evs, 'damage').at(-1)!;
  assert.equal(d2.amount, 0);
  assert.equal(d2.absorbed, 30);
  assert.equal(a.score, 10);
  assert.equal(b.shield, 15);
  assert.equal(of(evs, 'shieldBreak').length, 1);
});

test('scoring: fall damage scores for the rival of the faller (also when you knock yourself down)', () => {
  const g = flatScenario({ ground: 600 });
  const evs = record(g);
  const st = g.state;
  const [a, b] = st.tanks;
  st.terrain.carveRect(b.x - 60, 590, b.x + 60, 760);
  runUntil(g, () => of(evs, 'tankLanded').length > 0, 5);
  const l = of(evs, 'tankLanded')[0];
  assert.equal(l.intro, false);
  assert.ok(l.fallDistance > FALL_DAMAGE_THRESHOLD);
  assert.ok(l.damage > 0);
  const d = of(evs, 'damage').at(-1)!;
  assert.equal(d.weapon, 'fall');
  assert.equal(d.scorer, 0);
  assert.equal(b.damageTaken, l.damage);
  assert.equal(a.score, l.damage);
  // Player 0 drops itself during its own shot: the points still go to player 1.
  const before = b.score;
  internal(g).setPhase('settle');
  st.terrain.carveRect(a.x - 60, 590, a.x + 60, 760);
  runUntil(g, () => of(evs, 'tankLanded').length > 1, 5);
  const d2 = of(evs, 'damage').at(-1)!;
  assert.equal(d2.target, 0);
  assert.equal(d2.scorer, 1);
  assert.equal(d2.by, 0);
  assert.equal(b.score, before + d2.amount);
  assert.equal(a.stats.damageDealt, 0);
});

test('tank support: a hull wedged in a slot narrower than itself rests there (no softlock, no thuds)', () => {
  const g = flatScenario({ ground: 600 });
  const evs = record(g);
  const st = g.state;
  const b = st.tanks[1];
  // A 53 px slot (the tread samples at ±25.5 hang inside it); the tank sits deep in it, hull ends in the walls.
  st.terrain.carveRect(b.x - 27, 560, b.x + 26, 900);
  b.y = 820;
  b.fallStartY = 820;
  internal(g).setPhase('settle');
  runUntil(g, () => st.phase !== 'settle', 4);
  assert.equal(st.phase, 'turnEnd', 'settle ends: the wedged tank is at rest');
  assert.equal(b.airborne, false);
  assert.equal(b.y, 820);
  assert.equal(of(evs, 'tankLanded').length, 0);
  // A slot carved right under a resting tank is bridged by the hull's ends.
  const a = st.tanks[0];
  const ay = a.y;
  st.terrain.carveRect(a.x - 26, ay - 10, a.x + 26, ay + 200);
  g.update(1 / 60);
  runUntil(g, () => false, 2);
  assert.equal(a.airborne, false);
  assert.equal(a.y, ay);
});

test('tank support: a tank tips off a thin spire and the settle waits for the fall, credited to the shooter', () => {
  const g = flatScenario({ ground: 600 });
  const evs = record(g);
  const st = g.state;
  const b = st.tanks[1];
  st.terrain.carveRect(b.x - 120, 560, b.x - 5, 800);
  st.terrain.carveRect(b.x + 5, 560, b.x + 120, 800);
  internal(g).setPhase('settle');
  const x0 = b.x;
  runUntil(g, () => st.phase !== 'settle', 6);
  const landed = of(evs, 'tankLanded');
  assert.equal(landed.length, 1, 'it fell once (no jitter)');
  assert.ok(Math.abs(b.x - x0) > 20, 'it slid off the spire');
  assert.ok(landed[0].fallDistance > FALL_DAMAGE_THRESHOLD);
  const turnEnd = evs.findIndex(e => e.type === 'turnEnd');
  assert.ok(turnEnd > evs.indexOf(landed[0]), 'turnEnd only after the tank came to rest');
  const fall = of(evs, 'damage').find(d => d.weapon === 'fall')!;
  assert.equal(fall.by, 0, 'the fall belongs to the shot that caused it');
});

test('tank support: a tank in a bowl settles quickly and stays put', () => {
  const g = flatScenario({ ground: 600 });
  const evs = record(g);
  const st = g.state;
  const b = st.tanks[1];
  st.terrain.carveCircle(b.x + 9, 610, 58, 0);
  runUntil(g, () => false, 3);
  const y = b.y, x = b.x, n = of(evs, 'tankLanded').length;
  assert.ok(n <= 2, `few landings (${n})`);
  assert.equal(b.airborne, false);
  runUntil(g, () => false, 4);
  assert.equal(b.y, y);
  assert.equal(b.x, x);
  assert.equal(of(evs, 'tankLanded').length, n);
});

test('blink never re-forms a tank balanced on a spire', () => {
  const g = flatScenario({ ground: 600 });
  const st = g.state;
  st.terrain.carveRect(790, 560, 895, 800);
  st.terrain.carveRect(905, 560, 1010, 800);
  internal(g).teleport(0, 900);
  const a = st.tanks[0];
  assert.notEqual(a.x, 900);
  internal(g).setPhase('settle');
  const evs = record(g);
  runUntil(g, () => st.phase !== 'settle', 4);
  assert.equal(of(evs, 'tankLanded').length, 0, 'it stands where it re-formed');
});

test('tanks are never destroyed, however much damage they take', () => {
  const g = flatScenario();
  const evs = record(g);
  const st = g.state;
  internal(g).damageTank(1, 5000, 'thunderhead', true, 0, 0, 0);
  assert.equal(st.tanks[1].alive, true);
  assert.equal(st.tanks[0].score, 5000);
  assert.equal(st.phase, 'aiming');
  assert.ok(g.canControl());
  g.fire();
  runUntil(g, () => st.phase === 'aiming');
  assert.equal(st.activePlayer, 1);
  assert.equal(of(evs, 'matchOver').length, 0);
});

test('driving follows the surface, uses fuel, emits drive start/stop, respects edges and slopes', () => {
  const g = flatScenario({ x0: 200 });
  const evs = record(g);
  const t = g.state.tanks[0];
  g.setMove(1);
  for (let i = 0; i < 30; i++) g.update(1 / 60);
  assert.ok(t.x > 230 && t.x < 240, `x=${t.x}`);
  assert.ok(Math.abs(t.fuel - (FUEL_PER_GAME - (t.x - 200))) < 1e-6);
  assert.ok(t.treadPhase > 30);
  assert.equal(t.moveDir, 1);
  g.setMove(0);
  g.update(0.1);
  assert.deepEqual(of(evs, 'drive').map(e => e.moving), [true, false]);
  // Run out of fuel.
  g.setMove(1);
  runUntil(g, () => t.fuel <= 0, 15);
  assert.equal(t.fuel, 0);
  // A wall blocks.
  const g2 = flatScenario({ x0: 300 });
  g2.state.terrain.fillCircle(360, 700, 40, () => 0xff3c5a7a);
  const t2 = g2.state.tanks[0];
  g2.setMove(1);
  for (let i = 0; i < 90; i++) g2.update(1 / 60);
  assert.ok(t2.x < 330, `blocked x=${t2.x}`);
  // World edge padding.
  const g3 = flatScenario({ x0: 60 });
  g3.setMove(-1);
  for (let i = 0; i < 90; i++) g3.update(1 / 60);
  assert.ok(g3.state.tanks[0].x >= 34);
});

test('turn does not end while driving; only firing ends it', () => {
  const g = flatScenario();
  g.setMove(1);
  g.update(0.1);
  runUntil(g, () => false, 6);
  assert.equal(g.state.phase, 'aiming');
  assert.equal(g.state.activePlayer, 0);
});

test('crates spawn, parachute down, land and are collected by blasts for +1 bonus shot', () => {
  const g = flatScenario({ crates: true });
  const evs = record(g);
  const st = g.state;
  let tries = 0;
  while (st.crates.length === 0 && tries++ < 100) internal(g).maybeSpawnCrate();
  assert.equal(st.crates.length, 1);
  const c = st.crates[0];
  assert.equal(c.amount, 1);
  assert.ok(Math.abs(c.x - st.tanks[0].x) >= 120 && Math.abs(c.x - st.tanks[1].x) >= 120);
  assert.equal(of(evs, 'crate')[0].phase, 'spawn');
  runUntil(g, () => c.landed, 30);
  assert.ok(c.landed);
  assert.equal(c.y, 700);
  assert.ok(of(evs, 'crate').some(e => e.phase === 'land'));
  runUntil(g, () => false, 1);
  assert.equal(c.parachute, 0);
  const before = st.tanks[1].ammo[c.weapon];
  internal(g).blast(c.x + 20, c.y - 5, 30, 10, 'ember', 'standard', 1, true, -1);
  assert.equal(st.crates.length, 0);
  assert.equal(st.tanks[1].ammo[c.weapon], before + 1);
  assert.equal(shotsLeft(st.tanks[1]), ARSENAL + 1);
  const col = of(evs, 'crate').find(e => e.phase === 'collect')!;
  assert.equal(col.by, 1);
});

test('crates fizzle out once the finale starts, so the announced last shot is final', () => {
  const g = flatScenario({ crates: true });
  const evs = record(g);
  const st = g.state;
  let tries = 0;
  while (st.crates.length === 0 && tries++ < 100) internal(g).maybeSpawnCrate();
  assert.equal(st.crates.length, 1);
  const c = st.crates[0];
  runUntil(g, () => c.landed, 30);
  // Leave 3 shots each (6 in the game: the cutoff) and end the current shot.
  for (const t of st.tanks) {
    let keep = 3;
    for (const id of WEAPON_ORDER) { t.ammo[id] = keep > 0 ? 1 : 0; keep--; }
  }
  internal(g).setPhase('settle');
  runUntil(g, () => st.phase === 'aiming', 5);
  assert.equal(st.crates.length, 0);
  const fz = of(evs, 'fizzle');
  assert.equal(fz.length, 1);
  assert.equal(fz[0].weapon, c.weapon);
  // The rest of the game: exactly one lastShot, on the very last shot.
  let fired = 0;
  runUntil(g, () => {
    if (st.phase === 'aiming' && g.canControl()) { fireAway(g); fired++; }
    return st.phase === 'matchOver';
  }, 120);
  assert.equal(st.phase, 'matchOver');
  assert.equal(fired, 6);
  assert.equal(of(evs, 'lastShot').length, 1);
  assert.equal(of(evs, 'crate').filter(e => e.phase === 'spawn').length, 1, 'no new drops in the finale');
});

test('crates fall again when undermined', () => {
  const g = flatScenario({ crates: true });
  const st = g.state;
  while (st.crates.length === 0) internal(g).maybeSpawnCrate();
  const c = st.crates[0];
  runUntil(g, () => c.landed, 30);
  st.terrain.carveRect(c.x - 30, 690, c.x + 30, 800);
  g.update(1 / 60);
  assert.equal(c.landed, false);
  runUntil(g, () => c.landed, 5);
  assert.ok(c.y >= 799);
});

// --- Game end -----------------------------------------------------------------------------------

/** Plays a whole human game (everything fired away); returns the events and the sim time of each one. */
function playOut(g: Game, onTurn?: (turn: number) => void): { evs: Ev[]; times: number[] } {
  const evs: Ev[] = [];
  const times: number[] = [];
  let clock = 0;
  g.events.on(e => { evs.push(e); times.push(clock); });
  let lastTurn = 0;
  const dt = 1 / 60;
  while (clock < 400 && g.state.phase !== 'matchOver') {
    if (g.state.phase === 'aiming' && g.state.turn !== lastTurn) {
      lastTurn = g.state.turn;
      onTurn?.(lastTurn);
      fireAway(g);
    }
    g.update(dt);
    clock += dt;
  }
  return { evs, times };
}

test('a full game: 34 alternating shots, one lastShot, matchOver after GAME_OVER_DELAY, draw on equal scores', () => {
  const g = flatScenario();
  const st = g.state;
  const { evs, times } = playOut(g);
  assert.equal(st.phase, 'matchOver');
  const fires = of(evs, 'fire');
  assert.equal(fires.length, ARSENAL * 2);
  assert.deepEqual(fires.map(f => f.player), fires.map((_, i) => i % 2));
  for (const p of [0, 1] as const) {
    // Each player fired every weapon exactly once.
    assert.deepEqual(fires.filter(f => f.player === p).map(f => f.weapon).sort(), [...WEAPON_ORDER].sort());
    assert.equal(shotsLeft(st.tanks[p]), 0);
    assert.equal(st.tanks[p].stats.shots, ARSENAL);
  }
  assert.equal(of(evs, 'turnStart').length, ARSENAL * 2 - 1); // the first turnStart came before recording
  assert.equal(of(evs, 'turnSkip').length, 0);
  // lastShot: once, right after the final fire.
  const last = of(evs, 'lastShot');
  assert.equal(last.length, 1);
  const iLast = evs.findIndex(e => e.type === 'lastShot');
  assert.equal(evs[iLast - 1], fires.at(-1));
  assert.equal(last[0].player, 1);
  assert.equal(last[0].weapon, fires.at(-1)!.weapon);
  // No turn after the final shot; matchOver once, after the settle + game-over delay.
  const iEnd = evs.findIndex(e => e.type === 'matchOver');
  assert.ok(!evs.slice(iLast).some(e => e.type === 'turnEnd' || e.type === 'turnStart'));
  assert.ok(times[iEnd] - times[iLast] >= GAME_OVER_DELAY + SETTLE_MIN_TIME - 1e-6);
  const over = of(evs, 'matchOver');
  assert.equal(over.length, 1);
  assert.equal(over[0].winner, null);
  assert.deepEqual(over[0].scores, [0, 0]);
  assert.equal(st.matchWinner, null);
  // Over means over.
  assert.equal(g.canControl(), false);
  assert.equal(g.fire(), false);
  runUntil(g, () => false, 10);
  assert.equal(st.phase, 'matchOver');
  assert.equal(of(evs, 'matchOver').length, 1);
});

test('a full game: the higher score wins', () => {
  const g = flatScenario();
  const st = g.state;
  const { evs } = playOut(g, turn => {
    if (turn === 10) internal(g).damageTank(0, 12, 'ember', true, 1, 0, 0); // player 1 scores 12
    if (turn === 20) internal(g).damageTank(1, 7, 'ember', true, 0, 0, 0); // player 0 scores 7
  });
  const over = of(evs, 'matchOver');
  assert.equal(over.length, 1);
  assert.deepEqual(over[0].scores, [7, 12]);
  assert.equal(over[0].winner, 1);
  assert.equal(st.matchWinner, 1);
});

test('crate bonus shot: the rival is skipped (turnSkip) and the game ends after 35 shots', () => {
  const g = flatScenario({ crates: true });
  const st = g.state;
  while (st.crates.length === 0) internal(g).maybeSpawnCrate();
  const c = st.crates[0];
  internal(g).blast(c.x, c.y - 5, 30, 0, 'ember', 'standard', 1, false, -1, false);
  assert.equal(shotsLeft(st.tanks[1]), ARSENAL + 1);
  st.config.crates = false;
  const { evs } = playOut(g);
  const fires = of(evs, 'fire');
  assert.equal(fires.length, ARSENAL * 2 + 1);
  const skips = of(evs, 'turnSkip');
  assert.deepEqual(skips.map(s => s.player), [0]);
  const iSkip = evs.findIndex(e => e.type === 'turnSkip');
  const next = evs.slice(iSkip + 1).find(e => e.type === 'turnStart') as Extract<Ev, { type: 'turnStart' }>;
  assert.equal(next.player, 1);
  assert.deepEqual(next.shotsLeft, [0, 1]);
  assert.deepEqual(fires.slice(-2).map(f => f.player), [1, 1]);
  assert.equal(of(evs, 'lastShot').length, 1);
  assert.equal(of(evs, 'matchOver').length, 1);
});

test('attract mode: CPUs play whole games, never matchOver, and a fresh game starts after the delay', () => {
  const g = new Game();
  g.newMatch(cfg({ attract: true, biome: 'random', crates: true, seed: 5 }));
  const firstSeed = g.state.seed;
  assert.equal(g.state.config.mode, 'classic');
  assert.ok(BIOME_IDS.includes(g.state.biome));
  assert.deepEqual(g.state.bodies, []);
  const evs: Ev[] = [];
  const times: number[] = [];
  let clock = 0;
  g.events.on(e => { evs.push(e); times.push(clock); });
  assert.equal(g.canControl(), false);
  while (clock < 700 && of(evs, 'matchStart').length === 0) {
    g.update(1 / 30);
    clock += 1 / 30;
  }
  assert.equal(of(evs, 'matchStart').length, 1, 'a new attract game started');
  assert.equal(of(evs, 'matchOver').length, 0);
  assert.equal(g.state.matchWinner, null);
  const iStart = evs.findIndex(e => e.type === 'matchStart');
  assert.equal(evs[iStart + 1].type, 'roundStart');
  // The previous game was played to the end before the restart.
  const iLast = evs.findIndex(e => e.type === 'lastShot');
  assert.ok(iLast >= 0 && iLast < iStart);
  assert.ok(of(evs, 'fire').length >= ARSENAL * 2);
  assert.ok(times[iStart] - times[iLast] >= ATTRACT_NEXT_GAME_DELAY);
  // Fresh battlefield and arsenals.
  const st = g.state;
  assert.equal(st.phase, 'intro');
  assert.equal(st.round, 1);
  assert.notEqual(st.seed, firstSeed);
  // Attract mode alternates classic and Gravity Well games.
  assert.equal(st.config.mode, 'gravity');
  assert.equal((evs[iStart] as Extract<Ev, { type: 'matchStart' }>).config.mode, 'gravity');
  assert.ok(SPACE_BIOME_IDS.includes(st.biome), st.biome);
  assert.ok(st.bodies.length >= 2);
  for (const t of st.tanks) {
    assert.equal(shotsLeft(t), ARSENAL);
    assert.equal(t.score, 0);
    assert.equal(t.damageTaken, 0);
    assert.equal(t.stats.shots, 0);
  }
  runUntil(g, () => st.phase === 'aiming', 10);
  assert.equal(st.turn, 1);
  assert.equal(st.activePlayer, 0);
});

test('lastShotPath records the previous shot', () => {
  const g = flatScenario();
  g.setAngle(50);
  g.setPower(60);
  g.fire();
  runUntil(g, () => g.state.phase === 'settle');
  const p = g.lastShotPath(0);
  assert.ok(p.length > 10);
  for (let i = 1; i < p.length - 1; i++) {
    const d = Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y);
    assert.ok(d >= 9.9 && d < 16, `spacing ${d}`);
  }
  assert.equal(g.lastShotPath(1).length, 0);
});

test('aim guide equals the real flight path', () => {
  for (const [angle, power, wind] of [[50, 70, 0], [120, 62, 6], [30, 95, -8], [75, 40, 3]]) {
    const g = flatScenario({ wind });
    g.setAngle(angle);
    g.setPower(power);
    const guide = g.aimGuide(1e6).map(v => ({ ...v }));
    g.fire();
    const real: { x: number; y: number }[] = [];
    runUntil(g, () => {
      const p = g.state.projectiles[0];
      if (p) real.push({ x: p.x, y: p.y });
      return g.state.phase !== 'flight';
    }, 20, 1 / 37);
    assert.ok(real.length > 5);
    // Every real sample lies on the guide polyline.
    for (const r of real) {
      let best = Infinity;
      for (let i = 1; i < guide.length; i++) best = Math.min(best, segDist(r, guide[i - 1], guide[i]));
      assert.ok(best < 0.6, `off guide by ${best}`);
    }
    // And the guide's end is where the shot ended.
    const end = guide.at(-1)!;
    const last = g.lastShotPath(0).at(-1)!;
    assert.ok(Math.hypot(end.x - last.x, end.y - last.y) < 6, `end ${JSON.stringify(end)} vs ${JSON.stringify(last)}`);
  }
});

function segDist(p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t);
}

test('determinism: same config and inputs give identical event streams', () => {
  const run = (): string => {
    const g = new Game();
    const log: string[] = [];
    g.events.on(e => log.push(JSON.stringify(e)));
    g.newMatch(cfg({ attract: true, seed: 99, crates: true, biome: 'random' }));
    runUntil(g, () => false, 45);
    return log.join('\n') + JSON.stringify(g.state.tanks);
  };
  const a = run(), b = run();
  assert.ok(a.length > 1000);
  assert.equal(a, b);
});

test('intro timing respects INTRO_TIME', () => {
  const g = new Game();
  g.newMatch(cfg());
  const t = runUntil(g, () => g.state.phase === 'aiming', 10);
  assert.ok(t >= INTRO_TIME - 1e-6);
});

test('soak: CPU vs CPU full games on every biome: no throws, NaNs or stalls; every weapon used; scores add up', () => {
  for (const biome of BIOME_IDS) {
    const g = new Game();
    const evs = record(g);
    g.newMatch(cfg({
      players: [{ name: 'A', kind: 'cpu', difficulty: 'normal' }, { name: 'B', kind: 'cpu', difficulty: 'hard' }],
      biome, crates: true, seed: 1000 + biome.length,
    }));
    let maxPhase = 0;
    let t = 0;
    const st = g.state;
    while (st.phase !== 'matchOver' && t < 700) {
      g.update(1 / 30);
      t += 1 / 30;
      if (st.phase !== 'aiming') maxPhase = Math.max(maxPhase, st.phaseTime);
      for (const tk of st.tanks) {
        for (const v of [tk.x, tk.y, tk.vy, tk.tilt, tk.angle, tk.power, tk.score, tk.fuel, tk.treadPhase]) assert.ok(Number.isFinite(v), `${biome} tank NaN`);
      }
      for (const p of st.projectiles) assert.ok(Number.isFinite(p.x + p.y + p.vx + p.vy + p.rotation), `${biome} projectile NaN`);
      for (const h of st.hazards) assert.ok(Number.isFinite(h.x + h.y + h.radius), `${biome} hazard NaN`);
      assert.ok(st.hazards.length <= 64 && st.projectiles.length <= 64);
      if (st.phase === 'aiming') assert.ok(st.phaseTime < 12, `${biome}: CPU stalled while aiming`);
    }
    assert.equal(st.phase, 'matchOver', `${biome}: game did not finish (${t.toFixed(0)} s)`);
    assert.ok(maxPhase < 25, `${biome} phase stalled ${maxPhase}`);
    const fires = of(evs, 'fire');
    for (const p of [0, 1] as const) {
      const used = new Set(fires.filter(f => f.player === p).map(f => f.weapon));
      for (const id of WEAPON_ORDER) assert.ok(used.has(id), `${biome}: CPU ${p} never fired ${id}`);
      assert.equal(shotsLeft(st.tanks[p]), 0);
      // Score = damage the rival took + skill-shot bonus points.
      const points = of(evs, 'damage').filter(d => d.scorer === p).reduce((n, d) => n + d.amount, 0);
      const bonus = of(evs, 'skillShot').filter(e => e.player === p).reduce((n, e) => n + e.points, 0);
      assert.equal(st.tanks[p].stats.skillPoints, bonus, `${biome}: skill points of ${p}`);
      assert.equal(st.tanks[p].score, points + bonus, `${biome}: score of ${p}`);
    }
    const over = of(evs, 'matchOver');
    assert.equal(over.length, 1);
    assert.deepEqual(over[0].scores, [st.tanks[0].score, st.tanks[1].score]);
    const [s0, s1] = over[0].scores;
    assert.equal(over[0].winner, s0 === s1 ? null : s0 > s1 ? 0 : 1);
    assert.equal(of(evs, 'lastShot').length >= 1, true);
  }
});

test('placeTank helper keeps scenarios honest', () => {
  const g = flatScenario();
  const t = placeTank(g, 0, 900);
  assert.equal(t.y, 700);
});
