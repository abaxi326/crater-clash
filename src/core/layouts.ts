/** Classic terrain layouts: each battlefield's large-scale shape (the biome supplies materials and surface detail). */
import type { TerrainLayout } from './types.ts';

/** Every layout, in setup display order. */
export const TERRAIN_LAYOUTS: readonly TerrainLayout[] = [
  'rolling', 'mesas', 'canyon', 'twinSummits', 'terraces', 'basin', 'arches', 'caverns',
];

/** Display names and one-line descriptions (setup cards, HUD battlefield label). */
export const LAYOUT_INFO: Record<TerrainLayout, { name: string; tagline: string }> = {
  rolling: { name: 'Rolling Hills', tagline: 'Gentle slopes and long sightlines.' },
  mesas: { name: 'Mesas', tagline: 'Flat-topped plateaus split by sheer drops.' },
  canyon: { name: 'Canyon', tagline: 'A deep, ledged gorge yawns between the tanks.' },
  twinSummits: { name: 'Twin Summits', tagline: 'Two great peaks guard the middle.' },
  terraces: { name: 'Terraces', tagline: 'Stepped ledges climb like a giant stair.' },
  basin: { name: 'Basin', tagline: 'A wide bowl between two high rims.' },
  arches: { name: 'Stone Arches', tagline: 'Natural bridges of rock over sunken gaps.' },
  caverns: { name: 'Caverns', tagline: 'Undercut cliffs over hollow, tunnelled ground.' },
};
