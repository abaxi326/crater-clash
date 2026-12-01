/**
 * Seeded looks for celestial bodies: surface archetypes, palettes and atmosphere tints.
 * Purely visual; the simulation only knows kind / radius / seed / ring / tilt.
 */
import { hexToRgb, type RGB } from '../../core/color.ts';
import { Rng, hashInt } from '../../core/rng.ts';
import type { GravityBody } from '../../core/types.ts';

export type PlanetStyle = 'terran' | 'arid' | 'ice' | 'toxic' | 'lava';

export interface BodyLook {
  style: PlanetStyle | 'gas' | 'moon' | 'hole';
  /** Surface palette (low → high, or band colours for gas giants). */
  ramp: RGB[];
  /** Ocean colours (deep, shallow) for terran / toxic worlds. */
  ocean: [RGB, RGB] | null;
  /** Sea level in fbm units (-1..1); -2 = no oceans. */
  sea: number;
  /** Polar cap colour (null = none) and extent (|sin lat| above which caps start). */
  cap: RGB | null;
  capLat: number;
  /** Cloud cover 0..1. */
  clouds: number;
  /** Atmosphere tint and strength (rim + outer haze). */
  atmo: RGB;
  atmoStrength: number;
  /** Emissive colour on the night side (city lights / lava). */
  emit: RGB | null;
  /** Gas giants: storm colour; rings palette. */
  storm: RGB;
  ringRamp: RGB[];
  /** Hue used by gameplay hints (field rings) as a CSS colour. */
  hint: string;
  /** Axial tilt of surface detail (rad). */
  axis: number;
  /** Surface rotation speed in turns per second (sign = direction). */
  spin: number;
}

const P = (...hex: string[]): RGB[] => hex.map(h => hexToRgb(h));

interface PlanetPreset {
  ramp: string[];
  ocean?: [string, string];
  sea: number;
  cap?: string;
  capLat: number;
  clouds: number;
  atmo: string;
  atmoStrength: number;
  emit?: string;
  hint: string;
}

const PLANETS: Record<PlanetStyle, PlanetPreset> = {
  terran: {
    ramp: ['#d9c58f', '#7fa65a', '#4f7f3f', '#3d6534', '#7b6a4f', '#c9c2b4'],
    ocean: ['#0b2a63', '#2a7fbf'], sea: 0.02, cap: '#f2f7ff', capLat: 0.8, clouds: 0.55,
    atmo: '#6fb6ff', atmoStrength: 1, emit: '#ffc56b', hint: '#8fd0ff',
  },
  arid: {
    ramp: ['#5a2d1a', '#8a4526', '#b8673a', '#d9935a', '#efc08a', '#f7dcb4'],
    sea: -2, capLat: 0.9, cap: '#fff1de', clouds: 0.12,
    atmo: '#ffb07a', atmoStrength: 0.7, hint: '#ffbf8a',
  },
  ice: {
    ramp: ['#5f8fb3', '#8fbedb', '#c4e3f2', '#e9f6fc', '#ffffff'],
    sea: -2, capLat: 0.55, cap: '#ffffff', clouds: 0.25,
    atmo: '#a9e6ff', atmoStrength: 0.85, hint: '#b8eeff',
  },
  toxic: {
    ramp: ['#2d6b4f', '#4f9a5c', '#9ac45a', '#d6d36a', '#e9e7b0'],
    ocean: ['#2a0d4a', '#7a3fb0'], sea: 0.08, capLat: 0.92, clouds: 0.4,
    atmo: '#b9ff7a', atmoStrength: 0.9, hint: '#c8ff8f',
  },
  lava: {
    ramp: ['#1a0f12', '#2b1a1c', '#3d2624', '#56352c', '#6e4a3a'],
    sea: -2, capLat: 1, clouds: 0,
    atmo: '#ff6a3a', atmoStrength: 0.75, emit: '#ff7a2e', hint: '#ff9a6a',
  },
};

const GAS: { bands: string[]; storm: string; atmo: string; ring: string[]; hint: string }[] = [
  { bands: ['#7d4a2e', '#c98f5c', '#ead2a8', '#b3734a', '#f4e6c8', '#9b5d3a'], storm: '#c2452a', atmo: '#ffd9a8', ring: ['#c9b48f', '#efe1c0', '#8f7b5c'], hint: '#ffd9a8' },
  { bands: ['#b39a62', '#dcc690', '#f1e4bb', '#c8ae74', '#e8d9a8'], storm: '#f4ecd2', atmo: '#ffeab8', ring: ['#d9c79a', '#f7ecd0', '#a8946a'], hint: '#ffe9b8' },
  { bands: ['#1d3f8c', '#2f67c4', '#5fa3e6', '#244f9e', '#8fd0f2'], storm: '#e8f6ff', atmo: '#7fc8ff', ring: ['#9fb8d6', '#dbe8f6', '#6f87a8'], hint: '#8fd0ff' },
  { bands: ['#5a2a6e', '#a35aa8', '#e6a3c8', '#7e3f8f', '#f2d0e6'], storm: '#ffe1f0', atmo: '#f0a8ff', ring: ['#c9a3c8', '#f2dcef', '#8f6a92'], hint: '#f0b8ff' },
  { bands: ['#2b6e6a', '#4fb3a3', '#a8e6cf', '#36887f', '#dff5ea'], storm: '#f6fff2', atmo: '#9affe0', ring: ['#a8cfc4', '#e6f7f0', '#6f988e'], hint: '#a8ffe6' },
];

