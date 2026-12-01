// Dev probe: list own goals (self-hits / self-caused falls) in CPU-vs-CPU games with context.
import { Game } from '../src/sim/game.ts';
import type { ArsenalSize, GameMode } from '../src/core/types.ts';
const mode = (process.argv[2] ?? 'classic') as GameMode;
const arsenal = (process.argv[3] === 'all' ? 'all' : Number(process.argv[3] ?? 15)) as ArsenalSize;
const games = Number(process.argv[4] ?? 12);
const only = process.argv[5];
for (let seed = 1; seed <= games; seed++) {
  const g = new Game();
  let shooter = -1, weapon = '', fireX = 0, firstBlast = '';
  g.events.on(e => {
    if (e.type === 'fire') { shooter = e.player; weapon = e.weapon; fireX = Math.round(g.state.tanks[e.player].x); firstBlast = ''; }
    if (e.type === 'explosion' && !firstBlast) firstBlast = `${Math.round(e.x)},${Math.round(e.y)}`;
    if (e.type === 'damage' && e.target === shooter && (e.by === shooter || e.by === null) && (!only || weapon === only)) {
      const foe = g.state.tanks[1 - shooter];
      console.log(`seed ${seed} ${g.state.biome}/${g.state.layout} turn ${g.state.turn} ${weapon} ${e.weapon} -${e.amount} me@${fireX} foe@${Math.round(foe.x)} impact ${firstBlast} angle ${g.state.tanks[shooter].angle} power ${g.state.tanks[shooter].power}`);
    }
  });
  const diffs = ['easy', 'normal', 'hard'] as const;
  g.newMatch({
    players: [{ name: 'a', kind: 'cpu', difficulty: diffs[seed % 3] }, { name: 'b', kind: 'cpu', difficulty: diffs[(seed + 1) % 3] }],
    mode, biome: 'random', crates: mode === 'classic', seed: seed * 101, attract: false, arsenal,
  });
  let t = 0;
  while (t < 1500 && g.state.phase !== 'matchOver') { g.update(1 / 30); t += 1 / 30; }
}
