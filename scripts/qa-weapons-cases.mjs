#!/usr/bin/env node
/**
 * QA (weapons lens): headless special-case experiments on controlled battlefields.
 *   node --no-warnings scripts/qa-weapons-cases.mjs [caseName...]
 */
import { flatScenario, placeTank, runUntil } from '../src/sim/scenario.ts';
import { tankCenter } from '../src/core/geometry.ts';
import { packRGBA } from '../src/core/color.ts';
import { TANK_HALF_WIDTH, TANK_HULL_HEIGHT, TANK_HIT_RADIUS } from '../src/core/constants.ts';

const DIRT = packRGBA(122, 92, 60);
const I = g => g;
const rec = g => { const out = []; g.events.on(e => out.push(e)); return out; };
const launch = (g, w, x, y, vx, vy, owner = 0, mode) => {
  const p = g.spawnProjectile(w, owner, x, y, vx, vy, mode ?? (w === 'sunbeam' || w === 'blink' ? 'beacon' : 'ballistic'), false);
  g.setPhase('flight');
  return p;
};
const done = g => () => g.state.phase !== 'flight' && g.state.phase !== 'settle';
const run = (g, s = 30) => runUntil(g, () => g.state.projectiles.length === 0 && g.state.hazards.length === 0 && g.state.phase !== 'flight', s);
const settle = (g, s = 12) => runUntil(g, () => g.state.phase === 'aiming' || g.state.phase === 'turnEnd' || g.state.phase === 'matchOver', s);
const sc = g => g.state.tanks.map(t => t.score);
const dmg = evs => evs.filter(e => e.type === 'damage').map(e => `${e.weapon}${e.direct ? '!' : ''}->T${e.target}:${e.amount}${e.absorbed ? `(abs${e.absorbed})` : ''}`).join(' ');
const box = (g, x0, x1, y0, y1) => { for (let x = x0; x < x1; x++) for (let y = y0; y < y1; y++) g.state.terrain.setPixel(x, y, DIRT); g.state.terrain.markAllDirty(); };
const solidAbove = (g, x, y0, y1) => { let n = 0; for (let y = y0; y < y1; y++) if (g.state.terrain.isSolid(x, y)) n++; return n; };
const T = (g, i) => { const t = g.state.tanks[i]; return `T${i}@(${t.x.toFixed(0)},${t.y.toFixed(0)})`; };

