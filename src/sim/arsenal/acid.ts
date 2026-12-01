/**
 * Acid Flask (spec: src/core/weapons.ts). The flask splashes (shallow crater) and opens one 'acid' hazard holding
 * `drips` drips. Drips start as a small spray from the splash (falling), land, then every `tickInterval` s flow
 * down the steepest descent (at most `dripSpeed` px/s, sinking gently into the channel they eat) and dissolve the
 * ground within `eatRadius` (no scorch; classic columns destabilize). A drip with open air below falls again;
 * drips leaving the world are removed. Tanks touched by any drip take `tickDamage`, at most once per
 * `hitInterval` per tank.
 *
 * Hazard data (renderers may read): data.n = drip count; per drip i: data.x{i}, data.y{i} (position; eating drips
 * sit on the surface), data.s{i} (0 = eating/flowing, 1 = falling, 2 = gone), data.d{i} (flow direction ±1),
 * data.vx{i}/vy{i} (falling velocity). h.x/h.y = the splash, h.radius = `eatRadius`.
 */
import { TANK_HALF_WIDTH, TANK_HULL_HEIGHT, WORLD_W } from '../../core/constants.ts';
import type { HazardState, PlayerIndex, ProjectileState } from '../../core/types.ts';
import { WEAPONS } from '../../core/weapons.ts';
import { CONTACT_TERRAIN, integrate, isInterspace, makeContact, outOfWorld, sweep } from '../physics.ts';
import type { SimCtx } from '../weapons.ts';
import { finish, keys } from './common.ts';

const MAX_DRIPS = 16;
const X = keys('x', MAX_DRIPS), Y = keys('y', MAX_DRIPS), S = keys('s', MAX_DRIPS), D = keys('d', MAX_DRIPS);
const VX = keys('vx', MAX_DRIPS), VY = keys('vy', MAX_DRIPS);
const COOL = ['c0', 'c1'] as const;

export const DRIP_EATING = 0;
export const DRIP_FALLING = 1;
export const DRIP_GONE = 2;

/** The eat circle sits this fraction of eatRadius above the drip (it bites ~0.55 r into the ground). */
const EAT_LIFT = 0.45;
/** Per tick a drip sinks at most this fraction of its step below its previous level (plus the ground's own fall). */
const SINK = 0.4;
/** A drip touches a hull within this many px. */
const TOUCH = 4;

const hit = makeContact();
/** Scratch body for a falling drip (no per-step allocation). */
const b = { x: 0, y: 0, vx: 0, vy: 0 };

export function acidImpact(ctx: SimCtx, p: ProjectileState, x: number, y: number, hitTank: number, fx: number, fy: number): void {
  const w = WEAPONS.acid;
  const P = w.params;
  const t = ctx.state.terrain;
  // Splash: full blast damage model, but only a shallow dish of a crater.
  ctx.blast(x, y, w.radius, w.damage, 'acid', 'acid', p.owner, true, hitTank, false);
  t.carveCircle(x, y - w.radius * 0.4, w.radius, 0);
  ctx.emit({ type: 'acid', phase: 'splash', x, y });
  const h = ctx.spawnHazard('acid', 'acid', p.owner, x, y, P.life, P.eatRadius);
  if (!h) return;
  const n = Math.min(MAX_DRIPS, Math.max(1, Math.round(P.drips)));
  const rng = ctx.rng;
  h.data.n = n;
  h.data.tick = 0;
  h.data.c0 = h.data.c1 = P.hitInterval;
  for (let i = 0; i < n; i++) {
    const u = n > 1 ? (i / (n - 1)) * 2 - 1 : 0;
    const vx = u * 140 + rng.range(-25, 25);
    h.data[X[i]] = fx + u * 4;
    h.data[Y[i]] = fy - 2;
    h.data[VX[i]] = vx;
    h.data[VY[i]] = -rng.range(60, 170);
    h.data[S[i]] = DRIP_FALLING;
    h.data[D[i]] = vx >= 0 ? 1 : -1;
  }
}

/** Ballistic fall of drip i; lands on the first solid ground it meets. */
function fall(ctx: SimCtx, h: HazardState, i: number, dt: number): void {
  const st = ctx.state, t = st.terrain;
  const px = h.data[X[i]], py = h.data[Y[i]];
  b.x = px; b.y = py; b.vx = h.data[VX[i]]; b.vy = h.data[VY[i]];
  integrate(b, 0, st.gravity, dt);
  if (sweep(t, null, px, py, b.x, b.y, -1, true, hit) && hit.kind === CONTACT_TERRAIN) {
    h.data[X[i]] = hit.fx;
    h.data[Y[i]] = Math.floor(hit.y);
    h.data[S[i]] = DRIP_EATING;
    // Flow direction: downhill where it landed (judged on the untouched ground either side), else its drift.
    const probe = WEAPONS.acid.params.eatRadius + 6;
    const gl = t.surfaceY(hit.fx - probe, hit.y - 40), gr = t.surfaceY(hit.fx + probe, hit.y - 40);
    if (Math.abs(gr - gl) > 3) h.data[D[i]] = gr > gl ? 1 : -1;
    else if (Math.abs(b.vx) > 20) h.data[D[i]] = b.vx > 0 ? 1 : -1;
    ctx.emit({ type: 'acid', phase: 'drip', x: hit.fx, y: hit.y });
    return;
  }
  h.data[X[i]] = b.x; h.data[Y[i]] = b.y; h.data[VX[i]] = b.vx; h.data[VY[i]] = b.vy;
  if (outOfWorld(b.x, b.y, isInterspace(t)) || b.x < 0 || b.x >= WORLD_W) h.data[S[i]] = DRIP_GONE;
}

