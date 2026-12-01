import { flatScenario, runUntil } from '../src/sim/scenario.ts';
import { packRGBA } from '../src/core/color.ts';
const DIRT = packRGBA(122, 92, 60);
const g = flatScenario({ x0: 400, x1: 1400 });
for (let x = 1000; x < 1040; x++) for (let y = 300; y < 700; y++) g.state.terrain.setPixel(x, y, DIRT);
const evs = []; g.events.on(e => evs.push(e));
const p = g.spawnProjectile('ricochet', 0, 800, 450, 500, -100, 'ballistic', false); g.setPhase('flight');
let t = runUntil(g, () => g.state.projectiles.length === 0, 30);
console.log('t', t.toFixed(2), evs.filter(e => !['dirtFall'].includes(e.type)).map(e => `${e.type}${e.x !== undefined ? '@' + e.x.toFixed(0) + ',' + e.y.toFixed(0) : ''}`).join(' | '));
