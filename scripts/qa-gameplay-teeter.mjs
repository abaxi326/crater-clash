import { Game } from '../src/sim/game.ts';
const [biome, seed, diff, turn] = [process.argv[2], Number(process.argv[3]), process.argv[4], Number(process.argv[5])];
const g = new Game();
g.events.on(e => {
  const st = g.state;
  if (st.turn < turn - 1 || st.turn > turn) return;
  if (['turnStart', 'turnEnd', 'tankLanded', 'fire', 'explosion', 'damage', 'weaponSelect'].includes(e.type))
    console.log(st.turn, st.phase, st.phaseTime.toFixed(2), e.type, JSON.stringify(e).slice(0, 150), 'tanks', st.tanks.map(t => `${t.x.toFixed(0)},${t.y.toFixed(0)}${t.airborne ? 'A' : ''}`).join(' '));
});
g.newMatch({ players: [{ name: 'A', kind: 'cpu', difficulty: diff }, { name: 'B', kind: 'cpu', difficulty: diff }], biome, crates: true, seed, attract: false });
let t = 0, planned = false;
while (g.state.turn <= turn && g.state.phase !== 'matchOver' && t < 600) {
  g.update(1 / 60); t += 1 / 60;
  const st = g.state;
  if (st.turn === turn && st.phase === 'aiming' && !planned && g.cpu.plan && g.cpu.stage >= 2) { planned = true; console.log('PLAN at', st.phaseTime.toFixed(2), JSON.stringify(g.cpu.plan), 'tank', st.tanks[st.activePlayer].x.toFixed(0), st.tanks[st.activePlayer].y.toFixed(0)); }
}
