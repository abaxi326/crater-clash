import { Game } from '../src/sim/game.ts';
import { shotsLeft } from '../src/core/rules.ts';
const g = new Game();
const evs = [];
g.events.on(e => evs.push({ ...e, ph: g.state.phase, turn: g.state.turn }));
const biome = process.argv[2] ?? 'verdant', seed = Number(process.argv[3] ?? 1000), diff = process.argv[4] ?? 'hard';
g.newMatch({ players: [{ name: 'A', kind: 'cpu', difficulty: diff }, { name: 'B', kind: 'cpu', difficulty: diff }], biome, crates: true, seed, attract: false });
let t = 0;
while (g.state.phase !== 'matchOver' && t < 2400) { g.update(1 / 60); t += 1 / 60; }
for (const e of evs) {
  if (['fire', 'turnSkip', 'crate', 'lastShot', 'matchOver', 'turnStart', 'utility'].includes(e.type) || (e.type === 'damage'))
    console.log(e.turn, e.ph, e.type, e.player ?? e.target ?? '', e.weapon ?? '', e.phase ?? '', e.amount ?? '', e.by ?? '', e.shotsLeft ? e.shotsLeft.join(',') : '', e.scores ?? '');
}
console.log('ammo', JSON.stringify(g.state.tanks.map(t => t.ammo)));
