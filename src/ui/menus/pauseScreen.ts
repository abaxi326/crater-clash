/** Pause menu with an inline quit confirmation. */
import type { GameState } from '../../core/types.ts';
import { BIOMES } from '../../core/biomes.ts';
import { gameProgress } from '../../core/rules.ts';
import { button, h, iconEl, stagger, type Screen, type ScreenCtx } from './dom.ts';

/** Id of the panel-height glide between the pause menu and the quit confirmation. */
const HEIGHT_ANIM = 'mn-pause-h';

export class PauseScreen implements Screen {
  readonly id = 'pause' as const;
  readonly el: HTMLElement;
  private readonly ctx: ScreenCtx;
  private readonly panel: HTMLElement;
  private readonly summary: HTMLElement;
  private readonly resumeBtn: HTMLButtonElement;
  private readonly cancelBtn: HTMLButtonElement;
  private readonly quitBtn: HTMLButtonElement;
  private confirming = false;

  constructor(ctx: ScreenCtx) {
    this.ctx = ctx;
    const el = h('section', 'mn-screen mn-pause', { 'aria-label': 'Paused', role: 'dialog', 'aria-modal': 'true' });
    this.summary = h('div', 'mn-pause__summary st');
    this.resumeBtn = button({ label: 'Resume', icon: 'play', variant: 'primary', kbd: 'Esc', cls: 'st', onClick: () => this.resume() });
    this.quitBtn = button({ label: 'Quit to Menu', icon: 'close', variant: 'ghost', cls: 'st mn-pause__quit', onClick: () => this.confirm(true) });
    const menu = h('div', 'mn-pause__menu', null,
      this.resumeBtn,
      button({ label: 'Settings', icon: 'settings', variant: 'secondary', cls: 'st', onClick: () => { ctx.sound('open'); ctx.push('settings'); } }),
      button({ label: 'How to Play', icon: 'help', variant: 'secondary', cls: 'st', onClick: () => { ctx.sound('open'); ctx.push('help'); } }),
      this.quitBtn);

    this.cancelBtn = button({ label: 'Keep Playing', variant: 'secondary', onClick: () => this.confirm(false) });
    const confirm = h('div', 'mn-confirm', { role: 'alertdialog', 'aria-labelledby': 'mn-confirm-t', 'aria-describedby': 'mn-confirm-d' },
      iconEl('close', 'mn-confirm__ico'),
      h('h3', 'mn-confirm__title', { id: 'mn-confirm-t' }, 'Quit to menu?'),
      h('p', 'mn-confirm__text', { id: 'mn-confirm-d' }, 'This game and its scores will be lost.'),
      h('div', 'mn-confirm__btns', null,
        this.cancelBtn,
        button({ label: 'Quit', variant: 'danger', onClick: () => this.quit() })));

    // Two faces share one grid cell; the panel takes the height of whichever is showing.
    const main = h('div', 'mn-pause__main', null,
      h('div', 'mn-pause__badge st', { 'aria-hidden': 'true' }, iconEl('pause')),
      h('h2', 'mn-title mn-pause__title st', null, 'Paused'),
      this.summary, menu);
    this.panel = h('div', 'mn-panel mn-pause__panel', null, main, confirm);
    el.append(this.panel);
    stagger(el);
    this.el = el;
  }

  enter(state: GameState | null): void {
    this.setConfirm(false);
    this.summary.replaceChildren();
    if (!state) return;
    const [a, b] = state.config.players;
    const [s0, s1] = [Math.round(state.tanks[0].score), Math.round(state.tanks[1].score)];
    const score = h('div', 'mn-pause__score tabular', null,
      h('span', 'mn-team mn-team--p0', null, a.name),
      h('b', 'mn-c0', null, `${s0}`), h('i', null, null, '–'), h('b', 'mn-c1', null, `${s1}`),
      h('span', 'mn-team mn-team--p1', null, b.name));
    const { fired, total } = gameProgress(state);
    const left = Math.max(0, total - fired);
    const meta = h('div', 'mn-pause__meta', null, `${state.config.mode === 'gravity' ? 'Gravity Well · ' : ''}${BIOMES[state.biome].name} · ${left} ${left === 1 ? 'shot' : 'shots'} left · Highest score wins`);
    this.summary.append(score, meta);
  }

  private setConfirm(on: boolean, animate = false): void {
    if (this.confirming === on && animate) return;
    this.confirming = on;
    const panel = this.panel;
    // Layout heights (not the transformed rect): the panel may still be in its entrance scale.
    const from = panel.offsetHeight;
    for (const a of panel.getAnimations()) if (a.id === HEIGHT_ANIM) a.cancel();
    panel.classList.toggle('is-confirm', on);
    if (!animate || document.documentElement.classList.contains('reduced-motion')) return;
    // Glide between the two faces' heights instead of snapping.
    const to = panel.offsetHeight;
    if (Math.abs(to - from) < 1) return;
    const anim = panel.animate([{ height: `${from}px`, overflow: 'hidden' }, { height: `${to}px`, overflow: 'hidden' }],
      { duration: 280, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
    anim.id = HEIGHT_ANIM;
  }

  private confirm(on: boolean): void {
    this.ctx.sound(on ? 'open' : 'back');
    this.setConfirm(on, true);
    (on ? this.cancelBtn : this.quitBtn).focus({ preventScroll: true });
  }

  private resume(): void {
    this.ctx.sound('close');
    this.ctx.hideAll();
    this.ctx.actions.resume();
  }

  private quit(): void {
    this.ctx.sound('confirm');
    this.setConfirm(false);
    this.ctx.actions.quitToMenu();
    // The shell normally shows the main menu itself; make sure we never stay on a dead pause screen.
    if (this.ctx.current() === 'pause') this.ctx.go('main');
  }

  back(): boolean {
    if (this.confirming) {
      this.confirm(false);
      return true;
    }
    this.resume();
    return true;
  }

  initialFocus(): HTMLElement {
    return this.resumeBtn;
  }
}
