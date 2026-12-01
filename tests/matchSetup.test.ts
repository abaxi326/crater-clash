/**
 * Match setup options (DESIGN §4 'Arsenal deal', 'Wind', 'Terrain layouts'): the Wind setting (off by default,
 * on, strong; never in Gravity Well), the dealt arsenal (deterministic, sizes, categories, utility cap, display
 * order, same set for both players, ammo and turn counts) and the layout plumbed into the game state.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/sim/game.ts';
import { flatScenario, runUntil, spaceScenario } from '../src/sim/scenario.ts';
import { resolveLayout } from '../src/sim/terrainGen.ts';
import { BIOMES } from '../src/core/biomes.ts';
import { MAX_WIND } from '../src/core/constants.ts';
import type { GameEvent } from '../src/core/events.ts';
import { TERRAIN_LAYOUTS } from '../src/core/layouts.ts';
import { shotsLeft } from '../src/core/rules.ts';
import type { ArsenalSize, BiomeId, GameMode, MatchConfig } from '../src/core/types.ts';
import { ALL_WEAPON_IDS, WEAPONS, arsenalFor, dealArsenal, type WeaponId } from '../src/core/weapons.ts';

const cfg = (over: Partial<MatchConfig> = {}): MatchConfig => ({
  players: [{ name: 'A', kind: 'human', difficulty: 'normal' }, { name: 'B', kind: 'human', difficulty: 'normal' }],
  mode: 'classic', biome: 'verdant', crates: false, seed: 42, attract: false, ...over,
});

const turnStarts = (g: Game): Extract<GameEvent, { type: 'turnStart' }>[] => {
  const out: Extract<GameEvent, { type: 'turnStart' }>[] = [];
  g.events.on(e => { if (e.type === 'turnStart') out.push(e); });
  return out;
};

/** Fires the active player's shot harmlessly off its own edge of the world (wind left untouched). */
function fireAway(g: Game): void {
  const st = g.state;
  if (st.phase !== 'aiming' || !g.canControl()) return;
  g.setAngle(st.activePlayer === 0 ? 180 : 0);
  g.setPower(100);
  assert.equal(g.fire(), true);
}

/** One shared game (building a Game generates a battlefield too): every helper call starts a new match on it. */
const shared = new Game();
const sharedTs = turnStarts(shared);

/** Plays `turns` turns of fired-away shots (or to the end of the game); returns the turnStart events. */
function playTurns(config: MatchConfig, turns: number): { g: Game; ts: ReturnType<typeof turnStarts> } {
  const g = shared;
  sharedTs.length = 0;
  const ts = sharedTs;
  g.newMatch(config);
  runUntil(g, () => {
    fireAway(g);
    return ts.length >= turns || g.state.phase === 'matchOver';
  }, 400);
  return { g, ts };
}

// --- Wind ------------------------------------------------------------------------------------

test('wind: off by default (a missing setting) and with wind "off": calm every turn', () => {
  for (const wind of [undefined, 'off'] as const) {
    for (const seed of [1, 2]) {
      const { ts } = playTurns(cfg({ seed, biome: 'frost', ...(wind ? { wind } : {}) }), 5);
      assert.equal(ts.length, 5);
      for (const e of ts) {
        assert.equal(e.wind, 0);
        assert.ok(Object.is(e.wind, 0), 'no negative zero');
      }
    }
  }
});

test('wind "on": the classic roll and ±3 × windScale drift, clamped and rounded to 0.1', () => {
  let windy = 0;
  for (const biome of ['verdant', 'frost', 'cinder'] as BiomeId[]) {
    const scale = BIOMES[biome].windScale;
    for (const seed of [5, 6]) {
      const { ts } = playTurns(cfg({ seed, biome, wind: 'on' }), 7);
      for (let i = 0; i < ts.length; i++) {
        const w = ts[i].wind;
        assert.ok(Math.abs(w) <= MAX_WIND);
        assert.equal(Math.round(w * 10) / 10, w);
        if (i > 0) assert.ok(Math.abs(w - ts[i - 1].wind) <= 3 * scale + 0.051, `${biome} drift ${ts[i - 1].wind} → ${w}`);
        if (w !== 0) windy++;
      }
    }
  }
  assert.ok(windy > 30, 'wind actually blows');
});

