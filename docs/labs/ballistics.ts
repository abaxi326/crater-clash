/**
 * Live lab 'ballistics': the real flight tracer. The predicted path is computed exactly the way the
 * in-game aim guide does it (Game.aimGuide in src/sim/game.ts): muzzlePoint + muzzleVelocity
 * (src/core/geometry.ts), windAccel/gravityAccel per weapon and traceBallistic (src/sim/physics.ts)
 * at MAX_SUBSTEP, which steps with stepFlight (exact constant-acceleration integration, or velocity
 * Verlet once Gravity Well bodies pull through bodyAccel from src/core/gravity.ts). Bodies are
 * draggable; the optional field grid samples bodyAccel directly.
 */
import { BIOMES, type BiomeId } from '../../src/core/biomes.ts';
import {
  GRAVITY, GRAVITY_SOFTENING, MAX_BODY_ACCEL, MAX_SUBSTEP, MAX_WIND, PROJECTILE_MAX_AGE, SLINGSHOT_RANGE, TANK_HALF_WIDTH, TANK_HIT_RADIUS, TANK_HULL_HEIGHT,
  PROJECTILE_MAX_AGE_GRAVITY, WORLD_H, WORLD_W, powerToSpeed,
} from '../../src/core/constants.ts';
import { muzzlePoint, muzzleVelocity, tankCenter, turretPivot } from '../../src/core/geometry.ts';
import { bodyAccel, surfacePull } from '../../src/core/gravity.ts';
import type { GravityBody, GravityBodyKind, TankState } from '../../src/core/types.ts';
import { WEAPONS, WEAPON_ORDER, type WeaponId } from '../../src/core/weapons.ts';
import { generateBodies } from '../../src/sim/bodies.ts';
import {
  CONTACT_BODY, CONTACT_TANK, CONTACT_TERRAIN, TankTargets, gravityAccel, groundTilt, makeTraceResult,
  traceBallistic, windAccel, type TraceResult,
} from '../../src/sim/physics.ts';
import { Terrain } from '../../src/sim/terrain.ts';
import { generateTerrain } from '../../src/sim/terrainGen.ts';
import { packRGBA } from '../../src/core/color.ts';
import {
  button, fitCanvas, fmt, h, labFrame, numberInput, rafLoop, renderReadout, select, slider, toggle,
} from './lab-ui.ts';

/** The view shows some sky above the world (the sky is unbounded; only left/right/bottom remove shots). */
const VIEW_TOP = -300;
const VIEW_H = WORLD_H - VIEW_TOP;

/**
 * Mirrors KINDS / BLACK_HOLE_MU in src/sim/bodies.ts (not exported): μ = density × r³, black holes a
 * fixed μ. Used only by the "add body" buttons; "generateBodies()" uses the real placement code.
 */
const BODY_PRESETS: Record<'planet' | 'gasGiant' | 'blackHole', { radius: number; mu: (r: number) => number }> = {
  planet: { radius: 46, mu: r => 85 * r ** 3 },
  gasGiant: { radius: 70, mu: r => 48 * r ** 3 },
  blackHole: { radius: 16, mu: () => 2.4e7 },
};
const BODY_COLORS: Record<GravityBodyKind, [string, string]> = {
  planet: ['#5fa8ff', '#1d3d73'], gasGiant: ['#f0b46a', '#7a4a22'], moon: ['#c9c9d4', '#585866'], blackHole: ['#000000', '#7b4dff'],
};

type Ground = 'flat' | BiomeId;
type Mini = Pick<TankState, 'index' | 'x' | 'y' | 'tilt' | 'angle' | 'alive'>;

