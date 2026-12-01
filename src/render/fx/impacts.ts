/**
 * Per-weapon impact signatures. explosions.ts holds the generic blast per ExplosionKind; this module
 * gives every weapon its own look on top of (or instead of) it, so no two weapons land alike:
 * heavy shells get oversized fireballs, smoke columns, ground shockwaves and heat haze reaching past
 * the crater; clusters get crisp small pops; terrain shapers get dust, cracks and stains. Scorch
 * decals (char, glassed sand, frost, acid stain, ash) mark the ground around the crater.
 */
import type { GameEventOf } from '../../core/events.ts';
import { WEAPONS, type WeaponId } from '../../core/weapons.ts';
import { TAU } from '../../core/math.ts';
import { F_SMOKE_TAIL, LAYER_BACK, P_DEBRIS, P_EMBER, P_FIRE, P_GLOW, P_SHARD, P_SMOKE } from '../particles.ts';
import { beadSprite, puffSprite, shardSprite } from '../sprites.ts';
import { E_CRACKS, E_FIREBALL, E_RAYS, E_STROKE_RING } from './effects.ts';
import { explode, groundGlow } from './explosions.ts';
import { rand, rr, type Kit } from './kit.ts';
import { DECAL_ACID, DECAL_ASH, DECAL_CHAR, DECAL_GLASS } from './shapes.ts';

type Explosion = GameEventOf<'explosion'>;

const FUME = '#9fdc5a';
const ACID = '#b6ff3b';
const ACID_DEEP = '#4fd11a';
const GOLD = '#ffd36b';
const HYDRA = '#4dffb0';
const HYDRA_GOLD = '#ffe27a';

/** Domino link index of the next 'domino' blast (set by the 'chain' event just before it). */
export const chainState = { step: 0 };

/** Plays the impact for an explosion event. Returns true when the weapon has its own signature. */
export function weaponImpact(k: Kit, e: Explosion): boolean {
  const w = WEAPONS[e.weapon];
  const m = e.primary ? 1 : 0.55;
  const { x, y, radius: R } = e;
  switch (e.weapon as WeaponId) {
    case 'thunderhead': thunderhead(k, x, y, R, m, w.glow); return true;
    case 'burrower': burrowerPlume(k, x, y, R, m, w.glow); return true;
    case 'trident': trident(k, x, y, R, m); return true;
    case 'starfall': starlet(k, x, y, R, m, w.color); return true;
    case 'skipper': skipper(k, e, w.color, w.glow); return true;
    case 'ricochet': ricochet(k, x, y, R, m, w.color, w.glow); return true;
    case 'seeker': seeker(k, x, y, R, m, w.glow); return true;
    case 'faultline': faultline(k, e); return true;
    case 'meteor': meteorImpact(k, x, y, R, m); return true;
    case 'domino': domino(k, x, y, R, e.primary); return true;
    case 'hydra': hydra(k, x, y, R, e.primary); return true;
    case 'acid': acidSplash(k, x, y, R, m); return true;
    case 'caldera': caldera(k, x, y, R, e.primary); return true;
    case 'sinkhole': sinkholeOpen(k, x, y, R); return true;
    case 'magma':
      explode(k, e.kind, x, y, R, e.primary, w.color, w.glow);
      groundGlow(k, x, y, R, '#ff8a2a');
      k.decal(x, y, R, DECAL_GLASS, 8);
      k.haze(x, y - R * 0.8, R * 2.4, 0.55, 2.4);
      return true;
    case 'sunbeam':
      explode(k, e.kind, x, y, R, e.primary, w.color, w.glow);
      groundGlow(k, x, y, R, '#ffd75a');
      k.decal(x, y, R * 1.3, DECAL_GLASS, 10);
      return true;
    case 'tesla':
      explode(k, e.kind, x, y, R, e.primary, w.color, w.glow);
      groundGlow(k, x, y, R, '#5fc8ff');
      k.decal(x, y, R, DECAL_CHAR, 6, 0.7);
      return true;
    default: return false;
  }
}

// --- Shared building blocks -------------------------------------------------------------

/** Rock chunks: big tumbling debris in the ground's own colours, flung in a wide fan. */
function rocks(k: Kit, x: number, y: number, R: number, count: number, speed: number, size: number, spread = 1.2): void {
  const n = k.n(count);
  const t = k.terrain;
  for (let i = 0; i < n; i++) {
    const a = rand() * TAU, d = R * rr(0.6, 1.2);
    let c = t ? t.colorAt(x + Math.cos(a) * d, y + Math.abs(Math.sin(a)) * d) : 0;
    if (c >>> 24 < 128) c = k.packHex('#4a3d33');
    const up = -Math.PI / 2 + (rand() * 2 - 1) * spread;
    const sp = speed * rr(0.45, 1.1);
    const j = k.p.spawn(P_DEBRIS, x + Math.cos(a) * R * 0.3, y - rr(0, R * 0.3), Math.cos(up) * sp, Math.sin(up) * sp, rr(1.8, 3), size * rr(0.6, 1.5), c);
    if (j < 0) return;
    k.p.vrot[j] *= 0.5;
  }
}

