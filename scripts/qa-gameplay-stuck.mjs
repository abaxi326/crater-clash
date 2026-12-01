import { Game } from '../src/sim/game.ts';
const [biome, seed, diff, maxT] = [process.argv[2], Number(process.argv[3]), process.argv[4], Number(process.argv[5] ?? 400)];
const g = new Game();
const evs = [];
g.events.on(e => { if (!['dirtFall', 'lava', 'lightning', 'mound', 'explosion', 'damage', 'drive'].includes(e.type)) console.log(g.state.turn, g.state.phase, e.type, JSON.stringify(e).slice(0, 160)); });
g.newMatch({ players: [{ name: 'A', kind: 'cpu', difficulty: diff }, { name: 'B', kind: 'cpu', difficulty: diff }], biome, crates: true, seed, attract: false });
let t = 0, last = '';
while (g.state.phase !== 'matchOver' && t < maxT) {
  g.update(1 / 60); t += 1 / 60;
}
const st = g.state, c = g.cpu;
console.log('END phase', st.phase, 'phaseTime', st.phaseTime.toFixed(1), 'active', st.activePlayer, 'cpuThinking', st.cpuThinking, 'cpu', JSON.stringify({ stage: c.stage, t: c.t, drove: c.drove, driveTarget: c.driveTarget, plan: c.plan }));
console.log('tanks', JSON.stringify(st.tanks.map(k => ({ x: k.x, y: k.y, air: k.airborne, vy: k.vy, fuel: k.fuel, moveDir: k.moveDir, weapon: k.weapon, shield: k.shield }))));
console.log('settling', st.terrain.settling, 'bedrockTop', st.terrain.bedrockTop, 'H', st.terrain.h);
