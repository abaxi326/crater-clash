/**
 * Game-over results (score mode): headline, final scores face to face with a count-up,
 * a tug-of-war score bar, per-player stats and confetti for the winner.
 */
import type { GameEvent } from '../../core/events.ts';
import { TEAMS } from '../../core/teams.ts';
import type { GameState, PlayerIndex, SkillKind } from '../../core/types.ts';
import { SKILL_KIND_NAME, expandKinds, skillIcon, skillKindCounts } from '../hud/skill.ts';
import { button, h, iconEl, raw, stagger, type Screen, type ScreenCtx } from './dom.ts';
import { Confetti } from './confetti.ts';

/** Count-up timing (seconds after the screen opens). */
const COUNT_DELAY = 0.45;
const COUNT_TIME = 1.5;

/** "You wins" reads wrong; the default solo name is "You". */
const isYou = (name: string): boolean => name.trim().toLowerCase() === 'you';

const reducedMotion = (): boolean => document.documentElement.classList.contains('reduced-motion') ||
  (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);

const easeOut = (t: number): number => 1 - Math.pow(1 - t, 3);
const pts = (n: number): string => `${n} ${n === 1 ? 'point' : 'points'}`;

/**
 * Best single shot per player, derived from events: the points a player's own shot scored
 * against the rival during one turn (all fragments, hazards and knocked-down falls included).
 */
interface TrickShot {
  points: number;
  kinds: SkillKind[];
}

class ShotTracker {
  best: [number, number] = [0, 0];
  /** Skill-shot bonus points per player (from skillShot events). */
  skill: [number, number] = [0, 0];
  /** Best trick shot per player: the most bonus points one shot earned, and its kinds. */
  trick: [TrickShot | null, TrickShot | null] = [null, null];
  /** True once any 'fire' was seen this game (otherwise events are not being forwarded). */
  seen = false;
  private cur: { p: PlayerIndex; pts: number; bonus: number; kinds: SkillKind[] } | null = null;

  handle(e: GameEvent): void {
    switch (e.type) {
      case 'matchStart':
        this.best = [0, 0];
        this.skill = [0, 0];
        this.trick = [null, null];
        this.cur = null;
        this.seen = false;
        break;
      case 'fire':
        this.flush();
        this.cur = { p: e.player, pts: 0, bonus: 0, kinds: [] };
        this.seen = true;
        break;
      case 'damage':
        if (this.cur && e.by === this.cur.p && e.scorer === this.cur.p) this.cur.pts += e.amount;
        break;
      case 'skillShot': {
        this.skill[e.player] += e.points;
        const cur = this.cur && this.cur.p === e.player ? this.cur : null;
        if (cur) {
          cur.pts += e.points;
          cur.bonus += e.points;
          const kinds = expandKinds(e.kinds, e.bonus);
          if (kinds.length >= cur.kinds.length) cur.kinds = kinds;
        }
        break;
      }
      case 'turnEnd':
      case 'matchOver':
        this.flush();
        break;
      default:
        break;
    }
  }

  flush(): void {
    if (!this.cur) return;
    const { p, pts: n, bonus, kinds } = this.cur;
    this.best[p] = Math.max(this.best[p], Math.round(n));
    const t = this.trick[p];
    if (bonus > 0 && (!t || bonus > t.points)) this.trick[p] = { points: Math.round(bonus), kinds };
    this.cur = null;
  }
}

interface Side {
  num: HTMLElement;
  seg: HTMLElement;
  target: number;
}

export class MatchOverScreen implements Screen {
  readonly id = 'matchOver' as const;
  readonly el: HTMLElement;
  private readonly ctx: ScreenCtx;
  private readonly body: HTMLElement;
  private readonly rematch: HTMLButtonElement;
  private readonly confetti = new Confetti();
  private readonly tracker = new ShotTracker();
  private pending: { mode: 'celebrate' | 'ash'; colors: string[] } | null = null;
  private sides: Side[] = [];
  private share = 0.5;
  private t = 0;
  private counting = false;

