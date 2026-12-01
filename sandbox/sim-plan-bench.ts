// Dev probe: CPU planning cost (warm), classic and Gravity Well, full arsenal.
import { flatScenario, spaceScenario } from '../src/sim/scenario.ts';
import { planShot, planStats } from '../src/sim/ai.ts';
import { Rng } from '../src/core/rng.ts';
const only = process.argv[2];
for (const mode of ['classic', 'gravity'] as const) {
  const games = Array.from({ length: 6 }, (_, i) => mode === 'classic'
    ? flatScenario({ x0: 380 + i * 30, x1: 1300 + i * 25, seed: i + 3 })
    : spaceScenario({ seed: i + 3 }));
  const NEW = ['meteor', 'domino', 'hydra', 'acid', 'rampart', 'caldera', 'sinkhole'];
  if (only === 'old') for (const g of games) for (const t of g.state.tanks) for (const id of NEW) t.ammo[id as never] = 0;
  for (const g of games) if (only && only !== 'old') for (const id of Object.keys(g.state.tanks[0].ammo)) g.state.tanks[0].ammo[id as never] = id === only ? 1 : 0;
  for (let w = 0; w < 2; w++) for (const g of games) planShot(g.state, 0, 'hard', new Rng(1));
  let ms = 0, worst = 0, tr = 0, steps = 0;
  const picks: string[] = [];
  for (let k = 0; k < 3; k++) for (const g of games) {
    const t0 = performance.now();
    const p = planShot(g.state, 0, 'hard', new Rng(k * 7 + 1));
    const d = performance.now() - t0;
    ms += d; worst = Math.max(worst, d); tr += planStats.traces; steps += planStats.steps;
    picks.push(p.weapon);
  }
  console.log(mode, 'avg', (ms / 18).toFixed(1), 'ms worst', worst.toFixed(1), 'traces', (tr / 18).toFixed(0), 'steps', (steps / 18).toFixed(0), picks.join(','));
}
