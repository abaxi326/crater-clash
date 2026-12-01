/**
 * Top-centre game progress ('TURN 9 / 34' with a thin progress rail) + wind gauge (flowing streaks, colour-coded).
 * Gravity Well games have no wind: the pill turns into a 'GRAVITY WELL' badge with an orbiting moon and one
 * dot per celestial body in play. Classic games with Settings → Wind off (the default) show a quiet 'CALM' state:
 * a resting leaf, no arrows or meter, faint slow drifting air.
 */
import { BIOMES } from '../../core/biomes.ts';
import { MAX_WIND } from '../../core/constants.ts';
import { damp } from '../../core/math.ts';
import { gameProgress } from '../../core/rules.ts';
import type { GameState, GravityBodyKind } from '../../core/types.ts';
import { UI_ICONS } from '../icons.ts';
import { ClassSlot, StyleSlot, TextSlot, el, f3, retrigger } from './dom.ts';

const ARROW = `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 6.5 10.5 12 5 17.5"/><path d="M12.5 6.5 18 12l-5.5 5.5"/></svg>`;

const level = (w: number): number => {
  const a = Math.abs(w);
  return a < 0.05 ? 0 : a < 2.5 ? 1 : a < 5.5 ? 2 : a < 8 ? 3 : 4;
};

export class WindGauge {
  readonly root: HTMLElement;
  private label: TextSlot;
  private progress: StyleSlot;
  private finalSlot: ClassSlot;
  private overSlot: ClassSlot;
  private pill: HTMLElement;
  private value: TextSlot;
  /** Screen-reader announcement, written once per settled wind (never per frame while the number rolls). */
  private live: HTMLElement;
  private liveText = '';
  private meterL: StyleSlot;
  private meterR: StyleSlot;
  private speed: StyleSlot;
  private dirSlot: ClassSlot;
  private calmSlot: ClassSlot;
  private noneSlot: ClassSlot;
  private gravSlot: ClassSlot;
  private offSlot: ClassSlot;
  private bodies: HTMLElement;
  private bodiesKey = '';
  private lvl = -1;
  private shown = 0;
  private lastWind = NaN;

  constructor(parent: HTMLElement) {
    const r = el('div', 'cc-top', '', parent);
    this.root = r;
    const prog = el('div', 'cc-top__label', '', r);
    this.label = new TextSlot(el('span', 'cc-top__txt tabular', '', prog));
    const rail = el('span', 'cc-top__rail', '', prog);
    this.progress = new StyleSlot(el('span', 'cc-top__fill', '', rail), 'transform');
    this.finalSlot = new ClassSlot(prog, 'is-final');
    this.overSlot = new ClassSlot(prog, 'is-over');
    const pill = el('div', 'cc-wind glass', '', r);
    this.pill = pill;
    pill.setAttribute('role', 'img');
    pill.setAttribute('aria-label', 'Wind');
    const streaks = el('div', 'cc-wind__streaks', '', pill);
    el('span', 'cc-wind__s cc-wind__s--a', '', streaks);
    el('span', 'cc-wind__s cc-wind__s--b', '', streaks);
    el('span', 'cc-wind__s cc-wind__s--c', '', streaks);
    el('span', 'cc-wind__arrow cc-wind__arrow--l', ARROW, pill);
    const mid = el('div', 'cc-wind__mid', '', pill);
    el('span', 'cc-wind__ico', UI_ICONS.wind, mid);
    el('span', 'cc-wind__calm', UI_ICONS.calm, mid);
    // Gravity Well emblem: a small world with a moon on a tilted orbit (pure CSS animation).
    const gw = el('span', 'cc-wind__gw', '', mid);
    el('span', 'cc-wind__gw-ring', '<i></i>', gw);
    el('span', 'cc-wind__gw-core', '', gw);
    const val = el('span', 'cc-wind__val tabular', '0.0', mid);
    val.setAttribute('aria-hidden', 'true');
    this.value = new TextSlot(val);
    this.live = el('span', 'cc-sr', '', r);
    this.live.setAttribute('role', 'status');
    el('span', 'cc-wind__arrow cc-wind__arrow--r', ARROW, pill);
    this.bodies = el('div', 'cc-wind__bodies', '', pill);
    const meter = el('div', 'cc-wind__meter', '', pill);
    const ml = el('span', 'cc-wind__bar cc-wind__bar--l', '', meter);
    const mr = el('span', 'cc-wind__bar cc-wind__bar--r', '', meter);
    this.meterL = new StyleSlot(ml, 'transform');
    this.meterR = new StyleSlot(mr, 'transform');
    this.speed = new StyleSlot(pill, '--wind-dur');
    this.dirSlot = new ClassSlot(pill, 'is-left');
    this.calmSlot = new ClassSlot(pill, 'is-calm');
    this.noneSlot = new ClassSlot(pill, 'is-none');
    this.gravSlot = new ClassSlot(pill, 'is-gravity');
    this.offSlot = new ClassSlot(pill, 'is-off');
  }