test('wind "strong": opens at ≥ 0.45 × MAX_WIND (either sign), drifts by up to ±5 × windScale', () => {
  const signs = new Set<number>();
  for (const biome of ['verdant', 'dunes', 'frost', 'cinder'] as BiomeId[]) {
    const scale = BIOMES[biome].windScale;
    for (const seed of [11, 12]) {
      const { ts } = playTurns(cfg({ seed, biome, wind: 'strong' }), 5);
      assert.ok(Math.abs(ts[0].wind) >= 0.45 * MAX_WIND - 0.051, `${biome}/${seed}: ${ts[0].wind}`);
      signs.add(Math.sign(ts[0].wind));
      for (let i = 1; i < ts.length; i++) {
        assert.ok(Math.abs(ts[i].wind) <= MAX_WIND);
        assert.ok(Math.abs(ts[i].wind - ts[i - 1].wind) <= 5 * scale + 0.051);
      }
    }
  }
  assert.deepEqual([...signs].sort(), [-1, 1]);
});

test('wind: an airless biome stays calm, and Gravity Well never has wind in any setting', () => {
  for (const wind of ['on', 'strong'] as const) {
    for (const e of playTurns(cfg({ biome: 'lunar', wind }), 3).ts) assert.equal(e.wind, 0);
    for (const biome of ['nebula', 'galaxy'] as BiomeId[]) {
      const { ts } = playTurns(cfg({ mode: 'gravity', biome, wind }), 3);
      assert.equal(ts.length, 3);
      for (const e of ts) assert.equal(e.wind, 0);
    }
  }
  // The setting is plumbed through the test scenarios too.
  const g = spaceScenario({ windSetting: 'strong' });
  assert.equal(g.state.config.wind, 'strong');
  assert.equal(g.state.wind, 0);
});

test('wind: the setting does not change the rest of the game\'s random stream (same terrain, same crates)', () => {
  const a = playTurns(cfg({ seed: 77, crates: true }), 10).g.state.crates.map(c => [c.x, c.weapon]);
  const b = playTurns(cfg({ seed: 77, crates: true, wind: 'on' }), 10).g.state.crates.map(c => [c.x, c.weapon]);
  assert.deepEqual(a, b);
});

// --- Arsenal deal ----------------------------------------------------------------------------

const MODES: GameMode[] = ['classic', 'gravity'];
const CATEGORIES = ['shell', 'cluster', 'trick', 'elemental', 'terrain'] as const;

test('dealArsenal: deterministic, sized, distinct, in display order, covering every category', () => {
  for (const mode of MODES) {
    const pool = arsenalFor(mode);
    assert.equal(pool.length, 24);
    assert.deepEqual(dealArsenal(mode, 'all', 9), [...pool]);
    for (const size of [10, 15] as const) {
      const seen = new Set<string>();
      for (let seed = 0; seed < 300; seed++) {
        const d = dealArsenal(mode, size, seed);
        assert.deepEqual(dealArsenal(mode, size, seed), d, 'deterministic');
        assert.equal(d.length, size);
        assert.equal(new Set(d).size, size, 'distinct');
        const idx = d.map(id => pool.indexOf(id));
        assert.ok(idx.every((v, i) => v >= 0 && (i === 0 || v > idx[i - 1])), 'mode arsenal, display order');
        for (const c of CATEGORIES) assert.ok(d.some(id => WEAPONS[id].category === c), `${mode}/${size}/${seed} lacks ${c}`);
        const utility = d.filter(id => WEAPONS[id].category === 'utility').length;
        assert.ok(utility <= (size === 10 ? 1 : 2), `${mode}/${size}/${seed}: ${utility} utilities`);
        seen.add(d.join());
      }
      assert.ok(seen.size > 250, 'deals vary with the seed');
    }
  }
  assert.ok(!dealArsenal('gravity', 'all', 1).includes('faultline'));
  assert.ok(dealArsenal('gravity', 'all', 1).includes('comet'));
  assert.ok(!dealArsenal('classic', 'all', 1).includes('comet'));
});

test('dealArsenal: every weapon of the mode gets dealt over many games', () => {
  for (const mode of MODES) {
    for (const size of [10, 15] as const) {
      const count = new Map<WeaponId, number>();
      for (let seed = 0; seed < 400; seed++) for (const id of dealArsenal(mode, size, seed)) count.set(id, (count.get(id) ?? 0) + 1);
      for (const id of arsenalFor(mode)) assert.ok((count.get(id) ?? 0) > 20, `${mode}/${size}: ${id} dealt ${count.get(id)}×`);
    }
  }
});

