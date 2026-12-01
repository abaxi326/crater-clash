// Sandbox: Gravity Well effects + projectile trails. Real flight integration (stepFlight + bodyAccel)
// over a space biome with hand-placed bodies; emits bodyImpact / slingshot like the sim does.
//   ?scene=planet|moon|gas|blackhole|sling|orbit|all · ?biome=nebula|galaxy · ?quality= · ?rm=1
//   Skill-shot / comet scenes: ?scene=comet|skill|merge|nearmiss|stack (mock damage / skillShot / nearMiss events).
//   window.__sp.seek(t) replays deterministically to t and freezes; __sp.look(x, y, zoom).
// Bodies are drawn as simple placeholders here (the real body art lives in the background renderer).
import { BIOMES, type BiomeId } from '../src/core/biomes.ts';
import { FUEL_PER_GAME, GRAVITY, PROJECTILE_MAX_AGE_GRAVITY, SLINGSHOT_RANGE, WORLD_H, WORLD_W } from '../src/core/constants.ts';
import type { GameEvent } from '../src/core/events.ts';
import type { Quality } from '../src/core/settings.ts';
import type { GameState, GravityBody, GravityBodyKind, ProjectileState, SkillKind, TankState } from '../src/core/types.ts';
import { tankCenter } from '../src/core/geometry.ts';
import { TEAMS } from '../src/core/teams.ts';
import { WEAPONS, startingAmmo, type WeaponId } from '../src/core/weapons.ts';
import { GRAVITY_SOFTENING } from '../src/core/constants.ts';
import type { FxHooks, ViewInfo } from '../src/contracts.ts';
import { generateTerrain } from '../src/sim/terrainGen.ts';
import type { Terrain } from '../src/sim/terrain.ts';
import { stepFlight } from '../src/sim/physics.ts';
import { Fx } from '../src/render/fx.ts';
import { EntityRenderer } from '../src/render/entities.ts';
import { BodyRenderer } from '../src/render/bodies.ts';

const params = new URLSearchParams(location.search);
const biomeId = (params.get('biome') ?? 'nebula') as BiomeId;
const quality = (params.get('quality') ?? 'high') as Quality;
const reducedMotion = params.get('rm') === '1';
const sceneName = params.get('scene') ?? 'all';
const seed = Number(params.get('seed') ?? 11);
/** ?art=0 draws placeholder discs instead of the real body renderer. */
const realArt = params.get('art') !== '0';
const bodyArt = new BodyRenderer();
let camX = WORLD_W / 2, camY = WORLD_H / 2, zoom = 1;

const canvas = document.getElementById('c') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;
const hud = document.getElementById('hud')!;

// --- Hooks ---------------------------------------------------------------------------------
let trauma = 0, flashA = 0, flashC = '#ffffff';
const rings: { x: number; y: number; t: number; s: number }[] = [];
const hooks: FxHooks = {
  shake: (t) => { trauma = Math.min(1, trauma + t); },
  shockwave: (x, y, s) => { rings.push({ x, y, t: 0, s }); },
  chroma: () => {},
  flash: (c, i) => { flashC = c; flashA = Math.max(flashA, i); },
  hitStop: () => {},
  slowMo: (sc, secs) => { timeScale = sc; slowLeft = secs; hookLog.push(`slowMo ${sc} ${secs}s`); },
  focus: (x, y, z, secs) => { hookLog.push(`focus ${Math.round(x)},${Math.round(y)} ×${z} ${secs}s`); },
};
let timeScale = 1, slowLeft = 0;
const hookLog: string[] = [];

// --- World ---------------------------------------------------------------------------------
const mu = (kind: GravityBodyKind, r: number): number =>
  kind === 'blackHole' ? 2.4e7 : (kind === 'planet' ? 85 : kind === 'gasGiant' ? 48 : 120) * r * r * r;
function body(id: number, kind: GravityBodyKind, x: number, y: number, radius: number, ring = false): GravityBody {
  return { id, kind, x, y, radius, mu: mu(kind, radius), seed: id * 3 + 1, ring, tilt: -0.25 };
}
const BODIES: GravityBody[] = [
  body(1, 'planet', 520, 420, 48),
  body(2, 'gasGiant', 960, 330, 72, true),
  body(3, 'moon', 1330, 470, 22),
  body(4, 'blackHole', 1610, 300, 16),
];

