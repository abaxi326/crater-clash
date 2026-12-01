/**
 * GameEvent → effect mapping. Each event spawns a short, layered response built from Kit
 * primitives; explosions are delegated to explosions.ts.
 */
import type { GameEvent } from '../../core/events.ts';
import type { GameState } from '../../core/types.ts';
import { WEAPONS } from '../../core/weapons.ts';
import { TEAMS } from '../../core/teams.ts';
import { DEG, TAU, clamp } from '../../core/math.ts';
import { tankCenter } from '../../core/geometry.ts';
import { TANK_SCALE as S, WORLD_H, WORLD_W } from '../../core/constants.ts';
import { LAYER_BACK, P_DUST, P_FIRE, P_GLOW, P_SHARD, P_SMOKE } from '../particles.ts';
import { shardSprite } from '../sprites.ts';
import { E_COLUMN, E_HEX, E_RETICLE, E_STROKE_RING, E_TEXT, type Effect } from './effects.ts';
import { bolt, explode, groundGlow } from './explosions.ts';
import { weaponImpact } from './impacts.ts';
import { muzzleFlash } from './muzzle.ts';
import { aegisLattice, hydraSplit, resetWeaponFx, teleportBeam, weaponEvent } from './weaponEvents.ts';
import { DECAL_ASH, DECAL_CHAR } from './shapes.ts';
import { rand, rr, type Kit } from './kit.ts';
import type { ScorePopups } from './popups.ts';
import { bodyImpact, slingshot } from './space.ts';
import { part, renderText, type TextBitmap } from './text.ts';
import { cometImpact, type CometTracker } from './comet.ts';
import type { SkillCallouts } from './skill.ts';

const CONFETTI = ['#ff4fd8', '#5ee7ff', '#ffe45c', '#7dff8a', '#ff7a45', '#b18cff', '#ffffff'];
const SHIELD = '#6ee7ff';
/** Cluster weapons whose blasts are all fragments (primary=false) once they split. */
const CLUSTER = new Set(['trident', 'starfall', 'meteor']);

export interface EventCtx {
  k: Kit;
  /** Sim clock (Kit.now) at the event. */
  now: number;
  /** Score popups (one live, merging popup per damaged tank). */
  pops: ScorePopups;
  /** Final-shot cinematic armed for this player's shot (-1 = disarmed); consumed by its first impact. */
  finalShot: number;
  /**
   * The armed final shot (or one of its fragments) left the world, fizzled or was swallowed by a body.
   * Resolved by updateFinalShot() once no projectile is left in flight.
   */
  finalMiss: { x: number; y: number; visible: boolean } | null;
  /** Comet launch / impact speeds (its blast scales with the impact speed ratio). */
  comet: CometTracker;
  /** Skill-shot callouts and near-miss cues. */
  skill: SkillCallouts;
  /** Sim time the final-shot cinematic last played (a skill callout then skips its own slow-mo). */
  cinematicAt: number;
}

function floatText(k: Kit, x: number, y: number, bmp: TextBitmap, scale: number, rise: number, life: number, delay = 0): Effect {
  const e = k.fx.add(E_TEXT, x, y, life);
  e.canvas = bmp.canvas; e.w = bmp.w; e.h = bmp.h;
  e.r = scale; e.r2 = rise; e.delay = delay; e.normal = true;
  return e;
}

/** Arms the final-shot cinematic to play at (x, y) now (disarming it). */
function consumeFinalShot(ctx: EventCtx, x: number, y: number, s: number): void {
  ctx.finalShot = -1;
  ctx.finalMiss = null;
  ctx.cinematicAt = ctx.now;
  finalShotCinematic(ctx.k, x, y, s);
}

/** Notes that the armed final shot ended without a blast at (x, y); resolved once nothing is in flight. */
function finalShotMissed(ctx: EventCtx, x: number, y: number, visible: boolean): void {
  if (ctx.finalShot < 0) return;
  ctx.finalMiss = { x, y, visible };
}

/**
 * Per frame: when the armed final shot ended without any blast (every projectile gone off-world,
 * fizzled or swallowed), play a reduced cue at the last point so the game does not end silently.
 */
