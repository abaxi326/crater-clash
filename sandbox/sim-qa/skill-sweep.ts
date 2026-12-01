/** Sweep of Ember aims on interspace battlefields: skill-shot rates among hitting aims. Usage: node sandbox/sim-qa/skill-sweep.ts [step] [seeds] */
import { spaceScenario } from '../../src/sim/scenario.ts';
import { MAX_SUBSTEP, PROJECTILE_MAX_AGE_GRAVITY, TANK_HIT_RADIUS } from '../../src/core/constants.ts';
import { muzzlePoint, muzzleVelocity, tankCenter } from '../../src/core/geometry.ts';
import { WEAPONS } from '../../src/core/weapons.ts';
import { CONTACT_TANK, CONTACT_TERRAIN, FlightSkill, TankTargets, makeTraceResult, skillBonus, traceBallistic, bitCount } from '../../src/sim/physics.ts';
import type { SkillKind } from '../../src/core/types.ts';

const step = Number(process.argv[2] ?? 2);
const seeds = Number(process.argv[3] ?? 10);
let aims = 0, hits = 0, sling = 0, orbit = 0, eh = 0, longS = 0, bonusSum = 0;
const orbits: number[] = [];
const kinds: SkillKind[] = [];
const w = WEAPONS.ember;
for (const biome of ['nebula', 'galaxy'] as const) {
  for (let seed = 1; seed <= seeds; seed++) {
    const g = spaceScenario({ seed, biome });
    const st = g.state;
    const t = st.tanks[0];
    const targets = new TankTargets();
    targets.refresh(st.tanks);
    const foe = tankCenter(st.tanks[1]);
    const r = makeTraceResult();
    for (let a = 2; a <= 178; a += step) {
      for (let p = 20; p <= 100; p += step) {
        aims++;
        const sk = new FlightSkill();
        const m = muzzlePoint({ x: t.x, y: t.y, tilt: t.tilt, angle: a });
        const v = muzzleVelocity(a, p);
        traceBallistic(st.terrain, targets, 0, m.x, m.y, v.x, v.y, 0, st.gravity * w.gravityScale, PROJECTILE_MAX_AGE_GRAVITY,
          r, MAX_SUBSTEP, 1, undefined, st.bodies, w.bodyPull, sk);
        const hit = (r.kind === CONTACT_TANK && r.tank === 1) ||
          (r.kind === CONTACT_TERRAIN && Math.hypot(r.x - foe.x, r.y - foe.y) < w.radius + TANK_HIT_RADIUS);
        if (!hit) continue;
        hits++;
        const b = skillBonus({ sling: sk.sling, orbit: sk.orbit, bh: sk.bh, path: sk.path, bounced: false }, kinds);
        bonusSum += b;
        if (bitCount(sk.sling)) sling++;
        if (kinds.includes('orbit')) orbit++;
        if (kinds.includes('eventHorizon')) eh++;
        if (kinds.includes('longShot')) longS++;
        orbits.push(sk.orbit * 180 / Math.PI);
      }
    }
  }
}
orbits.sort((x, y) => x - y);
const q = (f: number) => orbits[Math.floor(f * (orbits.length - 1))]?.toFixed(1);
const pc = (n: number) => (100 * n / hits).toFixed(1) + '%';
console.log(`aims ${aims} hits ${hits} sling ${pc(sling)} orbit ${pc(orbit)} eventHorizon ${pc(eh)} longShot ${pc(longS)} meanBonus ${(bonusSum / hits).toFixed(3)}`);
console.log(`heading turn within 3R: p50 ${q(0.5)} p90 ${q(0.9)} p98 ${q(0.98)} p99 ${q(0.99)} max ${q(1)}`);
for (const deg of [55, 60, 65, 70]) console.log(`  orbit >= ${deg}: ${pc(orbits.filter(o => o >= deg).length)}`);
