/**
 * The arsenal. This file is the single source of truth for weapon data; behaviour
 * lives in src/sim/weapons.ts, visuals in src/render, sounds in src/audio, all keyed by id.
 * Behaviour notes on each entry describe exactly what the simulation must do.
 */

import type { ArsenalSize, GameMode } from './types.ts';
import { Rng, hashInt } from './rng.ts';

export type WeaponId =
  | 'ember' | 'thunderhead' | 'trident' | 'starfall' | 'skipper' | 'ricochet'
  | 'burrower' | 'seeker' | 'magma' | 'tesla' | 'singularity' | 'sunbeam'
  | 'earthmaker' | 'faultline' | 'fireworks' | 'aegis' | 'blink' | 'comet'
  | 'meteor' | 'domino' | 'hydra' | 'acid' | 'rampart' | 'caldera' | 'sinkhole';

export type WeaponCategory = 'shell' | 'cluster' | 'trick' | 'elemental' | 'terrain' | 'utility';
export type ProjectileStyle = 'shell' | 'heavy' | 'spike' | 'orb' | 'disc' | 'missile' | 'glob' | 'beacon' | 'comet'
  | 'flask' | 'block' | 'tile' | 'bomb' | 'rock' | 'none';
export type TrailStyle = 'smoke' | 'fire' | 'glow' | 'spark' | 'electric' | 'void' | 'rainbow' | 'comet' | 'acid' | 'dust' | 'ash' | 'none';
export type ExplosionKind = 'standard' | 'heavy' | 'small' | 'electric' | 'fire' | 'void' | 'beam' | 'dirt' | 'firework' | 'acid' | 'meteor' | 'none';
export type SoundProfile = 'thump' | 'boom' | 'heavy' | 'pop' | 'zap' | 'whoosh' | 'chime' | 'drill' | 'hiss' | 'rumble';

export interface WeaponDef {
  id: WeaponId;
  name: string;
  /** Short punchy line for UI cards. */
  tagline: string;
  description: string;
  category: WeaponCategory;
  /** Shots at the start of a game (score mode: every weapon is fired once; crates add bonus shots). */
  ammo: number;
  /** Peak damage (= points scored) of the primary blast on a direct hit. 0 = harmless. */
  damage: number;
  /** Primary blast / crater radius (world units). */
  radius: number;
  /** Main colour and glow colour (hex), shared by projectile, effects and UI. */
  color: string;
  glow: string;
  projectile: { style: ProjectileStyle; size: number; trail: TrailStyle; spin?: boolean };
  /** Multipliers applied to gravity and wind while this weapon's projectiles fly. */
  gravityScale: number;
  windScale: number;
  explosion: ExplosionKind;
  sound: SoundProfile;
  /** Utility weapons resolve instantly without a projectile (and still use the turn). */
  instant: boolean;
  /** Can be found inside supply crates. */
  inCrates: boolean;
  /** Relative preference for the CPU opponent (0 = CPU uses special logic or never). */
  aiWeight: number;
  /**
   * Gravity weight in Gravity Well games: multiplier on the celestial bodies' pull (1 = normal; heavy
   * shells < 1 bend less, light ones > 1 bend more). Shown in the weapon picker.
   */
  bodyPull: number;
  /** Behaviour tuning; each key is documented in the entry's comment. */
  params: Readonly<Record<string, number>>;
}

type Def = Omit<WeaponDef, 'id' | 'bodyPull'>;

/** Gravity weights (see WeaponDef.bodyPull). */
export const BODY_PULL: Record<WeaponId, number> = {
  ember: 1, thunderhead: 0.6, trident: 1.2, starfall: 1.45, skipper: 1.25, ricochet: 1.1,
  burrower: 0.85, seeker: 0.75, magma: 1, tesla: 1, singularity: 0.5, sunbeam: 1,
  earthmaker: 0.9, faultline: 0.7, fireworks: 1.15, aegis: 1, blink: 1.3, comet: 1,
  meteor: 0.9, domino: 1, hydra: 1.15, acid: 1.1, rampart: 0.8, caldera: 0.85, sinkhole: 0.8,
};
const W = <T extends Record<WeaponId, Def>>(defs: T): Record<WeaponId, WeaponDef> => {
  const out = {} as Record<WeaponId, WeaponDef>;
  for (const id of Object.keys(defs) as WeaponId[]) out[id] = { id, bodyPull: BODY_PULL[id], ...defs[id] };
  return out;
};

