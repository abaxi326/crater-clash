/**
 * Event visuals for the sky-strike, cluster and terrain-shaper weapons (meteor, chain, acid, eruption,
 * sinkhole, wall) plus the laser treatments of the utilities (Aegis lattice, Blink teleport beam) and
 * the Hydra split. Live, per-frame visuals of their hazards are in hazards2.ts; shared trackers
 * (domino fuse, acid drip runners) live here because events feed them.
 */
import type { GameEvent, GameEventOf } from '../../core/events.ts';
import type { GameState } from '../../core/types.ts';
import { WEAPONS } from '../../core/weapons.ts';
import { P_DEBRIS, P_EMBER, P_SMOKE } from '../particles.ts';
import { E_HEXGRID, E_STROKE_RING } from './effects.ts';
import { acidFumes, chainState, cracks } from './impacts.ts';
import { rand, rr, type Kit } from './kit.ts';

const ACID = '#b6ff3b';
const GOLD = '#ffd36b';

/** Domino fuse: where the last link went off and when (Kit clock). Read by the chain hazard visual. */
export const fuse = { x: 0, y: 0, at: -1e9, dir: 0, step: 0, last: true };

/**
 * Cosmetic acid drip runners: each 'drip' event starts (or re-anchors) a glowing bead that slides down
 * the steepest descent of the ground like the simulated drip, sizzling as it goes, until 'dry'.
 */
export interface Drip { x: number; y: number; vy: number; on: boolean; age: number }
export const drips: Drip[] = Array.from({ length: 16 }, () => ({ x: 0, y: 0, vy: 0, on: false, age: 0 }));
const DRIP_SPEED = WEAPONS.acid.params.dripSpeed ?? 60;

/** Forgets live trackers (round start / clear). */
export function resetWeaponFx(): void {
  for (const d of drips) d.on = false;
  fuse.last = true; fuse.dir = 0; fuse.at = -1e9;
}

/** Requests the final-shot cinematic at (x, y) with strength s (consumed only if armed). */
export type Cinematic = (x: number, y: number, s: number) => void;

/** Returns true when the event was handled here. */
export function weaponEvent(k: Kit, e: GameEvent, state: GameState, cinematic: Cinematic): boolean {
  switch (e.type) {
    case 'meteor': meteor(k, e); return true;
    case 'chain': chain(k, e, state); return true;
    case 'acid': acid(k, e, state); return true;
    case 'eruption': eruption(k, e); return true;
    case 'sinkhole': sinkhole(k, e, cinematic); return true;
    case 'wall': wall(k, e, cinematic); return true;
    default: return false;
  }
}

function strokeRing(k: Kit, x: number, y: number, r0: number, r1: number, color: string, width: number, life: number, a = 0.9): void {
  const r = k.fx.add(E_STROKE_RING, x, y, life);
  r.r = r0; r.r2 = r1; r.color = color; r.w = width; r.a = a;
}

// --- Meteor Rain ---------------------------------------------------------------------------

function meteor(k: Kit, e: GameEventOf<'meteor'>): void {
  if (e.phase === 'mark') {
    // The beacon plants: a red ping on the ground and a pulse straight up to the sky.
    k.flash(e.x, e.y, 46, k.glowSpr('#ff5a1f', 0.6), 0.3, 0.9);
    strokeRing(k, e.x, e.y - 2, 6, 80, '#ff8a4c', 3, 0.6);
    k.groundWave(e.x, e.y, 10, 140, '#ff5a1f', 0.7, 0.8, 0.22);
    k.laser(e.x, e.y - 6, e.x, Math.max(-60, e.y - 900), '#ff8a4c', 1.6, 0.45, 0.8, true);
    k.light(e.x, e.y, 120, '#ff5a1f', 0.8, 0.5);
    return;
  }
  // A meteor enters: a flare where it breaks in and a quick ionised streak ahead of it.
  const top = Math.max(0, e.y);
  k.flash(e.x, top + 10, 70, k.glowSpr('#ffb070', 0.7), 0.25, 0.9);
  k.p.bodyMode = true;
  k.sparks(e.x, top + 10, 6, 120, 320, k.sparkSpr('#ffcf8a'), 0.3, 2.6, Math.PI / 2, 0.8);
  k.p.bodyMode = false;
  k.light(e.x, top + 40, 160, '#ff8a3c', 0.6, 0.3);
  k.shake(0.03);
}

// --- Domino --------------------------------------------------------------------------------