/** A column of smoke: puffs released over `dur` seconds, rising faster at first, mushrooming at the top. */
function smokeColumn(k: Kit, x: number, y: number, R: number, dur: number, rise: number, dark = true, alpha = 0.62): void {
  const steps = Math.max(3, Math.round(dur / 0.14));
  for (let i = 0; i < steps; i++) {
    const f = i / steps;
    k.later(0.08 + i * 0.14, () => {
      const set = dark ? k.smokeDark : k.smokeLight;
      const j = k.p.spawn(P_SMOKE, x + rr(-0.12, 0.12) * R, y - R * 0.3, rr(-8, 8), -rise * (1.15 - f * 0.6), rr(2.6, 3.6), R * rr(0.7, 1) * (1 + f * 0.4), set[i & 3]);
      if (j < 0) return;
      k.p.s1[j] = k.p.s0[j] * rr(2.6, 3.4);
      k.p.alpha[j] = alpha * (k.reducedMotion ? 0.7 : 1) * (1 - f * 0.4);
      k.p.drag[j] = 0.9; k.p.grav[j] = -0.02;
    });
  }
}

/** Flames lingering on the ground around the blast for a few seconds (smoke tails on the way out). */
function lingeringFire(k: Kit, x: number, y: number, R: number, dur: number, size: number, rate = 8): void {
  const n = Math.max(2, Math.round(dur * rate * k.scale));
  for (let i = 0; i < n; i++) {
    k.later(0.2 + (i / n) * dur, () => {
      const gx = x + rr(-1.1, 1.1) * R;
      const gy = k.groundY(gx, y - R * 0.5);
      if (Math.abs(gy - y) > R * 1.6) return;
      const j = k.p.spawn(P_FIRE, gx, gy - 3, rr(-8, 8), rr(-70, -35), rr(0.45, 0.8), size * rr(0.7, 1.1), 0);
      if (j < 0) return;
      k.p.s1[j] = k.p.s0[j] * 0.6; k.p.grav[j] = -0.12; k.p.wind[j] = 1;
      if (rand() < 0.4) k.p.flags[j] |= F_SMOKE_TAIL;
    });
  }
  k.light(x, y - 10, R * 2.4, '#ff7a24', 0.55, dur + 0.4);
}

function strokeRing(k: Kit, x: number, y: number, r0: number, r1: number, color: string, width: number, life: number, a = 0.9, normal = false): void {
  const r = k.fx.add(E_STROKE_RING, x, y, life);
  r.r = r0; r.r2 = r1; r.color = color; r.w = width; r.a = a; r.normal = normal;
}

function fireball(k: Kit, x: number, y: number, r: number, life: number): void {
  const fb = k.fx.add(E_FIREBALL, x, y, life);
  fb.r = r;
}

// --- Shells ----------------------------------------------------------------------------

/**
 * Thunderhead: the biggest conventional blast. Blinding core, an oversized fireball reaching well past
 * the crater, a second rolling fireball, a mushrooming smoke column, a ground shockwave of dust,
 * heat haze, rock chunks, embers and fires that linger on the rim.
 */
function thunderhead(k: Kit, x: number, y: number, R: number, m: number, glow: string): void {
  const s = R / 78;
  explode(k, 'heavy', x, y, R, m === 1, '#ff5a36', glow);
  fireball(k, x, y - R * 0.25, R * 1.55, 1.05);
  k.later(0.22, () => fireball(k, x + rr(-0.1, 0.1) * R, y - R * 1.15, R * 1.05, 1.0));
  k.tint(x, y - R * 0.4, R * 3.6, '#ff7a2a', 0.8, 0.35);
  k.groundWave(x, y, R * 0.6, R * 4.6, k.dustColor, 0.9, 0.85, 0.22);
  k.groundWave(x, y, R * 0.4, R * 3.4, '#fff1d6', 0.45, 0.7, 0.3);
  rocks(k, x, y, R, 26 * s * m, 560, 11);
  smokeColumn(k, x, y - R * 0.4, R * 0.9, 2.2, 120);
  k.embers(x, y - R * 0.6, 26 * s * m, 300, k.emberOrange, 2.6, 6, R * 0.5);
  lingeringFire(k, x, y, R * 0.9, 3.2, R * 0.42);
  k.haze(x, y - R * 0.9, R * 3.2, 0.9, 2.6);
  k.decal(x, y, R, DECAL_CHAR, 11);
  groundGlow(k, x, y, R * 1.3, '#ff8a30');
  k.light(x, y - R * 0.6, R * 7.5, '#ff9a40', 2.4 * m, 0.8);
}

