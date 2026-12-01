/**
 * Small illustrated SVG scenes for the game modes (setup mode tiles, the main-menu Gravity Well entry,
 * the space battlefield previews and the How to Play gravity page). Pure markup; animation is SMIL motion for the comet plus CSS twinkles,
 * both switched off under reduced motion via menus.css.
 */
import type { GameMode } from '../../core/types.ts';

let uid = 0;
/** Unique id prefix for SVG defs. */
export const artId = (): string => `mnart${++uid}`;

/**
 * Floating asteroid (Gravity Well interspace): a near-flat lit top from x0 to x1 at y, a dark jagged
 * underside hanging `depth` below, a bright top rim and a faint rim light on the underside.
 */
export function asteroidSvg(x0: number, x1: number, y: number, depth: number, seed = 1, rim = '#cfc8ff'): string {
  const id = artId();
  let s = seed * 7919 + 13;
  const r = (): number => ((s = (s * 16807) % 2147483647) / 2147483647);
  const w = x1 - x0;
  const n = Math.max(5, Math.round(w / 5));
  let under = '';
  for (let i = n; i >= 0; i--) {
    const t = i / n;
    const x = x0 + w * t + (i > 0 && i < n ? (r() - 0.5) * 2.4 : 0);
    const d = Math.sin(Math.PI * t) ** 0.8 * depth * (0.75 + r() * 0.35);
    under += ` L${x.toFixed(1)} ${(y + 1.5 + d).toFixed(1)}`;
  }
  const top = `M${x0} ${y + 1.2} Q ${x0 + w * 0.25} ${y - 0.8} ${x0 + w * 0.5} ${y} T ${x1} ${y + 1.2}`;
  return `<defs><linearGradient id="${id}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#8e88b0"/><stop offset=".18" stop-color="#4b4568"/><stop offset="1" stop-color="#14121f"/></linearGradient></defs>
    <path d="${top}${under} Z" fill="url(#${id})"/>
    <path d="${top}" fill="none" stroke="${rim}" stroke-width="1.1" stroke-linecap="round" opacity=".85"/>
    <path d="M${x0 + w * 0.2} ${y + depth * 0.62} Q ${x0 + w * 0.5} ${y + depth * 1.02} ${x0 + w * 0.8} ${y + depth * 0.62}" fill="none" stroke="#7f6cff" stroke-width=".8" opacity=".35"/>`;
}


/** Seeded star field (deterministic so the art never "jumps" between instances). */
export function stars(n: number, w: number, h: number, seed: number, maxY = 1): string {
  let s = seed;
  const r = (): number => ((s = (s * 16807) % 2147483647) / 2147483647);
  let out = '';
  for (let i = 0; i < n; i++) {
    const x = (r() * w).toFixed(1);
    const y = (r() * h * maxY).toFixed(1);
    const rad = (0.35 + r() * r() * 0.9).toFixed(2);
    const cls = i % 4 === 0 ? ' class="mn-art__tw"' : '';
    out += `<circle${cls} cx="${x}" cy="${y}" r="${rad}" fill="#fff" opacity="${(0.35 + r() * 0.6).toFixed(2)}" style="--tw:${(1.6 + r() * 2.4).toFixed(2)}s;--twd:${(-r() * 3).toFixed(2)}s"/>`;
  }
  return out;
}

export const tank = (x: number, y: number, c: string, a: number, s = 1): string =>
  `<g transform="translate(${x} ${y}) scale(${s})"><rect x="-6" y="-3" width="12" height="3.6" rx="1.8" fill="#121624"/>` +
  `<path d="M-5.4 -3 L-4 -6.4 H4 L5.4 -3 Z" fill="${c}"/><circle cy="-6.4" r="2.8" fill="${c}"/>` +
  `<rect x="0" y="-7.2" width="7" height="1.7" rx=".85" fill="${c}" transform="rotate(${a} 0 -6.4)"/></g>`;

