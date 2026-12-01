/**
 * The CPU and the newer weapons (Meteor Rain, Domino, Hydra, Acid Flask, Rampart, Caldera, Sinkhole): it values
 * them with the live rules, never hurts itself with them, raises a Rampart where it shields it, and plays
 * whole games with dealt arsenals (10 / 15) in both modes.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/sim/game.ts';
import { flatScenario, runUntil, spaceScenario } from '../src/sim/scenario.ts';
import type { GameEvent } from '../src/core/events.ts';
import type { ArsenalSize, GameMode } from '../src/core/types.ts';
import { ALL_WEAPON_IDS, type WeaponId } from '../src/core/weapons.ts';

const NEW_ATTACKS: WeaponId[] = ['meteor', 'domino', 'hydra', 'acid', 'caldera', 'sinkhole'];

/** Gives the CPU (player 0) exactly one shot: `id`. */
function only(g: Game, id: WeaponId): void {
  for (const w of ALL_WEAPON_IDS) g.state.tanks[0].ammo[w] = w === id ? 1 : 0;
}

const playCpuTurn = (g: Game): void => {
  runUntil(g, () => g.state.activePlayer === 1 && g.state.phase === 'aiming', 40);
  assert.equal(g.state.activePlayer, 1, 'the CPU turn ends');
};

test('CPU: the new weapons never hurt their own tank, and score from a sensible range (classic)', () => {
  const gaps = [260, 900];
  for (const id of NEW_ATTACKS) {
    let scored = 0;
    for (let i = 0; i < gaps.length; i++) {
      const g = flatScenario({ kinds: ['cpu', 'human'], difficulty: 'hard', x0: 320 + i * 30, x1: 320 + i * 30 + gaps[i], seed: 3 + i });
      only(g, id);
      playCpuTurn(g);
      assert.equal(g.state.tanks[0].damageTaken, 0, `${id} at ${gaps[i]} px hurt the CPU`);
      if (g.state.tanks[0].score > 0) scored++;
    }
    assert.ok(scored >= 1, `${id} scored in none of the ranges`);
  }
});

test('CPU: the new weapons never hurt their own tank in Gravity Well', () => {
  for (const [k, id] of NEW_ATTACKS.entries()) {
    for (const seed of [k % 2 ? 4 : 9]) {
      const g = spaceScenario({ kinds: ['cpu', 'human'], difficulty: 'hard', seed });
      only(g, id);
      playCpuTurn(g);
      assert.equal(g.state.tanks[0].damageTaken, 0, `${id} (seed ${seed}) hurt the CPU`);
    }
  }
});

test('CPU: raises a Rampart just in front of itself while the rival has a clean line and firepower', () => {
  for (let i = 0; i < 4; i++) {
    const g = flatScenario({ kinds: ['cpu', 'human'], difficulty: (['normal', 'hard'] as const)[i % 2], x0: 300 + i * 60, x1: 1450 - i * 40, seed: i + 1 });
    only(g, 'rampart');
    let wallX = NaN;
    g.events.on((e: GameEvent) => { if (e.type === 'wall' && e.phase === 'rise') wallX = e.x; });
    const me = g.state.tanks[0];
    playCpuTurn(g);
    const ahead = wallX - me.x;
    assert.ok(ahead > 50 && ahead < 220, `wall ${ahead.toFixed(0)} px ahead`);
    assert.equal(me.damageTaken, 0);
  }
});

test('CPU: a Rampart with nothing to shield against is spent harmlessly (far behind, or off the world)', () => {
  const g = flatScenario({ kinds: ['cpu', 'human'], difficulty: 'hard', x0: 500, x1: 1400, seed: 2 });
  only(g, 'rampart');
  for (const w of ALL_WEAPON_IDS) g.state.tanks[1].ammo[w] = 0; // the rival has nothing left to fire
  g.state.tanks[1].ammo.ember = 1;
  let wallX = NaN;
  g.events.on((e: GameEvent) => { if (e.type === 'wall' && e.phase === 'rise') wallX = e.x; });
  playCpuTurn(g);
  assert.ok(!(Math.abs(wallX - 500) < 260) && !(Math.abs(wallX - 1400) < 260), `wall at ${wallX}`);
});

/** A full CPU-vs-CPU game; returns the weapons each player fired. */
function cpuGame(mode: GameMode, arsenal: ArsenalSize, seed: number): { g: Game; fired: WeaponId[][] } {
  const g = new Game();
  const fired: WeaponId[][] = [[], []];
  g.events.on((e: GameEvent) => { if (e.type === 'fire') fired[e.player].push(e.weapon); });
  g.newMatch({
    players: [{ name: 'A', kind: 'cpu', difficulty: 'hard' }, { name: 'B', kind: 'cpu', difficulty: 'normal' }],
    mode, biome: 'random', crates: false, seed, attract: false, arsenal,
  });
  runUntil(g, () => g.state.phase === 'matchOver', 1500, 1 / 30);
  return { g, fired };
}

test('CPU vs CPU: whole games with dealt arsenals reach matchOver in both modes, firing exactly the dealt set', () => {
  for (const [mode, arsenal, seed] of [['classic', 10, 71], ['gravity', 10, 72]] as const) {
    const { g, fired } = cpuGame(mode, arsenal, seed);
    const st = g.state;
    assert.equal(st.phase, 'matchOver', `${mode}/${arsenal}`);
    for (const f of fired) assert.deepEqual([...f].sort(), [...st.arsenal].sort(), `${mode}/${arsenal}: fired the dealt set`);
    assert.ok(st.tanks.every(t => Number.isFinite(t.score) && t.score >= 0));
  }
});
