/** Gravity Well interspace rules: anchored tanks, rock edges, no crates, an open void on every side. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/sim/game.ts';
import { flatScenario, runUntil, spaceScenario } from '../src/sim/scenario.ts';
import { OUT_OF_BOUNDS_MARGIN, TANK_HALF_WIDTH, WORLD_H, WORLD_W } from '../src/core/constants.ts';
import { SUPPORT_OFFSETS } from '../src/sim/physics.ts';
import { planShot } from '../src/sim/ai.ts';
import { Rng } from '../src/core/rng.ts';
import type { GameEvent } from '../src/core/events.ts';
import type { PlayerIndex } from '../src/core/types.ts';
import { GRAVITY_WEAPON_ORDER, type WeaponId } from '../src/core/weapons.ts';

type Ev = GameEvent;
const record = (g: Game): Ev[] => {
  const out: Ev[] = [];
  g.events.on(e => out.push(e));
  return out;
};
const of = <T extends Ev['type']>(evs: Ev[], type: T) => evs.filter(e => e.type === type) as Extract<Ev, { type: T }>[];
const internal = (g: Game): any => g as any;
const flightDone = (g: Game) => () => g.state.projectiles.length === 0 && g.state.hazards.length === 0;

function launch(g: Game, weapon: WeaponId, x: number, y: number, vx: number, vy: number, owner: PlayerIndex = 0) {
  const p = internal(g).spawnProjectile(weapon, owner, x, y, vx, vy, weapon === 'blink' ? 'beacon' : 'ballistic', false);
  internal(g).setPhase('flight');
  return p;
}

/** A column with no rock at all (open void from top to bottom), at least `clear` px from both tanks. */
function voidColumn(g: Game, clear = 200): number {
  const st = g.state;
  for (let x = 40; x < WORLD_W - 40; x += 7) {
    if (st.tanks.some(t => Math.abs(t.x - x) < clear)) continue;
    if (st.terrain.surfaceY(x, 0) >= st.terrain.h) return x;
  }
  throw new Error('no void column');
}

/** A column holding a floating rock away from both tanks: [x, top y]. */
function rockColumn(g: Game, clear = 260): [number, number] {
  const st = g.state;
  for (let x = 60; x < WORLD_W - 60; x += 5) {
    if (st.tanks.some(t => Math.abs(t.x - x) < clear)) continue;
    const y = st.terrain.surfaceY(x, 0);
    if (y < st.terrain.h - 40 && st.terrain.surfaceY(x - 30, 0) < st.terrain.h && st.terrain.surfaceY(x + 30, 0) < st.terrain.h) return [x, y];
  }
  throw new Error('no rock column');
}

test('interspace setup: the tanks stand on their own asteroids, the field has no floor and no collapse', () => {
  for (const biome of ['nebula', 'galaxy'] as const) {
    const g = spaceScenario({ biome, seed: 5 });
    const st = g.state;
    assert.equal(st.phase, 'aiming');
    assert.equal(st.terrain.floor, false);
    assert.equal(st.terrain.collapse, false);
    for (const t of st.tanks) {
      assert.equal(t.airborne, false);
      assert.ok(st.terrain.isSolid(t.x, t.y + 1), `${biome}: tank ${t.index} on rock`);
      assert.ok(t.y < WORLD_H - 60, `${biome}: tank ${t.index} high above the void`);
    }
    assert.ok(Math.abs(st.tanks[0].y - st.tanks[1].y) >= 100, `${biome}: different heights`);
    // The Gravity Well arsenal: the Comet replaces Faultline.
    for (const t of st.tanks) {
      for (const id of GRAVITY_WEAPON_ORDER) assert.equal(t.ammo[id], 1, id);
      assert.equal(t.ammo.faultline, 0);
    }
  }
});

test('anchored: a tank whose rock is blasted away hovers in place: no fall, no fall damage', () => {
  const g = spaceScenario({ seed: 3 });
  const st = g.state;
  const t = st.tanks[0];
  const x = t.x, y = t.y;
  const evs = record(g);
  internal(g).setPhase('flight');
  // Carve everything under and around the tank (a harmless blast, so only a fall could deal damage).
  st.terrain.carveCircle(t.x, t.y + 40, 120, 1);
  st.terrain.carveCircle(t.x, t.y + 150, 120, 1);
  assert.equal(st.terrain.isSolid(t.x, t.y + 2), false);
  runUntil(g, () => false, 4);
  assert.equal(t.airborne, false);
  assert.equal(t.x, x);
  assert.equal(t.y, y);
  assert.equal(of(evs, 'tankLanded').length, 0);
  assert.equal(of(evs, 'damage').length, 0);
  assert.equal(st.tanks[1].score, 0);
  // The classic rule still holds on planet surfaces: the same tank would fall.
  const c = flatScenario({ ground: 700 });
  c.state.terrain.carveCircle(c.state.tanks[0].x, 760, 90, 1);
  runUntil(c, () => false, 0.2);
  assert.ok(c.state.tanks[0].airborne || c.state.tanks[0].y > 700);
});

