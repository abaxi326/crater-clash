/**
 * The simulation (score mode): game/turn flow, tanks, projectiles, hazards, crates and the CPU driver.
 * One game = one battlefield; each player fires every weapon once (crates add bonus shots); every point
 * of damage a tank takes is scored by its opponent; tanks are never destroyed. No rounds (round = 1).
 * Deterministic (seeded Rng only) and DOM-free. Presentation reads `state` and listens to `events`.
 * Gravity Well (config.mode 'gravity'): interspace battlefields (each tank on its own floating asteroid, no
 * floor, no collapse), state.bodies from generateBodies() at game start; every projectile feels their pull
 * × its weapon's gravity weight (bodyPull). Tanks are anchored once landed (never fall, no fall damage,
 * driving stops at rock edges), crates are disabled, the Comet replaces Faultline (arsenalFor), anything
 * leaving the world on any side is removed, and the aim guide is capped at GRAVITY_AIM_GUIDE_MAX.
 * Skill shots (both modes): one skill record per shot (fire → next shot) merged from all its projectiles
 * and fragments; rival damage of the shot earns round(amount × bonus) extra (skillShot); nearMiss once.
 * Fire (both modes): lava touching a tank and fire blasts reaching one set it on fire (tank.burn); a burning
 * tank keeps scoring for its opponent every BURN_TICK until the fire goes out, and the flight phase lasts until
 * every fire is out. The flight timeout puts fires out.
 * Attract mode alternates classic and Gravity Well games.
 * The sim advances in fixed MAX_SUBSTEP steps (accumulator), so flights are frame-rate independent.
 *
 * Events emitted (synchronously inside the call that causes them):
 * - matchStart     newMatch() and every automatic new attract game, right before roundStart.
 * - roundStart     after the game's terrain, tanks and ammo are in place (once per game, round 1;
 *                  tanks hang ~260 px above their pads; phase 'intro').
 * - tankLanded     a falling tank touches ground (intro drop: intro=true, no damage; collapse falls of
 *                  ≥ 3 px with fall damage beyond FALL_DAMAGE_THRESHOLD; blink teleports with distance 0).
 *                  Gravity Well: only the intro drops and blinks (anchored tanks never fall).
 * - turnSkip       when the player due next has no shots left (only after crate bonus shots); the other
 *                  player goes again. Emitted right before that turnStart.
 * - turnStart      after the intro and after every turnEnd pause, with the new wind (per the Wind setting,
 *                  config.wind: absent/'off' = always 0; never any in Gravity Well) and shots left.
 * - weaponSelect   selectWeapon/cycleWeapon (humans) or when a CPU picks its weapon before aiming.
 * - drive          driving starts (moving=true) or stops (released, blocked, out of fuel, firing).
 * - fire           a shot leaves the muzzle (also for instant utilities, at the muzzle point).
 * - lastShot       right after the 'fire' that leaves neither player with shots.
 * - utility        aegis applied (right after 'fire'), followed by 'shieldUp'.
 * - split          trident/starfall at the apex, fireworks when its stars fly out.
 * - bounce         every skipstone skip and ricochet rebound.
 * - drill          burrower starts / stops tunnelling ('end' precedes its explosion).
 * - lockOn         seeker starts homing at the apex.
 * - explosion      every blast, before its damage events (primary=false for bounce pops, fragments,
 *                  starlets, firework stars and faultline eruptions). Earthmaker emits kind 'dirt' (no
 *                  damage); sunbeam emits kind 'beam' when the beam fires.
 * - mound          earthmaker heap raised; cooled lava blobs (radius 3).
 * - bodyImpact     Gravity Well: a projectile touched a celestial body and was absorbed (x/y on its surface).
 * - slingshot      Gravity Well: a projectile's heading turned ≥ SLINGSHOT_MIN_TURN on one pass within
 *                  SLINGSHOT_RANGE × radius of a body (once per body and projectile; fragments inherit).
 * - damage         every damage instance: amount = points scored by the target's opponent (after shields),
 *                  absorbed = shield points used (score nothing), scorer/scoreAfter, x/y = tank centre;
 *                  burn = true for the ticks of a tank on fire (BURN_DAMAGE every BURN_TICK until it goes out).
 * - skillShot      right after a 'damage' the current shot dealt to the shooter's rival while the shot's
 *                  bonus > 0: points = round(amount × bonus) (already added to score and stats.skillPoints;
 *                  damage.scoreAfter excludes it), kinds in display order ('slingshot' once per body).
 * - nearMiss       at most once per shot, when it has settled (right before turnEnd / the game-over
 *                  countdown) and only if nothing of the shot damaged the rival (falls it caused included):
 *                  its closest damaging blast whose edge stopped 0 < gap ≤ NEAR_MISS_DISTANCE short of the
 *                  rival's hull; player = the shooter, x/y = that blast's centre, distance = gap.
 * - shieldUp       aegis (amount = shield total). shieldBreak: shield depleted by a hit.
 * - lightning      tesla pulses: one per tank in range (target set) plus 2–3 ground arcs (target null).
 * - acid / meteor / chain / eruption / sinkhole / wall
 *                  the newer weapons' phases (src/sim/arsenal/*, field docs in core/events.ts).
 * - singularity    'open' on impact, 'collapse' right before its void blast.
 * - beam           sunbeam 'mark' when the beacon plants, 'fire' after chargeTime, 'end' when done.
 * - lava           'spawn' per droplet, 'cool' when it hardens.
 * - quake          each faultline eruption (both sides share the step number), before its blast.
 * - teleport       blink beacon landed (followed by tankLanded).
 * - fizzle         blink beacon off-world / hit a tank; any projectile reaching PROJECTILE_MAX_AGE or
 *                  removed by the flight timeout.
 * - crate          'spawn' at turnEnd, 'land' on every touchdown, 'collect' by blast/projectile/tank
 *                  (never in Gravity Well games).
 * - dirtFall       while terrain collapses, at most 8 per second (x range = recent terrain edits).
 * - outOfBounds    a projectile left the world sideways/below (Gravity Well: on any side, top included).
 * - turnEnd        everything settled after a shot and someone still has shots left.
 * - matchOver      GAME_OVER_DELAY after the final shot settled: { winner (null = draw), scores }.
 *                  Never in attract mode: a fresh game starts ATTRACT_NEXT_GAME_DELAY after the end instead.
 */
import type { GameApi } from '../contracts.ts';
import { BIOMES, BIOME_IDS, SPACE_BIOME_IDS, type BiomeId } from '../core/biomes.ts';
import {
  ATTRACT_NEXT_GAME_DELAY, BURN_DAMAGE, BURN_FROM_BLAST, BURN_TICK, CRATE_CHANCE_PER_TURN, CRATE_CUTOFF_SHOTS, CRATES_PER_GAME, CRATE_FALL_SPEED, CRATE_SIZE, DRIVE_SPEED,
  FALL_DAMAGE_MAX, FALL_DAMAGE_PER_PX, FALL_DAMAGE_THRESHOLD, FUEL_PER_GAME, GAME_OVER_DELAY, GRAVITY,
  GRAVITY_AIM_GUIDE_MAX, INTRO_TIME, MAX_CRATES, NEAR_MISS_DISTANCE, MAX_SUBSTEP, MAX_WIND, PROJECTILE_MAX_AGE, PROJECTILE_MAX_AGE_GRAVITY, SETTLE_MIN_TIME, TANK_HALF_WIDTH, TANK_HIT_RADIUS,
  TANK_HULL_HEIGHT, TURN_END_TIME, WORLD_H, WORLD_W,
} from '../core/constants.ts';
import { EventBus, type DamageSource, type GameEvent } from '../core/events.ts';
import { muzzlePoint, muzzleVelocity, tankCenter } from '../core/geometry.ts';
import { clamp, damp, easeOutBack, type Vec2 } from '../core/math.ts';
import { Rng, hashInt } from '../core/rng.ts';
import { availableWeapons, shotsLeft } from '../core/rules.ts';
import type {
  CrateState, GameMode, GameState, HazardKind, HazardState, MatchConfig, PlayerIndex, ProjectileState, SkillKind, TankState,
} from '../core/types.ts';
import {
  ALL_WEAPON_IDS, CRATE_WEAPONS, WEAPONS, arsenalFor, dealArsenal, startingAmmo, type ExplosionKind, type WeaponId,
} from '../core/weapons.ts';
import { planShot, type AiMemory, type ShotPlan } from './ai.ts';
import { generateBodies } from './bodies.ts';
import {
  MAX_TANK_X, MIN_TANK_X, TankTargets, driveStep, gravityAccel, groundTilt, hullRest, makeTraceResult, skillBonus,
  supportMask, tipDirection, traceBallistic, treadRest, treadSlope, windAccel, rockLanding, type RockLanding,
  type FlightSkill, type SkillSummary,
} from './physics.ts';
import { Terrain, type PixelPainter, type Rect } from './terrain.ts';
import { generateTerrain, makeBasaltPainter, makeDirtPainter } from './terrainGen.ts';
import { applyUtility, finishHazard, isDead, rockTop, updateHazard, updateProjectile, type SimCtx } from './weapons.ts';