export function mount(el: HTMLElement): () => void {
  const f = labFrame(el, 'Ballistics lab: the real aim-guide tracer',
    'Aim, power, wind and weapon feed traceBallistic() exactly like the in-game aim guide (each weapon bends by its gravity weight, bodyPull); pick Nebula or Galactic Core for a floating-asteroid interspace field, switch on Gravity Well and drag planets and black holes to bend the path.');

  // --- State --------------------------------------------------------------------------
  let ground: Ground = 'flat';
  let seed = 7;
  let angle = 52, power = 68, wind = 0, g = GRAVITY;
  let weapon: WeaponId = 'ember';
  let gravityOn = false, showField = true, compare = false, colorBySpeed = true;
  let bodies: GravityBody[] = [];
  let nextBodyId = 1;

  let terrain!: Terrain;
  let spawns: [number, number] = [300, 1620];
  const layer = document.createElement('canvas');
  layer.width = WORLD_W; layer.height = WORLD_H;
  const lctx = layer.getContext('2d')!;
  const shooter: Mini = { index: 0, x: 300, y: 0, tilt: 0, angle, alive: true };
  const target: Mini = { index: 1, x: 1620, y: 0, tilt: 0, angle: 180 - 52, alive: true };
  const targets = new TankTargets();

  const buildGround = (): void => {
    if (ground === 'flat') {
      terrain = new Terrain(WORLD_W, WORLD_H);
      const top = WORLD_H - 150;
      for (let x = 0; x < WORLD_W; x++) {
        const base = x * WORLD_H;
        for (let y = top; y < WORLD_H; y++) {
          const k = y >= terrain.bedrockTop ? 0.45 : 1 - ((y - top) / 150) * 0.35;
          const n = ((x * 73856093) ^ (y * 19349663)) & 15;
          terrain.px[base + y] = packRGBA((96 + n) * k, (78 + n) * k, (58 + n) * k);
        }
      }
      spawns = [300, 1620];
    } else {
      const gen = generateTerrain(BIOMES[ground], seed);
      terrain = gen.terrain;
      spawns = gen.spawns;
    }
    const img = lctx.createImageData(WORLD_W, WORLD_H);
    terrain.writeRGBA({ x0: 0, y0: 0, x1: WORLD_W, y1: WORLD_H }, img.data);
    lctx.putImageData(img, 0, 0);
    terrain.takeDirty();
    placeTank(shooter, spawns[0]);
    placeTank(target, spawns[1]);
    dirty = true;
  };
  const placeTank = (t: Mini, x: number): void => {
    t.x = x;
    t.y = terrain.surfaceY(x);
    t.tilt = groundTilt(terrain, t.x, t.y);
  };

  // --- Trace (recomputed only when an input changes) -----------------------------------------
  let dirty = true;
  let pts = new Float32Array(8192);
  let n = 0;
  const res: TraceResult = makeTraceResult();
  const coarse: TraceResult = makeTraceResult();
  let coarsePts = new Float32Array(2048);
  let cn = 0;
  let traceMs = 0;
  const COARSE_STEP = 1 / 30;
  let muzzle = { x: 0, y: 0 }, v0 = { x: 0, y: 0 }, ax = 0, ay = 0;

  const push = (x: number, y: number): boolean => {
    if (n * 2 + 2 > pts.length) { const p = new Float32Array(pts.length * 2); p.set(pts); pts = p; }
    pts[n * 2] = x; pts[n * 2 + 1] = y; n++;
    return true;
  };
  const pushCoarse = (x: number, y: number): boolean => {
    if (cn * 2 + 2 > coarsePts.length) { const p = new Float32Array(coarsePts.length * 2); p.set(coarsePts); coarsePts = p; }
    coarsePts[cn * 2] = x; coarsePts[cn * 2 + 1] = y; cn++;
    return true;
  };

  function retrace(): void {
    shooter.angle = angle;
    const w = WEAPONS[weapon];
    muzzle = muzzlePoint(shooter);
    v0 = muzzleVelocity(angle, power);
    ax = windAccel(w, wind);
    ay = gravityAccel(w, g);
    targets.refresh([shooter, target] as unknown as TankState[]);
    const maxAge = gravityOn ? PROJECTILE_MAX_AGE_GRAVITY : PROJECTILE_MAX_AGE;
    const b = gravityOn ? bodies : [];
    const t0 = performance.now();
    n = 0;
    push(muzzle.x, muzzle.y);
    // Same call shape as Game.aimGuide(): owner 0, step MAX_SUBSTEP, stepPx 1, onSample, bodies, the weapon's gravity weight (bodyPull).
    // (The game additionally caps the Gravity Well guide at GRAVITY_AIM_GUIDE_MAX; the lab shows the whole path.)
    traceBallistic(terrain, targets, 0, muzzle.x, muzzle.y, v0.x, v0.y, ax, ay, maxAge, res, MAX_SUBSTEP, 1, push, b, w.bodyPull);
    traceMs = performance.now() - t0;
    cn = 0;
    if (compare) {
      pushCoarse(muzzle.x, muzzle.y);
      traceBallistic(terrain, targets, 0, muzzle.x, muzzle.y, v0.x, v0.y, ax, ay, maxAge, coarse, COARSE_STEP, 1, pushCoarse, b, w.bodyPull);
    }
    dirty = false;
    shotT = -1;
    readoutDue = true;
  }

  // --- Controls -------------------------------------------------------------------------
  const weaponOpts = WEAPON_ORDER.filter(id => !WEAPONS[id].instant)
    .map(id => [id, `${WEAPONS[id].name}  (g×${WEAPONS[id].gravityScale}, w×${WEAPONS[id].windScale})`] as [WeaponId, string]);
  const groundOpts: [Ground, string][] = [['flat', 'Flat test range'], ...(Object.keys(BIOMES) as BiomeId[]).map(id => [id, `${BIOMES[id].name} (generateTerrain)`] as [Ground, string])];
  const angleSl = slider({ label: 'Angle', min: 0, max: 180, step: 1, value: angle, fmt: v => `${v}°`, onInput: v => { angle = v; dirty = true; } });
  const powerSl = slider({ label: 'Power', min: 0, max: 100, step: 1, value: power, onInput: v => { power = v; dirty = true; } });
  const windSl = slider({ label: 'Wind', min: -MAX_WIND, max: MAX_WIND, step: 0.5, value: wind, fmt: v => (v > 0 ? `→${v}` : v < 0 ? `←${-v}` : '0'), onInput: v => { wind = v; dirty = true; } });
  const gSl = slider({ label: 'Gravity', min: 100, max: 1000, step: 10, value: g, fmt: v => `${v}`, onInput: v => { g = v; dirty = true; } });
  const weaponSel = select('Weapon', weaponOpts, weapon, v => { weapon = v; dirty = true; });
  const groundSel = select('Ground', groundOpts, ground, v => {
    ground = v;
    if (v !== 'flat') { g = GRAVITY * BIOMES[v].gravityScale; gSl.set(g); }
    buildGround();
  });
  const seedIn = numberInput('Seed', seed, v => { seed = v; if (ground !== 'flat') buildGround(); if (gravityOn && bodies.length && fromGen) genBodies(); });
  let fromGen = false;
  const gravT = toggle('Gravity Well', gravityOn, v => {
    gravityOn = v;
    if (v && bodies.length === 0) defaultBodies();
    bodyBar.style.display = v ? '' : 'none';
    dirty = true;
  });
  const fieldT = toggle('Field grid', showField, v => { showField = v; });
  const compareT = toggle(`Compare step 1/30 s`, compare, v => { compare = v; dirty = true; });
  const speedT = toggle('Colour by speed', colorBySpeed, v => { colorBySpeed = v; });
  const fireBtn = button('Fire (animate)', () => { if (dirty) retrace(); shotT = 0; });
  f.controls.append(angleSl.wrap, powerSl.wrap, windSl.wrap, gSl.wrap, weaponSel.wrap, groundSel.wrap, seedIn.wrap,
    gravT.wrap, fieldT.wrap, compareT.wrap, speedT.wrap, fireBtn);

  const addBody = (kind: keyof typeof BODY_PRESETS, x: number, y: number): void => {
    const p = BODY_PRESETS[kind];
    bodies.push({ id: nextBodyId++, kind, x, y, radius: p.radius, mu: p.mu(p.radius), seed: nextBodyId * 977, ring: kind === 'gasGiant', tilt: 0.25 });
    fromGen = false;
    dirty = true;
  };
  function defaultBodies(): void {
    bodies = [];
    addBody('planet', 760, 330);
    addBody('gasGiant', 1190, 250);
    addBody('blackHole', 980, 560);
  }
  function genBodies(): void {
    bodies = generateBodies(seed, terrain, spawns, ground === 'flat' ? '' : ground);
    nextBodyId = bodies.length + 1;
    fromGen = true;
    dirty = true;
  }
  const bodyBar = h('span', { class: 'lab-ctl' },
    button('+ planet', () => addBody('planet', 700 + Math.random() * 500, 300)),
    button('+ gas giant', () => addBody('gasGiant', 700 + Math.random() * 500, 260)),
    button('+ black hole', () => addBody('blackHole', 700 + Math.random() * 500, 420)),
    button('generateBodies()', genBodies, 'Real deterministic placement from src/sim/bodies.ts for this seed and ground'),
    button('clear', () => { bodies = []; dirty = true; }));
  bodyBar.style.display = 'none';
  f.controls.append(bodyBar);
  f.stage.append(h('div', { class: 'lab-hint', text: 'drag in the sky to aim · drag bodies / the target tank · double-click a body to remove it' }));
  f.note.textContent = 'Real code path: muzzlePoint → muzzleVelocity → windAccel/gravityAccel → traceBallistic(…, MAX_SUBSTEP, 1, onSample, bodies) → stepFlight (+ bodyAccel). ' +
    'This is the plain ballistic flight the aim guide shows; weapon behaviours (splits, drills, homing, bounces) are applied to live projectiles by src/sim/weapons.ts. ' +
    '"+ body" buttons mirror the μ = density·r³ presets of src/sim/bodies.ts; Gravity Well features (asteroids, flow lines, Comet) are still evolving.';

  // --- Pointer ----------------------------------------------------------------------------
  const cv = f.canvas;
  type Drag = { kind: 'aim' } | { kind: 'body'; b: GravityBody; dx: number; dy: number } | { kind: 'target' };
  let drag: Drag | null = null;
  let hover: { x: number; y: number } | null = null;
  const toWorld = (e: PointerEvent | MouseEvent): { x: number; y: number } => {
    const r = cv.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * WORLD_W, y: VIEW_TOP + ((e.clientY - r.top) / r.height) * VIEW_H };
  };
  const pickBody = (p: { x: number; y: number }): GravityBody | null => {
    if (!gravityOn) return null;
    for (let i = bodies.length - 1; i >= 0; i--) {
      const b = bodies[i];
      if (Math.hypot(p.x - b.x, p.y - b.y) <= Math.max(b.radius, 18) + 8) return b;
    }
    return null;
  };
  const aimAt = (p: { x: number; y: number }): void => {
    const pv = turretPivot(shooter);
    const dx = p.x - pv.x, dy = pv.y - p.y;
    angle = Math.round(Math.max(0, Math.min(180, (Math.atan2(dy, dx) * 180) / Math.PI)));
    power = Math.round(Math.max(0, Math.min(100, Math.hypot(dx, dy) / 7)));
    angleSl.set(angle); powerSl.set(power);
    dirty = true;
  };
  const onDown = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    const p = toWorld(e);
    cv.setPointerCapture(e.pointerId);
    const b = pickBody(p);
    const tc = tankCenter(target);
    if (b) drag = { kind: 'body', b, dx: b.x - p.x, dy: b.y - p.y };
    else if (Math.hypot(p.x - tc.x, p.y - tc.y) < 50) drag = { kind: 'target' };
    else { drag = { kind: 'aim' }; aimAt(p); }
  };
  const onMove = (e: PointerEvent): void => {
    const p = toWorld(e);
    hover = p;
    if (!drag) return;
    if (drag.kind === 'aim') aimAt(p);
    else if (drag.kind === 'body') {
      drag.b.x = Math.round(Math.max(0, Math.min(WORLD_W, p.x + drag.dx)));
      drag.b.y = Math.round(Math.max(VIEW_TOP, Math.min(WORLD_H - 40, p.y + drag.dy)));
      fromGen = false;
      dirty = true;
    } else {
      placeTank(target, Math.max(60, Math.min(WORLD_W - 60, p.x)));
      dirty = true;
    }
  };
  const onUp = (e: PointerEvent): void => { drag = null; if (cv.hasPointerCapture(e.pointerId)) cv.releasePointerCapture(e.pointerId); };
  const onDbl = (e: MouseEvent): void => {
    const b = pickBody(toWorld(e));
    if (b) { bodies = bodies.filter(x => x !== b); dirty = true; }
  };
  const onLeave = (): void => { hover = null; };
  cv.addEventListener('pointerdown', onDown);
  cv.addEventListener('pointermove', onMove);
  cv.addEventListener('pointerup', onUp);
  cv.addEventListener('pointercancel', onUp);
  cv.addEventListener('pointerleave', onLeave);
  cv.addEventListener('dblclick', onDbl);

  buildGround();

  // --- Drawing ------------------------------------------------------------------------------
  const ctx = cv.getContext('2d')!;
  const fit = fitCanvas(cv, WORLD_W / VIEW_H, () => { /* redrawn every frame */ });
  let shotT = -1;
  let readoutDue = true;
  const pull = { x: 0, y: 0 };

  const contactName = (r: TraceResult): string => {
    if (r.kind === CONTACT_TERRAIN) return 'terrain';
    if (r.kind === CONTACT_TANK) return `tank ${r.tank} (direct)`;
    if (r.kind === CONTACT_BODY) return `body #${r.body} (absorbed)`;
    return r.out ? 'left the world' : 'max age reached';
  };

  function arrow(x: number, y: number, dx: number, dy: number, head: number): void {
    const len = Math.hypot(dx, dy);
    if (len < 1e-3) return;
    const ux = dx / len, uy = dy / len;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + dx, y + dy);
    ctx.moveTo(x + dx, y + dy);
    ctx.lineTo(x + dx - ux * head - uy * head * 0.6, y + dy - uy * head + ux * head * 0.6);
    ctx.moveTo(x + dx, y + dy);
    ctx.lineTo(x + dx - ux * head + uy * head * 0.6, y + dy - uy * head - ux * head * 0.6);
    ctx.stroke();
  }

  function drawTank(t: Mini, color: string): void {
    ctx.save();
    ctx.translate(t.x, t.y);
    ctx.rotate(t.tilt);
    ctx.fillStyle = color;
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(-TANK_HALF_WIDTH, -TANK_HULL_HEIGHT, TANK_HALF_WIDTH * 2, TANK_HULL_HEIGHT, 7);
    ctx.fill(); ctx.stroke();
    ctx.restore();
    const pv = turretPivot(t), mz = muzzlePoint(t);
    ctx.strokeStyle = color;
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(pv.x, pv.y); ctx.lineTo(mz.x, mz.y); ctx.stroke();
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc(pv.x, pv.y, 12, 0, Math.PI * 2); ctx.fill();
    ctx.lineCap = 'butt';
  }

  function drawBody(b: GravityBody, s: number): void {
    const [c0, c1] = BODY_COLORS[b.kind];
    // Slingshot range (SLINGSHOT_RANGE × radius) and softening length (radius × GRAVITY_SOFTENING).
    ctx.setLineDash([6 / s, 6 / s]);
    ctx.strokeStyle = 'rgba(200,180,255,0.35)';
    ctx.lineWidth = 1.2 / s;
    ctx.beginPath(); ctx.arc(b.x, b.y, b.radius * SLINGSHOT_RANGE, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
    if (b.kind === 'blackHole') {
      const gr = ctx.createRadialGradient(b.x, b.y, b.radius * 0.8, b.x, b.y, b.radius * 3.2);
      gr.addColorStop(0, 'rgba(160,110,255,0.9)');
      gr.addColorStop(0.35, 'rgba(110,60,220,0.35)');
      gr.addColorStop(1, 'rgba(60,20,140,0)');
      ctx.fillStyle = gr;
      ctx.beginPath(); ctx.arc(b.x, b.y, b.radius * 3.2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#000';
      ctx.beginPath(); ctx.arc(b.x, b.y, b.radius, 0, Math.PI * 2); ctx.fill();
    } else {
      const gr = ctx.createRadialGradient(b.x - b.radius * 0.35, b.y - b.radius * 0.35, b.radius * 0.1, b.x, b.y, b.radius);
      gr.addColorStop(0, c0);
      gr.addColorStop(1, c1);
      ctx.fillStyle = gr;
      ctx.beginPath(); ctx.arc(b.x, b.y, b.radius, 0, Math.PI * 2); ctx.fill();
      if (b.ring) {
        ctx.strokeStyle = 'rgba(255,220,170,0.6)';
        ctx.lineWidth = 4;
        ctx.beginPath(); ctx.ellipse(b.x, b.y, b.radius * 1.6, b.radius * 0.38, b.tilt, 0, Math.PI * 2); ctx.stroke();
      }
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 1 / s;
    ctx.beginPath(); ctx.arc(b.x, b.y, b.radius * GRAVITY_SOFTENING, 0, Math.PI * 2); ctx.stroke();
  }

  /** Labels in a second pass so they sit above every body: two short lines under the body. */
  function drawBodyLabel(b: GravityBody, s: number): void {
    ctx.font = `${Math.round(11.5 / s)}px ui-monospace, monospace`;
    const l1 = `#${b.id} ${b.kind} r=${b.radius}`;
    const l2 = `μ=${b.mu.toExponential(2)} surfacePull=${Math.round(surfacePull(b))}`;
    const w = Math.max(ctx.measureText(l1).width, ctx.measureText(l2).width);
    const lh = 14 / s;
    const x = Math.max(4, Math.min(WORLD_W - w - 8, b.x - w / 2));
    const y = b.y + Math.max(b.radius, 20) + 8 / s;
    ctx.fillStyle = 'rgba(0,0,0,0.62)';
    ctx.fillRect(x - 4 / s, y, w + 8 / s, lh * 2 + 6 / s);
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.fillText(l1, x, y + lh);
    ctx.fillStyle = 'rgba(210,200,255,0.85)';
    ctx.fillText(l2, x, y + lh * 2);
  }

  function drawField(s: number): void {
    const step = 60;
    const logMax = Math.log(1 + MAX_BODY_ACCEL);
    ctx.lineWidth = 1.6 / s;
    for (let y = VIEW_TOP + step / 2; y < WORLD_H; y += step) {
      for (let x = step / 2; x < WORLD_W; x += step) {
        if (terrain.isSolid(x, y)) continue;
        bodyAccel(bodies, x, y, pull);
        const m = Math.hypot(pull.x, pull.y);
        if (m < 1) continue;
        const t = Math.min(1, Math.log(1 + m) / logMax);
        const len = 8 + 30 * t;
        ctx.strokeStyle = `hsla(${210 - 210 * t}, 90%, 62%, ${0.35 + 0.5 * t})`;
        arrow(x - (pull.x / m) * len * 0.5, y - (pull.y / m) * len * 0.5, (pull.x / m) * len, (pull.y / m) * len, 5);
      }
    }
  }

  function drawPath(s: number): void {
    if (n < 2) return;
    ctx.lineWidth = 3 / s + 1;
    ctx.lineJoin = 'round';
    const vmin = 150, vmax = 1250;
    const chunk = 6;
    for (let i = 0; i < n - 1; i += chunk) {
      const j = Math.min(n - 1, i + chunk);
      if (colorBySpeed) {
        const sp = Math.hypot(pts[j * 2] - pts[i * 2], pts[j * 2 + 1] - pts[i * 2 + 1]) / ((j - i) * MAX_SUBSTEP);
        const t = Math.max(0, Math.min(1, (sp - vmin) / (vmax - vmin)));
        ctx.strokeStyle = `hsl(${220 - 220 * t}, 95%, 62%)`;
      } else ctx.strokeStyle = '#ffe36e';
      ctx.beginPath();
      ctx.moveTo(pts[i * 2], pts[i * 2 + 1]);
      for (let k = i + 1; k <= j; k++) ctx.lineTo(pts[k * 2], pts[k * 2 + 1]);
      ctx.stroke();
    }
    // Time ticks every 0.5 s (sample k is k × MAX_SUBSTEP after launch).
    const per = Math.round(0.5 / MAX_SUBSTEP);
    ctx.fillStyle = '#fff';
    ctx.font = `${Math.round(11 / s)}px ui-monospace, monospace`;
    for (let k = per; k < n - 1; k += per) {
      ctx.beginPath(); ctx.arc(pts[k * 2], pts[k * 2 + 1], 3.2 / s + 1, 0, Math.PI * 2); ctx.fill();
      if (k % (per * 2) === 0) ctx.fillText(`${(k * MAX_SUBSTEP).toFixed(0)}s`, pts[k * 2] + 6 / s, pts[k * 2 + 1] - 6 / s);
    }
    if (compare && cn > 1) {
      ctx.strokeStyle = 'rgba(255,140,60,0.95)';
      ctx.setLineDash([10 / s, 8 / s]);
      ctx.lineWidth = 2 / s + 0.5;
      ctx.beginPath();
      ctx.moveTo(coarsePts[0], coarsePts[1]);
      for (let k = 1; k < cn; k++) ctx.lineTo(coarsePts[k * 2], coarsePts[k * 2 + 1]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    // Apex and impact markers.
    ctx.fillStyle = '#9fe8ff';
    ctx.beginPath();
    ctx.moveTo(res.apexX, res.apexY - 9); ctx.lineTo(res.apexX - 7, res.apexY - 20); ctx.lineTo(res.apexX + 7, res.apexY - 20);
    ctx.fill();
    ctx.fillText(`apex y=${Math.round(res.apexY)}`, res.apexX + 10, res.apexY - 14);
    const ix = res.x, iy = res.y;
    ctx.strokeStyle = res.kind === CONTACT_TANK ? '#ff5050' : res.kind === CONTACT_BODY ? '#c79bff' : '#ffffff';
    ctx.lineWidth = 3 / s + 0.5;
    ctx.beginPath(); ctx.moveTo(ix - 10, iy - 10); ctx.lineTo(ix + 10, iy + 10); ctx.moveTo(ix + 10, iy - 10); ctx.lineTo(ix - 10, iy + 10); ctx.stroke();
  }

  function draw(dt: number): void {
    // sc maps world → backing-store pixels; s maps world → CSS pixels (sizes of strokes and text).
    const sc = cv.width / WORLD_W, s = sc / fit.dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const sky = ctx.createLinearGradient(0, 0, 0, cv.height);
    if (ground === 'flat') { sky.addColorStop(0, '#0b1426'); sky.addColorStop(1, '#22344f'); }
    else { const p = BIOMES[ground].palette.sky; sky.addColorStop(0, p[0]); sky.addColorStop(0.6, p[1]); sky.addColorStop(1, p[2]); }
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.setTransform(sc, 0, 0, sc, 0, -VIEW_TOP * sc);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(layer, 0, 0);

    // World top (y = 0): above it the sky is unbounded; shots are only removed left/right/below.
    ctx.strokeStyle = 'rgba(255,255,255,0.3)';
    ctx.setLineDash([14 / s, 10 / s]);
    ctx.lineWidth = 1 / s;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(WORLD_W, 0); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.font = `${Math.round(11 / s)}px ui-monospace, monospace`;
    ctx.fillText('y = 0 (world top; the sky above is unbounded)', 8, -6 / s);

    if (gravityOn && bodies.length) {
      if (showField) drawField(s);
      for (const b of bodies) drawBody(b, s);
      for (const b of bodies) drawBodyLabel(b, s);
    }
    drawTank(target, '#e2574c');
    const tc = tankCenter(target);
    ctx.strokeStyle = 'rgba(255,120,120,0.7)';
    ctx.setLineDash([5 / s, 5 / s]);
    ctx.lineWidth = 1.2 / s;
    ctx.beginPath(); ctx.arc(tc.x, tc.y, TANK_HIT_RADIUS, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
    drawTank(shooter, '#4aa3ff');
    drawPath(s);

    // Launch velocity (× 0.15 s) and the constant acceleration (wind, gravity; × 0.15 s²) at the muzzle.
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.2 / s;
    arrow(muzzle.x, muzzle.y, v0.x * 0.15, v0.y * 0.15, 10);
    ctx.strokeStyle = '#7dffb0';
    arrow(muzzle.x, muzzle.y, ax * 0.15, ay * 0.15, 8);

    if (shotT >= 0 && n > 1) {
      shotT += dt;
      const k = Math.min(n - 1, Math.floor(shotT / MAX_SUBSTEP));
      const tail = Math.max(0, k - 60);
      ctx.strokeStyle = 'rgba(255,255,255,0.8)';
      ctx.lineWidth = 4 / s;
      ctx.beginPath();
      ctx.moveTo(pts[tail * 2], pts[tail * 2 + 1]);
      for (let i = tail + 1; i <= k; i++) ctx.lineTo(pts[i * 2], pts[i * 2 + 1]);
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.shadowColor = '#ffd36e'; ctx.shadowBlur = 18;
      ctx.beginPath(); ctx.arc(pts[k * 2], pts[k * 2 + 1], 7, 0, Math.PI * 2); ctx.fill();
      ctx.shadowBlur = 0;
      if (k >= n - 1 && shotT > n * MAX_SUBSTEP + 0.8) shotT = -1;
    }

    if (hover && gravityOn && bodies.length) {
      bodyAccel(bodies, hover.x, hover.y, pull);
      const label = `bodyAccel |a| = ${Math.round(Math.hypot(pull.x, pull.y))} px/s²`;
      ctx.font = `${Math.round(12 / s)}px ui-monospace, monospace`;
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = 'rgba(0,0,0,0.65)';
      ctx.fillRect(hover.x + 10, hover.y + 6, tw + 10 / s, 18 / s);
      ctx.fillStyle = '#fff';
      ctx.fillText(label, hover.x + 10 + 5 / s, hover.y + 6 + 13 / s);
    }
  }

  // --- Readout ------------------------------------------------------------------------------------
  function readout(): void {
    const w = WEAPONS[weapon];
    const apexH = muzzle.y - res.apexY;
    const noBodies = !gravityOn || bodies.length === 0;
    // Constant acceleration: the apex height is exactly vy0² / (2·ay) (wind is horizontal only).
    const analyticApex = v0.y < 0 ? (v0.y * v0.y) / (2 * ay) : 0;
    const rows: ([string, string] | string)[] = [
      'Launch',
      ['angle / power', `${angle}° / ${power}`],
      ['powerToSpeed', `${fmt(powerToSpeed(power), 1)} px/s`],
      ['v0', `(${fmt(v0.x, 1)}, ${fmt(v0.y, 1)})`],
      ['muzzle', `(${fmt(muzzle.x, 1)}, ${fmt(muzzle.y, 1)})`],
      'Constant acceleration',
      ['gravityAccel', `${fmt(ay, 1)} px/s²`],
      ['windAccel', `${fmt(ax, 2)} px/s²`],
      ['weapon scales', `g×${w.gravityScale} w×${w.windScale}`],
      'Trace result',
      ['contact', contactName(res)],
      ['flight time', `${fmt(res.time, 3)} s`],
      ['apex height', `${fmt(apexH, 1)} px`],
      ['impact', `(${fmt(res.x, 1)}, ${fmt(res.y, 1)})`],
      ['impact speed', `${fmt(Math.hypot(res.vx, res.vy), 1)} px/s`],
      ['steps (1/240 s)', fmt(res.steps)],
      ['trace cost', `${fmt(traceMs, 2)} ms`],
    ];
    if (noBodies) {
      rows.push('Analytic check (no bodies)');
      rows.push(['vy0² / (2·ay)', `${fmt(analyticApex, 2)} px`]);
      rows.push(['traced − analytic', `${fmt(apexH - analyticApex, 3)} px`]);
    } else {
      bodyAccel(bodies, muzzle.x, muzzle.y, pull);
      rows.push('Gravity Well');
      rows.push(['bodies', String(bodies.length) + (fromGen ? ' (generateBodies)' : '')]);
      rows.push(['pull at muzzle', `${fmt(Math.hypot(pull.x, pull.y), 1)} px/s²`]);
      rows.push(['integrator', 'velocity Verlet']);
    }
    if (compare) {
      rows.push('Coarse step 1/30 s');
      rows.push(['contact', contactName(coarse)]);
      rows.push(['impact Δ', `${fmt(Math.hypot(coarse.x - res.x, coarse.y - res.y), 2)} px`]);
      rows.push(['steps', fmt(coarse.steps)]);
    }
    renderReadout(f.readout, rows);
  }

  const stop = rafLoop(dt => {
    if (!f.visible()) return;
    if (dirty) retrace();
    draw(dt);
    if (readoutDue) { readoutDue = false; readout(); }
  });

  return () => {
    stop();
    fit.dispose();
    cv.removeEventListener('pointerdown', onDown);
    cv.removeEventListener('pointermove', onMove);
    cv.removeEventListener('pointerup', onUp);
    cv.removeEventListener('pointercancel', onUp);
    cv.removeEventListener('pointerleave', onLeave);
    cv.removeEventListener('dblclick', onDbl);
    el.replaceChildren();
  };
}
