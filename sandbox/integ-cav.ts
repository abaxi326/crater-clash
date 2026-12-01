import { Game } from '../src/sim/game.ts';
const g = new Game();
g.newMatch({ players: [{ name: 'a', kind: 'human', difficulty: 'normal' }, { name: 'b', kind: 'cpu', difficulty: 'normal' }], mode: 'classic', biome: 'verdant', crates: true, seed: 4, attract: false, arsenal: 15, terrain: 'caverns' } as any);
const st = g.state; const t = st.terrain as any;
console.log(st.layout, st.seed, Object.keys(t));
const W = t.w, H = t.h; console.log(W, H, st.tanks.map(k => [k.x|0, k.y|0]));
const solid = (x: number, y: number) => t.isSolid ? t.isSolid(x, y) : t.px[y * W + x] !== 0;
for (let x = 0; x < 1920; x += 60) {
  const runs: string[] = []; let inS = false, s0 = 0;
  for (let y = 0; y < H; y++) { const s = solid(x, y); if (s && !inS) { inS = true; s0 = y; } if (!s && inS) { inS = false; runs.push(`${s0}-${y}`); } }
  if (inS) runs.push(`${s0}-${H}`);
  console.log(x, runs.join(' '));
}