/** Ringed planet with day/night shading. */
export function planetSvg(id: string, cx: number, cy: number, r: number, c0: string, c1: string, ring = true, tilt = -16): string {
  const back = ring ? `<ellipse cx="${cx}" cy="${cy}" rx="${r * 1.85}" ry="${r * 0.46}" transform="rotate(${tilt} ${cx} ${cy})" fill="none" stroke="url(#${id}r)" stroke-width="${r * 0.2}" opacity=".55"/>` : '';
  const front = ring
    ? `<path d="M${cx - r * 1.85} ${cy} A ${r * 1.85} ${r * 0.46} 0 0 0 ${cx + r * 1.85} ${cy}" transform="rotate(${tilt} ${cx} ${cy})" fill="none" stroke="url(#${id}r)" stroke-width="${r * 0.2}"/>`
    : '';
  return `<defs>
    <radialGradient id="${id}p" cx="35%" cy="30%" r="80%"><stop offset="0" stop-color="${c0}"/><stop offset=".55" stop-color="${c1}"/><stop offset="1" stop-color="#0b0716"/></radialGradient>
    <radialGradient id="${id}a" cx="50%" cy="50%" r="50%"><stop offset=".62" stop-color="${c0}" stop-opacity=".5"/><stop offset="1" stop-color="${c0}" stop-opacity="0"/></radialGradient>
    <linearGradient id="${id}r" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity=".15"/><stop offset=".5" stop-color="#ffe6c4" stop-opacity=".95"/><stop offset="1" stop-color="#fff" stop-opacity=".2"/></linearGradient>
  </defs>
  <circle cx="${cx}" cy="${cy}" r="${r * 1.45}" fill="url(#${id}a)"/>${back}
  <circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#${id}p)"/>
  <path d="M${cx - r * 0.9} ${cy - r * 0.25} Q ${cx} ${cy - r * 0.05} ${cx + r * 0.95} ${cy - r * 0.35}" stroke="#ffffff" stroke-opacity=".16" stroke-width="${r * 0.14}" fill="none"/>
  <path d="M${cx - r * 0.8} ${cy + r * 0.3} Q ${cx} ${cy + r * 0.45} ${cx + r * 0.9} ${cy + r * 0.2}" stroke="#000" stroke-opacity=".18" stroke-width="${r * 0.12}" fill="none"/>${front}`;
}

/** Black hole: glowing accretion disk around a dark event horizon. */
export function blackHoleSvg(id: string, cx: number, cy: number, r: number): string {
  return `<defs>
    <radialGradient id="${id}h" cx="50%" cy="50%" r="50%"><stop offset=".3" stop-color="#ffb35c" stop-opacity=".55"/><stop offset="1" stop-color="#ff6a3d" stop-opacity="0"/></radialGradient>
    <linearGradient id="${id}d" x1="0" x2="1"><stop offset="0" stop-color="#ff7a3d" stop-opacity="0"/><stop offset=".3" stop-color="#ffd27a"/><stop offset=".55" stop-color="#fff4d6"/><stop offset="1" stop-color="#ff7a3d" stop-opacity="0"/></linearGradient>
  </defs>
  <circle cx="${cx}" cy="${cy}" r="${r * 2.6}" fill="url(#${id}h)"/>
  <ellipse cx="${cx}" cy="${cy}" rx="${r * 2.5}" ry="${r * 0.62}" transform="rotate(-14 ${cx} ${cy})" fill="none" stroke="url(#${id}d)" stroke-width="${r * 0.42}"/>
  <circle cx="${cx}" cy="${cy}" r="${r * 1.12}" fill="none" stroke="#ffe2b0" stroke-width="${r * 0.14}" opacity=".85"/>
  <circle cx="${cx}" cy="${cy}" r="${r}" fill="#030206"/>
  <path d="M${cx - r * 2.5} ${cy} A ${r * 2.5} ${r * 0.62} 0 0 0 ${cx + r * 2.5} ${cy}" transform="rotate(-14 ${cx} ${cy})" fill="none" stroke="url(#${id}d)" stroke-width="${r * 0.42}"/>`;
}

