/**
 * Gravity Well effects: projectiles absorbed by celestial bodies ('bodyImpact', one look per body
 * kind) and slingshot flares ('slingshot'). Debris and sparks fall back toward the body's centre via
 * the particle attractor (Particles.attract), so every impact also shows the body's pull.
 */
import type { GameEvent } from '../../core/events.ts';
import type { GameState, GravityBody, GravityBodyKind } from '../../core/types.ts';
import { WEAPONS } from '../../core/weapons.ts';
import { bodyAt } from '../../core/gravity.ts';
import { mixHex, rgbToHex, shadeHex, type RGB } from '../../core/color.ts';
import { bodyLook } from '../bodies/looks.ts';
import { TAU, clamp } from '../../core/math.ts';
import { stepFlight } from '../../sim/physics.ts';
import { P_DEBRIS, P_DUST, P_GLOW, P_SPARK } from '../particles.ts';
import { puffSprite } from '../sprites.ts';
import { E_ARC, E_IMPLODE, E_STRETCH, E_STROKE_RING, E_SWIRL } from './effects.ts';
import { rand, rr, type Kit } from './kit.ts';

type BodyImpact = Extract<GameEvent, { type: 'bodyImpact' }>;
type Slingshot = Extract<GameEvent, { type: 'slingshot' }>;

/** Fallback tones when a body's look is unavailable. */
const ROCK_FALLBACK = '#a89a8c';
const GAS_FALLBACK = '#f2c79a';
const VIOLET = '#b46cff';
const HOT_RIM = '#ffb35c';

const hex = (c: RGB): string => rgbToHex(c[0], c[1], c[2]);

/**
 * Surface colour of a body taken from the body renderer's deterministic look (so debris and cloud
 * splashes match the art): rocky worlds use the middle of their surface ramp, gas giants a light band.
 */
function surfaceColor(b: GravityBody | null, gas: boolean): string {
  if (!b) return gas ? GAS_FALLBACK : ROCK_FALLBACK;
  try {
    const look = bodyLook(b);
    const ramp = look.ramp;
    if (!ramp || ramp.length === 0) return gas ? GAS_FALLBACK : ROCK_FALLBACK;
    return hex(ramp[Math.min(ramp.length - 1, Math.floor(ramp.length * (gas ? 0.65 : 0.5)))]);
  } catch {
    return gas ? GAS_FALLBACK : ROCK_FALLBACK;
  }
}

function findBody(state: GameState, id: number): GravityBody | null {
  const bs = state.bodies;
  if (!bs) return null;
  for (let i = 0; i < bs.length; i++) if (bs[i].id === id) return bs[i];
  return null;
}

/** Weapon blast radius → effect scale (utility weapons with radius 0 still get a small splash). */
const weaponScale = (radius: number): number => (radius > 0 ? clamp(radius / 40, 0.6, 1.8) : 0.7);

export function bodyImpact(k: Kit, e: BodyImpact, state: GameState): void {
  const body = findBody(state, e.bodyId);
  // Without the body (should not happen) fall back to a small free-space flash.
  const cx = body ? body.x : e.x, cy = body ? body.y : e.y + 1;
  const R = body ? body.radius : 30;
  let nx = e.x - cx, ny = e.y - cy;
  const nl = Math.hypot(nx, ny) || 1;
  nx /= nl; ny /= nl;
  const w = WEAPONS[e.weapon];
  const s = weaponScale(w.radius);
  const seed = body ? body.seed : 0;
  switch (e.kind) {
    case 'planet':
    case 'moon':
      rockyImpact(k, e.x, e.y, cx, cy, R, nx, ny, s, w.glow, surfaceColor(body, false), e.kind === 'moon');
      break;
    case 'gasGiant':
      gasImpact(k, e.x, e.y, cx, cy, R, nx, ny, s, w.glow, w.projectile.size, surfaceColor(body, true));
      break;
    case 'blackHole':
      blackHoleImpact(k, e.x, e.y, cx, cy, R, s, w.glow, w.projectile.size, seed, body ? body.tilt : 0);
      break;
  }
}

