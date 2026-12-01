// Sandbox: Gravity Well celestial bodies through the real renderer (lensing, field hint, aim guide).
// URL: ?biome=nebula|galaxy&seed=7&set=gen|all|gallery|hole|rings&nopost=1&stub=1&cpu=1&q=high|medium|low
//      &fire=angle,power (fires on load; &ff=seconds fast-forwards the flight) &zoom=x,y,z (close-up)
import { BIOMES, type BiomeId } from '../src/core/biomes.ts';
import { GRAVITY, MAX_SUBSTEP, WORLD_W } from '../src/core/constants.ts';
import { EventBus, type GameEvent } from '../src/core/events.ts';
import { muzzlePoint, muzzleVelocity } from '../src/core/geometry.ts';
import { bodyAccel, bodyAt } from '../src/core/gravity.ts';
import type { Vec2 } from '../src/core/math.ts';
import { DEFAULT_SETTINGS, type Quality, type Settings } from '../src/core/settings.ts';
import { TimeControl } from '../src/core/time.ts';
import type { GameState, GravityBody, GravityBodyKind, PlayerIndex, ProjectileState, TankState } from '../src/core/types.ts';
import { WEAPONS, startingAmmo } from '../src/core/weapons.ts';
import type { GameApi, RenderFrame } from '../src/contracts.ts';
import { RendererCore, type RenderModules } from '../src/render/core/rendererCore.ts';
import { DEFAULT_RENDER_MODULES } from '../src/render/renderer.ts';
import { generateBodies } from '../src/sim/bodies.ts';
import { generateTerrain } from '../src/sim/terrainGen.ts';
import { StubBackground, StubEntities, StubFx, StubTanks } from './render/stubs.ts';

const q = new URLSearchParams(location.search);
const biome = (q.get('biome') ?? 'galaxy') as BiomeId;
const seed = Number(q.get('seed') ?? 7);
const set = q.get('set') ?? 'all';

function makeTank(index: PlayerIndex, x: number, y: number, angle: number): TankState {
  return {
    index, x, y, vy: 0, airborne: false, fallStartY: y, tilt: 0, angle, power: 62, score: 0, damageTaken: 0, shield: 0, burn: 0,
    fuel: 240, alive: true, weapon: 'ember', ammo: startingAmmo(), moveDir: 0, treadPhase: 0, recoil: 0, hitFlash: 0,
    stats: { shots: 0, hits: 0, damageDealt: 0 },
  };
}

let nextBodyId = 1;
function body(kind: GravityBodyKind, x: number, y: number, radius: number, bseed: number, ring = false, tilt = 0.2): GravityBody {
  const density = { planet: 85, gasGiant: 48, moon: 120, blackHole: 0 }[kind];
  return { id: nextBodyId++, kind, x, y, radius, mu: kind === 'blackHole' ? 2.4e7 : density * radius ** 3, seed: bseed, ring, tilt };
}

function bodySet(name: string, s: number, st: GameState): GravityBody[] {
  nextBodyId = 1;
  switch (name) {
    case 'gen':
      return generateBodies(s, st.terrain, [st.tanks[0].x, st.tanks[1].x]);
    case 'hole':
      return [body('blackHole', 960, 360, 17, s, false, 0.25)];
    case 'rings':
      return [body('gasGiant', 700, 380, 74, s, true, -0.3), body('gasGiant', 1250, 330, 62, s + 3, true, 0.35)];
    case 'gallery': {
      const out: GravityBody[] = [];
      for (let i = 0; i < 6; i++) out.push(body('planet', 260 + i * 280, 230, 48, s * 31 + i * 7919));
      for (let i = 0; i < 4; i++) out.push(body('gasGiant', 330 + i * 420, 470, 66, s * 17 + i * 104729, i % 2 === 0, (i - 1.5) * 0.25));
      for (let i = 0; i < 3; i++) out.push(body('moon', 600 + i * 360, 650, 22, s * 13 + i * 31));
      return out;
    }
    default:
      return [
        body('planet', 520, 330, 50, s * 3 + 1),
        body('gasGiant', 1380, 300, 72, s * 5 + 2, true, -0.28),
        body('moon', 760, 560, 22, s * 7 + 3),
        body('blackHole', 1000, 230, 16, s * 11 + 4, false, 0.22),
      ];
  }
}