/** One tick of an eating drip: flow along the steepest descent, then dissolve the ground around it. */
function eat(ctx: SimCtx, h: HazardState, i: number): void {
  const P = WEAPONS.acid.params;
  const t = ctx.state.terrain;
  const r = P.eatRadius;
  const step = P.dripSpeed * P.tickInterval;
  let x = h.data[X[i]], y = h.data[Y[i]];
  let dir = h.data[D[i]];
  // The drip keeps its direction (its own channel behind it always looks downhill); it sinks faster where the
  // untouched ground ahead falls away, so channels follow slopes down.
  const a1 = x + dir * (r + 4), a2 = a1 + dir * 2 * step;
  const slope = Math.max(0, Math.min(2, (t.surfaceY(a2, y - 40) - t.surfaceY(a1, y - 40)) / (2 * step)));
  const maxSink = step * (SINK + slope);
  const lateral = step * 0.8;
  let moved = false;
  for (let attempt = 0; attempt < 2 && !moved; attempt++) {
    const nx = x + dir * lateral;
    if (nx < 0 || nx >= WORLD_W) { h.data[S[i]] = DRIP_GONE; return; }
    const ng = t.surfaceY(nx, y - step);
    if (ng <= Math.floor(y - step)) { dir = -dir; continue; } // a wall: try the other way
    x = nx;
    y = ng - y > maxSink ? y + maxSink : ng;
    moved = true;
  }
  if (!moved) {
    // Boxed in: sink into its own pit.
    const g = t.surfaceY(x, y - 1);
    y = g - y > maxSink ? y + maxSink : g;
  }
  // Open air well below (a cave, a rock's rim, eaten clean through): it drips down.
  if (!t.isSolid(x, y + r + step) && t.surfaceY(x, y) > y + r + 2 * step) {
    h.data[X[i]] = x; h.data[Y[i]] = y;
    h.data[VX[i]] = dir * P.dripSpeed * 0.5; h.data[VY[i]] = 0;
    h.data[S[i]] = DRIP_FALLING;
    h.data[D[i]] = dir;
    return;
  }
  h.data[X[i]] = x; h.data[Y[i]] = y; h.data[D[i]] = dir;
  t.carveCircle(x, y - r * EAT_LIFT, r, 0);
}

/** Tanks touched by a live drip (per tank cooldown `hitInterval`). */
function burn(ctx: SimCtx, h: HazardState): void {
  const P = WEAPONS.acid.params;
  const tanks = ctx.state.tanks;
  const n = h.data.n;
  for (let k = 0; k < 2; k++) {
    if (h.data[COOL[k]] < P.hitInterval) continue;
    const tk = tanks[k];
    if (!tk.alive) continue;
    for (let i = 0; i < n; i++) {
      if (h.data[S[i]] === DRIP_GONE) continue;
      const x = h.data[X[i]], y = h.data[Y[i]];
      if (Math.abs(x - tk.x) < TANK_HALF_WIDTH + TOUCH && y > tk.y - TANK_HULL_HEIGHT - TOUCH && y < tk.y + TOUCH + 2) {
        h.data[COOL[k]] = 0;
        ctx.damageTank(k as PlayerIndex, P.tickDamage, 'acid', false, h.owner, x, y);
        break;
      }
    }
  }
}

export function updateAcid(ctx: SimCtx, h: HazardState, dt: number): void {
  const P = WEAPONS.acid.params;
  const n = h.data.n;
  h.data.c0 += dt; h.data.c1 += dt;
  h.data.tick += dt;
  const tick = h.data.tick >= P.tickInterval;
  if (tick) h.data.tick -= P.tickInterval;
  let live = 0;
  for (let i = 0; i < n; i++) {
    const s = h.data[S[i]];
    if (s === DRIP_FALLING) fall(ctx, h, i, dt);
    else if (s === DRIP_EATING && tick) eat(ctx, h, i);
    if (h.data[S[i]] !== DRIP_GONE) live++;
  }
  burn(ctx, h);
  if (live === 0 || h.age >= h.life) dryAcid(ctx, h);
}

export function dryAcid(ctx: SimCtx, h: HazardState): void {
  finish(h);
  ctx.emit({ type: 'acid', phase: 'dry', x: h.x, y: h.y });
}
