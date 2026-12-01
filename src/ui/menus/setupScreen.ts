/** Match setup: game mode, players, CPU difficulty, battlefield, rules, Start Battle. */
import { BIOMES, BIOME_IDS, SPACE_BIOME_IDS, type BiomeDef, type BiomeId } from '../../core/biomes.ts';
import { LAYOUT_INFO, TERRAIN_LAYOUTS } from '../../core/layouts.ts';
import type { ArsenalSize, Difficulty, GameMode, MatchConfig, TerrainLayout } from '../../core/types.ts';
import { arsenalFor } from '../../core/weapons.ts';
import { button, h, header, iconEl, raw, segmented, stagger, toggle, type Screen, type ScreenCtx, type Segmented, type Toggle } from './dom.ts';
import type { UiIconName } from './iconProvider.ts';
import { layoutArt } from './layoutArt.ts';
import { modeArt, randomSpaceArt, spaceBodiesArt } from './modeArt.ts';

export type SetupMode = 'cpu' | 'duel';
type BiomeChoice = BiomeId | 'random';
type TerrainChoice = TerrainLayout | 'random';

const THUMB_W = 384;
const THUMB_H = 216;
const NAME_MAX = 16;
const MODE_KEY = 'cc.gameMode';
const ARSENAL_KEY = 'cc.arsenal';
const TERRAIN_KEY = 'cc.terrain';
const ARSENAL_SIZES: readonly ArsenalSize[] = [10, 15, 'all'];
const TERRAIN_CHOICES: readonly TerrainChoice[] = ['random', ...TERRAIN_LAYOUTS];

const MODE_IDS: readonly GameMode[] = ['classic', 'gravity'];
const MODE_BIOMES: Record<GameMode, readonly BiomeId[]> = { classic: BIOME_IDS, gravity: SPACE_BIOME_IDS };
const MODES: Record<GameMode, { name: string; text: string; chips: string[]; badge?: string }> = {
  classic: { name: 'Classic', text: 'Planet surfaces in eight terrain layouts. Pure ballistics.', chips: [`${BIOME_IDS.length} worlds`, `${TERRAIN_LAYOUTS.length} layouts`] },
  gravity: { name: 'Gravity Well', text: 'Interspace: each tank on its own asteroid, with 3 to 5 gravity wells bending every shot between.', chips: ['Asteroids', 'Gravity wells', 'Skill shots'], badge: 'New' },
};
/** Gravity Well primer shown under the space battlefields. */
const PRIMER: [UiIconName, string, string][] = [
  ['asteroid', 'Interspace', 'Each tank holds its own floating asteroid, at a different height, over open void.'],
  ['planet', 'Everything pulls', '3 to 5 planets, moons and black holes curve every shot. Flow lines show the field.'],
  ['bonus', 'Skill shots', 'Slingshots, orbits and long shots earn bonus points. Touch a body and the shot is lost.'],
];

const CRATE_HINT: Record<GameMode, string> = { classic: 'Blast one for a bonus shot', gravity: 'No supply drops in deep space' };

/** Last chosen mode, kept for the browser session. */
function loadMode(): GameMode {
  try {
    const v = sessionStorage.getItem(MODE_KEY);
    return v === 'gravity' || v === 'classic' ? v : 'classic';
  } catch {
    return 'classic';
  }
}
function saveMode(m: GameMode): void {
  saveSession(MODE_KEY, m);
}
function saveSession(key: string, v: string): void {
  try { sessionStorage.setItem(key, v); } catch { /* storage unavailable */ }
}
function readSession(key: string): string | null {
  try { return sessionStorage.getItem(key); } catch { return null; }
}
/** Last chosen arsenal size (default 15), kept for the browser session. */
function loadArsenal(): ArsenalSize {
  const v = readSession(ARSENAL_KEY);
  return v === '10' ? 10 : v === 'all' ? 'all' : 15;
}
/** Last chosen classic terrain layout (default Random), kept for the browser session. */
function loadTerrain(): TerrainChoice {
  const v = readSession(TERRAIN_KEY);
  return v && (TERRAIN_LAYOUTS as readonly string[]).includes(v) ? (v as TerrainLayout) : 'random';
}

/** Weapons per player for an arsenal choice. */
export function arsenalCount(size: ArsenalSize, mode: GameMode): number {
  const all = arsenalFor(mode).length;
  return size === 'all' ? all : Math.min(size, all);
}