/** Strong wind: the first turn's magnitude is at least this fraction of MAX_WIND. */
const STRONG_WIND_MIN = 0.45;
/** Height above the spawn pad from which tanks drop in. */
const INTRO_DROP = 260;
/** Global safety net: a flight phase never lasts longer than this (Gravity Well: see flightTimeout()). */
const FLIGHT_TIMEOUT = 15;
/** Gravity Well flights may loop around bodies for PROJECTILE_MAX_AGE_GRAVITY; hazards still need time after. */
const FLIGHT_TIMEOUT_GRAVITY = PROJECTILE_MAX_AGE_GRAVITY + 8;
/** Settle never waits longer than this (forces collapse to finish). */
const SETTLE_TIMEOUT = 9;
const MAX_PROJECTILES = 64;
const MAX_HAZARDS = 64;
const MAX_LAVA = 48;
/** Falls shorter than this are treated as re-seating (no tankLanded event, so no thud or dust). */
const MIN_LANDING_EVENT = 8;
/** Sideways slip speed of a tank teetering on a ledge (px/s). */
const TIP_SPEED = 80;
/** A grounded tank that loses support with ground this close below steps down instead of falling. */
const SNAP_DOWN = 3;
/** A hull this close to the ground's slope (radians) has stopped rotating. */
const TILT_REST = 0.02;
/** CPU planning waits this long for both tanks to come to rest before forcing them down. */
const CPU_REST_WAIT = 1.5;
/** Aiming-phase safety net: a tank still falling or tipping after this long is put on the ground. */
const AIM_UNSETTLED_LIMIT = 6;
const RECOIL_TIME = 0.5;
const HIT_FLASH_TIME = 0.4;
const DIRT_EVENT_INTERVAL = 0.125;
const PATH_SPACING = 10;
/** Tolerance so dt = k × MAX_SUBSTEP runs exactly k substeps despite rounding. */
const STEP_EPS = 1e-9;
const GUIDE_SPACING = 8;

const DEFAULT_CONFIG: MatchConfig = {
  players: [
    { name: 'Azure', kind: 'cpu', difficulty: 'normal' },
    { name: 'Blaze', kind: 'cpu', difficulty: 'normal' },
  ],
  mode: 'classic',
  biome: 'verdant',
  crates: true,
  seed: 20240,
  attract: true,
};

/** CPU turn driver stages. */
const CPU_PLAN = 0, CPU_DRIVE = 1, CPU_AIM = 2, CPU_HOLD = 3, CPU_DONE = 4;

interface CpuTurn {
  stage: number;
  t: number;
  plan: ShotPlan | null;
  a0: number;
  p0: number;
  driveTarget: number;
  drove: boolean;
}

function makeTank(index: PlayerIndex): TankState {
  return {
    index, x: 0, y: 0, vy: 0, airborne: true, fallStartY: 0, tilt: 0,
    angle: index === 0 ? 45 : 135, power: 60, score: 0, damageTaken: 0, shield: 0, burn: 0,
    fuel: FUEL_PER_GAME, alive: true, weapon: 'ember', ammo: startingAmmo(),
    moveDir: 0, treadPhase: 0, recoil: 0, hitFlash: 0, stats: { shots: 0, hits: 0, damageDealt: 0, skillPoints: 0, bestShot: null },
  };
}

const round1 = (v: number): number => Math.round(v * 10) / 10;

/** Skill record of one shot (fire → settle): merged from every projectile and fragment of that shot. */
interface ShotSkill extends SkillSummary {
  /** A shot is in progress (from 'fire' until the next shot or game). */
  active: boolean;
  shooter: PlayerIndex;
  /** The shot has damaged the rival (falls it caused included): no near miss any more. */
  scored: boolean;
  /** 'nearMiss' already emitted for this shot. */
  nearMiss: boolean;
  /** Closest near-miss candidate so far (gap to the rival's hull; Infinity = none) and its blast centre. */
  missGap: number;
  missX: number;
  missY: number;
  /** Bonus points this shot has earned so far. */
  points: number;
}

const newShotSkill = (): ShotSkill => ({
  active: false, shooter: 0, sling: 0, orbit: 0, bh: Infinity, path: 0, bounced: false, scored: false, nearMiss: false,
  missGap: Infinity, missX: 0, missY: 0, points: 0,
});

export class Game implements GameApi {
  readonly events = new EventBus();
  readonly state: GameState;

  private rng = new Rng(1);
  /** Supply drops spawned this game (capped by CRATES_PER_GAME). */
  private cratesSpawned = 0;
  private aiRng = new Rng(2);
  private readonly targets = new TankTargets();
  private dirtPainter: PixelPainter = () => 0;
  private basaltPainter: PixelPainter = () => 0;
  private prevBiome: BiomeId | null = null;
  /** Games played since newMatch() (attract mode chains games; each derives its own seed). */
  private gameIndex = 0;
  /** Seconds since the final shot settled (game over countdown); < 0 while the game is running. */
  private endTimer = -1;
  /** 'lastShot' already announced for the current shot count (crates can add shots after it). */
  private lastShotAnnounced = false;
  private moveIntent: -1 | 0 | 1 = 0;
  /** Fixed-timestep accumulator (seconds of simulation owed). */
  private stepAcc = 0;
  private dirtTimer = 0;
  private dirtMoved = 0;
  private dirtX0 = WORLD_W;
  private dirtX1 = 0;
  private hitThisShot: [boolean, boolean] = [false, false];
  /** The current shot's skill record (fire → settle), fed by all of its projectiles (DESIGN §4 'Skill shots'). */
  private readonly shot: ShotSkill = newShotSkill();
  private readonly skillKinds: SkillKind[] = [];
  /** Per tank: direction it slid this substep while tipping off a ledge or spire (0 = resting or airborne). */
  private readonly teeter: [number, number] = [0, 0];
  /** Per tank: who caused its current fall (the shooter whose shot was in progress when it began). */
  private readonly fallBy: [PlayerIndex | null, PlayerIndex | null] = [null, null];
  /** Per tank on fire: who lit it and with what (credited on every tick), and seconds toward the next tick. */
  private readonly burnBy: [PlayerIndex, PlayerIndex] = [0, 0];
  private readonly burnWeapon: [WeaponId, WeaponId] = ['magma', 'magma'];
  private readonly burnAcc: [number, number] = [0, 0];
  /** Skill bonus owed on the current shot's fire ticks that has not reached a whole point yet. */
  private skillCarry = 0;
  /** Seconds the aiming phase has had a tank falling or tipping (stuck guard). */
  private aimUnsettled = 0;
  private cpu: CpuTurn = { stage: CPU_DONE, t: 0, plan: null, a0: 0, p0: 0, driveTarget: 0, drove: false };
  private readonly memory: [AiMemory, AiMemory] = [{ shots: 0, lastMiss: 0 }, { shots: 0, lastMiss: 0 }];
  // Shot path recording (lastShotPath).
  private readonly paths: [Vec2[], Vec2[]] = [[], []];
  private trackId = -1;
  private trackAcc = 0;
  private trackX = 0;
  private trackY = 0;
  // Aim guide scratch (reused every frame).
  private readonly guidePool: Vec2[] = [];
  private readonly guideOut: Vec2[] = [];
  private guideLen = 0;
  private guideMax = 0;
  private guideX = 0;
  private guideY = 0;
  private guideAcc = 0;
  private readonly guideTrace = makeTraceResult();
  private readonly landing: RockLanding = { x: 0, y: 0, steady: false };
  private readonly ctx: SimCtx;

  constructor() {
    const terrain = new Terrain(WORLD_W, WORLD_H);
    this.state = {
      config: DEFAULT_CONFIG, phase: 'intro', phaseTime: 0, paused: false, round: 1, turn: 0,
      activePlayer: 0, biome: 'verdant', seed: 0, wind: 0, gravity: GRAVITY, terrain,
      tanks: [makeTank(0), makeTank(1)], projectiles: [], hazards: [], crates: [], bodies: [],
      matchWinner: null, cpuThinking: false, nextId: 1, arsenal: [...arsenalFor('classic')], layout: null,
    };
    const self = this;
    this.ctx = {
      get state() { return self.state; },
      get rng() { return self.rng; },
      emit: e => this.emit(e),
      blast: (x, y, r, d, w, k, o, p, dt, c) => this.blast(x, y, r, d, w, k, o, p, dt, c),
      damageTank: (t, a, w, d, b, x, y) => this.damageTank(t, a, w, d, b, x, y),
      spawnProjectile: (w, o, x, y, vx, vy, m, f) => this.spawnProjectile(w, o, x, y, vx, vy, m, f),
      spawnHazard: (k, w, o, x, y, l, r) => this.spawnHazard(k, w, o, x, y, l, r),
      teleport: (p, x, y) => this.teleport(p, x, y),
      pushTank: (p, dx) => this.pushTank(p, dx),
      raiseMound: (x, r, h) => this.raiseMound(x, r, h),
      fillBasalt: (x, y, r) => this.fillBasalt(x, y, r),
      fillEarth: (x, y, r) => this.fillEarth(x, y, r),
      noteSkill: sk => this.noteSkill(sk),
      noteBounce: () => { this.shot.bounced = true; },
      collectCratesRect: (x0, y0, x1, y1, o) => this.collectCratesRect(x0, y0, x1, y1, o),
      ignite: (t, s, w, b) => this.ignite(t, s, w, b),
    };
    // A valid idle placeholder (attract-style) so renderers can read state before newMatch().
    this.newMatch(DEFAULT_CONFIG);
  }