/** Glowing projectile running along a path (SMIL; hidden under reduced motion). */
export const comet = (pathId: string, dur: number, color: string): string =>
  `<g class="mn-art__comet"><circle r="3.6" fill="${color}" opacity=".35"/><circle r="1.6" fill="#fff"/>` +
  `<animateMotion dur="${dur}s" repeatCount="indefinite" rotate="auto" keyPoints="0;1" keyTimes="0;1" calcMode="spline" keySplines=".35 0 .65 1"><mpath href="#${pathId}"/></animateMotion></g>`;

/** Mode tile art, 160x90. */
export function modeArt(mode: GameMode): string {
  const id = `mnart${++uid}`;
  if (mode === 'classic') {
    return `<svg class="mn-art" viewBox="0 0 160 90" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><defs>
      <linearGradient id="${id}s" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#2a3f78"/><stop offset=".55" stop-color="#c0607a"/><stop offset=".85" stop-color="#ffb070"/></linearGradient>
      <linearGradient id="${id}g" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#7fae6a"/><stop offset=".12" stop-color="#4c6b45"/><stop offset="1" stop-color="#1f2a20"/></linearGradient>
      <radialGradient id="${id}u" cx="50%" cy="50%" r="50%"><stop offset=".35" stop-color="#fff2c8"/><stop offset=".5" stop-color="#ffd27a" stop-opacity=".6"/><stop offset="1" stop-color="#ff9a4d" stop-opacity="0"/></radialGradient>
    </defs>
    <rect width="160" height="90" fill="url(#${id}s)"/>
    <circle cx="118" cy="30" r="22" fill="url(#${id}u)"/>
    <path d="M0 62 C 26 50 44 56 66 50 S 112 44 160 54 V90 H0Z" fill="#5a3a5e" opacity=".75"/>
    <path d="M0 72 C 30 64 48 68 72 62 S 122 68 160 58 V90 H0Z" fill="url(#${id}g)"/>
    <g class="mn-art__wind" stroke="#e8f6ff" stroke-width="1.4" stroke-linecap="round" fill="none" opacity=".7">
      <path d="M14 20 H44 a4 4 0 1 0 -4 -4"/><path d="M28 30 H70"/></g>
    <path id="${id}t" d="M28 64 Q 76 -2 128 60" fill="none" stroke="#ffd27a" stroke-width="1.4" stroke-dasharray="0.1 4.2" stroke-linecap="round"/>
    ${tank(28, 67, '#3fc1ff', -55, 1)}${tank(130, 62, '#ff7448', -130, 1)}
    ${comet(`${id}t`, 2.6, '#ffc457')}</svg>`;
  }
  return `<svg class="mn-art" viewBox="0 0 160 90" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><defs>
      <radialGradient id="${id}n" cx="40%" cy="30%" r="80%"><stop offset="0" stop-color="#4a2a8a"/><stop offset=".45" stop-color="#1c1040"/><stop offset="1" stop-color="#05030d"/></radialGradient>
      <radialGradient id="${id}m" cx="78%" cy="20%" r="45%"><stop offset="0" stop-color="#ff5ea8" stop-opacity=".35"/><stop offset="1" stop-color="#ff5ea8" stop-opacity="0"/></radialGradient>
      <linearGradient id="${id}g" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#a6a3c4"/><stop offset=".14" stop-color="#5d5a78"/><stop offset="1" stop-color="#1b1a26"/></linearGradient>
    </defs>
    <rect width="160" height="90" fill="url(#${id}n)"/><rect width="160" height="90" fill="url(#${id}m)"/>
    ${stars(34, 160, 90, 7, 0.8)}
    ${planetSvg(id + 'P', 78, 34, 11, '#7fd8ff', '#3a5bd1')}
    <circle cx="124" cy="14" r="3.8" fill="#c9c4dc"/><circle cx="123" cy="13" r="1" fill="#8c86a8"/><circle cx="125.2" cy="15.4" r=".7" fill="#8c86a8"/>
    ${blackHoleSvg(id + 'B', 112, 60, 3.4)}
    ${asteroidSvg(10, 42, 64, 12, 3)}${asteroidSvg(120, 152, 40, 11, 5)}
    ${asteroidSvg(58, 66, 70, 4, 9)}${asteroidSvg(140, 146, 74, 3, 4)}
    <path id="${id}t" d="M26 61 C 30 36 48 18 70 18 C 94 18 98 42 84 50 C 74 56 84 30 108 26 C 120 24 130 28 136 37" fill="none" stroke="#9ff0ff" stroke-width="1.4" stroke-dasharray="0.1 4.2" stroke-linecap="round"/>
    ${tank(26, 64, '#3fc1ff', -70, 1)}${tank(136, 40, '#ff7448', -120, 1)}
    ${comet(`${id}t`, 3.2, '#7cf0ff')}</svg>`;
}

