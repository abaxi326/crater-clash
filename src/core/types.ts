/** Game-state data model. Owned by the simulation, read by everything else. */
import type { BiomeId } from './biomes.ts';
import type { WeaponId } from './weapons.ts';
import type { Terrain } from '../sim/terrain.ts';

export type PlayerIndex = 0 | 1;
export type PlayerKind = 'human' | 'cpu';
export type Difficulty = 'easy' | 'normal' | 'hard';
/**
 * classic: the five planet-surface battlefields. gravity: "Gravity Well" deep-space battlefields where
 * planets, moons, gas giants and black holes floating above the ground bend every shot.
 */
export type GameMode = 'classic' | 'gravity';
/** Classic-mode wind (Settings → Wind). 'off' is the default; Gravity Well never has wind. */
export type WindSetting = 'off' | 'on' | 'strong';
/** Weapons per player: a random deal of 10 or 15 distinct weapons (the same set for both players), or the whole arsenal. */
export type ArsenalSize = 10 | 15 | 'all';
/**
 * Classic terrain layout: the battlefield's large-scale shape. The biome supplies materials, palette and
 * surface detail; names and taglines live in src/core/layouts.ts.
 */
export type TerrainLayout = 'rolling' | 'mesas' | 'canyon' | 'twinSummits' | 'terraces' | 'basin' | 'arches' | 'caverns';

export interface PlayerConfig {
  name: string;
  kind: PlayerKind;
  /** Only meaningful for CPU players. */
  difficulty: Difficulty;
}

export interface MatchConfig {
  players: [PlayerConfig, PlayerConfig];
  /** Battlefield family. Gravity Well games use the space biomes (SPACE_BIOME_IDS) and celestial bodies. */
  mode: GameMode;
  /** Fixed biome, or 'random' (picked from the mode's biome list). */
  biome: BiomeId | 'random';
  /** Parachute supply crates. */
  crates: boolean;
  /** Master seed; every round derives its own terrain seed from it. */
  seed: number;
  /** Menu background demo: CPU vs CPU; when a game ends a new one starts automatically. */
  attract: boolean;
  /** Classic wind (Settings → Wind). Absent = 'off'. Ignored in Gravity Well (no wind in space). */
  wind?: WindSetting;
  /**
   * Weapons per player: dealArsenal(mode, arsenal, seed) deals a random set of 10 or 15 distinct weapons
   * (the same set for both players), or 'all' for the whole mode arsenal. Absent = 'all' (tools and
   * tests); the setup screen and QA URLs default to 15, attract games use 10.
   */
  arsenal?: ArsenalSize;
  /** Classic terrain layout, or 'random' (a seeded pick per game). Absent = 'random'. Ignored in Gravity Well. */
  terrain?: TerrainLayout | 'random';
}

/**
 * Game flow (score mode: one game = one battlefield, no rounds, tanks cannot be destroyed):
 * intro → aiming → flight → settle → turnEnd → aiming (other player) … → matchOver
 * - intro: tanks drop in from the sky and land (INTRO_TIME).
 * - aiming: the active player aims/drives/selects; CPU players think and animate their aim.
 * - flight: projectiles and hazards are active.
 * - settle: waits for collapsing terrain and falling tanks/crates to come to rest (≥ SETTLE_MIN_TIME).
 * - turnEnd: brief pause; may spawn a crate; then the other player's turn (with new wind). A player with
 *   no ammo left is skipped ('turnSkip').
 * - matchOver: both players have fired every weapon and everything has settled (after GAME_OVER_DELAY).
 *   Higher score wins. Attract mode starts a new game after ATTRACT_NEXT_GAME_DELAY instead.
 */
export type GamePhase = 'intro' | 'aiming' | 'flight' | 'settle' | 'turnEnd' | 'matchOver';

/** Trick-shot kinds that earn bonus points (see the skill-shot constants). */
export type SkillKind = 'slingshot' | 'orbit' | 'eventHorizon' | 'longShot' | 'bankShot';

export interface TankStats {
  shots: number;
  hits: number;
  damageDealt: number;
  /** Bonus points earned from skill shots this game. */
  skillPoints: number;
  /** Best single skill shot this game (total points it scored, and its kinds), or null. */
  bestShot: { points: number; kinds: SkillKind[] } | null;
}