let terrain: Terrain;
let state: GameState;
let fx: Fx;
let ents: EntityRenderer;
const terrainCanvas = document.createElement('canvas');
terrainCanvas.width = WORLD_W; terrainCanvas.height = WORLD_H;
const tctx = terrainCanvas.getContext('2d')!;
const terrainImg = tctx.createImageData(WORLD_W, WORLD_H);

function makeTank(index: 0 | 1, x: number): TankState {
  return {
    index, x, y: terrain.surfaceY(x, 0), vy: 0, airborne: false, fallStartY: 0, tilt: 0, angle: index === 0 ? 50 : 130, power: 60,
    score: 0, damageTaken: 0, shield: 0, burn: 0, fuel: FUEL_PER_GAME, alive: true, weapon: 'ember', ammo: startingAmmo(),
    moveDir: 0, treadPhase: 0, recoil: 0, hitFlash: 0, stats: { shots: 0, hits: 0, damageDealt: 0, skillPoints: 0, bestShot: null },
  };
}

function buildWorld(): void {
  const gen = generateTerrain(BIOMES[biomeId], seed);
  terrain = gen.terrain;
  terrain.markAllDirty();
  state = {
    config: { players: [{ name: 'A', kind: 'human', difficulty: 'normal' }, { name: 'B', kind: 'cpu', difficulty: 'normal' }], mode: 'gravity', biome: biomeId, crates: false, seed, attract: false },
    phase: 'flight', phaseTime: 0, paused: false, round: 1, turn: 1, activePlayer: 0, biome: biomeId, seed,
    wind: 0, gravity: GRAVITY * BIOMES[biomeId].gravityScale, terrain, tanks: [makeTank(0, gen.spawns[0]), makeTank(1, gen.spawns[1])],
    projectiles: [], hazards: [], crates: [], bodies: BODIES.map((b) => ({ ...b })), matchWinner: null, cpuThinking: false, nextId: 1,
  };
  fx = new Fx(hooks);
  fx.setQuality(quality, reducedMotion);
  ents = new EntityRenderer();
  bodyArt.sync(state.bodies, quality);
  bodyArt.bakeAll();
  emit({ type: 'roundStart', round: 1, biome: biomeId, seed });
}

const evLog: string[] = [];
function emit(e: GameEvent): void {
  if (e.type !== 'roundStart') evLog.push(`${simTime.toFixed(2)} ${e.type} ${'x' in e ? `${Math.round(e.x)},${Math.round(e.y)}` : ''}`);
  fx.handleEvent(e, state);
  ents.handleEvent(e, state);
  bodyArt.handleEvent(e);
}

// --- Mock projectile flight (mirrors sim/weapons.ts body handling) --------------------------
const SUB = 1 / 240;
function launch(weapon: WeaponId, x: number, y: number, vx: number, vy: number, owner: 0 | 1 = 0): void {
  const p: ProjectileState = { id: state.nextId++, weapon, owner, x, y, vx, vy, age: 0, mode: 'ballistic', bounces: 0, fragment: false, rotation: 0, data: {} };
  state.projectiles.push(p);
}
/** Launch at (x, y) aimed at body b's centre offset sideways by `miss` px, at `speed`. */
function shootAt(weapon: WeaponId, b: GravityBody, dist: number, angDeg: number, speed: number, miss: number): void {
  const a = angDeg * Math.PI / 180;
  const x = b.x + Math.cos(a) * dist, y = b.y + Math.sin(a) * dist;
  let dx = b.x - x, dy = b.y - y;
  const l = Math.hypot(dx, dy);
  dx /= l; dy /= l;
  const tx = b.x - dy * miss, ty = b.y + dx * miss;
  let ux = tx - x, uy = ty - y;
  const ul = Math.hypot(ux, uy);
  ux /= ul; uy /= ul;
  launch(weapon, x, y, ux * speed, uy * speed);
}
/** Near-circular orbit around b at distance d. */
function orbit(weapon: WeaponId, b: GravityBody, d: number, angDeg: number, k = 1): void {
  const a = angDeg * Math.PI / 180;
  const s = b.radius * GRAVITY_SOFTENING;
  const acc = b.mu * d / Math.pow(d * d + s * s, 1.5);
  const v = Math.sqrt(acc * d) * k;
  launch(weapon, b.x + Math.cos(a) * d, b.y + Math.sin(a) * d, -Math.sin(a) * v, Math.cos(a) * v);
}

