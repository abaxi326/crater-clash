/**
 * How to Play illustrations for Gravity Well interspace and skill shots (160x90 SVG scenes). Built from the
 * modeArt primitives; motion (comets, flowing streamlines) is switched off under reduced motion in menus.css.
 */
import { artId, asteroidSvg, blackHoleSvg, comet, planetSvg, stars, tank } from './modeArt.ts';

const TXT = 'font-family="system-ui, sans-serif" font-weight="800" text-anchor="middle"';
const dots = (d: string, color: string): string =>
  `<path d="${d}" fill="none" stroke="${color}" stroke-width="1.6" stroke-dasharray="0.1 4" stroke-linecap="round"/>`;
const label = (x: number, y: number, text: string, color = '#ffd27a', size = 8.5): string =>
  `<text x="${x}" y="${y}" ${TXT} font-size="${size}" fill="${color}" stroke="#07060f" stroke-width="2.6" paint-order="stroke" stroke-linejoin="round">${text}</text>`;
/** A gold "+N" bonus burst. */
const burst = (x: number, y: number, text: string): string =>
  `<g transform="translate(${x} ${y})"><circle r="9" fill="#ffc457" opacity=".22"/>` +
  `<path d="M0 -8 L2 -2.4 L8 -2.6 L3.2 1 L5 7 L0 3.4 L-5 7 L-3.2 1 L-8 -2.6 L-2 -2.4Z" fill="#fff1c0"/></g>` +
  label(x, y - 11, text, '#ffd27a', 8);
const trick = (id: string, d: string, dur: number): string =>
  `<path id="${id}t" d="${d}" fill="none" stroke="#ffd27a" stroke-width="1.6" stroke-dasharray="0.1 4" stroke-linecap="round"/>` +
  comet(`${id}t`, dur, '#ffc457');

export type SpaceIllu =
  | 'interspace' | 'flow' | 'weights' | 'comet'
  | 'slingshot' | 'orbit' | 'eventHorizon' | 'longShot' | 'bankShot' | 'nearMiss';

const FLOW_LINES = [
  'M0 10 C 30 14 50 24 58 34', 'M0 40 C 24 40 40 40 52 42', 'M0 74 C 26 70 44 58 56 50',
  'M48 0 C 50 14 54 24 60 32', 'M60 90 C 60 72 62 60 64 52', 'M100 0 C 92 14 76 24 68 34',
  'M160 6 C 140 12 124 22 116 32', 'M160 44 C 144 44 132 46 122 46', 'M160 84 C 142 80 126 66 118 56',
  'M104 90 C 106 74 110 64 114 56', 'M92 46 C 98 46 104 46 108 46', 'M128 0 C 124 14 120 24 118 34',
];

