/**
 * Dispatch for the seven newer weapons (Meteor Rain, Domino, Hydra, Acid Flask, Rampart, Caldera, Sinkhole).
 * src/sim/weapons.ts calls these from impact(), updateHazard() and finishHazard(); each returns true when it
 * handled the projectile/hazard.
 */
import type { HazardState, ProjectileState } from '../../core/types.ts';
import type { SimCtx } from '../weapons.ts';
import { acidImpact, dryAcid, updateAcid } from './acid.ts';
import { bombImpact, calderaImpact, endEruption, updateEruption } from './caldera.ts';
import { finish, isGone } from './common.ts';
import { dominoImpact, updateChain } from './domino.ts';
import { hydraImpact } from './hydra.ts';
import { meteorImpact, plantMeteorBeacon, updateMeteorCall } from './meteor.ts';
import { completeWall, rampartImpact, updateWall } from './rampart.ts';
import { completeSinkhole, sinkholeImpact, updateSinkhole } from './sinkhole.ts';

/** Final contact of a newer weapon's projectile at (x, y); (fx, fy) = the last free point before it. */
export function arsenalImpact(ctx: SimCtx, p: ProjectileState, x: number, y: number, hitTank: number, fx: number, fy: number): boolean {
  switch (p.weapon) {
    case 'meteor':
      if (p.mode === 'meteor') meteorImpact(ctx, p, x, y, hitTank);
      else plantMeteorBeacon(ctx, p, x, y);
      return true;
    case 'domino': dominoImpact(ctx, p, x, y, hitTank); return true;
    case 'hydra': hydraImpact(ctx, p, x, y, hitTank, fx, fy); return true;
    case 'acid': acidImpact(ctx, p, x, y, hitTank, fx, fy); return true;
    case 'rampart': rampartImpact(ctx, p, x, y, fx, fy); return true;
    case 'caldera':
      if (p.mode === 'bomb') bombImpact(ctx, p, x, y, hitTank, fx, fy);
      else calderaImpact(ctx, p, x, y, hitTank, fx, fy);
      return true;
    case 'sinkhole': sinkholeImpact(ctx, p, x, y, fx, fy); return true;
    default: return false;
  }
}

/** One substep of a newer hazard (age already advanced). */
export function arsenalHazard(ctx: SimCtx, h: HazardState, dt: number): boolean {
  switch (h.kind) {
    case 'meteorCall': updateMeteorCall(ctx, h); return true;
    case 'chain': updateChain(ctx, h); return true;
    case 'acid': updateAcid(ctx, h, dt); return true;
    case 'wall': updateWall(ctx, h); return true;
    case 'eruption': updateEruption(ctx, h); return true;
    case 'sinkhole': updateSinkhole(ctx, h); return true;
    default: return false;
  }
}

/**
 * Flight timeout: a newer hazard's final effect, now. The wall reaches full height and the funnel opens fully;
 * the call and eruption end without launching more (no projectile could fly any more), the chain stops, the
 * acid dries.
 */
export function finishArsenalHazard(ctx: SimCtx, h: HazardState): boolean {
  if (isGone(h)) return true;
  switch (h.kind) {
    case 'meteorCall': case 'chain': finish(h); return true;
    case 'acid': dryAcid(ctx, h); return true;
    case 'wall': completeWall(ctx, h); return true;
    case 'eruption': endEruption(ctx, h); return true;
    case 'sinkhole': completeSinkhole(ctx, h); return true;
    default: return false;
  }
}
