/**
 * Meteor Rain (spec: src/core/weapons.ts). The beacon plants where it first touches terrain or a tank and a
 * 'meteorCall' hazard calls down `meteors` meteors: after `chargeTime`, spread evenly over `spanTime`, each from
 * just above the world top, aimed inward at the mark. Meteors are fragments of this weapon (they carry the
 * beacon's skill totals) and explode on contact with kind 'meteor'.
 *
 * Hazard data (renderers may read): data.n = meteors, data.spawned = meteors launched so far,
 * data.o0..o{n-1} = x offsets from the mark in launch order. h.x/h.y = the mark, h.radius = `spread`.
 * Meteor projectiles: mode 'meteor', data.size = a seeded size factor (0.8..1.25) for visual variety.
 */
import { WEAPONS } from '../../core/weapons.ts';
import type { HazardState, ProjectileState } from '../../core/types.ts';
import { skillOf, type SimCtx } from '../weapons.ts';
import { carriedSkill, carrySkill, finish, keys } from './common.ts';

/** Meteors appear at this height (just above the world top). */
export const METEOR_SPAWN_Y = -40;
/** Spawned meteors aim at markX + offset × this (they converge on the mark). */
export const METEOR_CONVERGE = 0.35;
const MAX_METEORS = 16;
const OFFSET = keys('o', MAX_METEORS);

/** The beacon planted at (x, y): opens the call (the beacon itself deals no damage). */
export function plantMeteorBeacon(ctx: SimCtx, p: ProjectileState, x: number, y: number): void {
  const w = WEAPONS.meteor;
  const n = Math.min(MAX_METEORS, Math.max(1, Math.round(w.params.meteors)));
  const h = ctx.spawnHazard('meteorCall', 'meteor', p.owner, x, y, w.params.chargeTime + w.params.spanTime + 0.05, w.params.spread);
  if (!h) {
    ctx.emit({ type: 'fizzle', weapon: 'meteor', x, y });
    return;
  }
  const rng = ctx.rng;
  const spread = w.params.spread;
  const gap = n > 1 ? (2 * spread) / (n - 1) : 0;
  // Offsets evenly across ±spread with a small seeded jitter, then launched in a seeded order.
  for (let i = 0; i < n; i++) h.data[OFFSET[i]] = (n > 1 ? -spread + gap * i : 0) + rng.range(-0.3, 0.3) * gap;
  for (let i = n - 1; i > 0; i--) {
    const j = rng.int(0, i);
    const a = h.data[OFFSET[i]];
    h.data[OFFSET[i]] = h.data[OFFSET[j]];
    h.data[OFFSET[j]] = a;
  }
  h.data.n = n;
  h.data.spawned = 0;
  carrySkill(h, skillOf(p));
  ctx.emit({ type: 'meteor', phase: 'mark', x, y, count: n });
}

export function updateMeteorCall(ctx: SimCtx, h: HazardState): void {
  const w = WEAPONS.meteor;
  const n = h.data.n;
  const charge = w.params.chargeTime, span = w.params.spanTime, speed = w.params.fallSpeed;
  while (h.data.spawned < n && h.age >= charge + (n > 1 ? (span * h.data.spawned) / (n - 1) : 0)) {
    const off = h.data[OFFSET[h.data.spawned]];
    h.data.spawned++;
    const sx = h.x + off, sy = METEOR_SPAWN_Y;
    const dx = h.x + off * METEOR_CONVERGE - sx, dy = h.y - sy;
    const len = Math.sqrt(dx * dx + dy * dy) || 1;
    const m = ctx.spawnProjectile('meteor', h.owner, sx, sy, (dx / len) * speed, (dy / len) * speed, 'meteor', true);
    m.data.size = ctx.rng.range(0.8, 1.25);
    const rec = carriedSkill(h);
    if (rec) {
      skillOf(m).copyFrom(rec);
      if (rec.sling) m.data.sling = rec.sling;
    }
    ctx.emit({ type: 'meteor', phase: 'spawn', x: sx, y: sy, count: n - h.data.spawned });
  }
  if (h.data.spawned >= n) finish(h);
}

/** A meteor struck terrain or a tank. */
export function meteorImpact(ctx: SimCtx, p: ProjectileState, x: number, y: number, hitTank: number): void {
  const w = WEAPONS.meteor;
  ctx.blast(x, y, w.radius, w.damage, 'meteor', 'meteor', p.owner, false, hitTank);
}