function stepProjectiles(dt: number): void {
  const ps = state.projectiles;
  for (let i = ps.length - 1; i >= 0; i--) {
    const p = ps[i];
    const ay = state.gravity * WEAPONS[p.weapon].gravityScale * (orbitMode ? 0 : 1);
    let dead = false;
    for (let t = 0; t < dt - 1e-6 && !dead; t += SUB) {
      stepFlight(p, 0, ay, state.bodies, SUB);
      for (let bi = 0; bi < state.bodies.length; bi++) {
        const b = state.bodies[bi];
        const dx = p.x - b.x, dy = p.y - b.y, d = Math.hypot(dx, dy);
        const bit = 1 << bi;
        if (d <= b.radius) {
          emit({ type: 'bodyImpact', bodyId: b.id, kind: b.kind, x: b.x + dx / d * b.radius, y: b.y + dy / d * b.radius, weapon: p.weapon, owner: 0 });
          dead = true; break;
        }
        if (d <= b.radius * SLINGSHOT_RANGE && !((p.data.sling ?? 0) & bit)) {
          p.data.sling = (p.data.sling ?? 0) | bit;
          emit({ type: 'slingshot', bodyId: b.id, x: p.x, y: p.y, speed: Math.hypot(p.vx, p.vy) });
        }
      }
      if (!dead && terrain.isSolid(p.x, p.y)) {
        const w = WEAPONS[p.weapon];
        terrain.carveCircle(p.x, p.y, w.radius, 1);
        emit({ type: 'explosion', weapon: p.weapon, kind: w.explosion, x: p.x, y: p.y, radius: w.radius, owner: p.owner, primary: true });
        dead = true;
      }
    }
    p.age += dt;
    p.rotation += dt * 8;
    if (dead || p.age > PROJECTILE_MAX_AGE_GRAVITY || p.x < -400 || p.x > WORLD_W + 400 || p.y > WORLD_H + 200) ps.splice(i, 1);
  }
}

// --- Mock score events (skill shots, near misses) -------------------------------------------
const T = (i: 0 | 1): TankState => state.tanks[i];
function blastNear(target: 0 | 1, dx: number, dy: number, weapon: WeaponId = 'ember', owner: 0 | 1 = 0): void {
  const c = tankCenter(T(target));
  const w = WEAPONS[weapon];
  emit({ type: 'explosion', weapon, kind: w.explosion, x: c.x + dx, y: c.y + dy, radius: w.radius || 40, owner, primary: true });
}
function hit(target: 0 | 1, amount: number, direct = false, weapon: WeaponId = 'ember'): void {
  const c = tankCenter(T(target));
  const scorer = (1 - target) as 0 | 1;
  T(target).damageTaken += amount;
  T(scorer).score += amount;
  emit({ type: 'damage', target, amount, absorbed: 0, x: c.x, y: c.y, weapon, direct, by: scorer, scorer, scoreAfter: T(scorer).score });
}
function skill(player: 0 | 1, kinds: SkillKind[], bonus: number, points: number): void {
  const c = tankCenter(T((1 - player) as 0 | 1));
  T(player).score += points;
  emit({ type: 'skillShot', player, kinds, bonus, points, x: c.x, y: c.y });
}
function nearMiss(player: 0 | 1, dx: number, dy: number, distance: number): void {
  const c = tankCenter(T((1 - player) as 0 | 1));
  blastNear((1 - player) as 0 | 1, dx, dy, 'ember', player);
  emit({ type: 'nearMiss', player, x: c.x + dx, y: c.y + dy, distance });
}
/** Comet fired by player 0 at `power` (registers its launch speed), then placed at (x, y) with velocity. */
function comet(power: number, x: number, y: number, vx: number, vy: number): void {
  emit({ type: 'fire', player: 0, weapon: 'comet', x, y, angle: 45, power });
  launch('comet', x, y, vx, vy);
}

