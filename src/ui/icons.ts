/**
 * Inline SVG icon set. Everything sits on a 24-unit grid with round 1.8 strokes in currentColor so callers
 * tint via `color`. Accent fills use `var(--icon-accent, currentColor)` at low opacity, which gives the
 * two-tone look without a second colour requirement. Weapon icons set --icon-accent to the weapon colour
 * by default (overridable by the caller's CSS).
 */
import { WEAPONS, type WeaponId } from '../core/weapons.ts';

const A = 'var(--icon-accent, currentColor)';
/** Solid accent fill. */
const fa = (o = 1): string => `fill="${A}" fill-opacity="${o}" stroke="none"`;
/** Soft accent fill plus outline. */
const soft = `fill="${A}" fill-opacity="0.28"`;

const svg = (body: string, size: number, cls: string, style = ''): string =>
  `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" ` +
  `stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"${style}>${body}</svg>`;

/** Weapon glyph bodies (24-unit grid). */
const WEAPON_PATHS: Record<WeaponId, string> = {
  // Classic shell flying up-right, with an ember tail.
  ember:
    `<path d="M9.2 14.8 15.6 8.4c1.3-1.3 3.3-2 5-2.1-.1 1.7-.8 3.7-2.1 5l-6.4 6.4z" ${soft}/>` +
    `<path d="m11.4 12.6 3.3 3.3"/>` +
    `<path d="M8 16c-1.6.2-3 1.3-3.6 3.6 2.3-.6 3.4-2 3.6-3.6z" ${fa(0.9)}/>` +
    `<path d="M5.2 13.2 3.6 12.6M10.8 18.8l.6 1.6"/>`,
  // Fat heavy round, nose up, with a bolt stamped on its body and a driving band.
  thunderhead:
    `<path d="M7.2 21.2V11.8C7.2 7.6 9.6 4.2 12 2.6c2.4 1.6 4.8 5 4.8 9.2v9.4z" ${soft}/>` +
    `<path d="M7.2 18.2h9.6"/>` +
    `<path d="m12.9 7.6-2.3 3.6h2.8l-2.3 3.6" stroke-width="1.6"/>` +
    `<path d="M4.2 14.6 2.6 13.8M19.8 14.6l1.6-.8M4.4 19.4l-1.6.4M19.6 19.4l1.6.4"/>`,
  // Three diverging spikes from one stem.
  trident:
    `<path d="M12 21.5v-8"/>` +
    `<path d="M12 13.5 6 6.5M12 13.5V4M12 13.5l6-7"/>` +
    `<path d="m12 2.2 1.8 3H10.2z" ${fa()}/>` +
    `<path d="m4.6 4.9 2.9.8-1.8 2.3z" ${fa()}/>` +
    `<path d="m19.4 4.9-2.9.8 1.8 2.3z" ${fa()}/>`,
  // A star bursting with falling starlets.
  starfall:
    `<path d="m11 2.8 1.7 3.5 3.8.5-2.8 2.7.7 3.8L11 11.5l-3.4 1.8.7-3.8-2.8-2.7 3.8-.5z" ${soft}/>` +
    `<path d="M5.5 16.2v2.6M4.2 17.5h2.6M12.5 18.5v2.6M11.2 19.8h2.6"/>` +
    `<circle cx="18.5" cy="15.5" r="1.3" ${fa()}/>` +
    `<circle cx="17" cy="21" r="0.9" ${fa(0.8)}/>`,
  // Radial firework burst.
  fireworks:
    `<circle cx="12" cy="10" r="2.2" ${fa()}/>` +
    `<path d="M12 4.2V2.6M12 17.4v-1.6M6.2 10H4.6M19.4 10h-1.6M7.9 5.9 6.8 4.8M17.2 15.2l-1.1-1.1M7.9 14.1l-1.1 1.1M17.2 4.8l-1.1 1.1"/>` +
    `<path d="M12 21.4v-1.2" stroke-dasharray="0.1 2.4"/>` +
    `<circle cx="4.5" cy="18.5" r="1" ${fa(0.8)}/><circle cx="19.5" cy="18.5" r="1" ${fa(0.8)}/>`,
  // A disc skipping across a surface with hop arcs.
  skipper:
    `<path d="M2.6 19.5h18.8" opacity="0.55"/>` +
    `<path d="M3 17.5c1.5-4 4-4 5.5 0M8.5 17.5c1.2-3 3.3-3 4.5 0" stroke-dasharray="1.6 2"/>` +
    `<ellipse cx="18" cy="13.5" rx="3.6" ry="2.4" ${soft} transform="rotate(-18 18 13.5)"/>` +
    `<path d="m16.4 13.9 3.2-1"/>`,
  // Zig-zag bank shot ending at an orb.
  ricochet:
    `<path d="M3 4.5 8.5 18 14 7l3.2 6.4" />` +
    `<path d="M2.8 21h7.4M11 3h7.2" opacity="0.55"/>` +
    `<circle cx="18.6" cy="16.4" r="2.8" ${soft}/>` +
    `<circle cx="18.6" cy="16.4" r="1" ${fa()}/>`,
  // Drill bit plunging into ground.
  burrower:
    `<path d="M2.6 13.5h5.2M16.2 13.5h5.2" opacity="0.6"/>` +
    `<path d="M8.5 2.8h7v4.4l-3.5 14-3.5-14z" ${soft}/>` +
    `<path d="m8.8 9.6 6.2-2.2M9.6 13.1l4.8-1.8M10.5 16.6l3-1.1"/>` +
    `<path d="M5.5 17.2 4 18.7M18.5 17.2l1.5 1.5"/>`,
  // Missile with a lock reticle.
  seeker:
    `<circle cx="17" cy="7" r="4.2"/>` +
    `<path d="M17 1.6v2M17 10.4v2M11.6 7h2M20.4 7h2" />` +
    `<path d="M4.2 19.8 11 13" />` +
    `<path d="m9.6 11.6 3.6-1.2-1.2 3.6z" ${fa()}/>` +
    `<path d="M3.2 17.4 5 19l1.6 1.8" />` +
    `<circle cx="17" cy="7" r="1.2" ${fa()}/>`,
  // Molten bloom: blob with drips.
  magma:
    `<path d="M12 2.8c3.7 3.4 6 6.4 6 9.7a6 6 0 0 1-12 0c0-3.3 2.3-6.3 6-9.7z" ${soft}/>` +
    `<path d="M12 9.4c1.6 1.4 2.4 2.6 2.4 3.9a2.4 2.4 0 0 1-4.8 0c0-1.3.8-2.5 2.4-3.9z" ${fa()}/>` +
    `<path d="M4.4 20.4v.1M19.6 20.4v.1M12 21.6v.1" stroke-width="2.6"/>`,
  // Charged orb with a bolt core and four arcing sparks.
  tesla:
    `<circle cx="12" cy="12" r="5.2" ${soft}/>` +
    `<path d="m12.8 8.8-2 3.4h2.6l-2 3.2" stroke-width="1.6"/>` +
    `<path d="M3.2 6.6 5 7.2l.2-1.8 1.6.8M20.8 17.4 19 16.8l-.2 1.8-1.6-.8" />` +
    `<path d="M17.6 3.4 17 5.2l1.8.2-.8 1.6M6.4 20.6 7 18.8l-1.8-.2.8-1.6" opacity="0.6"/>`,
  // Accretion ring around a void.
  singularity:
    `<ellipse cx="12" cy="12" rx="9.4" ry="3.6" transform="rotate(-24 12 12)" opacity="0.75"/>` +
    `<circle cx="12" cy="12" r="4" fill="#07060f" stroke="${A}" stroke-width="2"/>` +
    `<path d="M5.6 15.2a7.4 2.8 -24 0 0 7.4 .8" stroke-width="2.2"/>`,
  // A beam from the sky striking the ground.
  sunbeam:
    `<circle cx="12" cy="4.6" r="2.4" ${fa()}/>` +
    `<path d="M8 4.6H6.4M17.6 4.6H16M9.2 1.8l-.8-.6M14.8 1.8l.8-.6"/>` +
    `<path d="M10.2 8.6h3.6L15.4 19H8.6z" ${soft}/>` +
    `<path d="M3 19.2h18" />` +
    `<path d="M6.2 21.6 7.6 20M17.8 21.6 16.4 20"/>`,
  // Ground cracked by a travelling rift.
  faultline:
    `<path d="M2.6 11.5h4.2l2 2.6 2.4-4 2.6 5.4 2-3h5.6" />` +
    `<path d="M2.6 16.5h18.8V21H2.6z" ${soft} stroke="none"/>` +
    `<path d="M2.6 16.5h18.8"/>` +
    `<path d="m11.2 16.5.8 2.2-1 2.3M5.6 6.4l-1-2M12 5.6V3M18.4 6.4l1-2"/>`,
  // A raised mound with an up arrow.
  earthmaker:
    `<path d="M2.6 20.5c2-5.4 5-8.2 9.4-8.2s7.4 2.8 9.4 8.2z" ${soft}/>` +
    `<path d="M12 9.6V2.8M8.8 6l3.2-3.2L15.2 6"/>` +
    `<path d="M8.4 17.2h.1M14.6 16.2h.1M11.4 18.6h.1" stroke-width="2.4"/>`,
  // Hexagonal shield with a facet.
  aegis:
    `<path d="M12 2.4 20.2 7v10L12 21.6 3.8 17V7z" ${soft}/>` +
    `<path d="M12 7.2 16 9.5v5L12 16.8 8 14.5v-5z" />` +
    `<path d="M12 2.4v4.8M20.2 17 16 14.5M3.8 17 8 14.5" opacity="0.6"/>`,
  // Beacon with teleport arcs.
  blink:
    `<path d="M12 21.4V13" />` +
    `<path d="M9.6 21.4h4.8" />` +
    `<circle cx="12" cy="10" r="2.6" ${fa()}/>` +
    `<path d="M7.4 14.6a6.5 6.5 0 0 1 0-9.2M16.6 5.4a6.5 6.5 0 0 1 0 9.2" />` +
    `<path d="M4.6 17.4a10.4 10.4 0 0 1 0-14.8M19.4 2.6a10.4 10.4 0 0 1 0 14.8" opacity="0.5" stroke-dasharray="2 2.4"/>`,
  // Icy nucleus streaking down-right with a long fanned ion tail and a sparkle.
  comet:
    `<path d="M2.6 4.4 15 13.2l-2.4 2.4z" ${fa(0.22)}/>` +
    `<path d="M2.8 9.2 13.4 15.4M7.2 2.8l7.8 10.6" opacity="0.7"/>` +
    `<path d="M4.4 4.4 14.2 14.2"/>` +
    `<circle cx="16.4" cy="16.4" r="3.6" ${soft}/>` +
    `<circle cx="16.4" cy="16.4" r="1.5" ${fa()}/>` +
    `<path d="M20.6 6.2v2.6M19.3 7.5h2.6" stroke-width="1.4"/>`,
  // Three burning rocks raining down-left onto a beacon on the ground.
  meteor:
    `<path d="M2.6 21.2h18.8" opacity="0.55"/>` +
    `<path d="M10.6 21.2v-2.2" stroke-width="1.6"/><circle cx="10.6" cy="17.8" r="1.2" ${fa()}/>` +
    `<path d="M21.6 2.4 16.6 9.6l-2.2-2.2z" ${fa(0.3)}/>` +
    `<path d="M10.6 2.4 7.2 7.2 5.6 5.6z" ${fa(0.3)}/>` +
    `<path d="M22 11.2l-2.6 3.6-1.4-1.4z" ${fa(0.3)}/>` +
    `<circle cx="14.6" cy="10.4" r="2.8" ${fa(0.9)}/>` +
    `<circle cx="5.8" cy="8.4" r="1.8" ${fa(0.9)}/>` +
    `<circle cx="17.6" cy="15.6" r="1.4" ${fa(0.9)}/>` +
    `<path d="M13.4 9.6h.1M15.6 11.4h.1" stroke-width="1.4" opacity="0.6"/>`,
  // A row of tiles toppling left to right, the last one bursting.
  domino:
    `<path d="M2.6 20.6h18.8" opacity="0.55"/>` +
    `<rect x="3.4" y="9.4" width="3.4" height="11.2" rx="0.8" ${soft}/>` +
    `<rect x="8.4" y="9.6" width="3.4" height="11" rx="0.8" transform="rotate(16 10.1 20.6)" ${soft}/>` +
    `<rect x="13.6" y="11" width="3.4" height="9.6" rx="0.8" transform="rotate(42 15.3 20.6)" ${fa(0.85)}/>` +
    `<path d="M5.1 13.2v.1M5.1 16.8v.1" stroke-width="2"/>` +
    `<path d="M19.6 7.4V4.6M17.4 8.2 15.8 6.6M21.8 8.2l1.2-1.2" stroke-width="1.5"/>`,
  // One bomb branching into three, each branching again.
  hydra:
    `<circle cx="12" cy="18.4" r="3" ${soft}/>` +
    `<path d="M12 15.4v-4.6M10 16.2 5.8 11.8M14 16.2l4.2-4.4"/>` +
    `<circle cx="12" cy="9" r="1.8" ${fa()}/><circle cx="4.8" cy="10.6" r="1.8" ${fa()}/><circle cx="19.2" cy="10.6" r="1.8" ${fa()}/>` +
    `<path d="M3.6 8.6 2.6 6M6 8.6l1-2.6M10.8 7.2 10 4.6M13.2 7.2l.8-2.6M18 8.6l-1-2.6M20.4 8.6l1-2.6" stroke-width="1.4" opacity="0.8"/>`,
  // A tilted flask dripping acid into the ground.
  acid:
    `<path d="M8.4 2.8h5.2M9.2 2.8v4.4L4.4 14a4.2 4.2 0 0 0 3.6 6.4h6a4.2 4.2 0 0 0 3.6-6.4l-4.8-6.8V2.8" />` +
    `<path d="M5.6 14.6h10.8a3.6 3.6 0 0 1-2.4 5H8a3.6 3.6 0 0 1-2.4-5z" ${fa(0.85)}/>` +
    `<circle cx="9.6" cy="11.6" r=".9" ${fa(0.7)}/><circle cx="12.4" cy="9.4" r=".6" ${fa(0.7)}/>` +
    `<path d="M20.2 15.4c.9 1.2 1.4 2.1 1.4 2.8a1.4 1.4 0 0 1-2.8 0c0-.7.5-1.6 1.4-2.8z" ${fa()}/>`,
  // A brick wall rising from the ground.
  rampart:
    `<path d="M2.6 21h18.8" opacity="0.55"/>` +
    `<path d="M6.6 21V5.4h3V3.4h4.8v2h3V21z" ${soft}/>` +
    `<path d="M6.6 9.6h10.8M6.6 13.8h10.8M6.6 18h10.8M12 5.4v4.2M9.2 9.6v4.2M14.8 9.6v4.2M12 13.8V18M9.2 18v3M14.8 18v3" stroke-width="1.3" opacity="0.8"/>` +
    `<path d="M3.4 12.4v3.2M3.4 6.8v2M20.6 12.4v3.2M20.6 6.8v2" stroke-width="1.4" opacity="0.6"/>`,
  // A cone volcano throwing lava bombs.
  caldera:
    `<path d="M2.4 21.2 9.2 10.6h5.6l6.8 10.6z" ${soft}/>` +
    `<path d="M9.2 10.6c1 1.4 1.8 2 2.8 2s1.8-.6 2.8-2" ${fa(0.9)}/>` +
    `<path d="M12 13.4v3.8M10 17.6l-1 2" stroke-width="1.4" opacity="0.7"/>` +
    `<circle cx="12" cy="5.4" r="1.6" ${fa()}/><circle cx="6.2" cy="5.2" r="1.2" ${fa(0.85)}/><circle cx="18" cy="4" r="1.2" ${fa(0.85)}/>` +
    `<path d="M11.2 9.2 7.4 6.4M12.8 9.2l4.2-4" stroke-dasharray="0.1 2.2"/>`,
  // The ground folding into a funnel.
  sinkhole:
    `<path d="M2.4 9.6h4.2l5.4 11 5.4-11h4.2" />` +
    `<path d="M6.6 9.6h10.8L12 20.6z" ${soft} stroke="none"/>` +
    `<path d="M8.6 12.4c2.2.8 4.6.8 6.8 0M10.2 15.8c1.2.4 2.4.4 3.6 0" stroke-width="1.4" opacity="0.8"/>` +
    `<path d="M4.2 6.6 3 4.6M19.8 6.6 21 4.6M12 6V3.4" stroke-width="1.5" opacity="0.7"/>`,
};

