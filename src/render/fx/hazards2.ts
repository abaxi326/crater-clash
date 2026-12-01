/**
 * Live visuals for the new weapons' hazards, read straight from state.hazards every frame:
 * meteorCall (ground warning + gathering sky streaks), chain (the Domino fuse spark racing along the
 * ground), acid (bubbling pool, glowing drips), eruption (vent glow, smoke column, ash), sinkhole
 * (dust swirl and falling debris) and wall (grinding dust and grit). Only x, y, age, life, radius and
 * owner are relied upon; per-kind data fields are optional. Emission happens in update, never in draw.
 */
import type { GameState, HazardState } from '../../core/types.ts';
import { WEAPONS } from '../../core/weapons.ts';
import { TAU, clamp01 } from '../../core/math.ts';
import type { ViewInfo } from '../../contracts.ts';
import { LAYER_BACK, P_DEBRIS, P_DUST, P_EMBER, P_SMOKE, P_SPARK } from '../particles.ts';
import { sprite } from '../sprites.ts';
import { acidFumes } from './impacts.ts';
import { rand, rr, type Kit } from './kit.ts';
import { ashFall, drips, fuse, updateDrips } from './weaponEvents.ts';

const MP = WEAPONS.meteor.params;
const METEOR_CHARGE = MP.chargeTime ?? 0.8;
const METEOR_SPREAD = MP.spread ?? 110;
const CHAIN_INTERVAL = WEAPONS.domino.params.interval ?? 0.22;
const CHAIN_STEP = WEAPONS.domino.params.step ?? 48;
const ACID_EAT = WEAPONS.acid.params.eatRadius ?? 14;
const WALL_H = WEAPONS.rampart.params.height ?? 170;
const WALL_T = WEAPONS.rampart.params.thickness ?? 26;
const SINK_R = WEAPONS.sinkhole.radius;
const MO = Array.from({ length: 16 }, (_, i) => 'o' + i);
const BEAM_CHARGE = WEAPONS.sunbeam.params.chargeTime ?? 0.9;

type LightPush = (x: number, y: number, r: number, c: string, i: number) => void;

const fade = (h: HazardState, out = 0.3): number => clamp01((h.life - h.age) / out) * clamp01(h.age / 0.08);

// --- Update --------------------------------------------------------------------------------

export function updateHazards2(k: Kit, state: GameState, dt: number): void {
  let acidAlive = false, runners = true;
  for (const h of state.hazards) {
    switch (h.kind) {
      case 'meteorCall': updateMeteorCall(k, h, dt); break;
      case 'chain': updateChain(k, h, dt); break;
      case 'acid': acidAlive = true; if (simDrips(h)) runners = false; updateAcid(k, h, dt); break;
      case 'eruption': updateEruption(k, h, dt); break;
      case 'sinkhole': updateSinkhole(k, h, dt); break;
      case 'wall': updateWall(k, h, dt); break;
      default: break;
    }
  }
  updateDrips(k, dt, acidAlive && runners);
}

function updateMeteorCall(k: Kit, h: HazardState, dt: number): void {
  const charge = clamp01(h.age / METEOR_CHARGE);
  // Streaks gathering high in the sky above the mark (just under the world top).
  if (rand() < dt * (10 + 30 * charge) * k.scale) {
    const side = rand() < 0.5 ? -1 : 1;
    const sx = h.x + side * rr(1.2, 3) * METEOR_SPREAD, sy = rr(10, 120);
    const tx = h.x + rr(-0.4, 0.4) * METEOR_SPREAD, ty = rr(20, 60);
    const life = rr(0.35, 0.6);
    const j = k.p.spawn(P_SPARK, sx, sy, (tx - sx) / life, (ty - sy) / life, life, rr(2.4, 3.6), k.sparkSpr(rand() < 0.5 ? '#ff8a4c' : '#ffd0a0'));
    if (j >= 0) { k.p.drag[j] = 0; k.p.grav[j] = 0; k.p.flags[j] = 0; }
  }
  // Heat shimmer motes rising off the marked ground.
  if (rand() < dt * 8 * k.scale) {
    const gx = h.x + rr(-1, 1) * METEOR_SPREAD * 0.6;
    const j = k.p.spawn(P_EMBER, gx, k.groundY(gx, h.y - 20) - 2, 0, rr(-60, -30), rr(0.5, 0.9), rr(3, 5), k.emberSpr('#ff5a1f'));
    if (j >= 0) { k.p.grav[j] = 0; k.p.wind[j] = 0; }
  }
}

