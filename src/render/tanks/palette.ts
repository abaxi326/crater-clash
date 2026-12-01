/**
 * Tank colour palettes: team paint stays vivid, neutral metals/rubber lean toward the biome's
 * ambient light (and darken on night biomes) so tanks sit in the scene without losing identity.
 *
 * Readability (DESIGN §6, tanks must pop against every biome): when the biome's ambient light
 * shares the team paint's hue (Blaze under the peach Amber Dunes or ember Cinder Rift skies), the
 * paint is no longer pulled toward the ambient but richened instead (more saturated, a touch
 * deeper by day), and the rim light turns cool so the silhouette's top edge separates from a warm
 * sky rather than dissolving into it. Palettes (and the sprites baked from them) are cached per
 * team × biome, so none of this costs anything per frame.
 */
import { BIOMES, type BiomeId } from '../../core/biomes.ts';
import { hexToRgb, mixHex, rgbToHex, shadeHex } from '../../core/color.ts';
import type { TeamColors } from '../../core/teams.ts';

export interface TankPalette {
  key: string;
  /** Team paint. */
  paint: string;
  paintLight: string;
  paintDark: string;
  paintDeep: string;
  /** Neutral gunmetal. */
  metal: string;
  metalLight: string;
  metalDark: string;
  /** Tread rubber and links. */
  rubber: string;
  link: string;
  linkLight: string;
  /** Readability outline. */
  outline: string;
  /** Specular top light and rim light. */
  spec: string;
  rim: string;
  /** Team glow (rings, lights). */
  glow: string;
  /** Headlight colour. */
  lamp: string;
  /** Night biome flag: lights read stronger, ambient darker. */
  night: boolean;
}

const cache = new Map<string, TankPalette>();

/** Cool neutral rim used where a warm ambient would hide the top edge against the sky. */
const COOL_RIM = '#d8e8ff';

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const smoothstep = (a: number, b: number, v: number): number => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** Hue in degrees [0, 360) and chroma in [0, 1] of a hex colour. */
function hueChroma(hex: string): { hue: number; chroma: number } {
  const [r, g, b] = hexToRgb(hex);
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const c = max - min;
  if (c === 0) return { hue: 0, chroma: 0 };
  let h = max === r ? (g - b) / c : max === g ? 2 + (b - r) / c : 4 + (r - g) / c;
  h *= 60;
  if (h < 0) h += 360;
  return { hue: h, chroma: c / 255 };
}

/**
 * How much the biome's ambient light camouflages the team paint, in [0, 1]: high when the ambient
 * is clearly tinted (not near-white) and its hue sits close to the paint's.
 */
function paintClash(paint: string, ambient: string): number {
  const p = hueChroma(paint), a = hueChroma(ambient);
  const d = Math.abs(p.hue - a.hue);
  const hueDist = Math.min(d, 360 - d);
  return smoothstep(0.08, 0.3, a.chroma) * (1 - smoothstep(30, 75, hueDist));
}

/** Pushes a colour away from grey by `sat` (0.3 = 30 % more chroma), then scales brightness. */
function richen(hex: string, sat: number, shade: number): string {
  const [r, g, b] = hexToRgb(hex);
  const l = (r + g + b) / 3;
  const k = 1 + sat;
  return rgbToHex((l + (r - l) * k) * shade, (l + (g - l) * k) * shade, (l + (b - l) * k) * shade);
}

export function tankPalette(team: TeamColors, biome: BiomeId): TankPalette {
  const key = `${team.index}|${team.primary}|${biome}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const def = BIOMES[biome];
  const amb = def.palette.ambientLight;
  const night = def.timeOfDay === 'night';
  const sunset = def.timeOfDay === 'sunset';
  // Paint: a light touch of ambient, slightly deeper at night (still vivid). Where the ambient
  // shares the paint's hue that touch would only camouflage the tank, so it fades out and the
  // paint is richened instead (deeper by day, where the background is bright).
  const clash = paintClash(team.primary, amb);
  const paintMix = (night ? 0.1 : sunset ? 0.1 : 0.05) * (1 - clash);
  const paintShade = night ? 0.9 : 1;
  const tint = (hex: string, k: number, shade: number): string => shadeHex(mixHex(hex, amb, k), shade);
  const rich = (hex: string, k: number, shade: number, depth: number): string =>
    clash > 0 ? richen(tint(hex, k, shade), 0.3 * clash, night ? 1 : 1 - depth * clash) : tint(hex, k, shade);
  // Rim: by day it follows the sky light, cooled in proportion to how warm that light is (a warm
  // rim vanishes against the warm sky it is supposed to separate the tank from); at night it is the
  // moody ambient, cooled only where it would match the paint.
  const [ar, , ab] = hexToRgb(amb);
  const warm = clamp01(((ar - ab) / 255) * 4);
  const rim = night
    ? mixHex(mixHex(amb, COOL_RIM, clash * 0.6), '#ffffff', 0.25)
    : mixHex('#ffffff', mixHex(amb, COOL_RIM, warm), 0.5);
  const metalShade = night ? 0.72 : sunset ? 0.92 : 1;
  const p: TankPalette = {
    key,
    paint: rich(team.primary, paintMix, paintShade, 0.08),
    paintLight: rich(team.light, paintMix, paintShade, 0.1),
    paintDark: rich(team.dark, paintMix * 0.5, paintShade, 0),
    paintDeep: tint(shadeHex(team.dark, 0.62), 0.04, paintShade),
    metal: tint('#5d6878', 0.16, metalShade),
    metalLight: tint('#9aa6b8', 0.22, metalShade),
    metalDark: tint('#2c333f', 0.1, metalShade),
    rubber: tint('#1d2129', 0.06, metalShade),
    link: tint('#454c58', 0.14, metalShade),
    linkLight: tint('#7b8494', 0.2, metalShade),
    outline: night ? '#07080c' : '#0d1018',
    spec: mixHex('#ffffff', amb, 0.35),
    rim,
    glow: team.glow,
    lamp: '#fff3c4',
    night,
  };
  cache.set(key, p);
  return p;
}