export interface TankState {
  index: PlayerIndex;
  /** Ground contact point (bottom centre of the treads), world units. */
  x: number;
  y: number;
  /** Vertical velocity while airborne (px/s, positive = down). */
  vy: number;
  airborne: boolean;
  /** y where the current fall started (for fall damage). */
  fallStartY: number;
  /** Hull rotation in radians following the ground slope; positive = clockwise (right side lower). */
  tilt: number;
  /** Barrel angle in degrees, world-absolute: 0 = right, 90 = up, 180 = left. */
  angle: number;
  /** Shot power 0..100. */
  power: number;
  /** Points scored: total damage the opponent's tank has taken (score mode). */
  score: number;
  /** Total damage this tank has taken (drives cosmetic wear: scorch, smoke, sparks). */
  damageTaken: number;
  /** Shield points absorbed before hp (0 = none). */
  shield: number;
  /**
   * Seconds of fire left on this tank (0 = not burning). While it burns it loses BURN_DAMAGE points to
   * its opponent every BURN_TICK, until the fire goes out (see the burning constants).
   */
  burn: number;
  /** Remaining drive distance this game. */
  fuel: number;
  /** Always true in score mode (tanks cannot be destroyed); kept for renderer compatibility. */
  alive: boolean;
  /** Currently selected weapon. */
  weapon: WeaponId;
  /** Remaining shots per weapon (every weapon starts at 1; crates add bonus shots). */
  ammo: Record<WeaponId, number>;
  // --- Animation drivers written by the sim and read by renderers ---------------
  /** Current drive direction. */
  moveDir: -1 | 0 | 1;
  /** Accumulated signed drive distance, for tread and wheel animation. */
  treadPhase: number;
  /** 1 right after firing, decays to 0. */
  recoil: number;
  /** 1 right after taking damage, decays to 0. */
  hitFlash: number;
  stats: TankStats;
}

export interface ProjectileState {
  id: number;
  weapon: WeaponId;
  owner: PlayerIndex;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Seconds since spawn. */
  age: number;
  /** Behaviour mode, e.g. 'ballistic', 'drill', 'homing', 'star', 'beacon'. */
  mode: string;
  bounces: number;
  /** Produced by a split/burst (fragments, starlets, firework stars). */
  fragment: boolean;
  /** Visual spin angle (radians). */
  rotation: number;
  /** Behaviour scratch values (drilled distance, fuse, hue…). */
  data: Record<string, number>;
}

export type HazardKind = 'lava' | 'tesla' | 'singularity' | 'beam' | 'quake' | 'acid' | 'meteorCall' | 'chain' | 'eruption' | 'sinkhole' | 'wall';

export interface HazardState {
  id: number;
  kind: HazardKind;
  weapon: WeaponId;
  owner: PlayerIndex;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Seconds since spawn. */
  age: number;
  /** Total lifetime in seconds. */
  life: number;
  /** Current effect radius (singularity), beam half-width, lava blob radius, quake front distance… */
  radius: number;
  /** Per-kind scratch (pulses fired, charge state, front positions…). */
  data: Record<string, number>;
}

export type GravityBodyKind = 'planet' | 'gasGiant' | 'moon' | 'blackHole';

/** A celestial body in Gravity Well mode: fixed in place for the whole game, pulls on every projectile. */
export interface GravityBody {
  id: number;
  kind: GravityBodyKind;
  x: number;
  y: number;
  /** Solid radius (black holes: event horizon). Projectiles touching it are absorbed. */
  radius: number;
  /** Gravitational parameter (px^3/s^2); see bodyAccel() in src/core/gravity.ts. */
  mu: number;
  /** Look variation (surface pattern, colours). */
  seed: number;
  /** Gas giants may have rings. */
  ring: boolean;
  /** Ring / accretion-disk tilt in radians. */
  tilt: number;
}

export interface CrateState {
  id: number;
  x: number;
  /** Bottom of the crate. */
  y: number;
  vy: number;
  weapon: WeaponId;
  amount: number;
  landed: boolean;
  /** 1 = canopy fully open; animates to 0 after landing. */
  parachute: number;
  /** Visual swing angle in radians while descending. */
  sway: number;
  age: number;
}

export interface GameState {
  config: MatchConfig;
  phase: GamePhase;
  /** Seconds spent in the current phase. */
  phaseTime: number;
  paused: boolean;
  /** Always 1 (a game is a single round). */
  round: number;
  /** 1-based turn number within the game. */
  turn: number;
  activePlayer: PlayerIndex;
  biome: BiomeId;
  /** Terrain seed for this game. */
  seed: number;
  /** Effective wind in [-MAX_WIND, MAX_WIND] (already biome-scaled); positive blows right. */
  wind: number;
  /** Effective gravity (GRAVITY × biome.gravityScale). */
  gravity: number;
  terrain: Terrain;
  tanks: [TankState, TankState];
  projectiles: ProjectileState[];
  hazards: HazardState[];
  crates: CrateState[];
  /** Celestial bodies (Gravity Well mode); empty in classic games. Fixed for the whole game. */
  bodies: GravityBody[];
  /** This game's dealt weapons in the mode's display order (the whole arsenal when config.arsenal is 'all'). */
  arsenal: WeaponId[];
  /** Terrain layout of this classic game; null in Gravity Well (floating asteroids). */
  layout: TerrainLayout | null;
  /** Winner (higher score) once phase === 'matchOver'; null = draw or undecided. */
  matchWinner: PlayerIndex | null;
  /** True while a CPU player is choosing and animating its shot. */
  cpuThinking: boolean;
  /** Monotonic id source for projectiles, hazards and crates. */
  nextId: number;
}
