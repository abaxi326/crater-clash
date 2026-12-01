/**
 * Comet impact: an icy blast scaled by how hard it hit. The sim scales the Comet's damage by
 * clamp(impact speed / launch speed, minScale, maxScale); the renderer measures the same ratio
 * (launch speed from 'fire', last seen speed of the comet in flight) and scales the burst with it:
 * a bright cyan-white flash, ice shards, steam, frost glints, rings, and an "×N IMPACT" tag for
 * supercharged hits.
 */
import type { GameEvent } from '../../core/events.ts';
import type { GameState } from '../../core/types.ts';
import { WEAPONS } from '../../core/weapons.ts';
import { powerToSpeed } from '../../core/constants.ts';
import { clamp } from '../../core/math.ts';
import { P_DUST } from '../particles.ts';
import { puffSprite } from '../sprites.ts';
import { E_STROKE_RING, E_TEXT, type Effect } from './effects.ts';
import { rand, rr, type Kit } from './kit.ts';
import { DECAL_FROST } from './shapes.ts';
import { part, renderText } from './text.ts';

type Explosion = Extract<GameEvent, { type: 'explosion' }>;

const ICE_WHITE = '#effcff';
const ICE = '#9ff3ff';
const ICE_DEEP = '#4fc8ff';
const STEAM = '#e4f4ff';

/** Speed ratio → damage multiplier (the weapon's params, with the documented defaults). */
function scaleRange(): [number, number] {
  const p = WEAPONS.comet.params as Record<string, number | undefined>;
  return [p.minScale ?? 0.6, p.maxScale ?? 2.4];
}

export class CometTracker {
  /** Launch speed of each player's latest comet. */
  private readonly launch = [0, 0];
  /** Last observed speed of each player's comet in flight (and where). */
  private readonly speed = [0, 0];
  private readonly lx = [0, 0];
  private readonly ly = [0, 0];

  clear(): void {
    this.launch[0] = this.launch[1] = 0;
    this.speed[0] = this.speed[1] = 0;
  }

  onFire(player: number, power: number): void {
    this.launch[player] = powerToSpeed(power);
    this.speed[player] = this.launch[player];
  }

  /** Per frame: remember each comet's latest speed (the sim removes it on impact). */
  update(state: GameState): void {
    const ps = state.projectiles;
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      if (p.weapon !== 'comet' || p.fragment) continue;
      const o = p.owner;
      this.speed[o] = Math.hypot(p.vx, p.vy);
      this.lx[o] = p.x; this.ly[o] = p.y;
    }
  }

  /** Damage multiplier of a comet blast by `owner` at (x, y). */
  ratio(owner: number, x: number, y: number, state: GameState): number {
    let v = this.speed[owner];
    // Prefer the projectile itself when it is still in the state at event time.
    const ps = state.projectiles;
    let bestD = 140 * 140;
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      if (p.weapon !== 'comet' || p.owner !== owner) continue;
      const d = (p.x - x) ** 2 + (p.y - y) ** 2;
      if (d < bestD) { bestD = d; v = Math.hypot(p.vx, p.vy); }
    }
    const launch = this.launch[owner];
    const [lo, hi] = scaleRange();
    if (launch <= 0 || v <= 0) return 1;
    return clamp(v / launch, lo, hi);
  }
}

