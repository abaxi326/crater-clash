// Scenes for the weapon variation pass: one impact scene per weapon (w-<id>), the seven new weapons'
// event/hazard sequences, every muzzle flash and the laser utilities.
import { BIOMES } from '../../src/core/biomes.ts';
import { WEAPONS, WEAPON_ORDER, type WeaponId } from '../../src/core/weapons.ts';
import { makeStonePainter } from '../../src/sim/terrainGen.ts';
import type { Scene, SceneApi } from './scenes.ts';

const W = 1920;
const X = W * 0.5;

/** Impact point for the per-weapon scenes: the flattest stretch between the tanks. */
export function impactX(a: SceneApi): number {
  let best = X, bestSlope = 1e9;
  for (let x = a.spawns[0] + 200; x <= a.spawns[1] - 200; x += 20) {
    const g = a.ground(x);
    if (g >= 1070) continue;
    const slope = Math.abs(a.ground(x - 60) - g) + Math.abs(a.ground(x + 60) - g) + Math.abs(x - X) * 0.05;
    if (slope < bestSlope) { bestSlope = slope; best = x; }
  }
  return best;
}

function impactScene(id: WeaponId): Scene {
  const w = WEAPONS[id];
  return {
    length: 3,
    run(a) {
      const X = impactX(a);
      a.at(0.1, () => a.blast(X, a.ground(X), w.explosion, id, w.radius || 30, true, w.explosion !== 'dirt'));
      // Clusters also show a secondary pop beside the primary.
      if (w.category === 'cluster' || id === 'skipper' || id === 'faultline' || id === 'caldera') {
        const r = w.params.bombletRadius ?? w.params.starRadius ?? w.params.bounceRadius ?? w.params.eruptionRadius ?? w.params.bombRadius ?? w.params.linkRadius ?? w.radius * 0.6;
        a.at(0.7, () => a.blast(X + 160, a.ground(X + 160), id === 'domino' ? 'standard' : id === 'caldera' ? 'fire' : 'small', id, r, false));
      }
    },
  };
}

function meteorScene(a: SceneApi): void {
  const p = WEAPONS.meteor.params;
  const X = impactX(a);
  a.at(0.1, () => {
    const y = a.ground(X);
    a.emit({ type: 'meteor', phase: 'mark', x: X, y, count: p.meteors });
    a.addHazard('meteorCall', 'meteor', X, y, p.chargeTime + p.spanTime + 0.4, 0);
  });
  for (let i = 0; i < p.meteors; i++) {
    const off = (i / (p.meteors - 1) - 0.5) * 2 * p.spread + (Math.random() - 0.5) * 20;
    const t0 = 0.1 + p.chargeTime + (i / p.meteors) * p.spanTime;
    a.at(t0, () => a.emit({ type: 'meteor', phase: 'spawn', x: X + off, y: -40, count: p.meteors - i - 1 }));
    a.at(t0 + 0.55, () => { const bx = X + off * 0.35; a.blast(bx, a.ground(bx), 'meteor', 'meteor', WEAPONS.meteor.radius, true); });
  }
}

function dominoScene(a: SceneApi): void {
  const p = WEAPONS.domino.params;
  const x0 = impactX(a) - 120;
  a.at(0.1, () => {
    a.blast(x0, a.ground(x0), 'standard', 'domino', WEAPONS.domino.radius);
    a.emit({ type: 'chain', step: 0, x: x0, y: a.ground(x0), last: false });
    a.addHazard('chain', 'domino', x0, a.ground(x0), p.links * p.interval + 0.4, 0);
  });
  for (let k = 1; k <= p.links; k++) {
    const x = x0 + k * p.step;
    a.at(0.1 + k * p.interval, () => {
      const y = a.ground(x);
      a.emit({ type: 'chain', step: k, x, y, last: k === p.links });
      a.blast(x, y, 'standard', 'domino', p.linkRadius + 2 * (k - 1), false);
    });
  }
}

function hydraScene(a: SceneApi): void {
  const p = WEAPONS.hydra.params;
  const X = impactX(a);
  a.at(0.1, () => {
    const y = a.ground(X);
    a.blast(X, y, 'standard', 'hydra', WEAPONS.hydra.radius);
    a.emit({ type: 'split', weapon: 'hydra', x: X, y: y - 8, count: p.heads });
  });
  const heads = [-150, 0, 150];
  heads.forEach((dx, i) => {
    const hx = X + dx * 1.3;
    a.at(0.7 + i * 0.06, () => {
      const y = a.ground(hx);
      a.blast(hx, y, 'small', 'hydra', p.bombletRadius, false);
      a.emit({ type: 'split', weapon: 'hydra', x: hx, y: y - 6, count: p.subHeads });
    });
    for (let s = -1; s <= 1; s += 2) {
      const mx = hx + s * 60;
      a.at(1.15 + i * 0.06 + (s + 1) * 0.03, () => a.blast(mx, a.ground(mx), 'small', 'hydra', p.miniRadius, false));
    }
  });
}

function acidScene(a: SceneApi): void {
  const p = WEAPONS.acid.params;
  const x = impactX(a);
  a.at(0.1, () => {
    const y = a.ground(x);
    a.blast(x, y, 'acid', 'acid', WEAPONS.acid.radius);
    a.emit({ type: 'acid', phase: 'splash', x, y });
    a.addHazard('acid', 'acid', x, y, p.life, p.eatRadius);
    for (let i = 0; i < 5; i++) a.emit({ type: 'acid', phase: 'drip', x: x + (i - 2) * 9, y: a.ground(x + (i - 2) * 9) });
  });
  a.at(0.1 + p.life, () => a.emit({ type: 'acid', phase: 'dry', x, y: a.ground(x) }));
}