  // =====================================================================================
  // Game flow
  // =====================================================================================

  newMatch(config: MatchConfig): void {
    const st = this.state;
    st.config = {
      ...config,
      players: [{ ...config.players[0] }, { ...config.players[1] }],
      mode: config.mode === 'gravity' ? 'gravity' : 'classic', // a missing mode means classic
      seed: Math.floor(config.seed) >>> 0,
    };
    st.paused = false;
    this.gameIndex = 0;
    this.prevBiome = null;
    this.startGame();
  }

  /** Sets up a fresh game (battlefield and layout, the dealt arsenal for both players, scores 0) and emits matchStart + roundStart. */
  private startGame(): void {
    const st = this.state;
    this.cratesSpawned = 0;
    this.resetShot(0, false);
    const cfg = st.config;
    const seed = hashInt(cfg.seed + (this.gameIndex + 1) * 7919);
    const gravity = cfg.mode === 'gravity';
    // Each mode has its own battlefield family; a fixed biome of the other family counts as 'random'.
    const ids = gravity ? SPACE_BIOME_IDS : BIOME_IDS;
    let biome: BiomeId;
    if (cfg.biome !== 'random' && BIOMES[cfg.biome] && ids.includes(cfg.biome)) {
      biome = cfg.biome;
    } else {
      let i = seed % ids.length;
      if (ids[i] === this.prevBiome && ids.length > 1) i = (i + 1 + (hashInt(seed ^ 0x3f) % (ids.length - 1))) % ids.length;
      biome = ids[i];
    }
    this.prevBiome = biome;
    const def = BIOMES[biome];
    const gen = generateTerrain(def, seed, gravity ? 'random' : (cfg.terrain ?? 'random'));
    st.terrain = gen.terrain;
    st.layout = gravity ? null : gen.layout;
    // This game's weapons (the same set for both players): a seeded deal, or the whole mode arsenal.
    st.arsenal = dealArsenal(cfg.mode, cfg.arsenal ?? 'all', seed);
    st.biome = biome;
    st.seed = seed;
    st.gravity = GRAVITY * def.gravityScale;
    st.wind = 0;
    st.round = 1;
    st.turn = 0;
    st.phase = 'intro';
    st.phaseTime = 0;
    st.activePlayer = 0;
    st.matchWinner = null;
    st.cpuThinking = false;
    st.projectiles.length = 0;
    st.hazards.length = 0;
    st.crates.length = 0;
    st.bodies = gravity ? generateBodies(seed, st.terrain, gen.spawns, biome) : [];
    this.stepAcc = 0;
    this.rng = new Rng(hashInt(seed ^ 0x5eed));
    this.aiRng = new Rng(hashInt(seed ^ 0xa11ce));
    this.dirtPainter = makeDirtPainter(def, seed, st.layout ?? 'random');
    this.basaltPainter = makeBasaltPainter(seed);
    this.endTimer = -1;
    this.lastShotAnnounced = false;
    this.moveIntent = 0;
    this.dirtTimer = 0;
    this.dirtMoved = 0;
    this.dirtX0 = WORLD_W;
    this.dirtX1 = 0;
    this.cpu.stage = CPU_DONE;
    this.trackId = -1;
    for (let i = 0; i < 2; i++) {
      const t = st.tanks[i];
      const x = gen.spawns[i];
      const ground = st.terrain.heightAt(x);
      t.x = x;
      t.y = ground - INTRO_DROP;
      t.vy = 0;
      t.airborne = true;
      t.fallStartY = t.y;
      this.teeter[i] = 0;
      this.fallBy[i] = null;
      t.tilt = 0;
      t.angle = i === 0 ? 45 : 135;
      t.power = 60;
      t.score = 0;
      t.damageTaken = 0;
      t.shield = 0;
      t.burn = 0;
      this.burnAcc[i] = 0;
      t.fuel = FUEL_PER_GAME;
      t.alive = true;
      t.ammo = startingAmmo(cfg.mode, st.arsenal);
      t.weapon = st.arsenal[0] ?? 'ember';
      t.moveDir = 0;
      t.treadPhase = 0;
      t.recoil = 0;
      t.hitFlash = 0;
      t.stats = { shots: 0, hits: 0, damageDealt: 0, skillPoints: 0, bestShot: null };
      this.paths[i].length = 0;
      this.memory[i] = { shots: 0, lastMiss: 0 };
    }
    this.emit({ type: 'matchStart', config: st.config });
    this.emit({ type: 'roundStart', round: 1, biome, seed });
  }

  private setPhase(phase: GameState['phase']): void {
    this.state.phase = phase;
    this.state.phaseTime = 0;
  }

  private isCpu(player: PlayerIndex): boolean {
    const cfg = this.state.config;
    return cfg.attract || cfg.players[player].kind === 'cpu';
  }

  /**
   * The wind for the turn about to start (DESIGN §4 'Wind'), from the Wind setting: 'off' (the default) is
   * always calm; 'on' rolls the first turn in [-MAX_WIND, MAX_WIND] × windScale and drifts ±3 × windScale;
   * 'strong' opens at no less than STRONG_WIND_MIN × MAX_WIND (random sign) and drifts ±5 × windScale.
   * Gravity Well never has wind; an airless biome (windScale 0) stays calm in every setting. 'off' draws
   * the same random numbers as 'on', so the rest of the game's random stream does not depend on the setting.
   */
  private nextWind(first: boolean, windScale: number): number {
    const st = this.state;
    const setting = st.config.mode === 'gravity' ? 'off' : (st.config.wind ?? 'off');
    let w: number;
    if (setting === 'strong') {
      if (first) {
        const mag = Math.max(STRONG_WIND_MIN, this.rng.range(STRONG_WIND_MIN, 1) * windScale) * MAX_WIND;
        w = this.rng.chance(0.5) ? mag : -mag;
      } else {
        w = st.wind + this.rng.range(-5, 5) * windScale;
      }
    } else if (first) {
      w = this.rng.range(-MAX_WIND, MAX_WIND) * windScale;
    } else {
      w = st.wind + this.rng.range(-3, 3) * windScale;
    }
    if (setting === 'off' || windScale === 0) return 0;
    w = round1(clamp(w, -MAX_WIND, MAX_WIND));
    return w === 0 ? 0 : w; // no negative zero
  }

  private beginTurn(player: PlayerIndex): void {
    const st = this.state;
    const def = BIOMES[st.biome];
    const previousWind = st.wind;
    st.wind = this.nextWind(st.turn === 0, def.windScale);
    st.turn++;
    st.activePlayer = player;
    this.setPhase('aiming');
    this.moveIntent = 0;
    const t = st.tanks[player];
    if (!(t.ammo[t.weapon] > 0)) t.weapon = nextAvailable(t, t.weapon, st.config.mode);
    this.hitThisShot[0] = this.hitThisShot[1] = false;
    const cpu = this.isCpu(player);
    st.cpuThinking = cpu;
    this.cpu.stage = cpu ? CPU_PLAN : CPU_DONE;
    this.cpu.drove = false;
    this.cpu.t = 0;
    const shots: [number, number] = [shotsLeft(st.tanks[0]), shotsLeft(st.tanks[1])];
    this.emit({ type: 'turnStart', player, turn: st.turn, wind: st.wind, previousWind, shotsLeft: shots });
  }

  /** After turnEnd: the other player, unless they are out of shots (turnSkip) and this one is not. */
  private nextTurn(): void {
    const st = this.state;
    const cur = st.activePlayer;
    const other = (1 - cur) as PlayerIndex;
    if (shotsLeft(st.tanks[other]) > 0) { this.beginTurn(other); return; }
    if (shotsLeft(st.tanks[cur]) > 0) {
      this.emit({ type: 'turnSkip', player: other });
      this.beginTurn(cur);
      return;
    }
    this.setPhase('settle'); // nobody can fire: the settle phase ends the game
  }

  /** The final shot has settled and the countdown ran out: score the game. */
  private endGame(): void {
    const st = this.state;
    const s0 = st.tanks[0].score, s1 = st.tanks[1].score;
    const winner: PlayerIndex | null = s0 === s1 ? null : s0 > s1 ? 0 : 1;
    st.cpuThinking = false;
    this.cpu.stage = CPU_DONE;
    this.endTimer = -1;
    if (st.config.attract) {
      // Menu demo: never a matchOver, just the next battle, alternating classic and Gravity Well.
      st.config.mode = flipMode(st.config.mode);
      this.gameIndex++;
      this.startGame();
      return;
    }
    st.matchWinner = winner;
    this.setPhase('matchOver');
    this.emit({ type: 'matchOver', winner, scores: [s0, s1] });
  }

  private emit(e: GameEvent): void {
    this.events.emit(e);
  }

  // =====================================================================================
  // Update loop
  // =====================================================================================

