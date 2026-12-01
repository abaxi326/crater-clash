/** Bank-shot rate for Skipstone/Ricochet/Ember on flat classic and Verdant seed 1 (wind 0). */
import { Game } from '../../src/sim/game.ts';
import { flatScenario, runUntil } from '../../src/sim/scenario.ts';
import type { WeaponId } from '../../src/core/weapons.ts';
function verdant(): Game {
  const g = new Game();
  g.newMatch({ players: [{ name: 'A', kind: 'human', difficulty: 'normal' }, { name: 'B', kind: 'human', difficulty: 'normal' }], mode: 'classic', biome: 'verdant', crates: false, seed: 1, attract: false });
  runUntil(g, () => g.state.phase === 'aiming', 12);
  return g;
}
for (const [name, make] of [['flat', () => flatScenario({ ground: 760, x0: 300, x1: 1500 })], ['verdant', verdant]] as const) {
  for (const w of ['skipper', 'ricochet', 'ember'] as WeaponId[]) {
    let scoring = 0, bank = 0;
    for (let a = 25; a <= 75; a += 5) for (let p = 40; p <= 100; p += 4) {
      const g = make();
      g.state.wind = 0;
      let hit = false, b = false;
      g.events.on(e => { if (e.type === 'damage' && e.target === 1 && e.by === 0 && e.amount > 0) hit = true; if (e.type === 'skillShot' && e.kinds.includes('bankShot')) b = true; });
      g.selectWeapon(w); g.setAngle(a); g.setPower(p); g.fire();
      runUntil(g, () => g.state.phase === 'turnEnd' || g.state.phase === 'matchOver', 30);
      if (hit) { scoring++; if (b) bank++; }
    }
    console.log(name, w, `${bank}/${scoring} (${(100 * bank / Math.max(1, scoring)).toFixed(0)}%)`);
  }
}