const head = { x: 0, y: 0, p: 0 };
/**
 * Head of the Domino fuse (or null when no fuse is burning): from the last link toward the next one
 * (data.nx / data.ny / data.next from the sim when present, else one step toward the rival).
 */
function fuseHead(k: Kit, h: HazardState): { x: number; y: number; p: number } | null {
  if (fuse.last || fuse.dir === 0) return null;
  const d = h.data;
  let p: number, tx: number;
  if (d.next !== undefined && d.nx !== undefined) {
    p = 1 - (d.next - h.age) / CHAIN_INTERVAL;
    tx = d.nx;
  } else {
    p = (k.now - fuse.at) / CHAIN_INTERVAL;
    tx = fuse.x + fuse.dir * CHAIN_STEP;
  }
  if (p < 0 || p > 1.4) return null;
  head.p = Math.min(1, p);
  head.x = fuse.x + (tx - fuse.x) * head.p;
  head.y = k.groundY(head.x, Math.min(fuse.y, d.ny ?? fuse.y) - 60);
  return head;
}

function updateChain(k: Kit, h: HazardState, dt: number): void {
  const f = fuseHead(k, h);
  if (!f) return;
  k.sparks(f.x, f.y - 2, dt * 70, 80, 260, k.sparkSpr(rand() < 0.5 ? '#ffd36b' : '#fff3c0'), 0.3, 2, -Math.PI / 2, 1.2);
  if (rand() < dt * 10 * k.scale) {
    const j = k.p.spawn(P_SMOKE, f.x, f.y - 3, rr(-6, 6), rr(-26, -12), rr(0.5, 0.8), rr(6, 9), k.smokeLight[(rand() * 4) | 0]);
    if (j >= 0) { k.p.s1[j] = k.p.s0[j] * 2.4; k.p.alpha[j] = 0.35; }
  }
}

/** Precomputed data keys for the sim's acid drips (no per-frame string building). */
const DX = Array.from({ length: 32 }, (_, i) => 'x' + i);
const DY = Array.from({ length: 32 }, (_, i) => 'y' + i);
const DS = Array.from({ length: 32 }, (_, i) => 's' + i);
/** Number of sim-tracked drips on an acid hazard (0 when the sim publishes none). */
const simDrips = (h: HazardState): number => Math.min(32, h.data.n ?? 0);

function updateAcid(k: Kit, h: HazardState, dt: number): void {
  const life = 1 - clamp01(h.age / h.life);
  for (let i = 0, n = simDrips(h); i < n; i++) {
    if (h.data[DS[i]] === 2) continue;
    const x = h.data[DX[i]], y = h.data[DY[i]];
    if (rand() < dt * 16 * k.scale) k.sparks(x, y - 2, 1, 40, 140, k.sparkSpr('#e6ff9a'), 0.25, 1.6, -Math.PI / 2, 0.9);
    if (rand() < dt * 2.5 * k.scale) acidFumes(k, x, y - 3, 8, 1);
  }
  const gy = k.groundY(h.x, h.y - 10);
  if (rand() < dt * 5 * life * k.scale) acidFumes(k, h.x, gy - 3, ACID_EAT * 1.4, 1);
  // Bubbles popping on the pool surface.
  if (rand() < dt * 14 * life * k.scale) {
    const bx = h.x + rr(-1, 1) * ACID_EAT * 1.2;
    k.sparks(bx, k.groundY(bx, gy - 16) - 1, 2, 30, 110, k.sparkSpr('#d8ff8a'), 0.25, 1.6, -Math.PI / 2, 0.8);
  }
}