  update(dt: number): void {
    const st = this.state;
    if (st.paused || !(dt > 0)) return;
    if (dt > 0.1) dt = 0.1;
    st.phaseTime += dt;
    if (st.phase === 'aiming') {
      // Safety net: a tank that never comes to rest must not hold the turn forever.
      this.aimUnsettled = this.tanksAtRest() ? 0 : this.aimUnsettled + dt;
      if (this.aimUnsettled >= AIM_UNSETTLED_LIMIT) { this.forceGround(); this.aimUnsettled = 0; }
      if (st.cpuThinking) this.cpuUpdate(dt);
    }

    // Fixed timestep: every substep is exactly MAX_SUBSTEP (the aim guide and the CPU replay flights
    // with the very same step, so they match the real shot bit for bit, at any frame rate).
    this.stepAcc += dt;
    while (this.stepAcc >= MAX_SUBSTEP - STEP_EPS) {
      this.stepAcc -= MAX_SUBSTEP;
      this.substep(MAX_SUBSTEP);
    }

    // Collapsing ground (once per update) and its throttled dirtFall events.
    const moved = st.terrain.settle(dt);
    this.dirtMoved += moved;
    this.dirtTimer += dt;
    if (this.dirtMoved > 0 && this.dirtTimer >= DIRT_EVENT_INTERVAL) {
      const x0 = Math.max(0, Math.min(this.dirtX0, this.dirtX1)), x1 = Math.min(WORLD_W, Math.max(this.dirtX0, this.dirtX1));
      this.emit({ type: 'dirtFall', x0, x1, amount: this.dirtMoved });
      this.dirtMoved = 0;
      this.dirtTimer = 0;
    }
    if (!st.terrain.settling && moved === 0) {
      this.dirtX0 = WORLD_W;
      this.dirtX1 = 0;
    }

    // Animation drivers.
    for (let i = 0; i < 2; i++) {
      const t = st.tanks[i];
      t.recoil = Math.max(0, t.recoil - dt / RECOIL_TIME);
      t.hitFlash = Math.max(0, t.hitFlash - dt / HIT_FLASH_TIME);
      const target = t.airborne ? t.tilt * 0.6 : groundTilt(st.terrain, t.x, t.y);
      t.tilt = damp(t.tilt, target, t.airborne ? 3 : 11, dt);
    }
    if (this.endTimer >= 0) this.endTimer += dt;
    this.phaseLogic();
  }

  private phaseLogic(): void {
    const st = this.state;
    switch (st.phase) {
      case 'intro':
        if (st.phaseTime >= INTRO_TIME && this.tanksAtRest()) this.beginTurn(st.activePlayer);
        else if (st.phaseTime >= INTRO_TIME + 4) { this.forceGround(); this.beginTurn(st.activePlayer); }
        break;
      case 'flight':
        // The shot is over when nothing flies, no hazard is left and every fire on a tank is out.
        if (st.projectiles.length === 0 && st.hazards.length === 0 && !this.burning()) this.setPhase('settle');
        else if (st.phaseTime >= (st.config.mode === 'gravity' ? FLIGHT_TIMEOUT_GRAVITY : FLIGHT_TIMEOUT)) this.forceResolve();
        break;
      case 'settle': {
        const remaining = shotsLeft(st.tanks[0]) + shotsLeft(st.tanks[1]);
        if (this.endTimer >= 0) {
          // Game-over countdown (final-shot cinematic); a crate grabbed meanwhile reopens the game.
          if (remaining > 0) this.endTimer = -1;
          else if (this.endTimer >= (st.config.attract ? ATTRACT_NEXT_GAME_DELAY : GAME_OVER_DELAY)) this.endGame();
          if (this.endTimer >= 0 || st.phase !== 'settle') break;
        }
        // Every tank must rest: one still tipping off a ledge would fall during the next turn.
        let quiet = !st.terrain.settling && this.tanksAtRest();
        if (quiet) for (const c of st.crates) if (!c.landed && c.parachute <= 0) { quiet = false; break; }
        if (!quiet && st.phaseTime >= SETTLE_TIMEOUT) { this.forceGround(); quiet = true; }
        if (!quiet || st.phaseTime < SETTLE_MIN_TIME) break;
        this.settleShot();
        if (remaining === 0) {
          st.cpuThinking = false;
          this.endTimer = 0;
        } else {
          this.setPhase('turnEnd');
          this.emit({ type: 'turnEnd', player: st.activePlayer });
          this.updateCrates();
        }
        break;
      }
      case 'turnEnd':
        if (st.phaseTime >= TURN_END_TIME) this.nextTurn();
        break;
      default:
        break;
    }
  }

  /** Flight timeout: resolve everything still in the air right now. */
  private forceResolve(): void {
    const st = this.state;
    for (const p of st.projectiles) {
      if (isDead(p)) continue;
      p.data.dead = 1;
      this.emit({ type: 'fizzle', weapon: p.weapon, x: p.x, y: p.y });
    }
    for (let i = 0; i < st.hazards.length; i++) finishHazard(this.ctx, st.hazards[i]);
    st.projectiles.length = 0;
    st.hazards.length = 0;
    for (let i = 0; i < 2; i++) { st.tanks[i].burn = 0; this.burnAcc[i] = 0; } // safety net: put the fires out
    this.setPhase('settle');
  }

  /**
   * Both tanks grounded, neither tipping off a ledge, hulls settled to the ground's slope (a hull still
   * rotating can shift its support and slide), and the ground done collapsing.
   */
  private tanksAtRest(): boolean {
    const st = this.state;
    if (st.terrain.settling) return false;
    for (let i = 0; i < 2; i++) {
      const t = st.tanks[i];
      if (t.airborne || this.teeter[i] !== 0) return false;
      if (Math.abs(t.tilt - groundTilt(st.terrain, t.x, t.y)) > TILT_REST) return false;
    }
    return true;
  }

  /**
   * Settle timeout / stuck intro / stuck turn: finish collapsing and bring every tank to rest. Tipping and
   * falling tanks are stepped to the end of their motion (no time passes), then anything still in the
   * air is put on the ground below it.
   */
  private forceGround(): void {
    const st = this.state;
    st.terrain.settleAll();
    for (const t of st.tanks) {
      for (let k = 0; k < 6000; k++) if (this.tankStep(t, MAX_SUBSTEP, false)) break;
      this.teeter[t.index] = 0;
      if (t.airborne) {
        const rest = hullRest(st.terrain, t.x, t.y, treadSlope(t.tilt));
        this.land(t, Math.min(rest, st.terrain.bedrockTop));
      }
      t.tilt = groundTilt(st.terrain, t.x, t.y);
    }
    for (const c of st.crates) {
      if (c.landed || c.parachute > 0) continue; // parachuting crates drift down on their own
      c.y = Math.min(st.terrain.surfaceY(c.x, Math.max(0, c.y)), st.terrain.bedrockTop);
      c.landed = true;
      c.vy = 0;
    }
  }

  private substep(h: number): void {
    const st = this.state;
    for (let i = 0; i < 2; i++) this.tankStep(st.tanks[i], h, st.phase === 'aiming' && i === st.activePlayer);

    if (st.projectiles.length) {
      this.targets.refresh(st.tanks);
      const n0 = st.projectiles.length;
      for (let i = 0; i < n0; i++) {
        const p = st.projectiles[i];
        updateProjectile(this.ctx, p, h, this.targets);
        if (st.crates.length) this.projectileCrates(p);
        if (p.id === this.trackId) this.trackPath(p);
      }
      compact(st.projectiles);
    }
    if (st.hazards.length) {
      const n0 = st.hazards.length;
      for (let i = 0; i < n0; i++) updateHazard(this.ctx, st.hazards[i], h);
      compact(st.hazards);
    }
    if (st.tanks[0].burn > 0 || st.tanks[1].burn > 0) this.burnStep(h);
    if (st.crates.length) this.crateStep(h);
  }

  // =====================================================================================
  // Fire
  // =====================================================================================

  /** A tank is still on fire: the shot is not over until every fire is out. */
  private burning(): boolean {
    const t = this.state.tanks;
    return t[0].burn > 0 || t[1].burn > 0;
  }

  /** Sets a tank on fire, or keeps its fire going, for at least `seconds` more (see SimCtx.ignite). */
  private ignite(target: PlayerIndex, seconds: number, weapon: WeaponId, by: PlayerIndex): void {
    const t = this.state.tanks[target];
    if (!t.alive || !(seconds > 0)) return;
    if (!(t.burn > 0)) this.burnAcc[target] = 0; // a fresh fire: first tick BURN_TICK from now
    if (seconds > t.burn) t.burn = seconds;
    this.burnWeapon[target] = weapon;
    this.burnBy[target] = by;
  }

