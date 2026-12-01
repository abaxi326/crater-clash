/**
 * Hydra (spec: src/core/weapons.ts). Three generations: the shell (mode 'ballistic') bursts on contact into
 * `heads` bomblets (mode 'bomblet') fanned around the upward surface normal; each bomblet bursts on contact into
 * `subHeads` mini-bomblets (mode 'mini') that only explode. Every generation emits 'split'. Fragments inherit
 * the parent's skill record.
 */
import { TANK_HIT_RADIUS } from '../../core/constants.ts';
import type { ProjectileState } from '../../core/types.ts';
import { WEAPONS } from '../../core/weapons.ts';
import { inherit, type SimCtx } from '../weapons.ts';
import { centerX, centerY } from './common.ts';

const DEG = Math.PI / 180;
/** Seeded wobble on each fragment's launch angle (degrees) and speed (fraction). */
const ANGLE_JITTER = 4;
const SPEED_JITTER = 0.06;

const n = { x: 0, y: -1 };

/** Outward normal at the contact: the terrain's surface normal, or away from a struck tank's centre (biased up). */
function contactNormal(ctx: SimCtx, x: number, y: number, fx: number, fy: number, hitTank: number): void {
  if (hitTank >= 0) {
    const t = ctx.state.tanks[hitTank];
    let nx = x - centerX(t), ny = y - centerY(t);
    const len = Math.sqrt(nx * nx + ny * ny) || 1;
    nx = (nx / len) * 0.6; ny = Math.min(ny / len, 0) - 0.8;
    const l2 = Math.sqrt(nx * nx + ny * ny);
    n.x = nx / l2; n.y = ny / l2;
    return;
  }
  const v = ctx.state.terrain.normalAt(fx, fy, 6);
  if (v.x === 0 && v.y === 0) { n.x = 0; n.y = -1; } else { n.x = v.x; n.y = v.y; }
}

/** Releases `count` fragments fanned within ±fan degrees of the normal `n`. */
function release(ctx: SimCtx, p: ProjectileState, sx: number, sy: number, count: number, fanDeg: number, speed: number, mode: string): void {
  const base = Math.atan2(n.y, n.x);
  const rng = ctx.rng;
  for (let i = 0; i < count; i++) {
    const off = count > 1 ? -fanDeg + (2 * fanDeg * i) / (count - 1) : 0;
    const a = base + (off + rng.range(-ANGLE_JITTER, ANGLE_JITTER)) * DEG;
    const v = speed * (1 + rng.range(-SPEED_JITTER, SPEED_JITTER));
    const f = ctx.spawnProjectile('hydra', p.owner, sx, sy, Math.cos(a) * v, Math.sin(a) * v, mode, true);
    f.age = p.age; // the owner-immunity window stays continuous
    inherit(ctx, p, f);
  }
  ctx.emit({ type: 'split', weapon: 'hydra', x: sx, y: sy, count });
}

export function hydraImpact(ctx: SimCtx, p: ProjectileState, x: number, y: number, hitTank: number, fx: number, fy: number): void {
  const w = WEAPONS.hydra;
  const P = w.params;
  const o = p.owner;
  if (p.mode === 'mini') {
    ctx.blast(x, y, P.miniRadius, P.miniDamage, 'hydra', 'small', o, false, hitTank);
    return;
  }
  // The normal is read before the blast reshapes the ground.
  contactNormal(ctx, x, y, fx, fy, hitTank);
  let sx: number, sy: number;
  if (hitTank >= 0) {
    // Released clear of the struck hull, so the heads do not all burst on it at once.
    const t = ctx.state.tanks[hitTank];
    sx = centerX(t) + n.x * (TANK_HIT_RADIUS + 4);
    sy = centerY(t) + n.y * (TANK_HIT_RADIUS + 4);
  } else {
    sx = fx + n.x * 3;
    sy = fy + n.y * 3;
  }
  if (p.mode === 'bomblet') {
    ctx.blast(x, y, P.bombletRadius, P.bombletDamage, 'hydra', 'small', o, false, hitTank);
    release(ctx, p, sx, sy, P.subHeads, P.fan * 0.75, P.kick * 0.7, 'mini');
    return;
  }
  ctx.blast(x, y, w.radius, w.damage, 'hydra', w.explosion, o, true, hitTank);
  release(ctx, p, sx, sy, P.heads, P.fan, P.kick, 'bomblet');
}
