/**
 * Caldera (spec: src/core/weapons.ts). The rock's blast (kind 'fire'), then a basalt cone (`coneRadius` half-width,
 * `coneHeight` high, with a small vent at the tip, only filling air, never inside a tank's column) raised over the
 * crater, then an 'eruption' hazard that launches `bombs` lava bombs from the vent at even intervals over `duration`.
 * Bombs are fragments of this weapon (mode 'bomb', carrying the shell's skill totals; bodies pull them) that explode
 * on contact (kind 'fire') and leave `lavaDroplets` Magma Bloom lava droplets (life 2 s, hazard weapon 'caldera').
 * Interspace: a rock struck from below grows its cone on the rock's top.
 *
 * Hazard data: data.fired = bombs launched, data.vx/vy = the vent. h.x/h.y = the vent.
 */
import type { HazardState, ProjectileState } from '../../core/types.ts';
import { WEAPONS } from '../../core/weapons.ts';
import { isInterspace, rockTop } from '../physics.ts';
import { skillOf, type SimCtx } from '../weapons.ts';
import { basaltPainter, carriedSkill, carrySkill, fillColumn, finish, hullColumns } from './common.ts';

const DEG = Math.PI / 180;
/** Depth of the vent dipped into the cone's tip, and its half-width as a fraction of the cone's. */
const VENT_DEPTH = 6;
const VENT_FRACTION = 0.16;
/** Profile exponent: > 1 gives the concave flanks of a volcano. */
const FLANK = 1.25;
/** Lava droplets of a bomb live this long (spec: 2 s), with a ±15 % seeded spread. */
export const BOMB_LAVA_LIFE = 2;

/** Height of the cone above its base line at horizontal offset dx from the centre. */
export function coneLift(dx: number): number {
  const P = WEAPONS.caldera.params;
  const u = Math.abs(dx) / P.coneRadius;
  if (u >= 1) return 0;
  let lift = P.coneHeight * Math.pow(1 - u, FLANK);
  if (u < VENT_FRACTION) lift -= VENT_DEPTH * (1 - u / VENT_FRACTION);
  return lift;
}

export function calderaImpact(ctx: SimCtx, p: ProjectileState, x: number, y: number, hitTank: number, fx: number, fy: number): void {
  const w = WEAPONS.caldera;
  const P = w.params;
  const st = ctx.state, t = st.terrain;
  // Base line, read before the blast reshapes the ground: the struck surface; interspace undersides use the rock's top.
  let by = y;
  if (isInterspace(t) && hitTank < 0) {
    const n = t.normalAt(fx, fy, 6);
    if (n.y > 0.3) by = rockTop(t, x, y);
  }
  ctx.blast(x, y, w.radius, w.damage, 'caldera', 'fire', p.owner, true, hitTank);
  // The cone: each column filled from the flank down to its ground (closing the crater beneath it).
  const paint = basaltPainter(st);
  const protect = hullColumns(st);
  const R = P.coneRadius;
  const deepest = P.coneHeight + w.radius + 12;
  for (let cx = Math.floor(x - R); cx <= Math.ceil(x + R); cx++) {
    const lift = coneLift(cx + 0.5 - x);
    if (lift <= 0) continue;
    const top = Math.floor(by - lift);
    const g = t.surfaceY(cx, Math.max(0, top));
    fillColumn(t, cx, top, Math.min(g, top + deepest), paint, protect);
  }
  const vx = x, vy = by - P.coneHeight + VENT_DEPTH;
  ctx.emit({ type: 'eruption', phase: 'rise', x: vx, y: vy });
  const h = ctx.spawnHazard('eruption', 'caldera', p.owner, vx, vy, P.duration + 0.1, R);
  if (!h) return;
  h.data.fired = 0;
  carrySkill(h, skillOf(p));
}

export function updateEruption(ctx: SimCtx, h: HazardState): void {
  const P = WEAPONS.caldera.params;
  const n = P.bombs;
  const rng = ctx.rng;
  while (h.data.fired < n && h.age >= (P.duration * (h.data.fired + 0.5)) / n) {
    h.data.fired++;
    const a = -Math.PI / 2 + rng.range(-P.fan, P.fan) * DEG;
    const v = rng.range(P.bombSpeedMin, P.bombSpeedMax);
    const b = ctx.spawnProjectile('caldera', h.owner, h.x, h.y - 6, Math.cos(a) * v, Math.sin(a) * v, 'bomb', true);
    const rec = carriedSkill(h);
    if (rec) {
      skillOf(b).copyFrom(rec);
      if (rec.sling) b.data.sling = rec.sling;
    }
    ctx.emit({ type: 'eruption', phase: 'burst', x: h.x, y: h.y });
  }
  if (h.data.fired >= n) endEruption(ctx, h);
}

export function endEruption(ctx: SimCtx, h: HazardState): void {
  finish(h);
  ctx.emit({ type: 'eruption', phase: 'end', x: h.x, y: h.y });
}

/** A lava bomb burst: fiery blast plus a couple of short-lived lava droplets. */
export function bombImpact(ctx: SimCtx, p: ProjectileState, x: number, y: number, hitTank: number, fx: number, fy: number): void {
  const P = WEAPONS.caldera.params;
  ctx.blast(x, y, P.bombRadius, P.bombDamage, 'caldera', 'fire', p.owner, false, hitTank);
  const rng = ctx.rng;
  for (let i = 0; i < P.lavaDroplets; i++) {
    const life = BOMB_LAVA_LIFE * rng.range(0.85, 1.15);
    const h = ctx.spawnHazard('lava', 'caldera', p.owner, fx + rng.range(-4, 4), fy - 4, life, rng.range(3.5, 5));
    if (!h) break;
    h.vx = rng.range(-110, 110);
    h.vy = -rng.range(90, 220);
    h.data.st = 0;
    ctx.emit({ type: 'lava', phase: 'spawn', x: h.x, y: h.y });
  }
}