function chain(k: Kit, e: GameEventOf<'chain'>, state: GameState): void {
  chainState.step = e.step;
  // Direction of the walk: from the previous link, or toward the active shooter's rival for the first.
  let dir = fuse.step < e.step && fuse.at > k.now - 1 ? Math.sign(e.x - fuse.x) : 0;
  if (!dir) {
    const shooter = state.tanks[state.activePlayer], rival = state.tanks[1 - state.activePlayer];
    dir = Math.abs(rival.x - e.x) < 20 ? Math.sign(e.x - shooter.x) || 1 : Math.sign(rival.x - e.x) || 1;
  }
  fuse.x = e.x; fuse.y = e.y; fuse.at = k.now; fuse.dir = dir; fuse.step = e.step; fuse.last = e.last;
  // The fuse spark arrives: a bright snap of gold just before the link blows.
  k.flash(e.x, e.y - 3, 22, k.glowSpr('#fff3c0', 0.9), 0.1, 1);
  if (e.last) {
    // Finale: a burst of gold pips and a wide crisp ring.
    k.later(0.05, () => {
      k.p.bodyMode = true;
      k.stars(e.x, e.y - 10, 12, 220, k.starSpr(GOLD), 0.9, 12);
      k.p.bodyMode = false;
      strokeRing(k, e.x, e.y - 4, 8, 70, GOLD, 2.2, 0.4, 0.8);
      k.light(e.x, e.y, 200, GOLD, 1, 0.3);
    });
  }
}

// --- Acid Flask ----------------------------------------------------------------------------

function acid(k: Kit, e: GameEventOf<'acid'>, state: GameState): void {
  if (e.phase === 'splash') {
    for (const d of drips) d.on = false;
    return;
  }
  if (e.phase === 'dry') {
    // The acid is spent: a last hiss of fumes over every live drip.
    for (const d of drips) {
      if (!d.on) continue;
      acidFumes(k, d.x, d.y - 2, 10, 2);
      d.on = false;
    }
    acidFumes(k, e.x, e.y - 2, 16, 3);
    return;
  }
  // Sizzle where it lands.
  k.sparks(e.x, e.y - 2, 5, 60, 180, k.sparkSpr('#e6ff9a'), 0.3, 1.8, -Math.PI / 2, 1);
  k.flash(e.x, e.y - 2, 16, k.glowSpr(ACID, 0.6), 0.25, 0.7);
  // The sim publishes its drips (hazard data.n …): draw those; otherwise run cosmetic runners.
  for (const h of state.hazards) if (h.kind === 'acid' && (h.data.n ?? 0) > 0) return;
  // A drip starts or lands somewhere new: re-anchor the nearest runner, or start a free one.
  let best: Drip | null = null, bd = 18 * 18;
  for (const d of drips) {
    if (!d.on) continue;
    const dd = (d.x - e.x) ** 2 + (d.y - e.y) ** 2;
    if (dd < bd) { bd = dd; best = d; }
  }
  if (!best) best = drips.find(d => !d.on) ?? null;
  if (!best) return;
  const fresh = !best.on;
  best.x = e.x; best.y = e.y; best.vy = 0; best.on = true;
  if (fresh) best.age = 0;
}

/** Moves the drip runners (called every frame while an acid hazard lives) and emits their sizzle. */
export function updateDrips(k: Kit, dt: number, alive: boolean): void {
  const t = k.terrain;
  for (const d of drips) {
    if (!d.on) continue;
    d.age += dt;
    if (!alive || !t || d.age > 6) { d.on = false; continue; }
    if (!t.isSolid(d.x, d.y + 2)) {
      // Open air below: fall.
      d.vy = Math.min(600, d.vy + 900 * dt);
      d.y += d.vy * dt;
      if (d.y > t.h) d.on = false;
      continue;
    }
    d.vy = 0;
    // Slide down the steeper side.
    const l = t.surfaceY(d.x - 5, d.y - 24), r = t.surfaceY(d.x + 5, d.y - 24);
    const dir = Math.abs(l - r) < 1 ? 0 : l > r ? -1 : 1;
    if (dir) d.x += dir * DRIP_SPEED * dt;
    d.y = t.surfaceY(d.x, d.y - 24);
    if (rand() < dt * 18 * k.scale) k.sparks(d.x, d.y - 2, 1, 40, 140, k.sparkSpr('#e6ff9a'), 0.25, 1.6, -Math.PI / 2, 0.9);
    if (rand() < dt * 3 * k.scale) acidFumes(k, d.x, d.y - 3, 8, 1);
  }
}