// --- Scenes ---------------------------------------------------------------------------------
interface Cue { at: number; fn: () => void }
let cues: Cue[] = [];
let orbitMode = false;
const B = (id: number): GravityBody => state.bodies.find((b) => b.id === id)!;
const SCENES: Record<string, { length: number; run(at: (t: number, fn: () => void) => void): void }> = {
  planet: { length: 3.2, run(at) {
    at(0.1, () => shootAt('ember', B(1), 160, -150, 380, 10));
    at(1.2, () => shootAt('thunderhead', B(1), 170, -40, 360, -6));
  } },
  moon: { length: 2.6, run(at) {
    at(0.1, () => shootAt('trident', B(3), 140, -120, 340, 4));
  } },
  gas: { length: 3.2, run(at) {
    at(0.1, () => shootAt('magma', B(2), 190, -160, 360, 14));
    at(1.3, () => shootAt('ricochet', B(2), 190, -20, 380, -20));
  } },
  blackhole: { length: 3, run(at) {
    at(0.1, () => shootAt('singularity', B(4), 170, -150, 260, 6));
    at(1.4, () => shootAt('ember', B(4), 200, 160, 300, -4));
  } },
  sling: { length: 3.2, run(at) {
    at(0.1, () => shootAt('trident', B(1), 260, 180, 520, 90));
    at(0.2, () => shootAt('starfall', B(2), 300, 200, 560, 125));
    at(0.3, () => shootAt('seeker', B(4), 260, 200, 520, 60));
  } },
  comet: { length: 5.5, run(at) {
    // Slingshot showcase (tail lengthens with speed, flares and turns gold after the pass).
    at(0.1, () => { emit({ type: 'fire', player: 0, weapon: 'comet', x: 0, y: 0, angle: 45, power: 40 }); shootAt('comet', B(1), 300, 200, 520, 100); });
    // Supercharged impact (launched slow, arrives fast) onto the rival's rock.
    at(1.6, () => { state.projectiles.length = 0; const c = tankCenter(T(0)); comet(25, c.x - 150, c.y - 450, 60, 1100); });
    // Weak impact (launched hard, arrives slow) onto the shooter's rock.
    at(3.4, () => { const c = tankCenter(T(0)); comet(100, c.x + 120, c.y - 200, -150, 420); });
  } },
  skill: { length: 3.6, run(at) {
    at(0.1, () => { blastNear(1, -6, 4, 'comet'); hit(1, 28, true, 'comet'); skill(0, ['slingshot', 'slingshot'], 0.5, 14); });
  } },
  merge: { length: 4.2, run(at) {
    at(0.1, () => { blastNear(1, -20, 0, 'starfall'); hit(1, 14); skill(0, ['slingshot'], 0.25, 4); });
    at(0.4, () => { blastNear(1, 18, -4, 'starfall'); hit(1, 12); skill(0, ['slingshot', 'orbit'], 1.0, 12); });
    at(0.75, () => { blastNear(1, 2, 6, 'starfall'); hit(1, 10, true); skill(0, ['slingshot', 'orbit', 'longShot'], 1.2, 12); });
  } },
  nearmiss: { length: 2.6, run(at) {
    at(0.1, () => nearMiss(0, -95, 10, 32));
    at(1.3, () => nearMiss(1, 90, -20, 18));
  } },
  stack: { length: 4, run(at) {
    at(0.1, () => { blastNear(1, 0, 0, 'thunderhead'); hit(1, 36, true, 'thunderhead'); skill(0, ['eventHorizon', 'longShot', 'bankShot'], 0.8, 29); });
    at(0.3, () => { hit(1, 6, false, 'magma'); });
    at(0.5, () => { blastNear(0, 0, 0, 'ember', 1); hit(0, 20, true); skill(1, ['bankShot'], 0.2, 4); });
    at(0.6, () => nearMiss(1, -100, 0, 40));
  } },
  orbit: { length: 4.5, run(at) {
    at(0, () => { orbitMode = true; });
    at(0.05, () => orbit('starfall', B(1), 80, 180));
    at(0.05, () => orbit('thunderhead', B(2), 125, 90, 0.95));
    at(0.05, () => orbit('trident', B(4), 55, 180));
    at(0.05, () => orbit('ricochet', B(4), 95, 0, 1.15));
    at(0.05, () => orbit('fireworks', B(3), 45, 270));
    at(4.4, () => { orbitMode = false; });
  } },
};

let simTime = 0, realTime = 0, frozen = false, length = 0;
function loadScene(): void {
  buildWorld();
  evLog.length = 0;
  cues = []; simTime = 0; timeScale = 1; slowLeft = 0; hookLog.length = 0; trauma = 0; flashA = 0; rings.length = 0; orbitMode = false;
  const list = sceneName === 'all' ? Object.keys(SCENES) : [sceneName];
  let off = 0;
  for (const n of list) {
    const sc = SCENES[n];
    if (!sc) continue;
    sc.run((t, fn) => cues.push({ at: off + t, fn }));
    off += sc.length;
  }
  length = off;
  cues.sort((a, b) => a.at - b.at);
}