function makeState(b: BiomeId, s: number): GameState {
  const def = BIOMES[b];
  const { terrain, spawns } = generateTerrain(def, s);
  const tanks: [TankState, TankState] = [
    makeTank(0, spawns[0], terrain.surfaceY(spawns[0]), 52),
    makeTank(1, spawns[1], terrain.surfaceY(spawns[1]), 128),
  ];
  const st: GameState = {
    config: {
      players: [{ name: 'You', kind: q.has('cpu') ? 'cpu' : 'human', difficulty: 'normal' }, { name: 'Vortex', kind: 'cpu', difficulty: 'normal' }],
      mode: 'gravity', biome: b, crates: false, seed: s, attract: q.has('attract'),
    },
    phase: 'aiming', phaseTime: 0.8, paused: false, round: 1, turn: 1, activePlayer: 0, biome: b, seed: s,
    wind: 0, gravity: GRAVITY * def.gravityScale, terrain, tanks,
    projectiles: [], hazards: [], crates: [], bodies: [], matchWinner: null, cpuThinking: false, nextId: 1,
  };
  st.bodies = bodySet(set, s, st);
  return st;
}

let state = makeState(biome, seed);
const bus = new EventBus();
const acc: Vec2 = { x: 0, y: 0 };

/** One fixed substep of gravity-aware integration (semi-implicit Euler like the sim). */
function step(p: { x: number; y: number; vx: number; vy: number }, g: number, h: number): void {
  bodyAccel(state.bodies, p.x, p.y, acc);
  p.vx += acc.x * h;
  p.vy += (acc.y + g) * h;
  p.x += p.vx * h;
  p.y += p.vy * h;
}

function trace(tank: TankState, maxLength: number): Vec2[] {
  const m = muzzlePoint(tank), v = muzzleVelocity(tank.angle, tank.power);
  const p = { x: m.x, y: m.y, vx: v.x, vy: v.y };
  const out: Vec2[] = [{ x: p.x, y: p.y }];
  const g = state.gravity * WEAPONS[tank.weapon].gravityScale;
  let len = 0, run = 0;
  for (let i = 0; i < 20 / MAX_SUBSTEP && len < maxLength; i++) {
    const x0 = p.x, y0 = p.y;
    step(p, g, MAX_SUBSTEP);
    const d = Math.hypot(p.x - x0, p.y - y0);
    len += d; run += d;
    if (state.terrain.isSolid(p.x, p.y) || bodyAt(state.bodies, p.x, p.y) || p.x < -400 || p.x > WORLD_W + 400 || p.y > 1300) { out.push({ x: p.x, y: p.y }); break; }
    if (run >= 8) { out.push({ x: p.x, y: p.y }); run = 0; }
  }
  return out;
}

const ghost: Vec2[][] = [[], []];
const game = {
  get state() { return state; },
  events: bus,
  aimGuide: (len: number) => trace(state.tanks[state.activePlayer], len),
  lastShotPath: (p: PlayerIndex) => ghost[p],
} as unknown as GameApi;

const time = new TimeControl();
const modules: RenderModules = q.has('stub')
  ? { background: () => new StubBackground(), tanks: () => new StubTanks(), entities: () => new StubEntities(), fx: h => new StubFx(h), postfx: () => null }
  : DEFAULT_RENDER_MODULES;
const stage = document.getElementById('stage')!;
const renderer = new RendererCore(stage, time, modules);
const settings: Settings = {
  ...DEFAULT_SETTINGS, quality: (q.get('q') ?? 'high') as Quality, postFx: !q.has('nopost'), aimGuide: q.has('full') ? 'full' : 'short',
};
renderer.applySettings(settings);
renderer.onRoundStart(state);
bus.on(e => renderer.handleEvent(e, state));
const emit = (e: GameEvent): void => bus.emit(e);