const PLANET_STYLES: readonly PlanetStyle[] = ['terran', 'arid', 'ice', 'toxic', 'lava'];

/** Per-game style / palette picks (body key → choice), dealt without replacement by assignLooks(). */
const dealt = new Map<string, { style?: PlanetStyle; gas?: number }>();
const dealKey = (b: GravityBody): string => `${b.id}:${b.seed}`;

/**
 * Deals planet styles and gas-giant palettes for one game's body set without replacement (a
 * shuffled deck seeded by the set), so siblings never share a look until the deck runs out.
 * Call once per body set before bodyLook(); every caller of bodyLook() then sees the same picks.
 */
export function assignLooks(bodies: readonly GravityBody[]): void {
  dealt.clear();
  let seed = 0x9e3779b1;
  for (const b of bodies) seed = hashInt(seed ^ b.seed);
  const rng = new Rng(seed);
  const styles: PlanetStyle[] = [], gas: number[] = [];
  const order = [...bodies].sort((a, c) => a.id - c.id);
  for (const b of order) {
    if (b.kind === 'planet') {
      if (!styles.length) styles.push(...rng.shuffle([...PLANET_STYLES]));
      dealt.set(dealKey(b), { style: styles.pop() });
    } else if (b.kind === 'gasGiant') {
      if (!gas.length) gas.push(...rng.shuffle(GAS.map((_, i) => i)));
      dealt.set(dealKey(b), { gas: gas.pop() });
    }
  }
}

/** Deterministic look for a body (honours the per-game deal from assignLooks()). */
export function bodyLook(b: GravityBody): BodyLook {
  const rng = new Rng(hashInt(b.seed ^ 0x51ab7));
  const deal = dealt.get(dealKey(b));
  const spin = (rng.chance(0.5) ? 1 : -1) * rng.range(0.006, 0.012);
  const base: BodyLook = {
    style: 'moon', ramp: P('#4a4a52', '#77777f', '#a4a3a8', '#cfcdd0'), ocean: null, sea: -2, cap: null, capLat: 1,
    clouds: 0, atmo: hexToRgb('#cfd6e6'), atmoStrength: 0.18, emit: null, storm: [0, 0, 0], ringRamp: [],
    hint: '#d6dcef', axis: rng.range(-0.35, 0.35), spin: spin * 0.6,
  };
  if (b.kind === 'moon') {
    const tint = rng.pick(['#4a4a52', '#4f4740', '#43474f', '#52483f']);
    base.ramp = P(tint, '#77777f', '#a4a3a8', '#d8d4cf');
    return base;
  }
  if (b.kind === 'blackHole') {
    base.style = 'hole';
    base.hint = '#ffcf8a';
    return base;
  }
  if (b.kind === 'gasGiant') {
    // The draw is kept even when dealt so the rest of the look stays the same per seed.
    const gi = rng.int(0, GAS.length - 1);
    const g = GAS[deal?.gas ?? gi];
    const bands = rng.shuffle(P(...g.bands));
    return {
      ...base, style: 'gas', ramp: bands, atmo: hexToRgb(g.atmo), atmoStrength: 0.65, storm: hexToRgb(g.storm),
      ringRamp: P(...g.ring), hint: g.hint, axis: b.tilt * 0.6, spin: spin * 1.6,
    };
  }
  const picked = rng.pick<PlanetStyle>(['terran', 'terran', 'arid', 'ice', 'toxic', 'lava']);
  const style = deal?.style ?? picked;
  const p = PLANETS[style];
  return {
    ...base,
    style,
    ramp: P(...p.ramp),
    ocean: p.ocean ? [hexToRgb(p.ocean[0]), hexToRgb(p.ocean[1])] : null,
    sea: p.sea + rng.range(-0.06, 0.06),
    cap: p.cap ? hexToRgb(p.cap) : null,
    capLat: p.capLat + rng.range(-0.05, 0.05),
    clouds: p.clouds,
    atmo: hexToRgb(p.atmo),
    atmoStrength: p.atmoStrength,
    emit: p.emit ? hexToRgb(p.emit) : null,
    hint: p.hint,
  };
}
