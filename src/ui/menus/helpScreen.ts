/** How to Play: illustrated basics, terrain layouts + controls, Gravity Well, and the weapon roster (with the new families). */
import {
  BANK_SHOT_BONUS, EVENT_HORIZON_BONUS, LONG_SHOT_BONUS, LONG_SHOT_DISTANCE, ORBIT_ANGLE, ORBIT_BONUS, SKILL_BONUS_CAP,
  SLINGSHOT_BONUS, SLINGSHOT_MAX,
} from '../../core/constants.ts';
import { BIOMES, BIOME_IDS } from '../../core/biomes.ts';
import { LAYOUT_INFO, TERRAIN_LAYOUTS } from '../../core/layouts.ts';
import type { SkillKind } from '../../core/types.ts';
import { ALL_WEAPON_IDS, GRAVITY_WEAPON_ORDER, WEAPONS, WEAPON_ORDER, type WeaponCategory, type WeaponId } from '../../core/weapons.ts';
import { SKILL_KIND_NAME, skillIcon } from '../hud/skill.ts';
import { gravityWeight, type GravityWeightTier } from '../icons.ts';
import { h, header, iconEl, raw, stagger, type Screen, type ScreenCtx } from './dom.ts';
import { icon, weaponIcon, type UiIconName } from './iconProvider.ts';
import { layoutArt } from './layoutArt.ts';
import { GRAVITY_ILLU } from './modeArt.ts';
import { SPACE_ILLU, skillHeroArt, type SpaceIllu } from './spaceArt.ts';

const G = '<path d="M0 74 C 30 66 46 70 70 64 S 120 70 160 60 V 90 H 0 Z" fill="url(#hg)"/>';
const DEFS = '<defs><linearGradient id="hg" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#6e8c63"/><stop offset=".1" stop-color="#4c5f45"/><stop offset="1" stop-color="#252c25"/></linearGradient></defs>';
const tank = (x: number, y: number, c: string, a = -40): string =>
  `<g transform="translate(${x} ${y})"><rect x="-9" y="-4" width="18" height="5" rx="2.5" fill="#1b2230"/>` +
  `<path d="M-8 -4 L-6 -9 H6 L8 -4 Z" fill="${c}"/><circle cy="-9" r="4" fill="${c}"/>` +
  `<rect x="0" y="-10.2" width="10" height="2.4" rx="1.2" fill="${c}" transform="rotate(${a} 0 -9)"/></g>`;

