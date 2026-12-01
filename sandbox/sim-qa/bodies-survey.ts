import { Game } from '../../src/sim/game.ts';
import { WORLD_H } from '../../src/core/constants.ts';
const g = new Game();
for (const biome of ['nebula', 'galaxy'] as const) {
  let bh = 0, low = 0, high = 0; const counts = [0, 0, 0, 0, 0, 0];
  for (let seed = 1; seed <= 200; seed++) {
    g.newMatch({ players: [{ name: 'A', kind: 'human', difficulty: 'normal' }, { name: 'B', kind: 'human', difficulty: 'normal' }], mode: 'gravity', biome, crates: false, seed, attract: false });
    const b = g.state.bodies;
    counts[b.length]++;
    const n = b.filter(x => x.kind === 'blackHole').length;
    if (n) bh++;
    if (b.some(x => x.y + x.radius * (x.kind === 'blackHole' ? 2.7 : 1) > WORLD_H * 0.88 + 0.5)) low++;
    if (b.some(x => x.y - x.radius * (x.kind === 'blackHole' ? 2.7 : 1) < WORLD_H * 0.08 - 0.5)) high++;
  }
  console.log(biome, 'black hole games', bh, '/200; body counts', counts.join(','), '; below 0.88H', low, '; above 0.08H', high);
}
