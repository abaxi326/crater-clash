/** Game-start / turn / final-shot banners and per-side toast stacks. Animations are pure CSS (transform/opacity). */
import { TEAMS } from '../../core/teams.ts';
import type { PlayerIndex } from '../../core/types.ts';
import { el, retrigger } from './dom.ts';

export class Banner {
  readonly root: HTMLElement;
  private turn: HTMLElement;
  private turnName: HTMLElement;
  private turnSub: HTMLElement;
  private intro: HTMLElement;
  private introTitle: HTMLElement;
  private introSub: HTMLElement;
  private final: HTMLElement;
  private finalSub: HTMLElement;
  private pill: HTMLElement;
  private pillSub: HTMLElement;
  private timer = 0;
  private pillTimer = 0;

  constructor(parent: HTMLElement) {
    const r = el('div', 'cc-banner', '', parent);
    this.root = r;
    this.turn = el('div', 'cc-banner__turn', '', r);
    el('span', 'cc-banner__streak', '', this.turn);
    const tt = el('div', 'cc-banner__turn-txt', '', this.turn);
    this.turnName = el('span', 'cc-banner__turn-name', '', tt);
    this.turnSub = el('span', 'cc-banner__turn-sub', '', tt);
    // Game start: biome name between two rules, then the one-line rule of the game.
    this.intro = el('div', 'cc-banner__round', '', r);
    el('span', 'cc-banner__rule', '', this.intro);
    this.introTitle = el('div', 'cc-banner__round-title', '', this.intro);
    this.introSub = el('div', 'cc-banner__round-sub', '', this.intro);
    el('span', 'cc-banner__rule', '', this.intro);
    // Final shot of the game: a gold slammed-in title with light rays.
    this.final = el('div', 'cc-banner__final', '', r);
    el('span', 'cc-banner__final-rays', '', this.final);
    el('div', 'cc-banner__final-title', 'Final shot!', this.final);
    this.finalSub = el('div', 'cc-banner__final-sub', '', this.final);
    // While the final shell flies: a compact gold pill under the top bar, clear of the shell's climb.
    this.pill = el('div', 'cc-banner__pill', '', r);
    el('span', 'cc-banner__pill-title', 'Final shot', this.pill);
    this.pillSub = el('span', 'cc-banner__pill-sub', '', this.pill);
  }

  showTurn(player: PlayerIndex, title: string, sub: string): void {
    const tc = TEAMS[player].cssVar;
    this.turn.style.setProperty('--tc', `var(${tc})`);
    this.turn.style.setProperty('--tc-light', `var(${tc}-light)`);
    this.turn.classList.toggle('is-right', player === 1);
    this.turnName.textContent = title;
    this.turnSub.textContent = sub;
    this.turnSub.hidden = !sub;
    this.intro.classList.remove('is-on');
    this.final.classList.remove('is-on');
    retrigger(this.turn, 'is-on');
    this.timer = 1.35;
  }

  /** Game start: '<BIOME NAME>' + the rule line. */
  showIntro(title: string, sub: string): void {
    this.introTitle.textContent = title;
    this.introSub.textContent = sub;
    this.turn.classList.remove('is-on');
    this.final.classList.remove('is-on');
    retrigger(this.intro, 'is-on');
    this.timer = 2.3;
  }

  /** The game's very last turn begins: the gold FINAL SHOT treatment while the shooter aims. */
  showFinal(sub: string): void {
    this.finalSub.textContent = sub;
    this.finalSub.hidden = !sub;
    this.turn.classList.remove('is-on');
    this.intro.classList.remove('is-on');
    retrigger(this.final, 'is-on');
    this.timer = 2.2;
  }

  /** The final shot is in the air: compact pill naming the weapon (cleared at its first impact). */
  showFinalPill(weapon: string): void {
    this.pillSub.textContent = weapon;
    this.pillSub.hidden = !weapon;
    this.pill.classList.remove('is-out');
    retrigger(this.pill, 'is-on');
    // Fallback only: the HUD clears it on the shell's first impact or exit.
    this.pillTimer = 6;
  }

  clearFinalPill(): void {
    this.pillTimer = 0;
    if (this.pill.classList.contains('is-on')) this.pill.classList.add('is-out');
    this.pill.classList.remove('is-on');
  }

  /** Shot fired: hides the turn/intro ribbons and the final-turn banner so the shell's climb is clear. */
  clearTurn(): void {
    this.turn.classList.remove('is-on');
    this.intro.classList.remove('is-on');
    this.final.classList.remove('is-on');
    this.timer = 0;
  }

  clear(): void {
    this.clearTurn();
    this.pill.classList.remove('is-on', 'is-out');
    this.pillTimer = 0;
  }

  update(dt: number): void {
    if (this.pillTimer > 0) {
      this.pillTimer -= dt;
      if (this.pillTimer <= 0) this.clearFinalPill();
    }
    if (this.timer <= 0) return;
    this.timer -= dt;
    if (this.timer <= 0) this.clearTurn();
  }
}

export type ToastTone = 'good' | 'bad' | 'info' | 'shield';

interface Toast {
  node: HTMLElement;
  life: number;
  out: boolean;
}

const TOAST_LIFE = 2.6;
const MAX_TOASTS = 4;

export class Toasts {
  readonly root: HTMLElement;
  private stacks: [HTMLElement, HTMLElement, HTMLElement];
  private live: Toast[] = [];

  constructor(parent: HTMLElement) {
    this.root = el('div', 'cc-toasts', '', parent);
    this.stacks = [
      el('div', 'cc-toasts__stack cc-toasts__stack--p0', '', this.root),
      el('div', 'cc-toasts__stack cc-toasts__stack--p1', '', this.root),
      el('div', 'cc-toasts__stack cc-toasts__stack--mid', '', this.root),
    ];
    this.stacks[0].setAttribute('aria-live', 'polite');
    this.stacks[1].setAttribute('aria-live', 'polite');
  }

  /** side: player whose card the toast hangs under, or null for the centre stack. */
  show(side: PlayerIndex | null, iconHtml: string, html: string, tone: ToastTone, accent?: string): void {
    const stack = this.stacks[side === null ? 2 : side];
    const n = el('div', `cc-toast cc-toast--${tone} glass`);
    if (accent) n.style.setProperty('--ta', accent);
    el('span', 'cc-toast__ico', iconHtml, n);
    el('span', 'cc-toast__txt', html, n);
    stack.prepend(n);
    this.live.push({ node: n, life: TOAST_LIFE, out: false });
    // Cap per stack: oldest leave first.
    let count = 0;
    for (let i = this.live.length - 1; i >= 0; i--) {
      const t = this.live[i];
      if (t.node.parentElement !== stack || t.out) continue;
      if (++count > MAX_TOASTS) this.dismiss(t);
    }
  }

  clear(): void {
    for (const t of this.live) t.node.remove();
    this.live.length = 0;
  }

  update(dt: number): void {
    for (let i = this.live.length - 1; i >= 0; i--) {
      const t = this.live[i];
      t.life -= dt;
      if (!t.out && t.life <= 0) this.dismiss(t);
      if (t.out && t.life <= -0.35) {
        t.node.remove();
        this.live.splice(i, 1);
      }
    }
  }

  private dismiss(t: Toast): void {
    t.out = true;
    t.life = Math.min(t.life, 0);
    t.node.classList.add('is-out');
  }
}