/** Burrower: erupts from below in a dirt-and-rock plume (a geyser, not a mushroom). */
function burrowerPlume(k: Kit, x: number, y: number, R: number, m: number, glow: string): void {
  const s = R / 56;
  k.flash(x, y, R * 1.3, k.glowWhite, 0.14);
  k.flash(x, y, R * 2.6, k.glowSpr(glow, 0.3), 0.35, 0.45);
  fireball(k, x, y - R * 0.2, R * 0.95, 0.7);
  // The plume: a narrow, tall fan of clods and rocks.
  const n = k.n(46 * s * m, 10);
  const dirt = k.packHex(k.dustColor);
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + rr(-0.38, 0.38);
    const sp = rr(320, 820);
    let c = k.terrain ? k.terrain.colorAt(x + rr(-R, R) * 0.6, y + rr(0, R) * 0.8) : 0;
    if (c >>> 24 < 128) c = dirt;
    if (k.p.spawn(P_DEBRIS, x + rr(-R, R) * 0.25, y, Math.cos(a) * sp, Math.sin(a) * sp, rr(1.6, 2.8), rr(4, 11), c) < 0) break;
  }
  // Dust column riding the plume, then rolling out.
  for (let i = 0; i < 5; i++) {
    k.later(i * 0.07, () => k.dustPuff(x, y - R * (0.3 + i * 0.45), 3 * m + 1, R * 0.35, R * 1.1, 2.4, 0, -120 + i * 18));
  }
  k.dustRing(x, y, R * 1.2, 18 * s * m, R * 0.85);
  k.groundWave(x, y, R * 0.5, R * 3.2, k.dustColor, 0.75, 0.75);
  k.sparks(x, y, 16 * s * m, 220, 520, k.sparkGold, 0.5, 3, -Math.PI / 2, 0.6);
  k.embers(x, y - R * 0.3, 12 * s * m, 200, k.emberOrange, 1.6, 5);
  k.later(0.2, () => k.smoke(x, y - R, 3 * m, R * 0.4, R * 1.5, 2.8, 50, true, 0.5));
  k.decal(x, y, R, DECAL_CHAR, 8, 0.8);
  groundGlow(k, x, y, R, '#ff9a40');
  k.light(x, y, R * 4.5, '#ffb35c', 1.6 * m, 0.45);
  k.shake(0.45 * m);
  if (m === 1) { k.shockwave(x, y, 0.8); k.hitStop(0.05); }
}

/** Trident: cyan-tinted blast with three upward spikes of light. */
function trident(k: Kit, x: number, y: number, R: number, m: number): void {
  const s = R / 34;
  k.tint(x, y, R * 2.4, '#19d3ff', 0.4, 0.45);
  k.flash(x, y, R * 1.2, k.glowSpr('#e6fdff', 0.9), 0.12);
  k.flash(x, y, R * 2.6, k.glowSpr('#19d3ff', 0.3), 0.32, 0.6);
  fireball(k, x, y - R * 0.1, R * 0.8, 0.55);
  for (let i = -1; i <= 1; i++) {
    const a = -Math.PI / 2 + i * 0.32;
    k.laser(x, y, x + Math.cos(a) * R * 2.6, y + Math.sin(a) * R * 2.6, '#6ff3ff', 2.2, 0.28, 0.9, false);
  }
  k.sparks(x, y, 18 * s * m, 240, 620, k.sparkSpr('#6ff3ff'), 0.45, 3, -Math.PI / 2, 1.1);
  k.debris(x, y, R, 10 * s * m, 300, 4.5);
  strokeRing(k, x, y, R * 0.3, R * 2.2, '#6ff3ff', 2.5, 0.35);
  k.smoke(x, y - R * 0.4, 2 * m, R * 0.3, R * 1.3, 2, 34, true, 0.5);
  k.dustRing(x, y, R, 8 * s * m, R * 0.7);
  k.decal(x, y, R, DECAL_CHAR, 7, 0.75);
  groundGlow(k, x, y, R, '#38d6ff');
  k.light(x, y, R * 4.5, '#5fe6ff', 1.4 * m, 0.35);
  k.shake(0.18 * m);
  if (m === 1) k.shockwave(x, y, 0.35);
}