  constructor(ctx: ScreenCtx) {
    this.ctx = ctx;
    const el = h('section', 'mn-screen mn-match', { 'aria-label': 'Game over', 'aria-live': 'polite' });
    this.body = h('div', 'mn-match__body');
    this.rematch = button({
      label: 'Rematch', icon: 'play', variant: 'primary', cls: 'st',
      onClick: () => {
        ctx.sound('start');
        ctx.actions.rematch();
        if (ctx.current() === 'matchOver') ctx.hideAll();
      },
    });
    const menu = button({
      label: 'Main Menu', icon: 'back', variant: 'secondary', cls: 'st',
      onClick: () => {
        ctx.sound('back');
        ctx.actions.quitToMenu();
        if (ctx.current() === 'matchOver') ctx.go('main');
      },
    });
    el.append(h('div', 'mn-match__burst', { 'aria-hidden': 'true' }), this.confetti.canvas,
      h('div', 'mn-match__inner', null, this.body, h('div', 'mn-match__actions', null, this.rematch, menu)));
    this.el = el;
  }

  /** Fed every game event by Menus.handleEvent (best-shot tracking). */
  track(e: GameEvent): void {
    this.tracker.handle(e);
  }

  enter(state: GameState | null): void {
    this.body.replaceChildren();
    this.confetti.stop();
    this.pending = null;
    this.sides = [];
    this.counting = false;
    if (!state) return;
    this.tracker.flush();
    const scores: [number, number] = [Math.round(state.tanks[0].score), Math.round(state.tanks[1].score)];
    // Trust the sim's verdict, but fall back to the scores if it is missing.
    const w: PlayerIndex | null = state.phase === 'matchOver' || state.matchWinner !== null
      ? state.matchWinner
      : scores[0] === scores[1] ? null : scores[0] > scores[1] ? 0 : 1;
    const players = state.config.players;
    const solo = players[0].kind === 'human' && players[1].kind === 'cpu';
    const margin = Math.abs(scores[0] - scores[1]);

    let title: string;
    let tone: 'win' | 'loss' | 'draw' | 'duel';
    let sub: string;
    if (w === null) {
      title = 'Draw'; tone = 'draw';
      sub = `Dead level on ${pts(scores[0])} apiece.`;
    } else if (solo) {
      tone = w === 0 ? 'win' : 'loss';
      title = w === 0 ? 'Victory' : 'Defeat';
      sub = w === 0 ? `You outscored ${players[1].name} by ${pts(margin)}.` : `${players[1].name} outscored you by ${pts(margin)}. Run it back?`;
    } else {
      tone = 'duel';
      const n = players[w].name;
      title = isYou(n) ? 'You win' : `${n} wins`;
      sub = `${isYou(n) ? 'You' : n} outscored ${players[w === 0 ? 1 : 0].name} by ${pts(margin)}.`;
    }
    this.el.dataset.tone = tone;
    const team = w === null ? null : TEAMS[w];
    // Solo/draw tones are themed in CSS (gold victory, steel defeat); duels take the winner's colour.
    if (tone === 'duel' && team) {
      this.el.style.setProperty('--team', `var(${team.cssVar})`);
      this.el.style.setProperty('--team-light', team.light);
    } else {
      this.el.style.removeProperty('--team');
      this.el.style.removeProperty('--team-light');
    }

    // Skill-shot rows: always in Gravity Well, and in classic games once anyone pulled off a trick shot.
    const showSkill = state.config.mode === 'gravity' || this.skillPoints(state, 0) > 0 || this.skillPoints(state, 1) > 0;

    const total = scores[0] + scores[1];
    this.share = total > 0 ? scores[0] / total : 0.5;
    const animate = !reducedMotion();

    const face = h('div', 'mn-face st', { 'aria-label': `Final score: ${players[0].name} ${scores[0]}, ${players[1].name} ${scores[1]}` });
    const bar = h('div', 'mn-sbar st', { 'aria-hidden': 'true' });
    const segs = [h('i', 'mn-sbar__seg mn-sbar__seg--p0'), h('i', 'mn-sbar__seg mn-sbar__seg--p1')];
    bar.append(segs[0], h('span', 'mn-sbar__mid'), segs[1]);
    for (const p of [0, 1] as const) {
      const won = w === p;
      const num = h('b', 'mn-face__num tabular', null, animate ? '0' : String(scores[p]));
      const side = h('div', `mn-face__side mn-face__side--p${p}${won ? ' is-win' : w !== null ? ' is-lose' : ''}`, { 'aria-hidden': 'true' },
        h('div', 'mn-face__name', null,
          iconEl(players[p].kind === 'cpu' ? 'cpu' : 'user', 'mn-face__ico'),
          h('span', null, null, players[p].name),
          won ? iconEl('trophy', 'mn-face__trophy') : null),
        num,
        h('span', 'mn-face__unit', null, 'points'));
      this.sides.push({ num, seg: segs[p], target: scores[p] });
      face.append(side);
      if (p === 0) {
        face.append(h('div', 'mn-face__mid', { 'aria-hidden': 'true' },
          w === null ? h('span', 'mn-face__vs', null, '=') : h('span', 'mn-face__margin tabular', null, `+${margin}`),
          h('span', 'mn-face__mlabel', null, w === null ? 'tied' : 'margin')));
      }
    }
    if (w !== null) face.classList.add(`is-w${w}`);

    this.body.append(
      h('div', 'mn-match__kicker st', null, iconEl('trophy', 'mn-match__trophy'), h('span', null, null, 'Game over')),
      h('h2', `mn-match__title st${title.length > 9 ? ' is-long' : ''}${title.length > 14 ? ' is-xlong' : ''}`, { 'aria-label': title },
        h('span', 'mn-match__outline', { 'aria-hidden': 'true' }, title), h('span', 'mn-match__fill', { 'aria-hidden': 'true' }, title)),
      // The verdict line and scores share a soft scrim so they read over any scenery.
      h('div', 'mn-match__score', null, h('p', 'mn-match__sub st', null, sub), face, bar),
      h('div', 'mn-match__cols', null, this.statCard(state, 0, w, showSkill), this.statCard(state, 1, w, showSkill)));
    stagger(this.el);

    this.t = 0;
    this.counting = animate;
    this.el.classList.toggle('is-counted', !animate);
    this.paint(animate ? 0 : 1);
    if (animate && w !== null) {
      this.pending = tone === 'loss'
        ? { mode: 'ash', colors: ['#9aa3b5', '#5d6577', '#ff7448'] }
        : tone === 'duel' && team
          ? { mode: 'celebrate', colors: [team.primary, team.light, '#ffc457', '#ffffff', team.glow] }
          : { mode: 'celebrate', colors: ['#ffc457', '#ffe08f', '#3fc1ff', '#ffffff', '#ff8a3d', '#5dff9b', '#ff6fb5'] };
    }
  }