/** Planet / moon: surface flash, debris ring arcing back down, dust plume, surface shockwave, light. */
function rockyImpact(k: Kit, x: number, y: number, cx: number, cy: number, R: number, nx: number, ny: number,
  s: number, glow: string, rock: string, moon: boolean): void {
  const p = k.p;
  k.flash(x, y, 22 * s, k.glowWhite, 0.14);
  k.flash(x, y, 64 * s, k.glowSpr(glow, 0.5), 0.34, 0.9);
  k.tint(x, y, 40 * s, glow, 0.3, 0.35);
  // Shockwave skimming across the body's surface (clipped to its disc) plus a ring in space.
  const sr = k.fx.add(E_STROKE_RING, x, y, 0.5);
  sr.r = 3; sr.r2 = Math.min(R * 1.05, 52 * s); sr.color = mixHex(rock, '#fff1dc', 0.6); sr.w = 2.6 * s; sr.a = 0.75;
  sr.tx = cx; sr.ty = cy; sr.tr = R;
  // The struck spot glows hot and cools over a second and a half.
  const hot = k.flash(x - nx * 3, y - ny * 3, 13 * s, k.glowSpr('#ff8a3a', 0.45), 1.6, 0.9);
  hot.tx = cx; hot.ty = cy; hot.tr = R;
  k.ring(x, y, 5, 46 * s, k.ringWhite, 0.4, 0.75);
  k.shockwave(x, y, 0.3 * s);

  // Debris: chunks thrown up along the surface normal, falling back onto the body.
  const g = clamp(R * 7, 180, 420) * (moon ? 0.8 : 1);
  const hMax = (16 + R * 0.5) * s;
  const vMax = Math.sqrt(2 * g * hMax);
  const debris = k.packHex(shadeHex(rock, 0.7));
  const debrisLight = k.packHex(rock);
  const na = Math.atan2(ny, nx);
  const nDeb = k.n(24 * s, 8);
  for (let i = 0; i < nDeb; i++) {
    const a = na + (rand() * 2 - 1) * 1.15;
    const v = vMax * rr(0.35, 1);
    const j = p.spawn(P_DEBRIS, x + nx * 2, y + ny * 2, Math.cos(a) * v, Math.sin(a) * v, 3, rr(2.4, 5.4) * s, i & 1 ? debris : debrisLight);
    if (j < 0) break;
    p.drag[j] = 0.1;
    p.attract(j, cx, cy, R, g);
  }
  // Hot ejecta sparks, also falling back.
  const spark = k.sparkSpr(mixHex(glow, '#ffe2b0', 0.5));
  const nSp = k.n(12 * s, 4);
  for (let i = 0; i < nSp; i++) {
    const a = na + (rand() * 2 - 1) * 0.9;
    const v = vMax * rr(0.7, 1.5);
    const j = p.spawn(P_SPARK, x + nx * 3, y + ny * 3, Math.cos(a) * v, Math.sin(a) * v, rr(0.5, 0.9), rr(1.8, 2.8) * s, spark);
    if (j < 0) break;
    p.drag[j] = 0.4;
    p.attract(j, cx, cy, R, g * 1.3);
  }
  // Dust plume billowing out of the impact along the normal.
  const nDust = k.n(9 * s, 3);
  for (let i = 0; i < nDust; i++) {
    const a = na + (rand() * 2 - 1) * 0.6;
    const v = rr(20, 85) * s;
    const j = p.spawn(P_DUST, x + nx * 4, y + ny * 4, Math.cos(a) * v, Math.sin(a) * v, rr(0.9, 1.6), rr(12, 22) * s, puffSprite(rock, i & 3));
    if (j < 0) break;
    p.grav[j] = 0; p.wind[j] = 0; p.drag[j] = 2;
    p.s1[j] = p.s0[j] * rr(2, 2.8);
    p.alpha[j] = 0.5;
  }
  k.light(x, y, 170 * s, glow, 1.3, 0.35);
  k.shake(0.08 * s);
}

