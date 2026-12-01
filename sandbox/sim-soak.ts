/**
 * CPU-vs-CPU soak with dealt arsenals: node --experimental-strip-types sandbox/sim-soak.ts [classic|gravity] [10|15|all] [games]
 * Reports own goals per weapon of the shot in flight (self-hits, and falls the shooter caused to itself),
 * points per weapon and the average turn each is fired.
 */
import { Game } from '../src/sim/game.ts';
import type { ArsenalSize, GameMode } from '../src/core/types.ts';
const mode = (process.argv[2] ?? 'classic') as GameMode;
const arsenal = (process.argv[3] === 'all' ? 'all' : Number(process.argv[3] ?? 15)) as ArsenalSize;
const games = Number(process.argv[4] ?? 10);
const own: Record<string, number> = {}, pts: Record<string, number> = {}, fired: Record<string, number> = {};
let unfinished = 0, total = 0;
const t0 = performance.now();
for (let seed = 1; seed <= games; seed++) {
  const g = new Game();
  let shooter = -1, weapon = '';
  g.events.on(e => {
    if (e.type === 'fire') { shooter = e.player; weapon = e.weapon; fired[weapon] = (fired[weapon] ?? 0) + 1; }
    if (e.type === 'damage') {
      total += e.amount;
      if (e.target === shooter && (e.by === shooter || e.by === null)) own[`${weapon}${e.weapon === 'fall' ? '(fall)' : ''}`] = (own[`${weapon}${e.weapon === 'fall' ? '(fall)' : ''}`] ?? 0) + e.amount;
      else if (e.target !== shooter) pts[weapon] = (pts[weapon] ?? 0) + e.amount;
    }
  });
  const diffs = ['easy', 'normal', 'hard'] as const;
  g.newMatch({
    players: [{ name: 'a', kind: 'cpu', difficulty: diffs[seed % 3] }, { name: 'b', kind: 'cpu', difficulty: diffs[(seed + 1) % 3] }],
    mode, biome: 'random', crates: mode === 'classic', seed: seed * 101, attract: false, arsenal,
  });
  let t = 0;
  while (t < 1500 && g.state.phase !== 'matchOver') { g.update(1 / 30); t += 1 / 30; }
  if (g.state.phase !== 'matchOver') unfinished++;
}
console.log({ mode, arsenal, games, unfinished, avgPoints: (total / games).toFixed(0), realS: ((performance.now() - t0) / 1000).toFixed(1) });
console.log('own goals by shot weapon:', own);
const rows = Object.keys(fired).sort((a, b) => (pts[b] ?? 0) / fired[b] - (pts[a] ?? 0) / fired[a]);
console.log(rows.map(id => `${id} ${((pts[id] ?? 0) / fired[id]).toFixed(1)}`).join(' | '));