const ARSENAL_HINT: Record<'10' | '15' | 'all', string> = {
  '10': 'A quick game, dealt at random. Same set for both.',
  '15': 'Dealt at random each game. Same set for both.',
  all: 'Every weapon, one shot each. The long game.',
};

const NOTES: Record<Difficulty | 'duel', [string, string]> = {
  easy: ['Rookie gunner', 'Loose aim and wild guesses. Perfect for learning the ropes.'],
  normal: ['Seasoned gunner', 'Solid aim that sharpens as the game goes on.'],
  hard: ['Sharpshooter', 'Reads wind and terrain like a map. Rarely misses twice.'],
  duel: ['Hot-seat duel', 'Take turns on one keyboard, or pass the device between shots.'],
};

/** Short physics summary for a biome card, e.g. ['Low gravity', 'No wind']. */
export function biomeModifiers(b: BiomeDef): string[] {
  if (b.space) return [b.gravityScale < 0.9 ? 'Low gravity' : 'Normal gravity', 'No wind', 'Gravity wells'];
  const g = b.gravityScale < 0.9 ? 'Low gravity' : b.gravityScale > 1.02 ? 'Heavy gravity' : 'Normal gravity';
  const w = b.windScale === 0 ? 'No wind' : b.windScale > 1.05 ? 'Gusty winds' : b.windScale < 0.95 ? 'Calmer winds' : 'Normal wind';
  return [g, w];
}

/** CSS stand-in for a biome preview when the renderer cannot provide one. */
function fallbackThumb(b: BiomeDef): HTMLElement {
  const p = b.palette;
  const el = h('div', 'mn-biome__fallback');
  if (b.space) {
    el.style.background =
      `radial-gradient(circle at 62% 40%, #fff6 0 1%, transparent 1.5%),` +
      `radial-gradient(circle at 46% 34%, ${p.celestial} 0 9%, ${p.celestialGlow}66 10%, transparent 20%),` +
      `radial-gradient(circle at 78% 22%, #d8d2ec 0 3%, transparent 3.5%),` +
      `linear-gradient(181deg, transparent 0 72%, ${p.surface} 72.5% 76%, ${p.strata[1]} 76.5% 88%, ${p.bedrock} 88.5%),` +
      `radial-gradient(ellipse 80% 70% at 30% 20%, ${p.haze}88, transparent 70%),` +
      `linear-gradient(180deg, ${p.sky[0]}, ${p.sky[1]} 50%, ${p.sky[2]})`;
    return el;
  }
  el.style.background =
    `radial-gradient(circle at 72% 30%, ${p.celestial} 0 6%, ${p.celestialGlow}88 7%, transparent 22%),` +
    `linear-gradient(176deg, transparent 0 58%, ${p.far[1]} 58.5% 64%, transparent 64.5%),` +
    `linear-gradient(183deg, transparent 0 66%, ${p.surface} 66.5% 71%, ${p.strata[0]} 71.5% 82%, ${p.strata[2]} 82.5%),` +
    `linear-gradient(180deg, ${p.sky[0]}, ${p.sky[1]} 40%, ${p.sky[2]} 62%)`;
  return el;
}

export class SetupScreen implements Screen {
  readonly id = 'setup' as const;
  readonly el: HTMLElement;
  private mode: SetupMode = 'cpu';
  private gameMode: GameMode = loadMode();
  private difficulty: Difficulty = 'normal';
  private readonly biomeBy: Record<GameMode, BiomeChoice> = { classic: 'random', gravity: 'random' };
  private crates = true;
  private arsenal: ArsenalSize = loadArsenal();
  private terrain: TerrainChoice = loadTerrain();
  private readonly arsenalSeg: Segmented<ArsenalSize>;
  private readonly arsenalHint: HTMLElement;
  private readonly sumCount: HTMLElement;
  private readonly sumWrap: HTMLElement;
  private readonly terrainWrap: HTMLElement;
  private readonly terrainBtns = new Map<TerrainChoice, { btn: HTMLButtonElement; art: HTMLElement }>();
  private readonly terrainName: HTMLElement;
  private readonly terrainText: HTMLElement;
  /** Terrain caption follows hover/focus; it falls back to the selected layout. */
  private terrainPeek: TerrainChoice | null = null;
  private crateToggle!: Toggle;
  private crateRow!: HTMLElement;
  private crateHint!: HTMLElement;
  private p1Edited = false;
  private readonly ctx: ScreenCtx;
  private readonly kicker: HTMLElement;
  private readonly p1: HTMLInputElement;
  private readonly p2: HTMLInputElement;
  private readonly p2Card: HTMLElement;
  private readonly p2Role: HTMLElement;
  private readonly p2Icon: HTMLElement;
  private readonly diffWrap: HTMLElement;
  private readonly diff: Segmented<Difficulty>;
  private readonly modeBtns = new Map<GameMode, HTMLButtonElement>();
  private readonly grids = new Map<GameMode, HTMLElement>();
  private readonly cards = new Map<GameMode, Map<BiomeChoice, HTMLButtonElement>>();
  private readonly thumbs = new Map<BiomeId, HTMLElement>();
  private readonly thumbsLoaded = new Set<BiomeId>();
  private opened = false;
  private readonly primer: HTMLElement;
  private readonly start: HTMLButtonElement;
  private readonly note: HTMLElement;
  private readonly noteTitle: HTMLElement;
  private readonly noteText: HTMLElement;

