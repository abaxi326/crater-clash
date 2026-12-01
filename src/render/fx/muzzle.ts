/**
 * Muzzle flashes sized and styled per weapon: a roaring cone of fire for shells (scaled by the shell's
 * weight), a pneumatic puff and coloured ring for beacons / flasks / tiles, an energy discharge for
 * orbs, a dust-and-smoke shove for the heavy terrain shells, a crackle of colour for fireworks.
 */
import type { GameEventOf } from '../../core/events.ts';
import { WEAPONS, type WeaponId } from '../../core/weapons.ts';
import { DEG } from '../../core/math.ts';
import { P_FIRE, P_GLOW, P_SMOKE } from '../particles.ts';
import { E_STROKE_RING } from './effects.ts';
import { rand, rr, type Kit } from './kit.ts';

type Style = 'fire' | 'heavy' | 'puff' | 'energy' | 'sparkle';
interface Muzzle { style: Style; s: number }

const MUZZLE: Record<WeaponId, Muzzle> = {
  ember: { style: 'fire', s: 1 }, thunderhead: { style: 'heavy', s: 1.6 }, trident: { style: 'fire', s: 0.9 },
  starfall: { style: 'energy', s: 0.9 }, hydra: { style: 'fire', s: 1 }, fireworks: { style: 'sparkle', s: 1 },
  meteor: { style: 'puff', s: 1 }, domino: { style: 'fire', s: 0.8 }, skipper: { style: 'puff', s: 0.85 },
  ricochet: { style: 'energy', s: 0.9 }, burrower: { style: 'fire', s: 1.15 }, seeker: { style: 'fire', s: 1.05 },
  magma: { style: 'fire', s: 1.15 }, caldera: { style: 'heavy', s: 1.2 }, tesla: { style: 'energy', s: 1 },
  singularity: { style: 'energy', s: 1.25 }, sunbeam: { style: 'puff', s: 0.9 }, faultline: { style: 'heavy', s: 1.3 },
  acid: { style: 'puff', s: 0.9 }, sinkhole: { style: 'heavy', s: 1.3 }, earthmaker: { style: 'heavy', s: 1 },
  rampart: { style: 'heavy', s: 1.35 }, aegis: { style: 'energy', s: 1 }, blink: { style: 'puff', s: 0.9 },
  comet: { style: 'energy', s: 1.1 },
};

const FW = ['#ff4fd8', '#5ee7ff', '#ffe45c', '#7dff8a', '#ff7a45', '#b18cff'];