export const SPACE_ILLU: Record<SpaceIllu, () => string> = {
  /** Two home asteroids at different heights, small drifting rocks, open void below, bodies between. */
  interspace: () => {
    const id = artId();
    return `<svg viewBox="0 0 160 90">${stars(30, 160, 90, 23)}
      ${planetSvg(id + 'a', 80, 30, 10, '#ffcf8a', '#c4572e', true, -12)}
      <circle cx="54" cy="62" r="4" fill="#d6d0ea"/><circle cx="53" cy="61" r="1" fill="#8c86a8"/>
      ${blackHoleSvg(id + 'b', 112, 64, 3.2)}
      ${asteroidSvg(8, 40, 58, 12, 3)}${asteroidSvg(124, 154, 30, 11, 6)}
      ${asteroidSvg(88, 96, 80, 4, 8)}${asteroidSvg(30, 36, 20, 3, 2)}
      ${tank(24, 58, '#3fc1ff', -60, 1.05)}${tank(139, 30, '#ff7448', -125, 1.05)}
      ${label(24, 76, 'low pad', '#b5ecff', 7)}${label(139, 48, 'high pad', '#ffc6a8', 7)}
      ${label(80, 87, 'open void below', '#a99fd6', 7)}</svg>`;
  },
  /** Streamlines of the field pouring into two wells, with pulses flowing along them. */
  flow: () => {
    const id = artId();
    const paths = FLOW_LINES.map((d, i) =>
      `<path d="${d}" fill="none" stroke="#7fe6ff" stroke-width="1" stroke-linecap="round" opacity="${(0.32 + (i % 3) * 0.1).toFixed(2)}"/>` +
      `<path class="mn-art__flow" d="${d}" fill="none" stroke="#dffaff" stroke-width="1.3" stroke-linecap="round" stroke-dasharray="5 26" style="--fd:${(-i * 0.37).toFixed(2)}s"/>`).join('');
    return `<svg viewBox="0 0 160 90">${stars(20, 160, 90, 29)}${paths}
      ${planetSvg(id + 'a', 64, 42, 10, '#7fd8ff', '#3a5bd1', false)}
      ${planetSvg(id + 'b', 120, 46, 8, '#c9a8ff', '#6a3fd1', false)}</svg>`;
  },
  /** One launch, three gravity weights: heavy bends less, light bends more. */
  weights: () => {
    const id = artId();
    return `<svg viewBox="0 0 160 90">${stars(22, 160, 90, 31)}
      ${planetSvg(id, 104, 62, 12, '#ffcf8a', '#c4572e', false)}
      ${asteroidSvg(4, 30, 30, 9, 4)}${tank(16, 30, '#3fc1ff', -14, 1.05)}
      ${dots('M26 25 C 60 20 100 22 158 30', '#ffb46e')}
      ${dots('M26 25 C 58 22 80 26 92 40', '#c4d0e8')}
      ${dots('M26 25 C 52 24 66 34 74 56 C 78 66 86 74 90 74', '#7fe6ff')}
      ${label(146, 22, 'heavy', '#ffb46e', 7.5)}${label(100, 34, 'normal', '#c4d0e8', 7.5)}${label(58, 72, 'light', '#7fe6ff', 7.5)}</svg>`;
  },
  /** The Comet whips around a planet and comes out faster: a bigger blast. */
  comet: () => {
    const id = artId();
    return `<svg viewBox="0 0 160 90">${stars(24, 160, 90, 37)}
      ${planetSvg(id, 70, 42, 11, '#7fd8ff', '#3a5bd1', false)}
      <path id="${id}t" d="M6 82 C 22 58 40 30 64 24 C 88 18 92 46 76 56 C 66 62 92 64 128 60" fill="none" stroke="#9ff3ff" stroke-width="1.2" stroke-dasharray="0.1 3.6" stroke-linecap="round" opacity=".7"/>
      <path d="M104 61 L 128 60" stroke="#dffaff" stroke-width="3" stroke-linecap="round" opacity=".55"/>
      <path d="M90 62 L 128 60" stroke="#9ff3ff" stroke-width="1.4" stroke-linecap="round" opacity=".5"/>
      <g transform="translate(136 60)"><circle r="12" fill="#9ff3ff" opacity=".18"/><circle r="7" fill="#dffaff" opacity=".45"/><circle r="3" fill="#fff"/></g>
      ${label(26, 54, 'slow', '#9fb3c8', 7.5)}${label(114, 50, 'FAST', '#dffaff', 8.5)}
      ${comet(`${id}t`, 3, '#bff6ff')}</svg>`;
  },
  slingshot: () => {
    const id = artId();
    return `<svg viewBox="0 0 160 90">${stars(22, 160, 90, 41)}
      ${planetSvg(id + 'a', 54, 40, 9, '#c9a8ff', '#6a3fd1', false)}
      ${planetSvg(id + 'b', 108, 52, 8, '#7fd8ff', '#3a5bd1', false)}
      <circle cx="54" cy="40" r="20" fill="none" stroke="#ffd27a" stroke-opacity=".28" stroke-dasharray="2 3"/>
      <circle cx="108" cy="52" r="18" fill="none" stroke="#ffd27a" stroke-opacity=".28" stroke-dasharray="2 3"/>
      ${trick(id, 'M4 84 C 20 60 34 32 52 26 C 70 20 72 42 62 50 C 76 66 98 72 112 64 C 124 56 124 40 152 18', 3.4)}
      ${label(54, 14, '1', '#ffd27a', 8)}${label(134, 78, '2', '#ffd27a', 8)}</svg>`;
  },
  orbit: () => {
    const id = artId();
    return `<svg viewBox="0 0 160 90">${stars(22, 160, 90, 43)}
      ${planetSvg(id, 82, 44, 11, '#ffcf8a', '#c4572e', false)}
      <path d="M100 30 A 22 22 0 1 1 64 30" fill="none" stroke="#fff1c0" stroke-width="1" stroke-opacity=".5"/>
      ${trick(id, 'M6 80 C 30 60 50 30 78 22 C 106 14 112 50 96 62 C 80 74 56 62 60 42 C 64 24 92 18 114 26 C 132 32 144 28 156 20', 3.6)}
      ${label(82, 86, '270° around one body', '#ffd27a', 7.5)}</svg>`;
  },
  eventHorizon: () => {
    const id = artId();
    return `<svg viewBox="0 0 160 90">${stars(24, 160, 90, 47)}
      <circle cx="84" cy="42" r="15" fill="none" stroke="#ffb35c" stroke-opacity=".5" stroke-dasharray="2 2.4"/>
      ${blackHoleSvg(id, 84, 42, 8)}
      ${trick(id, 'M6 78 C 30 56 56 30 76 26 C 96 22 104 34 100 46 C 98 54 112 64 156 70', 3)}
      ${label(124, 20, 'skim the edge', '#ffd27a', 7.5)}</svg>`;
  },
  longShot: () => {
    const id = artId();
    return `<svg viewBox="0 0 160 90">${stars(24, 160, 90, 53)}
      ${planetSvg(id + 'a', 46, 30, 7, '#7fd8ff', '#3a5bd1', false)}
      ${planetSvg(id + 'b', 112, 30, 7, '#c9a8ff', '#6a3fd1', false)}
      ${asteroidSvg(4, 24, 76, 7, 5)}${tank(14, 76, '#3fc1ff', -80, 0.95)}
      ${asteroidSvg(132, 154, 66, 7, 7)}${tank(144, 66, '#ff7448', -120, 0.95)}
      ${trick(id, 'M14 70 C 10 40 30 10 58 18 C 86 26 60 60 84 64 C 108 68 96 12 132 14 C 156 16 156 50 144 60', 4.2)}
      ${label(80, 87, 'a very long flight', '#ffd27a', 7.5)}</svg>`;
  },
  bankShot: () => {
    const id = artId();
    return `<svg viewBox="0 0 160 90">${stars(20, 160, 90, 59)}
      ${asteroidSvg(60, 100, 66, 10, 3)}
      ${asteroidSvg(4, 30, 40, 9, 9)}${tank(16, 40, '#3fc1ff', -30, 1)}
      ${asteroidSvg(126, 154, 30, 9, 2)}${tank(140, 30, '#ff7448', -130, 1)}
      <g transform="translate(78 65)"><circle r="6" fill="#fff1c0" opacity=".35"/><path d="M-4 -4 L4 4 M4 -4 L-4 4" stroke="#fff1c0" stroke-width="1.2"/></g>
      ${trick(id, 'M24 35 C 46 34 64 46 78 65 C 94 44 118 30 138 27', 2.8)}
      ${label(80, 87, 'rebound or skip', '#ffd27a', 7.5)}</svg>`;
  },
  nearMiss: () =>
    `<svg viewBox="0 0 160 90">${stars(20, 160, 90, 61)}
      ${asteroidSvg(96, 140, 58, 12, 4)}${tank(124, 58, '#ff7448', -140, 1.15)}
      ${dots('M10 80 C 30 40 60 26 90 38', '#9fb3c8')}
      <g transform="translate(94 40)"><circle r="14" fill="#ff8a3d" opacity=".25"/><circle r="8" fill="#ffd27a" opacity=".55"/><circle r="3.4" fill="#fff"/></g>
      ${label(122, 22, 'SO CLOSE', '#dfe7f5', 9)}</svg>`,
};

/** Skill-shot hero art: a planned path around a planet ending in a gold bonus burst on the rival. */
export function skillHeroArt(): string {
  const id = artId();
  return `<svg viewBox="0 0 160 90">${stars(26, 160, 90, 67)}
    ${planetSvg(id, 74, 34, 10, '#c9a8ff', '#6a3fd1', true, -14)}
    ${asteroidSvg(4, 30, 74, 8, 3)}${tank(16, 74, '#3fc1ff', -70, 1)}
    ${asteroidSvg(124, 154, 60, 9, 6)}${tank(140, 60, '#ff7448', -120, 1)}
    ${trick(id, 'M18 68 C 22 40 44 14 72 16 C 100 18 94 52 74 52 C 58 52 78 30 108 36 C 124 40 134 48 140 56', 3.6)}
    ${burst(138, 46, '+18')}</svg>`;
}