// --- Caldera -------------------------------------------------------------------------------

function eruption(k: Kit, e: GameEventOf<'eruption'>): void {
  if (e.phase === 'rise') {
    // The cone heaves up: rock chunks and dust shoved aside, a red glow kindling in the vent.
    k.dustRing(e.x, e.y + 20, 40, 14, 30);
    k.dustPuff(e.x, e.y + 6, 6, 30, 40, 1.8, 0, -40);
    k.debris(e.x, e.y + 10, 24, 10, 260, 5);
    k.flash(e.x, e.y, 60, k.glowSpr('#ff5a1f', 0.4), 0.5, 0.7);
    k.light(e.x, e.y, 160, '#ff6a20', 1, 0.6);
    k.shake(0.18);
    return;
  }
  if (e.phase === 'burst') {
    // A lava bomb leaves the vent: a blast of fire and sparks, a smoke puff and a shudder.
    k.flash(e.x, e.y - 6, 40, k.glowSpr('#fff0c0', 0.9), 0.1);
    k.flash(e.x, e.y - 10, 90, k.glowSpr('#ff6a00', 0.3), 0.3, 0.6);
    k.fire(e.x, e.y - 8, 8, 6, 26, 0.5, 220, true);
    k.sparks(e.x, e.y - 6, 12, 260, 620, k.sparkSpr('#ffb04a'), 0.55, 3, -Math.PI / 2, 0.55);
    k.smoke(e.x, e.y - 20, 2, 8, 46, 2.4, 70, true, 0.6);
    k.light(e.x, e.y - 10, 200, '#ff7a1a', 1.3, 0.3);
    k.shake(0.08);
    return;
  }
  // Goes quiet: a last sigh of smoke and a cooling crust.
  k.smoke(e.x, e.y - 10, 4, 10, 50, 3, 40, true, 0.5);
  k.embers(e.x, e.y - 4, 8, 90, k.emberOrange, 1.4, 4, 8);
}

// --- Sinkhole ------------------------------------------------------------------------------

function sinkhole(k: Kit, e: GameEventOf<'sinkhole'>, cinematic: Cinematic): void {
  if (e.phase === 'open') {
    cinematic(e.x, e.y, 0.9);
    cracks(k, e.x, e.y, e.radius * 1.7, 8, '#c99a63', 2.4);
    k.groundWave(e.x, e.y, e.radius * 0.4, e.radius * 2.2, k.dustColor, 0.9, 0.8, 0.2);
    k.dustPuff(e.x, e.y, 6, e.radius * 0.6, 40, 1.6, 0, -20, true);
    k.shake(0.3);
    k.shockwave(e.x, e.y, 0.35);
    return;
  }
  // The funnel completes: a dust cloud boils up out of the hole and debris rattles down.
  const r = e.radius;
  for (let i = 0; i < 3; i++) {
    k.later(i * 0.1, () => k.dustPuff(e.x, e.y + r * 0.2, 5, r * 0.4, r * 0.9, 2.6, 0, -70 + i * 15));
  }
  k.dustRing(e.x, e.y, r * 0.9, 14, r * 0.6);
  const n = k.n(14, 5);
  for (let i = 0; i < n; i++) {
    const gx = e.x + rr(-1, 1) * r;
    const c = k.terrain ? k.terrain.colorAt(gx, k.groundY(gx, e.y - 20) + 3) : 0;
    const j = k.p.spawn(P_DEBRIS, gx, e.y - rr(0, 20), -Math.sign(gx - e.x) * rr(20, 80), rr(-80, 0), rr(1.2, 2), rr(3, 7), c >>> 24 >= 128 ? c : k.packHex('#5a4636'));
    if (j < 0) break;
  }
  k.shake(0.22);
}

// --- Rampart -------------------------------------------------------------------------------