function updateEruption(k: Kit, h: HazardState, dt: number): void {
  const vy = k.groundY(h.x, h.y - 40);
  const live = fade(h, 0.6);
  // Smoke column from the vent.
  if (rand() < dt * 9 * live * k.scale) {
    const j = k.p.spawn(P_SMOKE, h.x + rr(-6, 6), vy - 10, rr(-12, 12), rr(-120, -70), rr(2.2, 3.2), rr(26, 40), k.smokeDark[(rand() * 4) | 0]);
    if (j >= 0) { k.p.s1[j] = k.p.s0[j] * rr(2.6, 3.4); k.p.alpha[j] = 0.6; k.p.drag[j] = 0.8; k.p.grav[j] = -0.02; }
  }
  // Embers spitting from the vent.
  if (rand() < dt * 12 * live * k.scale) {
    const j = k.p.spawn(P_EMBER, h.x, vy - 6, rr(-80, 80), rr(-260, -120), rr(0.6, 1.1), rr(3, 5), k.emberSpr('#ffb04a'));
    if (j >= 0) k.p.grav[j] = 0.6;
  }
  ashFall(k, h.x, vy, 180, 22 * live, dt);
}

function updateSinkhole(k: Kit, h: HazardState, dt: number): void {
  const R = h.data.reach !== undefined ? Math.max(10, h.data.reach) : h.radius > 4 ? h.radius : SINK_R;
  const live = fade(h, 0.2);
  // Dust swirling inward along both rims.
  const n = k.n(dt * 40 * live, 0);
  for (let i = 0; i < n; i++) {
    const dir = rand() < 0.5 ? -1 : 1;
    const gx = h.x + dir * R * rr(0.5, 1.15);
    const gy = k.groundY(gx, h.y - R * 0.6);
    const j = k.p.spawn(P_DUST, gx, gy - 2, -dir * rr(50, 130), rr(-50, -10), rr(0.8, 1.4), rr(18, 30), k.dust[i & 3]);
    if (j >= 0) { k.p.s1[j] = k.p.s0[j] * 2.2; k.p.alpha[j] = 0.5; k.p.vrot[j] = -dir * 2.5; }
  }
  // Rim debris crumbling into the funnel.
  const t = k.terrain;
  if (t && rand() < dt * 30 * live * k.scale) {
    const dir = rand() < 0.5 ? -1 : 1;
    const gx = h.x + dir * R * rr(0.3, 1);
    const gy = k.groundY(gx, h.y - R * 0.6);
    const c = t.colorAt(gx + dir * 3, gy + 3);
    if (c >>> 24 >= 128) {
      const j = k.p.spawn(P_DEBRIS, gx, gy - 1, -dir * rr(30, 90), rr(-40, 0), rr(1, 1.6), rr(2.5, 6), c);
      if (j >= 0) k.p.layer[j] = LAYER_BACK;
    }
  }
  k.shake(dt * 0.5 * live);
}

function updateWall(k: Kit, h: HazardState, dt: number): void {
  const t = k.terrain;
  if (!t) return;
  // Sim data when published (data.base / data.top rows, h.radius = half thickness), else the terrain.
  const half = h.radius > 2 ? h.radius : WALL_T / 2;
  const base = h.data.base ?? h.y;
  const top = h.data.top ?? t.surfaceY(h.x, Math.max(0, base - WALL_H - 30));
  const rising = top < base - 4 && base - top < WALL_H - 2;
  // Grit spilling off the crown as it grinds upward.
  if (rising && rand() < dt * 40 * k.scale) {
    const side = rand() < 0.5 ? -1 : 1;
    const c = t.colorAt(h.x + side * (half - 2), top + 4);
    const j = k.p.spawn(P_DEBRIS, h.x + side * half, top + rr(0, 8), side * rr(20, 70), rr(-60, 10), rr(1, 1.6), rr(2, 4), c >>> 24 >= 128 ? c : k.packHex('#9c958a'));
    if (j < 0) return;
  }
  // Dust plumes at the base.
  if (rand() < dt * 40 * k.scale) {
    const side = rand() < 0.5 ? -1 : 1;
    const j = k.p.spawn(P_DUST, h.x + side * (half + rr(0, 10)), base - 2, side * rr(40, 120), rr(-70, -20), rr(1, 1.7), rr(26, 44), k.dust[(rand() * 4) | 0]);
    if (j >= 0) { k.p.s1[j] = k.p.s0[j] * 2.6; k.p.alpha[j] = 0.62; }
  }
  if (rising) k.shake(dt * 0.9);
}

// --- Draw ------------------------------------------------------------------------------------

