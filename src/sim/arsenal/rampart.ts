/**
 * Rampart (spec: src/core/weapons.ts). No blast, no crater, no damage: a 'wall' hazard raises a stone wall
 * `thickness` wide centred on the contact x, from the ground under the contact (interspace: the top of the rock
 * struck) up to `height` above it, growing over `riseTime` (ease-out). Only air is filled (existing ground stays),
 * never inside a tank's column (a tank splits the wall), painted with makeStonePainter(). Columns whose ground
 * lies lower get a foundation down to it (at most FOUNDATION px; deeper drops are left to classic collapse).
 * The top carries a small central crenel. Afterwards it is ordinary terrain.
 *
 * Hazard data: data.base = the wall's base row, data.top = its current top row, data.found = 1 once the
 * foundation is laid. h.x = centre x, h.radius = half thickness.
 */
import { WORLD_W } from '../../core/constants.ts';
import { easeOutQuad } from '../../core/math.ts';
import type { HazardState, ProjectileState } from '../../core/types.ts';
import { WEAPONS } from '../../core/weapons.ts';
import { isInterspace, rockTop } from '../physics.ts';
import type { SimCtx } from '../weapons.ts';
import { fillColumn, finish, hullColumns, stonePainter } from './common.ts';

/** Deepest foundation laid under a column whose ground drops away. */
export const FOUNDATION = 60;
/** The crenel in the wall's top: half width and depth (px). */
const CRENEL_HALF = 4.5;
const CRENEL_DEPTH = 7;

export function rampartImpact(ctx: SimCtx, p: ProjectileState, x: number, y: number, fx: number, fy: number): void {
  const P = WEAPONS.rampart.params;
  const t = ctx.state.terrain;
  const half = P.thickness / 2;
  const cx = Math.max(half, Math.min(WORLD_W - half, x));
  const base = isInterspace(t)
    ? (t.isSolid(cx, y) ? rockTop(t, cx, y) : Math.min(t.surfaceY(cx, Math.max(0, fy)), t.h))
    : Math.min(t.surfaceY(cx, Math.max(0, fy)), t.bedrockTop);
  const h = ctx.spawnHazard('wall', 'rampart', p.owner, cx, base, P.riseTime + 0.05, half);
  if (!h) return;
  h.data.base = base;
  h.data.top = base;
  h.data.found = 0;
  ctx.emit({ type: 'wall', phase: 'rise', x: cx, y: base, width: P.thickness, height: P.height });
}

/** Raises the wall's columns from their current top to `top` (and lays the foundation on the first call). */
function build(ctx: SimCtx, h: HazardState, top: number): void {
  const st = ctx.state, t = st.terrain;
  const base = h.data.base, prev = h.data.top;
  const paint = stonePainter(st);
  const protect = hullColumns(st);
  const x0 = Math.floor(h.x - h.radius), x1 = Math.ceil(h.x + h.radius);
  for (let x = x0; x < x1; x++) {
    if (h.data.found !== 1) {
      const g = t.surfaceY(x, base);
      if (g > base) fillColumn(t, x, base, Math.min(g, base + FOUNDATION), paint, protect);
    }
    const crenel = Math.abs(x + 0.5 - h.x) < CRENEL_HALF ? CRENEL_DEPTH : 0;
    const colTop = Math.min(base, top + crenel), colPrev = Math.min(base, prev + crenel);
    if (colTop < colPrev) fillColumn(t, x, colTop, colPrev, paint, protect);
  }
  h.data.found = 1;
  h.data.top = Math.min(prev, top);
}

export function updateWall(ctx: SimCtx, h: HazardState): void {
  const P = WEAPONS.rampart.params;
  const k = Math.min(1, h.age / P.riseTime);
  const top = Math.floor(h.data.base - P.height * easeOutQuad(k));
  if (top < h.data.top || h.data.found !== 1) build(ctx, h, top);
  if (k >= 1) completeWall(ctx, h);
}

/** Finishes the wall at full height. */
export function completeWall(ctx: SimCtx, h: HazardState): void {
  const P = WEAPONS.rampart.params;
  build(ctx, h, Math.floor(h.data.base - P.height));
  finish(h);
  ctx.emit({ type: 'wall', phase: 'done', x: h.x, y: h.data.base, width: P.thickness, height: P.height });
}