export const WEAPONS: Record<WeaponId, WeaponDef> = W({
  /** Plain ballistic shell. */
  ember: {
    name: 'Ember Shell', tagline: 'Old reliable', category: 'shell',
    description: 'A dependable high-explosive round with a tidy blast.',
    ammo: 1, damage: 30, radius: 42, color: '#ffb347', glow: '#ff7a1a',
    projectile: { style: 'shell', size: 5, trail: 'smoke' }, gravityScale: 1, windScale: 1,
    explosion: 'standard', sound: 'boom', instant: false, inCrates: false, aiWeight: 1, params: {},
  },
  /** Heavy ballistic shell: bigger blast, slightly heavier and less affected by wind. */
  thunderhead: {
    name: 'Thunderhead', tagline: 'Bring the house down', category: 'shell',
    description: 'A dense, heavy round. Enormous blast, enormous crater.',
    ammo: 1, damage: 50, radius: 95, color: '#ff5a36', glow: '#ff2d12',
    projectile: { style: 'heavy', size: 8, trail: 'fire' }, gravityScale: 1.08, windScale: 0.8,
    explosion: 'heavy', sound: 'heavy', instant: false, inCrates: true, aiWeight: 1.6, params: {},
  },
  /**
   * At the apex (vy changes from negative to non-negative) the shell is replaced by `fragments`
   * fragment shells at the same position; fragment i gets vx += (i - (n-1)/2) * spread and keeps vy.
   * Each fragment explodes on contact with full `damage`/`radius`.
   */
  trident: {
    name: 'Trident', tagline: 'Three for one', category: 'cluster',
    description: 'Splits into three diverging shells at the top of its arc.',
    ammo: 1, damage: 22, radius: 30, color: '#6ff3ff', glow: '#19d3ff',
    projectile: { style: 'spike', size: 5, trail: 'glow' }, gravityScale: 1, windScale: 1,
    explosion: 'standard', sound: 'pop', instant: false, inCrates: true, aiWeight: 1.2,
    params: { fragments: 3, spread: 75 },
  },
  /**
   * At the apex bursts into `fragments` starlets: fragment i gets
   * vx += (i - (n-1)/2) * spread + small deterministic jitter, vy = -upKick * (0.6..1).
   * Each starlet: `damage`/`radius` small blasts (explosion kind 'small').
   */
  starfall: {
    name: 'Starfall', tagline: 'Make a wish', category: 'cluster',
    description: 'Bursts at its peak into a glittering rain of nine starlets.',
    ammo: 1, damage: 12, radius: 20, color: '#ffe66d', glow: '#fff3b0',
    projectile: { style: 'orb', size: 6, trail: 'spark' }, gravityScale: 1, windScale: 1,
    explosion: 'small', sound: 'pop', instant: false, inCrates: true, aiWeight: 1.1,
    params: { fragments: 9, spread: 46, upKick: 60 },
  },
  /**
   * On ground contact (not a tank) while bounces < `bounces`: small blast (bounceDamage, bounceRadius,
   * explosion kind 'small'), then bounce: vy = -|vy| * restitution, vx *= friction. Final contact or any
   * tank contact: full blast.
   */
  skipper: {
    name: 'Skipstone', tagline: 'Hop, skip, kaboom', category: 'trick',
    description: 'Skips off the ground up to three times, popping on every bounce.',
    ammo: 1, damage: 32, radius: 42, color: '#a6ff6e', glow: '#5dff3a',
    projectile: { style: 'disc', size: 6, trail: 'glow', spin: true }, gravityScale: 1, windScale: 1,
    explosion: 'standard', sound: 'pop', instant: false, inCrates: false, aiWeight: 0.7,
    params: { bounces: 3, bounceDamage: 9, bounceRadius: 18, restitution: 0.62, friction: 0.82 },
  },
  /**
   * Reflects its velocity about the terrain surface normal (v' = (v - 2(v·n)n) * restitution) with no blast,
   * up to `bounces` times; detonates on the next terrain contact after that, or on any tank contact.
   */
  ricochet: {
    name: 'Ricochet', tagline: 'Bank it in', category: 'trick',
    description: 'Rebounds off the terrain up to four times before detonating. Trick-shot heaven.',
    ammo: 1, damage: 34, radius: 38, color: '#d29bff', glow: '#a259ff',
    projectile: { style: 'orb', size: 6, trail: 'glow' }, gravityScale: 1, windScale: 1,
    explosion: 'standard', sound: 'zap', instant: false, inCrates: false, aiWeight: 0.6,
    params: { bounces: 4, restitution: 0.8 },
  },
  /**
   * On terrain contact switches to drill mode: keeps its current direction at `drillSpeed` (no gravity/wind),
   * carving a tunnel of `tunnelRadius`. Detonates after travelling `drillDistance` underground, when it
   * pops back out into open air after >20 px of drilling, on tank contact, or on reaching bedrock.
   */
  burrower: {
    name: 'Burrower', tagline: 'Dig deep', category: 'trick',
    description: 'Drills through solid ground, then erupts from below. Hills are no shelter.',
    ammo: 1, damage: 42, radius: 68, color: '#e8a85a', glow: '#ffb35c',
    projectile: { style: 'spike', size: 6, trail: 'smoke' }, gravityScale: 1, windScale: 1,
    explosion: 'heavy', sound: 'drill', instant: false, inCrates: true, aiWeight: 1,
    params: { drillDistance: 170, tunnelRadius: 9, drillSpeed: 260 },
  },
  /**
   * Ballistic until the apex, then homes: rotates its velocity toward the enemy tank centre by at most
   * `turnRate` rad/s, keeping speed (gravity no longer applies while homing; wind does not apply).
   */
  seeker: {
    name: 'Seeker', tagline: 'It knows where you live', category: 'trick',
    description: 'After reaching its peak, locks on and steers toward the enemy.',
    ammo: 1, damage: 36, radius: 40, color: '#ff4d6d', glow: '#ff1f4b',
    projectile: { style: 'missile', size: 6, trail: 'fire' }, gravityScale: 1, windScale: 1,
    explosion: 'standard', sound: 'boom', instant: false, inCrates: true, aiWeight: 1.3,
    params: { turnRate: 2.6 },
  },
  /**
   * Impact blast (kind 'fire') plus `droplets` lava hazards sprayed upward (vx ±160, vy -120..-320).
   * Lava falls ballistically, then slides downhill along the surface and comes to rest in hollows.
   * Lava touching a tank keeps it on fire (BURN_DAMAGE points every BURN_TICK for as long as it touches,
   * then BURN_AFTER_LAVA s more; see the burning constants), and the fire blast lights a tank it reaches.
   * After `lavaLife` seconds a droplet cools into a small basalt blob (terrain fill, radius 3).
   */
  magma: {
    name: 'Magma Bloom', tagline: 'The floor is lava', category: 'elemental',
    description: 'Splashes molten rock that flows downhill and scorches anything it touches.',
    ammo: 1, damage: 14, radius: 30, color: '#ff6a00', glow: '#ffb000',
    projectile: { style: 'glob', size: 7, trail: 'fire' }, gravityScale: 1, windScale: 1,
    explosion: 'fire', sound: 'boom', instant: false, inCrates: true, aiWeight: 1.1,
    params: { droplets: 16, lavaLife: 4.5 },
  },
  /**
   * Impact blast (kind 'electric') plus a 'tesla' hazard at the impact point. Every `pulseInterval` s,
   * `pulses` times: emits a 'lightning' event to every tank within `arcRange` (dealing `arcDamage`,
   * ignoring terrain cover) and 2–3 cosmetic ground arcs.
   */
  tesla: {
    name: 'Tesla Orb', tagline: 'Shockingly effective', category: 'elemental',
    description: 'Charges up on impact, arcing lightning into every tank nearby. Cover will not help.',
    ammo: 1, damage: 10, radius: 26, color: '#7af0ff', glow: '#38b6ff',
    projectile: { style: 'orb', size: 7, trail: 'electric' }, gravityScale: 1, windScale: 1,
    explosion: 'electric', sound: 'zap', instant: false, inCrates: true, aiWeight: 1,
    params: { arcRange: 210, arcDamage: 9, pulses: 3, pulseInterval: 0.38 },
  },
  /**
   * On impact opens a 'singularity' hazard (10 px above the impact point) for `duration` s. Its radius grows
   * to `maxRadius` (ease-out), carving terrain every step. Tanks within `pullRadius` slide toward it at up
   * to `pullSpeed` px/s (stopping at obstacles too steep to climb). At the end it collapses: blast with
   * `damage`/`radius` (kind 'void').
   */
  singularity: {
    name: 'Singularity', tagline: 'Lights out', category: 'elemental',
    description: 'Opens a tiny black hole that devours the ground around it, then collapses.',
    ammo: 1, damage: 44, radius: 66, color: '#b388ff', glow: '#7c4dff',
    projectile: { style: 'orb', size: 8, trail: 'void' }, gravityScale: 0.9, windScale: 0.6,
    explosion: 'void', sound: 'whoosh', instant: false, inCrates: true, aiWeight: 1.2,
    params: { duration: 1.6, maxRadius: 76, pullRadius: 230, pullSpeed: 46 },
  },
  /**
   * The beacon lands and plants itself; a 'beam' hazard charges for `chargeTime` s, then fires for
   * `beamTime` s: carves the column [x - halfWidth, x + halfWidth] from the top of the world down to
   * (surface + depth), progressively. Tanks whose hull overlaps the column take `damage` once
   * (scaled 0.5..1 by overlap).
   */
  sunbeam: {
    name: 'Sunbeam', tagline: 'Call it down', category: 'elemental',
    description: 'Marks the ground where it lands. Moments later a beam from orbit carves a deep trench.',
    ammo: 1, damage: 56, radius: 30, color: '#fff27a', glow: '#ffd400',
    projectile: { style: 'beacon', size: 5, trail: 'glow' }, gravityScale: 1, windScale: 1,
    explosion: 'beam', sound: 'chime', instant: false, inCrates: true, aiWeight: 1.3,
    params: { chargeTime: 0.9, beamTime: 0.75, halfWidth: 30, depth: 240 },
  },
  /**
   * On impact fills air inside a circle of `moundRadius` centred on the impact point with loose dirt (never
   * inside tank hulls); the unsupported part then collapses naturally into a mound. No damage.
   */
  earthmaker: {
    name: 'Earthmaker', tagline: 'Build a wall', category: 'terrain',
    description: 'Raises a towering heap of earth. Block a shot, or bury a rival.',
    ammo: 1, damage: 0, radius: 92, color: '#d2a86b', glow: '#f0c98a',
    projectile: { style: 'glob', size: 7, trail: 'smoke' }, gravityScale: 1, windScale: 1,
    explosion: 'dirt', sound: 'thump', instant: false, inCrates: false, aiWeight: 0.4,
    params: { moundRadius: 92 },
  },
  /**
   * Impact blast plus a 'quake' hazard: a seismic front travels along the surface in both directions at
   * `waveSpeed`; every `spacing` px it triggers an eruption blast at the surface (eruptionDamage,
   * eruptionRadius, kind 'small'), `eruptions` per side.
   */
  faultline: {
    name: 'Faultline', tagline: 'Feel the ground shake', category: 'elemental',
    description: 'Sends a seismic wave rippling across the surface, erupting as it goes.',
    ammo: 1, damage: 16, radius: 30, color: '#ffa26b', glow: '#ff7b29',
    projectile: { style: 'heavy', size: 7, trail: 'smoke' }, gravityScale: 1, windScale: 1,
    explosion: 'standard', sound: 'heavy', instant: false, inCrates: true, aiWeight: 1,
    params: { eruptions: 4, spacing: 60, eruptionDamage: 14, eruptionRadius: 26, waveSpeed: 420 },
  },
  /**
   * Impact blast (kind 'firework') plus `stars` star fragments flung outward and upward at `starSpeed`
   * (angles spread over the upper half-circle); each explodes after `starDelay` s or on contact with
   * `starDamage`/`starRadius`, each tinted a different hue (data.hue).
   */
  fireworks: {
    name: 'Fireworks', tagline: 'Grand finale', category: 'cluster',
    description: 'Explodes in a dazzling multicolour burst of crackling stars.',
    ammo: 1, damage: 18, radius: 28, color: '#ff6bd6', glow: '#ff3fb8',
    projectile: { style: 'shell', size: 6, trail: 'rainbow' }, gravityScale: 1, windScale: 1,
    explosion: 'firework', sound: 'pop', instant: false, inCrates: true, aiWeight: 0.9,
    params: { stars: 7, starDamage: 8, starRadius: 18, starDelay: 0.5, starSpeed: 300 },
  },
  /** Instantly adds `shield` points: damage absorbed by the shield scores nothing for the rival. Lasts the game, does not stack above 60. Uses the turn. */
  aegis: {
    name: 'Aegis Shield', tagline: 'Not today', category: 'utility',
    description: 'Projects an energy barrier that soaks up the next 45 damage, denying your rival those points. Uses your turn.',
    ammo: 1, damage: 0, radius: 0, color: '#6ee7ff', glow: '#3dd8ff',
    projectile: { style: 'none', size: 0, trail: 'none' }, gravityScale: 1, windScale: 1,
    explosion: 'none', sound: 'chime', instant: true, inCrates: true, aiWeight: 0, params: { shield: 45 },
  },
  /**
   * Fires a beacon; where it first touches terrain the firing tank teleports (to the surface at that x,
   * clamped to the playable area). Off-world beacons fizzle. Touching a tank also fizzles.
   */
  blink: {
    name: 'Blink Beacon', tagline: 'Now you see me', category: 'utility',
    description: 'Fire a beacon and warp your tank to wherever it lands.',
    ammo: 1, damage: 0, radius: 0, color: '#a0ffef', glow: '#4dfff0',
    projectile: { style: 'beacon', size: 5, trail: 'glow' }, gravityScale: 1, windScale: 1,
    explosion: 'none', sound: 'whoosh', instant: false, inCrates: true, aiWeight: 0, params: {},
  },
  /**
   * Gravity Well weapon (replaces Faultline there). A normal ballistic projectile whose blast damage scales
   * with its PEAK flight speed relative to its launch speed: damage x clamp(vmax / launch, minScale, maxScale)
   * (p.data.vmax). The bodies are static, so impact speed depends only on where the shot starts and ends;
   * the peak speed of a deep, close swing-by through a well is what supercharges it.
   */
  comet: {
    name: 'Comet', tagline: 'Faster hits harder', category: 'trick',
    description: 'An icy comet whose blast grows with the top speed it reaches. Dive it close past a planet to supercharge it.',
    ammo: 1, damage: 30, radius: 44, color: '#9ff3ff', glow: '#5fd7ff',
    projectile: { style: 'comet', size: 7, trail: 'comet' }, gravityScale: 1, windScale: 1,
    explosion: 'standard', sound: 'whoosh', instant: false, inCrates: false, aiWeight: 1.2,
    params: { minScale: 0.6, maxScale: 2.4 },
  },
  /**
   * Sky strike. The beacon flies like a normal shell; where it first touches terrain or a tank it plants and a
   * 'meteorCall' hazard starts: after `chargeTime` s it spawns `meteors` meteors spread evenly over `spanTime` s.
   * Meteor i appears just above the world top (y = -40) at x = markX + offset_i, the offsets spread evenly
   * across ±`spread` px with a small seeded jitter, and flies at `fallSpeed` px/s toward
   * (markX + offset_i × 0.35, markY) under normal gravity (and, in Gravity Well, the bodies' pull × bodyPull).
   * Meteors are projectiles of this weapon that explode on contact (`damage`/`radius`, kind 'meteor'); a tank
   * contact is a direct hit. The beacon deals no damage; a beacon that leaves the world or hits a body fizzles.
   */
  meteor: {
    name: 'Meteor Rain', tagline: 'Look up', category: 'cluster',
    description: 'Plants a beacon that calls down a shower of burning meteors around it.',
    ammo: 1, damage: 14, radius: 30, color: '#ff8a4c', glow: '#ff5a1f',
    projectile: { style: 'beacon', size: 5, trail: 'glow' }, gravityScale: 1, windScale: 1,
    explosion: 'meteor', sound: 'rumble', instant: false, inCrates: true, aiWeight: 1.1,
    params: { meteors: 6, chargeTime: 0.8, spanTime: 1.4, spread: 110, fallSpeed: 900 },
  },
  /**
   * Chain reaction. On contact: a blast (`damage`/`radius`), then a 'chain' hazard walks toward the rival: every
   * `interval` s the next link detonates `step` px further along x toward the rival tank's x (away from the
   * shooter when the rival is within 20 px), on the terrain surface: the topmost solid pixel within `climb` px
   * above or below the previous link, so it follows slopes, climbs ledges up to `climb` and stops at cliffs,
   * gaps and asteroid edges. Link k = 1..`links` blasts with round(`linkDamage` × (1 + `growth` × (k − 1))) and
   * radius `linkRadius` + 2(k − 1) (kind 'standard'). The chain also ends after a link damages the rival.
   * Emits 'chain' for every link (step 0 = the impact blast).
   */
  domino: {
    name: 'Domino', tagline: 'One leads to another', category: 'cluster',
    description: 'Its blast sets off a chain of explosions that marches across the ground toward your rival.',
    ammo: 1, damage: 18, radius: 30, color: '#f5f1e6', glow: '#ffd36b',
    projectile: { style: 'tile', size: 6, trail: 'spark', spin: true }, gravityScale: 1, windScale: 1,
    explosion: 'standard', sound: 'pop', instant: false, inCrates: true, aiWeight: 1,
    params: { links: 6, interval: 0.22, step: 48, climb: 90, linkDamage: 9, growth: 0.15, linkRadius: 22 },
  },
  /**
   * Nested cluster. On contact: a blast (`damage`/`radius`) that releases `heads` bomblets fanned around the
   * upward surface normal within ±`fan` degrees at `kick` px/s. Each bomblet explodes on contact
   * (`bombletDamage`/`bombletRadius`, kind 'small') and releases `subHeads` mini-bomblets (within ±0.75 × `fan`
   * at 0.7 × `kick`) that explode on contact (`miniDamage`/`miniRadius`, kind 'small') without splitting again.
   * Emits 'split' (count = bomblets released) at each generation.
   */
  hydra: {
    name: 'Hydra', tagline: 'Cut one, two grow back', category: 'cluster',
    description: 'Bursts into three bomblets, and every bomblet bursts into two more.',
    ammo: 1, damage: 16, radius: 30, color: '#4dffb0', glow: '#12d98a',
    projectile: { style: 'bomb', size: 7, trail: 'glow' }, gravityScale: 1, windScale: 1,
    explosion: 'standard', sound: 'pop', instant: false, inCrates: true, aiWeight: 1.1,
    params: { heads: 3, subHeads: 2, fan: 40, kick: 320, bombletDamage: 10, bombletRadius: 22, miniDamage: 7, miniRadius: 16 },
  },
  /**
   * Terrain shaper. On contact: a splash (`damage`/`radius`, kind 'acid', shallow crater) and an 'acid' hazard for
   * `life` s with `drips` drips starting at the splash. Every `tickInterval` s each drip dissolves terrain within
   * `eatRadius` (no scorch) and moves down the steepest descent at up to `dripSpeed` px/s; a drip with open air
   * below falls ballistically and keeps eating where it lands; drips leaving the world are removed. Dissolved
   * columns destabilize (classic collapse). A tank touched by a drip takes `tickDamage`, at most once per
   * `hitInterval` s per tank. Emits 'acid' (splash / drip / dry).
   */
  acid: {
    name: 'Acid Flask', tagline: 'Eats through anything', category: 'terrain',
    description: 'Shatters into corrosive acid that eats channels through the ground and burns anything it touches.',
    ammo: 1, damage: 10, radius: 24, color: '#b6ff3b', glow: '#7dff1a',
    projectile: { style: 'flask', size: 6, trail: 'acid', spin: true }, gravityScale: 1, windScale: 1,
    explosion: 'acid', sound: 'hiss', instant: false, inCrates: true, aiWeight: 0.9,
    params: { life: 3.2, drips: 8, eatRadius: 14, dripSpeed: 45, tickInterval: 0.12, tickDamage: 2, hitInterval: 0.3 },
  },
  /**
   * Terrain shaper (no blast, no crater, no damage). On contact a 'wall' hazard raises a solid stone wall
   * `thickness` px wide centred on the contact x, from the ground surface below the contact point up to
   * `height` px above it, growing over `riseTime` s, filled with makeStonePainter() and never inside a tank hull
   * (a tank standing there splits the wall). Afterwards it is ordinary terrain: it can be blasted, and in classic it
   * collapses if undermined. Emits 'wall' (rise / done).
   */
  rampart: {
    name: 'Rampart', tagline: 'Hold the line', category: 'terrain',
    description: 'Raises a tall stone wall where it lands. Block a lob, shelter your tank, wall in a rival.',
    ammo: 1, damage: 0, radius: 0, color: '#b9b2a6', glow: '#e8dcc6',
    projectile: { style: 'block', size: 7, trail: 'dust', spin: true }, gravityScale: 1, windScale: 1,
    explosion: 'none', sound: 'rumble', instant: false, inCrates: false, aiWeight: 0.3,
    params: { thickness: 26, height: 170, riseTime: 0.45 },
  },
  /**
   * Volcano. On contact: a blast (`damage`/`radius`, kind 'fire') and a basalt cone (`coneRadius` wide at the base,
   * `coneHeight` high, never inside tank hulls) raised over the crater; then an 'eruption' hazard for `duration` s
   * launches `bombs` lava bombs from the cone's tip at even intervals, each at a seeded angle within ±`fan`
   * degrees of vertical and a speed in [`bombSpeedMin`, `bombSpeedMax`]. Bombs are projectiles of this weapon
   * (bodies pull them in Gravity Well) that explode on contact (`bombDamage`/`bombRadius`, kind 'fire') and leave
   * `lavaDroplets` short-lived lava droplets (Magma Bloom lava, life 2 s). Every fire blast and the lava set the
   * tanks they reach on fire (see the burning constants). Emits 'eruption' (rise / burst / end).
   */
  caldera: {
    name: 'Caldera', tagline: 'Let it blow', category: 'elemental',
    description: 'Builds a small volcano where it lands, which erupts in a barrage of lava bombs.',
    ammo: 1, damage: 12, radius: 26, color: '#ff4b1f', glow: '#ff9a3c',
    projectile: { style: 'rock', size: 7, trail: 'ash' }, gravityScale: 1, windScale: 1,
    explosion: 'fire', sound: 'rumble', instant: false, inCrates: true, aiWeight: 1,
    params: { coneRadius: 40, coneHeight: 28, duration: 2.2, bombs: 7, fan: 55, bombSpeedMin: 380, bombSpeedMax: 520, bombDamage: 10, bombRadius: 22, lavaDroplets: 2 },
  },
  /**
   * Terrain shaper. On contact a 'sinkhole' hazard opens over `openTime` s, carving a funnel centred on the contact
   * x: `radius` px wide at the ground surface, narrowing to a point `depth` px below it (carves where
   * |dx| < radius × (1 − dy / depth)), from the centre outward; the surrounding columns then destabilize (classic:
   * overhanging edges cave in and tanks on them fall). A tank whose hull overlaps the core
   * (|dx| < radius × `coreFraction`) takes `damage` once. The opening emits a damage-free 'explosion' of kind 'dirt'.
   * Emits 'sinkhole' (open / end).
   */
  sinkhole: {
    name: 'Sinkhole', tagline: 'The ground gives way', category: 'terrain',
    description: 'Makes the ground swallow itself in a wide funnel. Anything standing on it goes down.',
    ammo: 1, damage: 24, radius: 100, color: '#8b6b4a', glow: '#c99a63',
    projectile: { style: 'heavy', size: 7, trail: 'dust' }, gravityScale: 1, windScale: 1,
    explosion: 'dirt', sound: 'rumble', instant: false, inCrates: true, aiWeight: 1,
    params: { openTime: 0.9, depth: 150, coreFraction: 0.45 },
  },
});