/** Starfall starlet: a crisp five-point golden star pop with twinkles. */
function starlet(k: Kit, x: number, y: number, R: number, m: number, color: string): void {
  k.p.bodyMode = true;
  k.flash(x, y, R * 1.3, k.glowWhite, 0.1);
  k.flash(x, y, R * 2.4, k.glowSpr('#ffd84a', 0.4), 0.26, 0.6);
  const rays = k.fx.add(E_RAYS, x, y, 0.42);
  rays.n = 10; rays.r = R * 0.3; rays.r2 = R * 2.1; rays.w = R * 0.16; rays.color = '#ffe66d'; rays.rot = rand() * TAU; rays.vrot = 1.5;
  k.stars(x, y, 7 * m + 2, 170, k.starSpr(color), 0.8, 13);
  k.sparks(x, y, 7 * m, 140, 360, k.sparkSpr('#fff3b0'), 0.35, 2.4, 0, Math.PI);
  k.debris(x, y, R, 4 * m, 200, 3);
  k.p.bodyMode = false;
  k.smoke(x, y - R * 0.2, 1, R * 0.2, R * 1.1, 1.2, 22, false, 0.3);
  k.light(x, y, R * 4, '#ffe066', 0.9, 0.25);
  k.shake(0.06);
}

/** Skipstone: green pops with a sideways dust kick on every skip; a green-ringed final blast. */
function skipper(k: Kit, e: Explosion, color: string, glow: string): void {
  const { x, y, radius: R } = e;
  if (!e.primary) {
    k.flash(x, y, R * 1.6, k.glowSpr('#eaffd8', 0.9), 0.1);
    k.flash(x, y, R * 2.4, k.glowSpr(glow, 0.4), 0.22, 0.6);
    k.groundWave(x, y, R * 0.3, R * 2.6, glow, 0.35, 0.9, 0.3);
    k.dustPuff(x - 6, y, 3, 6, R * 1.1, 0.9, -90, -26);
    k.dustPuff(x + 6, y, 3, 6, R * 1.1, 0.9, 90, -26);
    k.sparks(x, y, 8, 160, 380, k.sparkSpr(glow), 0.3, 2.4, -Math.PI / 2, 1.2);
    k.debris(x, y, R, 4, 220, 3);
    k.light(x, y, R * 4, glow, 0.8, 0.2);
    k.shake(0.07);
    return;
  }
  explode(k, 'standard', x, y, R, true, color, glow);
  k.tint(x, y, R * 2, glow, 0.35, 0.3);
  k.groundWave(x, y, R * 0.4, R * 3.4, glow, 0.5, 0.9, 0.28);
  k.shards(x, y, 10, 360, color, 0.9, 8);
  k.decal(x, y, R, DECAL_CHAR, 8);
  groundGlow(k, x, y, R, '#9aff6a');
}

/** Ricochet: a crisp violet blast with metallic shrapnel and double stroke rings. */
function ricochet(k: Kit, x: number, y: number, R: number, m: number, color: string, glow: string): void {
  const s = R / 38;
  k.p.bodyMode = true;
  k.tint(x, y, R * 2.2, glow, 0.35, 0.4);
  k.flash(x, y, R * 1.2, k.glowSpr('#f6eeff', 0.9), 0.12);
  k.flash(x, y, R * 2.8, k.glowSpr(glow, 0.3), 0.35, 0.55);
  fireball(k, x, y - R * 0.1, R * 0.75, 0.5);
  k.sparks(x, y, 30 * s * m, 300, 900, k.sparkSpr('#f2e2ff'), 0.4, 2.6, 0, Math.PI);
  k.shards(x, y, 12 * s * m, 380, color, 0.8, 7);
  k.p.bodyMode = false;
  strokeRing(k, x, y, R * 0.2, R * 2.0, color, 3, 0.3);
  strokeRing(k, x, y, R * 0.2, R * 2.9, '#f2e2ff', 1.5, 0.45, 0.7);
  k.debris(x, y, R, 10 * s * m, 280, 4);
  k.smoke(x, y - R * 0.4, 2 * m, R * 0.3, R * 1.2, 1.8, 30, true, 0.45);
  k.decal(x, y, R, DECAL_CHAR, 7, 0.8);
  groundGlow(k, x, y, R, glow);
  k.light(x, y, R * 4.5, '#b07cff', 1.4 * m, 0.35);
  k.shake(0.2 * m);
  if (m === 1) k.shockwave(x, y, 0.4);
}

