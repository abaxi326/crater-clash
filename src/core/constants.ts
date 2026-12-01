/**
 * Global tuning constants. World units equal terrain pixels; y grows downward.
 * Angles in game state are degrees (0 = right, 90 = straight up, 180 = left).
 */

// --- World ------------------------------------------------------------------
export const WORLD_W = 1920;
export const WORLD_H = 1080;
/** Bottom rows that can never be destroyed (keeps tanks inside the world). */
export const BEDROCK_ROWS = 26;
/** Terrain pixels with alpha at or above this value are solid ground. */
export const SOLID_ALPHA = 128;

// --- Ballistics --------------------------------------------------------------
/** Base gravity in px/s² (multiplied by the biome's gravityScale). */
export const GRAVITY = 520;
/** Horizontal acceleration in px/s² per unit of wind. */
export const WIND_ACCEL = 7.5;
/** Wind ranges over [-MAX_WIND, MAX_WIND]; positive blows to the right. */
export const MAX_WIND = 10;
/** Muzzle speed at power 0 and power 100 (px/s). */
export const MIN_MUZZLE_SPEED = 170;
export const MAX_MUZZLE_SPEED = 1120;
/** Largest physics substep in seconds; update(dt) is split into steps no longer than this. */
export const MAX_SUBSTEP = 1 / 240;
/** Projectiles older than this are removed (safety net). */
export const PROJECTILE_MAX_AGE = 14;
/** Projectiles further than this beyond the left/right/bottom world edge are removed. The sky is unbounded. */
export const OUT_OF_BOUNDS_MARGIN = 220;

// --- Tanks ---------------------------------------------------------------------
/**
 * Uniform tank size multiplier. The tank art is authored in base units (the BASE_* values below,
 * ≈ 56 × 30) and drawn under ctx.scale(TANK_SCALE); all sim dimensions are base × TANK_SCALE.
 */
export const TANK_SCALE = 1.3;
export const BASE_TANK_HALF_WIDTH = 28;
export const BASE_TANK_HULL_HEIGHT = 22;
export const BASE_TURRET_PIVOT_HEIGHT = 21;
export const BASE_BARREL_LENGTH = 34;
export const BASE_TANK_CENTER_HEIGHT = 12;
export const BASE_TANK_HIT_RADIUS = 21;

export const TANK_HALF_WIDTH = BASE_TANK_HALF_WIDTH * TANK_SCALE;
export const TANK_HULL_HEIGHT = BASE_TANK_HULL_HEIGHT * TANK_SCALE;
/** Turret pivot height above the ground contact point, in hull space. */
export const TURRET_PIVOT_HEIGHT = BASE_TURRET_PIVOT_HEIGHT * TANK_SCALE;
export const BARREL_LENGTH = BASE_BARREL_LENGTH * TANK_SCALE;
/** Tank "centre" (used for direct hits and blast distance) height above the contact point. */
export const TANK_CENTER_HEIGHT = BASE_TANK_CENTER_HEIGHT * TANK_SCALE;
/** Radius of the direct-hit circle around tankCenter(). */
export const TANK_HIT_RADIUS = BASE_TANK_HIT_RADIUS * TANK_SCALE;
/** Damage taken at which a tank looks fully battered (cosmetic wear only; tanks cannot be destroyed). */
export const WEAR_FULL_DAMAGE = 300;
/** Drive distance available per game (world units). */
export const FUEL_PER_GAME = 600;
export const DRIVE_SPEED = 72;
/** Steepest slope (dy/dx) a tank can drive up. */
export const MAX_CLIMB_SLOPE = 1.15;
export const FALL_DAMAGE_THRESHOLD = 36;
export const FALL_DAMAGE_PER_PX = 0.22;
export const FALL_DAMAGE_MAX = 30;

// --- Burning (Magma Bloom, Caldera) ---------------------------------------------------------
/*
 * A tank on fire keeps scoring for its opponent until the fire goes out: BURN_DAMAGE points every
 * BURN_TICK seconds (tank.burn = seconds of fire left). Lava touching the hull keeps the fire lit; once
 * the tank is out of the lava it burns on for BURN_AFTER_LAVA s. A fire blast (explosion kind 'fire')
 * that reaches a tank sets it alight for BURN_FROM_BLAST s. Fire never stacks: more lava or another blast
 * only keeps the same fire going, so a pool of droplets burns no faster than a single one.
 */
export const BURN_TICK = 0.2;
export const BURN_DAMAGE = 1;
export const BURN_AFTER_LAVA = 1.2;
export const BURN_FROM_BLAST = 1.6;