/** Display order for pickers. */
/** Classic arsenal and display order. */
export const WEAPON_ORDER: readonly WeaponId[] = [
  'ember', 'thunderhead', 'trident', 'starfall', 'hydra', 'fireworks', 'meteor', 'domino',
  'skipper', 'ricochet', 'burrower', 'seeker',
  'magma', 'caldera', 'tesla', 'singularity', 'sunbeam', 'faultline',
  'acid', 'sinkhole', 'earthmaker', 'rampart', 'aegis', 'blink',
];

/** Gravity Well arsenal: the Comet replaces Faultline (a ground-quake weapon that suits floating rocks poorly). */
export const GRAVITY_WEAPON_ORDER: readonly WeaponId[] = WEAPON_ORDER.map(id => (id === 'faultline' ? 'comet' : id));

/** Every weapon id (both arsenals). */
export const ALL_WEAPON_IDS: readonly WeaponId[] = [...WEAPON_ORDER, 'comet'];

/** The arsenal (and picker order) for a game mode. */
export function arsenalFor(mode: GameMode | undefined): readonly WeaponId[] {
  return mode === 'gravity' ? GRAVITY_WEAPON_ORDER : WEAPON_ORDER;
}

/** Crate contents (classic games only: there are no supply drops in deep space). */
export const CRATE_WEAPONS: readonly WeaponId[] = WEAPON_ORDER.filter(id => WEAPONS[id].inCrates);