/** Seeker: a sharp warhead blast; burning shrapnel streaks out trailing smoke, black smoke billows. */
function seeker(k: Kit, x: number, y: number, R: number, m: number, glow: string): void {
  const s = R / 40;
  explode(k, 'standard', x, y, R, m === 1, '#ff4d6d', glow);
  k.tint(x, y, R * 2.4, '#e8183e', 0.35, 0.4);
  // The lock collapses onto the blast: a red reticle ring snapping inward.
  strokeRing(k, x, y, R * 2.6, R * 0.3, '#ff2d55', 2.5, 0.28, 0.95, true);
  const n = k.n(10 * s * m, 4);
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + rr(-1.3, 1.3), sp = rr(380, 720);
    const j = k.p.spawn(P_FIRE, x, y - 4, Math.cos(a) * sp, Math.sin(a) * sp, rr(0.35, 0.6), rr(9, 14), 0);
    if (j < 0) break;
    k.p.drag[j] = 1.2; k.p.grav[j] = 0.5; k.p.flags[j] |= F_SMOKE_TAIL;
  }
  k.smoke(x, y - R * 0.5, 3 * m, R * 0.4, R * 1.5, 2.6, 46, true, 0.72);
  k.decal(x, y, R, DECAL_CHAR, 9);
  groundGlow(k, x, y, R, '#ff5a3a');
}

/** Faultline: the impact cracks the ground; each eruption is a rock geyser, not a fireball. */
function faultline(k: Kit, e: Explosion): void {
  const { x, y, radius: R } = e;
  if (e.primary) {
    explode(k, 'standard', x, y, R, true, '#ffa26b', '#ff7b29', 1);
    k.groundWave(x, y, R * 0.5, R * 5, k.dustColor, 0.8, 0.85, 0.2);
    cracks(k, x, y, R * 3.6, 6, '#ff9a4a', 2.6, R * 0.95);
    k.decal(x, y, R, DECAL_CHAR, 8);
    groundGlow(k, x, y, R, '#ff9a40');
    return;
  }
  k.flash(x, y, R * 1.2, k.glowSpr('#ffd2a8', 0.6), 0.14, 0.7);
  rocks(k, x, y, R * 0.6, 12, 520, 7, 0.45);
  k.dustPuff(x, y - R * 0.2, 4, R * 0.3, R * 1.4, 1.8, 0, -110);
  k.dustPuff(x, y, 3, R * 0.6, R, 1.4, 0, -30, true);
  k.sparks(x, y, 6, 160, 400, k.sparkSpr('#ffa26b'), 0.4, 2.4, -Math.PI / 2, 0.5);
  k.groundWave(x, y, R * 0.3, R * 2.4, k.dustColor, 0.5, 0.7, 0.25);
  k.light(x, y, R * 3, '#ff9a5a', 0.6, 0.2);
}

/** Jagged cracks running out from (x, y) along and into the ground. */
export function cracks(k: Kit, x: number, y: number, reach: number, count: number, glowColor: string, life = 2.6, inner = 0): void {
  if (!k.terrain) return;
  const e = k.fx.add(E_CRACKS, x, y, life);
  e.normal = true; e.back = true; e.color = glowColor; e.r = 2.2; e.a = 0.9;
  if (!e.pts || e.pts.length < 400) e.pts = new Float32Array(400);
  const pts = e.pts;
  let n = 0;
  for (let c = 0; c < count && n < 190; c++) {
    const dir = c & 1 ? 1 : -1;
    // Alternate: surface-hugging cracks and ones diving into the ground face.
    const dive = c % 3 === 2 ? rr(0.5, 1.1) : rr(0.05, 0.22);
    let px = x, py = k.groundY(x, y - 10) + 2;
    const len = (reach - inner) * rr(0.55, 1);
    const segs = 9;
    // Start just outside the crater rim, on solid ground.
    px = x + dir * Math.max(inner * rr(0.95, 1.1), reach * 0.04);
    py = k.groundY(px, y - reach * 0.3) + 2;
    for (let s = 0; s <= segs && n < 190; s++) {
      if (!k.terrain.isSolid(px, py)) break;
      pts[n * 2] = px; pts[n * 2 + 1] = py; n++;
      const step = len / segs;
      px += dir * step * rr(0.7, 1.1);
      const surf = k.groundY(px, py - 20);
      py = Math.max(surf + 2, py + step * dive * rr(0.4, 1.4) + rr(-3, 3));
    }
    pts[n * 2] = NaN; pts[n * 2 + 1] = NaN; n++;
  }
  e.n = n;
}

// --- Sky strikes and clusters ----------------------------------------------------------