const weaponCache = new Map<string, string>();

/** Crisp inline SVG for a weapon. Accent defaults to the weapon colour; the outline follows currentColor. */
export function weaponIcon(id: WeaponId, size = 24): string {
  const key = id + ':' + size;
  let out = weaponCache.get(key);
  if (!out) {
    const color = WEAPONS[id]?.color ?? '#ffffff';
    out = svg(WEAPON_PATHS[id] ?? '', size, 'ico ico-w ico-' + id, ` style="--icon-accent:${color}"`);
    weaponCache.set(key, out);
  }
  return out;
}

export type UiIconName =
  | 'fire' | 'pause' | 'settings' | 'wind' | 'fuel' | 'shield' | 'heart' | 'left' | 'right' | 'up' | 'down'
  | 'grid' | 'close' | 'sound' | 'mute' | 'crate' | 'trophy' | 'cpu' | 'user' | 'play' | 'help' | 'back'
  | 'crown' | 'shells' | 'planet' | 'orbit' | 'blackhole'
  | 'weightHeavy' | 'weightNormal' | 'weightLight' | 'slingshot' | 'longShot' | 'bankShot' | 'asteroid'
  | 'flowLines' | 'bonus' | 'target' | 'arsenal' | 'terrain' | 'calm' | 'shuffle';

