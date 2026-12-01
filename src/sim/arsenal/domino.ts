/**
 * Domino (spec: src/core/weapons.ts). The impact blast is link 0; a 'chain' hazard then detonates links
 * 1..`links` every `interval` s, each `step` px further along x toward the rival, on the terrain surface.
 * The walk is traced column by column (every 4 px) so the chain hugs slopes, climbs ledges up to `climb`
 * above the previous link, and stops at cliffs, walls (a Rampart blocks it), gaps, asteroid edges and the
 * world's sides. It also ends after a link's blast reaches the rival.
 *
 * Hazard data: data.k = links detonated, data.dir = ±1, data.nx/ny = the next link (traced right after the
 * previous blast; the chain's renderer can run its fuse there), data.next = age of the next detonation.
 */
import { TANK_HIT_RADIUS, WORLD_W } from '../../core/constants.ts';
import type { HazardState, PlayerIndex, ProjectileState } from '../../core/types.ts';
import { WEAPONS } from '../../core/weapons.ts';
import type { Terrain } from '../terrain.ts';
import type { SimCtx } from '../weapons.ts';
import { centerX, centerY, finish, rivalOf } from './common.ts';

/** Horizontal resolution of the surface trace between links. */
const TRACE_STEP = 4;
/** A link whose ground has since moved is re-seated within this many px. */
const RESEAT = 40;

const link = { x: 0, y: 0 };

/** Surface row (first solid pixel with air above) near (x, y): climbs/descends at most `reach` px. NaN = none. */
function seat(t: Terrain, x: number, y: number, reach: number): number {
  let yy = Math.floor(y);
  if (t.isSolid(x, yy)) {
    const lo = yy - reach;
    while (yy > lo && t.isSolid(x, yy - 1)) yy--;
    return t.isSolid(x, yy - 1) ? NaN : yy;
  }
  const hi = yy + reach;
  while (yy <= hi && !t.isSolid(x, yy)) yy++;
  return yy > hi ? NaN : yy;
}

/**
 * Traces the surface from the link at (x0, y0) `step` px along `dir`. Writes the next link to `link` and returns
 * true, or false when the walk is blocked (cliff/wall higher than `climb`, drop deeper than `climb`, world side).
 */
export function traceLink(t: Terrain, x0: number, y0: number, dir: number, step: number, climb: number): boolean {
  let y = y0;
  const n = Math.max(1, Math.ceil(step / TRACE_STEP));
  let x = x0;
  for (let i = 1; i <= n; i++) {
    x = x0 + dir * Math.min(step, i * TRACE_STEP);
    if (x < 0 || x >= WORLD_W) return false;
    let yy = Math.floor(y);
    if (t.isSolid(x, yy - 1)) {
      // Ground rises: climb while solid, never more than `climb` above the previous link.
      yy--;
      const lo = y0 - climb;
      while (yy > lo && t.isSolid(x, yy - 1)) yy--;
      if (t.isSolid(x, yy - 1)) return false;
    } else {
      // Level or falling away: drop to the first solid, never more than `climb` below the previous link.
      const hi = y0 + climb;
      while (yy <= hi && !t.isSolid(x, yy)) yy++;
      if (yy > hi) return false;
    }
    y = yy;
  }
  link.x = x; link.y = y;
  return true;
}

/** Damage of link k (1-based). */
export const linkDamage = (k: number): number => {
  const p = WEAPONS.domino.params;
  return Math.round(p.linkDamage * (1 + p.growth * (k - 1)));
};
/** Blast radius of link k (1-based). */
export const linkRadius = (k: number): number => WEAPONS.domino.params.linkRadius + 2 * (k - 1);

/** Would a blast at (x, y) with radius r reach the rival of `owner` (the Game's blast model)? */
function reachesRival(ctx: SimCtx, owner: PlayerIndex, x: number, y: number, r: number): boolean {
  const t = ctx.state.tanks[rivalOf(owner)];
  const dx = centerX(t) - x, dy = centerY(t) - y;
  return dx * dx + dy * dy <= (r + TANK_HIT_RADIUS) * (r + TANK_HIT_RADIUS);
}

export function dominoImpact(ctx: SimCtx, p: ProjectileState, x: number, y: number, hitTank: number): void {
  const w = WEAPONS.domino;
  const st = ctx.state;
  const o = p.owner;
  ctx.blast(x, y, w.radius, w.damage, 'domino', 'standard', o, true, hitTank);
  // Walk toward the rival; away from the shooter when the rival is (almost) right here.
  const rival = st.tanks[rivalOf(o)], me = st.tanks[o];
  let dir = Math.abs(rival.x - x) >= 20 ? Math.sign(rival.x - x) : Math.sign(x - me.x);
  if (dir === 0) dir = x < WORLD_W / 2 ? 1 : -1;
  const t = st.terrain;
  // The chain starts from the surface at the impact column (inside the fresh crater).
  const sy = seat(t, x, y, w.radius + 8);
  const ok = w.params.links > 0 && traceLink(t, x, sy === sy ? sy : y, dir, w.params.step, w.params.climb);
  const h = ok ? ctx.spawnHazard('chain', 'domino', o, x, y, w.params.links * w.params.interval + 1, 0) : null;
  ctx.emit({ type: 'chain', step: 0, x, y, last: h === null });
  if (!h) return;
  h.data.k = 0;
  h.data.dir = dir;
  h.data.nx = link.x;
  h.data.ny = link.y;
  h.data.next = w.params.interval;
}

export function updateChain(ctx: SimCtx, h: HazardState): void {
  const w = WEAPONS.domino;
  if (h.age < h.data.next) return;
  const t = ctx.state.terrain;
  const k = ++h.data.k;
  const x = h.data.nx;
  // The ground may have moved since the link was traced (collapse, another blast): re-seat it.
  const s = seat(t, x, h.data.ny, RESEAT);
  const y = s === s ? s : h.data.ny;
  const r = linkRadius(k);
  const hitRival = reachesRival(ctx, h.owner, x, y, r);
  ctx.blast(x, y, r, linkDamage(k), 'domino', 'standard', h.owner, false, -1);
  h.x = x; h.y = y;
  const more = k < w.params.links && !hitRival && traceLink(t, x, y, h.data.dir, w.params.step, w.params.climb);
  ctx.emit({ type: 'chain', step: k, x, y, last: !more });
  if (!more) { finish(h); return; }
  h.data.nx = link.x;
  h.data.ny = link.y;
  h.data.next += w.params.interval;
}