/** Meteor: a hard, dark-cored impact: rock chunks, embers, a dust ring and smoke; a streak of its fall. */
function meteorImpact(k: Kit, x: number, y: number, R: number, m: number): void {
  const s = R / 30;
  k.laser(x + rr(-4, 4), y - R * 3.6, x, y - 6, '#ff9a5a', 2, 0.14, 0.7, false);
  k.flash(x, y, R * 1.5, k.glowSpr('#fff0d0', 0.9), 0.12);
  k.flash(x, y, R * 3.2, k.glowSpr('#ff5a1f', 0.3), 0.4, 0.55);
  fireball(k, x, y - R * 0.2, R * 1.15, 0.7);
  rocks(k, x, y, R, 16 * s * m, 460, 8);
  // Basalt chunks of the meteor itself, glowing as they fly.
  const n = k.n(8 * s * m, 3);
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + rr(-1.2, 1.2), sp = rr(220, 520);
    const j = k.p.spawn(P_DEBRIS, x, y - 4, Math.cos(a) * sp, Math.sin(a) * sp, rr(1.4, 2.2), rr(5, 9), k.packHex('#2a2220'));
    if (j < 0) break;
    k.glow(x, y - 4, 10, 26, k.glowSpr('#ff7a24', 0.5), 0.5, Math.cos(a) * sp * 0.6, Math.sin(a) * sp * 0.6, 0.6);
  }
  k.embers(x, y - R * 0.3, 18 * s * m, 260, k.emberSpr('#ff8a3c'), 1.8, 5, R * 0.3);
  k.dustRing(x, y, R * 1.1, 12 * s * m, R * 0.8);
  k.groundWave(x, y, R * 0.4, R * 3.4, k.dustColor, 0.6, 0.75, 0.24);
  k.later(0.1, () => k.smoke(x, y - R * 0.6, 3 * m, R * 0.4, R * 1.5, 2.6, 46, true, 0.65));
  lingeringFire(k, x, y, R * 0.7, 1.4, R * 0.5, 5);
  k.decal(x, y, R * 1.1, DECAL_CHAR, 9);
  k.haze(x, y - R * 0.6, R * 2, 0.45, 1.3);
  groundGlow(k, x, y, R, '#ff7a30');
  k.light(x, y, R * 5, '#ff7a30', 1.6 * m, 0.45);
  k.shake(0.22 * m);
  k.shockwave(x, y, 0.4);
}

/**
 * Domino link: a crisp white-gold blast with tile chips, a flat ground snap and a ring. Each link is a
 * notch brighter than the last (chainState.step), the chain's opening blast the fullest.
 */
function domino(k: Kit, x: number, y: number, R: number, primary: boolean): void {
  const step = chainState.step;
  const b = primary ? 1 : 0.7 + Math.min(0.35, step * 0.06);
  k.p.bodyMode = true;
  k.flash(x, y, R * 1.3, k.glowWhite, 0.09, 1);
  k.tint(x, y, R * 2, '#e8a820', 0.3, 0.45 * b);
  k.flash(x, y, R * 2.4, k.glowSpr(GOLD, 0.4), 0.24, 0.6 * b);
  fireball(k, x, y - R * 0.1, R * 0.7, 0.42);
  strokeRing(k, x, y, R * 0.25, R * 1.9, '#fffaf0', 2.4, 0.26, 0.95);
  k.groundWave(x, y, R * 0.3, R * 2.6, GOLD, 0.32, 0.8 * b, 0.3);
  // Tile chips: white shards with gold pips (gold stars).
  const n = k.n(8 * b + 3, 3);
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + rr(-1.2, 1.2), sp = rr(220, 480);
    if (k.p.spawn(P_SHARD, x, y - 4, Math.cos(a) * sp, Math.sin(a) * sp, rr(0.7, 1.1), rr(5, 8), shardSprite('#f5f1e6', i & 3)) < 0) break;
  }
  k.stars(x, y, 4 * b, 160, k.starSpr(GOLD), 0.6, 10);
  k.sparks(x, y, 10 * b, 200, 520, k.sparkSpr(GOLD), 0.32, 2.4, -Math.PI / 2, 1.2);
  k.p.bodyMode = false;
  k.debris(x, y, R, 6 * b, 260, 3.5);
  k.smoke(x, y - R * 0.3, 1, R * 0.25, R * 1.2, 1.5, 28, true, 0.45);
  k.decal(x, y, R, DECAL_CHAR, 7, 0.7);
  groundGlow(k, x, y, R, '#ffc860');
  k.light(x, y, R * 4, '#ffd36b', 1.1 * b, 0.25);
  k.shake((primary ? 0.22 : 0.08) * b);
  if (primary) k.shockwave(x, y, 0.35);
}

