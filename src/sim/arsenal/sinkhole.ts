/**
 * Sinkhole (spec: src/core/weapons.ts). On contact a damage-free 'explosion' (kind 'dirt') and a 'sinkhole' hazard
 * that opens over `openTime` from the centre outward, carving a funnel centred on the contact x: `radius` wide at
 * the ground surface (row s0), narrowing to a point `depth` below it (carved where |dx| < radius × (1 − dy / depth)).
 * Ground standing above the surface row within ±radius (up to ABOVE px) is carved too, so bumps and uphill banks
 * cave in instead of leaving pillars. When complete the surrounding columns are destabilized (classic: overhangs
 * cave in, tanks on them fall). A tank whose hull overlaps the core (|dx| < radius × `coreFraction`) takes
 * `damage` once, as the opening reaches its hull. Interspace: the funnel is cut into the rock struck.
 *
 * Hazard data: data.s0 = surface row, data.reach = current half-width, data.iR/iL = columns carved per side,
 * data.hit0/hit1 = tank already damaged. h.x = centre x, h.y = s0, h.radius = current half-width.
 */
import { TANK_HALF_WIDTH, TANK_HULL_HEIGHT } from '../../core/constants.ts';
import { easeOutQuad } from '../../core/math.ts';
import type { HazardState, PlayerIndex, ProjectileState } from '../../core/types.ts';
import { WEAPONS } from '../../core/weapons.ts';
import { isInterspace, rockTop } from '../physics.ts';
import type { SimCtx } from '../weapons.ts';
import { carveColumn, finish } from './common.ts';

/** Ground above the surface row within the funnel's rim is carved up to this height. */
export const ABOVE = 80;
/** Collapse margin beyond the rim destabilized when the funnel is complete. */
const RIM_MARGIN = 24;
const HIT = ['hit0', 'hit1'] as const;

/** Depth below the surface row of the funnel at horizontal offset dx (negative = outside it). */
export function funnelDepth(dx: number): number {
  const w = WEAPONS.sinkhole;
  return w.params.depth * (1 - Math.abs(dx) / w.radius);
}

export function sinkholeImpact(ctx: SimCtx, p: ProjectileState, x: number, y: number, fx: number, fy: number): void {
  const w = WEAPONS.sinkhole;
  const t = ctx.state.terrain;
  let s0: number;
  if (isInterspace(t)) s0 = t.isSolid(x, y) ? rockTop(t, x, y) : t.surfaceY(x, Math.max(0, fy));
  else s0 = Math.min(t.surfaceY(x, Math.max(0, fy)), t.bedrockTop);
  if (s0 >= t.h) s0 = Math.floor(y);
  ctx.emit({ type: 'explosion', weapon: 'sinkhole', kind: 'dirt', x, y: s0, radius: w.radius, owner: p.owner, primary: true });
  ctx.emit({ type: 'sinkhole', phase: 'open', x, y: s0, radius: w.radius });
  const h = ctx.spawnHazard('sinkhole', 'sinkhole', p.owner, x, s0, w.params.openTime + 0.05, 0);
  if (!h) return;
  h.data.s0 = s0;
  h.data.reach = 0;
  h.data.iR = 0; h.data.iL = 0;
  h.data.hit0 = 0; h.data.hit1 = 0;
}

/** Carves every not-yet-carved column within `reach` of the centre. */
function open(ctx: SimCtx, h: HazardState, reach: number): void {
  const t = ctx.state.terrain;
  const s0 = h.data.s0;
  const c = Math.floor(h.x);
  for (let side = 0; side < 2; side++) {
    const key = side === 0 ? 'iR' : 'iL';
    for (;;) {
      const i = h.data[key];
      const x = side === 0 ? c + i : c - 1 - i;
      const dx = Math.abs(x + 0.5 - h.x);
      if (dx >= reach) break;
      h.data[key] = i + 1;
      const d = funnelDepth(dx);
      if (d > 0) carveColumn(t, x, s0 - ABOVE, s0 + d);
    }
  }
  h.data.reach = reach;
  h.radius = reach;
  // Tanks whose hull overlaps the core take the damage once the opening reaches them.
  const w = WEAPONS.sinkhole;
  const core = w.radius * w.params.coreFraction;
  const tanks = ctx.state.tanks;
  for (let k = 0; k < 2; k++) {
    if (h.data[HIT[k]] === 1) continue;
    const tk = tanks[k];
    if (!tk.alive) continue;
    const gap = Math.abs(tk.x - h.x) - TANK_HALF_WIDTH; // centre to the near edge of the hull
    if (gap >= core || gap > reach) continue;
    if (tk.y < s0 - ABOVE - TANK_HULL_HEIGHT || tk.y > s0 + w.params.depth) continue;
    h.data[HIT[k]] = 1;
    const direct = Math.abs(tk.x - h.x) < TANK_HALF_WIDTH;
    ctx.damageTank(k as PlayerIndex, w.damage, 'sinkhole', direct, h.owner, tk.x, tk.y - TANK_HULL_HEIGHT * 0.5);
  }
}

export function updateSinkhole(ctx: SimCtx, h: HazardState): void {
  const w = WEAPONS.sinkhole;
  const k = Math.min(1, h.age / w.params.openTime);
  open(ctx, h, w.radius * easeOutQuad(k));
  if (k >= 1) completeSinkhole(ctx, h);
}

/** Opens the whole funnel now, lets its rim cave in and ends the hazard. */
export function completeSinkhole(ctx: SimCtx, h: HazardState): void {
  const w = WEAPONS.sinkhole;
  open(ctx, h, w.radius + 1);
  ctx.state.terrain.destabilize(h.x - w.radius - RIM_MARGIN, h.x + w.radius + RIM_MARGIN);
  finish(h);
  ctx.emit({ type: 'sinkhole', phase: 'end', x: h.x, y: h.data.s0, radius: w.radius });
}