function wall(k: Kit, e: GameEventOf<'wall'>, cinematic: Cinematic): void {
  const half = e.width / 2;
  if (e.phase === 'rise') {
    cinematic(e.x, e.y - e.height * 0.5, 0.8);
    // Ground splits at the base: dust jets both sides, a low shock along the ground.
    k.dustPuff(e.x - half - 6, e.y, 6, 8, 40, 1.8, -70, -40);
    k.dustPuff(e.x + half + 6, e.y, 6, 8, 40, 1.8, 70, -40);
    k.groundWave(e.x, e.y, half, half * 7, k.dustColor, 0.8, 0.75, 0.2);
    k.debris(e.x, e.y, half, 10, 300, 4.5);
    k.shake(0.22);
    return;
  }
  // Complete: the wall locks in with a thud; grit trickles from its crown, dust settles at its feet.
  const topY = e.y - e.height;
  k.dustPuff(e.x, e.y, 8, half * 2.4, 46, 2.2, 0, -16, true);
  k.dustPuff(e.x, topY, 4, half, 26, 1.4, 0, -20);
  const stone = k.packHex('#9c958a');
  const n = k.n(12, 4);
  for (let i = 0; i < n; i++) {
    const j = k.p.spawn(P_DEBRIS, e.x + rr(-half, half), topY + rr(0, 6), rr(-60, 60), rr(-120, -20), rr(1.2, 2), rr(2.5, 5), stone);
    if (j < 0) break;
  }
  k.shake(0.3);
}

// --- Utilities and splits --------------------------------------------------------------------

/** Aegis: a laser hex lattice sweeps up over the tank (plays with the existing shield ripple). */
export function aegisLattice(k: Kit, x: number, y: number, R: number): void {
  const g = k.fx.add(E_HEXGRID, x, y, 1.1);
  g.r = R; g.r2 = 10; g.color = '#6ee7ff'; g.a = 1;
  k.laser(x - R, y + R * 0.3, x + R, y + R * 0.3, '#bff8ff', 1.4, 0.4, 0.8, false);
}

/** Blink: a thin teleport laser from the sky onto (x, y) with a scan ring at its foot. */
export function teleportBeam(k: Kit, x: number, y: number, color: string, delay = 0): void {
  const e = k.laser(x, Math.max(-60, y - 1100), x, y, color, 2.6, 0.55, 1, true);
  e.delay = delay;
  e.spr = k.glowSpr(color, 0.8);
  const r = k.fx.add(E_STROKE_RING, x, y - 2, 0.5);
  r.r = 4; r.r2 = 70; r.color = color; r.w = 2.5; r.a = 0.9; r.delay = delay;
}

/** Hydra split: green-gold rings and a hiss of sparks. */
export function hydraSplit(k: Kit, x: number, y: number, count: number): void {
  k.p.bodyMode = true;
  k.flash(x, y, 30, k.glowSpr('#f0fff6', 0.9), 0.1);
  k.flash(x, y, 70, k.glowSpr('#12d98a', 0.4), 0.3, 0.8);
  strokeRing(k, x, y, 6, 50 + count * 6, '#4dffb0', 2.6, 0.35);
  strokeRing(k, x, y, 4, 32 + count * 4, '#ffe27a', 1.6, 0.3, 0.9);
  k.sparks(x, y, 8 + count * 2, 120, 360, k.sparkSpr('#9affd2'), 0.35, 2.2, 0, Math.PI);
  k.p.bodyMode = false;
  const n = k.n(4, 2);
  for (let i = 0; i < n; i++) {
    const j = k.p.spawn(P_SMOKE, x, y, rr(-30, 30), rr(-30, 10), rr(0.6, 1), rr(10, 16), k.smokeLight[i & 3]);
    if (j >= 0) { k.p.s1[j] = k.p.s0[j] * 2.4; k.p.alpha[j] = 0.35; }
  }
  k.light(x, y, 150, '#3dffa8', 0.8, 0.22);
  k.shake(0.05);
}

/** Ash falling around (x, y) (caldera): grey flakes drifting down, the odd one still glowing. */
export function ashFall(k: Kit, x: number, y: number, spread: number, rate: number, dt: number): void {
  const n = k.n(rate * dt, 0);
  const grey = k.packHex('#77716b');
  for (let i = 0; i < n; i++) {
    const px = x + rr(-spread, spread), py = y - rr(80, 260);
    const glow = rand() < 0.18;
    const j = glow
      ? k.p.spawn(P_EMBER, px, py, rr(-10, 10), rr(20, 50), rr(1.4, 2.2), rr(2.5, 4), k.emberSpr('#ff8a3c'))
      : k.p.spawn(P_DEBRIS, px, py, rr(-10, 10), rr(20, 50), rr(1.8, 2.8), rr(1.6, 3), grey);
    if (j < 0) return;
    k.p.grav[j] = 0.04; k.p.wind[j] = 1.5; k.p.drag[j] = 1; k.p.vrot[j] *= 0.3;
  }
}