export function muzzleFlash(k: Kit, e: GameEventOf<'fire'>): void {
  const w = WEAPONS[e.weapon];
  const mz = MUZZLE[e.weapon] ?? MUZZLE.ember;
  const a = e.angle * DEG;
  const dx = Math.cos(a), dy = -Math.sin(a);
  const s = mz.s * (0.85 + 0.3 * (e.power / 100));
  const dir = Math.atan2(dy, dx);
  const { x, y } = e;

  if (mz.style === 'fire' || mz.style === 'heavy') {
    // Directional blast: a cone of short-lived fire, a hot glow and forward sparks.
    k.flash(x + dx * 6, y + dy * 6, 26 * s, k.glowWhite, 0.1);
    k.flash(x + dx * 12, y + dy * 12, 60 * s, k.glowSpr(w.glow, 0.4), 0.16, 0.8);
    fireCone(k, x, y, dx, dy, 9 * s, s);
    // Side jets perpendicular to the barrel (muzzle brake).
    for (let side = -1; side <= 1; side += 2) {
      const j = k.p.spawn(P_FIRE, x, y, -dy * side * 160 * s, dx * side * 160 * s, 0.12, 9 * s, 0);
      if (j >= 0) { k.p.drag[j] = 8; k.p.grav[j] = 0; }
    }
    k.sparks(x, y, 7 * s, 200, 520, k.sparkSpr(w.glow), 0.35, 2.4, dir, 0.35);
    forwardSmoke(k, x, y, dx, dy, 3 * s, s, false);
    k.light(x, y, 150 * s, '#ffc070', 1.3 * s, 0.14);
    if (mz.style === 'heavy') {
      // Heavy shells: a blast ring, a dark smoke shove and dust kicked off the ground below.
      const r = k.fx.add(E_STROKE_RING, x + dx * 12, y + dy * 12, 0.22);
      r.r = 8; r.r2 = 38 * s; r.color = '#fff1d6'; r.w = 2.5; r.a = 0.35;
      forwardSmoke(k, x, y, dx, dy, 4 * s, s * 1.2, true);
      const gy = k.groundY(x, y + 30);
      k.dustPuff(x - 20, gy, 3 * s, 14, 30 * s, 1.2, -70 * s, -16, true);
      k.dustPuff(x + 20, gy, 3 * s, 14, 30 * s, 1.2, 70 * s, -16, true);
      k.shake(0.12 + 0.13 * s);
      k.chroma(0.08 * s);
    } else k.shake(0.1 + 0.05 * s);
    return;
  }

  if (mz.style === 'puff') {
    // Pneumatic launch: a bright coloured pop, a crisp ring and a cool puff of vapour, no fire.
    k.flash(x + dx * 8, y + dy * 8, 20 * s, k.glowSpr('#ffffff', 0.8), 0.08);
    k.flash(x + dx * 10, y + dy * 10, 50 * s, k.glowSpr(w.glow, 0.5), 0.2, 0.7);
    const r = k.fx.add(E_STROKE_RING, x + dx * 8, y + dy * 8, 0.28);
    r.r = 4; r.r2 = 34 * s; r.color = w.color; r.w = 2.2; r.a = 0.85;
    forwardSmoke(k, x, y, dx, dy, 4 * s, s * 0.8, false);
    k.sparks(x, y, 5 * s, 140, 340, k.sparkSpr(w.glow), 0.3, 2, dir, 0.3);
    k.light(x, y, 100 * s, w.glow, 0.8, 0.14);
    k.shake(0.08);
    return;
  }

  if (mz.style === 'energy') {
    // Energy discharge: a coloured bloom, motes rushing out along the barrel, a ring, no smoke.
    k.p.bodyMode = true;
    k.flash(x + dx * 6, y + dy * 6, 30 * s, k.glowSpr('#ffffff', 0.9), 0.1);
    k.flash(x + dx * 10, y + dy * 10, 70 * s, k.glowSpr(w.glow, 0.4), 0.24, 0.85);
    const n = k.n(10 * s, 4);
    const spr = k.glowSpr(w.color, 0.6);
    for (let i = 0; i < n; i++) {
      const da = rr(-0.35, 0.35), sp = rr(160, 460);
      const j = k.p.spawn(P_GLOW, x, y, Math.cos(dir + da) * sp, Math.sin(dir + da) * sp, rr(0.18, 0.32), rr(6, 11) * s, spr);
      if (j >= 0) { k.p.drag[j] = 5; k.p.s1[j] = 1; }
    }
    k.sparks(x, y, 8 * s, 180, 520, k.sparkSpr(w.color), 0.3, 2.2, dir, 0.6);
    k.p.bodyMode = false;
    k.ring(x + dx * 8, y + dy * 8, 4, 40 * s, k.ringSpr(w.color), 0.3, 0.8);
    k.light(x, y, 140 * s, w.glow, 1.1 * s, 0.18);
    k.shake(0.1);
    if (e.weapon === 'singularity') k.chroma(0.12);
    return;
  }

  // Fireworks: a cheerful crackle of colours and a little fire.
  k.flash(x + dx * 8, y + dy * 8, 30, k.glowWhite, 0.1);
  fireCone(k, x, y, dx, dy, 5, 0.8);
  k.p.bodyMode = true;
  for (let i = 0; i < 4; i++) {
    const c = FW[(rand() * FW.length) | 0];
    k.sparks(x, y, 3, 160, 420, k.sparkSpr(c), 0.4, 2.2, dir, 0.6);
    k.stars(x + dx * 10, y + dy * 10, 1, 120, k.starSpr(c), 0.5, 9);
  }
  k.p.bodyMode = false;
  forwardSmoke(k, x, y, dx, dy, 2, 0.8, false);
  k.light(x, y, 130, '#ff8ad8', 1, 0.15);
  k.shake(0.1);
}

function fireCone(k: Kit, x: number, y: number, dx: number, dy: number, count: number, s: number): void {
  const n = k.n(count, 4);
  for (let i = 0; i < n; i++) {
    const sp = rr(140, 420) * s;
    const da = rr(-0.28, 0.28);
    const c = Math.cos(da), sn = Math.sin(da);
    const vx = (dx * c - dy * sn) * sp, vy = (dx * sn + dy * c) * sp;
    const j = k.p.spawn(P_FIRE, x, y, vx, vy, rr(0.1, 0.2), rr(14, 24) * s, 0);
    if (j >= 0) { k.p.s1[j] = k.p.s0[j] * 1.6; k.p.drag[j] = 7; k.p.grav[j] = 0; }
  }
}

function forwardSmoke(k: Kit, x: number, y: number, dx: number, dy: number, count: number, s: number, dark: boolean): void {
  const n = k.n(count, 2);
  const set = dark ? k.smokeDark : k.smokeLight;
  for (let i = 0; i < n; i++) {
    const sp = rr(30, 110) * (dark ? 1.3 : 1);
    const j = k.p.spawn(P_SMOKE, x + dx * 10, y + dy * 10, dx * sp + rr(-10, 10), dy * sp - 10, rr(1.1, 1.8), rr(18, 28) * s, set[i & 3]);
    if (j >= 0) { k.p.s1[j] = k.p.s0[j] * 2.6; k.p.alpha[j] = dark ? 0.5 : 0.55; }
  }
}