/** Wide banner art for the main-menu Gravity Well entry (240x80): planet, moon, black hole and a looping shot. */
export function gravityBannerArt(): string {
  const id = `mnart${++uid}`;
  return `<svg class="mn-art" viewBox="0 0 240 80" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    ${stars(40, 240, 80, 19)}
    ${planetSvg(id + 'P', 64, 40, 15, '#ffcf8a', '#c4572e')}
    ${blackHoleSvg(id + 'B', 176, 36, 6)}
    <circle cx="122" cy="16" r="4" fill="#cfc8e8"/><circle cx="121" cy="15" r="1" fill="#8c86a8"/>
    <path id="${id}t" d="M-4 74 C 10 40 34 14 62 18 C 92 22 92 60 66 62 C 44 64 70 30 110 30 C 140 30 150 56 186 58 C 210 60 226 44 246 34" fill="none" stroke="#9ff0ff" stroke-width="1.3" stroke-dasharray="0.1 4.4" stroke-linecap="round" opacity=".8"/>
    ${comet(`${id}t`, 4.6, '#7cf0ff')}</svg>`;
}

/**
 * Gravity bodies laid over a space battlefield preview (160x90, sliced exactly like the cover-fit
 * preview image, so it lines up on any card shape). Real bodies are seeded per game, so this is a
 * fixed showcase: a ringed gas giant and a moon over the nebula, a black hole and a world at the
 * galactic core. A faint dotted shot bends around them to show what they do.
 */
export function spaceBodiesArt(biome: 'nebula' | 'galaxy'): string {
  const id = `mnart${++uid}`;
  const scene = biome === 'galaxy'
    ? `${blackHoleSvg(id + 'B', 106, 28, 5.4)}
       ${planetSvg(id + 'P', 40, 24, 7.5, '#9fd8ff', '#3561c4', false)}
       <path d="M18 60 C 34 34 70 16 92 30 C 104 38 94 48 120 58" fill="none" stroke="#ffe2b0" stroke-width="1.1" stroke-dasharray="0.1 3.6" stroke-linecap="round" opacity=".7"/>`
    : `${planetSvg(id + 'P', 98, 28, 11, '#ffd59a', '#cf6f3a', true, -18)}
       <circle cx="44" cy="19" r="3.6" fill="#d6d0ea"/><circle cx="43" cy="18" r=".9" fill="#8c86a8"/><circle cx="45.2" cy="20.6" r=".7" fill="#8c86a8"/>
       <path d="M18 60 C 30 36 62 18 84 22 C 104 26 100 46 120 58" fill="none" stroke="#9ff0ff" stroke-width="1.1" stroke-dasharray="0.1 3.6" stroke-linecap="round" opacity=".7"/>`;
  return `<svg class="mn-art" viewBox="0 0 160 90" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${scene}</svg>`;
}

