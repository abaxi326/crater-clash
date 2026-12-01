/** Blink sweep on nebula/galaxy seeds: where does the tank end? */
import { spaceScenario, runUntil } from '../../src/sim/scenario.ts';
import { rockFooting, rockFootingScore, groundTilt, SUPPORT_OFFSETS } from '../../src/sim/physics.ts';
import type { GameEvent } from '../../src/core/events.ts';
let n = 0, bad = 0;
const biomes = (process.argv[2] ?? 'nebula').split(',') as any[];
for (const biome of biomes) for (let seed = 1; seed <= 20; seed++) for (let a = 20; a <= 70; a += 5) for (const pw of [35, 45, 55, 65]) {
  const g = spaceScenario({ seed, biome });
  const st = g.state;
  const t = st.tanks[0];
  let tp: Extract<GameEvent, { type: 'teleport' }> | null = null;
  g.events.on(e => { if (e.type === 'teleport') tp = e; });
  g.selectWeapon('blink'); g.setAngle(a); g.setPower(pw); g.fire();
  runUntil(g, () => st.phase !== 'flight', 25);
  if (!tp) continue;
  runUntil(g, () => false, 1);
  n++;
  const slope = Math.tan(t.tilt);
  let sup = 0;
  for (const o of SUPPORT_OFFSETS) for (let k = 0.5; k <= 3; k += 0.5) if (st.terrain.isSolid(t.x + o, t.y + o * slope + k)) { sup++; break; }
  const tilt = t.tilt * 57.3;
  if (sup < 9 || Math.abs(tilt) >= 20) { bad++; console.log(`${biome} s${seed} ${a}/${pw} -> (${t.x.toFixed(0)},${t.y.toFixed(0)}) tilt ${tilt.toFixed(1)} sup ${sup}/13 footing ${rockFooting(st.terrain, t.x, t.y)}`); }
}
console.log(`bad ${bad}/${n}`);