  /**
   * One substep of the tanks' fires: a burning tank loses BURN_DAMAGE to its opponent every BURN_TICK until
   * its fire goes out (a fire lit for s seconds with nothing feeding it scores burnPoints(s)).
   */
  private burnStep(h: number): void {
    const st = this.state;
    for (let i = 0; i < 2; i++) {
      const t = st.tanks[i];
      if (!(t.burn > 0)) continue;
      this.burnAcc[i] += Math.min(h, t.burn);
      t.burn = Math.max(0, t.burn - h);
      if (this.burnAcc[i] >= BURN_TICK - 1e-6) {
        this.burnAcc[i] -= BURN_TICK;
        const c = tankCenter(t);
        this.damageTank(i as PlayerIndex, BURN_DAMAGE, this.burnWeapon[i], false, this.burnBy[i], c.x, c.y, true);
      }
      if (t.burn <= 0) this.burnAcc[i] = 0;
    }
  }

  // =====================================================================================
  // Tanks
  // =====================================================================================

  /** One substep of tank motion. Returns true when the tank rested the whole step (grounded, no slide). */
  private tankStep(t: TankState, h: number, active: boolean): boolean {
    const terrain = this.state.terrain;
    const slope = treadSlope(t.tilt);
    const i = t.index;
    if (t.airborne) {
      const g = this.state.gravity;
      const ny = t.y + t.vy * h + 0.5 * g * h * h;
      t.vy += g * h;
      // Hull ends land too: a tank never sinks into a slot narrower than itself.
      const rest = hullRest(terrain, t.x, t.y, slope);
      if (rest <= ny) this.land(t, Math.max(t.y, rest));
      else t.y = ny;
      if (t.y > terrain.bedrockTop) this.land(t, terrain.bedrockTop);
      return false;
    }
    // Driving.
    let dir: -1 | 0 | 1 = 0;
    const anchored = this.anchored();
    if (active && this.moveIntent !== 0 && t.fuel > 0) {
      const dx = this.moveIntent * Math.min(DRIVE_SPEED * h, t.fuel);
      // Interspace: blocked at the rock's edge (a tank never drives off into the void).
      const ny = driveStep(terrain, t.x, t.y, dx, slope, anchored);
      if (ny === ny) {
        t.x += dx;
        if (anchored || ny <= t.y + 2.5) t.y = ny;
        t.fuel = Math.max(0, t.fuel - Math.abs(dx));
        t.treadPhase += dx;
        dir = this.moveIntent;
        this.collectCratesByTank(t);
      }
    }
    if (dir !== t.moveDir) this.setMoveDir(t, dir);
    // Re-seat on ground that rose a little (piled dirt, tilt change); never climb out of burial, and never
    // while tipping (lifting onto the lip it is sliding off would undo the slide and ping-pong forever).
    if (this.teeter[i] === 0) {
      const seat = treadRest(terrain, t.x, t.y - 4, slope);
      if (seat < t.y && seat > t.y - 4 + 0.5) t.y = seat;
    }
    // Interspace: anchored to its asteroid. It never falls or tips off (carved rock leaves it hovering).
    if (anchored) {
      this.teeter[i] = 0;
      return dir === 0;
    }
    if (supportMask(terrain, t.x, t.y, slope) === 0) {
      // Ground just below (a tilt change, a nibbled edge): step down onto it instead of a 2 px "fall".
      const rest = hullRest(terrain, t.x, t.y, slope);
      if (rest - t.y <= SNAP_DOWN) {
        t.y = rest;
      } else {
        if (this.teeter[i] === 0) this.fallBy[i] = this.causer();
        t.airborne = true;
        t.vy = 0;
        t.fallStartY = t.y;
        this.teeter[i] = 0;
        return false;
      }
    }
    // Centre of mass over a drop (ground on one side only, or a thin spire under the middle): tip over
    // and slide off, unless the hull leans on a wall that way.
    let tipped = 0;
    if (dir === 0) {
      const tip = tipDirection(terrain, t.x, t.y, slope, t.tilt);
      const nx = tip === 0 ? t.x : clamp(t.x + tip * TIP_SPEED * h, MIN_TANK_X, MAX_TANK_X);
      if (nx !== t.x) {
        if (this.teeter[i] === 0) this.fallBy[i] = this.causer();
        t.x = nx;
        tipped = tip;
        this.collectCratesByTank(t);
      }
    }
    this.teeter[i] = tipped;
    return tipped === 0 && dir === 0;
  }

  /** Who is responsible for ground moving under a tank right now: the shooter during a shot, else nobody. */
  private causer(): PlayerIndex | null {
    const st = this.state;
    return st.phase === 'flight' || st.phase === 'settle' ? st.activePlayer : null;
  }

  private setMoveDir(t: TankState, dir: -1 | 0 | 1): void {
    const was = t.moveDir !== 0;
    t.moveDir = dir;
    if (was !== (dir !== 0)) this.emit({ type: 'drive', player: t.index, moving: dir !== 0 });
  }

  private land(t: TankState, y: number): void {
    const st = this.state;
    const intro = st.phase === 'intro';
    t.y = y;
    t.vy = 0;
    t.airborne = false;
    const fall = Math.max(0, y - t.fallStartY);
    if (!intro && fall < MIN_LANDING_EVENT) return;
    let damage = 0;
    if (!intro && fall > FALL_DAMAGE_THRESHOLD) {
      damage = Math.min(FALL_DAMAGE_MAX, Math.round((fall - FALL_DAMAGE_THRESHOLD) * FALL_DAMAGE_PER_PX));
    }
    this.emit({ type: 'tankLanded', player: t.index, x: t.x, y, fallDistance: fall, damage, intro });
    // A fall is credited to the shot in progress when it began (not when it ended); the points go to
    // the faller's rival either way.
    if (damage > 0) this.damageTank(t.index, damage, 'fall', false, this.fallBy[t.index], t.x, t.y);
  }

  private pushTank(player: PlayerIndex, dx: number): void {
    const t = this.state.tanks[player];
    if (t.airborne) return;
    const anchored = this.anchored();
    const ny = driveStep(this.state.terrain, t.x, t.y, dx, treadSlope(t.tilt), anchored);
    if (ny !== ny) return;
    t.x += dx;
    if (anchored || ny <= t.y + 2.5) t.y = ny;
  }

  /**
   * Gravity Well (interspace): tanks are anchored to their asteroids once they have landed: no falls, no
   * fall damage, no tipping, and driving stops at the rock's edge.
   */
  private anchored(): boolean {
    return this.state.config.mode === 'gravity';
  }

  private teleport(player: PlayerIndex, tx: number, ty: number): void {
    const st = this.state;
    const t = st.tanks[player], other = st.tanks[1 - player];
    let x = clamp(tx, MIN_TANK_X, MAX_TANK_X);
    const gap = TANK_HALF_WIDTH * 2 + 6;
    if (Math.abs(x - other.x) < gap) {
      const side = x >= other.x ? 1 : -1;
      x = other.x + side * gap;
      if (x < MIN_TANK_X || x > MAX_TANK_X) x = other.x - side * gap;
      x = clamp(x, MIN_TANK_X, MAX_TANK_X);
    }
    // Re-form where the tank can stand: the nearest spot (within about one hull width) whose ground
    // holds it without tipping, so a beacon on a thin spire does not leave the tank balanced on it.
    const ideal = x;
    if (this.anchored()) { this.teleportRock(player, tx, ty, gap); return; } // the rock where the beacon struck
    for (let k = 0; k <= 24; k++) {
      const cx = clamp(ideal + (k & 1 ? 1 : -1) * Math.ceil(k / 2) * 6, MIN_TANK_X, MAX_TANK_X);
      if (Math.abs(cx - other.x) < gap) continue;
      const cy = Math.min(hullRest(st.terrain, cx, 0, 0), st.terrain.bedrockTop);
      if (cy >= st.terrain.bedrockTop || tipDirection(st.terrain, cx, cy, 0, 0) === 0) { x = cx; break; }
    }
    this.arrive(player, x, Math.min(hullRest(st.terrain, x, 0, 0), st.terrain.bedrockTop));
  }

  /**
   * Interspace blink: re-forms on the floating rock the beacon struck at (tx, ty) (top, side wall or
   * underside): the nearest steady spot on its top within three hull widths (rockLanding), else the
   * best-supported spot there; only with no rock near at all right at the beacon.
   */
  private teleportRock(player: PlayerIndex, tx: number, ty: number, gap: number): void {
    const st = this.state;
    const other = st.tanks[1 - player];
    const l = rockLanding(st.terrain, tx, ty, other.x, gap, this.landing);
    if (l.x === l.x) { this.arrive(player, l.x, l.y); return; }
    const bx = clamp(tx, MIN_TANK_X, MAX_TANK_X);
    this.arrive(player, bx, rockTop(st.terrain, bx, ty));
  }

  /** Puts a teleported tank down at (x, y) and announces it. */
  private arrive(player: PlayerIndex, x: number, y: number): void {
    const st = this.state;
    const t = st.tanks[player];
    const fromX = t.x, fromY = t.y;
    t.x = x;
    t.y = y;
    t.vy = 0;
    t.airborne = false;
    t.fallStartY = y;
    this.teeter[player] = 0;
    t.tilt = groundTilt(st.terrain, x, y);
    this.emit({ type: 'teleport', player, fromX, fromY, toX: x, toY: y });
    this.emit({ type: 'tankLanded', player, x, y, fallDistance: 0, damage: 0, intro: false });
    this.collectCratesByTank(t);
  }