const UI_PATHS: Record<UiIconName, string> = {
  fire:
    `<path d="M12 2.6c.6 3.2 4.8 5.1 4.8 10.2a4.8 4.8 0 0 1-9.6 0c0-2.2 1-3.7 2.1-4.8.2 1.6.9 2.6 2 3.1-.6-3.2-.2-6 .7-8.5z" ${soft}/>` +
    `<path d="M12 13.4c.9.9 1.6 1.8 1.6 2.9a1.6 1.6 0 0 1-3.2 0c0-1.1.7-2 1.6-2.9z" ${fa()}/>`,
  pause: `<rect x="6.4" y="4.8" width="3.8" height="14.4" rx="1.2" ${soft}/><rect x="13.8" y="4.8" width="3.8" height="14.4" rx="1.2" ${soft}/>`,
  settings:
    `<path d="M10.3 2.8h3.4l.5 2.4 1.7 1 2.3-.8 1.7 2.9-1.8 1.6v2l1.8 1.6-1.7 2.9-2.3-.8-1.7 1-.5 2.4h-3.4l-.5-2.4-1.7-1-2.3.8-1.7-2.9L5.6 13v-2L3.8 9.3l1.7-2.9 2.3.8 1.7-1z" ${soft}/>` +
    `<circle cx="12" cy="12" r="2.8"/>`,
  wind:
    `<path d="M3 8.6h10.4a2.6 2.6 0 1 0-2.6-2.6"/>` +
    `<path d="M3 12.4h15.2a2.8 2.8 0 1 1-2.8 2.8"/>` +
    `<path d="M3 16.2h6.4"/>`,
  fuel:
    `<path d="M5 20.8V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v15.8z" ${soft}/>` +
    `<path d="M3.6 20.8h12.8M7.6 7.2h4.8"/>` +
    `<path d="M15 9.6h1.6a1.6 1.6 0 0 1 1.6 1.6v5.2a1.4 1.4 0 0 0 2.8 0V8.2l-2.4-2.6"/>`,
  shield: `<path d="M12 2.8 19.6 5.6v5.8c0 4.6-3.2 8.2-7.6 9.8-4.4-1.6-7.6-5.2-7.6-9.8V5.6z" ${soft}/><path d="m9 12 2.2 2.2L15.4 10"/>`,
  heart: `<path d="M12 20.4S3.2 15.2 3.2 9a4.6 4.6 0 0 1 8.8-1.9A4.6 4.6 0 0 1 20.8 9c0 6.2-8.8 11.4-8.8 11.4z" ${soft}/>`,
  left: `<path d="M14.6 5.4 8 12l6.6 6.6"/>`,
  right: `<path d="M9.4 5.4 16 12l-6.6 6.6"/>`,
  up: `<path d="M5.4 14.6 12 8l6.6 6.6"/>`,
  down: `<path d="M5.4 9.4 12 16l6.6-6.6"/>`,
  grid:
    `<rect x="3.6" y="3.6" width="7" height="7" rx="1.8" ${soft}/><rect x="13.4" y="3.6" width="7" height="7" rx="1.8"/>` +
    `<rect x="3.6" y="13.4" width="7" height="7" rx="1.8"/><rect x="13.4" y="13.4" width="7" height="7" rx="1.8" ${soft}/>`,
  close: `<path d="M6 6l12 12M18 6 6 18"/>`,
  sound:
    `<path d="M4 9.4h3.4L12 5.2v13.6l-4.6-4.2H4z" ${soft}/>` +
    `<path d="M15.4 9a4.2 4.2 0 0 1 0 6M18 6.4a8 8 0 0 1 0 11.2"/>`,
  mute: `<path d="M4 9.4h3.4L12 5.2v13.6l-4.6-4.2H4z" ${soft}/><path d="m15.6 9.4 5 5.2M20.6 9.4l-5 5.2"/>`,
  crate:
    `<path d="M3.6 7.6 12 3.4l8.4 4.2v8.8L12 20.6l-8.4-4.2z" ${soft}/>` +
    `<path d="M3.6 7.6 12 11.8l8.4-4.2M12 11.8v8.8M7.8 5.5l8.4 4.2"/>`,
  trophy:
    `<path d="M7.2 3.6h9.6v5.6a4.8 4.8 0 0 1-9.6 0z" ${soft}/>` +
    `<path d="M7.2 5.6H4.4a3 3 0 0 0 3.2 4.6M16.8 5.6h2.8a3 3 0 0 1-3.2 4.6M12 14v3.4M8.4 20.4h7.2M9.6 17.4h4.8v3H9.6z"/>`,
  cpu:
    `<rect x="6" y="6" width="12" height="12" rx="2.4" ${soft}/>` +
    `<rect x="9.4" y="9.4" width="5.2" height="5.2" rx="1"/>` +
    `<path d="M9.4 2.8V6M14.6 2.8V6M9.4 18v3.2M14.6 18v3.2M2.8 9.4H6M2.8 14.6H6M18 9.4h3.2M18 14.6h3.2"/>`,
  user: `<circle cx="12" cy="8.2" r="4" ${soft}/><path d="M4.4 20.6c.8-4 3.8-6.2 7.6-6.2s6.8 2.2 7.6 6.2"/>`,
  play: `<path d="M7.4 4.6v14.8a1 1 0 0 0 1.5.9l11.4-7.4a1 1 0 0 0 0-1.8L8.9 3.7a1 1 0 0 0-1.5.9z" ${soft}/>`,
  help:
    `<circle cx="12" cy="12" r="9" ${soft}/>` +
    `<path d="M9.4 9.4a2.7 2.7 0 0 1 5.2.9c0 1.8-2.6 2.3-2.6 4"/><path d="M12 17.4v.1" stroke-width="2.4"/>`,
  back: `<path d="M9.6 5.4 3.6 11.4l6 6"/><path d="M4 11.4h10.4a6 6 0 0 1 6 6v1.2"/>`,
  // Three-point crown on a band (score leader).
  crown:
    `<path d="M3.6 8.2 7.8 12 12 5.4 16.2 12l4.2-3.8-1.6 9.6H5.2z" ${soft}/>` +
    `<path d="M5.4 20.4h13.2"/><circle cx="12" cy="5" r=".4" ${fa()}/>`,
  // A shell standing upright (shots left).
  shells:
    `<path d="M8.4 20.6V10.2c0-3 1.6-5.6 3.6-7 2 1.4 3.6 4 3.6 7v10.4z" ${soft}/>` +
    `<path d="M8.4 16.6h7.2M7 20.6h10"/>`,
  // Ringed planet (Gravity Well mode); the ring passes behind the globe at the top.
  planet:
    `<circle cx="12" cy="12" r="5.6" ${soft}/>` +
    `<path d="M8.6 14.6a5.6 5.6 0 0 0 6.8-5.2" opacity=".55"/>` +
    `<path d="M6.9 13.9C3.8 15.6 2.2 17.3 2.8 18.3c.9 1.6 6.4-.2 12.2-3.6 5.8-3.4 9.1-7.2 8.2-8.8-.5-.9-2.5-.8-5.2.1"/>`,
  // A shell bending around a body: the path of a slingshot / orbit.
  orbit:
    `<circle cx="13.6" cy="12.4" r="3.8" ${soft}/>` +
    `<path d="M2.8 20.2C5 12.6 9 6.8 14.4 6.3c3.6-.3 5.6 2.4 5.2 5.6-.4 3.6-3.6 6.2-7.4 6.4" stroke-dasharray="0.1 2.9"/>` +
    `<circle cx="12.2" cy="18.3" r="1.7" ${fa()}/>`,
  // Black hole: dark core inside a tilted accretion disk.
  blackhole:
    `<ellipse cx="12" cy="12" rx="9.6" ry="3.6" transform="rotate(-18 12 12)" ${soft}/>` +
    `<circle cx="12" cy="12" r="4.2" fill="#05060c" stroke-width="1.8"/>` +
    `<path d="M3.5 14.4c2.8 1.4 9.6-.2 15.6-4.4" opacity=".6"/>`,
  // Gravity weights: a path past a well bending a little / normally / a lot (the well sits bottom-right).
  weightHeavy:
    `<circle cx="17.6" cy="17.6" r="3.2" ${soft}/>` +
    `<path d="M2.8 6.4c5.2.2 10.4 1.4 15.8 4.4" />` +
    `<circle cx="6.4" cy="6.6" r="2.6" ${fa()}/>`,
  weightNormal:
    `<circle cx="17.6" cy="17.6" r="3.2" ${soft}/>` +
    `<path d="M2.8 6.4c5.6.2 9.4 2.6 11.2 7.4" />` +
    `<circle cx="6.4" cy="6.6" r="2" ${fa()}/>`,
  weightLight:
    `<circle cx="17.6" cy="17.6" r="3.2" ${soft}/>` +
    `<path d="M2.8 6.4c6.4 0 9.6 3 10 7.6.3 3.6 2 5.6 4.8 6.2" />` +
    `<circle cx="6.4" cy="6.6" r="1.4" ${fa()}/>`,
  // Skill-shot kinds.
  slingshot:
    `<circle cx="12" cy="13.6" r="4" ${soft}/>` +
    `<path d="M3 21c1-6.4 3.4-12.2 8-12.6 4.4-.4 4.8 4.4 2.6 6.2"/>` +
    `<path d="M13.6 14.6 20.8 3.4" stroke-dasharray="0.1 2.6"/>` +
    `<path d="m17.4 3.2 3.6.2-.4 3.6"/>`,
  longShot:
    `<path d="M2.8 18.4C6 6.6 18 6.6 21.2 18.4" stroke-dasharray="0.1 2.6"/>` +
    `<circle cx="2.8" cy="18.4" r="1.6" ${fa()}/>` +
    `<path d="M18.4 18.4h5.2M21.2 15.6v5.6" opacity=".7"/>` +
    `<path d="M8 4.2h8M8 4.2l1.6-1.4M8 4.2l1.6 1.4M16 4.2l-1.6-1.4M16 4.2l-1.6 1.4" stroke-width="1.4"/>`,
  bankShot:
    `<path d="M2.8 20.6h18.4" opacity=".6"/>` +
    `<path d="M3.4 5.2 10.6 19l6.6-12.4" />` +
    `<path d="M9 20.6l1.6-2 1.6 2" stroke-width="1.4"/>` +
    `<circle cx="18" cy="5" r="2" ${fa()}/>`,
  // A floating asteroid with a tank on its pad.
  asteroid:
    `<path d="M3 12.6c2.4-1.6 5-1.2 7.6-1.4 3.4-.2 6-1 9.8.2l.6 1.6-2.6 4-4.4 3.2-4.6-.4-4.2-3.4z" ${soft}/>` +
    `<path d="M9.4 11.2V8.6h5v2.4M14.4 8.8l3.2-2.4"/>` +
    `<path d="M6.4 16.2l2 .6M13.4 17.4l1.8-1.2" opacity=".6"/>`,
  // Streamlines curling into a well.
  flowLines:
    `<circle cx="16" cy="12" r="3.4" ${soft}/>` +
    `<path d="M2.6 5.2c5.4-.2 9.4 1.4 11.2 4.2" />` +
    `<path d="M2.6 12h9.2" />` +
    `<path d="M2.6 18.8c5.4.2 9.4-1.4 11.2-4.2" />` +
    `<path d="m10.2 3.8 1.6 1.8-2.2 1M8.6 10.4l1.8 1.6-1.8 1.6" stroke-width="1.4"/>`,
  // Bonus star with a plus.
  bonus:
    `<path d="m12 2.6 2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16l-5.3 3 1.2-6L3.4 8.9l6-.7z" ${soft}/>` +
    `<path d="M12 8.6v5M9.5 11.1h5" stroke-width="1.6"/>`,
  // Crosshair (near miss / rival).
  target:
    `<circle cx="12" cy="12" r="7.6" ${soft}/>` +
    `<circle cx="12" cy="12" r="2.2"/>` +
    `<path d="M12 1.8v4M12 18.2v4M1.8 12h4M18.2 12h4"/>`,
  // A fanned hand of three weapon cards (the dealt arsenal).
  arsenal:
    `<rect x="3.4" y="6.6" width="8.4" height="12.4" rx="1.6" transform="rotate(-16 7.6 12.8)" opacity="0.6"/>` +
    `<rect x="12.2" y="6.6" width="8.4" height="12.4" rx="1.6" transform="rotate(16 16.4 12.8)" opacity="0.6"/>` +
    `<rect x="7.8" y="4.4" width="8.4" height="13.2" rx="1.6" ${soft}/>` +
    `<path d="M12 8.2c.4 1.6 2.2 2.4 2.2 4.4a2.2 2.2 0 0 1-4.4 0c0-1 .5-1.7 1-2.2.1.8.4 1.2.9 1.4-.2-1.4 0-2.6.3-3.6z" ${fa()}/>`,
  // Layered ridges (terrain layout).
  terrain:
    `<path d="M2.4 19.6 8.4 9.4l3.4 5 3.4-6.8 6.4 12z" ${soft}/>` +
    `<path d="M6.4 12.8 8.4 9.4l1.8 2.6M13.4 11.2l1.8-3.6 2 3.8" opacity="0.7"/>` +
    `<circle cx="18.2" cy="4.6" r="1.6" ${fa()}/>`,
  // Still air: a level horizon with a resting leaf (wind off).
  calm:
    `<path d="M3 15.6h18M6 19.2h12" opacity="0.6"/>` +
    `<path d="M7.4 12.4c1.6-4.6 5.4-6.6 10.2-6.4-.2 4.6-3 7.4-7.6 7.6-1 0-1.8-.4-2.6-1.2z" ${soft}/>` +
    `<path d="M8.6 12.6c2.2-1.4 4.4-2.8 6.4-4.6"/>`,
  // Crossing arrows (random pick).
  shuffle:
    `<path d="M3 7.2h3.6c4.8 0 6 9.6 10.8 9.6H21M3 16.8h3.6c1.6 0 2.8-1 3.8-2.4M13.6 9.6c1-1.4 2.2-2.4 3.8-2.4H21"/>` +
    `<path d="m18.4 4.6 2.6 2.6-2.6 2.6M18.4 14.2l2.6 2.6-2.6 2.6"/>`,
};

