/** Drive tank 0 to both edges of its asteroid on many seeds; report tilt and support. */
import { spaceScenario, runUntil } from '../../src/sim/scenario.ts';
import { SUPPORT_OFFSETS, groundTilt } from '../../src/sim/physics.ts';
import type { BiomeId } from '../../src/core/biomes.ts';

let bad = 0, n = 0;
const tilts: number[] = [];
for (const biome of ['nebula', 'galaxy'] as BiomeId[]) {
  for (let seed = 1; seed <= 15; seed++) {
    for (const dir of [-1, 1] as const) {
      for (const who of [0, 1] as const) {
        const g = spaceScenario({ seed, biome });
        const st = g.state;
        if (who === 1) { (g as any).beginTurn(1); }
        const t = st.tanks[who];
        t.fuel = 5000;
        const x0 = t.x;
        g.setMove(dir);
        runUntil(g, () => false, 8);
        g.setMove(0);
        runUntil(g, () => false, 1);
        const tilt = (t.tilt * 180) / Math.PI;
        const slope = Math.tan(t.tilt);
        let sup = 0;
        for (const o of SUPPORT_OFFSETS) {
          for (let k = 0.5; k <= 3; k += 0.5) if (st.terrain.isSolid(t.x + o, t.y + o * slope + k)) { sup++; break; }
        }
        n++;
        tilts.push(Math.abs(tilt));
        const isBad = Math.abs(tilt) >= 20 || sup < 9;
        if (isBad) bad++;
        if (isBad || process.argv[2] === 'v') console.log(`${biome} s${seed} p${who} dir${dir} x ${x0.toFixed(0)}->${t.x.toFixed(0)} tilt ${tilt.toFixed(1)} support ${sup}/13 gt ${(groundTilt(st.terrain, t.x, t.y) * 180 / Math.PI).toFixed(1)}`);
      }
    }
  }
}
tilts.sort((a, b) => a - b);
console.log(`bad ${bad}/${n}; |tilt| p50 ${tilts[n >> 1].toFixed(1)} max ${tilts[n - 1].toFixed(1)}`);