  // =====================================================================================
  // Combat & scoring
  // =====================================================================================

  private blast(x: number, y: number, radius: number, damage: number, weapon: WeaponId, kind: ExplosionKind,
    owner: PlayerIndex, primary: boolean, directTarget: number, carve = true): void {
    const st = this.state;
    this.emit({ type: 'explosion', weapon, kind, x, y, radius, owner, primary });
    if (carve && radius > 0) {
      st.terrain.carveCircle(x, y, radius, 1);
      this.noteEdit(x - radius, x + radius);
    }
    if (damage > 0) {
      // A fire blast (Magma Bloom, Caldera) also sets every tank it reaches on fire.
      const fire = kind === 'fire';
      for (let i = 0; i < 2; i++) {
        const t = st.tanks[i];
        if (i === directTarget) {
          this.damageTank(i as PlayerIndex, damage, weapon, true, owner, x, y);
          if (fire) this.ignite(i as PlayerIndex, BURN_FROM_BLAST, weapon, owner);
          continue;
        }
        const c = tankCenter(t);
        const d = Math.hypot(c.x - x, c.y - y);
        const reach = radius + TANK_HIT_RADIUS;
        if (d > reach) continue;
        const dmg = Math.round(damage * (0.25 + 0.75 * (1 - Math.max(0, d - 6) / reach)));
        if (dmg > 0) {
          this.damageTank(i as PlayerIndex, dmg, weapon, false, owner, x, y);
          if (fire) this.ignite(i as PlayerIndex, BURN_FROM_BLAST, weapon, owner);
        }
      }
      // Near miss candidate: a damaging blast of the shot whose edge stops just short of the rival's hull.
      // Only the closest is kept; it is announced when the shot has settled, if nothing of it ever scored.
      const sh = this.shot;
      const rival = 1 - owner;
      if (sh.active && owner === sh.shooter && !sh.scored && !sh.nearMiss && rival !== directTarget) {
        const c = tankCenter(st.tanks[rival]);
        const gap = Math.hypot(c.x - x, c.y - y) - radius - TANK_HIT_RADIUS;
        if (gap > 0 && gap <= NEAR_MISS_DISTANCE && gap < sh.missGap) { sh.missGap = gap; sh.missX = x; sh.missY = y; }
      }
    }
    if (st.crates.length) {
      for (const c of st.crates) {
        if (Math.hypot(c.x - x, c.y - CRATE_SIZE / 2 - y) < radius + CRATE_SIZE) this.collectCrate(c, owner);
      }
      compactCrates(st.crates);
    }
  }

  /**
   * Score mode: shields absorb first (those points are denied); the rest is added to the target's
   * damageTaken and scored by the target's opponent, whoever caused it (self-hits and falls feed the rival).
   * Tanks are never destroyed. burn = a tick of a tank on fire (flagged on the 'damage' event).
   */
  private damageTank(target: PlayerIndex, amount: number, weapon: DamageSource, direct: boolean,
    by: PlayerIndex | null, _x: number, _y: number, burn = false): void {
    const st = this.state;
    const t = st.tanks[target];
    if (!(amount > 0)) return;
    const absorbed = Math.min(t.shield, amount);
    const hadShield = t.shield > 0;
    t.shield -= absorbed;
    const points = amount - absorbed;
    t.damageTaken += points;
    const scorer = (1 - target) as PlayerIndex;
    const rival = st.tanks[scorer];
    rival.score += points;
    // A fire tick only glows the hull a little (a full flash five times a second would strobe).
    t.hitFlash = burn ? Math.max(t.hitFlash, 0.35) : 1;
    const c = tankCenter(t);
    if (hadShield && t.shield <= 0) {
      t.shield = 0;
      this.emit({ type: 'shieldBreak', target, x: c.x, y: c.y });
    }
    const ev: Extract<GameEvent, { type: 'damage' }> = {
      type: 'damage', target, amount: points, absorbed, x: c.x, y: c.y, weapon, direct, by, scorer, scoreAfter: rival.score,
    };
    if (burn) ev.burn = true;
    this.emit(ev);
    if (by !== null && by !== target) {
      const s = st.tanks[by].stats;
      s.damageDealt += points;
      if (!this.hitThisShot[target]) { this.hitThisShot[target] = true; s.hits++; }
    }
    // Skill shots: damage the shooter's shot deals to the rival (blasts, fragments, its hazards; never
    // falls or self-damage) earns the shot's bonus on top. Any rival damage (a fall it caused too) means
    // the shot was no near miss.
    const sh = this.shot;
    if (sh.active && by === sh.shooter && target !== by) {
      sh.scored = true;
      if (points > 0 && weapon !== 'fall') this.awardSkill(by, points, c.x, c.y, burn);
    }
  }

  /**
   * Adds round(points × bonus) for the current shot's tricks to the scorer and emits 'skillShot'. Fire ticks
   * (carry) are too small to round one by one: their exact bonus accumulates and pays out in whole points.
   */
  private awardSkill(player: PlayerIndex, points: number, x: number, y: number, carry = false): void {
    const sh = this.shot;
    const kinds = this.skillKinds;
    const bonus = skillBonus(sh, kinds);
    if (!(bonus > 0)) return;
    let extra: number;
    if (carry) {
      const owed = points * bonus + this.skillCarry;
      extra = Math.floor(owed + 1e-9);
      this.skillCarry = Math.max(0, owed - extra);
    } else {
      extra = Math.round(points * bonus);
    }
    if (extra <= 0) return;
    const t = this.state.tanks[player];
    t.score += extra;
    t.stats.skillPoints += extra;
    sh.points += extra;
    const list = kinds.slice();
    if (!t.stats.bestShot || sh.points > t.stats.bestShot.points) t.stats.bestShot = { points: sh.points, kinds: list };
    this.emit({ type: 'skillShot', player, kinds: list, bonus, points: extra, x, y });
  }

  /** Merges a projectile's skill record into the current shot's. */
  private noteSkill(sk: FlightSkill): void {
    const sh = this.shot;
    if (!sh.active) return;
    sh.sling |= sk.sling;
    if (sk.orbit > sh.orbit) sh.orbit = sk.orbit;
    if (sk.bh < sh.bh) sh.bh = sk.bh;
    if (sk.path > sh.path) sh.path = sk.path;
  }

  /** Starts a fresh skill record for a shot by `shooter`. */
  private resetShot(shooter: PlayerIndex, active: boolean): void {
    const sh = this.shot;
    sh.active = active; sh.shooter = shooter; sh.sling = 0; sh.orbit = 0; sh.bh = Infinity; sh.path = 0;
    sh.bounced = false; sh.scored = false; sh.nearMiss = false; sh.points = 0;
    sh.missGap = Infinity; sh.missX = 0; sh.missY = 0;
    this.skillCarry = 0;
  }

  /** The shot has settled: announce its closest near miss, unless anything of it damaged the rival. */
  private settleShot(): void {
    const sh = this.shot;
    if (!sh.active || sh.scored || sh.nearMiss || !(sh.missGap <= NEAR_MISS_DISTANCE)) return;
    sh.nearMiss = true;
    this.emit({ type: 'nearMiss', player: sh.shooter, x: sh.missX, y: sh.missY, distance: sh.missGap });
  }

  private spawnProjectile(weapon: WeaponId, owner: PlayerIndex, x: number, y: number, vx: number, vy: number,
    mode: string, fragment: boolean): ProjectileState {
    const st = this.state;
    const p: ProjectileState = {
      id: st.nextId++, weapon, owner, x, y, vx, vy, age: 0, mode, bounces: 0, fragment,
      rotation: Math.atan2(vy, vx), data: {},
    };
    // Over the cap the projectile still exists for the caller but is born dead (never simulated).
    if (st.projectiles.length >= MAX_PROJECTILES) p.data.dead = 1;
    else st.projectiles.push(p);
    return p;
  }

  private spawnHazard(kind: HazardKind, weapon: WeaponId, owner: PlayerIndex, x: number, y: number,
    life: number, radius: number): HazardState | null {
    const st = this.state;
    if (st.hazards.length >= MAX_HAZARDS) return null;
    if (kind === 'lava') {
      let lava = 0;
      for (const h of st.hazards) if (h.kind === 'lava') lava++;
      if (lava >= MAX_LAVA) return null;
    }
    const h: HazardState = { id: st.nextId++, kind, weapon, owner, x, y, vx: 0, vy: 0, age: 0, life, radius, data: {} };
    st.hazards.push(h);
    if (kind === 'singularity' || kind === 'beam') this.noteEdit(x - 80, x + 80);
    else if (kind === 'sinkhole' || kind === 'acid' || kind === 'wall') this.noteEdit(x - 120, x + 120);
    return h;
  }

  /** Protective rectangles around tank hulls (fills never enter them). */
  private hullRects(fullHeight: boolean): Rect[] {
    const out: Rect[] = [];
    for (const t of this.state.tanks) {
      out.push({
        x0: Math.floor(t.x - TANK_HALF_WIDTH - 3), x1: Math.ceil(t.x + TANK_HALF_WIDTH + 3),
        y0: fullHeight ? 0 : Math.floor(t.y - TANK_HULL_HEIGHT - 6), y1: Math.floor(t.y),
      });
    }
    return out;
  }