export function updateFinalShot(ctx: EventCtx, state: GameState): void {
  const miss = ctx.finalMiss;
  if (!miss || ctx.finalShot < 0) return;
  for (const p of state.projectiles) if (p.data.dead !== 1) return;
  ctx.finalShot = -1;
  ctx.finalMiss = null;
  ctx.cinematicAt = ctx.k.now;
  if (miss.visible) finalShotCinematic(ctx.k, miss.x, miss.y, 0.6);
  else finalShotEdge(ctx.k, miss.x, miss.y);
}

export function handleEvent(ctx: EventCtx, e: GameEvent, state: GameState): void {
  const k = ctx.k;
  switch (e.type) {
    case 'roundStart':
      k.clear();
      resetWeaponFx();
      k.setBiome(e.biome);
      ctx.pops.clear();
      ctx.finalShot = -1;
      ctx.finalMiss = null;
      ctx.comet.clear();
      ctx.skill.clear();
      break;

    case 'turnStart':
      // Last turn's popups clear out before the new player's tag and chevron appear over a tank.
      ctx.pops.fadeAll(k);
      ctx.skill.fadeAll();
      break;

    case 'skillShot':
      ctx.skill.skillShot(k, e, state, ctx.now - ctx.cinematicAt < 1.2);
      break;

    case 'nearMiss':
      ctx.skill.nearMiss(k, e, state);
      break;

    case 'fire': {
      const w = WEAPONS[e.weapon];
      if (e.weapon === 'comet') ctx.comet.onFire(e.player, e.power);
      // Instant utilities are not cannon shots: their 'utility' / 'shieldUp' events carry the visuals.
      if (w.instant) break;
      muzzleFlash(k, e);
      break;
    }

    case 'utility': {
      const w = WEAPONS[e.weapon];
      k.flash(e.x, e.y - 14, 70, k.glowSpr(w.glow, 0.4), 0.4, 0.6);
      const r = k.fx.add(E_STROKE_RING, e.x, e.y - 14, 0.5);
      r.r = 10; r.r2 = 60; r.color = w.color; r.w = 3; r.a = 0.9;
      break;
    }

    case 'bodyImpact':
      bodyImpact(k, e, state);
      if (e.owner === ctx.finalShot) finalShotMissed(ctx, e.x, e.y, true);
      break;

    case 'slingshot':
      slingshot(k, e, state);
      break;

    case 'split': {
      const w = WEAPONS[e.weapon];
      if (e.weapon === 'hydra') { hydraSplit(k, e.x, e.y, e.count); break; }
      k.flash(e.x, e.y, 36, k.glowWhite, 0.14);
      k.flash(e.x, e.y, 70, k.glowSpr(w.glow, 0.5), 0.3, 0.9);
      k.ring(e.x, e.y, 6, 54, k.ringSpr(w.color), 0.35, 0.8);
      k.sparks(e.x, e.y, 14, 140, 380, k.sparkSpr(w.glow), 0.4, 2.6, 0, Math.PI);
      if (e.weapon === 'starfall') k.stars(e.x, e.y, 14, 190, k.starSpr(w.color), 0.9, 24);
      k.light(e.x, e.y, 180, w.glow, 1, 0.25);
      k.shake(0.08);
      break;
    }

    case 'bounce': {
      const w = WEAPONS[e.weapon];
      const ric = e.weapon === 'ricochet';
      const s = clamp(e.speed / 500, 0.5, 1.5);
      k.flash(e.x, e.y, (ric ? 34 : 22) * s, k.glowSpr(w.glow, 0.7), 0.14, 1);
      k.sparks(e.x, e.y, (ric ? 16 : 8) * s, 150, 420 * s, k.sparkSpr(ric ? '#f2e2ff' : w.glow), 0.35, 2.4, -Math.PI / 2, 1.2);
      k.dustPuff(e.x, e.y, 4 * s, 8, 18, 0.9, 0, -20);
      if (ric) {
        const r = k.fx.add(E_STROKE_RING, e.x, e.y, 0.3);
        r.r = 4; r.r2 = 36; r.color = w.color; r.w = 2.5;
      }
      k.light(e.x, e.y, 90, w.glow, 0.8, 0.15);
      k.shake(0.06);
      break;
    }

    case 'drill': {
      const end = e.phase === 'end';
      k.debris(e.x, e.y, 10, end ? 26 : 14, end ? 380 : 260, end ? 5 : 3.5);
      k.dustPuff(e.x, e.y, end ? 10 : 6, 12, end ? 40 : 26, 1.4, 0, -50);
      if (end) {
        k.sparks(e.x, e.y, 10, 160, 380, k.sparkGold, 0.4, 2.4, -Math.PI / 2, 0.8);
        k.shake(0.12);
      }
      break;
    }

    case 'lockOn': {
      const t = state.tanks[e.target];
      const c = tankCenter(t);
      const r = k.fx.add(E_RETICLE, c.x, c.y, 1.25);
      r.r = 34; r.color = '#ff2d55'; r.rot = rand() * TAU; r.normal = true;
      const ping = k.fx.add(E_STROKE_RING, c.x, c.y, 0.6);
      ping.r = 20; ping.r2 = 90; ping.color = '#ff4d6d'; ping.w = 3; ping.normal = true;
      const ping2 = k.fx.add(E_STROKE_RING, e.x, e.y, 0.4);
      ping2.r = 4; ping2.r2 = 40; ping2.color = '#ff4d6d'; ping2.w = 2;
      k.light(c.x, c.y, 110, '#ff3b5c', 0.7, 0.6);
      break;
    }

    case 'explosion': {
      const w = WEAPONS[e.weapon];
      // Cluster weapons only ever blast as fragments once split: their first fragment takes the cinematic.
      if (ctx.finalShot >= 0 && e.owner === ctx.finalShot && (e.primary || CLUSTER.has(e.weapon))) {
        consumeFinalShot(ctx, e.x, e.y, clamp(e.radius / 60, 0.6, 1.4));
      }
      ctx.pops.noteBlast(e.x, e.y, e.radius, ctx.now);
      // Faultline eruptions ride on the quake's own (gentle) shake rather than stacking blast trauma.
      const shake = !e.primary && e.weapon === 'faultline' ? 0 : 1;
      if (e.weapon === 'comet' && e.kind !== 'none') {
        cometImpact(k, e, ctx.comet.ratio(e.owner, e.x, e.y, state));
        groundGlow(k, e.x, e.y, e.radius, '#7fdcff');
        break;
      }
      if (e.kind !== 'none' && weaponImpact(k, e)) break;
      explode(k, e.kind, e.x, e.y, e.radius, e.primary, w.color, w.glow, shake);
      if (e.kind !== 'dirt' && e.kind !== 'none') {
        groundGlow(k, e.x, e.y, e.radius, e.kind === 'void' ? w.glow : '#ff9a40');
        // Ember Shell, Fireworks, Singularity…: a scorch ring (ash for the void, lighter for small blasts).
        k.decal(e.x, e.y, e.radius, e.kind === 'void' ? DECAL_ASH : DECAL_CHAR, 9, e.primary ? 1 : 0.6);
      }
      break;
    }

    case 'mound': {
      if (e.radius <= 4) break;
      // Earthmaker as the final shot: no blast, so the mound itself gets the cinematic.
      if (ctx.finalShot >= 0) consumeFinalShot(ctx, e.x, e.y, 0.8);
      const n = k.n(e.radius / 4);
      for (let i = 0; i < n; i++) {
        const gx = e.x + rr(-1, 1) * e.radius;
        k.dustPuff(gx, k.groundY(gx, e.y), 1, 4, e.radius * 0.5, 1.8, 0, -30);
      }
      break;
    }

    default:
      handleEvent2(ctx, e, state);
  }
}

