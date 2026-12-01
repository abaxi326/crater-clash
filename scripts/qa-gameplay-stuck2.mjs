import { Game } from '../src/sim/game.ts';
import { treadRest, treadSlope, supportMask, groundTilt, TREAD_OFFSETS } from '../src/sim/physics.ts';
const g = new Game();
g.newMatch({ players: [{ name: 'A', kind: 'cpu', difficulty: 'normal' }, { name: 'B', kind: 'cpu', difficulty: 'normal' }], biome: 'cinder', crates: true, seed: 1111, attract: false });
let t = 0;
while (!(g.state.turn === 9 && g.state.phaseTime > 3) && t < 400) { g.update(1 / 60); t += 1 / 60; }
const st = g.state, k = st.tanks[0], ter = st.terrain;
console.log('gravity', st.gravity);
for (let i = 0; i < 12; i++) {
  g.update(1 / 60);
  const s = treadSlope(k.tilt);
  console.log(i, 'y', k.y.toFixed(2), 'air', k.airborne, 'vy', k.vy.toFixed(1), 'tilt', k.tilt.toFixed(3), 'gt', groundTilt(ter, k.x, k.y).toFixed(3), 'rest', treadRest(ter, k.x, k.y, s).toFixed(2), 'mask', supportMask(ter, k.x, k.y, s));
}
// Column profile under the tank
const cols = TREAD_OFFSETS.map(o => [o.toFixed(1), ter.surfaceY(k.x + o, k.y - 40), ter.surfaceY(k.x + o, 0)]);
console.log('x', k.x, 'cols (offset, surface below y-40, top)', JSON.stringify(cols));
for (let dx = -60; dx <= 60; dx += 6) { let s = ''; for (let y = Math.floor(k.y) - 30; y < k.y + 10; y += 2) s += ter.isSolid(k.x + dx, y) ? '#' : '.'; console.log(String(dx).padStart(4), s); }