/**
 * "Surprise Me" overlay for Gravity Well (160x90, cover-fit like the previews). The card is split into one
 * slice per space biome; each slice gets its own signature body (ringed world for the nebula, black hole at
 * the galactic core) and a floating asteroid with a tank, the two asteroids at different heights as in
 * interspace, joined by a faint bent shot over the "?" mark.
 */
export function randomSpaceArt(biomes: readonly string[]): string {
  const id = artId();
  const n = Math.max(1, biomes.length);
  const w = 160 / n;
  const pads: { x: number; y: number }[] = [];
  let body = '';
  let rocks = '';
  biomes.forEach((b, i) => {
    const cx = w * (i + 0.5);
    const low = i % 2 === 0;
    const y = low ? 66 : 46;
    pads.push({ x: cx + (low ? -6 : 6), y });
    rocks += asteroidSvg(cx - 20, cx + 14, y, 11, 3 + i * 4);
    body += b === 'galaxy'
      ? blackHoleSvg(`${id}b${i}`, cx + (low ? 8 : 10), low ? 30 : 74, 4.2)
      : planetSvg(`${id}p${i}`, cx + (low ? -4 : 2), low ? 27 : 20, 7.5, '#d9b8ff', '#7a46d8', true, -18);
  });
  const tanks = pads.map((p, i) => tank(p.x, p.y, i === 0 ? '#3fc1ff' : '#ff7448', i === 0 ? -64 : -116, 0.9)).join('');
  const a = pads[0];
  const z = pads[pads.length - 1];
  const shot = n > 1
    ? `<path id="${id}t" d="M${a.x + 3} ${a.y - 8} C ${a.x + 8} ${a.y - 44} ${z.x - 30} ${z.y - 44} ${z.x - 4} ${z.y - 8}" fill="none" stroke="#9ff0ff" stroke-width="1.1" stroke-dasharray="0.1 3.6" stroke-linecap="round" opacity=".6"/>${comet(`${id}t`, 3.4, '#7cf0ff')}`
    : '';
  return `<svg class="mn-art" viewBox="0 0 160 90" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    ${stars(30, 160, 90, 23, 0.85)}${body}${shot}${rocks}${tanks}</svg>`;
}