const ILLU = {
  aim: `<svg viewBox="0 0 160 90">${DEFS}${G}
    <path d="M30 56 Q 78 -6 128 58" fill="none" stroke="#ffc457" stroke-width="2" stroke-dasharray="1 5" stroke-linecap="round"/>
    <path d="M44 66 A 14 14 0 0 0 38 54" fill="none" stroke="#b5ecff" stroke-width="1.6"/>
    ${tank(30, 68, '#3fc1ff', -52)}${tank(130, 62, '#ff7448', -140)}
    <circle cx="128" cy="58" r="9" fill="#ffc457" opacity=".35"/><circle cx="128" cy="58" r="4" fill="#fff4d6"/>
    <rect x="12" y="10" width="40" height="5" rx="2.5" fill="#ffffff22"/><rect x="12" y="10" width="28" height="5" rx="2.5" fill="#ffc457"/></svg>`,
  wind: `<svg viewBox="0 0 160 90">${DEFS}${G}
    <g stroke="#b5ecff" stroke-width="2" stroke-linecap="round" fill="none" opacity=".75">
      <path d="M20 22 H70 a6 6 0 1 0 -6 -6"/><path d="M34 34 H96"/><path d="M50 46 H88 a6 6 0 1 1 -6 6"/></g>
    <path d="M30 62 Q 60 0 120 50" fill="none" stroke="#ffc457" stroke-width="2" stroke-dasharray="1 5" stroke-linecap="round"/>
    <path d="M30 62 Q 60 6 92 58" fill="none" stroke="#ffffff55" stroke-width="1.5" stroke-dasharray="3 4"/>
    <path d="M128 18 l10 4 -10 4z" fill="#ff7448"/><path d="M128 16 V 44" stroke="#dfe7f5" stroke-width="1.6"/>
    ${tank(30, 68, '#3fc1ff', -60)}</svg>`,
  terrain: `<svg viewBox="0 0 160 90"><defs><linearGradient id="hg2" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#c98a52"/><stop offset=".12" stop-color="#8e5a36"/><stop offset="1" stop-color="#3c2418"/></linearGradient></defs>
    <path d="M0 52 H58 A22 22 0 0 0 102 52 H160 V90 H0 Z" fill="url(#hg2)"/>
    <path d="M60 52 A20 20 0 0 0 100 52" fill="none" stroke="#ff8a3d" stroke-width="2.4" opacity=".9"/>
    <rect x="72" y="26" width="14" height="10" rx="2" fill="#a86c40" transform="rotate(14 79 31)"/>
    <rect x="92" y="18" width="8" height="7" rx="1.5" fill="#8e5a36" transform="rotate(-20 96 21)"/>
    <path d="M79 40 v8 M96 30 v10" stroke="#ffffffaa" stroke-width="1.6" stroke-linecap="round" stroke-dasharray="2 3"/>
    ${tank(122, 52, '#ff7448', -150)}${tank(30, 52, '#3fc1ff', -40)}</svg>`,
  score: `<svg viewBox="0 0 160 90">${DEFS}${G}
    <path d="M30 60 Q 76 0 118 56" fill="none" stroke="#b5ecff" stroke-width="1.6" stroke-dasharray="1 5" stroke-linecap="round" opacity=".8"/>
    <g transform="translate(120 58)"><circle r="17" fill="#ffc457" opacity=".18"/><circle r="10" fill="#ffc457" opacity=".35"/>
      <path d="M0 -14 L3 -4 L13 -6 L5 1 L11 10 L1 5 L-4 14 L-4 4 L-14 4 L-6 -2 L-11 -11 L-2 -5 Z" fill="#fff1c0"/></g>
    ${tank(30, 68, '#3fc1ff', -52)}${tank(124, 62, '#ff7448', -140)}
    <g font-family="system-ui, sans-serif" font-weight="900" text-anchor="middle">
      <text x="98" y="26" font-size="17" fill="#0c0f1a" stroke="#0c0f1a" stroke-width="4" stroke-linejoin="round">+48</text>
      <text x="98" y="26" font-size="17" fill="#b5ecff">+48</text></g>
    <rect x="10" y="8" width="44" height="16" rx="8" fill="#0c0f1aaa" stroke="#3fc1ff88"/>
    <circle cx="19" cy="16" r="3.2" fill="#3fc1ff"/>
    <text x="40" y="20" font-family="system-ui, sans-serif" font-weight="800" font-size="10" fill="#e8f7ff" text-anchor="middle">212</text></svg>`,
  crates: `<svg viewBox="0 0 160 90">${DEFS}${G}
    <path d="M58 30 Q 80 2 102 30 Z" fill="#ffc457"/><path d="M58 30 Q 80 14 102 30" fill="#ff8a3d"/>
    <path d="M60 30 L74 52 M100 30 L86 52 M80 30 V52" stroke="#e8ecf5" stroke-width="1.2"/>
    <rect x="70" y="50" width="20" height="16" rx="2.5" fill="#9c6b3f" stroke="#ffd28a" stroke-width="1.4"/>
    <path d="M70 58 H90 M80 50 V66" stroke="#ffd28a" stroke-width="1.2"/>
    <g fill="#fff4d6"><circle cx="50" cy="20" r="1.4"/><circle cx="112" cy="40" r="1.2"/><circle cx="118" cy="16" r="1"/></g></svg>`,
};

const TIPS: { illu: keyof typeof ILLU; title: string; text: string }[] = [
  { illu: 'aim', title: 'Aim, power, fire', text: 'Set the barrel angle and shot power, then fire. Players take turns, one shot each.' },
  { illu: 'wind', title: 'Wind, if you want it', text: 'Skies are calm by default. Turn Wind on (or Strong) in Settings and it shifts every turn and bends every shell.' },
  { illu: 'score', title: 'Every hit scores', text: 'Tanks can’t be destroyed. Every point of damage a tank takes goes to its rival’s score.' },
  { illu: 'crates', title: 'Bonus shots', text: 'Supply crates parachute in. Blast one to claim an extra shot of the weapon inside.' },
];

