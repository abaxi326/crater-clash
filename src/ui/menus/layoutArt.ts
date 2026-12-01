/**
 * Terrain layout previews for the setup screen: a small inline-SVG battlefield silhouette per layout (the shape
 * the terrain generator gives each layout, simplified), painted in a biome's palette with the two tanks on it.
 * Pure strings; no canvas, so they cost nothing to rebuild when the chosen biome changes.
 */
import type { BiomePalette } from '../../core/biomes.ts';
import { TEAMS } from '../../core/teams.ts';
import type { TerrainLayout } from '../../core/types.ts';

const W = 120;
const H = 56;
/** Tank positions (x) on every preview. */
const TANK_X: [number, number] = [14, 106];

/** Neutral dusk palette used while the battlefield is 'Surprise Me'. */
const NEUTRAL: Pick<BiomePalette, 'sky' | 'surface' | 'strata' | 'bedrock' | 'rim' | 'celestial'> = {
  sky: ['#1c2a4a', '#3a4a78', '#8a7fb0'],
  surface: '#7fa36b',
  strata: ['#6b5a46', '#56473a', '#43382f', '#352c26'],
  bedrock: '#2a231f',
  rim: '#d8e8b0',
  celestial: '#ffe7b0',
};

type Profile = (x: number) => number;

const smooth = (e: number): number => e * e * (3 - 2 * e);
/** Piecewise-linear profile through [x, y] knots with eased joins. */
const knots = (pts: [number, number][]): Profile => x => {
  for (let i = 1; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x0, y0] = pts[i - 1];
    if (x <= x1) return y0 + (y1 - y0) * smooth(Math.max(0, Math.min(1, (x - x0) / (x1 - x0 || 1))));
  }
  return pts[pts.length - 1][1];
};

const PROFILES: Record<TerrainLayout, Profile> = {
  rolling: x => 36 - 5 * Math.sin((x / W) * Math.PI * 3 + 0.6) - 3 * Math.sin((x / W) * Math.PI * 1.3),
  mesas: knots([[0, 22], [24, 22], [28, 42], [46, 43], [50, 26], [70, 26], [74, 44], [88, 45], [92, 24], [120, 24]]),
  canyon: knots([[0, 26], [36, 24], [44, 30], [50, 52], [70, 53], [76, 30], [84, 25], [120, 27]]),
  twinSummits: knots([[0, 40], [22, 38], [44, 11], [60, 30], [76, 13], [98, 38], [120, 40]]),
  terraces: knots([[0, 44], [14, 44], [16, 37], [28, 37], [30, 30], [42, 30], [44, 23], [76, 23], [78, 30], [90, 30], [92, 37], [104, 37], [106, 44], [120, 44]]),
  basin: knots([[0, 22], [22, 21], [42, 42], [60, 47], [78, 42], [98, 21], [120, 22]]),
  arches: knots([[0, 30], [30, 29], [60, 31], [90, 29], [120, 30]]),
  caverns: knots([[0, 26], [30, 24], [60, 27], [90, 24], [120, 26]]),
};

/** Openings cut out of the ground (evenodd holes): natural bridges for arches, hollow pockets for caverns. */
const HOLES: Partial<Record<TerrainLayout, string>> = {
  arches: 'M34 56.5V44C34 37 38 34.6 43 34.6S52 37 52 44V56.5ZM70 56.5V45C70 39 73.4 36.6 77.5 36.6S85 39 85 45V56.5Z',
  caverns:
    'M30 38.5c0-3 4.4-5 9.6-5s9.4 2 9.4 5-4.2 4.6-9.4 4.6S30 41.5 30 38.5Z' +
    'M58 46c0-3.4 5-5.6 11-5.6s10.6 2.2 10.6 5.6-4.8 5-10.6 5S58 49.4 58 46Z' +
    'M80 35.4c0-2.2 3-3.6 6.6-3.6s6.4 1.4 6.4 3.6-2.8 3.4-6.4 3.4S80 37.6 80 35.4Z',
};

const RANDOM_SLICES: TerrainLayout[] = ['canyon', 'twinSummits', 'mesas'];

let uid = 0;