  /** Skill bonus points: the sim's stats when present, else the tracked skillShot events. */
  private skillPoints(state: GameState, p: PlayerIndex): number {
    const v = state.tanks[p].stats.skillPoints;
    return Math.round(typeof v === 'number' && v > 0 ? v : this.tracker.skill[p]);
  }

  /** Best trick shot: the sim's stats.bestShot when present, else the tracked one. */
  private bestTrick(state: GameState, p: PlayerIndex): TrickShot | null {
    const b = state.tanks[p].stats.bestShot;
    const t = this.tracker.trick[p];
    if (b && b.points > 0) {
      // The tracker can recover repeated slingshots that a de-duplicated kinds list would hide.
      const kinds = t && t.points === Math.round(b.points) && t.kinds.length > b.kinds.length ? t.kinds : b.kinds;
      return { points: Math.round(b.points), kinds };
    }
    return t;
  }

  /** "Best trick shot" line: kind icons and names plus the bonus it earned. */
  private trickRow(state: GameState, p: PlayerIndex): HTMLElement {
    const t = this.bestTrick(state, p);
    if (!t) {
      return h('div', 'mn-trick is-none', null, iconEl('bonus', 'mn-trick__ico'),
        h('span', 'mn-trick__label', null, 'Best trick shot'), h('span', 'mn-trick__none', null, 'None this game'));
    }
    const kinds = h('span', 'mn-trick__kinds');
    for (const { kind, count } of skillKindCounts(t.kinds)) {
      kinds.append(h('span', 'mn-trick__kind', { title: SKILL_KIND_NAME[kind] }, raw('i', 'mn-trick__kico', skillIcon(kind)),
        h('span', null, null, SKILL_KIND_NAME[kind] + (count > 1 ? ` ×${count}` : ''))));
    }
    return h('div', 'mn-trick', null, iconEl('bonus', 'mn-trick__ico'),
      h('span', 'mn-trick__label', null, 'Best trick shot'), kinds,
      h('b', 'mn-trick__pts tabular', null, `+${t.points}`));
  }