  /** Wind state of a game: space (no wind), wind switched off in Settings, an airless biome, or live wind. */
  private static kind(state: GameState): 'gravity' | 'off' | 'none' | 'live' {
    if (state.config.mode === 'gravity' || BIOMES[state.biome]?.space) return 'gravity';
    if ((state.config.wind ?? 'off') === 'off') return 'off';
    return (BIOMES[state.biome]?.windScale ?? 1) === 0 ? 'none' : 'live';
  }

  /** One dot per celestial body, coloured by kind (black holes ringed), rebuilt only when the set changes. */
  private paintBodies(state: GameState, gravity: boolean): void {
    const list = gravity ? state.bodies ?? [] : [];
    const key = list.map(b => `${b.id}:${b.kind}`).join(',');
    if (key === this.bodiesKey) return;
    this.bodiesKey = key;
    const kinds: Record<GravityBodyKind, string> = { planet: 'planet', gasGiant: 'gas giant', moon: 'moon', blackHole: 'black hole' };
    this.bodies.replaceChildren(...list.map(b => el('i', `cc-wind__body is-${b.kind}`)));
    this.pill.setAttribute('aria-label', gravity
      ? `Gravity Well, no wind. ${list.length} celestial ${list.length === 1 ? 'body' : 'bodies'}: ${list.map(b => kinds[b.kind]).join(', ')}`
      : 'Wind');
  }

  reset(state: GameState): void {
    this.shown = state.wind;
    this.lastWind = NaN;
    this.liveText = '';
    this.live.textContent = '';
    this.update(state, 0);
  }

  /** turnStart: flash when the wind changed and announce the settled value. */
  changed(wind: number, previous: number, state?: GameState): void {
    if (state) this.announce(state, wind);
    if (Math.abs(wind - previous) < 0.05) return;
    retrigger(this.pill, 'is-changed');
  }

  private announce(state: GameState, w: number): void {
    const none = WindGauge.kind(state) !== 'live';
    const a = Math.abs(w);
    const text = none ? '' : a < 0.05 ? 'Wind calm' : `Wind ${a.toFixed(1)} to the ${w < 0 ? 'left' : 'right'}`;
    if (text === this.liveText) return;
    this.liveText = text;
    this.live.textContent = text;
  }

  update(state: GameState, dt: number): void {
    const kind = WindGauge.kind(state);
    const gravity = kind === 'gravity';
    const off = kind === 'off';
    const none = kind !== 'live';
    this.noneSlot.set(none);
    this.gravSlot.set(gravity);
    this.offSlot.set(off);
    this.paintBodies(state, gravity);
    const w = state.wind;
    // The readout rolls toward the new value instead of snapping (reads as "the wind shifted").
    this.shown = dt > 0 ? damp(this.shown, w, 6, dt) : w;
    if (Math.abs(this.shown - w) < 0.05) this.shown = w;
    const s = this.shown;
    const a = Math.abs(s);
    this.value.set(gravity ? 'GRAVITY WELL' : off ? 'CALM' : none ? 'NO WIND' : a.toFixed(1));
    const frac = Math.min(1, a / MAX_WIND);
    this.meterL.set(`scaleX(${f3(s < 0 ? frac : 0)})`);
    this.meterR.set(`scaleX(${f3(s > 0 ? frac : 0)})`);
    if (w !== this.lastWind) {
      this.lastWind = w;
      const lv = none ? 0 : level(w);
      if (lv !== this.lvl) {
        this.lvl = lv;
        this.pill.dataset.level = String(lv);
      }
      this.dirSlot.set(w < 0);
      if (off) this.pill.setAttribute('aria-label', 'Wind off: calm skies');
      else if (!none) this.pill.setAttribute('aria-label', lv === 0 ? 'Wind calm' : `Wind ${Math.abs(w).toFixed(1)} to the ${w < 0 ? 'left' : 'right'}`);
      this.calmSlot.set(lv === 0);
      // Streak speed: ~2.4 s per sweep in a breeze down to ~0.45 s in a gale.
      this.speed.set(`${f3(2.6 - 2.15 * Math.min(1, Math.abs(w) / MAX_WIND))}s`);
    }
    const { fired, total } = gameProgress(state);
    const over = state.phase === 'matchOver';
    // The shot being aimed (or still in the air) is turn fired+1 while aiming, fired once launched.
    const inAir = state.phase === 'flight' || state.phase === 'settle' || state.phase === 'turnEnd';
    const cur = Math.max(1, Math.min(total, inAir ? fired : fired + 1));
    const finalShot = !over && total > 0 && cur === total;
    this.label.set(over ? 'Game over' : finalShot ? `Final shot  ·  ${cur} / ${total}` : `Turn ${cur} / ${total}`);
    this.progress.set(`scaleX(${f3(total > 0 ? Math.min(1, fired / total) : 0)})`);
    this.finalSlot.set(finalShot);
    this.overSlot.set(over);
  }
}
