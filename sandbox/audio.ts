/**
 * Audio sandbox: buttons for every sound/event over a mock GameState, mixer controls, a peak meter
 * and diagnostics. window.__audio exposes the engine; window.__runAll() drives every API path
 * (used by the headless harness, which cannot listen but can catch errors and check voice bounds).
 */
import { AudioEngine } from '../src/audio/audio.ts';
import type { UiSound, MusicMode } from '../src/contracts.ts';
import { BIOME_IDS, SPACE_BIOME_IDS, type BiomeId } from '../src/core/biomes.ts';
import { GRAVITY, SLINGSHOT_RANGE } from '../src/core/constants.ts';
import { bodyAccel, bodyAt } from '../src/core/gravity.ts';
import type { DamageSource, GameEvent } from '../src/core/events.ts';
import type { GameState, GravityBody, GravityBodyKind, HazardState, ProjectileState, SkillKind, TankState } from '../src/core/types.ts';
import { WEAPONS, WEAPON_ORDER, startingAmmo, type ExplosionKind, type WeaponId } from '../src/core/weapons.ts';

const audio = new AudioEngine();

// ---------------------------------------------------------------------------------------------
// Mock state
// ---------------------------------------------------------------------------------------------

function tank(index: 0 | 1, x: number): TankState {
  return {
    index, x, y: 760, vy: 0, airborne: false, fallStartY: 760, tilt: 0, angle: index ? 135 : 45, power: 60,
    score: 0, damageTaken: 0, shield: 0, burn: 0, fuel: 240, alive: true, weapon: 'ember', ammo: startingAmmo(),
    moveDir: 0, treadPhase: 0, recoil: 0, hitFlash: 0, stats: { shots: 0, hits: 0, damageDealt: 0, skillPoints: 0, bestShot: null },
  };
}

const state: GameState = {
  config: {
    players: [{ name: 'You', kind: 'human', difficulty: 'normal' }, { name: 'CPU', kind: 'cpu', difficulty: 'normal' }],
    biome: 'verdant', crates: true, seed: 1, attract: false, mode: 'classic',
  },
  phase: 'aiming', phaseTime: 0, paused: false, round: 1, turn: 1, activePlayer: 0,
  biome: 'verdant', seed: 1, wind: 0, gravity: 520,
  terrain: null as unknown as GameState['terrain'],
  tanks: [tank(0, 380), tank(1, 1540)],
  projectiles: [], hazards: [], crates: [], bodies: [], arsenal: [...WEAPON_ORDER], layout: 'rolling',
  matchWinner: null, cpuThinking: false, nextId: 1,
};

let timeScale = 1;
const emit = (e: GameEvent): void => audio.handleEvent(e, state);

/**
 * Score-mode damage: target takes `amount`, its opponent scores it. by = who caused it (null = an
 * unattributed fall). by === target is a self-hit (the rival still scores; the chime is the dull 'gift').
 */
function hit(target: 0 | 1, amount: number, by: 0 | 1 | null, weapon: DamageSource = 'ember', absorbed = 0): void {
  const scorer = (1 - target) as 0 | 1;
  state.tanks[target].damageTaken += amount;
  state.tanks[scorer].score += amount;
  const t = state.tanks[target];
  emit({ type: 'damage', target, amount, absorbed, x: t.x, y: 750, weapon, direct: weapon !== 'fall', by, scorer, scoreAfter: state.tanks[scorer].score });
}

/** Game end: winner from the mock scores (equal = draw), as the sim would. */
function matchOver(): void {
  const [a, b] = [state.tanks[0].score, state.tanks[1].score];
  emit({ type: 'matchOver', winner: a === b ? null : a > b ? 0 : 1, scores: [a, b] });
}

/** Sets the players' kinds (single human vs CPU, or a two-human duel) and mock scores. */
function setup(kinds: ['human' | 'cpu', 'human' | 'cpu'], scores: [number, number]): void {
  state.config.players[0].kind = kinds[0];
  state.config.players[1].kind = kinds[1];
  state.tanks[0].score = scores[0];
  state.tanks[1].score = scores[1];
}

function addProjectile(weapon: WeaponId, x: number, y: number, vx: number, vy: number, mode = 'ballistic'): ProjectileState {
  const p: ProjectileState = {
    id: state.nextId++, weapon, owner: 0, x, y, vx, vy, age: 0, mode, bounces: 0, fragment: false, rotation: 0, data: {},
  };
  state.projectiles.push(p);
  return p;
}

function addHazard(kind: HazardState['kind'], weapon: WeaponId, x: number, y: number, life: number): HazardState {
  const h: HazardState = { id: state.nextId++, kind, weapon, owner: 0, x, y, vx: 0, vy: 0, age: 0, life, radius: 20, data: {} };
  state.hazards.push(h);
  return h;
}

/** Timed script helper. */
const later = (ms: number, fn: () => void): void => { setTimeout(fn, ms); };
const rx = (): number => 300 + Math.random() * 1320;

// ---------------------------------------------------------------------------------------------
// Scenario actions
// ---------------------------------------------------------------------------------------------

function fire(weapon: WeaponId, x = 380, power = 70): void {
  emit({ type: 'fire', player: 0, weapon, x, y: 740, angle: 50, power });
}

function explode(kind: ExplosionKind, radius: number, x = rx(), primary = true, weapon: WeaponId = 'ember'): void {
  emit({ type: 'explosion', weapon, kind, x, y: 760, radius, owner: 0, primary });
}

/** A full shot: fire → arc (whistle on the way down) → impact + damage + dirt collapse. */
function fullShot(weapon: WeaponId = 'ember'): void {
  const def = WEAPONS[weapon];
  fire(weapon);
  const p = addProjectile(weapon, 400, 720, 520, -620);
  const done = (): void => {
    state.projectiles.splice(state.projectiles.indexOf(p), 1);
    explode(def.explosion, def.radius, p.x, true, weapon);
    hit(1, 24, 0, weapon);
    for (let i = 0; i < 6; i++) later(150 + i * 125, () => emit({ type: 'dirtFall', x0: p.x - 40, x1: p.x + 40, amount: 300 - i * 40 }));
  };
  (p.data as Record<string, number>).landY = 760;
  landers.set(p, done);
}

/** Projectiles in flight are integrated in the frame loop; they "land" at data.landY. */
const landers = new Map<ProjectileState, () => void>();