function groundPath(profile: Profile, x0 = 0, x1 = W): string {
  let d = `M${x0} ${H + 0.5}`;
  for (let x = x0; x <= x1; x += 2) d += `L${x} ${profile(x).toFixed(1)}`;
  return d + `L${x1} ${H + 0.5}Z`;
}

function tank(x: number, y: number, color: string, flip: boolean): string {
  const turret = flip ? `M${x - 1} ${y - 4.4}l-3.4-2.6` : `M${x + 1} ${y - 4.4}l3.4-2.6`;
  return `<g><path d="${turret}" stroke="${color}" stroke-width="1.4" stroke-linecap="round"/>` +
    `<rect x="${x - 3.6}" y="${y - 4.6}" width="7.2" height="3.6" rx="1.4" fill="${color}"/>` +
    `<rect x="${x - 4.4}" y="${y - 1.6}" width="8.8" height="1.8" rx="0.9" fill="#0b0e18" opacity="0.8"/></g>`;
}

/**
 * Inline SVG preview for a layout ('random' = three layouts side by side), painted with `palette`
 * (a neutral dusk palette when null).
 */
export function layoutArt(layout: TerrainLayout | 'random', palette: Partial<BiomePalette> | null = null): string {
  const p = { ...NEUTRAL, ...(palette ?? {}) };
  const id = `cc-lay-${++uid}`;
  const defs =
    `<defs><linearGradient id="${id}-s" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0" stop-color="${p.sky[0]}"/><stop offset=".55" stop-color="${p.sky[1]}"/><stop offset="1" stop-color="${p.sky[2]}"/></linearGradient>` +
    `<linearGradient id="${id}-g" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0" stop-color="${p.strata[0]}"/><stop offset=".45" stop-color="${p.strata[1]}"/>` +
    `<stop offset=".75" stop-color="${p.strata[2]}"/><stop offset="1" stop-color="${p.bedrock}"/></linearGradient></defs>`;
  const sky = `<rect width="${W}" height="${H}" fill="url(#${id}-s)"/><circle cx="96" cy="11" r="4.4" fill="${p.celestial}" opacity="0.85"/>`;
  let body = '';
  if (layout === 'random') {
    const w = W / RANDOM_SLICES.length;
    RANDOM_SLICES.forEach((l, i) => {
      const prof = PROFILES[l];
      // Each slice shows the middle of its layout (where the defining feature sits), squeezed 1.5×.
      const shift: Profile = x => prof(W / 2 + (x - (i + 0.5) * w) * 1.5);
      const d = groundPath(shift, Math.round(i * w), Math.round((i + 1) * w));
      body += `<path d="${d}" fill="url(#${id}-g)"/>` +
        `<path d="${d.replace(/^M[^L]*L/, 'M').replace(/L[^L]*Z$/, '')}" fill="none" stroke="${p.surface}" stroke-width="2.2" stroke-linejoin="round"/>`;
    });
    body += `<path d="M40 0V${H}M80 0V${H}" stroke="#fff" stroke-opacity="0.22" stroke-width="0.8"/>`;
  } else {
    const prof = PROFILES[layout];
    const ground = groundPath(prof);
    const holes = HOLES[layout] ?? '';
    const top = ground.replace(/^M[^L]*L/, 'M').replace(/L[^L]*Z$/, '');
    body += `<path d="${ground}${holes}" fill="url(#${id}-g)" fill-rule="evenodd"/>`;
    if (holes) body += `<path d="${holes}" fill="none" stroke="${p.rim}" stroke-opacity="0.35" stroke-width="0.8"/>`;
    body += `<path d="${top}" fill="none" stroke="${p.surface}" stroke-width="2.4" stroke-linejoin="round"/>` +
      `<path d="${top}" fill="none" stroke="${p.rim}" stroke-opacity="0.5" stroke-width="0.7" transform="translate(0 -1)"/>`;
    body += tank(TANK_X[0], prof(TANK_X[0]), TEAMS[0].primary, false) + tank(TANK_X[1], prof(TANK_X[1]), TEAMS[1].primary, true);
  }
  return `<svg class="mn-layart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">${defs}${sky}${body}</svg>`;
}
