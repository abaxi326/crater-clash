import { Game } from '../src/sim/game.ts';
import { supportMask, treadSlope } from '../src/sim/physics.ts';
const g = new Game();
let n = 0;
g.events.on(e => { if (e.type === 'tankLanded' && !e.intro && e.fallDistance < 8) n++; });
g.newMatch({ players: [{ name: 'A', kind: 'cpu', difficulty: 'normal' }, { name: 'B', kind: 'cpu', difficulty: 'normal' }], biome: 'lunar', crates: true, seed: 5148, attract: false });
let t = 0;
while (!(g.state.turn === 12 && g.state.phaseTime > 0.5)) { g.update(1 / 60); t += 1 / 60; }
const st = g.state, k = st.tanks[0], ter = st.terrain;
console.log('small landings so far', n);
for (let i = 0; i < 14; i++) { g.update(1 / 60); console.log(i, 'x', k.x.toFixed(2), 'y', k.y.toFixed(2), 'air', k.airborne, 'tilt', k.tilt.toFixed(3), 'mask', supportMask(ter, k.x, k.y, treadSlope(k.tilt))); }
for (let dx = -48; dx <= 48; dx += 6) { let s = ''; for (let y = Math.floor(k.y) - 20; y < k.y + 20; y += 2) s += ter.isSolid(k.x + dx, y) ? '#' : '.'; console.log(String(dx).padStart(4), s); }