  private raiseMound(x: number, radius: number, height: number): void {
    // Only the hulls themselves stay clear: the heap closes over a tank (buries it) instead of leaving a
    // hull-wide shaft up to the sky with the barrel stuck in its wall.
    this.state.terrain.raiseMound(x, radius, height, this.dirtPainter, this.hullRects(false));
    this.noteEdit(x - radius, x + radius);
  }

  private fillBasalt(x: number, y: number, radius: number): void {
    this.state.terrain.fillCircle(x, y, radius, this.basaltPainter, this.hullRects(false));
  }

  private fillEarth(x: number, y: number, radius: number): void {
    this.state.terrain.fillCircle(x, y, radius, this.dirtPainter, this.hullRects(false));
    this.noteEdit(x - radius, x + radius);
  }

  /** Tracks the x span of recent terrain edits (for dirtFall events). */
  private noteEdit(x0: number, x1: number): void {
    if (x0 < this.dirtX0) this.dirtX0 = x0;
    if (x1 > this.dirtX1) this.dirtX1 = x1;
  }

  // =====================================================================================
  // Crates (+1 bonus shot)
  // =====================================================================================

  /**
   * At turnEnd: the finale is crate-free. Once CRATE_CUTOFF_SHOTS or fewer shots remain, crates still on
   * the field fizzle out (so the game length is final and the announced last shot really is the last);
   * before that a new supply drop may fall.
   */
  private updateCrates(): void {
    const st = this.state;
    if (shotsLeft(st.tanks[0]) + shotsLeft(st.tanks[1]) > CRATE_CUTOFF_SHOTS) { this.maybeSpawnCrate(); return; }
    for (const c of st.crates) {
      if (c.amount <= 0) continue;
      this.emit({ type: 'fizzle', weapon: c.weapon, x: c.x, y: c.y - CRATE_SIZE / 2 });
      c.amount = 0;
    }
    st.crates.length = 0;
  }

  private maybeSpawnCrate(): void {
    const st = this.state;
    // No supply drops in deep space (Gravity Well).
    if (!st.config.crates || st.config.mode === 'gravity' || st.crates.length >= MAX_CRATES || this.cratesSpawned >= CRATES_PER_GAME) return;
    if (shotsLeft(st.tanks[0]) + shotsLeft(st.tanks[1]) <= CRATE_CUTOFF_SHOTS) return;
    if (!this.rng.chance(CRATE_CHANCE_PER_TURN)) return;
    const weapon = this.rng.pick(CRATE_WEAPONS);
    let x = -1;
    for (let k = 0; k < 16 && x < 0; k++) {
      const cx = this.rng.range(90, WORLD_W - 90);
      let ok = true;
      for (const t of st.tanks) if (Math.abs(cx - t.x) < 120) ok = false;
      for (const c of st.crates) if (Math.abs(cx - c.x) < 60) ok = false;
      if (ok) x = Math.round(cx);
    }
    if (x < 0) return;
    const c: CrateState = {
      id: st.nextId++, x, y: -30, vy: CRATE_FALL_SPEED, weapon, amount: 1, landed: false, parachute: 1, sway: 0, age: 0,
    };
    st.crates.push(c);
    this.cratesSpawned++;
    this.emit({ type: 'crate', phase: 'spawn', id: c.id, x: c.x, y: c.y, weapon, amount: c.amount, by: null });
  }

  private crateStep(h: number): void {
    const st = this.state;
    const terrain = st.terrain;
    const half = CRATE_SIZE * 0.4;
    for (const c of st.crates) {
      c.age += h;
      const supported = terrain.isSolid(c.x - half, c.y + 0.5) || terrain.isSolid(c.x, c.y + 0.5) || terrain.isSolid(c.x + half, c.y + 0.5);
      if (c.landed) {
        c.parachute = Math.max(0, c.parachute - h / 0.6);
        c.sway = damp(c.sway, 0, 8, h);
        if (!supported) { c.landed = false; c.parachute = 0; c.vy = 0; }
        continue;
      }
      if (c.parachute > 0) {
        c.vy = CRATE_FALL_SPEED;
        c.sway = Math.sin(c.age * 1.9) * 0.2 + Math.sin(c.age * 0.7 + c.id) * 0.06;
      } else {
        c.vy = Math.min(c.vy + st.gravity * h, 900);
        c.sway = damp(c.sway, 0, 6, h);
      }
      const ny = c.y + c.vy * h;
      let rest = terrain.h;
      if (c.y >= -1) {
        rest = Math.min(terrain.surfaceY(c.x - half, c.y), terrain.surfaceY(c.x, c.y), terrain.surfaceY(c.x + half, c.y));
      }
      if (rest <= ny) {
        c.y = Math.max(c.y, rest);
        c.vy = 0;
        c.landed = true;
        this.emit({ type: 'crate', phase: 'land', id: c.id, x: c.x, y: c.y, weapon: c.weapon, amount: c.amount, by: null });
      } else {
        c.y = ny;
      }
      if (c.y > WORLD_H + 50) c.amount = -1; // fell out of the world
    }
    for (const t of st.tanks) this.collectCratesByTank(t);
    compactCrates(st.crates);
  }

  private collectCrate(c: CrateState, by: PlayerIndex): void {
    if (c.amount <= 0) return;
    const t = this.state.tanks[by];
    t.ammo[c.weapon] = (t.ammo[c.weapon] || 0) + c.amount;
    this.lastShotAnnounced = false; // the game goes on: the real final shot gets its own announcement
    this.emit({ type: 'crate', phase: 'collect', id: c.id, x: c.x, y: c.y, weapon: c.weapon, amount: c.amount, by });
    c.amount = 0;
  }

  private collectCratesByTank(t: TankState): void {
    for (const c of this.state.crates) {
      if (c.amount > 0 && Math.abs(c.x - t.x) < TANK_HALF_WIDTH + CRATE_SIZE / 2 &&
        c.y > t.y - TANK_HULL_HEIGHT - 4 && c.y - CRATE_SIZE < t.y + 2) this.collectCrate(c, t.index);
    }
  }

  private collectCratesRect(x0: number, y0: number, x1: number, y1: number, owner: PlayerIndex): void {
    const crates = this.state.crates;
    for (const c of crates) {
      if (c.x + CRATE_SIZE / 2 > x0 && c.x - CRATE_SIZE / 2 < x1 && c.y > y0 && c.y - CRATE_SIZE < y1) this.collectCrate(c, owner);
    }
    compactCrates(crates);
  }

  private projectileCrates(p: ProjectileState): void {
    for (const c of this.state.crates) {
      if (c.amount > 0 && Math.abs(p.x - c.x) < CRATE_SIZE / 2 + 3 && p.y > c.y - CRATE_SIZE - 3 && p.y < c.y + 3) {
        this.collectCrate(c, p.owner);
      }
    }
    compactCrates(this.state.crates);
  }

  // =====================================================================================
  // Controls
  // =====================================================================================

  setPaused(paused: boolean): void {
    this.state.paused = paused;
    if (paused) this.moveIntent = 0;
  }

  canControl(): boolean {
    const st = this.state;
    return st.phase === 'aiming' && !st.paused && !this.isCpu(st.activePlayer);
  }

  setAngle(deg: number): void {
    if (!this.canControl() || !(deg === deg)) return;
    this.active().angle = round1(clamp(deg, 0, 180));
  }

  adjustAngle(delta: number): void {
    if (this.canControl()) this.setAngle(this.active().angle + delta);
  }

  setPower(power: number): void {
    if (!this.canControl() || !(power === power)) return;
    this.active().power = round1(clamp(power, 0, 100));
  }

  adjustPower(delta: number): void {
    if (this.canControl()) this.setPower(this.active().power + delta);
  }

  setMove(dir: -1 | 0 | 1): void {
    if (!this.canControl()) { if (dir === 0) this.moveIntent = 0; return; }
    this.moveIntent = dir;
  }

  selectWeapon(id: WeaponId): void {
    if (!this.canControl()) return;
    this.pickWeapon(this.state.activePlayer, id);
  }

  cycleWeapon(dir: 1 | -1): void {
    if (!this.canControl()) return;
    const t = this.active();
    const order = weaponOrder(this.state.config.mode);
    const n = order.length;
    let i = order.indexOf(t.weapon);
    for (let k = 0; k < n; k++) {
      i = (i + dir + n) % n;
      if (t.ammo[order[i]] > 0) { this.pickWeapon(t.index, order[i]); return; }
    }
  }

  fire(): boolean {
    if (!this.canControl()) return false;
    return this.fireActive();
  }

  private active(): TankState {
    return this.state.tanks[this.state.activePlayer];
  }

  private pickWeapon(player: PlayerIndex, id: WeaponId): void {
    const t = this.state.tanks[player];
    if (!WEAPONS[id] || !(t.ammo[id] > 0) || t.weapon === id) return;
    t.weapon = id;
    this.emit({ type: 'weaponSelect', player, weapon: id });
  }