/** Score-mode rules, shown under the illustrated basics. */
/** "Comes back around": a self-inflicted hit (custom glyph; the UI icon set has no boomerang). */
const BOOMERANG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19.5 13.5A7.5 7.5 0 1 1 16.8 6"/><path d="M17.5 2.5v4h-4"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/></svg>';

const RULES: { icon: UiIconName | { svg: string }; title: string; text: string }[] = [
  { icon: 'arsenal', title: 'The deal', text: `Each game deals 10, 15 or all ${WEAPON_ORDER.length} weapons at random (15 unless you pick otherwise in setup). Both players get the same set, one shot apiece.` },
  { icon: 'fire', title: 'Damage is points', text: 'Every point of damage dealt to a tank is scored by its opponent. No health bars, no knockouts.' },
  { icon: { svg: BOOMERANG }, title: 'Self-hits feed the rival', text: 'Caught in your own blast, or knocked into a crater? Those points go to your opponent.' },
  { icon: 'shield', title: 'Shields deny points', text: 'Damage soaked by a shield scores nothing for anyone.' },
  { icon: 'crate', title: 'Crates give bonus shots', text: 'A collected crate adds one more shot of its weapon to your arsenal.' },
  { icon: 'trophy', title: 'Final tally', text: 'The game ends once every weapon has been fired. Highest score wins; equal scores draw.' },
];

/** Gravity Well page: interspace, illustrated physics, gravity weights, skill shots, then the mode's rules. */
type GwIllu = { kind: 'g'; key: keyof typeof GRAVITY_ILLU } | { kind: 's'; key: SpaceIllu };
const gi = (key: keyof typeof GRAVITY_ILLU): GwIllu => ({ kind: 'g', key });
const si = (key: SpaceIllu): GwIllu => ({ kind: 's', key });
const illu = (i: GwIllu): string => (i.kind === 'g' ? GRAVITY_ILLU[i.key]() : SPACE_ILLU[i.key]());

const GW_TIPS: { illu: GwIllu; title: string; text: string }[] = [
  { illu: si('interspace'), title: 'Interspace', text: 'Each tank holds its own floating asteroid at a different height, with a few small rocks drifting between and open void below.' },
  { illu: gi('pull'), title: 'Everything pulls', text: '3 to 5 planets, moons and gas giants tug every shot. Drift gravity is weak out here, so the bodies decide where it goes.' },
  { illu: si('flow'), title: 'Read the flow lines', text: 'Glowing streamlines show the field: they run toward each well and crowd together where the pull is strongest.' },
  { illu: si('weights'), title: 'Gravity weights', text: 'Heavy shells shrug off the pull, light ones swing wide. Pick the weapon whose curve fits the path you see.' },
  { illu: si('comet'), title: 'The Comet', text: 'Replaces Faultline in space. It hits harder the faster it lands, so whip it around a planet to supercharge it.' },
  { illu: gi('guide'), title: 'Trust the first bend', text: 'The aim guide only shows the launch. Reading the rest of the path is the skill, and the reward.' },
  { illu: gi('absorb'), title: 'Don’t touch', text: 'A shot that hits a body is swallowed whole: no crater, no points.' },
  { illu: gi('hole'), title: 'Black holes', text: 'The strongest pull on the field. Stray too close and the shot spirals in and vanishes.' },
];

/** The two weapon families added to the arsenal, featured at the top of the Arsenal page. */
const FAMILIES: { icon: UiIconName; title: string; text: string; ids: WeaponId[] }[] = [
  { icon: 'bonus', title: 'Sky strikes & clusters', text: 'One impact that keeps on giving: a meteor shower, a marching chain of blasts, bomblets that split again.', ids: ['meteor', 'domino', 'hydra'] },
  { icon: 'terrain', title: 'Terrain shapers', text: 'Rewrite the battlefield: eat channels, raise walls, build a volcano or open the ground beneath a rival.', ids: ['acid', 'rampart', 'caldera', 'sinkhole'] },
];
const NEW_WEAPONS = new Set<WeaponId>(FAMILIES.flatMap(f => f.ids));

