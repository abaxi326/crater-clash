#!/usr/bin/env node
/** QA: after sunbeam / earthmaker on the rival, what happens when the victim fires back? */
import { flatScenario, runUntil } from '../src/sim/scenario.ts';
import { tankCenter } from '../src/core/geometry.ts';
const rec = g => { const out = []; g.events.on(e => out.push(e)); return out; };
const settle = g => runUntil(g, () => g.state.phase === 'aiming' && g.state.activePlayer === 1 || g.state.phase === 'matchOver', 20);
const settle0 = g => runUntil(g, () => g.state.phase === 'aiming' && g.state.activePlayer === 0 || g.state.phase === 'matchOver', 20);
for (const w of ['sunbeam', 'earthmaker']) for (const angle of [135, 120, 100, 90]) {
  const g = flatScenario({ x0: 400, x1: 1400 });
  const t1 = g.state.tanks[1];
  const c = tankCenter(t1);
  const t0 = g.state.tanks[0];
  // aim tank 0 straight down onto t1 by placing the shot: use real fire with spawn override
  g.state.tanks[0].weapon = w;
  g.fireActive();
  const p = g.state.projectiles[0]; p.x = c.x; p.y = c.y - 150; p.vx = 0; p.vy = 60;
  settle(g);
  const s1 = g.state.tanks.map(t => t.score);
  const evs = rec(g);
  t1.weapon = 'ember'; t1.angle = angle; t1.power = 70;
  g.fireActive();
  settle0(g);
  const ex = evs.filter(e => e.type === 'explosion').map(e => `${e.x.toFixed(0)},${e.y.toFixed(0)}`).join(' ');
  const dm = evs.filter(e => e.type === 'damage').map(e => `T${e.target}:${e.amount}`).join(' ');
  console.log(w, 'victim fires at', angle, '| after hit scores', s1, '| victim y', t1.y.toFixed(0), '| explosion', ex, '| dmg', dm, '| final', g.state.tanks.map(t => t.score));
}
