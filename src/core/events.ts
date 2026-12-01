/**
 * Simulation → presentation events. The sim emits these synchronously during update();
 * FX, audio, camera and UI subscribe. Events are facts about what happened; presentation
 * layers decide how to show them. Coordinates are world units.
 */
import type { BiomeId } from './biomes.ts';
import type { ExplosionKind, WeaponId } from './weapons.ts';
import type { GravityBodyKind, MatchConfig, PlayerIndex, SkillKind } from './types.ts';

/** What dealt a damage instance. */
export type DamageSource = WeaponId | 'fall';

/*
 * Score mode: tanks have no health and cannot be destroyed. Every point of damage a tank takes is
 * scored by its opponent (self-hits and falls feed the rival); shields absorb damage so it scores nothing.
 * A game is a single round: it ends when both players have fired every weapon (matchOver).
 */
export type GameEvent =
  | { type: 'matchStart'; config: MatchConfig }
  /** The game's battlefield is ready (emitted once per game; round is always 1). */
  | { type: 'roundStart'; round: number; biome: BiomeId; seed: number }
  /** A tank touched down after falling (intro drop, collapse, teleport). */
  | { type: 'tankLanded'; player: PlayerIndex; x: number; y: number; fallDistance: number; damage: number; intro: boolean }
  /** shotsLeft = remaining ammo per player at the start of this turn. */
  | { type: 'turnStart'; player: PlayerIndex; turn: number; wind: number; previousWind: number; shotsLeft: [number, number] }
  /** A player with no ammo left is skipped (only possible when crates gave the rival extra shots). */
  | { type: 'turnSkip'; player: PlayerIndex }
  | { type: 'weaponSelect'; player: PlayerIndex; weapon: WeaponId }
  /** Driving started or stopped. */
  | { type: 'drive'; player: PlayerIndex; moving: boolean }
  /** A weapon was fired from the muzzle at (x, y). */
  | { type: 'fire'; player: PlayerIndex; weapon: WeaponId; x: number; y: number; angle: number; power: number }
  /** The very last shot of the game was just fired (emitted right after its 'fire'). */
  | { type: 'lastShot'; player: PlayerIndex; weapon: WeaponId }
  /** An instant utility (aegis) was used. */
  | { type: 'utility'; player: PlayerIndex; weapon: WeaponId; x: number; y: number; amount: number }
  /** A projectile split into fragments (trident, starfall, fireworks stars). */
  | { type: 'split'; weapon: WeaponId; x: number; y: number; count: number }
  /** A projectile bounced or ricocheted. */
  | { type: 'bounce'; weapon: WeaponId; x: number; y: number; speed: number }
  /** Burrower started/finished drilling. */
  | { type: 'drill'; phase: 'start' | 'end'; x: number; y: number }
  /** Seeker acquired its target. */
  | { type: 'lockOn'; x: number; y: number; target: PlayerIndex }
  /** Any blast. primary=false for small secondary blasts (bounces, fragments, eruptions, stars). */
  | { type: 'explosion'; weapon: WeaponId; kind: ExplosionKind; x: number; y: number; radius: number; owner: PlayerIndex; primary: boolean }
  /** Gravity Well: a projectile struck a celestial body and was absorbed (no crater, no damage). */
  | { type: 'bodyImpact'; bodyId: number; kind: GravityBodyKind; x: number; y: number; weapon: WeaponId; owner: PlayerIndex }
  /** Gravity Well: a projectile's heading turned ≥ SLINGSHOT_MIN_TURN on one pass within SLINGSHOT_RANGE × a body's radius (once per projectile per body; x/y = where it qualified). */
  | { type: 'slingshot'; bodyId: number; x: number; y: number; speed: number }
  /** Earth was added (earthmaker, cooled lava uses radius ≤ 4). */
  | { type: 'mound'; x: number; y: number; radius: number }
  /**
   * A tank took damage. amount = damage after shields = points awarded to scorer (always the target's
   * opponent); absorbed = shield points used (scores nothing); scoreAfter = scorer's new total;
   * by = player whose shot caused it (null for falls with no clear cause); x/y = target tank centre.
   * burn = true for the ticks of a tank on fire (BURN_DAMAGE every BURN_TICK until the fire goes out).
   */
  | { type: 'damage'; target: PlayerIndex; amount: number; absorbed: number; x: number; y: number; weapon: DamageSource; direct: boolean; by: PlayerIndex | null; scorer: PlayerIndex; scoreAfter: number; burn?: boolean }
  /**
   * Emitted right after each 'damage' instance the current shot deals to the shooter's rival (never falls)
   * while the shot's skill bonus > 0: bonus = summed multiplier (capped at SKILL_BONUS_CAP), points =
   * round(amount × bonus) added to the player's score; kinds in display order with 'slingshot' repeated
   * once per distinct body (max SLINGSHOT_MAX); x/y = the damaged tank's centre.
   */
  | { type: 'skillShot'; player: PlayerIndex; kinds: SkillKind[]; bonus: number; points: number; x: number; y: number }
  /**
   * At most once per shot, when it has settled, and only if nothing of the shot damaged the rival: its
   * closest damaging blast (any, primary or not) whose edge stopped 0 < distance ≤ NEAR_MISS_DISTANCE short
   * of the rival's hull. player = the shooter, x/y = that blast's centre, distance = the gap to the hull.
   */
  | { type: 'nearMiss'; player: PlayerIndex; x: number; y: number; distance: number }
  | { type: 'shieldUp'; target: PlayerIndex; amount: number }
  | { type: 'shieldBreak'; target: PlayerIndex; x: number; y: number }
  /** A tesla arc from (x1,y1) to (x2,y2); target is the struck tank or null for cosmetic ground arcs. */
  | { type: 'lightning'; x1: number; y1: number; x2: number; y2: number; target: PlayerIndex | null }
  | { type: 'singularity'; phase: 'open' | 'collapse'; x: number; y: number; radius: number }
  /** Sunbeam: 'mark' when the beacon plants, 'fire' when the beam starts, 'end' when it stops. y = ground at x. */
  | { type: 'beam'; phase: 'mark' | 'fire' | 'end'; x: number; y: number; halfWidth: number }
  | { type: 'lava'; phase: 'spawn' | 'cool'; x: number; y: number }
  /** A faultline eruption at step index (1-based) along the wave. */
  | { type: 'quake'; x: number; y: number; step: number }
  /** Acid Flask: 'splash' on impact, 'drip' when a drip starts or lands somewhere new, 'dry' when the acid is spent. */
  | { type: 'acid'; phase: 'splash' | 'drip' | 'dry'; x: number; y: number }
  /**
   * Meteor Rain: 'mark' when the beacon plants (x, y = the mark, count = meteors to come), 'spawn' as each
   * meteor appears (x, y = its spawn point, count = meteors left). Meteor impacts are 'explosion' events of kind 'meteor'.
   */
  | { type: 'meteor'; phase: 'mark' | 'spawn'; x: number; y: number; count: number }
  /** Domino: a link of the chain detonating (step 0 = the impact blast); last = the chain's final link. */
  | { type: 'chain'; step: number; x: number; y: number; last: boolean }
  /** Caldera: 'rise' when the cone forms, 'burst' per lava bomb launched (x, y = the vent), 'end' when it goes quiet. */
  | { type: 'eruption'; phase: 'rise' | 'burst' | 'end'; x: number; y: number }
  /** Sinkhole: 'open' as the ground starts to give way, 'end' when the funnel is complete (radius = its radius at the surface). */
  | { type: 'sinkhole'; phase: 'open' | 'end'; x: number; y: number; radius: number }
  /** Rampart: 'rise' as the wall starts growing from its base (x, y), 'done' when complete. */
  | { type: 'wall'; phase: 'rise' | 'done'; x: number; y: number; width: number; height: number }
  | { type: 'teleport'; player: PlayerIndex; fromX: number; fromY: number; toX: number; toY: number }
  /** A projectile ended without effect (blink beacon off-world, beacon hit a tank). */
  | { type: 'fizzle'; weapon: WeaponId; x: number; y: number }
  /** A crate grants +amount ammo of weapon (a bonus shot). */
  | { type: 'crate'; phase: 'spawn' | 'land' | 'collect'; id: number; x: number; y: number; weapon: WeaponId; amount: number; by: PlayerIndex | null }
  /** Collapsing terrain; emitted at most ~8 times per second while dirt is falling. amount = pixels moved. */
  | { type: 'dirtFall'; x0: number; x1: number; amount: number }
  | { type: 'outOfBounds'; weapon: WeaponId; x: number; y: number }
  | { type: 'turnEnd'; player: PlayerIndex }
  /** The game is over: every weapon has been fired. winner = higher score (null = draw). */
  | { type: 'matchOver'; winner: PlayerIndex | null; scores: [number, number] };

export type GameEventType = GameEvent['type'];
export type GameEventOf<T extends GameEventType> = Extract<GameEvent, { type: T }>;
export type GameEventHandler = (event: GameEvent) => void;

export class EventBus {
  private handlers: GameEventHandler[] = [];

  /** Subscribe to all events; returns an unsubscribe function. */
  on(handler: GameEventHandler): () => void {
    this.handlers.push(handler);
    return () => {
      const i = this.handlers.indexOf(handler);
      if (i >= 0) this.handlers.splice(i, 1);
    };
  }

  /** Dispatch synchronously. A throwing handler is logged and never breaks the simulation. */
  emit(event: GameEvent): void {
    for (const handler of this.handlers.slice()) {
      try {
        handler(event);
      } catch (error) {
        console.error('[events] handler failed for', event.type, error);
      }
    }
  }

  clear(): void {
    this.handlers.length = 0;
  }
}