/** Support samples (of 13) touching rock within 3 px below the hull's tread line. */
function support(g: Game, player: PlayerIndex): number {
  const t = g.state.tanks[player], slope = Math.tan(t.tilt);
  let n = 0;
  for (const o of SUPPORT_OFFSETS) {
    for (let k = 0.5; k <= 3; k += 0.5) if (g.state.terrain.isSolid(t.x + o, t.y + o * slope + k)) { n++; break; }
  }
  return n;
}

test('driving stops at the rock edge: a tank never drives off into the void, and stops level on rock', () => {
  for (const dir of [-1, 1] as const) {
    for (const [seed, biome] of [[2, 'nebula'], [9, 'nebula'], [6, 'galaxy']] as const) {
      const g = spaceScenario({ seed, biome });
      const st = g.state;
      const t = st.tanks[0];
      t.fuel = 5000;
      const x0 = t.x;
      g.setMove(dir);
      let stoppedAt = NaN, still = 0;
      runUntil(g, () => {
        assert.equal(t.airborne, false);
        if (t.x === stoppedAt) still++; else { stoppedAt = t.x; still = 0; }
        return still > 60;
      }, 25);
      g.setMove(0);
      assert.ok(still > 60, `seed ${seed} dir ${dir}: the tank came to a stop`);
      assert.ok(Math.abs(t.x - x0) > 20, `seed ${seed} dir ${dir}: it drove (${x0} → ${t.x})`);
      assert.ok(t.fuel > 0, 'stopped by the edge, not by fuel');
      // Still standing on rock: ground right under the hull's middle and both its quarter points.
      for (const o of [-15, 0, 15]) {
        const gap = st.terrain.surfaceY(t.x + o, t.y - 20) - t.y;
        assert.ok(gap < 12 + Math.abs(o * Math.tan(t.tilt)), `seed ${seed} dir ${dir}: no rock ${gap.toFixed(1)} px under ${o}`);
      }
      runUntil(g, () => false, 1);
      assert.equal(t.airborne, false);
      // A domed rim stops it nearly level with its hull over rock (not leaning out over the void).
      assert.ok(Math.abs(t.tilt) < (20 * Math.PI) / 180, `${biome} ${seed} dir ${dir}: tilt ${(t.tilt * 180 / Math.PI).toFixed(1)}`);
      assert.ok(support(g, 0) >= 9, `${biome} ${seed} dir ${dir}: ${support(g, 0)}/13 support`);
    }
  }
});

test('Blink onto the side wall or underside of a rock: the tank re-forms steady on its top', () => {
  for (const [seed, biome] of [[1, 'nebula'], [3, 'nebula'], [8, 'galaxy']] as const) {
    for (const where of ['wall', 'under'] as const) {
      const g = spaceScenario({ seed, biome, bodies: [] });
      const st = g.state, rival = st.tanks[1];
      let x: number, y: number, vx: number, vy: number;
      if (where === 'wall') {
        // The left wall of the rival's asteroid, 30 px below its surface.
        y = rival.y + 30;
        let wx = rival.x;
        while (st.terrain.isSolid(wx - 1, y)) wx--;
        x = wx - 80; vx = 500; vy = 0;
      } else {
        // The underside, 70 px left of the rival.
        x = rival.x - 70;
        let by = rival.y + 2;
        while (by < WORLD_H && !st.terrain.isSolid(x, by)) by++;
        while (by < WORLD_H && st.terrain.isSolid(x, by)) by++;
        y = by + 80; vx = 0; vy = -500;
      }
      const evs = record(g);
      launch(g, 'blink', x, y, vx, vy);
      runUntil(g, flightDone(g), 6);
      assert.equal(of(evs, 'teleport').length, 1, `${biome} ${seed} ${where}: teleported`);
      runUntil(g, () => false, 0.8);
      const t = st.tanks[0];
      const tag = `${biome} ${seed} ${where} -> (${t.x.toFixed(0)}, ${t.y.toFixed(0)})`;
      assert.equal(t.airborne, false);
      assert.ok(t.y < rival.y + 40, `${tag}: on top of the rock`);
      assert.ok(Math.abs(t.tilt) < (20 * Math.PI) / 180, `${tag}: tilt ${(t.tilt * 180 / Math.PI).toFixed(1)}`);
      assert.ok(support(g, 0) >= 9, `${tag}: ${support(g, 0)}/13 support`);
      assert.ok(Math.abs(t.x - rival.x) >= TANK_HALF_WIDTH * 2, `${tag}: clear of the rival`);
    }
  }
});

test('no supply crates in Gravity Well games', () => {
  const g = spaceScenario({ seed: 4 });
  assert.equal(g.state.config.crates, true);
  for (let i = 0; i < 300; i++) internal(g).maybeSpawnCrate();
  assert.equal(g.state.crates.length, 0);
});