/** Gas giant: the shell sinks into the clouds, a swirl ripples out, the atmosphere glows. */
function gasImpact(k: Kit, x: number, y: number, cx: number, cy: number, R: number, nx: number, ny: number,
  s: number, glow: string, size: number, gas: string): void {
  const p = k.p;
  const sink = k.fx.add(E_STRETCH, x, y, 0.55);
  sink.tx = cx; sink.ty = cy; sink.r2 = Math.min(0.55, (26 * s) / R); sink.r = Math.max(3, size); sink.spr = 1;
  sink.color = glow;
  k.flash(x, y, 26 * s, k.glowSpr(mixHex(glow, '#ffffff', 0.5), 0.5), 0.2, 0.8);
  // Swirl in the cloud deck, a little inside the limb, clipped to the disc.
  const sw = k.fx.add(E_SWIRL, x - nx * 12 * s, y - ny * 12 * s, 1.6);
  sw.r = 6; sw.r2 = Math.min(R * 0.8, 30 + 18 * s); sw.w = 0.42;
  sw.rot = rand() * TAU; sw.vrot = (rand() < 0.5 ? -1 : 1) * (k.reducedMotion ? 1.2 : 2.6);
  sw.color = mixHex(gas, '#ffffff', 0.55); sw.a = 1;
  sw.tx = cx; sw.ty = cy; sw.tr = R;
  // Glow pulse through the atmosphere once the shell is under the clouds: a saturated wash (normal
  // blend, reads on bright cloud tops) under an additive bloom.
  const wash = k.tint(x - nx * 16 * s, y - ny * 16 * s, Math.min(R * 0.9, 48 * s), mixHex(glow, gas, 0.25), 0.9, 0.42);
  wash.delay = 0.15; wash.tx = cx; wash.ty = cy; wash.tr = R;
  const pulse = k.flash(x - nx * 16 * s, y - ny * 16 * s, Math.min(R * 1.2, 76 * s), k.glowSpr(mixHex(gas, glow, 0.5), 0.35), 1, 0.9);
  pulse.delay = 0.18; pulse.tx = cx; pulse.ty = cy; pulse.tr = R;
  const rim = k.fx.add(E_STROKE_RING, x, y, 0.8);
  rim.r = 4; rim.r2 = Math.min(R * 1.2, 64 * s); rim.color = mixHex(gas, '#ffffff', 0.4); rim.w = 2.4 * s; rim.a = 0.8;
  rim.tx = cx; rim.ty = cy; rim.tr = R; rim.delay = 0.1;
  // Cloud matter splashes up and is pulled back into the deck.
  const na = Math.atan2(ny, nx);
  const nW = k.n(9 * s, 4);
  const cloud = mixHex(gas, '#ffffff', 0.25);
  for (let i = 0; i < nW; i++) {
    const a = na + (rand() * 2 - 1) * 0.75;
    const v = rr(70, 150) * (0.7 + 0.3 * s);
    const j = p.spawn(P_DUST, x + nx * 3, y + ny * 3, Math.cos(a) * v, Math.sin(a) * v, rr(1, 1.5), rr(9, 15) * s, puffSprite(cloud, i & 3));
    if (j < 0) break;
    p.s1[j] = p.s0[j] * 2.2; p.alpha[j] = 0.6; p.drag[j] = 0.6;
    p.attract(j, cx, cy, R * 0.96, 420);
  }
  k.light(x, y, 210 * s, mixHex(gas, glow, 0.4), 1, 0.7);
  k.shake(0.05 * s);
}

/** Black hole: the shell is stretched and swallowed, sparks spiral in, then a violet flash. */
function blackHoleImpact(k: Kit, x: number, y: number, cx: number, cy: number, R: number, s: number,
  glow: string, size: number, seed: number, tilt: number): void {
  const p = k.p;
  const st = k.fx.add(E_STRETCH, x, y, 0.42);
  st.tx = cx; st.ty = cy; st.r2 = 1; st.r = Math.max(3, size * 1.1); st.spr = 0; st.color = glow;
  const imp = k.fx.add(E_IMPLODE, cx, cy, 0.4);
  imp.r = 60 * s; imp.spr = k.ringSpr(VIOLET); imp.a = 0.9;
  // Sparks on decaying orbits: tangential launch at ~circular speed, drag bleeds energy so they spiral in.
  const dir = seed % 2 < 1 ? 1 : -1;
  const pull = 2600;
  const sprA = k.sparkSpr('#d6b4ff'), sprB = k.sparkSpr(HOT_RIM), sprC = k.sparkSpr(mixHex(glow, '#ffffff', 0.3));
  const n = k.n(36 * s, 14);
  const arm0 = rand() * TAU;
  for (let i = 0; i < n; i++) {
    // Two log-spiral arms winding in toward the horizon.
    const u = rand();
    const a = arm0 + (i & 1) * Math.PI + dir * u * 2.4 + rr(-0.18, 0.18);
    const d = R * (1.7 + 3 * u) * (0.85 + 0.25 * s);
    const vc = Math.sqrt(pull * R * R / d) * rr(0.8, 1.02);
    const px = cx + Math.cos(a) * d, py = cy + Math.sin(a) * d;
    const tx = -Math.sin(a) * dir, ty = Math.cos(a) * dir;
    const spr = i % 3 === 0 ? sprB : i % 3 === 1 ? sprA : sprC;
    const j = p.spawn(P_SPARK, px, py, tx * vc - Math.cos(a) * 24, ty * vc - Math.sin(a) * 24, rr(1, 1.7), rr(2, 3.2) * s, spr);
    if (j < 0) break;
    p.drag[j] = rr(1.1, 1.7);
    p.attract(j, cx, cy, R * 0.9, pull);
  }
  k.flash(x, y, 20 * s, k.glowSpr(glow, 0.6), 0.2, 0.9);
  k.light(cx, cy, 140 * s, VIOLET, 0.7, 0.4);
  k.later(0.34, () => {
    // The horizon stays dark: a violet ring flash around it and twin polar jets.
    k.flash(cx, cy, 70 * s, k.glowSpr(VIOLET, 0.15), 0.5, 0.55);
    k.ring(cx, cy, R * 1.1, R + 46 * s, k.ringSpr('#e6d0ff'), 0.4, 1);
    const ring = k.fx.add(E_STROKE_RING, cx, cy, 0.6);
    ring.r = R; ring.r2 = R + 80 * s; ring.color = '#d9b8ff'; ring.w = 2.2 * s; ring.a = 0.7;
    const ja = tilt + Math.PI / 2; // jets leave perpendicular to the accretion disk
    for (let side = 0; side < 2; side++) {
      const a = ja + side * Math.PI;
      k.sparks(cx + Math.cos(a) * R, cy + Math.sin(a) * R, 9 * s, 260, 620, side ? sprA : sprC, 0.4, 2.6, a, 0.1);
      const jet = k.glow(cx + Math.cos(a) * R * 1.5, cy + Math.sin(a) * R * 1.5, 14 * s, 34 * s, k.glowSpr(VIOLET, 0.5), 0.4,
        Math.cos(a) * 160, Math.sin(a) * 160, 0.8);
      if (jet >= 0) p.drag[jet] = 3;
    }
    k.light(cx, cy, 220 * s, VIOLET, 1.5, 0.45);
    k.chroma(0.1 * s);
    k.shake(0.08 * s);
  });
}