const pct = (v: number): string => `+${Math.round(v * 100)}%`;
const SKILLS: { kind: SkillKind; illu: SpaceIllu; text: string; bonus: string }[] = [
  { kind: 'slingshot', illu: 'slingshot', text: 'Pass close by a body on the way. Each different body counts.', bonus: `${pct(SLINGSHOT_BONUS)} per body, up to ${SLINGSHOT_MAX}` },
  { kind: 'orbit', illu: 'orbit', text: `Loop at least ${Math.round((ORBIT_ANGLE * 180) / Math.PI / 10) * 10}° around a single body before you land.`, bonus: pct(ORBIT_BONUS) },
  { kind: 'eventHorizon', illu: 'eventHorizon', text: 'Graze a black hole’s edge and escape its pull.', bonus: pct(EVENT_HORIZON_BONUS) },
  { kind: 'longShot', illu: 'longShot', text: `Score after a winding flight of ${LONG_SHOT_DISTANCE.toLocaleString('en-US')} px or more.`, bonus: pct(LONG_SHOT_BONUS) },
  { kind: 'bankShot', illu: 'bankShot', text: 'Score after a Ricochet rebound or a Skipstone skip.', bonus: pct(BANK_SHOT_BONUS) },
];

const GW_RULES: { icon: UiIconName; title: string; text: string }[] = [
  { icon: 'asteroid', title: 'Anchored on your rock', text: 'Tanks never fall off. You can drive to the edge of your asteroid, but never off it.' },
  { icon: 'orbit', title: 'Low gravity, no wind', text: 'Shells float further and no wind blows. Shots that leave the field on any side are gone.' },
  { icon: 'crate', title: 'No supply drops', text: 'Nothing parachutes into deep space: every player gets exactly one shot of each weapon.' },
  { icon: 'trophy', title: 'Same scoring, plus bonuses', text: 'Damage scores for the rival and the highest score wins. Skill shots add bonus points on top.' },
];

/** Weapons grouped by gravity weight (Gravity Well arsenal). */
function weightTable(): HTMLElement {
  const wrap = h('div', 'mn-weights st', { role: 'list' });
  const tiers: [GravityWeightTier, string, string][] = [
    ['heavy', 'Heavy', 'Bends less'], ['normal', 'Normal', 'Standard curve'], ['light', 'Light', 'Bends more'],
  ];
  for (const [tier, name, sub] of tiers) {
    const ids = GRAVITY_WEAPON_ORDER.filter(id => gravityWeight(id).tier === tier)
      .sort((x, y) => WEAPONS[x].bodyPull - WEAPONS[y].bodyPull);
    const list = h('div', 'mn-weights__list');
    for (const id of ids) {
      const chip = raw('span', 'mn-weights__w', weaponIcon(id, 22));
      chip.append(h('span', null, null, WEAPONS[id].name));
      chip.title = `${WEAPONS[id].name}: pull ×${WEAPONS[id].bodyPull}`;
      list.append(chip);
    }
    wrap.append(h('div', `mn-weights__col is-${tier}`, { role: 'listitem' },
      h('div', 'mn-weights__head', null, raw('span', 'mn-weights__ico', gravityWeight(ids[0] ?? 'ember').icon),
        h('b', null, null, name), h('span', null, null, sub)), list));
  }
  return wrap;
}

const CONTROLS: [string, string, string, string][] = [
  ['Aim', '← →', 'Drag on the battlefield', 'Drag'],
  ['Fine aim', 'Shift + ← →', '', ''],
  ['Power', '↑ ↓', 'Drag further / closer', 'Drag'],
  ['Drive', 'A  D', 'Move buttons', 'Move buttons'],
  ['Weapon', 'Q  E  ·  Tab', 'Wheel · Weapon button', 'Weapon button'],
  ['Fire', 'Space · Enter', 'Fire button', 'Fire button'],
  ['Pause', 'Esc · P', 'Pause button', 'Pause button'],
];

const CATEGORY: Record<WeaponCategory, string> = {
  shell: 'Shell', cluster: 'Cluster', trick: 'Trick shot', elemental: 'Elemental', terrain: 'Terrain', utility: 'Utility',
};