/** Hydra: green-gold split rings and a spreading cascade of pops (heads → bomblets → minis). */
function hydra(k: Kit, x: number, y: number, R: number, primary: boolean): void {
  const mini = !primary && R < 19;
  k.p.bodyMode = true;
  k.tint(x, y, R * 2.2, '#10b870', mini ? 0.2 : 0.34, 0.55);
  k.flash(x, y, R * 1.2, k.glowSpr('#f0fff6', 0.9), 0.1);
  k.flash(x, y, R * 2.4, k.glowSpr(mini ? HYDRA_GOLD : HYDRA, 0.4), mini ? 0.2 : 0.3, 0.65);
  if (!mini) fireball(k, x, y - R * 0.1, R * (primary ? 0.9 : 0.6), primary ? 0.6 : 0.4);
  strokeRing(k, x, y, R * 0.2, R * (primary ? 2.4 : 1.7), mini ? '#e8c440' : '#1fcf7e', primary ? 3 : 2, primary ? 0.4 : 0.28, 0.95, true);
  if (!mini) strokeRing(k, x, y, R * 0.2, R * 1.5, '#e8c440', 2, 0.3, 0.9, true);
  k.sparks(x, y, mini ? 6 : 12, 160, mini ? 360 : 520, k.sparkSpr(mini ? HYDRA_GOLD : HYDRA), 0.35, 2.4, -Math.PI / 2, 1.3);
  if (mini) k.stars(x, y, 4, 130, k.starSpr(HYDRA_GOLD), 0.55, 10);
  k.p.bodyMode = false;
  k.debris(x, y, R, mini ? 3 : 7, 240, 3.5);
  k.smoke(x, y - R * 0.3, 1, R * 0.2, R * 1.2, 1.4, 26, true, mini ? 0.3 : 0.45);
  if (!mini) k.decal(x, y, R, DECAL_CHAR, 6, 0.7);
  groundGlow(k, x, y, R, '#5affb0');
  k.light(x, y, R * 4, mini ? '#ffe27a' : '#3dffa8', primary ? 1.3 : 0.7, 0.25);
  k.shake(primary ? 0.2 : mini ? 0.03 : 0.06);
  if (primary) k.shockwave(x, y, 0.3);
}

// --- Terrain shapers --------------------------------------------------------------------

/** Acid Flask: glass shatters, a green splash of glowing droplets, sizzle and rising fumes, a stain. */
function acidSplash(k: Kit, x: number, y: number, R: number, m: number): void {
  k.tint(x, y, R * 2.8, ACID_DEEP, 0.55, 0.7);
  k.flash(x, y, R * 1.4, k.glowSpr('#f4ffd8', 0.9), 0.12);
  k.flash(x, y, R * 2.4, k.glowSpr(ACID, 0.3), 0.32, 0.35);
  // Flask glass.
  k.p.bodyMode = true;
  k.shards(x, y - 6, 14 * m, 320, '#e8fff0', 0.8, 6);
  k.p.bodyMode = false;
  // Acid droplets: glowing green beads arcing out and falling.
  // Acid droplets: opaque green beads (hue holds over any sky) with a few glowing ones among them.
  const n = k.n(26 * m, 8);
  const drop = beadSprite('#8ee81c'), hot = k.emberSpr('#7dff1a');
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + rr(-1.25, 1.25), sp = rr(120, 380);
    const glow = (i & 3) === 0;
    const j = k.p.spawn(glow ? P_EMBER : P_SHARD, x, y - 4, Math.cos(a) * sp, Math.sin(a) * sp, rr(0.8, 1.4), glow ? rr(6, 9) : rr(3.5, 6.5), glow ? hot : drop);
    if (j < 0) break;
    k.p.grav[j] = 0.9; k.p.drag[j] = 0.6; k.p.wind[j] = 0; k.p.vrot[j] = 0;
  }
  strokeRing(k, x, y, R * 0.2, R * 2.2, '#5ad40e', 3, 0.35, 0.95, true);
  k.groundWave(x, y, R * 0.3, R * 2.8, ACID, 0.45, 0.8, 0.28);
  acidFumes(k, x, y - 4, R, 5 * m + 2);
  k.sparks(x, y, 10 * m, 80, 240, k.sparkSpr('#e6ff9a'), 0.35, 2, -Math.PI / 2, 1.2);
  k.decal(x, y, R * 1.15, DECAL_ACID, 9);
  groundGlow(k, x, y, R, '#7dff1a');
  k.light(x, y, R * 5, '#8dff3a', 1.3 * m, 0.5);
  k.shake(0.12 * m);
}