/**
 * This game's weapons: the whole mode arsenal for 'all', otherwise a deterministic random deal of `size`
 * distinct weapons from it (both players get the same set), seeded by the match seed. The deal always covers
 * every category the arsenal has (shell, cluster, trick, elemental, terrain) and holds at most one utility
 * weapon for 10 (two for 15). Returned in the mode's display order.
 */
export function dealArsenal(mode: GameMode, size: ArsenalSize, seed: number): WeaponId[] {
  const pool = arsenalFor(mode);
  if (size === 'all' || size >= pool.length) return [...pool];
  const rng = new Rng(hashInt((seed ^ 0x5eeda25) >>> 0));
  const shuffled = [...pool];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  const maxUtility = size >= 15 ? 2 : 1;
  const picked = new Set<WeaponId>();
  for (const category of ['shell', 'cluster', 'trick', 'elemental', 'terrain'] as const) {
    const first = shuffled.find(id => WEAPONS[id].category === category);
    if (first) picked.add(first);
  }
  let utility = 0;
  for (const id of shuffled) {
    if (picked.size >= size) break;
    if (picked.has(id)) continue;
    if (WEAPONS[id].category === 'utility') {
      if (utility >= maxUtility) continue;
      utility++;
    }
    picked.add(id);
  }
  return pool.filter(id => picked.has(id));
}

/** One shot of every dealt weapon (default: the whole mode arsenal); 0 for everything else. */
export function startingAmmo(mode: GameMode = 'classic', dealt?: readonly WeaponId[]): Record<WeaponId, number> {
  const ammo = {} as Record<WeaponId, number>;
  for (const id of ALL_WEAPON_IDS) ammo[id] = 0;
  for (const id of dealt ?? arsenalFor(mode)) ammo[id] = WEAPONS[id].ammo;
  return ammo;
}
