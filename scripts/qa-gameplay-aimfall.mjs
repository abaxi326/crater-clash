import { Game } from '../src/sim/game.ts';
const diff = process.argv[2] ?? 'normal';
for (let gi = 0; gi < 6; gi++) {
  const biome = ['verdant', 'dunes', 'frost', 'cinder', 'lunar', 'verdant'][gi], seed = 5000 + gi * 37;
  const g = new Game();
  let lastEv = '';
  g.events.on(e => {
    const st = g.state;
    if (e.type === 'tankLanded' && st.phase === 'aiming' && e.fallDistance > 3) {
      const t = st.tanks[e.player];
      console.log(biome, seed, 'turn', st.turn, 'active', st.activePlayer, 'faller', e.player, 'aimingT', st.phaseTime.toFixed(2), 'fall', e.fallDistance.toFixed(0), 'dmg', e.damage, 'fuel', t.fuel, 'prev', lastEv);
    }
    if (e.type === 'turnStart' || e.type === 'fire') lastEv = e.type + (e.weapon ? ':' + e.weapon : '');
  });
  g.newMatch({ players: [{ name: 'A', kind: 'cpu', difficulty: diff }, { name: 'B', kind: 'cpu', difficulty: diff }], biome, crates: true, seed, attract: false });
  let t = 0;
  while (g.state.phase !== 'matchOver' && t < 600) { g.update(1 / 60); t += 1 / 60; }
}
