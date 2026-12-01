/**
 * Score popups: one live popup per damaged tank. Damage that lands while that popup is alive (multi-hit
 * weapons, tick damage, a hit followed by a fall) merges into it: the total counts up, the bitmap is
 * re-rendered and the popup re-pulses, so the player reads a single growing number instead of a stack.
 * A tank on fire scores a tick every BURN_TICK, so its popup stays up ("ON FIRE!") and keeps counting
 * until the fire goes out.
 *
 * Popups appear a beat after the impact (sim time, so slow motion stretches the beat) and sit above the
 * blast that caused them, so the impact frame reads first. A new turn fast-fades every floating text so
 * nothing collides with the incoming player's name tag.
 */
import type { GameEvent } from '../../core/events.ts';
import type { GameState, TankState } from '../../core/types.ts';
import { TEAMS } from '../../core/teams.ts';
import { clamp } from '../../core/math.ts';
import { tankCenter } from '../../core/geometry.ts';
import { TANK_CENTER_HEIGHT, TANK_SCALE as S } from '../../core/constants.ts';
import { E_STROKE_RING, E_TEXT, TEXT_SLAM, textRise, type Effect } from './effects.ts';
import { rand, rr, type Kit } from './kit.ts';
import { part, renderText, type TextPart } from './text.ts';

type DamageEvent = Extract<GameEvent, { type: 'damage' }>;

/** Floating text scale (score popups, DIRECT HIT!, BLOCKED): big enough to read at a glance. */
export const TXT = 1.4;
const SHIELD = '#6ee7ff';
/** Sim seconds between the impact and the popup (lets the blast read first). */
const POP_DELAY = 0.22;
/** Base visible life, and the minimum time a popup stays up after its latest merged hit. */
const POP_LIFE = 1.5;
const POP_HOLD = 1.1;
const POP_RISE = 40;
const POP_RISE_T = 1.2;
const POP_FADE = 0.4;
/** Fast fade applied to every floating text when a new turn starts. */
const TURN_FADE = 0.2;
/** A blast this recent (sim s) and this close to the tank pushes the popup above its fireball. */
const BLAST_WINDOW = 0.15;
/** Highest a popup may sit above the tank's own label point. */
const MAX_LIFT = 200;
/** Keep the risen popup this far below the top of the world. */
const TOP_MARGIN = 8;

class Slot {
  e: Effect | null = null;
  uid = 0;
  amount = 0;
  absorbed = 0;
  direct = false;
  friendly = false;
  /** Fire ticks merged into this popup (the tank is burning: the number keeps counting up). */
  burning = false;
  /** Bottom edge of the popup (world y), kept fixed as the bitmap grows. */
  bottom = 0;
  /** Alternates the tilt of successive pulses. */
  tilt = 1;

  live(): Effect | null {
    const e = this.e;
    return e && e.uid === this.uid && e.type === E_TEXT ? e : null;
  }

  reset(): void {
    this.e = null; this.uid = 0;
    this.amount = 0; this.absorbed = 0; this.direct = false; this.friendly = false; this.burning = false;
  }
}

/** Where floating labels attach to a tank (above the hull and turret). */
export function tankTop(t: TankState): { x: number; y: number } {
  const c = tankCenter(t);
  return { x: c.x, y: c.y - TANK_CENTER_HEIGHT - 30 * S };
}

export class ScorePopups {
  private readonly slots = [new Slot(), new Slot()];
  private blastX = 0;
  private blastY = 0;
  private blastR = 0;
  private blastAt = -1e9;

  /** Remembers the latest blast so the damage it causes can be labelled above it. */
  noteBlast(x: number, y: number, radius: number, now: number): void {
    this.blastX = x; this.blastY = y; this.blastR = radius; this.blastAt = now;
  }

  clear(): void {
    for (const s of this.slots) s.reset();
    this.blastAt = -1e9;
  }

  /** New turn: every floating text fades out quickly and the next hit starts a fresh popup. */
  fadeAll(k: Kit): void {
    for (const e of k.fx.active) {
      if (e.type !== E_TEXT || e.life - e.t <= TURN_FADE) continue;
      e.life = e.t + TURN_FADE;
      e.fade = TURN_FADE;
    }
    for (const s of this.slots) s.reset();
  }