function handleEvent2(ctx: EventCtx, e: GameEvent, state: GameState): void {
  const k = ctx.k;
  switch (e.type) {
    case 'damage': {
      const c = tankCenter(state.tanks[e.target]);
      ctx.pops.damage(k, e, state, ctx.now);
      // Hit sparks at the tank (a fire tick only spits a few embers: the flames themselves are drawn per frame).
      if (e.burn) {
        if (e.amount > 0) k.embers(c.x, c.y - 6 * S, 2, 70, k.emberOrange, 0.9, 3, 16 * S);
      } else if (e.amount > 0) {
        k.sparks(c.x, c.y, e.direct ? 16 : 8, 160, 420, k.sparkSpr(e.direct ? '#fff1a8' : '#ffb54a'), 0.4, 2.6, -Math.PI / 2, 1.4);
      }
      if (e.direct) {
        k.flash(c.x, c.y, 60 * S, k.glowWhite, 0.14, 0.9);
        k.hitStop(0.06);
        k.shake(0.3);
      }
      if (e.absorbed > 0) {
        const r = k.fx.add(E_HEX, c.x, c.y, 0.5);
        r.r = 44 * S; r.r2 = 9; r.color = SHIELD; r.a = 0.9;
      }
      break;
    }

    case 'lastShot': {
      // Final-shot cinematic: instant utilities play it at once; projectiles arm it for their first primary blast.
      if (WEAPONS[e.weapon].instant) {
        const c = tankCenter(state.tanks[e.player]);
        finalShotCinematic(k, c.x, c.y, 0.6);
      } else {
        ctx.finalShot = e.player;
        ctx.finalMiss = null;
      }
      break;
    }

    case 'matchOver': {
      // A miss still pending here (never resolved by updateFinalShot) has nothing left to show.
      ctx.finalShot = -1;
      ctx.finalMiss = null;
      if (e.winner === null) break;
      // Victory: team-coloured confetti and stars over the winning tank.
      const c = tankCenter(state.tanks[e.winner]);
      const team = TEAMS[e.winner];
      const cols = [team.primary, team.light, team.glow, '#ffffff', '#ffe45c'];
      for (let b = 0; b < 3; b++) {
        k.later(b * 0.28, () => {
          const y = c.y - 40 * S;
          const n = k.n(30, 10);
          for (let i = 0; i < n; i++) {
            const a = -Math.PI / 2 + rr(-1, 1), sp = rr(220, 480);
            const j = k.p.spawn(P_SHARD, c.x, y, Math.cos(a) * sp, Math.sin(a) * sp, rr(1.4, 2.2), rr(7, 11), shardSprite(cols[i % cols.length], i & 3));
            if (j >= 0) { k.p.grav[j] = 0.35; k.p.drag[j] = 2.4; }
          }
          k.stars(c.x, y, 10, 200, k.starSpr(team.light), 1, 12);
          k.flash(c.x, y, 90, k.glowSpr(team.glow, 0.5), 0.35, 0.8);
        });
      }
      k.light(c.x, c.y, 200, team.glow, 1, 1.2);
      break;
    }

    case 'shieldUp': {
      const t = state.tanks[e.target];
      const c = tankCenter(t);
      const r = k.fx.add(E_HEX, c.x, c.y, 0.75);
      r.r = 46 * S; r.r2 = 9; r.color = SHIELD; r.a = 0.6;
      aegisLattice(k, c.x, c.y, 50 * S);
      k.ring(c.x, c.y, 8, 64 * S, k.ringSpr(SHIELD), 0.45, 0.8);
      k.flash(c.x, c.y, 100, k.glowSpr('#3dd8ff', 0.4), 0.45, 0.6);
      k.stars(c.x, c.y, 10, 90, k.starSpr(SHIELD), 0.8, 10);
      k.light(c.x, c.y, 140, SHIELD, 0.9, 0.6);
      break;
    }

    case 'shieldBreak': {
      k.shards(e.x, e.y, 24, 320, SHIELD, 1.1, 11);
      k.flash(e.x, e.y, 80, k.glowSpr('#bff8ff', 0.8), 0.18);
      k.ring(e.x, e.y, 30, 90, k.ringSpr(SHIELD), 0.35, 0.9);
      k.sparks(e.x, e.y, 12, 200, 460, k.sparkSpr(SHIELD), 0.4, 2.4, 0, Math.PI);
      k.light(e.x, e.y, 150, SHIELD, 1.2, 0.3);
      k.shake(0.2);
      k.chroma(0.25);
      break;
    }

    case 'tankLanded': {
      const fall = e.intro ? 120 : e.fallDistance;
      const s = clamp(fall / 120, 0.3, 1.6);
      if (fall < 8 && !e.intro) break;
      k.dustPuff(e.x - 20 * S, e.y, 4 * s, 10, 26 * s, 1.2, -50 * s, -14, true);
      k.dustPuff(e.x + 20 * S, e.y, 4 * s, 10, 26 * s, 1.2, 50 * s, -14, true);
      if (e.intro || fall > 40) {
        k.dustRing(e.x, e.y, 40 * s, 12 * s, 28 * s);
        const r = k.fx.add(E_STROKE_RING, e.x, e.y - 2, 0.45);
        r.r = 18; r.r2 = 70 * s; r.color = k.dustColor; r.w = 4; r.a = 0.55; r.back = true;
        k.debris(e.x, e.y + 4, 22, 6 * s, 160, 3);
        k.shake(e.intro ? 0.22 : clamp(0.08 + fall / 400, 0, 0.4));
      }
      break;
    }

    case 'lightning': {
      const dx = e.x2 - e.x1, dy = e.y2 - e.y1;
      const len = Math.hypot(dx, dy);
      const strike = e.target !== null;
      bolt(k, e.x1, e.y1, e.x2, e.y2, '#7af0ff', strike ? 0.32 : 0.22, strike ? 2.2 : 1.4);
      // Forked branches peeling off the main channel.
      const branches = strike ? 3 : 1;
      for (let i = 0; i < branches; i++) {
        const f = rr(0.25, 0.7);
        const bx = e.x1 + dx * f, by = e.y1 + dy * f;
        const ang = Math.atan2(dy, dx) + rr(0.5, 1.1) * (rand() < 0.5 ? -1 : 1);
        const bl = len * rr(0.18, 0.35);
        bolt(k, bx, by, bx + Math.cos(ang) * bl, by + Math.sin(ang) * bl, '#7af0ff', 0.18, 0.9, 0.02);
      }
      k.flash(e.x2, e.y2, strike ? 50 : 26, k.glowSpr('#e8fbff', 0.9), 0.16);
      k.sparks(e.x2, e.y2, strike ? 14 : 5, 120, 380, k.sparkSpr('#9af4ff'), 0.35, 2.2, 0, Math.PI);
      if (strike) k.shake(0.12);
      break;
    }

    case 'singularity': {
      if (e.phase === 'open') {
        k.flash(e.x, e.y, 70, k.glowSpr('#b388ff', 0.6), 0.3);
        k.ring(e.x, e.y, 10, 120, k.ringSpr('#b388ff'), 0.5, 0.8);
        k.chroma(0.3);
        k.shake(0.15);
      } else {
        const r = k.fx.add(E_STROKE_RING, e.x, e.y, 0.25);
        r.r = e.radius * 1.6; r.r2 = 2; r.color = '#efe6ff'; r.w = 3;
      }
      break;
    }

    case 'beam': {
      if (e.phase === 'mark') {
        const r = k.fx.add(E_STROKE_RING, e.x, e.y, 0.6);
        r.r = 6; r.r2 = 60; r.color = '#ffe14a'; r.w = 3;
        k.flash(e.x, e.y, 40, k.glowSpr('#ffd400', 0.6), 0.3);
      } else if (e.phase === 'fire') {
        if (ctx.finalShot >= 0) consumeFinalShot(ctx, e.x, e.y, 1.2);
        k.flash(e.x, e.y, 160, k.glowSpr('#fffbe6', 0.9), 0.35);
        k.ring(e.x, e.y, 20, 200, k.ringSpr('#ffe88a'), 0.6, 0.9);
        k.dustRing(e.x, e.y, 90, 18, 40);
        k.flashScreen('#fff3c0', 0.4);
        k.shake(0.55);
        k.chroma(0.4);
        k.shockwave(e.x, e.y, 0.9);
      } else {
        k.smoke(e.x, e.y - 20, 6, e.halfWidth, 70, 3, 50);
        k.embers(e.x, e.y, 24, 160, k.emberSpr('#ffcf3a'), 2, 5, e.halfWidth);
      }
      break;
    }

    case 'lava': {
      if (e.phase === 'spawn') {
        const j = k.p.spawn(P_FIRE, e.x, e.y, 0, -30, 0.3, 14, 0);
        if (j >= 0) k.p.s1[j] = 22;
      } else {
        // Steam hiss as the blob turns to basalt.
        const n = k.n(4, 2);
        for (let i = 0; i < n; i++) {
          const j = k.p.spawn(P_SMOKE, e.x + rr(-4, 4), e.y - 4, rr(-12, 12), rr(-50, -30), rr(1, 1.6), rr(8, 14), k.smokeLight[i & 3]);
          if (j >= 0) { k.p.s1[j] = k.p.s0[j] * 3; k.p.alpha[j] = 0.38; k.p.grav[j] = -0.08; }
        }
      }
      break;
    }

    case 'quake': {
      k.debris(e.x, e.y, 14, 14, 420, 5.5);
      k.dustPuff(e.x, e.y, 6, 14, 40, 1.6, 0, -60);
      k.sparks(e.x, e.y, 5, 140, 340, k.sparkSpr('#ffa26b'), 0.4, 2.4, -Math.PI / 2, 0.6);
      // Eight steps land in about half a second: keep each one light so the rumble never saturates.
      k.shake(0.05);
      break;
    }

    case 'teleport': {
      if (ctx.finalShot === e.player) consumeFinalShot(ctx, e.toX, e.toY - 12, 0.7);
      const col = '#a0ffef';
      teleportColumn(k, e.fromX, e.fromY, col);
      // Dissolve: hull-shaped cloud of glowing motes rising and fading.
      const n = k.n(44, 12);
      for (let i = 0; i < n; i++) {
        const j = k.p.spawn(i & 1 ? P_GLOW : P_SHARD, e.fromX + rr(-28, 28) * S, e.fromY - rr(0, 26) * S, rr(-20, 20), rr(-120, -30), rr(0.5, 1.1), rr(4, 9),
          i & 1 ? k.glowSpr(col, 0.6) : shardSprite(col, i & 3));
        if (j >= 0) { k.p.grav[j] = -0.1; k.p.s1[j] = 1; }
      }
      // Re-form: implode toward the arrival point, then a burst.
      k.later(0.12, () => {
        teleportColumn(k, e.toX, e.toY, col);
        const m = k.n(30, 10);
        for (let i = 0; i < m; i++) {
          const a = rand() * TAU, d = rr(40, 80);
          const j = k.p.spawn(P_GLOW, e.toX + Math.cos(a) * d, e.toY - 12 + Math.sin(a) * d, -Math.cos(a) * d / 0.25, -Math.sin(a) * d / 0.25, 0.25, 7, k.glowSpr(col, 0.6));
          if (j >= 0) { k.p.drag[j] = 0; k.p.s1[j] = 3; }
        }
        k.later(0.25, () => {
          k.flash(e.toX, e.toY - 12, 80, k.glowSpr(col, 0.8), 0.3);
          k.ring(e.toX, e.toY - 12, 10, 80, k.ringSpr(col), 0.4, 0.9);
          k.stars(e.toX, e.toY - 12, 12, 140, k.starSpr(col), 0.8, 12);
        });
      });
      break;
    }

    case 'fizzle': {
      finalShotMissed(ctx, e.x, e.y, inWorld(e.x, e.y));
      k.smoke(e.x, e.y, 2, 6, 18, 1.2, 20, false, 0.4);
      k.sparks(e.x, e.y, 4, 60, 160, k.sparkSpr(WEAPONS[e.weapon].glow), 0.3, 2);
      break;
    }

    case 'crate': {
      if (e.phase === 'land') {
        k.dustPuff(e.x, e.y, 6, 14, 26, 1.1, 0, -16, true);
      } else if (e.phase === 'collect') {
        const w = WEAPONS[e.weapon];
        const cy = e.y - 12;
        k.flash(e.x, cy, 70, k.glowSpr(w.glow, 0.6), 0.35);
        k.ring(e.x, cy, 6, 70, k.ringSpr(w.color), 0.4, 0.9);
        k.stars(e.x, cy, 12, 180, k.starSpr(w.color), 0.9, 12);
        // Confetti: tumbling coloured shards with gentle gravity.
        const n = k.n(36, 12);
        for (let i = 0; i < n; i++) {
          const a = -Math.PI / 2 + rr(-1.2, 1.2), sp = rr(160, 420);
          const j = k.p.spawn(P_SHARD, e.x, cy, Math.cos(a) * sp, Math.sin(a) * sp, rr(1.2, 2), rr(7, 11), shardSprite(CONFETTI[i % CONFETTI.length], i & 3));
          if (j >= 0) { k.p.grav[j] = 0.35; k.p.drag[j] = 2.4; }
        }
        const label = renderText([[part(`+${e.amount} ${w.name}`, 20, w.color, 800)]]);
        floatText(k, e.x, cy - 24, label, 1, 54, 1.9);
        k.light(e.x, cy, 160, w.glow, 1, 0.5);
      }
      break;
    }

    case 'outOfBounds':
      finalShotMissed(ctx, e.x, e.y, false);
      break;

    case 'dirtFall': {
      const span = Math.max(1, e.x1 - e.x0);
      const n = k.n(clamp(e.amount / 60, 1, 8) * clamp(span / 60, 0.6, 2.5));
      for (let i = 0; i < n; i++) {
        const x = rr(e.x0, e.x1);
        const y = k.terrain ? k.terrain.surfaceY(x, 0) : 600;
        const j = k.p.spawn(P_DUST, x, y + rr(-6, 6), rr(-10, 10), rr(10, 40), rr(0.8, 1.4), rr(14, 26), k.dust[i & 3]);
        if (j >= 0) { k.p.s1[j] = k.p.s0[j] * 2; k.p.alpha[j] = 0.35; k.p.layer[j] = LAYER_BACK; k.p.grav[j] = 0.04; }
      }
      break;
    }

    default:
      weaponEvent(k, e, state, (x, y, sc) => { if (ctx.finalShot >= 0) consumeFinalShot(ctx, x, y, sc); });
      break;
  }
}

