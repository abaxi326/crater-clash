import { planShot, planStats } from '../../src/sim/ai.ts';
import { flatScenario, spaceScenario } from '../../src/sim/scenario.ts';
import { Rng } from '../../src/core/rng.ts';
const g = flatScenario({ x0: 300, x1: 1600, wind: 4 });
for (let x = 500; x < 1500; x += 140) g.state.terrain.fillCircle(x, 700, 60 + (x % 3) * 20, () => 0xff3c5a7a);
for (let i = 0; i < 6; i++) { planShot(g.state, 0, (['easy', 'normal', 'hard'] as const)[i % 3], new Rng(i)); console.log('classic', planStats.traces, planStats.steps); }
for (const [seed, biome] of [[3, 'nebula'], [5, 'galaxy']] as const) {
  const s = spaceScenario({ seed, biome });
  for (let i = 0; i < 3; i++) { const t0 = performance.now(); planShot(s.state, 0, (['easy', 'normal', 'hard'] as const)[i % 3], new Rng(i)); console.log(biome, planStats.traces, planStats.steps, (performance.now() - t0).toFixed(0) + 'ms'); }
}