function stepProjectiles(dt: number): void {
  for (const p of state.projectiles) {
    p.age += dt;
    if (p.mode === 'drill') {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      continue;
    }
    p.vy += state.gravity * dt;
    if (state.bodies.length) {
      bodyAccel(state.bodies, p.x, p.y, acc);
      p.vx += acc.x * dt;
      p.vy += acc.y * dt;
    }
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    if (state.bodies.length && spaceStep(p)) continue;
    const cb = landers.get(p);
    if (cb && p.vy > 0 && p.y >= (p.data.landY ?? 760)) {
      landers.delete(p);
      cb();
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Gravity Well (deep space): mock bodies, slingshot / body-impact detection like the sim
// ---------------------------------------------------------------------------------------------

const acc = { x: 0, y: 0 };
/** Body ids each projectile already slingshotted past (once per projectile per body). */
const slung = new Map<ProjectileState, Set<number>>();

const SPACE_BODIES: GravityBody[] = [
  { id: 1, kind: 'planet', x: 640, y: 330, radius: 46, mu: 85 * 46 ** 3, seed: 3, ring: false, tilt: 0 },
  { id: 2, kind: 'blackHole', x: 1000, y: 470, radius: 16, mu: 2.4e7, seed: 5, ring: false, tilt: 0.3 },
  { id: 3, kind: 'gasGiant', x: 1350, y: 260, radius: 70, mu: 48 * 70 ** 3, seed: 7, ring: true, tilt: -0.2 },
  { id: 4, kind: 'moon', x: 1250, y: 560, radius: 20, mu: 120 * 20 ** 3, seed: 9, ring: false, tilt: 0 },
];

/** Switches the mock battlefield between classic and Gravity Well (bodies, space biome, low gravity). */
function setSpace(on: boolean, biome: BiomeId = 'nebula'): boolean {
  state.config.mode = on ? 'gravity' : 'classic';
  state.bodies = on ? SPACE_BODIES.map(b => ({ ...b })) : [];
  state.biome = on ? biome : 'verdant';
  state.config.biome = state.biome;
  state.gravity = on ? GRAVITY * 0.45 : 520;
  if (on) state.wind = 0;
  audio.setMusic('battle', state.biome);
  return on;
}

/** Sim-like checks per step: absorbed by a body (bodyImpact) or a close pass (slingshot). True = removed. */
function spaceStep(p: ProjectileState): boolean {
  const hitBody = bodyAt(state.bodies, p.x, p.y);
  if (hitBody) {
    emit({ type: 'bodyImpact', bodyId: hitBody.id, kind: hitBody.kind, x: p.x, y: p.y, weapon: p.weapon, owner: p.owner });
    removeProjectile(p);
    return true;
  }
  for (const b of state.bodies) {
    const d = Math.hypot(p.x - b.x, p.y - b.y);
    let set = slung.get(p);
    if (d < b.radius * SLINGSHOT_RANGE && !(set && set.has(b.id))) {
      if (!set) { set = new Set(); slung.set(p, set); }
      set.add(b.id);
      emit({ type: 'slingshot', bodyId: b.id, x: p.x, y: p.y, speed: Math.hypot(p.vx, p.vy) });
    }
  }
  if (p.x < -400 || p.x > 2320 || p.y > 900 || p.y < -1400 || p.age > 12) {
    removeProjectile(p);
    if (p.y > 900) explode('standard', 34, p.x, true, p.weapon);
    return true;
  }
  return false;
}

function removeProjectile(p: ProjectileState): void {
  const i = state.projectiles.indexOf(p);
  if (i >= 0) state.projectiles.splice(i, 1);
  landers.delete(p);
  slung.delete(p);
}

/** A shell fired from the left tank into the bodies (curves, slingshots, maybe absorbed). */
function spaceShot(vx: number, vy: number, weapon: WeaponId = 'ember'): void {
  if (!state.bodies.length) setSpace(true, state.biome === 'galaxy' ? 'galaxy' : 'nebula');
  fire(weapon, 380, 70);
  addProjectile(weapon, 400, 720, vx, vy);
}

/** Aimed straight at a body's centre from below-left so it is absorbed. */
function shootInto(kind: GravityBodyKind): void {
  if (!state.bodies.length) setSpace(true);
  const b = state.bodies.find(q => q.kind === kind) ?? state.bodies[0];
  const dx = b.x - 400, dy = b.y - 720;
  const d = Math.hypot(dx, dy);
  spaceShot((dx / d) * 900, (dy / d) * 900);
}

function drillShot(): void {
  fire('burrower');
  later(700, () => {
    emit({ type: 'drill', phase: 'start', x: 900, y: 760 });
    const p = addProjectile('burrower', 900, 760, 160, 200, 'drill');
    later(800, () => {
      emit({ type: 'drill', phase: 'end', x: p.x, y: p.y });
      state.projectiles.splice(state.projectiles.indexOf(p), 1);
      explode('heavy', 56, p.x, true, 'burrower');
    });
  });
}

function sunbeam(): void {
  fire('sunbeam');
  later(600, () => {
    emit({ type: 'beam', phase: 'mark', x: 1200, y: 760, halfWidth: 26 });
    const h = addHazard('beam', 'sunbeam', 1200, 760, 1.65);
    later(900, () => {
      emit({ type: 'beam', phase: 'fire', x: 1200, y: 760, halfWidth: 26 });
      explode('beam', 26, 1200, true, 'sunbeam');
    });
    later(1650, () => {
      emit({ type: 'beam', phase: 'end', x: 1200, y: 760, halfWidth: 26 });
      state.hazards.splice(state.hazards.indexOf(h), 1);
    });
  });
}

function singularity(): void {
  fire('singularity');
  later(600, () => {
    emit({ type: 'singularity', phase: 'open', x: 1100, y: 740, radius: 10 });
    const h = addHazard('singularity', 'singularity', 1100, 740, 1.6);
    later(1600, () => {
      emit({ type: 'singularity', phase: 'collapse', x: 1100, y: 740, radius: 76 });
      explode('void', 50, 1100, true, 'singularity');
      state.hazards.splice(state.hazards.indexOf(h), 1);
    });
  });
}

function tesla(): void {
  explode('electric', 26, 1300, true, 'tesla');
  addHazard('tesla', 'tesla', 1300, 760, 1.2);
  for (let i = 0; i < 3; i++) {
    later(380 * (i + 1), () => {
      emit({ type: 'lightning', x1: 1300, y1: 760, x2: 1540, y2: 748, target: 1 });
      hit(1, 9, 0, 'tesla');
      emit({ type: 'lightning', x1: 1300, y1: 760, x2: 1250, y2: 780, target: null });
      emit({ type: 'lightning', x1: 1300, y1: 760, x2: 1360, y2: 790, target: null });
    });
  }
  later(1300, () => { state.hazards = state.hazards.filter(h => h.kind !== 'tesla'); });
}

function magma(): void {
  explode('fire', 30, 1000, true, 'magma');
  for (let i = 0; i < 16; i++) {
    emit({ type: 'lava', phase: 'spawn', x: 1000 + (Math.random() - 0.5) * 120, y: 760 });
    addHazard('lava', 'magma', 1000 + (Math.random() - 0.5) * 120, 760, 4.5);
  }
  later(4500, () => {
    for (const h of state.hazards.filter(h => h.kind === 'lava')) emit({ type: 'lava', phase: 'cool', x: h.x, y: h.y });
    state.hazards = state.hazards.filter(h => h.kind !== 'lava');
  });
}

function faultline(): void {
  explode('standard', 30, 960, true, 'faultline');
  for (let s = 1; s <= 4; s++) {
    later(s * 143, () => {
      for (const dir of [-1, 1]) {
        emit({ type: 'quake', x: 960 + dir * 60 * s, y: 760, step: s });
        explode('small', 26, 960 + dir * 60 * s, false, 'faultline');
      }
    });
  }
}

function starfall(): void {
  fire('starfall');
  later(900, () => emit({ type: 'split', weapon: 'starfall', x: 900, y: 300, count: 9 }));
  for (let i = 0; i < 9; i++) later(1900 + i * 70 + Math.random() * 60, () => explode('small', 24, 700 + i * 50, false, 'starfall'));
}

function fireworks(): void {
  fire('fireworks');
  later(1200, () => {
    explode('firework', 28, 1100, true, 'fireworks');
    for (let i = 0; i < 7; i++) later(500 + Math.random() * 120, () => explode('small', 18, 950 + i * 50, false, 'fireworks'));
  });
}

let driving = false;
function toggleDrive(): boolean {
  driving = !driving;
  state.tanks[0].moveDir = driving ? 1 : 0;
  emit({ type: 'drive', player: 0, moving: driving });
  return driving;
}

let aimT = -1;
function cpuAim(): void {
  state.activePlayer = 1;
  state.cpuThinking = true;
  aimT = 0;
}

function twoShells(): void {
  for (let i = 0; i < 2; i++) {
    const p = addProjectile('trident', 600 + i * 200, 300, 120, 0);
    (p.data as Record<string, number>).landY = 760;
    landers.set(p, () => {
      state.projectiles.splice(state.projectiles.indexOf(p), 1);
      explode('standard', 34, p.x, true, 'trident');
    });
  }
}

const stack = (): void => { for (let i = 0; i < 12; i++) explode('heavy', 78, rx(), true, 'thunderhead'); };

// ---- New weapons (sky strikes & clusters, terrain shapers) and the variation pass ----

/** Meteor Rain: beacon planted, then six meteors spawning above and striking around the mark. */
function meteorRain(markX = 1250): void {
  const P = WEAPONS.meteor.params;
  fire('meteor');
  later(700, () => {
    emit({ type: 'meteor', phase: 'mark', x: markX, y: 760, count: P.meteors });
    const h = addHazard('meteorCall', 'meteor', markX, 760, P.chargeTime + P.spanTime);
    for (let i = 0; i < P.meteors; i++) {
      const at = (P.chargeTime + (P.spanTime * i) / Math.max(1, P.meteors - 1)) * 1000;
      const off = -P.spread + (2 * P.spread * i) / Math.max(1, P.meteors - 1);
      later(at, () => {
        emit({ type: 'meteor', phase: 'spawn', x: markX + off, y: -40, count: P.meteors - i - 1 });
        const p = addProjectile('meteor', markX + off, -40, -off * 0.6, P.fallSpeed);
        p.fragment = true;
        p.data.landY = 760;
        landers.set(p, () => {
          removeProjectile(p);
          explode('meteor', WEAPONS.meteor.radius, p.x, true, 'meteor');
          if (i === 3) hit(1, 14, 0, 'meteor');
        });
      });
    }
    later((P.chargeTime + P.spanTime) * 1000 + 100, () => { state.hazards.splice(state.hazards.indexOf(h), 1); });
  });
}

/** Domino: impact blast (link 0), then links marching toward the rival every interval. */
function domino(x0 = 900): void {
  const P = WEAPONS.domino.params;
  fire('domino');
  later(600, () => {
    for (let k = 0; k <= P.links; k++) {
      later(k * P.interval * 1000, () => {
        const x = x0 + k * P.step;
        emit({ type: 'chain', step: k, x, y: 760, last: k === P.links });
        explode('standard', k === 0 ? WEAPONS.domino.radius : P.linkRadius + 2 * (k - 1), x, k === 0, 'domino');
      });
    }
  });
}

/** Hydra: blast, three bomblets, each splitting into two minis. */
function hydra(): void {
  fire('hydra');
  later(600, () => {
    explode('standard', 30, 1100, true, 'hydra');
    emit({ type: 'split', weapon: 'hydra', x: 1100, y: 760, count: 3 });
    for (let i = 0; i < 3; i++) {
      later(550 + i * 60, () => {
        explode('small', 22, 1020 + i * 80, false, 'hydra');
        emit({ type: 'split', weapon: 'hydra', x: 1020 + i * 80, y: 760, count: 2 });
      });
      for (let j = 0; j < 2; j++) later(950 + i * 60 + j * 40, () => explode('small', 16, 990 + i * 80 + j * 60, false, 'hydra'));
    }
  });
}

/** Acid Flask: splash, eight drips moving on for the life of the acid, then dry. */
function acidFlask(): void {
  const P = WEAPONS.acid.params;
  fire('acid');
  later(600, () => {
    explode('acid', WEAPONS.acid.radius, 1150, true, 'acid');
    emit({ type: 'acid', phase: 'splash', x: 1150, y: 760 });
    const h = addHazard('acid', 'acid', 1150, 760, P.life);
    for (let i = 0; i < 14; i++) later(150 + Math.random() * P.life * 900, () => emit({ type: 'acid', phase: 'drip', x: 1150 + (Math.random() - 0.5) * 120, y: 780 }));
    later(700, () => hit(1, 2, 0, 'acid'));
    later(P.life * 1000, () => {
      emit({ type: 'acid', phase: 'dry', x: 1150, y: 790 });
      state.hazards.splice(state.hazards.indexOf(h), 1);
    });
  });
}

/** Rampart: wall rises over riseTime, then settles. */
function rampart(height = 170): void {
  const P = WEAPONS.rampart.params;
  fire('rampart');
  later(600, () => {
    emit({ type: 'wall', phase: 'rise', x: 960, y: 760, width: P.thickness, height });
    const h = addHazard('wall', 'rampart', 960, 760, P.riseTime);
    later(P.riseTime * 1000, () => {
      emit({ type: 'wall', phase: 'done', x: 960, y: 760, width: P.thickness, height });
      state.hazards.splice(state.hazards.indexOf(h), 1);
    });
  });
}

/** Caldera: impact fire blast, cone rises, seven lava bombs over the eruption, then quiet. */
function caldera(): void {
  const P = WEAPONS.caldera.params;
  fire('caldera');
  later(600, () => {
    explode('fire', WEAPONS.caldera.radius, 1000, true, 'caldera');
    emit({ type: 'eruption', phase: 'rise', x: 1000, y: 740 });
    const h = addHazard('eruption', 'caldera', 1000, 740, P.duration);
    for (let i = 0; i < P.bombs; i++) {
      later(300 + (i * P.duration * 1000) / P.bombs, () => {
        emit({ type: 'eruption', phase: 'burst', x: 1000, y: 712 });
        const p = addProjectile('caldera', 1000, 712, (Math.random() - 0.5) * 500, -450);
        p.fragment = true;
        p.data.landY = 770;
        landers.set(p, () => {
          removeProjectile(p);
          explode('fire', P.bombRadius, p.x, false, 'caldera');
          for (let d = 0; d < P.lavaDroplets; d++) emit({ type: 'lava', phase: 'spawn', x: p.x, y: 770 });
        });
      });
    }
    later(300 + P.duration * 1000, () => {
      emit({ type: 'eruption', phase: 'end', x: 1000, y: 740 });
      state.hazards.splice(state.hazards.indexOf(h), 1);
    });
  });
}

/** Sinkhole: the ground gives way over openTime (with its damage-free dirt opening), then settles. */
function sinkhole(radius = 100): void {
  const P = WEAPONS.sinkhole.params;
  fire('sinkhole');
  later(600, () => {
    emit({ type: 'sinkhole', phase: 'open', x: 1300, y: 760, radius });
    explode('dirt', radius, 1300, true, 'sinkhole');
    const h = addHazard('sinkhole', 'sinkhole', 1300, 760, P.openTime);
    for (let i = 0; i < 6; i++) later(200 + i * 150, () => emit({ type: 'dirtFall', x0: 1250, x1: 1350, amount: 500 - i * 60 }));
    later(P.openTime * 1000, () => {
      emit({ type: 'sinkhole', phase: 'end', x: 1300, y: 760, radius });
      state.hazards.splice(state.hazards.indexOf(h), 1);
      hit(1, 24, 0, 'sinkhole');
    });
  });
}

/** Seeker: lock-on at the apex, then a homing flight (laser hum climbing) into the rival. */
function seekerLaser(): void {
  fire('seeker', 380, 90);
  const p = addProjectile('seeker', 700, 300, 380, -40);
  later(500, () => {
    p.mode = 'homing';
    emit({ type: 'lockOn', x: p.x, y: p.y, target: 1 });
  });
  const steer = setInterval(() => {
    if (p.mode !== 'homing') return;
    const tx = state.tanks[1].x, ty = 750;
    const d = Math.hypot(tx - p.x, ty - p.y);
    if (d < 30) {
      clearInterval(steer);
      removeProjectile(p);
      explode('standard', WEAPONS.seeker.radius, tx, true, 'seeker');
      hit(1, 36, 0, 'seeker');
      return;
    }
    p.vx = ((tx - p.x) / d) * 620;
    p.vy = ((ty - p.y) / d) * 620 - state.gravity * 0.016;
  }, 16);
}

/** Wind setting: Off silences the bed; On / Strong set a wind of that strength. */
function setWind(mode: 'off' | 'on' | 'strong'): void {
  state.config.wind = mode;
  state.wind = mode === 'off' ? 0 : mode === 'on' ? 4.5 : 9.5;
}

const newActions: [string, () => void][] = [
  ['Meteor Rain', () => meteorRain()],
  ['Domino chain', () => domino()],
  ['Hydra', hydra],
  ['Acid Flask', acidFlask],
  ['Rampart', () => rampart()],
  ['Rampart (tall 240)', () => rampart(240)],
  ['Caldera', caldera],
  ['Sinkhole', () => sinkhole()],
  ['Sinkhole (wide 140)', () => sinkhole(140)],
  ['Seeker laser homing', seekerLaser],
  ['Sunbeam (laser charge)', sunbeam],
  ['Thunderhead blast r78', () => explode('heavy', 78, 1100, true, 'thunderhead')],
  ['Huge heavy blast r120', () => explode('heavy', 120, 1100, true, 'thunderhead')],
  ['Meteor impact', () => explode('meteor', 30, rx(), true, 'meteor')],
  ['Acid impact', () => explode('acid', 24, rx(), true, 'acid')],
  ['Tracer: Ember at 100', () => fire('ember', 380, 100)],
  ['Tracer: Trident at 80', () => fire('trident', 380, 80)],
  ['No tracer: Ember at 50', () => fire('ember', 380, 50)],
  ['Wind: off', () => setWind('off')],
  ['Wind: on', () => setWind('on')],
  ['Wind: strong', () => setWind('strong')],
];

// ---------------------------------------------------------------------------------------------
// UI
// ---------------------------------------------------------------------------------------------

const left = document.getElementById('left') as HTMLElement;

function section(title: string): HTMLElement {
  const s = document.createElement('section');
  s.innerHTML = `<h2>${title}</h2><div class="row"></div>`;
  left.appendChild(s);
  return s.querySelector('.row') as HTMLElement;
}

function button(row: HTMLElement, label: string, fn: () => void | boolean, color?: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.innerHTML = (color ? `<i style="background:${color}"></i>` : '') + label;
  b.addEventListener('click', () => {
    audio.unlock();
    markUnlocked();
    const r = fn();
    if (typeof r === 'boolean') b.classList.toggle('on', r);
  });
  row.appendChild(b);
  return b;
}

const musicRow = section('Music');
const musicModes: [string, MusicMode, BiomeId?][] = [
  ['Menu', 'menu'], ...[...BIOME_IDS, ...SPACE_BIOME_IDS].map((b): [string, MusicMode, BiomeId] => [`Battle · ${b}`, 'battle', b]),
  ['Victory', 'victory'], ['Defeat', 'defeat'], ['Off', 'off'],
];
for (const [label, mode, biome] of musicModes) button(musicRow, label, () => audio.setMusic(mode, biome));

const fireRow = section('Fire (per weapon)');
for (const id of WEAPON_ORDER) button(fireRow, WEAPONS[id].name, () => fire(id), WEAPONS[id].color);

let radius = 42;
const boomRow = section('Explosions (radius from mixer)');
const KINDS: ExplosionKind[] = ['standard', 'heavy', 'small', 'electric', 'fire', 'void', 'beam', 'dirt', 'firework', 'acid', 'meteor'];
for (const k of KINDS) button(boomRow, k, () => explode(k, radius));
button(boomRow, 'secondary small', () => explode('small', 18, rx(), false));
button(boomRow, '12 stacked heavies', stack);

const scenRow = section('Scenarios');
button(scenRow, 'Full shot (whistle → impact → collapse)', () => fullShot());
button(scenRow, 'Thunderhead shot', () => fullShot('thunderhead'));
button(scenRow, 'Two falling shells', twoShells);
button(scenRow, 'Burrower drill', drillShot);
button(scenRow, 'Sunbeam', sunbeam);
button(scenRow, 'Singularity', singularity);
button(scenRow, 'Tesla pulses', tesla);
button(scenRow, 'Magma lava pool', magma);
button(scenRow, 'Faultline quake', faultline);
button(scenRow, 'Starfall', starfall);
button(scenRow, 'Fireworks', fireworks);
button(scenRow, 'Drive (toggle)', toggleDrive);
button(scenRow, 'CPU aim sweep', cpuAim);

const spaceRow = section('Gravity Well (deep space)');
const spaceBtn = button(spaceRow, 'Space battlefield (toggle)', () => setSpace(!state.bodies.length), '#9a7bff');
const spaceActions: [string, () => void][] = [
  ['Galactic Core bed', () => { setSpace(true, 'galaxy'); spaceBtn.classList.add('on'); }],
  ['Nebula Drift bed', () => { setSpace(true, 'nebula'); spaceBtn.classList.add('on'); }],
  ['Curving shot (whistle + pull hum)', () => spaceShot(560, -560)],
  ['Lob past the black hole', () => spaceShot(620, -330)],
  ['High climb over the gas giant', () => spaceShot(700, -900, 'starfall')],
  ['Into planet', () => shootInto('planet')],
  ['Into moon', () => shootInto('moon')],
  ['Into gas giant', () => shootInto('gasGiant')],
  ['Into black hole', () => shootInto('blackHole')],
  ['bodyImpact planet', () => emit({ type: 'bodyImpact', bodyId: 1, kind: 'planet', x: 640, y: 330, weapon: 'ember', owner: 0 })],
  ['bodyImpact moon', () => emit({ type: 'bodyImpact', bodyId: 4, kind: 'moon', x: 1250, y: 560, weapon: 'ember', owner: 0 })],
  ['bodyImpact gas giant', () => emit({ type: 'bodyImpact', bodyId: 3, kind: 'gasGiant', x: 1350, y: 260, weapon: 'ember', owner: 0 })],
  ['bodyImpact black hole', () => emit({ type: 'bodyImpact', bodyId: 2, kind: 'blackHole', x: 1000, y: 470, weapon: 'ember', owner: 0 })],
  ['slingshot slow (350)', () => emit({ type: 'slingshot', bodyId: 1, x: 640, y: 330, speed: 350 })],
  ['slingshot fast (1300)', () => emit({ type: 'slingshot', bodyId: 2, x: 1000, y: 470, speed: 1300 })],
  ['slingshot ×5 burst (one at a time)', () => { for (let i = 0; i < 5; i++) later(i * 90, () => emit({ type: 'slingshot', bodyId: 1, x: 640 + i * 60, y: 330, speed: 500 + i * 150 })); }],
];
for (const [label, fn] of spaceActions) button(spaceRow, label, fn);

// ---- Comet & skill shots ----

/**
 * A tracked comet flight: launched at 600 px/s (data.launchSpeed), it speeds to 600 x scale (a slingshot)
 * so the tail hiss rises, then strikes the rival: blast + damage 30 x scale, as the sim would emit them.
 */
function cometHit(scale: number, damage = true): void {
  fire('comet', 380, 70);
  const p = addProjectile('comet', 420, 700, 420, -430);
  p.data.launchSpeed = 600;
  const steps = 14;
  for (let i = 1; i <= steps; i++) {
    later(i * 70, () => {
      const sp = 600 * (1 + (scale - 1) * (i / steps));
      const a = -0.8 + 1.5 * (i / steps);
      p.vx = Math.cos(a) * sp;
      p.vy = Math.sin(a) * sp;
    });
  }
  later(steps * 70 + 120, () => {
    removeProjectile(p);
    emit({ type: 'explosion', weapon: 'comet', kind: 'standard', x: 1520, y: 740, radius: 44, owner: 0, primary: true });
    if (damage) hit(1, Math.round(30 * Math.min(2.4, Math.max(0.6, scale))), 0, 'comet');
  });
}

/** One shot's skill events as the sim emits them: damage, then skillShot with the running kinds list. */
function skillShot(kinds: SkillKind[], bonus: number, dmg = 30, fragments = 1, gapMs = 0): void {
  fire('ember', 380, 70);
  for (let i = 0; i < fragments; i++) {
    later(gapMs * i, () => {
      hit(1, dmg, 0, 'ember');
      const points = Math.round(dmg * bonus);
      state.tanks[0].score += points;
      emit({ type: 'skillShot', player: 0, kinds, bonus, points, x: 1540, y: 750 });
    });
  }
}

const skillRow = section('Comet & skill shots');
const skillActions: [string, () => void][] = [
  ['Comet fire', () => fire('comet', 380, 85)],
  ['Comet slow hit (0.6x)', () => cometHit(0.6)],
  ['Comet normal hit (1x)', () => cometHit(1)],
  ['Comet slingshot hit (2.4x)', () => cometHit(2.4)],
  ['Comet miss (no damage, 1.8x)', () => cometHit(1.8, false)],
  ['Comet blast untracked (damage only)', () => { emit({ type: 'explosion', weapon: 'comet', kind: 'standard', x: 1400, y: 740, radius: 44, owner: 0, primary: true }); hit(1, 60, 0, 'comet'); }],
  ['Comet into the bodies (real flight)', () => spaceShot(560, -560, 'comet')],
  ['Skill: SLINGSHOT', () => skillShot(['slingshot'], 0.25)],
  ['Skill: SLINGSHOT x2 + ORBIT', () => skillShot(['slingshot', 'slingshot', 'orbit'], 1.0)],
  ['Skill: EVENT HORIZON + LONG SHOT', () => skillShot(['eventHorizon', 'longShot'], 0.6, 40)],
  ['Skill: everything (capped 1.5)', () => skillShot(['slingshot', 'slingshot', 'slingshot', 'orbit', 'eventHorizon', 'longShot', 'bankShot'], 1.5, 45)],
  ['Skill: 3 fragments at once (one fanfare)', () => skillShot(['slingshot', 'bankShot'], 0.45, 12, 3, 20)],
  ['Skill: later fragment adds a kind', () => { skillShot(['slingshot'], 0.25, 20); later(900, () => { hit(1, 15, 0, 'trident'); emit({ type: 'skillShot', player: 0, kinds: ['slingshot', 'orbit'], bonus: 0.75, points: 11, x: 1540, y: 750 }); }); }],
  ['Skill: lava ticks (bonus only after first)', () => { skillShot(['slingshot'], 0.25, 8); for (let i = 1; i < 7; i++) later(i * 160, () => { hit(1, 3, 0, 'magma'); emit({ type: 'skillShot', player: 0, kinds: ['slingshot'], bonus: 0.25, points: 1, x: 1540, y: 750 }); }); }],
  ['Skill: CPU (P2) slingshot', () => { emit({ type: 'damage', target: 0, amount: 25, absorbed: 0, x: 380, y: 750, weapon: 'ember', direct: true, by: 1, scorer: 1, scoreAfter: 25 }); emit({ type: 'skillShot', player: 1, kinds: ['slingshot', 'eventHorizon'], bonus: 0.65, points: 16, x: 380, y: 750 }); }],
  ['Near miss', () => emit({ type: 'nearMiss', player: 0, x: 1500, y: 740, distance: 30 })],
  ['Near miss x3 (gated)', () => { for (let i = 0; i < 3; i++) later(i * 150, () => emit({ type: 'nearMiss', player: 0, x: 1500, y: 740, distance: 30 })); }],
];
for (const [label, fn] of skillActions) button(skillRow, label, fn, '#ffd36b');

const newRow = section('New weapons & variation');
for (const [label, fn] of newActions) button(newRow, label, fn, '#ff8a4c');

const evRow = section('Events');
const x = (): number => rx();
const events: [string, () => void][] = [
  ['roundStart', () => emit({ type: 'roundStart', round: 1, biome: state.biome, seed: 1 })],
  ['tankLanded (intro)', () => emit({ type: 'tankLanded', player: 0, x: 380, y: 760, fallDistance: 260, damage: 0, intro: true })],
  ['tankLanded (fall)', () => emit({ type: 'tankLanded', player: 1, x: 1540, y: 760, fallDistance: 90, damage: 12, intro: false })],
  ['turnStart P1', () => emit({ type: 'turnStart', player: 0, turn: 1, wind: state.wind, previousWind: 0, shotsLeft: [17, 17] })],
  ['turnStart P2 (cpu)', () => emit({ type: 'turnStart', player: 1, turn: 2, wind: state.wind, previousWind: 0, shotsLeft: [17, 17] })],
  ['weaponSelect', () => emit({ type: 'weaponSelect', player: 0, weapon: 'thunderhead' })],
  ['split', () => emit({ type: 'split', weapon: 'trident', x: x(), y: 300, count: 3 })],
  ['bounce skipper', () => emit({ type: 'bounce', weapon: 'skipper', x: x(), y: 760, speed: 420 })],
  ['ricochet ting', () => emit({ type: 'bounce', weapon: 'ricochet', x: x(), y: 760, speed: 520 })],
  ['lockOn', () => emit({ type: 'lockOn', x: x(), y: 300, target: 1 })],
  ['mound', () => emit({ type: 'mound', x: x(), y: 760, radius: 92 })],
  ['turnSkip', () => emit({ type: 'turnSkip', player: 1 })],
  ['lastShot', () => { fire('thunderhead'); emit({ type: 'lastShot', player: 0, weapon: 'thunderhead' }); }],
  ['score +4 (tick)', () => hit(1, 4, 0, 'magma')],
  ['score +15', () => hit(1, 15, 0)],
  ['score +35', () => hit(1, 35, 0, 'thunderhead')],
  ['score +70 (huge)', () => hit(1, 70, 0, 'singularity')],
  ['lava ticks ×8 (gathered + combo)', () => { for (let i = 0; i < 8; i++) later(i * 140, () => hit(1, 3, 0, 'magma')); }],
  ['self-hit +20 → rival', () => hit(0, 20, 0)],
  ['fall (no cause) → rival', () => hit(0, 8, null, 'fall')],
  ['shield hit (partial)', () => hit(1, 6, 0, 'ember', 14)],
  ['shield hit (full, no points)', () => hit(1, 0, 0, 'ember', 20)],
  ['shieldUp', () => emit({ type: 'shieldUp', target: 0, amount: 45 })],
  ['shieldBreak', () => emit({ type: 'shieldBreak', target: 1, x: 1540, y: 750 })],
  ['utility', () => emit({ type: 'utility', player: 0, weapon: 'aegis', x: 380, y: 750, amount: 30 })],
  ['lightning strike', () => emit({ type: 'lightning', x1: 1300, y1: 760, x2: 1540, y2: 750, target: 1 })],
  ['ground arc', () => emit({ type: 'lightning', x1: 1300, y1: 760, x2: 1350, y2: 780, target: null })],
  ['quake step', () => emit({ type: 'quake', x: x(), y: 760, step: 1 })],
  ['teleport', () => emit({ type: 'teleport', player: 0, fromX: 380, fromY: 760, toX: 1200, toY: 700 })],
  ['fizzle', () => emit({ type: 'fizzle', weapon: 'blink', x: x(), y: 400 })],
  ['crate spawn', () => emit({ type: 'crate', phase: 'spawn', id: 1, x: x(), y: -40, weapon: 'tesla', amount: 1, by: null })],
  ['crate land', () => emit({ type: 'crate', phase: 'land', id: 1, x: x(), y: 760, weapon: 'tesla', amount: 1, by: null })],
  ['crate collect', () => emit({ type: 'crate', phase: 'collect', id: 1, x: x(), y: 760, weapon: 'tesla', amount: 1, by: 0 })],
  ['dirtFall burst', () => { for (let i = 0; i < 8; i++) later(i * 125, () => emit({ type: 'dirtFall', x0: 900, x1: 1000, amount: 400 - i * 40 })); }],
  ['outOfBounds', () => emit({ type: 'outOfBounds', weapon: 'ember', x: 1990, y: 600 })],
  ['matchStart', () => emit({ type: 'matchStart', config: state.config })],
  ['turnEnd', () => emit({ type: 'turnEnd', player: 0 })],
  ['matchOver: you win', () => { setup(['human', 'cpu'], [412, 287]); matchOver(); audio.setMusic('victory'); }],
  ['matchOver: you lose', () => { setup(['human', 'cpu'], [198, 344]); matchOver(); audio.setMusic('defeat'); }],
  ['matchOver: draw', () => { setup(['human', 'cpu'], [300, 300]); matchOver(); audio.setMusic('defeat'); }],
  ['matchOver: duel (P2 wins)', () => { setup(['human', 'human'], [250, 310]); matchOver(); audio.setMusic('victory'); }],
  ['matchOver: duel draw', () => { setup(['human', 'human'], [222, 222]); matchOver(); audio.setMusic('victory'); }],
];
for (const [label, fn] of events) button(evRow, label, fn);

const uiRow = section('UI sounds');
const UI: UiSound[] = ['click', 'hover', 'select', 'back', 'tick', 'error', 'start', 'toggle', 'open', 'close', 'confirm'];
for (const u of UI) button(uiRow, u, () => audio.ui(u));

// ---- mixer ----
const vols = { master: 0.8, sfx: 0.9, music: 0.45 };
const mixer = document.getElementById('mixer') as HTMLElement;
function slider(label: string, min: number, max: number, step: number, value: number, fn: (v: number) => void): void {
  const l = document.createElement('label');
  l.innerHTML = `<span>${label}</span><input type="range" min="${min}" max="${max}" step="${step}" value="${value}"><output>${value}</output>`;
  const input = l.querySelector('input') as HTMLInputElement;
  const out = l.querySelector('output') as HTMLOutputElement;
  input.addEventListener('input', () => {
    const v = Number(input.value);
    out.textContent = String(v);
    fn(v);
  });
  mixer.appendChild(l);
}
slider('Master', 0, 1, 0.01, vols.master, v => { vols.master = v; audio.setVolumes(vols.master, vols.sfx, vols.music); });
slider('SFX', 0, 1, 0.01, vols.sfx, v => { vols.sfx = v; audio.setVolumes(vols.master, vols.sfx, vols.music); });
slider('Music', 0, 1, 0.01, vols.music, v => { vols.music = v; audio.setVolumes(vols.master, vols.sfx, vols.music); });
slider('Wind', -10, 10, 0.1, 0, v => { state.wind = v; state.config.wind = v === 0 ? 'off' : Math.abs(v) > 6 ? 'strong' : 'on'; });
slider('Time scale', 0.2, 1, 0.05, 1, v => { timeScale = v; });
slider('Blast radius', 10, 120, 1, radius, v => { radius = v; });
const mixRow = document.createElement('div');
mixRow.className = 'row';
mixRow.style.marginTop = '8px';
mixer.appendChild(mixRow);
let ducked = false;
button(mixRow, 'Duck', () => { ducked = !ducked; audio.setDucked(ducked); return ducked; });
button(mixRow, 'Kill-cam slow-mo', () => { timeScale = 0.3; later(1400, () => { timeScale = 1; }); });

// ---- unlock ----
const unlockBtn = document.getElementById('unlock') as HTMLButtonElement;
function markUnlocked(): void {
  unlockBtn.classList.add('done');
  unlockBtn.textContent = 'Audio on';
}
unlockBtn.addEventListener('click', () => { audio.unlock(); audio.setVolumes(vols.master, vols.sfx, vols.music); markUnlocked(); });

// ---- frame loop + meter ----
const meter = document.getElementById('meter') as HTMLCanvasElement;
const mctx = meter.getContext('2d') as CanvasRenderingContext2D;
const statsEl = document.getElementById('stats') as HTMLElement;
const peaks = new Float32Array(160);
let head = 0;
let maxVoices = 0;
let maxPeak = 0;
let last = performance.now();
let statT = 0;

function frame(now: number): void {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const sdt = dt * timeScale;
  stepProjectiles(sdt);
  for (const h of state.hazards) h.age += sdt;
  state.tanks[0].x += state.tanks[0].moveDir * 72 * sdt;
  if (state.tanks[0].x > 1500) state.tanks[0].x = 300;
  if (aimT >= 0) {
    aimT += dt;
    const t = state.tanks[1];
    t.angle = 135 - 40 * Math.sin(Math.min(1, aimT / 1.4) * Math.PI * 0.5) + 4 * Math.sin(aimT * 8) * Math.max(0, 1 - aimT);
    t.power = 40 + 35 * Math.min(1, aimT / 1.2);
    if (aimT > 1.6) { aimT = -1; state.cpuThinking = false; state.activePlayer = 0; }
  }
  audio.update(sdt, state, timeScale);

  const d = audio.debug();
  peaks[head] = d.peak;
  head = (head + 1) % peaks.length;
  maxVoices = Math.max(maxVoices, d.voices);
  maxPeak = Math.max(maxPeak, d.peak);
  drawMeter();
  statT += dt;
  if (statT > 0.2) {
    statT = 0;
    statsEl.textContent =
      `context      ${d.state}\nmusic        ${d.music}\nvoices       ${d.voices}  (max ${maxVoices})\n` +
      `groups       ${Object.entries(d.groups).map(([k, v]) => `${k}:${v}`).join(' ') || '-'}\n` +
      `loops live   ${d.loops}\npeak         ${d.peak.toFixed(3)}  (max ${maxPeak.toFixed(3)})\n` +
      `projectiles  ${state.projectiles.length}   hazards ${state.hazards.length}\nwind ${state.wind.toFixed(1)}   timeScale ${timeScale.toFixed(2)}`;
  }
  requestAnimationFrame(frame);
}

function drawMeter(): void {
  const w = meter.width, h = meter.height;
  mctx.clearRect(0, 0, w, h);
  // 0 dBFS line and -6 dB guide.
  mctx.fillStyle = 'rgba(255,255,255,0.06)';
  for (const db of [0, -6, -12, -24]) {
    const y = h - h * Math.pow(10, db / 20) * 0.9;
    mctx.fillRect(0, y, w, 1);
  }
  const bw = w / peaks.length;
  for (let i = 0; i < peaks.length; i++) {
    const v = peaks[(head + i) % peaks.length];
    const bh = Math.min(1, v) * h * 0.9;
    mctx.fillStyle = v > 0.98 ? '#ff5a5a' : v > 0.6 ? '#ffd166' : '#3fc1ff';
    mctx.globalAlpha = 0.35 + 0.65 * (i / peaks.length);
    mctx.fillRect(i * bw, h - bh, bw - 1, bh);
  }
  mctx.globalAlpha = 1;
}
requestAnimationFrame(frame);

// ---------------------------------------------------------------------------------------------
// Headless: exercise every API path and report bounds
// ---------------------------------------------------------------------------------------------

const wait = (ms: number): Promise<void> => new Promise(r => setTimeout(r, ms));

async function runAll(): Promise<Record<string, unknown>> {
  (window as unknown as Record<string, unknown>).__pin = true;
  audio.unlock();
  audio.setVolumes(0.8, 0.9, 0.45);
  markUnlocked();
  const msg = document.getElementById('msg') as HTMLElement;
  const log: string[] = [];
  maxVoices = 0;
  maxPeak = 0;
  for (const [, mode, biome] of musicModes) { audio.setMusic(mode, biome); await wait(120); }
  audio.setMusic('battle', 'cinder');
  for (const id of WEAPON_ORDER) { fire(id); await wait(40); }
  for (const k of KINDS) { explode(k, 20 + Math.random() * 80); await wait(40); }
  stack();
  for (const [, fn] of events) { fn(); await wait(30); }
  for (const u of UI) { audio.ui(u); await wait(15); }
  setWind('strong');
  fullShot('thunderhead'); twoShells(); drillShot(); sunbeam(); singularity(); tesla(); magma(); faultline(); starfall(); fireworks();
  toggleDrive(); cpuAim();
  audio.setDucked(true); await wait(300); audio.setDucked(false);
  timeScale = 0.3; await wait(800); timeScale = 1;
  await wait(2500);
  toggleDrive();
  log.push(`after scenarios: ${JSON.stringify(audio.debug())}`);
  // Gravity Well: both space beds, every body impact, slingshots, curving / orbiting flights.
  for (const b of SPACE_BIOME_IDS) { setSpace(true, b); await wait(400); }
  let slingMax = 0;
  for (const [, fn] of spaceActions) {
    fn();
    for (let i = 0; i < 4; i++) { await wait(25); slingMax = Math.max(slingMax, audio.debug().groups.sling ?? 0); }
  }
  await wait(3500);
  log.push(`space: ${JSON.stringify(audio.debug())} slingMax ${slingMax} bodies ${state.bodies.length} projectiles ${state.projectiles.length}`);
  // Comet, skill fanfares, bonus chimes and near misses (chime/score groups must stay within caps).
  let chimeMax = 0, scoreMax = 0;
  for (const [, fn] of skillActions) {
    fn();
    for (let i = 0; i < 6; i++) {
      await wait(60);
      const g = audio.debug().groups;
      chimeMax = Math.max(chimeMax, g.chime ?? 0);
      scoreMax = Math.max(scoreMax, g.score ?? 0);
    }
  }
  await wait(3500);
  log.push(`skill: ${JSON.stringify(audio.debug())} chimeMax ${chimeMax} scoreMax ${scoreMax}`);
  for (const p of [...state.projectiles]) removeProjectile(p);
  setSpace(false);
  spaceBtn.classList.remove('on');
  // New weapons, the variation pass and the wind settings: each path once, then all at once.
  const peakBefore = maxPeak;
  maxPeak = 0;
  const groupMax: Record<string, number> = {};
  const sample = (): void => { for (const [g, n] of Object.entries(audio.debug().groups)) groupMax[g] = Math.max(groupMax[g] ?? 0, n); };
  for (const [, fn] of newActions) {
    fn();
    for (let i = 0; i < 4; i++) { await wait(80); sample(); }
  }
  for (let i = 0; i < 40; i++) { await wait(100); sample(); }
  meteorRain(900); domino(600); hydra(); acidFlask(); caldera(); sinkhole(); rampart(); seekerLaser();
  for (let i = 0; i < 50; i++) { await wait(100); sample(); }
  const windOn = audio.debug().loopNames;
  setWind('off');
  await wait(2500);
  const windOffLoops = audio.debug().loopNames.join(',') + ' (was ' + windOn.join(',') + ')';
  log.push(`new weapons: ${JSON.stringify(audio.debug())} groupMax ${JSON.stringify(groupMax)} newPeak ${maxPeak.toFixed(3)} loopsAfterWindOff ${windOffLoops}`);
  maxPeak = Math.max(maxPeak, peakBefore);
  audio.setVolumes(0.5, 0.5, 0.5);
  audio.setMusic('victory'); await wait(500); audio.setMusic('defeat'); await wait(500); audio.setMusic('menu');
  setWind('off');
  await wait(5000);
  const end = audio.debug();
  msg.textContent = `runAll done · max voices ${maxVoices} · settled voices ${end.voices} · max peak ${maxPeak.toFixed(2)}`;
  return { maxVoices, maxPeak, slingMax, end, log };
}

const w = window as unknown as Record<string, unknown>;
w.__audio = audio;
w.__state = state;
w.__runAll = runAll;
w.__space = { setSpace, spaceShot, shootInto, explode, emit };
w.__new = Object.fromEntries(newActions);
w.__setWind = setWind;
(document.getElementById('runall') as HTMLButtonElement).addEventListener('click', () => { void runAll(); });

// Other engineers edit files constantly during development; Vite then full-reloads every page, which
// would kill a long headless run. While pinned, redirect those reloads to a non-existent page path.
w.__pin = false;
if (import.meta.hot) {
  import.meta.hot.on('vite:beforeFullReload', (payload: { path?: string }) => {
    if (w.__pin) payload.path = '/__audio-sandbox-pinned__.html';
  });
}