/** UI icons at the default 24 px; scale with CSS width/height (they use viewBox). */
export const UI_ICONS: Record<UiIconName, string> = (() => {
  const out = {} as Record<UiIconName, string>;
  for (const k of Object.keys(UI_PATHS) as UiIconName[]) out[k] = svg(UI_PATHS[k], 24, 'ico ico-' + k);
  return out;
})();

export type GravityWeightTier = 'heavy' | 'normal' | 'light';

export interface GravityWeightInfo {
  tier: GravityWeightTier;
  /** Card copy, e.g. 'Heavy – bends less'. */
  label: string;
  /** One word, e.g. 'Heavy'. */
  short: string;
  /** The weapon's bodyPull multiplier. */
  pull: number;
  icon: string;
}

const WEIGHT_COPY: Record<GravityWeightTier, [string, string, UiIconName]> = {
  heavy: ['Heavy', 'Heavy – bends less', 'weightHeavy'],
  normal: ['Normal', 'Normal', 'weightNormal'],
  light: ['Light', 'Light – bends more', 'weightLight'],
};

/** A weapon's gravity weight (from WEAPONS[id].bodyPull) for picker cards, the dock and How to Play. */
export function gravityWeight(id: WeaponId): GravityWeightInfo {
  const pull = WEAPONS[id]?.bodyPull ?? 1;
  const tier: GravityWeightTier = pull < 0.97 ? 'heavy' : pull > 1.03 ? 'light' : 'normal';
  const [short, label, icon] = WEIGHT_COPY[tier];
  return { tier, label, short, pull, icon: UI_ICONS[icon] };
}