  /** One player's stat strip: shots, hits, accuracy, best single shot (or damage dealt as a fallback), skill bonus. */
  private statCard(state: GameState, p: PlayerIndex, w: PlayerIndex | null, showSkill: boolean): HTMLElement {
    const s = state.tanks[p].stats;
    const acc = s.shots > 0 ? Math.round((s.hits / s.shots) * 100) : 0;
    const useBest = this.tracker.seen;
    const cell = (v: string, l: string, cls = ''): HTMLElement => h('div', `mn-stat${cls}`, null, h('b', 'tabular', null, v), h('span', null, null, l));
    return h('div', `mn-match__p mn-pcard mn-pcard--p${p} st${w === p ? ' is-win' : ''}`, null,
      h('div', 'mn-pcard__head', null,
        h('span', 'mn-pcard__dot', { 'aria-hidden': 'true' }),
        h('span', 'mn-pcard__name', null, state.config.players[p].name),
        h('span', 'mn-pcard__tag', null, w === p ? 'Winner' : w === null ? 'Draw' : '')),
      h('div', 'mn-stats', null,
        cell(String(s.shots), 'Shots'),
        cell(String(s.hits), 'Hits'),
        cell(`${acc}%`, 'Accuracy'),
        useBest ? cell(String(this.tracker.best[p]), 'Best shot', ' mn-stat--hi') : cell(String(Math.round(s.damageDealt)), 'Dealt', ' mn-stat--hi'),
        showSkill ? cell(`+${this.skillPoints(state, p)}`, 'Skill bonus', ' mn-stat--skill') : null),
      showSkill ? this.trickRow(state, p) : null);
  }

  /** Writes the count-up numbers and the tug-of-war bar for progress k in [0, 1]. */
  private paint(k: number): void {
    for (const s of this.sides) s.num.textContent = String(Math.round(s.target * k));
    if (this.sides.length === 2) {
      this.sides[0].seg.style.width = `${(this.share * 100 * k).toFixed(2)}%`;
      this.sides[1].seg.style.width = `${((1 - this.share) * 100 * k).toFixed(2)}%`;
    }
  }

  leave(): void {
    this.confetti.stop();
    this.pending = null;
    this.counting = false;
  }

  update(dt: number): void {
    if (this.counting) {
      this.t += dt;
      const k = Math.min(1, Math.max(0, (this.t - COUNT_DELAY) / COUNT_TIME));
      this.paint(easeOut(k));
      if (k >= 1) {
        this.counting = false;
        this.el.classList.add('is-counted');
        // Confetti lands with the final number.
        if (this.pending) {
          this.confetti.start(this.pending.mode, this.pending.colors);
          this.pending = null;
        }
      }
    }
    this.confetti.update(dt);
  }

  /** Esc does nothing here; the player must pick Rematch or Main Menu. */
  back(): boolean {
    return true;
  }

  initialFocus(): HTMLElement {
    return this.rematch;
  }
}