test('the void has no floor: shells leaving through the bottom or the top are removed', () => {
  const g = spaceScenario({ seed: 6, bodies: [] });
  const x = voidColumn(g);
  // Down through the bottom: no invisible floor, no explosion.
  let evs = record(g);
  const p = launch(g, 'ember', x, WORLD_H - 120, 0, 400);
  let lowest = 0;
  runUntil(g, () => { lowest = Math.max(lowest, p.y); return flightDone(g)(); }, 10);
  assert.equal(of(evs, 'explosion').length, 0);
  assert.equal(of(evs, 'outOfBounds').length, 1);
  assert.ok(lowest > WORLD_H + OUT_OF_BOUNDS_MARGIN - 5);
  // Out through the top: removed too (the sky is not unbounded in deep space).
  evs = record(g);
  const q = launch(g, 'ember', x, 60, 0, -1100);
  runUntil(g, flightDone(g), 10);
  assert.equal(of(evs, 'outOfBounds').length, 1);
  assert.ok(q.y < -OUT_OF_BOUNDS_MARGIN);
  assert.equal(of(evs, 'explosion').length, 0);
  // Lava sprayed over the void falls away and is removed (no pools at the world bottom).
  evs = record(g);
  const h = internal(g).spawnHazard('lava', 'magma', 0, x, WORLD_H - 200, 4, 4);
  h.vx = 0; h.vy = 50; h.data.st = 0; h.data.t0 = 99; h.data.t1 = 99;
  internal(g).setPhase('flight');
  runUntil(g, flightDone(g), 6);
  assert.equal(of(evs, 'mound').length, 0);
});

test('Blink, Sunbeam and Earthmaker act on the floating rock they hit', () => {
  // Blink: the tank re-forms on the struck rock (not at the world bottom).
  let g = spaceScenario({ seed: 8, bodies: [] });
  let [x, top] = rockColumn(g);
  let evs = record(g);
  launch(g, 'blink', x, top - 120, 0, 200);
  runUntil(g, flightDone(g), 6);
  const tp = of(evs, 'teleport');
  assert.equal(tp.length, 1);
  const t = g.state.tanks[0];
  assert.ok(Math.abs(t.y - top) < 30, `blinked to ${t.y}, rock top ${top}`);
  assert.ok(g.state.terrain.isSolid(t.x, t.y + 3) || g.state.terrain.isSolid(t.x - 10, t.y + 3) || g.state.terrain.isSolid(t.x + 10, t.y + 3));
  runUntil(g, () => false, 2);
  assert.equal(t.airborne, false);
  // Sunbeam: the beam marks the top of the rock the beacon struck.
  g = spaceScenario({ seed: 8, bodies: [] });
  [x, top] = rockColumn(g);
  evs = record(g);
  launch(g, 'sunbeam', x, top - 100, 0, 200);
  runUntil(g, flightDone(g), 6);
  const mark = of(evs, 'beam').find(e => e.phase === 'mark');
  assert.ok(mark);
  assert.ok(Math.abs(mark.y - top) < 6, `beam marked ${mark.y}, rock top ${top}`);
  // Earthmaker: earth is packed onto the rock it struck.
  g = spaceScenario({ seed: 8, bodies: [] });
  [x, top] = rockColumn(g);
  const solidBefore = g.state.terrain.solidCountInCircle(x, top, 80);
  evs = record(g);
  launch(g, 'earthmaker', x, top - 100, 0, 200);
  runUntil(g, flightDone(g), 6);
  assert.equal(of(evs, 'mound').length, 1);
  assert.ok(g.state.terrain.solidCountInCircle(x, top, 80) > solidBefore + 2000);
  assert.ok(g.state.terrain.isSolid(x, top - 20), 'the heap rises above the old surface');
});

test('CPU Blink in interspace re-forms the tank on a steady spot (never a beacon fizzling in the void)', () => {
  for (const [seed, biome] of [[5, 'nebula'], [2, 'galaxy'], [7, 'galaxy']] as const) {
    const g = spaceScenario({ seed, biome });
    const t = g.state.tanks[0];
    for (const id of Object.keys(t.ammo) as WeaponId[]) t.ammo[id] = id === 'blink' ? 1 : 0;
    const plan = planShot(g.state, 0, 'hard', new Rng(seed));
    assert.equal(plan.weapon, 'blink');
    const evs = record(g);
    g.selectWeapon('blink');
    g.setAngle(plan.angle);
    g.setPower(plan.power);
    g.fire();
    runUntil(g, flightDone(g), 25);
    assert.equal(of(evs, 'teleport').length, 1, `${biome} ${seed}: teleported`);
    runUntil(g, () => false, 0.8);
    assert.ok(Math.abs(t.tilt) < (20 * Math.PI) / 180 && support(g, 0) >= 9, `${biome} ${seed}: steady`);
    assert.ok(Math.abs(t.x - g.state.tanks[1].x) >= 300, `${biome} ${seed}: not on the rival's doorstep`);
  }
});