const keys = (s: string): HTMLElement => {
  const wrap = h('span', 'mn-keys');
  if (!s) { wrap.append(h('span', 'mn-dim', null, '—')); return wrap; }
  for (const part of s.split(/\s+/)) {
    if (part === '·' || part === '+') wrap.append(h('span', 'mn-dim', null, part));
    else wrap.append(h('kbd', 'mn-kbd', null, part));
  }
  return wrap;
};

export class HelpScreen implements Screen {
  readonly id = 'help' as const;
  readonly el: HTMLElement;
  private readonly ctx: ScreenCtx;
  private readonly tabs: HTMLButtonElement[] = [];
  private readonly pages: HTMLElement[] = [];
  private readonly scroll: HTMLElement;
  private page = 0;

  constructor(ctx: ScreenCtx) {
    this.ctx = ctx;
    const el = h('section', 'mn-screen mn-help', { 'aria-label': 'How to play' });
    const head = header('How to Play', 'Field manual', () => ctx.back());
    const tabbar = h('div', 'mn-tabs st', { role: 'tablist' });
    const labels = ['Basics', 'Gravity Well', 'Arsenal'];
    tabbar.style.setProperty('--tabs', String(labels.length));
    labels.forEach((label, i) => {
      const t = h('button', `mn-tab${i === 1 ? ' mn-tab--new' : ''}`, { type: 'button', role: 'tab', id: `mn-tab-${i}`, 'aria-controls': `mn-page-${i}` }, label);
      if (i === 1) t.append(h('span', 'mn-badge', { 'aria-hidden': 'true' }, 'New'));
      const pick = (): void => { if (this.page !== i) { ctx.sound('select'); this.setPage(i); } };
      t.addEventListener('click', pick);
      // Arrow-key focus switches tabs immediately (standard tablist behaviour).
      t.addEventListener('focus', pick);
      this.tabs.push(t);
      tabbar.append(t);
    });
    head.append(tabbar);

    // Basics
    const tips = h('div', 'mn-tips');
    for (const t of TIPS) {
      tips.append(h('article', 'mn-tip st', null,
        raw('div', 'mn-tip__illu', ILLU[t.illu]), h('h4', 'mn-tip__title', null, t.title), h('p', 'mn-tip__text', null, t.text)));
    }
    const rules = h('div', 'mn-rules');
    for (const r of RULES) {
      rules.append(h('div', 'mn-rulecard st', null, typeof r.icon === 'string' ? iconEl(r.icon, 'mn-rulecard__ico') : raw('span', 'mn-rulecard__ico', r.icon.svg),
        h('div', 'mn-rulecard__body', null, h('b', 'mn-rulecard__title', null, r.title), h('span', 'mn-rulecard__text', null, r.text))));
    }
    const table = h('div', 'mn-controls st', { role: 'table', 'aria-label': 'Controls' });
    table.append(h('div', 'mn-controls__row mn-controls__head', { role: 'row' },
      h('span', null, { role: 'columnheader' }, ''), h('span', null, { role: 'columnheader' }, 'Keyboard'),
      h('span', null, { role: 'columnheader' }, 'Mouse'), h('span', null, { role: 'columnheader' }, 'Touch')));
    for (const [what, kb, mouse, touch] of CONTROLS) {
      table.append(h('div', 'mn-controls__row', { role: 'row' },
        h('span', 'mn-controls__what', { role: 'rowheader' }, what), h('span', null, { role: 'cell' }, keys(kb)),
        h('span', 'mn-controls__txt', { role: 'cell' }, mouse || '—'), h('span', 'mn-controls__txt', { role: 'cell' }, touch || '—')));
    }
    const layouts = h('div', 'mn-layouts', { role: 'list' });
    TERRAIN_LAYOUTS.forEach((id, i) => {
      const info = LAYOUT_INFO[id];
      // Each preview wears a different world's colours: any layout can meet any biome.
      const palette = BIOMES[BIOME_IDS[i % BIOME_IDS.length]]?.palette ?? null;
      layouts.append(h('div', 'mn-layout st', { role: 'listitem' },
        raw('div', 'mn-layout__art', layoutArt(id, palette)),
        h('div', 'mn-layout__body', null, h('b', 'mn-layout__name', null, info.name), h('span', 'mn-layout__tag', null, info.tagline))));
    });
    const basics = h('div', 'mn-page', { role: 'tabpanel', id: 'mn-page-0', 'aria-labelledby': 'mn-tab-0' },
      tips, h('h3', 'mn-panel__title st', null, 'Scoring rules'), rules,
      h('h3', 'mn-panel__title st', null, 'Terrain layouts'),
      h('p', 'mn-help__note st', null, `Classic battlefields pair ${BIOME_IDS.length} worlds with ${TERRAIN_LAYOUTS.length} layouts, and every game rolls its own hills and hollows. Pick a layout in setup, or leave it on Random.`),
      layouts,
      h('h3', 'mn-panel__title st', null, 'Controls'), table);

    // Gravity Well
    const gwTips = h('div', 'mn-tips mn-tips--gw');
    for (const t of GW_TIPS) {
      gwTips.append(h('article', 'mn-tip st', null,
        raw('div', 'mn-tip__illu', illu(t.illu)), h('h4', 'mn-tip__title', null, t.title), h('p', 'mn-tip__text', null, t.text)));
    }
    const skills = h('div', 'mn-skills');
    skills.append(h('article', 'mn-skill mn-skill--hero st', null,
      raw('div', 'mn-skill__illu', skillHeroArt()),
      h('div', 'mn-skill__body', null,
        h('h4', 'mn-skill__title', null, raw('span', 'mn-skill__ico', icon('bonus')), 'Plan it, earn it'),
        h('p', 'mn-skill__text', null, 'A planned path pays. When a trick shot scores against your rival, ',
          h('b', null, null, 'each trick adds a share of that damage as bonus points'), `, up to ${pct(SKILL_BONUS_CAP)} in all. Bonuses light up as a gold chip on your card.`))));
    for (const k of SKILLS) {
      skills.append(h('article', 'mn-skill st', null,
        raw('div', 'mn-skill__illu', SPACE_ILLU[k.illu]()),
        h('div', 'mn-skill__body', null,
          h('h4', 'mn-skill__title', null, raw('span', 'mn-skill__ico', skillIcon(k.kind)), SKILL_KIND_NAME[k.kind]),
          h('span', 'mn-skill__bonus tabular', null, k.bonus),
          h('p', 'mn-skill__text', null, k.text))));
    }
    skills.append(h('article', 'mn-skill mn-skill--miss st', null,
      raw('div', 'mn-skill__illu', SPACE_ILLU.nearMiss()),
      h('div', 'mn-skill__body', null,
        h('h4', 'mn-skill__title', null, raw('span', 'mn-skill__ico', icon('target')), 'So close'),
        h('p', 'mn-skill__text', null, 'A blast that only just misses the rival is flagged, so you know how little to adjust next time.'))));
    const gwRules = h('div', 'mn-rules mn-rules--gw');
    for (const r of GW_RULES) {
      gwRules.append(h('div', 'mn-rulecard mn-rulecard--gw st', null, iconEl(r.icon, 'mn-rulecard__ico'),
        h('div', 'mn-rulecard__body', null, h('b', 'mn-rulecard__title', null, r.title), h('span', 'mn-rulecard__text', null, r.text))));
    }
    const gravity = h('div', 'mn-page', { role: 'tabpanel', id: 'mn-page-1', 'aria-labelledby': 'mn-tab-1' },
      h('p', 'mn-help__lead mn-help__lead--gw st', null, 'Gravity Well takes the fight into interspace. ',
        h('b', null, null, 'Each tank stands on its own asteroid'), ', and planets, moons and black holes bend every shot between them. The straight line is never the answer.'),
      gwTips,
      h('h3', 'mn-panel__title st', null, 'Gravity weights'),
      h('p', 'mn-help__note st', null, 'Every weapon has a weight. In Gravity Well the weapon picker and the dock show it.'),
      weightTable(),
      h('h3', 'mn-panel__title st', null, 'Skill shots'), skills,
      h('h3', 'mn-panel__title st', null, 'In space'), gwRules);

    // Arsenal: the two new families first, then the whole roster.
    const families = h('div', 'mn-families');
    for (const f of FAMILIES) {
      const list = h('div', 'mn-family__list');
      for (const id of f.ids) {
        const w = WEAPONS[id];
        const item = h('div', 'mn-family__w', null, raw('span', 'mn-family__wico', weaponIcon(id, 30)),
          h('div', 'mn-family__wbody', null, h('b', null, null, w.name), h('span', null, null, w.description)));
        item.style.setProperty('--wc', w.color);
        list.append(item);
      }
      families.append(h('section', 'mn-family st', { 'aria-label': f.title },
        h('div', 'mn-family__head', null, iconEl(f.icon, 'mn-family__ico'),
          h('div', null, null, h('h4', 'mn-family__title', null, f.title, h('span', 'mn-badge', null, 'New')), h('p', 'mn-family__text', null, f.text))),
        list));
    }
    const roster = h('div', 'mn-roster');
    for (const id of ALL_WEAPON_IDS) {
      const w = WEAPONS[id];
      const gw = gravityWeight(id);
      // Faultline is classic-only; the Comet takes its slot in Gravity Well.
      const only = !GRAVITY_WEAPON_ORDER.includes(id) ? 'Classic only' : !WEAPON_ORDER.includes(id) ? 'Gravity Well only' : '';
      const card = h('article', 'mn-weapon st', { 'aria-label': `${w.name}: ${w.tagline}` });
      card.style.setProperty('--wc', w.color);
      card.style.setProperty('--wg', w.glow);
      card.append(
        raw('div', 'mn-weapon__ico', weaponIcon(id, 40)),
        h('div', 'mn-weapon__body', null,
          h('div', 'mn-weapon__name', null, w.name,
            only ? h('span', `mn-weapon__only${only === 'Gravity Well only' ? ' is-gw' : ''}`, null, only) : null,
            NEW_WEAPONS.has(id) ? h('span', 'mn-weapon__only is-new', null, 'New') : null),
          h('div', 'mn-weapon__tag', null, w.tagline),
          h('div', 'mn-weapon__meta tabular', null,
            h('span', 'mn-chip mn-chip--w', null, CATEGORY[w.category]),
            w.damage > 0
              ? h('span', 'mn-weapon__stat', { title: 'Points for a direct hit (fragments and pulses score separately)' }, `${w.damage} pts`)
              : h('span', 'mn-weapon__stat', null, 'No damage'),
            h('span', `mn-weapon__weight is-${gw.tier}`, { title: `Gravity weight in Gravity Well: ${gw.label}` }, raw('i', 'mn-weapon__wico', gw.icon), gw.short))));
      card.title = w.description;
      roster.append(card);
    }
    const arsenal = h('div', 'mn-page', { role: 'tabpanel', id: 'mn-page-2', 'aria-labelledby': 'mn-tab-2' },
      h('p', 'mn-help__lead st', null, `${WEAPON_ORDER.length} ways to ruin a landscape. Each game deals 10, 15 or all of them at random, the same set for both players, one shot each. Every point of damage scores; crates bring bonus shots. In Gravity Well the Comet replaces Faultline, and each weapon's weight sets how much the bodies bend it.`),
      families, h('h3', 'mn-panel__title st', null, 'Full roster'), roster);

    this.pages.push(basics, gravity, arsenal);
    this.scroll = h('div', 'mn-scroll mn-help__scroll', null, basics, gravity, arsenal);
    el.append(h('div', 'mn-help__inner', null, head, this.scroll));
    stagger(el);
    this.el = el;
    this.setPage(0);
  }

  setPage(i: number): void {
    this.page = i;
    this.tabs.forEach((t, k) => {
      t.setAttribute('aria-selected', String(k === i));
      t.classList.toggle('is-on', k === i);
      t.tabIndex = k === i ? 0 : -1;
    });
    this.pages.forEach((p, k) => {
      p.hidden = k !== i;
      if (k === i) {
        // Replay the staggered entrance for the newly shown page.
        p.classList.remove('is-anim');
        stagger(p);
        void p.offsetWidth;
        p.classList.add('is-anim');
      }
    });
    this.scroll.scrollTop = 0;
    this.el.style.setProperty('--tab', String(i));
  }

  enter(): void {
    this.setPage(0);
  }

  initialFocus(): HTMLElement {
    return this.tabs[0];
  }
}