  damage(k: Kit, e: DamageEvent, state: GameState, now: number): void {
    if (e.amount <= 0 && e.absorbed <= 0) return;
    const slot = this.slots[e.target];
    let fx = slot.live();
    if (!fx) slot.reset();
    slot.amount += e.amount;
    slot.absorbed += e.absorbed;
    if (e.amount > 0) {
      if (e.by === e.target) slot.friendly = true;
      else if (e.direct) slot.direct = true;
    }
    if (e.burn) slot.burning = true;
    const team = TEAMS[e.scorer];
    const bmp = renderText(this.lines(slot, team.primary, team.glow));
    const scale = 1 + clamp(slot.amount / 60, 0, 0.45);
    const bottom = this.anchor(state.tanks[e.target], now);
    const fresh = !fx;

    if (!fx) {
      fx = k.fx.add(E_TEXT, bottom.x, 0, POP_LIFE);
      fx.delay = POP_DELAY;
      fx.normal = true;
      fx.r2 = POP_RISE;
      fx.riseT = POP_RISE_T;
      fx.fade = POP_FADE;
      fx.spr = slot.amount > 0 ? TEXT_SLAM : 0;
      fx.rot = (rand() < 0.5 ? -1 : 1) * rr(0.12, 0.22);
      slot.e = fx; slot.uid = fx.uid;
      slot.bottom = bottom.y;
      slot.tilt = fx.rot < 0 ? 1 : -1;
    } else {
      // Merge: stay up a while longer and re-pulse (unless it has not even appeared yet).
      fx.life = Math.max(fx.life, fx.t + POP_HOLD);
      slot.bottom = Math.min(slot.bottom, bottom.y);
      if (fx.delay <= 0 && e.burn) {
        // A fire tick: a small throb as the number counts up (no tilt flip five times a second).
        if (slot.amount > 0) fx.spr = TEXT_SLAM;
        fx.amp = 0.12;
        fx.mark = fx.t;
      } else if (fx.delay <= 0) {
        if (fx.spr !== TEXT_SLAM && slot.amount > 0) { fx.spr = TEXT_SLAM; fx.amp = 0.9; } else fx.amp = 0.45;
        fx.mark = fx.t;
        fx.rot = slot.tilt * rr(0.06, 0.11);
        slot.tilt = -slot.tilt;
      } else if (slot.amount > 0) {
        fx.spr = TEXT_SLAM;
      }
    }
    fx.canvas = bmp.canvas; fx.w = bmp.w; fx.h = bmp.h;
    fx.r = scale;
    // Keep the bottom edge put as the bitmap grows (a BLOCKED line, a bigger number).
    fx.y = Math.max(slot.bottom - bmp.h * scale * 0.5, bmp.h * scale * 0.5 + POP_RISE + TOP_MARGIN);

    if (e.amount > 0 && (fresh || !e.burn)) {
      // A burst of scorer-coloured sparkles around the number sells the points (when it shows). Fire ticks
      // only get one when they open the popup: the counting number is the show from then on.
      const uid = fx.uid, pop = fx, amount = e.amount;
      k.later(Math.max(0, fx.delay), () => {
        if (pop.uid !== uid) return;
        const y = pop.y - textRise(pop) - pop.lift;
        k.stars(pop.x, y, k.n(6 + Math.min(10, amount / 4), 3), 150 + amount * 2, k.starSpr(team.light), 0.7, 9);
        const ring = k.fx.add(E_STROKE_RING, pop.x, y, 0.35);
        ring.r = 10; ring.r2 = 46 + Math.min(40, amount); ring.color = team.glow; ring.w = 3; ring.a = 0.8; ring.normal = true;
      });
    }
  }

  private lines(slot: Slot, color: string, glow: string): TextPart[][] {
    const lines: TextPart[][] = [];
    if (slot.amount > 0) {
      if (slot.friendly) lines.push([part('FRIENDLY FIRE', 14 * TXT, '#ff9a6b', 900)]);
      else if (slot.direct) lines.push([part('DIRECT HIT!', 15 * TXT, '#ffd84a', 900)]);
      // The fire keeps the number climbing: say so, under DIRECT HIT! too.
      if (slot.burning) lines.push([part('ON FIRE!', 15 * TXT, '#ff8a2a', 900)]);
      lines.push([part(`+${slot.amount}`, (slot.amount >= 30 ? 46 : 38) * TXT, color, 900, false, glow)]);
    }
    if (slot.absorbed > 0) lines.push([part(`BLOCKED ${slot.absorbed}`, (slot.amount > 0 ? 16 : 22) * TXT, SHIELD, 900, true)]);
    return lines;
  }

  /** Bottom edge for a popup on tank t: above the tank, and above a fresh blast's fireball on it. */
  private anchor(t: TankState, now: number): { x: number; y: number } {
    const top = tankTop(t);
    let y = top.y + 18 * S;
    if (now - this.blastAt <= BLAST_WINDOW && Math.abs(this.blastX - top.x) < this.blastR + 60) {
      y = Math.min(y, this.blastY - this.blastR * 1.15 - 12);
    }
    y = Math.max(y, top.y - MAX_LIFT);
    return { x: top.x, y };
  }
}
