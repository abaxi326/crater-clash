/**
 * Skill shots and near misses.
 *
 * All 'skillShot' events of one shot (fragments, hazard pulses) form ONE growing callout per player:
 * a gold banner naming every kind (SLINGSHOT ×2 · ORBIT · EVENT HORIZON · LONG SHOT · BANK SHOT) over
 * "+N BONUS" in the scorer's colour, counting up. The first event fires a golden starburst at the
 * impact, a short slow-mo and a camera focus (none under reduced motion); later events merge into the
 * live callout (union of kinds, points count up, a re-pulse and a smaller starburst).
 * 'nearMiss' shows a soft "SO CLOSE" beside the rival with a small glint.
 *
 * Callouts animate in real time (view.time) so slow-mo never makes them sluggish; the starburst lives
 * in sim time so it plays in slow motion.
 */
import type { GameEvent } from '../../core/events.ts';
import type { GameState, SkillKind } from '../../core/types.ts';
import { TEAMS } from '../../core/teams.ts';
import { clamp } from '../../core/math.ts';
import { tankCenter } from '../../core/geometry.ts';
import {
  BANK_SHOT_BONUS, EVENT_HORIZON_BONUS, LONG_SHOT_BONUS, ORBIT_BONUS, SKILL_BONUS_CAP, SLINGSHOT_BONUS, SLINGSHOT_MAX,
  TANK_HIT_RADIUS, WORLD_W,
} from '../../core/constants.ts';
import { sprite } from '../sprites.ts';
import { E_RAYS, E_STROKE_RING, E_TEXT } from './effects.ts';
import type { Kit } from './kit.ts';
import { tankTop, TXT } from './popups.ts';
import { part, renderText, type TextBitmap } from './text.ts';
import { platePath, renderBanner, type BannerBitmap } from './skillArt.ts';
import type { TextLayout } from './layout.ts';

type SkillShot = Extract<GameEvent, { type: 'skillShot' }>;
type NearMiss = Extract<GameEvent, { type: 'nearMiss' }>;

const ORDER: readonly SkillKind[] = ['slingshot', 'orbit', 'eventHorizon', 'longShot', 'bankShot'];
const LABEL: Record<SkillKind, string> = {
  slingshot: 'SLINGSHOT', orbit: 'ORBIT', eventHorizon: 'EVENT HORIZON', longShot: 'LONG SHOT', bankShot: 'BANK SHOT',
};
const OTHER_BONUS: Record<SkillKind, number> = {
  slingshot: 0, orbit: ORBIT_BONUS, eventHorizon: EVENT_HORIZON_BONUS, longShot: LONG_SHOT_BONUS, bankShot: BANK_SHOT_BONUS,
};
const GOLD = '#ffc93a';
/** Real seconds a callout holds after its latest update, and its fade-out. */
const HOLD = 2.4;
const FADE = 0.45;
/** Count-up: seconds to reach the new total. */
const COUNT_T = 0.6;
/** Spring amplitude of the slam-in (1.7×) and of a merged update's re-pulse. */
const PULSE_FIRST = 0.7;
const PULSE_MERGE = 0.22;

/** How many distinct bodies were slingshotted: duplicates in kinds, else derived from the bonus. */
export function slingCount(kinds: readonly SkillKind[], bonus: number): number {
  let dup = 0;
  for (const k of kinds) if (k === 'slingshot') dup++;
  if (dup === 0) return 0;
  if (dup > 1) return Math.min(SLINGSHOT_MAX, dup);
  let others = 0;
  for (const k of kinds) others += OTHER_BONUS[k];
  const derived = Math.round((Math.min(bonus, SKILL_BONUS_CAP) - others) / SLINGSHOT_BONUS);
  return clamp(derived, 1, SLINGSHOT_MAX);
}