/** Icy blast. q = 0 (a weak, slowed comet) … 1 (fully supercharged). */
export function cometImpact(k: Kit, e: Explosion, ratio: number): void {
  const [lo, hi] = scaleRange();
  const q = clamp((ratio - lo) / (hi - lo), 0, 1);
  const x = e.x, y = e.y, R = e.radius;
  const m = e.primary ? 1 : 0.55;
  const s = (R / 44) * (0.75 + 0.75 * q);
  const p = k.p;
  // Flash: white-hot core and a wide cyan bloom (normal-blend tint keeps the hue on bright skies).
  k.flash(x, y, R * (1.2 + 0.8 * q), k.glowWhite, 0.14 + 0.06 * q);
  k.flash(x, y, R * (2.2 + 2.2 * q), k.glowSpr(ICE_DEEP, 0.45), 0.36 + 0.14 * q, 0.6 + 0.35 * q);
  k.flash(x, y, R * (0.9 + 0.6 * q), k.glowSpr(ICE_WHITE, 0.8), 0.24, 0.9);
  k.tint(x, y, R * 1.6, ICE, 0.35, 0.35);
  // Crisp rings: a fast white one and a slower cyan stroke.
  k.ring(x, y, R * 0.3, R * (1.9 + 1.1 * q), k.ringSpr(ICE_WHITE), 0.32, 0.8 * m);
  const ring = k.fx.add(E_STROKE_RING, x, y, 0.55 + 0.15 * q);
  ring.r = R * 0.4; ring.r2 = R * (2.4 + 1.6 * q); ring.color = ICE; ring.w = 3 + 3 * q; ring.a = 0.85;
  // Ice shards thrown out, frost glints and sparks.
  k.shards(x, y, (14 + 26 * q) * m, 280 + 320 * q, '#cdf6ff', 0.9 + 0.3 * q, 5.5 + 2 * q);
  k.shards(x, y, (6 + 10 * q) * m, 180 + 160 * q, '#7fd0f0', 1.1, 7);
  k.sparks(x, y, (14 + 20 * q) * m, 240, 620 + 360 * q, k.sparkSpr(ICE), 0.5, 3, -Math.PI / 2, Math.PI);
  k.stars(x, y, (8 + 14 * q) * m, 120 + 160 * q, k.starSpr(ICE_WHITE), 0.9, 8 + 4 * q);
  k.debris(x, y, R, 8 * s * m, 220 + R * 3, 4.5);
  // Frost rime around the crater, glinting while it is fresh.
  k.decal(x, y, R * (1 + 0.2 * q), DECAL_FROST, 8);
  // Steam: pale puffs billowing out and rising slowly, a beat after the flash.
  const nSteam = k.n((7 + 9 * q) * m, 3);
  k.later(0.05, () => {
    for (let i = 0; i < nSteam; i++) {
      const a = rand() * Math.PI * 2;
      const v = rr(25, 80) * s;
      const j = p.spawn(P_DUST, x + Math.cos(a) * R * 0.3, y + Math.sin(a) * R * 0.3, Math.cos(a) * v, Math.sin(a) * v * 0.6 - rr(15, 40),
        rr(1.2, 2.1), rr(14, 24) * s, puffSprite(STEAM, i & 3));
      if (j < 0) break;
      p.grav[j] = -0.05; p.wind[j] = 0.4; p.drag[j] = 1.6;
      p.s1[j] = p.s0[j] * rr(2.2, 3);
      p.alpha[j] = 0.42;
    }
  });
  // Lingering cold glow motes.
  for (let i = 0, n = k.n(6 * m + 6 * q, 2); i < n; i++) {
    const a = rand() * Math.PI * 2;
    k.glow(x + Math.cos(a) * R * 0.4, y + Math.sin(a) * R * 0.4, 8, 26, k.glowSpr(ICE, 0.5), rr(0.5, 0.9), Math.cos(a) * 40, Math.sin(a) * 40 - 20, 0.5);
  }
  k.light(x, y, R * (3.6 + 2.4 * q), '#8fe6ff', (1.2 + 0.9 * q) * m, 0.45);
  // Camera: stronger with the impact.
  k.shake((0.18 + 0.4 * q) * m);
  if (e.primary) {
    k.shockwave(x, y, 0.3 + 0.6 * q);
    if (q > 0.45) { k.flashScreen('#dff8ff', 0.12 + 0.2 * q); k.chroma(0.2 + 0.35 * q); }
    if (q > 0.7) k.hitStop(0.05 + 0.03 * q);
  }
  // Supercharged: tag the multiplier so the player sees why it hit so hard.
  if (e.primary && ratio >= 1.25) impactTag(k, x, y - R * 1.1, ratio);
}

function impactTag(k: Kit, x: number, y: number, ratio: number): Effect {
  const bmp = renderText([[part(`×${ratio.toFixed(1)} IMPACT`, 17 * 1.4, '#bff4ff', 900, false, ICE_DEEP)]]);
  const fx = k.fx.add(E_TEXT, x, y, 1.5);
  fx.canvas = bmp.canvas; fx.w = bmp.w; fx.h = bmp.h;
  fx.r = 0.9 + Math.min(0.3, (ratio - 1.25) * 0.25); fx.r2 = 34; fx.delay = 0.12; fx.normal = true; fx.fade = 0.4;
  return fx;
}