const STEP = 1 / 60;
function step(dt: number): void {
  simTime += dt;
  while (cues.length && cues[0].at <= simTime) cues.shift()!.fn();
  stepProjectiles(dt);
  terrain.settle(dt);
  fx.update(dt, state);
  ents.update(dt, state);
  bodyArt.update(dt);
  trauma = Math.max(0, trauma - dt * 1.6);
  flashA = Math.max(0, flashA - dt * 2.5);
  for (const r of rings) r.t += dt;
  for (let i = rings.length - 1; i >= 0; i--) if (rings[i].t > 0.6) rings.splice(i, 1);
}

// --- Rendering -----------------------------------------------------------------------------
function resize(): void {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(window.innerWidth * dpr);
  canvas.height = Math.round(window.innerHeight * dpr);
}
window.addEventListener('resize', resize);
resize();

const view: ViewInfo = { left: 0, top: 0, right: WORLD_W, bottom: WORLD_H, scale: 1, cw: 0, ch: 0, dpr: 1, time: 0, dt: 0, quality, reducedMotion };
const STARS: number[] = [];
for (let i = 0; i < 260; i++) STARS.push(Math.random() * WORLD_W, Math.random() * WORLD_H, Math.random());

/** Placeholder body art (the real renderer is owned elsewhere). */
function drawBodies(): void {
  if (realArt) { bodyArt.draw(ctx, view, true); return; }
  for (const b of state.bodies) {
    if (b.kind === 'blackHole') {
      const g = ctx.createRadialGradient(b.x, b.y, b.radius * 0.8, b.x, b.y, b.radius * 4);
      g.addColorStop(0, 'rgba(255,170,90,0.9)'); g.addColorStop(0.3, 'rgba(180,90,255,0.35)'); g.addColorStop(1, 'rgba(120,60,255,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(b.x, b.y, b.radius * 4, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#000'; ctx.beginPath(); ctx.arc(b.x, b.y, b.radius, 0, Math.PI * 2); ctx.fill();
      continue;
    }
    const base = b.kind === 'planet' ? '#c9825a' : b.kind === 'moon' ? '#a9a6b8' : '#f2b98a';
    const g = ctx.createRadialGradient(b.x - b.radius * 0.4, b.y - b.radius * 0.4, b.radius * 0.1, b.x, b.y, b.radius);
    g.addColorStop(0, '#ffffff'); g.addColorStop(0.15, base); g.addColorStop(1, '#1a1222');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(b.x, b.y, b.radius, 0, Math.PI * 2); ctx.fill();
    if (b.kind === 'gasGiant') {
      ctx.save(); ctx.beginPath(); ctx.arc(b.x, b.y, b.radius, 0, Math.PI * 2); ctx.clip();
      ctx.globalAlpha = 0.25; ctx.fillStyle = '#7a4a3a';
      for (let k = -3; k <= 3; k++) ctx.fillRect(b.x - b.radius, b.y + k * b.radius * 0.28, b.radius * 2, b.radius * 0.1);
      ctx.restore(); ctx.globalAlpha = 1;
    }
    // Faint pull halo at SLINGSHOT_RANGE.
    ctx.strokeStyle = 'rgba(200,190,255,0.12)'; ctx.setLineDash([4, 8]); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(b.x, b.y, b.radius * SLINGSHOT_RANGE, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
  }
}

function render(): void {
  const cw = canvas.width, ch = canvas.height;
  const scale = Math.min(cw / WORLD_W, ch / WORLD_H) * zoom;
  const sh = reducedMotion ? 0 : trauma * trauma * 20 * scale;
  const ox = cw / 2 - camX * scale + Math.sin(realTime * 61) * sh, oy = ch / 2 - camY * scale + Math.cos(realTime * 53) * sh;
  view.left = -ox / scale; view.top = -oy / scale; view.right = (cw - ox) / scale; view.bottom = (ch - oy) / scale;
  view.dt = STEP; view.scale = scale; view.cw = cw; view.ch = ch; view.time = realTime;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const pal = BIOMES[biomeId].palette;
  const sky = ctx.createLinearGradient(0, 0, 0, ch);
  sky.addColorStop(0, pal.sky[0]); sky.addColorStop(0.6, pal.sky[1]); sky.addColorStop(1, pal.sky[2]);
  ctx.fillStyle = sky; ctx.fillRect(0, 0, cw, ch);
  ctx.setTransform(scale, 0, 0, scale, ox, oy);
  ctx.fillStyle = '#ffffff';
  for (let i = 0; i < STARS.length; i += 3) { ctx.globalAlpha = 0.25 + 0.6 * STARS[i + 2]; ctx.fillRect(STARS[i], STARS[i + 1], 1.6, 1.6); }
  ctx.globalAlpha = 1;
  drawBodies();
  const rect = terrain.takeDirty();
  if (rect) {
    terrain.writeRGBA({ x0: 0, y0: 0, x1: WORLD_W, y1: WORLD_H }, terrainImg.data);
    tctx.putImageData(terrainImg, 0, 0, rect.x0, rect.y0, rect.x1 - rect.x0, rect.y1 - rect.y0);
  }
  ctx.drawImage(terrainCanvas, 0, 0);
  for (const t of state.tanks) {
    const c = tankCenter(t);
    ctx.fillStyle = TEAMS[t.index].primary;
    ctx.strokeStyle = '#0b0d14'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.roundRect(c.x - 34, c.y - 14, 68, 30, 8); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.arc(c.x, c.y - 14, 13, Math.PI, 0); ctx.fill(); ctx.stroke();
  }
  fx.drawBack(ctx, view, state);
  ents.drawProjectiles(ctx, state, view);
  fx.drawFront(ctx, view, state);
  ctx.globalCompositeOperation = 'lighter';
  for (const L of fx.lights()) {
    const g = ctx.createRadialGradient(L.x, L.y, 0, L.x, L.y, L.radius);
    g.addColorStop(0, hexA(L.color, Math.min(0.35, L.intensity * 0.14)));
    g.addColorStop(1, hexA(L.color, 0));
    ctx.fillStyle = g;
    ctx.fillRect(L.x - L.radius, L.y - L.radius, L.radius * 2, L.radius * 2);
  }
  ctx.globalCompositeOperation = 'source-over';
  for (const r of rings) {
    ctx.strokeStyle = `rgba(255,255,255,${(0.25 * (1 - r.t / 0.6) * r.s).toFixed(3)})`;
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(r.x, r.y, 20 + r.t * 400, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (flashA > 0) {
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = hexA(flashC, flashA * 0.4);
    ctx.fillRect(0, 0, cw, ch);
    ctx.globalCompositeOperation = 'source-over';
  }
  const st = fx.debugStats();
  hud.textContent = `fx · Gravity Well · ${sceneName} · t=${simTime.toFixed(2)}/${length.toFixed(1)}  particles ${st.particles}/${st.capacity}  effects ${st.effects}  projectiles ${state.projectiles.length}  ${quality}${reducedMotion ? ' rm' : ''}${timeScale < 1 ? `  SLOW-MO ×${timeScale}` : ''}
${hookLog.slice(-3).join('  ')}`;
}

function hexA(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
}

let last = performance.now();
let acc = 0;
function frame(now: number): void {
  const realDt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (!frozen) {
    acc += realDt;
    while (acc >= STEP) {
      acc -= STEP; realTime += STEP;
      step(STEP * timeScale);
      if (slowLeft > 0 && (slowLeft -= STEP) <= 0) timeScale = 1;
    }
    if (simTime > length + 1.5) loadScene();
  }
  render();
  requestAnimationFrame(frame);
}

loadScene();
requestAnimationFrame(frame);

(window as unknown as { __sp: unknown }).__sp = {
  seek(t: number) {
    loadScene();
    frozen = true;
    // Render every step: skill callouts animate in real time on draw.
    while (simTime < t) {
      realTime += STEP;
      step(STEP * timeScale);
      if (slowLeft > 0 && (slowLeft -= STEP) <= 0) timeScale = 1;
      render();
    }
    render();
    return { simTime, particles: fx.particleCount(), projectiles: state.projectiles.length };
  },
  play() { frozen = false; },
  look(x: number, y: number, z = 1) { camX = x; camY = y; zoom = z; render(); },
  get state() { return state; },
  events: () => evLog.slice(-40),
  hooks: () => hookLog.slice(),
};