/** How to Play gravity illustrations (160x90). */
export const GRAVITY_ILLU: Record<'pull' | 'absorb' | 'sling' | 'guide' | 'hole', () => string> = {
  pull: () => {
    const id = `mnart${++uid}`;
    return `<svg viewBox="0 0 160 90">${stars(26, 160, 90, 3)}
      <g fill="none" stroke="#9ff0ff" stroke-opacity=".22"><circle cx="86" cy="40" r="22"/><circle cx="86" cy="40" r="32" stroke-opacity=".14"/><circle cx="86" cy="40" r="43" stroke-opacity=".08"/></g>
      ${planetSvg(id, 86, 40, 12, '#7fd8ff', '#3a5bd1', false)}
      <path d="M14 70 Q 60 2 140 60" fill="none" stroke="#ffffff" stroke-opacity=".3" stroke-width="1.3" stroke-dasharray="3 3"/>
      <path id="${id}t" d="M14 70 C 30 34 52 18 70 22 C 84 25 76 36 92 44 C 110 54 124 64 132 82" fill="none" stroke="#9ff0ff" stroke-width="1.6" stroke-dasharray="0.1 4" stroke-linecap="round"/>
      <g stroke="#ffd27a" stroke-width="1.4" stroke-linecap="round"><path d="M68 13 L 78 25"/><path d="M60 26 L 72 31"/></g>
      <g fill="#ffd27a"><path d="M78 25 l-1 -4 -3 2.6z"/><path d="M72 31 l-2.6 -3 -1.4 3.6z"/></g>
      ${comet(`${id}t`, 3, '#7cf0ff')}</svg>`;
  },
  absorb: () => {
    const id = `mnart${++uid}`;
    return `<svg viewBox="0 0 160 90">${stars(26, 160, 90, 5)}
      ${planetSvg(id, 96, 46, 16, '#ffcf8a', '#c4572e', false)}
      <path d="M12 74 C 36 36 60 30 82 38" fill="none" stroke="#ffd27a" stroke-width="1.6" stroke-dasharray="0.1 4" stroke-linecap="round"/>
      <g class="mn-art__pulse" style="transform-origin:82px 38px"><circle cx="82" cy="38" r="8" fill="#fff4d6" opacity=".55"/><circle cx="82" cy="38" r="13" fill="none" stroke="#fff4d6" stroke-width="1.2" opacity=".5"/></g>
      <circle cx="82" cy="38" r="3" fill="#fff"/>
      <g font-family="system-ui, sans-serif" font-weight="800" font-size="9" fill="#ffd9b0" text-anchor="middle"><text x="124" y="18">absorbed</text></g></svg>`;
  },
  sling: () => {
    const id = `mnart${++uid}`;
    return `<svg viewBox="0 0 160 90">${stars(26, 160, 90, 11)}
      ${planetSvg(id, 72, 46, 11, '#c9a8ff', '#6a3fd1', true, -10)}
      <path id="${id}t" d="M8 80 C 24 50 44 28 70 26 C 96 24 98 54 80 62 C 66 68 60 48 90 34 C 116 22 140 14 158 8" fill="none" stroke="#9ff0ff" stroke-width="1.6" stroke-dasharray="0.1 4" stroke-linecap="round"/>
      <g fill="none" stroke="#9ff0ff" stroke-opacity=".5" stroke-width="1"><path d="M138 26 l14 -14 M146 30 l12 -10" stroke-dasharray="2 3"/></g>
      ${comet(`${id}t`, 3.2, '#7cf0ff')}</svg>`;
  },
  guide: () => {
    const id = `mnart${++uid}`;
    return `<svg viewBox="0 0 160 90">${stars(22, 160, 90, 13)}
      ${planetSvg(id, 112, 34, 11, '#7fd8ff', '#3a5bd1', false)}
      ${asteroidSvg(12, 46, 75, 12, 2)}
      <path d="M28 72 C 40 46 60 30 82 26 C 92 24 98 26 102 30" fill="none" stroke="#ffffff" stroke-width="2" stroke-dasharray="0.1 5" stroke-linecap="round"/>
      <path d="M102 30 C 108 36 106 44 98 52" fill="none" stroke="#ffffff" stroke-opacity=".25" stroke-width="1.6" stroke-dasharray="0.1 5" stroke-linecap="round"/>
      <circle cx="102" cy="30" r="2.6" fill="none" stroke="#ffd27a" stroke-width="1.2"/>
      ${tank(28, 75, '#3fc1ff', -60, 1.2)}
      <text x="56" y="18" font-family="system-ui, sans-serif" font-weight="800" font-size="9" fill="#ffd27a" text-anchor="middle">first bend</text></svg>`;
  },
  hole: () => {
    const id = `mnart${++uid}`;
    return `<svg viewBox="0 0 160 90">${stars(26, 160, 90, 17)}
      <g fill="none" stroke="#ffb35c" stroke-opacity=".22"><circle cx="92" cy="44" r="20"/><circle cx="92" cy="44" r="30" stroke-opacity=".14"/><circle cx="92" cy="44" r="42" stroke-opacity=".08"/></g>
      ${blackHoleSvg(id, 92, 44, 7)}
      <path id="${id}t" d="M10 78 C 30 46 56 26 80 30 C 104 34 104 58 90 56 C 82 55 84 48 90 46" fill="none" stroke="#ffd27a" stroke-width="1.6" stroke-dasharray="0.1 4" stroke-linecap="round"/>
      ${comet(`${id}t`, 2.8, '#ffc457')}</svg>`;
  },
};