  constructor(ctx: ScreenCtx) {
    this.ctx = ctx;
    const el = h('section', 'mn-screen mn-setup', { 'aria-label': 'Match setup' });
    this.el = el;
    const head = header('Prepare for Battle', 'Play vs CPU', () => ctx.back());
    this.kicker = head.querySelector('.mn-kicker') as HTMLElement;

    // --- Game mode ---------------------------------------------------------------------
    const modes = h('div', 'mn-modes st', { role: 'radiogroup', 'aria-label': 'Game mode' });
    for (const m of MODE_IDS) {
      const d = MODES[m];
      const chips = h('div', 'mn-mode__chips');
      for (const c of d.chips) chips.append(h('span', 'mn-chip', null, c));
      const title = h('span', 'mn-mode__name', null, d.name);
      if (d.badge) title.append(h('span', 'mn-badge', null, d.badge));
      const b = h('button', `mn-mode mn-mode--${m}`, { type: 'button', role: 'radio', 'aria-label': `${d.name}. ${d.text}` },
        raw('div', 'mn-mode__art', modeArt(m)),
        h('div', 'mn-mode__body', null, title, h('span', 'mn-mode__text', null, d.text), chips),
        h('span', 'mn-mode__check', { 'aria-hidden': 'true' }));
      b.addEventListener('click', () => {
        if (this.gameMode !== m) ctx.sound('select');
        this.setGameMode(m, true);
      });
      this.modeBtns.set(m, b);
      modes.append(b);
    }

    // --- Players -----------------------------------------------------------------------
    this.p1 = h('input', 'mn-input', { type: 'text', maxlength: NAME_MAX, 'aria-label': 'Player 1 name', spellcheck: 'false', autocomplete: 'off' });
    this.p1.addEventListener('input', () => { this.p1Edited = true; });
    this.p2 = h('input', 'mn-input', { type: 'text', maxlength: NAME_MAX, 'aria-label': 'Player 2 name', spellcheck: 'false', autocomplete: 'off' });
    for (const inp of [this.p1, this.p2]) {
      inp.addEventListener('focus', () => inp.select());
      inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); inp.blur(); this.start.focus(); } });
    }
    const p1Card = h('div', 'mn-player mn-player--p0 st', null,
      h('div', 'mn-player__top', null, iconEl('user', 'mn-player__ico'), h('span', 'mn-player__role', null, 'Player 1 · Azure')),
      this.p1);
    this.p2Icon = iconEl('cpu', 'mn-player__ico');
    this.p2Role = h('span', 'mn-player__role', null, 'CPU · Blaze');
    this.diff = segmented<Difficulty>('CPU difficulty', [
      { value: 'easy', label: 'Easy' }, { value: 'normal', label: 'Normal' }, { value: 'hard', label: 'Hard' },
    ], this.difficulty, v => { this.difficulty = v; this.paintNote(); }, s => ctx.sound(s));
    this.diffWrap = h('div', 'mn-player__diff', null, h('span', 'mn-mini-label', null, 'Difficulty'), this.diff.el);
    // The opponent note (difficulty / hot-seat) sits inside Player 2's card, leaving the column room for the arsenal.
    this.noteTitle = h('b');
    this.noteText = h('span');
    this.note = h('div', 'mn-note mn-note--card', null, iconEl('help', 'mn-note__ico'), h('div', 'mn-note__body', null, this.noteTitle, this.noteText));
    this.p2Card = h('div', 'mn-player mn-player--p1 st', null,
      h('div', 'mn-player__top', null, this.p2Icon, this.p2Role), this.p2, this.diffWrap, this.note);
    const vs = h('div', 'mn-vs st', { 'aria-hidden': 'true' }, h('span', null, null, 'VS'));
    // --- Arsenal: how many weapons each player is dealt -----------------------------------
    const all = arsenalFor(this.gameMode).length;
    this.arsenalSeg = segmented<ArsenalSize>('Arsenal size', ARSENAL_SIZES.map(v => ({ value: v, label: v === 'all' ? `All ${all}` : String(v) })),
      this.arsenal, v => this.setArsenal(v), snd => ctx.sound(snd));
    this.arsenalHint = h('span', 'mn-arsenal__hint');
    const arsenal = h('div', 'mn-arsenal st', { role: 'group', 'aria-label': 'Arsenal' },
      iconEl('arsenal', 'mn-arsenal__ico'),
      h('span', 'mn-mini-label mn-arsenal__label', null, 'Arsenal'),
      this.arsenalSeg.el, this.arsenalHint);
    const players = h('div', 'mn-panel mn-setup__players', null,
      h('h3', 'mn-panel__title st', null, 'Combatants'), h('div', 'mn-players', null, p1Card, vs, this.p2Card), arsenal);

    // --- Battlefield (one grid per mode) -----------------------------------------------
    const field = h('div', 'mn-panel mn-setup__field', null, h('h3', 'mn-panel__title st', null, 'Battlefield'));
    for (const m of MODE_IDS) {
      const ids = MODE_BIOMES[m];
      const grid = h('div', `mn-biomes mn-biomes--${m}`, { role: 'radiogroup', 'aria-label': `${MODES[m].name} battlefield` });
      this.cards.set(m, new Map());
      const randomText = m === 'gravity' ? 'A random corner of space every game.' : 'A random battlefield every game.';
      grid.append(this.card(m, 'random', 'Surprise Me', randomText, ['Mixed'], this.randomThumb(ids)));
      for (const id of ids) {
        const b = BIOMES[id];
        const slot = h('div', 'mn-biome__thumbslot');
        this.thumbs.set(id, slot);
        grid.append(this.card(m, id, b.name, b.tagline, biomeModifiers(b), slot));
      }
      this.grids.set(m, grid);
      field.append(grid);
    }
    // Classic terrain layout: Random or one of the eight shapes, previewed in the chosen biome's colours.
    this.terrainName = h('b');
    this.terrainText = h('span');
    const strip = h('div', 'mn-terrain__strip', { role: 'radiogroup', 'aria-label': 'Terrain layout' });
    TERRAIN_CHOICES.forEach(t => {
      const name = t === 'random' ? 'Random' : LAYOUT_INFO[t].name;
      const tag = t === 'random' ? 'A different layout every game.' : LAYOUT_INFO[t].tagline;
      const art = h('span', 'mn-lay__art');
      const btn = h('button', `mn-lay mn-lay--${t}`, { type: 'button', role: 'radio', 'aria-label': `${name}. ${tag}` },
        art, h('span', 'mn-lay__name', null, name));
      if (t === 'random') art.append(h('span', 'mn-lay__q', { 'aria-hidden': 'true' }, '?'));
      btn.addEventListener('click', () => {
        if (this.terrain !== t) ctx.sound('select');
        this.selectTerrain(t);
      });
      const peek = (on: boolean): void => {
        this.terrainPeek = on ? t : null;
        this.paintTerrainCaption();
      };
      btn.addEventListener('pointerenter', () => peek(true));
      btn.addEventListener('pointerleave', () => peek(false));
      btn.addEventListener('focus', () => peek(true));
      btn.addEventListener('blur', () => peek(false));
      this.terrainBtns.set(t, { btn, art });
      strip.append(btn);
    });
    this.terrainWrap = h('div', 'mn-terrain st', null,
      h('div', 'mn-terrain__head', null, iconEl('terrain', 'mn-terrain__ico'), h('span', 'mn-mini-label', null, 'Terrain'),
        h('span', 'mn-terrain__cap', { 'aria-live': 'polite' }, this.terrainName, this.terrainText)),
      strip);
    field.append(this.terrainWrap);
    this.primer = h('div', 'mn-primer', { role: 'note', 'aria-label': 'How gravity works' });
    for (const [ico, title, text] of PRIMER) {
      this.primer.append(h('div', 'mn-primer__item st', null, iconEl(ico, 'mn-primer__ico'),
        h('div', 'mn-primer__body', null, h('b', null, null, title), h('span', null, null, text))));
    }
    field.append(this.primer);

    // --- Rules -------------------------------------------------------------------------
    const crates = toggle('Supply crates', this.crates, v => { this.crates = v; }, s => ctx.sound(s));
    this.crateToggle = crates;
    // Gravity Well has no supply drops: the row is disabled there and explains why (the classic choice is kept).
    this.crateHint = h('span', 'mn-row__hint', null, CRATE_HINT.classic);
    this.crateRow = h('div', 'mn-rule mn-rule--crates st', null, iconEl('crate', 'mn-rule__ico'),
      h('div', 'mn-rule__label', null, h('span', 'mn-row__title', null, 'Supply crates'), this.crateHint), crates.el);
    const rules = h('div', 'mn-panel mn-setup__rules', { role: 'group', 'aria-label': 'Rules' },
      h('div', 'mn-rule mn-rule--summary st', null, iconEl('trophy', 'mn-rule__ico'),
        h('div', 'mn-rule__label', null,
          this.sumWrap = h('span', 'mn-row__title mn-rule__sum', null,
            this.sumCount = h('span'), h('i', null, { 'aria-hidden': 'true' }, '·'),
            h('span', null, null, 'every hit scores'), h('i', null, { 'aria-hidden': 'true' }, '·'),
            h('span', null, null, 'highest score wins')),
          h('span', 'mn-row__hint', null, 'Tanks can’t be destroyed: the damage a tank takes scores for its rival'))),
      this.crateRow);

    this.start = button({ label: 'Start Battle', icon: 'play', variant: 'primary', cls: 'mn-start st', onClick: () => this.launch() });
    const foot = h('div', 'mn-setup__foot', null, rules, this.start);

    const scroll = h('div', 'mn-scroll', null, h('div', 'mn-setup__inner', null, head, modes, h('div', 'mn-setup__grid', null, players, field), foot));
    el.append(scroll);
    this.trackFooter(scroll, foot);
    stagger(el);
    for (const m of MODE_IDS) this.selectBiome(m, 'random');
    this.selectTerrain(this.terrain);
    this.setGameMode(this.gameMode, false);
    this.setArsenal(this.arsenal);
  }

  /**
   * On short screens the footer (rules + Start) sticks to the bottom of the scroller. Its live
   * height becomes the scroller's scroll-padding-bottom so keyboard focus scrolls rows clear of it.
   */
  private trackFooter(scroll: HTMLElement, foot: HTMLElement): void {
    const sync = (): void => {
      const sticky = getComputedStyle(foot).position === 'sticky';
      scroll.style.setProperty('--mn-foot-h', sticky ? `${Math.ceil(foot.getBoundingClientRect().height)}px` : '0px');
    };
    if (typeof ResizeObserver === 'function') {
      // The scroller resizes with the viewport (which flips the sticky media queries); the footer
      // resizes when its rules row wraps.
      const ro = new ResizeObserver(sync);
      ro.observe(scroll);
      ro.observe(foot);
    } else {
      window.addEventListener('resize', sync);
    }
  }

  /** Opponent type from the main menu, optionally with a game mode to preselect (the Gravity Well entry). */
  setMode(mode: SetupMode, gameMode?: GameMode): void {
    if (mode !== this.mode) this.p2.value = '';
    this.mode = mode;
    if (gameMode) this.setGameMode(gameMode, false);
  }

  private setGameMode(m: GameMode, user: boolean): void {
    this.gameMode = m;
    saveMode(m);
    for (const [k, b] of this.modeBtns) {
      b.classList.toggle('is-on', k === m);
      b.setAttribute('aria-checked', String(k === m));
    }
    for (const [k, g] of this.grids) g.hidden = k !== m;
    this.primer.hidden = m !== 'gravity';
    this.terrainWrap.hidden = m !== 'classic';
    this.paintArsenal();
    this.el.classList.toggle('is-gravity', m === 'gravity');
    const space = m === 'gravity';
    this.crateRow.classList.toggle('is-disabled', space);
    this.crateToggle.el.disabled = space;
    this.crateToggle.el.setAttribute('aria-disabled', String(space));
    this.crateToggle.set(space ? false : this.crates);
    this.crateHint.textContent = CRATE_HINT[m];
    this.crateRow.title = space ? CRATE_HINT.gravity : '';
    if (user) {
      // Replay the card entrance so the swap reads as a fresh set of worlds.
      for (const node of [this.grids.get(m), this.primer, this.terrainWrap]) {
        if (!node) continue;
        node.classList.remove('is-swap');
        void node.offsetWidth;
        node.classList.add('is-swap');
      }
    }
    if (this.opened) this.loadThumbs();
  }

  private card(m: GameMode, id: BiomeChoice, name: string, tagline: string, mods: string[], thumb: HTMLElement): HTMLButtonElement {
    const chips = h('div', 'mn-biome__mods');
    for (const t of mods) chips.append(h('span', /wind/i.test(t) && m === 'classic' ? 'mn-chip mn-chip--wind' : 'mn-chip', null, t));
    const b = h('button', `mn-biome mn-biome--${id} st`, { type: 'button', role: 'radio', 'aria-label': `${name}. ${tagline} ${mods.join(', ')}` },
      h('div', 'mn-biome__thumb', null, thumb, h('span', 'mn-biome__check', { 'aria-hidden': 'true' })),
      h('div', 'mn-biome__body', null, h('span', 'mn-biome__name', null, name), h('span', 'mn-biome__tag', null, tagline), chips));
    b.addEventListener('click', () => {
      if (this.biomeBy[m] !== id) this.ctx.sound('select');
      this.selectBiome(m, id);
    });
    this.cards.get(m)?.set(id, b);
    return b;
  }

  private randomThumb(ids: readonly BiomeId[]): HTMLElement {
    const el = h('div', 'mn-biome__random');
    for (const id of ids) {
      const b = BIOMES[id];
      const p = b.palette;
      const s = h('i');
      // Space slices have no ground or sun (space biomes have neither): a nebula glow over a sky that fades
      // into void. randomSpaceArt() lays the floating asteroids, tanks and bodies over all slices.
      s.style.background = b.space
        ? `radial-gradient(ellipse 80% 55% at 50% 28%, ${p.haze}5c, transparent 72%), radial-gradient(ellipse 70% 40% at 40% 72%, ${p.celestialGlow}2e, transparent 70%), linear-gradient(180deg, ${p.sky[0]}, ${p.sky[1]} 30%, ${p.sky[2]} 58%, ${p.sky[0]} 100%)`
        : `linear-gradient(180deg, ${p.sky[0]}, ${p.sky[2]} 60%, ${p.surface} 61%, ${p.strata[1]})`;
      el.append(s);
    }
    if (ids.length && ids.every(id => BIOMES[id].space)) el.append(raw('div', 'mn-biome__bodies', randomSpaceArt(ids)));
    el.append(h('span', 'mn-biome__q', { 'aria-hidden': 'true' }, '?'));
    return el;
  }

  private selectBiome(m: GameMode, id: BiomeChoice): void {
    this.biomeBy[m] = id;
    for (const [k, b] of this.cards.get(m) ?? []) {
      b.classList.toggle('is-on', k === id);
      b.setAttribute('aria-checked', String(k === id));
    }
    if (m === 'classic') this.paintTerrainArt();
  }

  private setArsenal(v: ArsenalSize): void {
    this.arsenal = v;
    saveSession(ARSENAL_KEY, String(v));
    this.arsenalSeg.set(v);
    this.paintArsenal();
  }

  /** Arsenal hint and the rules summary ('15 weapons each, one shot apiece'). */
  private paintArsenal(): void {
    const n = arsenalCount(this.arsenal, this.gameMode);
    this.arsenalHint.textContent = ARSENAL_HINT[String(this.arsenal) as '10' | '15' | 'all'];
    this.sumCount.textContent = `${n} weapons each, one shot apiece`;
    this.sumWrap.setAttribute('aria-label', `${n} weapons each, one shot apiece. Every hit scores. Highest score wins.`);
  }

  private selectTerrain(t: TerrainChoice): void {
    this.terrain = t;
    saveSession(TERRAIN_KEY, t);
    for (const [k, { btn }] of this.terrainBtns) {
      btn.classList.toggle('is-on', k === t);
      btn.setAttribute('aria-checked', String(k === t));
    }
    this.paintTerrainCaption();
  }

  private paintTerrainCaption(): void {
    const t = this.terrainPeek ?? this.terrain;
    this.terrainName.textContent = t === 'random' ? 'Random' : LAYOUT_INFO[t].name;
    this.terrainText.textContent = t === 'random' ? 'A different layout every game.' : LAYOUT_INFO[t].tagline;
  }

  /** Layout previews in the chosen classic biome's colours (a neutral dusk for 'Surprise Me'). */
  private paintTerrainArt(): void {
    const b = this.biomeBy.classic;
    const palette = b === 'random' ? null : BIOMES[b].palette;
    for (const [k, { art }] of this.terrainBtns) {
      const q = art.querySelector('.mn-lay__q');
      art.innerHTML = layoutArt(k, palette);
      if (q) art.append(q);
    }
  }

  /** Previews are requested lazily for the visible mode (the renderer may not exist earlier). */
  private loadThumbs(): void {
    for (const id of MODE_BIOMES[this.gameMode]) {
      if (this.thumbsLoaded.has(id)) continue;
      this.thumbsLoaded.add(id);
      let node: HTMLElement;
      try {
        node = this.ctx.actions.thumbnail(id, THUMB_W, THUMB_H) ?? fallbackThumb(BIOMES[id]);
      } catch {
        node = fallbackThumb(BIOMES[id]);
      }
      node.classList.add('mn-biome__img');
      // Space previews are rendered without the per-game gravity bodies; overlay a demo set so the
      // card shows what Gravity Well is about.
      const bodies = id === 'nebula' || id === 'galaxy' ? raw('div', 'mn-biome__bodies', spaceBodiesArt(id)) : null;
      this.thumbs.get(id)?.replaceChildren(...(bodies ? [node, bodies] : [node]));
    }
  }

  enter(): void {
    this.opened = true;
    this.loadThumbs();
    const cpu = this.mode === 'cpu';
    this.kicker.textContent = cpu ? 'Play vs CPU' : 'Local Duel';
    this.el.classList.toggle('is-duel', !cpu);
    if (!this.p1Edited || !this.p1.value) this.p1.value = this.ctx.actions.getSettings().playerName;
    if (!this.p2.value) this.p2.value = cpu ? 'CPU' : 'Player 2';
    // Wind chips on the classic cards only matter when Settings → Wind is on.
    this.el.classList.toggle('is-windless', this.ctx.actions.getSettings().wind === 'off');
    this.p2Role.textContent = cpu ? 'CPU · Blaze' : 'Player 2 · Blaze';
    this.p2Icon.innerHTML = iconEl(cpu ? 'cpu' : 'user').innerHTML;
    this.diffWrap.hidden = !cpu;
    this.p2Card.classList.toggle('is-cpu', cpu);
    this.paintNote();
  }

  private paintNote(): void {
    const [title, text] = NOTES[this.mode === 'cpu' ? this.difficulty : 'duel'];
    this.noteTitle.textContent = title;
    this.noteText.textContent = text;
    this.note.dataset.level = this.mode === 'cpu' ? this.difficulty : 'duel';
  }

  private launch(): void {
    const settings = this.ctx.actions.getSettings();
    const n1 = this.p1.value.trim().slice(0, NAME_MAX) || settings.playerName;
    const n2 = this.p2.value.trim().slice(0, NAME_MAX) || (this.mode === 'cpu' ? 'CPU' : 'Player 2');
    // Player 1's name doubles as the profile name.
    if (n1 !== settings.playerName) this.ctx.actions.applySettings({ ...settings, playerName: n1 });
    const config: MatchConfig = {
      players: [
        { name: n1, kind: 'human', difficulty: this.difficulty },
        { name: n2, kind: this.mode === 'cpu' ? 'cpu' : 'human', difficulty: this.difficulty },
      ],
      mode: this.gameMode,
      biome: this.biomeBy[this.gameMode],
      crates: this.gameMode === 'gravity' ? false : this.crates,
      seed: Math.floor(Math.random() * 0x7fffffff),
      attract: false,
      // Settings → Wind (classic only; the sim ignores it in Gravity Well).
      wind: this.gameMode === 'gravity' ? 'off' : settings.wind,
      arsenal: this.arsenal,
      terrain: this.gameMode === 'classic' ? this.terrain : 'random',
    };
    this.ctx.sound('start');
    this.ctx.actions.startMatch(config);
    if (this.ctx.current() === 'setup') this.ctx.hideAll();
  }

  initialFocus(): HTMLElement {
    return this.start;
  }
}
