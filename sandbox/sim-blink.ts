// Dev probe: interspace Blink plans (seed, biome from argv).
import { spaceScenario, runUntil } from '../src/sim/scenario.ts';
import { planShot } from '../src/sim/ai.ts';
import { Rng } from '../src/core/rng.ts';
import type { WeaponId } from '../src/core/weapons.ts';
for (const [seed, biome] of [[5, 'nebula'], [2, 'galaxy'], [7, 'galaxy'], [3, 'nebula'], [11, 'galaxy']] as const) {
  const g = spaceScenario({ seed, biome });
  const t = g.state.tanks[0];
  for (const id of Object.keys(t.ammo) as WeaponId[]) t.ammo[id] = id === 'blink' ? 1 : 0;
  const plan = planShot(g.state, 0, 'hard', new Rng(seed));
  let res = 'none';
  g.events.on(e => { if (e.type === 'teleport') res = `tp ${Math.round(e.toX)}`; if (e.type === 'fizzle') res = 'fizzle'; if (e.type === 'outOfBounds') res = 'oob'; });
  g.selectWeapon('blink'); g.setAngle(plan.angle); g.setPower(plan.power); g.fire();
  runUntil(g, () => g.state.phase !== 'flight', 25);
  console.log(biome, seed, 'me', Math.round(t.x), 'foe', Math.round(g.state.tanks[1].x), JSON.stringify(plan), res);
}