const cases = {
  sunbeamDirect() {
    const g = flatScenario({ x0: 400, x1: 1400 }); const evs = rec(g);
    launch(g, 'sunbeam', 1400, 600, 0, 50); run(g); settle(g);
    return { scores: sc(g), dmg: dmg(evs), tank1: T(g, 1) };
  },
  sunbeamOffset() {
    const out = {};
    for (const off of [20, 40, 55, 62]) {
      const g = flatScenario({ x0: 400, x1: 1400 }); const evs = rec(g);
      launch(g, 'sunbeam', 1400 + off, 600, 0, 50); run(g); settle(g);
      out[off] = `${sc(g)} | ${dmg(evs)} | ${T(g, 1)}`;
    }
    return out;
  },
  sunbeamOnHill() {
    const g = flatScenario({ x0: 400, x1: 1400 });
    box(g, 1300, 1500, 560, 700); placeTank(g, 1, 1400); const evs = rec(g);
    launch(g, 'sunbeam', 1400, 400, 0, 50); run(g); settle(g);
    return { scores: sc(g), dmg: dmg(evs), tank1: T(g, 1) };
  },
  singularityNext() {
    const out = {};
    for (const off of [0, 40, 80, 140]) {
      const g = flatScenario({ x0: 400, x1: 1400 }); const evs = rec(g);
      launch(g, 'singularity', 1400 + off, 600, 0, 60); run(g); settle(g);
      out[off] = `${sc(g)} | ${dmg(evs)} | ${T(g, 1)}`;
    }
    return out;
  },
  teslaBoth() {
    const g = flatScenario({ x0: 800, x1: 1100 }); const evs = rec(g);
    launch(g, 'tesla', 950, 600, 0, 60); run(g); settle(g);
    return { scores: sc(g), dmg: dmg(evs) };
  },
  teslaDirect() {
    const g = flatScenario({ x0: 400, x1: 1400 }); const evs = rec(g);
    const c = tankCenter(g.state.tanks[1]);
    launch(g, 'tesla', c.x, c.y - 200, 0, 60); run(g); settle(g);
    return { scores: sc(g), dmg: dmg(evs), lightning: evs.filter(e => e.type === 'lightning' && e.target !== null).length };
  },
  earthmakerOnTank() {
    const g = flatScenario({ x0: 400, x1: 1400 }); const evs = rec(g);
    const c = tankCenter(g.state.tanks[1]);
    launch(g, 'earthmaker', c.x, c.y - 200, 0, 60); run(g); settle(g);
    const t = g.state.tanks[1];
    return { scores: sc(g), dmg: dmg(evs), tank1: T(g, 1), solidAboveTankCentre: solidAbove(g, Math.round(t.x), 0, Math.round(t.y - TANK_HULL_HEIGHT - 2)),
      solidAt60pxSide: solidAbove(g, Math.round(t.x + 60), 0, 700), wallHeightBeside: solidAbove(g, Math.round(t.x + TANK_HALF_WIDTH + 6), 0, 700) };
  },
  faultlineDirectAndNear() {
    const out = {};
    for (const off of [0, 30, 60, 120]) {
      const g = flatScenario({ x0: 400, x1: 1400 }); const evs = rec(g);
      launch(g, 'faultline', 1400 + off, 600, 0, 60); run(g); settle(g);
      out[off] = `${sc(g)} | ${dmg(evs)}`;
    }
    return out;
  },
  faultlineBumps() {
    const g = flatScenario({ x0: 400, x1: 1400 });
    // bumps between impact (1100) and tank (1400): spikes
    box(g, 1150, 1170, 620, 700); box(g, 1230, 1250, 600, 700);
    const evs = rec(g);
    launch(g, 'faultline', 1160, 400, 0, 60); run(g); settle(g);
    return { scores: sc(g), quakes: evs.filter(e => e.type === 'quake').map(e => `${e.x.toFixed(0)},${e.y.toFixed(0)}`).join(' '), dmg: dmg(evs) };
  },
  fireworksDirect() {
    const g = flatScenario({ x0: 400, x1: 1400 }); const evs = rec(g);
    const c = tankCenter(g.state.tanks[1]);
    launch(g, 'fireworks', c.x, c.y - 200, 0, 60); run(g); settle(g);
    return { scores: sc(g), dmg: dmg(evs), starBlasts: evs.filter(e => e.type === 'explosion' && !e.primary).map(e => `${e.x.toFixed(0)},${e.y.toFixed(0)}`).join(' ') };
  },
  starfallDirect() {
    const g = flatScenario({ x0: 400, x1: 1400 }); const evs = rec(g);
    // apex right above the target at 300 px height
    launch(g, 'starfall', 1400, 300, 0, -10); run(g); settle(g);
    return { scores: sc(g), dmg: dmg(evs) };
  },
  tridentDirect() {
    const g = flatScenario({ x0: 400, x1: 1400 }); const evs = rec(g);
    launch(g, 'trident', 1400, 300, 0, -10); run(g); settle(g);
    return { scores: sc(g), dmg: dmg(evs) };
  },
  skipperFlat() {
    const g = flatScenario({ x0: 400, x1: 1400 }); const evs = rec(g);
    launch(g, 'skipper', 900, 600, 260, 120); run(g); settle(g);
    return { scores: sc(g), bounces: evs.filter(e => e.type === 'bounce').map(e => `${e.x.toFixed(0)}`).join(' '), expl: evs.filter(e => e.type === 'explosion').map(e => `${e.x.toFixed(0)}r${e.radius}`).join(' '), dmg: dmg(evs) };
  },
  skipperShallow() {
    // very flat angle: does it skim or stall?
    const g = flatScenario({ x0: 400, x1: 1400 }); const evs = rec(g);
    launch(g, 'skipper', 800, 690, 500, 30); run(g); settle(g);
    return { scores: sc(g), bounces: evs.filter(e => e.type === 'bounce').map(e => `${e.x.toFixed(0)}:${e.speed.toFixed(0)}`).join(' '), expl: evs.filter(e => e.type === 'explosion').map(e => `${e.x.toFixed(0)}`).join(' ') };
  },
  ricochetWall() {
    const g = flatScenario({ x0: 400, x1: 1400 });
    box(g, 1000, 1040, 300, 700); const evs = rec(g);
    launch(g, 'ricochet', 800, 450, 500, -100); run(g); settle(g);
    return { scores: sc(g), bounces: evs.filter(e => e.type === 'bounce').map(e => `${e.x.toFixed(0)},${e.y.toFixed(0)}`).join(' '), expl: evs.filter(e => e.type === 'explosion').map(e => `${e.x.toFixed(0)},${e.y.toFixed(0)}`).join(' '), dmg: dmg(evs) };
  },
  ricochetFlat() {
    const g = flatScenario({ x0: 400, x1: 1400 }); const evs = rec(g);
    launch(g, 'ricochet', 800, 500, 200, 200); run(g); settle(g);
    return { bounces: evs.filter(e => e.type === 'bounce').map(e => `${e.x.toFixed(0)}:${e.speed.toFixed(0)}`).join(' '), expl: evs.filter(e => e.type === 'explosion').map(e => `${e.x.toFixed(0)},${e.y.toFixed(0)}`).join(' '), dmg: dmg(evs) };
  },
  burrowerHill() {
    const g = flatScenario({ x0: 400, x1: 1400 });
    box(g, 1150, 1300, 450, 700); const evs = rec(g);
    launch(g, 'burrower', 1000, 400, 300, 120); run(g); settle(g);
    const p = evs.filter(e => e.type === 'drill').map(e => `${e.phase}@${e.x.toFixed(0)},${e.y.toFixed(0)}`).join(' ');
    return { scores: sc(g), drill: p, dmg: dmg(evs) };
  },
  burrowerDown() {
    const g = flatScenario({ x0: 400, x1: 1400 }); const evs = rec(g);
    launch(g, 'burrower', 1400, 400, 0, 300); run(g); settle(g);
    const p = evs.filter(e => e.type === 'drill').map(e => `${e.phase}@${e.x.toFixed(0)},${e.y.toFixed(0)}`).join(' ');
    return { scores: sc(g), drill: p, dmg: dmg(evs), tank1: T(g, 1) };
  },
  seekerHidden() {
    const g = flatScenario({ x0: 400, x1: 1400 });
    box(g, 1250, 1290, 350, 700); const evs = rec(g);
    launch(g, 'seeker', 400, 640, 250, -500); run(g); settle(g);
    return { scores: sc(g), lock: evs.filter(e => e.type === 'lockOn').length, expl: evs.filter(e => e.type === 'explosion').map(e => `${e.x.toFixed(0)},${e.y.toFixed(0)}`).join(' '), dmg: dmg(evs) };
  },
  seekerLowArc() {
    const g = flatScenario({ x0: 400, x1: 1400 }); const evs = rec(g);
    launch(g, 'seeker', 450, 640, 700, -150); run(g); settle(g);
    return { scores: sc(g), lock: evs.filter(e => e.type === 'lockOn').map(e => `${e.x.toFixed(0)},${e.y.toFixed(0)}`).join(' '), expl: evs.filter(e => e.type === 'explosion').map(e => `${e.x.toFixed(0)},${e.y.toFixed(0)}`).join(' '), dmg: dmg(evs) };
  },
  magmaSlope() {
    const g = flatScenario({ x0: 400, x1: 1400 });
    // ramp descending toward the tank from x=1150 (y=500) to x=1350 (y=700)
    for (let x = 1100; x < 1350; x++) { const top = x < 1150 ? 500 : 500 + (x - 1150); box(g, x, x + 1, top, 700); }
    const evs = rec(g);
    launch(g, 'magma', 1130, 300, 0, 60); run(g); settle(g);
    const lava = g.state.hazards.length;
    return { scores: sc(g), dmg: dmg(evs) };
  },
  magmaDirect() {
    const g = flatScenario({ x0: 400, x1: 1400 }); const evs = rec(g);
    const c = tankCenter(g.state.tanks[1]);
    launch(g, 'magma', c.x, c.y - 200, 0, 60); run(g); settle(g);
    return { scores: sc(g), dmg: dmg(evs) };
  },
  aegisThenThunder() {
    const g = flatScenario({ x0: 400, x1: 1400 }); const evs = rec(g);
    g.state.activePlayer = 1; g.state.tanks[1].weapon = 'aegis'; g.fireActive(); settle(g);
    const sh = g.state.tanks[1].shield;
    const c = tankCenter(g.state.tanks[1]);
    launch(g, 'thunderhead', c.x, c.y - 100, 0, 60); run(g); settle(g);
    return { shield: sh, scores: sc(g), dmg: dmg(evs), shieldLeft: g.state.tanks[1].shield };
  },
  blinkEdge() {
    const out = {};
    for (const x of [5, 1915]) {
      const g = flatScenario({ x0: 400, x1: 1400 }); const evs = rec(g);
      launch(g, 'blink', x, 600, 0, 60); run(g); settle(g);
      out[x] = `${T(g, 0)} ${evs.filter(e => e.type === 'teleport' || e.type === 'fizzle').map(e => e.type).join(',')}`;
    }
    return out;
  },
  blinkOntoTank() {
    const g = flatScenario({ x0: 400, x1: 1400 }); const evs = rec(g);
    const c = tankCenter(g.state.tanks[1]);
    launch(g, 'blink', c.x, c.y - 100, 0, 60); run(g); settle(g);
    return { t0: T(g, 0), ev: evs.filter(e => ['teleport', 'fizzle'].includes(e.type)).map(e => e.type).join(',') };
  },
  blinkBesideTank() {
    const g = flatScenario({ x0: 400, x1: 1400 }); const evs = rec(g);
    launch(g, 'blink', 1400 + TANK_HIT_RADIUS + 12, 600, 0, 60); run(g); settle(g);
    return { t0: T(g, 0), t1: T(g, 1), ev: evs.filter(e => ['teleport', 'fizzle'].includes(e.type)).map(e => e.type).join(',') };
  },
  blinkIntoPit() {
    // blink lands on top of a narrow pillar: tank teleports to surface at that x; does it fall?
    const g = flatScenario({ x0: 400, x1: 1400 });
    box(g, 1000, 1010, 300, 700); const evs = rec(g);
    launch(g, 'blink', 1005, 200, 0, 60); run(g); settle(g);
    return { t0: T(g, 0), scores: sc(g), dmg: dmg(evs) };
  },
};

const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(cases);
for (const n of names) {
  try { console.log(n, JSON.stringify(cases[n]())); } catch (e) { console.log(n, 'ERROR', e.stack); }
}