export function drawHazards2(ctx: CanvasRenderingContext2D, k: Kit, state: GameState, view: ViewInfo): void {
  for (const h of state.hazards) {
    switch (h.kind) {
      case 'meteorCall': drawMeteorCall(ctx, k, h, view.time); break;
      case 'chain': drawFuse(ctx, k, h); break;
      case 'acid': drawAcid(ctx, k, h, view.time); drawSimDrips(ctx, k, h, view.time); break;
      case 'eruption': drawVent(ctx, k, h, view.time); break;
      default: break;
    }
  }
  if (drips.some(d => d.on)) drawDrips(ctx, k, view.time);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
}

function drawMeteorCall(ctx: CanvasRenderingContext2D, k: Kit, h: HazardState, time: number): void {
  const f = fade(h, 0.4);
  const charge = clamp01(h.age / METEOR_CHARGE);
  const gy = k.groundY(h.x, h.y - 20);
  // Reduced motion: a steady warning instead of a strobe.
  const pulse = k.reducedMotion ? 0.6 : 0.5 + 0.5 * Math.sin(time * (8 + 10 * charge));
  const W = METEOR_SPREAD * 1.25;
  // Danger zone underlay (normal blend keeps the red readable on bright ground and sky).
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = (0.3 + 0.15 * pulse) * f;
  ctx.drawImage(sprite(k.glowSpr('#ff3a1a', 0)), h.x - W, gy - W * 0.22, W * 2, W * 0.44);
  // Warning column: a red haze rising off the marked ground (upper half of a stretched glow).
  const col = sprite(k.glowSpr('#ff4a1a', 0));
  const cw = METEOR_SPREAD * (0.9 + 0.3 * pulse), chh = 260 + 140 * charge;
  ctx.globalAlpha = (0.14 + 0.14 * pulse) * f;
  ctx.drawImage(col, 0, 0, col.width, col.height / 2, h.x - cw / 2, gy - chh, cw, chh);
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = (0.18 + 0.2 * pulse) * f;
  ctx.drawImage(col, 0, 0, col.width, col.height / 2, h.x - cw * 0.3, gy - chh * 0.8, cw * 0.6, chh * 0.8);
  ctx.globalAlpha = (0.35 + 0.35 * pulse) * f;
  const gs = 50 + 40 * charge;
  ctx.drawImage(sprite(k.glowSpr('#ff5a1f', 0.6)), h.x - gs / 2, gy - gs / 2, gs, gs);
  // Converging target rings on the ground (flattened), dashed and counter-rotating.
  ctx.save();
  ctx.translate(h.x, gy - 1);
  ctx.scale(1, 0.24);
  ctx.strokeStyle = '#ff8a4c';
  ctx.lineWidth = 3;
  for (let i = 0; i < 3; i++) {
    const rad = W * (1 - 0.55 * charge) * (0.45 + i * 0.3);
    const rot = time * (i & 1 ? -1.6 : 1.6) + i;
    ctx.globalAlpha = (0.45 + 0.4 * pulse) * f * (1 - i * 0.2);
    ctx.beginPath();
    for (let s = 0; s < 4; s++) {
      const a0 = rot + s * (TAU / 4);
      ctx.moveTo(Math.cos(a0) * rad, Math.sin(a0) * rad);
      ctx.arc(0, 0, rad, a0, a0 + TAU / 4 - 0.6);
    }
    ctx.stroke();
  }
  ctx.restore();
  // Where each meteor still to come will land (data.o{i} offsets, aimed at mark + 0.35 × offset).
  const n = Math.min(16, h.data.n ?? 0), spawned = h.data.spawned ?? 0;
  if (n > 0) {
    ctx.strokeStyle = '#ffb070';
    ctx.lineWidth = 1.6;
    for (let i = spawned; i < n; i++) {
      const tx = h.x + (h.data[MO[i]] ?? 0) * 0.35;
      const ty = k.groundY(tx, gy - 30);
      ctx.globalAlpha = (0.5 + 0.4 * pulse) * f;
      ctx.beginPath();
      ctx.ellipse(tx, ty - 1, 7 + 3 * pulse, 2.4, 0, 0, TAU);
      ctx.stroke();
    }
  }
  // Sky glow gathering above the mark.
  const sg = METEOR_SPREAD * (1.6 + charge);
  ctx.globalAlpha = (0.25 + 0.35 * charge) * f * (0.8 + 0.2 * pulse);
  ctx.drawImage(sprite(k.glowSpr('#ff7a3a', 0.2)), h.x - sg, 40 - sg * 0.35, sg * 2, sg * 0.7);
  ctx.globalCompositeOperation = 'source-over';
}