function teleportColumn(k: Kit, x: number, y: number, color: string): void {
  teleportBeam(k, x, y, color);
  const c = k.fx.add(E_COLUMN, x, y, 0.5);
  c.r = 34; c.r2 = 180; c.spr = k.glowSpr(color, 0.7); c.a = 0.9;
  k.light(x, y - 20, 150, color, 1, 0.5);
}

const inWorld = (x: number, y: number): boolean => x >= 0 && x <= WORLD_W && y >= 0 && y <= WORLD_H;

/**
 * The game's final shot lands: slow motion with the camera pushed in on the impact, a quick flash and a
 * big ring. The flash and light are short and modest (slow motion stretches them ~3x) so the impact and
 * the target stay readable. Camera/time hooks are skipped under reduced motion (the world-space accents
 * still play).
 */
function finalShotCinematic(k: Kit, x: number, y: number, s: number): void {
  k.flash(x, y, 120 * s, k.glowSpr('#fff4dc', 0.7), 0.16, 0.75);
  k.ring(x, y, 20, 260 * s, k.ringSpr('#ffe7b0'), 0.6, 0.75);
  const r = k.fx.add(E_STROKE_RING, x, y, 0.75);
  r.r = 16; r.r2 = 220 * s; r.color = '#ffffff'; r.w = 4; r.a = 0.85;
  k.stars(x, y - 10, k.n(18, 8), 260, k.starSpr('#ffe9a8'), 1.4, 14);
  k.light(x, y, 420 * s, '#fff0d0', 1.2, 0.6);
  k.shockwave(x, y, 1);
  k.chroma(0.35);
  if (!k.reducedMotion) {
    k.hooks.slowMo(0.3, 1.4);
    k.hooks.focus(x, y, 1.35, 1.6);
    k.hooks.flash('#fff2dc', 0.4);
    k.hooks.shake(0.5);
  }
}

/**
 * The final shot left the world without landing anything: a reduced cue at the nearest edge point
 * (a soft flash and a ring where it vanished) so the last shot still gets its moment. No camera push.
 */
function finalShotEdge(k: Kit, x: number, y: number): void {
  const m = 36;
  const cx = clamp(x, m, WORLD_W - m), cy = clamp(y, m, WORLD_H - m);
  k.flash(cx, cy, 80, k.glowSpr('#fff4dc', 0.6), 0.25, 0.7);
  const r = k.fx.add(E_STROKE_RING, cx, cy, 0.6);
  r.r = 8; r.r2 = 110; r.color = '#ffe7b0'; r.w = 3; r.a = 0.85;
  k.stars(cx, cy, k.n(10, 5), 180, k.starSpr('#ffe9a8'), 1, 11);
  k.light(cx, cy, 220, '#fff0d0', 0.8, 0.4);
  k.chroma(0.2);
  if (!k.reducedMotion) {
    k.hooks.slowMo(0.5, 0.5);
    k.hooks.flash('#fff2dc', 0.22);
  }
}