function rampartScene(a: SceneApi): void {
  const p = WEAPONS.rampart.params;
  const x = impactX(a);
  const paint = makeStonePainter(BIOMES[a.state.biome], 7);
  a.at(0.1, () => {
    const y = a.ground(x);
    a.emit({ type: 'wall', phase: 'rise', x, y, width: p.thickness, height: p.height });
    const h = a.addHazard('wall', 'rampart', x, y, p.riseTime, 0);
    let built = 0;
    a.tick(() => {
      const target = Math.min(p.height, Math.round((h.age / p.riseTime) * p.height));
      for (; built < target; built++) {
        for (let dx = -p.thickness / 2; dx < p.thickness / 2; dx++) a.terrain.setPixel(x + dx, y - built, paint(x + dx, y - built));
      }
      if (h.age >= p.riseTime - 0.02) { a.emit({ type: 'wall', phase: 'done', x, y, width: p.thickness, height: p.height }); return false; }
      return true;
    });
  });
}

function calderaScene(a: SceneApi): void {
  const p = WEAPONS.caldera.params;
  const x = impactX(a);
  const paint = makeStonePainter(BIOMES[a.state.biome], 3);
  a.at(0.1, () => {
    const y = a.ground(x);
    a.blast(x, y, 'fire', 'caldera', WEAPONS.caldera.radius);
    for (let dx = -p.coneRadius; dx <= p.coneRadius; dx++) {
      const hgt = p.coneHeight * (1 - Math.abs(dx) / p.coneRadius) + (Math.abs(dx) < 5 ? -4 : 0);
      const gy = a.ground(x + dx);
      for (let k = 0; k < hgt + (gy - y); k++) a.terrain.setPixel(x + dx, gy - k, 0xff1e1a1a);
    }
    void paint;
    const tip = a.ground(x);
    a.emit({ type: 'eruption', phase: 'rise', x, y: tip });
    a.addHazard('eruption', 'caldera', x, tip, p.duration, 0);
  });
  for (let i = 0; i < p.bombs; i++) {
    const t = 0.4 + (i / p.bombs) * p.duration;
    const bx = x + (i % 2 ? 1 : -1) * (90 + i * 25);
    a.at(t, () => a.emit({ type: 'eruption', phase: 'burst', x, y: a.ground(x) }));
    a.at(t + 0.75, () => a.blast(bx, a.ground(bx), 'fire', 'caldera', p.bombRadius, false));
  }
  a.at(0.1 + p.duration, () => a.emit({ type: 'eruption', phase: 'end', x, y: a.ground(x) }));
}

function sinkholeScene(a: SceneApi): void {
  const p = WEAPONS.sinkhole.params;
  const R = WEAPONS.sinkhole.radius;
  const x = impactX(a);
  a.at(0.1, () => {
    const y = a.ground(x);
    a.emit({ type: 'sinkhole', phase: 'open', x, y, radius: R });
    a.blast(x, y, 'dirt', 'sinkhole', R, true, false);
    const h = a.addHazard('sinkhole', 'sinkhole', x, y, p.openTime, R);
    a.tick(() => {
      const f = Math.min(1, h.age / p.openTime);
      for (let dx = -R; dx <= R; dx++) {
        const lim = R * f;
        if (Math.abs(dx) > lim) continue;
        const d = p.depth * (1 - Math.abs(dx) / R);
        a.terrain.carveRect(x + dx, y - 40, x + dx + 1, y + d * f);
      }
      if (h.age >= p.openTime - 0.02) { a.emit({ type: 'sinkhole', phase: 'end', x, y, radius: R }); return false; }
      return true;
    });
  });
}

function muzzleScene(a: SceneApi): void {
  WEAPON_ORDER.filter(id => !WEAPONS[id].instant).forEach((id, i) => {
    a.at(0.1 + i * 0.35, () => {
      const t = a.state.tanks[i & 1];
      const m = a.muzzle(t.index);
      t.recoil = 1;
      a.emit({ type: 'fire', player: t.index, weapon: id, x: m.x, y: m.y, angle: t.angle, power: 75 });
    });
  });
}

function utilityScene(a: SceneApi): void {
  a.at(0.1, () => {
    const c = a.center(0);
    a.emit({ type: 'utility', player: 0, weapon: 'aegis', x: c.x, y: c.y + 14, amount: 45 });
    a.emit({ type: 'shieldUp', target: 0, amount: 45 });
  });
  a.at(1.4, () => {
    const t = a.state.tanks[1];
    const toX = t.x - 260;
    a.emit({ type: 'teleport', player: 1, fromX: t.x, fromY: t.y, toX, toY: a.ground(toX) });
  });
}

export const SCENES2: Record<string, Scene> = {
  meteor: { length: 3.6, run: meteorScene },
  domino: { length: 2.6, run: dominoScene },
  hydra: { length: 2.4, run: hydraScene },
  acid: { length: 4, run: acidScene },
  rampart: { length: 2, run: rampartScene },
  caldera: { length: 3.8, run: calderaScene },
  sinkhole: { length: 2.6, run: sinkholeScene },
  muzzles: { length: 8.2, run: muzzleScene },
  utilities: { length: 2.6, run: utilityScene },
};
for (const id of [...WEAPON_ORDER, 'comet'] as WeaponId[]) {
  if (WEAPONS[id].explosion !== 'none') SCENES2[`w-${id}`] = impactScene(id);
}