function fire(angle?: number, power?: number): void {
  const t = state.tanks[state.activePlayer];
  if (angle !== undefined) t.angle = angle;
  if (power !== undefined) t.power = power;
  const m = muzzlePoint(t), v = muzzleVelocity(t.angle, t.power);
  state.projectiles.push({
    id: state.nextId++, weapon: t.weapon, owner: t.index, x: m.x, y: m.y, vx: v.x, vy: v.y, age: 0, mode: 'ballistic',
    bounces: 0, fragment: false, rotation: 0, data: {},
  } as ProjectileState);
  ghost[t.index] = trace(t, 6000).filter((_, i) => i % 2 === 0);
  emit({ type: 'fire', player: t.index, weapon: t.weapon, x: m.x, y: m.y, angle: t.angle, power: t.power });
  state.phase = 'flight';
}

function stepSim(dt: number): void {
  state.phaseTime += dt;
  const n = Math.max(1, Math.ceil(dt / MAX_SUBSTEP));
  const h = dt / n;
  for (const p of state.projectiles) {
    const g = state.gravity * WEAPONS[p.weapon].gravityScale;
    for (let i = 0; i < n && !p.data.dead; i++) {
      step(p, g, h);
      p.age += h;
      const hit = bodyAt(state.bodies, p.x, p.y);
      if (hit) {
        p.data.dead = 1;
        emit({ type: 'bodyImpact', bodyId: hit.id, kind: hit.kind, x: p.x, y: p.y, weapon: p.weapon, owner: p.owner });
      } else if (state.terrain.isSolid(p.x, p.y)) {
        p.data.dead = 1;
        const w = WEAPONS[p.weapon];
        state.terrain.carveCircle(p.x, p.y, w.radius, 1);
        emit({ type: 'explosion', weapon: p.weapon, kind: w.explosion, x: p.x, y: p.y, radius: w.radius, owner: 0, primary: true });
      } else if (p.y > 1300 || p.x < -600 || p.x > WORLD_W + 600 || p.age > 20) p.data.dead = 1;
    }
  }
  if (state.projectiles.some(p => p.data.dead)) {
    state.projectiles = state.projectiles.filter(p => !p.data.dead);
    if (!state.projectiles.length) { state.phase = 'aiming'; state.phaseTime = 0; }
  }
  if (state.terrain.settling) state.terrain.settle(dt);
}

let simPaused = false;
const frame: RenderFrame = { time: 0, realDt: 0, dt: 0, settings, showAimGuide: true, attract: state.config.attract };
let last = performance.now();
const t0 = last;
const info = document.getElementById('info')!;
let infoClock = 0;
function tick(now: number): void {
  const realDt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const dt = time.step(realDt);
  if (!simPaused) stepSim(dt);
  frame.time = (now - t0) / 1000;
  frame.realDt = realDt;
  frame.dt = dt;
  frame.showAimGuide = state.phase === 'aiming' && state.config.players[state.activePlayer].kind === 'human';
  renderer.render(state, game, frame);
  infoClock += realDt;
  if (infoClock > 0.5) {
    infoClock = 0;
    const s = renderer.stats();
    info.textContent = `${BIOMES[state.biome].name} · ${state.bodies.length} bodies · ${s.fps} fps · ${s.frameMs} ms · q=${renderer.quality} · post=${s.postFx}`;
  }
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);

if (q.has('zoom')) {
  // Close-up: hold a camera focus punch-in on a world point (&zoom=x,y,z).
  const [zx, zy, zz] = q.get('zoom')!.split(',').map(Number);
  renderer.hooks.focus(zx, zy, zz || 2.5, 1e6);
}

if (q.has('fire')) {
  const [a, pw] = q.get('fire')!.split(',').map(Number);
  fire(a, pw);
  const ff = Number(q.get('ff') ?? 0);
  for (let t = 0; t < ff; t += 1 / 60) stepSim(1 / 60);
}

Object.assign(window, {
  __b: {
    renderer, get state() { return state; }, fire, emit, time, trace,
    setSet: (name: string, s = seed) => { state = makeState(state.biome, s); state.bodies = bodySet(name, s, state); renderer.onRoundStart(state); },
    pause: (p: boolean) => { simPaused = p; },
    settings: (patch: Partial<Settings>) => { Object.assign(settings, patch); renderer.applySettings(settings); },
  },
});