/** Pale green fumes rising and curling (shared with the acid pool hazard). */
export function acidFumes(k: Kit, x: number, y: number, R: number, count: number): void {
  const n = k.n(count);
  for (let i = 0; i < n; i++) {
    const j = k.p.spawn(P_SMOKE, x + rr(-R, R) * 0.6, y, rr(-10, 10), rr(-50, -24), rr(1.2, 2), R * rr(0.5, 0.9), puffSprite(FUME, i & 3));
    if (j < 0) return;
    k.p.s1[j] = k.p.s0[j] * rr(2.2, 3); k.p.alpha[j] = 0.32; k.p.grav[j] = -0.05;
  }
}

/** Caldera: the landing blast and every lava-bomb burst. */
function caldera(k: Kit, x: number, y: number, R: number, primary: boolean): void {
  if (primary) {
    explode(k, 'fire', x, y, R, true, '#ff4b1f', '#ff9a3c');
    rocks(k, x, y, R, 10, 380, 7);
    k.decal(x, y, R, DECAL_ASH, 10);
    groundGlow(k, x, y, R, '#ff7a30');
    return;
  }
  // Lava bomb: a splash of molten rock, not a fireball: glowing gobs arc out and drop.
  k.flash(x, y, R * 1.3, k.glowSpr('#fff2c0', 0.8), 0.12);
  k.flash(x, y, R * 2.6, k.glowSpr('#ff6a00', 0.3), 0.35, 0.5);
  k.fire(x, y - R * 0.2, 10, R * 0.4, R * 0.9, 0.6, R * 2.4);
  const n = k.n(12, 4);
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + rr(-1.1, 1.1), sp = rr(140, 360);
    const j = k.p.spawn(i & 1 ? P_SHARD : P_GLOW, x, y - 3, Math.cos(a) * sp, Math.sin(a) * sp, rr(0.7, 1.1), i & 1 ? rr(4, 7) : rr(9, 14), i & 1 ? beadSprite('#ff7a1a') : k.glowSpr('#ff9a1f', 0.7));
    if (j < 0) break;
    k.p.grav[j] = 1; k.p.drag[j] = 0.4; k.p.vrot[j] = 0; if (!(i & 1)) k.p.s1[j] = k.p.s0[j] * 0.4;
  }
  k.embers(x, y, 10, 200, k.emberSpr('#ffb000'), 1.4, 5);
  k.debris(x, y, R, 6, 260, 4);
  k.later(0.12, () => k.smoke(x, y - R * 0.5, 2, R * 0.3, R * 1.2, 2.2, 36, true, 0.6));
  k.decal(x, y, R, DECAL_GLASS, 7, 0.8);
  groundGlow(k, x, y, R, '#ff7a30');
  k.light(x, y, R * 4, '#ff7a1a', 1, 0.4);
  k.shake(0.06);
}

/** Sinkhole opening: no burst outward; the ground slumps with dust sucked in and a low dull thump. */
function sinkholeOpen(k: Kit, x: number, y: number, R: number): void {
  k.flash(x, y, R * 0.5, k.glowSpr('#e8d2b0', 0.2), 0.3, 0.35);
  k.groundWave(x, y, R * 0.3, R * 1.8, k.dustColor, 0.7, 0.8, 0.22);
  // Dust drawn inward from the rim, swirling.
  const n = k.n(22, 8);
  for (let i = 0; i < n; i++) {
    const dir = i & 1 ? 1 : -1;
    const gx = x + dir * R * rr(0.6, 1.1);
    const gy = k.groundY(gx, y - R * 0.4);
    const j = k.p.spawn(P_SMOKE, gx, gy - 4, -dir * rr(40, 110), rr(-30, -6), rr(1.2, 2), R * rr(0.25, 0.45), k.dust[i & 3]);
    if (j < 0) break;
    k.p.s1[j] = k.p.s0[j] * 2.4; k.p.alpha[j] = 0.5; k.p.drag[j] = 1.4; k.p.layer[j] = LAYER_BACK;
  }
  k.shake(0.25);
}

/** Lingering rim glow under hot blasts (exported for events: chain links, eruptions). */
export function emberBed(k: Kit, x: number, y: number, R: number, color: string): void {
  const n = k.n(6, 2);
  for (let i = 0; i < n; i++) {
    const gx = x + rr(-R, R);
    const j = k.p.spawn(P_EMBER, gx, k.groundY(gx, y) - 2, rr(-10, 10), rr(-30, -8), rr(0.8, 1.6), rr(3, 5), k.emberSpr(color));
    if (j >= 0) k.p.grav[j] = 0.1;
  }
}