// --- Slingshot -----------------------------------------------------------------------------

const scratch = { x: 0, y: 0, vx: 0, vy: 0 };
const ARC_STEP = 1 / 120;
const ARC_MAX = 96;

/**
 * Flare along the swing: predicts the projectile's path through the pass with the same integrator
 * the simulation uses, so the flare lies exactly on the real flight path; a glint and a few sparks
 * mark the entry.
 */
export function slingshot(k: Kit, e: Slingshot, state: GameState): void {
  const body = findBody(state, e.bodyId);
  // The projectile that triggered it (closest one at the event point).
  let best = -1, bestD = 40 * 40;
  const ps = state.projectiles;
  for (let i = 0; i < ps.length; i++) {
    const d = (ps[i].x - e.x) ** 2 + (ps[i].y - e.y) ** 2;
    if (d < bestD) { bestD = d; best = i; }
  }
  const sp = clamp(e.speed / 700, 0.6, 1.5);
  const pr = best >= 0 ? ps[best] : null;
  const w = pr ? WEAPONS[pr.weapon] : null;
  const color = w ? mixHex(w.glow, '#ffffff', 0.3) : '#e8f2ff';
  const R = body ? body.radius : 30;
  // Steering projectiles (homing) would leave the predicted curve: they get the glint only.
  if (pr && w && pr.mode !== 'homing' && state.bodies && state.bodies.length) {
    const ay = state.gravity * w.gravityScale;
    const T = clamp((Math.PI * R * 2.6) / Math.max(120, e.speed), 0.3, 0.75);
    const steps = Math.min(ARC_MAX - 1, Math.ceil(T / ARC_STEP));
    const fx = k.fx.add(E_ARC, e.x, e.y, steps * ARC_STEP + 0.35);
    if (!fx.pts || fx.pts.length < ARC_MAX * 2) fx.pts = new Float32Array(ARC_MAX * 2);
    const pts = fx.pts;
    scratch.x = pr.x; scratch.y = pr.y; scratch.vx = pr.vx; scratch.vy = pr.vy;
    pts[0] = scratch.x; pts[1] = scratch.y;
    let n = 1;
    for (let i = 0; i < steps; i++) {
      stepFlight(scratch, 0, ay, state.bodies, ARC_STEP, undefined, w.bodyPull);
      pts[n * 2] = scratch.x; pts[n * 2 + 1] = scratch.y;
      n++;
      if (bodyAt(state.bodies, scratch.x, scratch.y)) break;
    }
    fx.n = n;
    fx.r = (n - 1) * ARC_STEP;
    fx.life = fx.r + 0.35;
    fx.w = Math.max(2, w.projectile.size * 0.55) * (0.8 + 0.3 * sp);
    fx.color = color;
    fx.spr = k.glowSpr(color, 0.3);
    fx.a = 0.85;
  }
  // Glint at the entry point and sparks thrown along the direction of travel.
  k.flash(e.x, e.y, 30 * sp, k.starSpr(color), 0.3, 0.9);
  k.flash(e.x, e.y, 18 * sp, k.glowWhite, 0.16, 0.8);
  const dir = pr ? Math.atan2(pr.vy, pr.vx) : 0;
  k.sparks(e.x, e.y, 6 * sp, 120 * sp, 320 * sp, k.sparkSpr(color), 0.4, 2.2, dir, pr ? 0.45 : Math.PI);
  k.light(e.x, e.y, 110 * sp, color, 0.8, 0.3);
}