class Callout {
  live = false;
  player = 0;
  kinds = new Set<SkillKind>();
  slings = 0;
  points = 0;
  shown = 0;
  /** Count-up speed (points per real second). */
  rate = 0;
  x = 0; y = 0;
  lift = 0;
  /** Sideways offset from the layout when there is no room above (world units). */
  shift = 0;
  /** Real times: start (-1 = not drawn yet), last pulse, end of hold. */
  t0 = -1; pulse = -1; endAt = 0;
  fresh = true;
  banner: BannerBitmap | null = null;
  pts: TextBitmap | null = null;
  ptsN = -1;
}

export class SkillCallouts {
  private readonly c = [new Callout(), new Callout()];
  private realNow = 0;
  private glowSpr = 0;

  clear(): void {
    for (const c of this.c) c.live = false;
  }

  /** New turn: live callouts fade out quickly. */
  fadeAll(): void {
    for (const c of this.c) if (c.live) c.endAt = Math.min(c.endAt, this.realNow);
  }

  skillShot(k: Kit, e: SkillShot, _state: GameState, cinematicBusy: boolean): void {
    const c = this.c[e.player];
    const first = !c.live || this.realNow > c.endAt + FADE * 0.5;
    if (first) {
      c.live = true; c.player = e.player; c.kinds.clear(); c.slings = 0; c.points = 0; c.shown = 0;
      c.x = e.x; c.y = e.y - 120; c.lift = 0; c.shift = 0; c.t0 = -1; c.fresh = true; c.ptsN = -1;
    }
    for (const kd of e.kinds) c.kinds.add(kd);
    c.slings = Math.max(c.slings, slingCount(e.kinds, e.bonus));
    c.points += Math.max(0, e.points);
    if (k.reducedMotion) c.shown = c.points;
    c.rate = Math.max(12, (c.points - c.shown) / COUNT_T);
    c.pulse = c.t0 < 0 ? -1 : this.realNow;
    c.endAt = first ? this.realNow + HOLD + 0.4 : Math.max(c.endAt, this.realNow + HOLD);
    c.banner = renderBanner(this.lines(c), 21 * TXT);
    // The points line exists from the start so the first layout pass reserves its real height.
    this.points(c);
    this.starburst(k, e.x, e.y, first ? 1 : 0.6);
    if (first && !k.reducedMotion && !cinematicBusy) {
      k.hooks.slowMo(0.35, 0.8);
      k.hooks.focus(e.x, e.y - 50, 1.22, 1.3);
    }
    if (first) k.flashScreen('#ffe39a', 0.16);
  }

  /** (Re)renders the "+N BONUS" line when the shown count changed. */
  private points(c: Callout): void {
    const n = Math.round(c.shown);
    if (n === c.ptsN && c.pts) return;
    const team = TEAMS[c.player];
    c.pts = renderText([[part(`+${n}`, 30 * TXT, team.primary, 900, false, team.glow), part('BONUS', 17 * TXT, team.light, 900)]]);
    c.ptsN = n;
  }

  private lines(c: Callout): string[] {
    const names: string[] = [];
    for (const kd of ORDER) {
      if (!c.kinds.has(kd)) continue;
      names.push(kd === 'slingshot' && c.slings > 1 ? `${LABEL[kd]} ×${c.slings}` : LABEL[kd]);
    }
    if (names.length <= 2) return [names.join('  •  ')];
    const h = Math.ceil(names.length / 2);
    return [names.slice(0, h).join('  •  '), names.slice(h).join('  •  ')];
  }