function drawFuse(ctx: CanvasRenderingContext2D, k: Kit, h: HazardState): void {
  const f = fuseHead(k, h);
  if (!f) return;
  // The burnt trail behind the spark: a glowing line hugging the ground.
  ctx.globalCompositeOperation = 'lighter';
  ctx.strokeStyle = '#ffb347';
  ctx.lineCap = 'round';
  ctx.lineWidth = 2.4;
  ctx.globalAlpha = 0.75;
  ctx.beginPath();
  const x0 = fuse.x, x1 = f.x;
  const steps = Math.max(2, Math.ceil(Math.abs(x1 - x0) / 6));
  for (let i = 0; i <= steps; i++) {
    const x = x0 + (x1 - x0) * (i / steps);
    const y = k.groundY(x, fuse.y - 60) - 1.5;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.stroke();
  // The spark head.
  const s = 26 + 8 * Math.sin(k.now * 60);
  ctx.globalAlpha = 1;
  ctx.drawImage(sprite(k.glowSpr('#ffd36b', 0.8)), f.x - s / 2, f.y - 3 - s / 2, s, s);
  ctx.drawImage(sprite(k.glowWhite), f.x - 5, f.y - 8, 10, 10);
  ctx.globalCompositeOperation = 'source-over';
}

function drawAcid(ctx: CanvasRenderingContext2D, k: Kit, h: HazardState, time: number): void {
  const f = fade(h, 0.6);
  const gy = k.groundY(h.x, h.y - 10);
  const W = ACID_EAT * 1.7;
  // Pool body (normal blend) with a lighter surface line, then glow and bubbles (additive).
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 0.85 * f;
  ctx.fillStyle = '#3fae12';
  ctx.beginPath();
  ctx.ellipse(h.x, gy + 1, W, 5 + Math.sin(time * 5) * 0.6, 0, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#b6ff3b';
  ctx.globalAlpha = 0.9 * f;
  ctx.beginPath();
  ctx.ellipse(h.x, gy - 1, W * 0.8, 2, 0, 0, TAU);
  ctx.fill();
  // Sickly green haze over the pool: a normal-blend wash (keeps its hue on day skies) and a faint glow.
  const gs = W * 4;
  ctx.globalAlpha = (0.3 + 0.08 * Math.sin(time * 7)) * f;
  ctx.drawImage(sprite(k.glowSpr('#46c010', 0)), h.x - gs / 2, gy - gs * 0.45, gs, gs * 0.6);
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = (0.22 + 0.06 * Math.sin(time * 7)) * f;
  ctx.drawImage(sprite(k.glowSpr('#7dff1a', 0.3)), h.x - gs / 4, gy - gs / 4, gs / 2, gs / 2);
  ctx.fillStyle = '#e6ff9a';
  for (let i = 0; i < 6; i++) {
    const ph = (time * (1.3 + i * 0.37) + i * 0.61) % 1;
    const bx = h.x + Math.sin(i * 2.7 + h.id) * W * 0.75;
    const r = 1.2 + 2.6 * ph;
    ctx.globalAlpha = (1 - ph) * 0.9 * f;
    ctx.beginPath();
    ctx.arc(bx, gy - 1 - ph * 4, r, 0, TAU);
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';
}

function drawDrips(ctx: CanvasRenderingContext2D, k: Kit, time: number): void {
  for (const d of drips) if (d.on) drawDrip(ctx, k, d.x, d.y, d.vy > 0, time, 1);
}

/** One glowing acid drip: a bead (normal blend) with a hot additive halo and a sizzling glint. */
function drawDrip(ctx: CanvasRenderingContext2D, k: Kit, x: number, y: number, falling: boolean, time: number, a: number): void {
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 0.95 * a;
  ctx.fillStyle = '#7ee01a';
  ctx.beginPath();
  ctx.ellipse(x, y - 2, 3.6, falling ? 4.6 : 2.8, 0, 0, TAU);
  ctx.fill();
  ctx.globalCompositeOperation = 'lighter';
  const s = 22 + 6 * Math.sin(time * 30 + x);
  ctx.globalAlpha = 0.8 * a;
  ctx.drawImage(sprite(k.glowSpr('#9dff2a', 0.5)), x - s / 2, y - 2 - s / 2, s, s);
  ctx.fillStyle = '#f4ffd0';
  ctx.globalAlpha = 0.9 * a;
  ctx.fillRect(x - 1, y - 4, 2, 2);
  ctx.globalCompositeOperation = 'source-over';
}

function drawSimDrips(ctx: CanvasRenderingContext2D, k: Kit, h: HazardState, time: number): void {
  const a = fade(h, 0.5);
  for (let i = 0, n = simDrips(h); i < n; i++) {
    const st = h.data[DS[i]];
    if (st === 2) continue;
    drawDrip(ctx, k, h.data[DX[i]], h.data[DY[i]], st === 1, time, a);
  }
}

function drawVent(ctx: CanvasRenderingContext2D, k: Kit, h: HazardState, time: number): void {
  const f = fade(h, 0.8);
  const vy = k.groundY(h.x, h.y - 40);
  const throb = 0.75 + 0.25 * Math.sin(time * 9) * Math.sin(time * 5.3);
  ctx.globalCompositeOperation = 'lighter';
  const gs = (60 + 30 * throb) * f;
  ctx.globalAlpha = 0.7 * f;
  ctx.drawImage(sprite(k.glowSpr('#ff5a1f', 0.3)), h.x - gs / 2, vy - gs / 2, gs, gs);
  const cs = 18 * throb;
  ctx.globalAlpha = 0.95 * f;
  ctx.drawImage(sprite(k.glowSpr('#ffd04a', 0.9)), h.x - cs / 2, vy - 2 - cs / 2, cs, cs);
  // Molten lip of the crater (normal blend so it reads as lava, not light).
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 0.9 * f;
  ctx.fillStyle = '#ff7a1a';
  ctx.beginPath();
  ctx.ellipse(h.x, vy + 1, 7, 2.6, 0, 0, TAU);
  ctx.fill();
}

// --- Lights and heat haze ---------------------------------------------------------------------

export function hazardLights2(k: Kit, state: GameState, time: number, push: LightPush): void {
  for (const h of state.hazards) {
    switch (h.kind) {
      case 'meteorCall': {
        const pulse = 0.5 + 0.5 * Math.sin(time * 12);
        push(h.x, k.groundY(h.x, h.y - 20), 150, '#ff4a1a', (0.5 + 0.4 * pulse) * fade(h, 0.4));
        break;
      }
      case 'chain': {
        const f = fuseHead(k, h);
        if (f) push(f.x, f.y - 4, 90, '#ffc860', 0.8);
        break;
      }
      case 'acid': {
        push(h.x, k.groundY(h.x, h.y - 10), 110, '#8dff3a', 0.6 * fade(h, 0.6));
        for (let i = 0, n = Math.min(4, simDrips(h)); i < n; i++) if (h.data[DS[i]] !== 2) push(h.data[DX[i]], h.data[DY[i]], 50, '#9dff2a', 0.4);
        break;
      }
      case 'eruption': push(h.x, k.groundY(h.x, h.y - 40), 200, '#ff6a20', (0.9 + 0.3 * Math.sin(time * 9)) * fade(h, 0.8)); break;
      default: break;
    }
  }
  for (const d of drips) if (d.on) push(d.x, d.y, 50, '#9dff2a', 0.45);
}

/** Heat haze from live hazards (world x, y, radius, strength). */
export function hazardHazes(k: Kit, state: GameState, push: (x: number, y: number, r: number, s: number) => void): void {
  for (const h of state.hazards) {
    if (h.kind === 'eruption') push(h.x, k.groundY(h.x, h.y - 40) - 70, 110, 0.6 * fade(h, 0.8));
    else if (h.kind === 'lava' && h.age < h.life * 0.5) push(h.x, h.y - 20, 30, 0.25);
    else if (h.kind === 'beam' && (h.data.firing !== undefined ? h.data.firing > 0 : h.age >= BEAM_CHARGE)) {
      // The plasma column shimmers along its whole height, strongest at the ground.
      const gy = k.groundY(h.x, h.y - 20);
      const hw = Math.max(10, h.radius);
      push(h.x, gy - hw * 2, hw * 4.5, 0.9);
      push(h.x, gy - hw * 9, hw * 4, 0.6);
      push(h.x, gy - hw * 16, hw * 4, 0.45);
    }
  }
}