/** Points a fire scores if it burns for `seconds` (the planner's estimate; ticks land every BURN_TICK). */
export function burnPoints(seconds: number): number {
  return Math.floor(Math.max(0, seconds) / BURN_TICK + 1e-6) * BURN_DAMAGE;
}
export const ANGLE_MIN = 0;
export const ANGLE_MAX = 180;
export const POWER_MIN = 0;
export const POWER_MAX = 100;
/** Tanks can never be driven or pushed closer than this to the world's side edges. */
export const EDGE_PADDING = Math.ceil(TANK_HALF_WIDTH + 10);

// --- Pacing (seconds) ----------------------------------------------------------
export const INTRO_TIME = 2.2;
export const SETTLE_MIN_TIME = 0.55;
export const TURN_END_TIME = 0.45;
/**
 * Simulation seconds after the last shot of the game has settled before matchOver. The final-shot
 * slow-mo already stretches the settle phase in real time, so this is only a short beat after it.
 */
export const GAME_OVER_DELAY = 0.7;
/** Attract (menu demo) mode automatically starts a new game this long after a game ends. */
export const ATTRACT_NEXT_GAME_DELAY = 4;

// --- Gravity Well mode -----------------------------------------------------------
/** Gravity softening length as a fraction of a body's radius (keeps the pull finite near the centre). */
export const GRAVITY_SOFTENING = 0.6;
/** Cap on the total pull from celestial bodies (px/s^2). */
export const MAX_BODY_ACCEL = 9000;
/** Projectiles may loop around planets; they are removed after this long (seconds) in Gravity Well games. */
export const PROJECTILE_MAX_AGE_GRAVITY = 20;
/** Slingshot zone: within this multiple of a body's radius the flight's turn is measured. */
export const SLINGSHOT_RANGE = 2.2;
/** A slingshot must turn the shot's heading at least this much (radians, 25 degrees) on one pass through SLINGSHOT_RANGE. */
export const SLINGSHOT_MIN_TURN = 0.436;
/** The 'short' aim guide is longer in Gravity Well games so the first bend is visible (world units). */
export const GRAVITY_AIM_GUIDE_SHORT = 420;

// --- Skill shots (both modes; bonus points = rival points x summed bonus, capped) ----------
/** Per distinct celestial body the shot slingshotted round (SLINGSHOT_MIN_TURN), up to SLINGSHOT_MAX bodies. */
export const SLINGSHOT_BONUS = 0.4;
export const SLINGSHOT_MAX = 3;
/** Heading change on one pass within ORBIT_RANGE x a body's radius that counts as an orbit (radians, 60 degrees). */
export const ORBIT_RANGE = 3;
export const ORBIT_ANGLE = 1.047;
export const ORBIT_BONUS = 0.6;
/** Closest approach to a black hole (x its radius) that earns the bonus without being swallowed. */
export const EVENT_HORIZON_RANGE = 1.7;
export const EVENT_HORIZON_BONUS = 0.4;
/** Flight path length (world units) for a long shot. */
export const LONG_SHOT_DISTANCE = 2600;
export const LONG_SHOT_BONUS = 0.2;
/** Scoring after a bank: a Skipstone/Ricochet shot's BANK_MIN_BOUNCES-th skip or rebound, or one off a slope, wall or overhang. */
export const BANK_SHOT_BONUS = 0.2;
/**
 * Bank shot (DESIGN §4): a Skipstone/Ricochet shot earns it from its BANK_MIN_BOUNCES-th (third) skip or
 * rebound, or from one off a surface whose normal points up less than these (normal.y > -value: a slope,
 * wall or overhang). Skipping along flat ground is just how the weapon works.
 */
export const BANK_MIN_BOUNCES = 3;
export const SKIP_BANK_NORMAL_Y = 0.9;
export const RICOCHET_BANK_NORMAL_Y = 0.6;
export const SKILL_BONUS_CAP = 1.5;
/** A blast that misses the rival by at most this much (hull distance) is a near miss. */
export const NEAR_MISS_DISTANCE = 70;
/** Gravity Well caps the aim guide at this length whatever the setting, so curved paths stay a skill. */
export const GRAVITY_AIM_GUIDE_MAX = 420;

// --- Crates --------------------------------------------------------------------
/** Chance of a supply drop at each turnEnd (subject to the caps below). */
export const CRATE_CHANCE_PER_TURN = 0.15;
/** Crates on the battlefield at once. */
export const MAX_CRATES = 2;
/** Supply drops per game, so the game length stays close to the full arsenal (34 turns). */
export const CRATES_PER_GAME = 4;
/** No new supply drops once this few shots remain in the game (keeps the finale clean). */
export const CRATE_CUTOFF_SHOTS = 6;
export const CRATE_FALL_SPEED = 62;
export const CRATE_SIZE = 22;

/** Muzzle speed for a power value in [0, 100]. */
export function powerToSpeed(power: number): number {
  return MIN_MUZZLE_SPEED + (MAX_MUZZLE_SPEED - MIN_MUZZLE_SPEED) * (power / 100);
}