  /** Golden starburst at the impact: spinning rays, a ring and a shower of gold stars. */
  private starburst(k: Kit, x: number, y: number, s: number): void {
    const rays = k.fx.add(E_RAYS, x, y, 0.95 * (0.7 + 0.3 * s));
    rays.n = 14; rays.r = 12; rays.r2 = 170 * s; rays.w = 7 * s; rays.color = '#ffd257'; rays.a = 0.95;
    rays.rot = Math.random() * Math.PI; rays.vrot = k.reducedMotion ? 0 : 0.7;
    rays.spr = k.glowSpr('#fff1b8', 0.6);
    const ring = k.fx.add(E_STROKE_RING, x, y, 0.6);
    ring.r = 14; ring.r2 = 120 * s; ring.color = GOLD; ring.w = 5 * s; ring.a = 0.9;
    k.stars(x, y, 22 * s, 380 * s, k.starSpr('#ffe07a'), 1.1, 11);
    k.sparks(x, y, 16 * s, 200, 560, k.sparkSpr('#ffd36a'), 0.6, 3, -Math.PI / 2, Math.PI);
    k.light(x, y, 260 * s, '#ffcf5a', 1.4 * s, 0.6);
  }

  nearMiss(k: Kit, e: NearMiss, state: GameState): void {
    const rival = state.tanks[1 - e.player];
    if (!rival) return;
    const c = tankCenter(rival);
    const top = tankTop(rival);
    let dx = c.x - e.x, dy = c.y - e.y;
    const d = Math.hypot(dx, dy) || 1;
    dx /= d; dy /= d;
    // Glint on the rival's hull, on the side the blast came from.
    const gx = c.x - dx * TANK_HIT_RADIUS, gy = c.y - dy * TANK_HIT_RADIUS;
    k.flash(gx, gy, 38, k.starSpr('#f2f6ff'), 0.75, 0.95);
    k.flash(gx, gy, 20, k.glowSpr('#cfe0ff', 0.6), 0.3, 0.7);
    k.stars(gx, gy, 5, 90, k.starSpr('#e6eeff'), 0.6, 6);
    // Soft label above the rival, nudged toward the blast side.
    const bmp = renderText([[part('SO CLOSE', 17 * TXT, '#e3ebff', 800, false, '#8fa6ff')]]);
    const fx = k.fx.add(E_TEXT, top.x + clamp(e.x - top.x, -70, 70) * 0.5, top.y - 6, 1.6);
    fx.canvas = bmp.canvas; fx.w = bmp.w; fx.h = bmp.h;
    fx.r = 0.9; fx.r2 = 26; fx.delay = 0.3; fx.normal = true; fx.a = 0.88; fx.fade = 0.5;
  }

  /** Registers live callouts with the floating-text layout (before it solves). */
  layout(lay: TextLayout, time: number, reducedMotion: boolean): void {
    this.realNow = time;
    for (const c of this.c) {
      if (!c.live || !c.banner) continue;
      const b = c.banner;
      const H = this.height(c);
      const inkH = c.pts ? c.pts.h - 22 : 40;
      // While a slam or re-pulse is live, reserve the size it can still reach (drawOne: the banner scales
      // by s around its centre, the points by 1 + (s − 1)·0.6), so nothing below is overlapped meanwhile.
      // A callout not drawn yet will slam in fully; the bound e^(−6.5t) is monotone so it settles smoothly.
      let g = 0;
      if (!reducedMotion) {
        const first = c.t0 < 0 || c.pulse < 0 || c.pulse === c.t0;
        const since = c.t0 < 0 || c.pulse < 0 ? 0 : Math.max(0, time - c.pulse);
        g = (first ? PULSE_FIRST : PULSE_MERGE) * Math.exp(-6.5 * since);
      }
      const hw = Math.max(b.pw, c.pts ? c.pts.w - 20 : 0) / 2;
      // Ink trim: the nominal boxes carry a little air; keep the outline and glow stroke inside the box.
      lay.add(c, this.cx(c), c.y, hw, H / 2 - 4, c.fresh, 2, true, (b.ph / 2) * g, (inkH / 2) * g * 0.6);
    }
  }

  private height(c: Callout): number {
    return (c.banner ? c.banner.ph + 6 : 0) + (c.pts ? c.pts.h - 22 : 40);
  }

  private cx(c: Callout): number {
    const hw = (c.banner ? c.banner.w : 200) / 2;
    return clamp(c.x, hw + 6, WORLD_W - hw - 6);
  }