test('newMatch deals the arsenal: the same set for both players, one shot each, 2 × dealt turns', () => {
  const cases: [GameMode, ArsenalSize | undefined, number][] = [
    ['classic', 10, 10], ['classic', 15, 15], ['classic', 'all', 24], ['classic', undefined, 24],
    ['gravity', 10, 10], ['gravity', 15, 15], ['gravity', 'all', 24],
  ];
  for (const [mode, arsenal, n] of cases) {
    const config = cfg({ mode, biome: mode === 'gravity' ? 'nebula' : 'verdant', seed: 900 + n, ...(arsenal ? { arsenal } : {}) });
    const g = shared;
    g.newMatch(config);
    const st = g.state;
    assert.equal(st.arsenal.length, n);
    assert.deepEqual(st.arsenal, dealArsenal(mode, arsenal ?? 'all', st.seed));
    for (const t of st.tanks) {
      assert.equal(shotsLeft(t), n);
      for (const id of ALL_WEAPON_IDS) assert.equal(t.ammo[id], st.arsenal.includes(id) ? 1 : 0, `${mode}/${arsenal}: ${id}`);
      assert.ok(st.arsenal.includes(t.weapon), 'the selection starts on a dealt weapon');
    }
    if (arsenal === undefined) continue; // same as 'all'
    const { g: played, ts } = playTurns(config, 999);
    assert.equal(played.state.phase, 'matchOver', `${mode}/${arsenal}`);
    assert.equal(ts.length, 2 * n, `${mode}/${arsenal}: turns`);
    assert.ok(played.state.tanks.every(t => t.stats.shots === n));
  }
});

test('the dealt set changes with the match seed, and a new match deals afresh', () => {
  const sets = new Set<string>();
  const g = shared;
  for (let seed = 1; seed <= 8; seed++) {
    g.newMatch(cfg({ seed, arsenal: 10 }));
    sets.add(g.state.arsenal.join());
  }
  assert.ok(sets.size >= 7);
  g.newMatch(cfg({ seed: 3, arsenal: 15 }));
  const first = [...g.state.arsenal];
  g.newMatch(cfg({ seed: 3, arsenal: 15 }));
  assert.deepEqual(g.state.arsenal, first, 'same seed, same deal');
  g.newMatch(cfg({ seed: 3, arsenal: 'all' }));
  assert.equal(g.state.arsenal.length, 24);
});

test('attract mode keeps flipping modes and deals its own config\'s arsenal every game', () => {
  const g = new Game();
  g.newMatch(cfg({ attract: true, arsenal: 10, seed: 5 }));
  const internal = g as unknown as { endGame(): void };
  let mode = g.state.config.mode;
  for (let k = 0; k < 4; k++) {
    const st = g.state;
    assert.equal(st.arsenal.length, 10);
    assert.ok(st.arsenal.every(id => arsenalFor(st.config.mode).includes(id)));
    for (const t of st.tanks) assert.equal(shotsLeft(t), 10);
    internal.endGame();
    assert.notEqual(g.state.config.mode, mode);
    mode = g.state.config.mode;
  }
});

test('scenario options pass wind / arsenal / terrain through to the match config', () => {
  const g = flatScenario({ windSetting: 'on', arsenal: 15, terrain: 'canyon' });
  const st = g.state;
  assert.equal(st.config.wind, 'on');
  assert.equal(st.config.arsenal, 15);
  assert.equal(st.arsenal.length, 15);
  assert.equal(st.layout, 'canyon');
  assert.equal(shotsLeft(st.tanks[0]), 15);
  const s = spaceScenario({ arsenal: 10 });
  assert.equal(s.state.arsenal.length, 10);
  assert.ok(!s.state.arsenal.includes('faultline'));
});

// --- Terrain layouts ---------------------------------------------------------------------------

test('layouts: a requested layout is used and reported; random resolves per game seed; Gravity Well has none', () => {
  const g = shared;
  for (const layout of TERRAIN_LAYOUTS) {
    g.newMatch(cfg({ terrain: layout, biome: 'dunes', seed: 31 }));
    assert.equal(g.state.layout, layout);
  }
  const seen = new Set<string>();
  for (let seed = 1; seed <= 10; seed++) {
    g.newMatch(cfg({ seed, biome: 'random' }));
    const st = g.state;
    assert.ok(st.layout !== null && TERRAIN_LAYOUTS.includes(st.layout));
    assert.equal(st.layout, resolveLayout('random', st.seed));
    seen.add(st.layout!);
  }
  assert.ok(seen.size >= 4, `random layouts vary (${[...seen]})`);
  const s = shared;
  s.newMatch(cfg({ mode: 'gravity', biome: 'galaxy', terrain: 'canyon' }));
  assert.equal(s.state.layout, null);
});
