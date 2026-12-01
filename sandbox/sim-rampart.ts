// Dev probe: where does the CPU raise its Rampart? Prints the wall's x relative to the CPU tank.
import { flatScenario, runUntil, spaceScenario } from '../src/sim/scenario.ts';
import { ALL_WEAPON_IDS } from '../src/core/weapons.ts';
for (const mode of ['classic', 'gravity']) {
  const out: string[] = [];
  for (let i = 0; i < 6; i++) {
    const g = mode === 'classic' ? flatScenario({ kinds: ['cpu', 'human'], difficulty: ['easy', 'normal', 'hard'][i % 3] as never, x0: 300 + i * 50, x1: 1500 - i * 60, seed: i + 1 })
      : spaceScenario({ kinds: ['cpu', 'human'], difficulty: 'hard', seed: i + 1 });
    const st = g.state;
    for (const w of ALL_WEAPON_IDS) st.tanks[0].ammo[w] = w === 'rampart' ? 1 : 0;
    let wall = 'none';
    g.events.on(e => { if (e.type === 'wall' && e.phase === 'rise') wall = `${Math.round(e.x - st.tanks[0].x)}`; if (e.type === 'outOfBounds' || e.type === 'fizzle') wall = 'gone'; });
    runUntil(g, () => st.activePlayer === 1 && st.phase === 'aiming', 40);
    out.push(`${wall}${st.tanks[0].damageTaken ? '!' : ''}`);
  }
  console.log(mode, out.join(' '));
}
