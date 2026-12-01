#!/usr/bin/env node
/**
 * QA (weapons lens): points-per-shot estimate for every weapon on real generated battlefields.
 * For each biome x seed x weapon: fresh match, player 0 to fire; candidate aims are ranked by the game's own
 * aim guide (ballistic end point nearest the rival), the top K are simulated for real and the best kept
 * (scored = points to shooter, conceded = points to rival). Also reports the "aim straight at the foe" result.
 *   node --no-warnings scripts/qa-weapons-balance.mjs [--seeds 1,2,3] [--biomes verdant,lunar] [--k 6]
 */
import { Game } from '../src/sim/game.ts';
import { WEAPON_ORDER } from '../src/core/weapons.ts';

const argv = process.argv.slice(2);
const opt = (n, f) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : f; };
const seeds = opt('seeds', '1,2,3,4').split(',').map(Number);
const biomes = opt('biomes', 'verdant,dunes,frost,lunar,cinder').split(',');
const K = Number(opt('k', '6'));
const weapons = opt('weapons', WEAPON_ORDER.join(',')).split(',');

function fresh(biome, seed) {
  const g = new Game();
  g.newMatch({ players: [{ name: 'A', kind: 'human', difficulty: 'normal' }, { name: 'B', kind: 'human', difficulty: 'normal' }],
    biome, crates: false, seed, attract: false });
  let t = 0;
  while (g.state.phase !== 'aiming' && t < 20) { g.update(1 / 60); t += 1 / 60; }
  return g;
}

function candidates(g, weapon) {
  const s = g.state, me = s.tanks[0], foe = s.tanks[1];
  me.weapon = weapon;
  const dir = foe.x > me.x ? 1 : -1;
  const out = [];
  for (let a = 10; a <= 85; a += 2.5) {
    for (let p = 20; p <= 100; p += 2) {
      g.setAngle(dir > 0 ? a : 180 - a);
      g.setPower(p);
      const path = g.aimGuide(9000);
      if (!path.length) continue;
      const e = path[path.length - 1];
      out.push({ a: me.angle, p: me.power, d: Math.abs(e.x - foe.x) + Math.abs(e.y - foe.y) * 0.35 });
    }
  }
  out.sort((x, y) => x.d - y.d);
  // keep diverse: distinct angles
  const pick = [];
  for (const c of out) { if (pick.every(q => Math.abs(q.a - c.a) > 4)) pick.push(c); if (pick.length >= K) break; }
  return pick;
}

function play(biome, seed, weapon, a, p) {
  const g = fresh(biome, seed);
  const s = g.state;
  const t = s.tanks[0];
  t.weapon = weapon; t.angle = a; t.power = p;
  const evs = [];
  g.events.on(e => evs.push(e));
  if (!g.fire()) return null;
  let time = 0;
  while (time < 40 && !(s.phase === 'aiming' && s.activePlayer === 1) && s.phase !== 'matchOver') { g.update(1 / 60); time += 1 / 60; }
  const falls = evs.filter(e => e.type === 'damage' && e.weapon === 'fall').reduce((n, e) => n + e.amount, 0);
  return { scored: s.tanks[0].score, conceded: s.tanks[1].score, falls, time: +time.toFixed(1), dist: Math.round(Math.abs(s.tanks[1].x - s.tanks[0].x)) };
}

const agg = {};
for (const w of weapons) agg[w] = { best: [], first: [], conceded: [], falls: [] };
for (const biome of biomes) for (const seed of seeds) {
  const base = fresh(biome, seed);
  const dist = Math.round(Math.abs(base.state.tanks[1].x - base.state.tanks[0].x));
  for (const w of weapons) {
    const cands = candidates(fresh(biome, seed), w);
    let best = null, first = null;
    for (const c of cands) {
      const r = play(biome, seed, w, c.a, c.p);
      if (!r) continue;
      if (!first) first = r;
      if (!best || r.scored - r.conceded > best.scored - best.conceded) best = r;
    }
    agg[w].best.push(best ? best.scored - best.conceded : 0);
    agg[w].first.push(first ? first.scored - first.conceded : 0);
    agg[w].conceded.push(first ? first.conceded : 0);
    agg[w].falls.push(first ? first.falls : 0);
  }
  process.stderr.write(`${biome}/${seed} dist=${dist}\n`);
}
const avg = a => (a.reduce((x, y) => x + y, 0) / a.length).toFixed(1);
console.log('weapon       bestNet  firstNet  firstConceded  firstFalls   (n=' + agg[weapons[0]].best.length + ')');
for (const w of weapons) {
  const g = agg[w];
  console.log(`${w.padEnd(12)} ${avg(g.best).padStart(7)} ${avg(g.first).padStart(9)} ${avg(g.conceded).padStart(14)} ${avg(g.falls).padStart(11)}   best=[${g.best.join(',')}]`);
}
