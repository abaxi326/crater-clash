/**
 * Score-mode soak: CPU vs CPU full games (node --experimental-strip-types sandbox/sim/soak.ts).
 * Reports results, points per game, own-goal points (self-hits and falls that fed the rival),
 * shield-denied points, phase-time maxima and when each weapon tends to be fired.
 */
import { Game } from '../../src/sim/game.ts';
import { WEAPON_ORDER } from '../../src/core/weapons.ts';

const maxBy: Record<string, number> = {};
const firedAt: Record<string, number[]> = {};
let games = 0, draws = 0, turns = 0, skips = 0, points = 0, selfHits = 0, falls = 0, denied = 0, simT = 0, unfinished = 0;
const t0 = performance.now();
const diffs = ['easy', 'normal', 'hard'] as const;
for (let seed = 1; seed <= 12; seed++) {
  const g = new Game();
  let shot = 0;
  g.events.on(e => {
    if (e.type === 'turnStart') turns++;
    if (e.type === 'turnSkip') skips++;
    if (e.type === 'fire') (firedAt[e.weapon] ??= []).push(Math.floor(shot++ / 2) + 1);
    if (e.type === 'damage') {
      points += e.amount;
      denied += e.absorbed;
      if (e.weapon === 'fall') falls += e.amount;
      else if (e.by === e.target) selfHits += e.amount;
    }
    if (e.type === 'matchOver') { games++; if (e.winner === null) draws++; console.log('seed', seed, g.state.biome, 'scores', e.scores.join(' : '), 'winner', e.winner); }
  });
  g.newMatch({
    players: [{ name: 'a', kind: 'cpu', difficulty: diffs[seed % 3] }, { name: 'b', kind: 'cpu', difficulty: diffs[(seed + 1) % 3] }],
    biome: 'random', crates: true, seed: seed * 101, attract: false,
  });
  let t = 0;
  while (g.state.phase !== 'matchOver' && t < 900) {
    g.update(1 / 60); t += 1 / 60;
    const st = g.state;
    maxBy[st.phase] = Math.max(maxBy[st.phase] ?? 0, st.phaseTime);
  }
  if (g.state.phase !== 'matchOver') unfinished++;
  simT += t;
}
console.log({ games, unfinished, draws, turns, skips, avgPoints: (points / Math.max(1, games)).toFixed(0), selfHits, falls, denied,
  simMin: (simT / 60).toFixed(1), realS: ((performance.now() - t0) / 1000).toFixed(1) });
console.log('phase max s', maxBy);
console.log('average turn each weapon is fired (1 = first, 17 = last):');
for (const id of WEAPON_ORDER) {
  const a = firedAt[id] ?? [];
  console.log(' ', id.padEnd(12), a.length ? (a.reduce((n, v) => n + v, 0) / a.length).toFixed(1) : '-', `(${a.length})`);
}
