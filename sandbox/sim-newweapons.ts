// Dev probe: the CPU fires each new weapon from various ranges (live sim): self-damage and points scored.
import { flatScenario, runUntil, spaceScenario } from '../src/sim/scenario.ts';
import { ALL_WEAPON_IDS, type WeaponId } from '../src/core/weapons.ts';
const ids = (process.argv[2]?.split(',') ?? ['meteor', 'domino', 'hydra', 'acid', 'caldera', 'sinkhole', 'rampart']) as WeaponId[];
const mode = process.argv[3] ?? 'classic';
for (const id of ids) {
  const out: string[] = [];
  let self = 0, pts = 0;
  for (let i = 0; i < 8; i++) {
    const g = mode === 'classic'
      ? flatScenario({ kinds: ['cpu', 'human'], difficulty: 'hard', x0: 300 + i * 40, x1: 300 + i * 40 + [180, 260, 400, 600, 800, 1000, 1200, 1400][i], seed: 5 + i })
      : spaceScenario({ kinds: ['cpu', 'human'], difficulty: 'hard', seed: 5 + i });
    const st = g.state;
    for (const w of ALL_WEAPON_IDS) st.tanks[0].ammo[w] = w === id ? 1 : 0;
    runUntil(g, () => st.activePlayer === 1 && st.phase === 'aiming', 40);
    self += st.tanks[0].damageTaken;
    pts += st.tanks[0].score;
    out.push(`${Math.round(Math.abs(st.tanks[1].x - st.tanks[0].x))}:${st.tanks[0].score}/${st.tanks[0].damageTaken}`);
  }
  console.log(id.padEnd(9), 'pts', pts, 'self', self, out.join(' '));
}