  private fireActive(): boolean {
    const st = this.state;
    if (st.phase !== 'aiming') return false;
    const player = st.activePlayer;
    const t = st.tanks[player];
    if (!(t.ammo[t.weapon] > 0)) {
      const next = nextAvailable(t, t.weapon, st.config.mode);
      if (!(t.ammo[next] > 0)) return false; // nothing left to fire (turns are skipped before this)
      t.weapon = next;
    }
    const weapon = t.weapon;
    const w = WEAPONS[weapon];
    t.ammo[weapon]--;
    this.moveIntent = 0;
    if (t.moveDir !== 0) this.setMoveDir(t, 0);
    t.stats.shots++;
    t.recoil = 1;
    st.cpuThinking = false;
    this.cpu.stage = CPU_DONE;
    this.memory[player].shots++;
    this.hitThisShot[0] = this.hitThisShot[1] = false;
    this.resetShot(player, true);
    const m = muzzlePoint(t);
    this.emit({ type: 'fire', player, weapon, x: m.x, y: m.y, angle: t.angle, power: t.power });
    if (!this.lastShotAnnounced && shotsLeft(st.tanks[0]) + shotsLeft(st.tanks[1]) === 0) {
      this.lastShotAnnounced = true;
      this.emit({ type: 'lastShot', player, weapon });
    }
    this.paths[player].length = 0;
    if (w.instant) {
      applyUtility(this.ctx, player, weapon);
      this.trackId = -1;
      this.setPhase('settle');
      return true;
    }
    const v = muzzleVelocity(t.angle, t.power);
    const mode = w.projectile.style === 'beacon' ? 'beacon' : 'ballistic';
    const p = this.spawnProjectile(weapon, player, m.x, m.y, v.x, v.y, mode, false);
    p.data.v0 = Math.hypot(v.x, v.y); // launch speed (Comet damage scaling; renderers: speed ratio)
    this.trackId = p.id;
    this.trackAcc = 0;
    this.trackX = m.x;
    this.trackY = m.y;
    this.paths[player].push({ x: m.x, y: m.y });
    this.setPhase('flight');
    return true;
  }

  // =====================================================================================
  // Aim guide & shot paths
  // =====================================================================================

  aimGuide(maxLength: number): Vec2[] {
    const out = this.guideOut;
    out.length = 0;
    const st = this.state;
    const t = st.tanks[st.activePlayer];
    const w = WEAPONS[t.weapon];
    if (w.instant || !(maxLength > 0)) return out;
    // Gravity Well: the guide shows the launch, not the landing (reading the field is the skill).
    if (st.config.mode === 'gravity') maxLength = Math.min(maxLength, GRAVITY_AIM_GUIDE_MAX);
    const m = muzzlePoint(t);
    const v = muzzleVelocity(t.angle, t.power);
    this.guideLen = 0;
    this.guideMax = maxLength;
    this.guideX = m.x;
    this.guideY = m.y;
    this.guideAcc = 0;
    this.pushGuide(m.x, m.y);
    this.targets.refresh(st.tanks);
    const maxAge = st.config.mode === 'gravity' ? PROJECTILE_MAX_AGE_GRAVITY : PROJECTILE_MAX_AGE;
    traceBallistic(st.terrain, this.targets, st.activePlayer, m.x, m.y, v.x, v.y,
      windAccel(w, st.wind), gravityAccel(w, st.gravity), maxAge, this.guideTrace, MAX_SUBSTEP, 1, this.guideSample,
      st.bodies, w.bodyPull);
    // End exactly where the shot would stop (contact point or first point beyond the world).
    const r = this.guideTrace;
    const last = out[out.length - 1];
    const ex = this.guideLen < this.guideMax ? r.x : this.guideX, ey = this.guideLen < this.guideMax ? r.y : this.guideY;
    if (last.x !== ex || last.y !== ey) this.pushGuide(ex, ey);
    return out;
  }

  private readonly guideSample = (x: number, y: number): boolean => {
    const d = Math.hypot(x - this.guideX, y - this.guideY);
    this.guideX = x;
    this.guideY = y;
    this.guideLen += d;
    this.guideAcc += d;
    if (this.guideAcc >= GUIDE_SPACING) {
      this.guideAcc = 0;
      this.pushGuide(x, y);
    }
    return this.guideLen < this.guideMax;
  };

  private pushGuide(x: number, y: number): void {
    const out = this.guideOut;
    let v = this.guidePool[out.length];
    if (!v) { v = { x: 0, y: 0 }; this.guidePool.push(v); }
    v.x = x;
    v.y = y;
    out.push(v);
  }

  lastShotPath(player: PlayerIndex): readonly Vec2[] {
    return this.paths[player] ?? [];
  }

  private trackPath(p: ProjectileState): void {
    const d = Math.hypot(p.x - this.trackX, p.y - this.trackY);
    this.trackX = p.x;
    this.trackY = p.y;
    this.trackAcc += d;
    const dead = isDead(p);
    if (this.trackAcc >= PATH_SPACING || dead) {
      this.trackAcc = 0;
      const path = this.paths[p.owner];
      if (path.length < 4000) path.push({ x: p.x, y: p.y });
    }
    if (dead) this.trackId = -1;
  }

  // =====================================================================================
  // CPU driver
  // =====================================================================================

  private cpuUpdate(dt: number): void {
    const st = this.state;
    const player = st.activePlayer;
    const t = st.tanks[player];
    const cpu = this.cpu;
    const difficulty = st.config.players[player].difficulty;
    cpu.t += dt;
    switch (cpu.stage) {
      case CPU_PLAN: {
        if (cpu.t < 0.25) return; // a short beat before "thinking"
        // Plan against where both tanks will actually be: wait for falls, slides and collapses to finish
        // (they normally finished in settle), and never wait forever.
        if (!this.tanksAtRest()) {
          if (cpu.t < CPU_REST_WAIT) return;
          this.forceGround();
        }
        const plan = planShot(st, player, difficulty, this.aiRng, this.memory[player], !cpu.drove);
        cpu.plan = plan;
        cpu.t = 0;
        if (plan.drive && Math.abs(plan.drive) > 4 && t.fuel > 8 && !cpu.drove) {
          cpu.stage = CPU_DRIVE;
          cpu.drove = true;
          cpu.driveTarget = clamp(t.x + plan.drive, MIN_TANK_X, MAX_TANK_X);
          return;
        }
        this.pickWeapon(player, plan.weapon);
        cpu.a0 = t.angle;
        cpu.p0 = t.power;
        cpu.stage = CPU_AIM;
        return;
      }
      case CPU_DRIVE: {
        const left = cpu.driveTarget - t.x;
        const done = Math.abs(left) < 1.5 || t.fuel <= 0 || cpu.t > 4.5 || (cpu.t > 0.3 && t.moveDir === 0 && !t.airborne);
        if (!done) { this.moveIntent = left > 0 ? 1 : -1; return; }
        this.moveIntent = 0;
        cpu.stage = CPU_PLAN;
        cpu.t = 0.25;
        return;
      }
      case CPU_AIM: {
        const plan = cpu.plan;
        if (!plan) { cpu.stage = CPU_PLAN; return; }
        const k = Math.min(1, cpu.t / plan.thinkTime);
        const e = easeOutBack(k, 1.15);
        t.angle = round1(clamp(cpu.a0 + (plan.angle - cpu.a0) * e, 0, 180));
        const kp = Math.min(1, cpu.t / (plan.thinkTime * 0.85));
        t.power = round1(clamp(cpu.p0 + (plan.power - cpu.p0) * easeOutBack(kp, 1.3), 0, 100));
        if (k >= 1) {
          t.angle = plan.angle;
          t.power = plan.power;
          cpu.stage = CPU_HOLD;
          cpu.t = 0;
        }
        return;
      }
      case CPU_HOLD:
        if (cpu.t >= 0.22) this.fireActive();
        return;
      default:
        return;
    }
  }
}

const flipMode = (m: GameMode): GameMode => (m === 'gravity' ? 'classic' : 'gravity');

/** The mode's display order: its arsenal, then any other weapon (bonus shots of the other arsenal). */
function weaponOrder(mode: GameMode): readonly WeaponId[] {
  const order = arsenalFor(mode);
  return order.length === ALL_WEAPON_IDS.length ? order : [...order, ...ALL_WEAPON_IDS.filter(id => !order.includes(id))];
}

/** The next weapon with shots left after `from` in display order (wrapping), or `from` when none. */
function nextAvailable(t: TankState, from: WeaponId, mode: GameMode): WeaponId {
  const list = availableWeapons(t, mode);
  if (list.length === 0) return from;
  const order = weaponOrder(mode);
  const i = order.indexOf(from);
  for (const id of list) if (order.indexOf(id) > i) return id;
  return list[0];
}

/** Removes dead entries in place (stable order, no allocation). */
function compact<T extends { data: Record<string, number> }>(arr: T[]): void {
  let j = 0;
  for (let i = 0; i < arr.length; i++) if (arr[i].data.dead !== 1) arr[j++] = arr[i];
  arr.length = j;
}

function compactCrates(arr: CrateState[]): void {
  let j = 0;
  for (let i = 0; i < arr.length; i++) if (arr[i].amount > 0) arr[j++] = arr[i];
  arr.length = j;
}