  /** Draws live callouts (normal blend, after every floating text). time = real seconds. */
  draw(ctx: CanvasRenderingContext2D, k: Kit, time: number, dt: number): void {
    this.realNow = time;
    for (const c of this.c) {
      if (!c.live || !c.banner) continue;
      if (c.t0 < 0) { c.t0 = time; c.endAt = time + HOLD + 0.4; }
      if (c.pulse < 0) c.pulse = c.t0;
      c.fresh = false;
      if (time > c.endAt + FADE) { c.live = false; continue; }
      // Count up.
      if (c.shown < c.points) c.shown = Math.min(c.points, c.shown + c.rate * dt);
      this.points(c);
      this.drawOne(ctx, k, c, time);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  private drawOne(ctx: CanvasRenderingContext2D, k: Kit, c: Callout, time: number): void {
    const b = c.banner!, p = c.pts!;
    const age = time - c.t0;
    const sincePulse = time - c.pulse;
    const rm = k.reducedMotion;
    const out = clamp((c.endAt + FADE - time) / FADE, 0, 1);
    const alpha = clamp(age / (rm ? 0.25 : 0.08), 0, 1) * out;
    if (alpha <= 0.01) return;
    // Slam in (1.7× → 1 with a spring); merged updates re-pulse.
    let s = 1;
    if (!rm) {
      const amp = c.pulse === c.t0 ? PULSE_FIRST : PULSE_MERGE;
      const kk = Math.max(0, sincePulse);
      s = 1 + amp * Math.exp(-6.5 * kk) * Math.cos(kk * 15);
    }
    const rise = rm ? 0 : (1 - out) * 18;
    const cx = this.cx(c) + c.shift, cy = c.y - c.lift - rise;
    const H = this.height(c);
    const bannerCy = cy - H / 2 + (b.ph + 6) / 2;
    const ptsCy = cy + H / 2 - (p.h - 22) / 2;
    // Warm glow behind the banner.
    if (!this.glowSpr) this.glowSpr = k.glowSpr('#ffb53a', 0.25);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.55 * alpha * (0.85 + 0.15 * Math.sin(time * 5));
    const gw = b.pw * 1.5 * s;
    ctx.drawImage(sprite(this.glowSpr), cx - gw / 2, bannerCy - gw * 0.3, gw, gw * 0.6);
    // Banner.
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = alpha;
    const bw = b.w * s, bh = b.h * s;
    const bx = cx - bw / 2, by = bannerCy - bh / 2;
    ctx.drawImage(b.canvas, bx, by, bw, bh);
    // Shine sweeping across the plate after each pulse.
    const u = (sincePulse - 0.12) / 0.55;
    if (!rm && u > 0 && u < 1) {
      ctx.save();
      platePath(ctx, b, bx, by, s);
      ctx.clip();
      ctx.globalCompositeOperation = 'lighter';
      const x0 = bx + b.px * s - 60 + (b.pw * s + 120) * u;
      const g = ctx.createLinearGradient(x0 - 40, by, x0 + 40, by + bh * 0.3);
      g.addColorStop(0, 'rgba(255,240,200,0)');
      g.addColorStop(0.5, 'rgba(255,244,214,0.55)');
      g.addColorStop(1, 'rgba(255,240,200,0)');
      ctx.fillStyle = g;
      ctx.globalAlpha = alpha;
      ctx.fillRect(bx, by, bw, bh);
      ctx.restore();
    }
    // Points, popping slightly while counting.
    const counting = c.shown < c.points ? 0.06 * Math.abs(Math.sin(time * 30)) : 0;
    const ps = (rm ? 1 : 1 + (s - 1) * 0.6) + (rm ? 0 : counting);
    const pw = p.w * ps, ph = p.h * ps;
    ctx.globalAlpha = alpha;
    ctx.drawImage(p.canvas, cx - pw / 2, ptsCy - ph / 2, pw, ph);
  }
}
