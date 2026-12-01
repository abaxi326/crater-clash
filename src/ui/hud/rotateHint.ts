/**
 * "Rotate your device" sheet for touch phones held upright. The portrait HUD is fully playable, but the
 * 16:9 battlefield is small there, so a match starting (or turning) portrait pauses behind this sheet
 * once per session. Turning the phone landscape closes it and resumes; "Play in portrait" dismisses it
 * for the rest of the session. It only resumes a pause it started itself.
 */
import type { GameApi } from '../../contracts.ts';
import type { GameState } from '../../core/types.ts';
import { ClassSlot, button, el } from './dom.ts';

/** Phones held upright; desktop windows (fine pointers) never get the hint. */
const PORTRAIT_PHONE = '(orientation: portrait) and (max-width: 820px) and (pointer: coarse)';

const PHONE_ICON = `<svg viewBox="0 0 64 64" width="64" height="64" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect class="cc-rotate__phone" x="22" y="10" width="20" height="36" rx="4"/><path class="cc-rotate__phone" d="M29 41h6"/><path d="M50 22a20 20 0 0 1-2 24" opacity="0.6"/><path d="m44 44 4 3 3-4" opacity="0.6"/></svg>`;

/** Dismissed with "Play in portrait": stays quiet for the rest of the page session. */
let dismissedThisSession = false;

export class RotateHint {
  readonly root: HTMLElement;
  private mq: MediaQueryList | null;
  private portrait: boolean;
  private shown = false;
  private shownSlot: ClassSlot;
  /** True when this sheet paused the game (so only this sheet resumes it). */
  private pausedByUs = false;
  private game: GameApi | null = null;
  private ok: HTMLButtonElement;

  constructor(parent: HTMLElement) {
    const r = el('div', 'cc-rotate', '', parent);
    this.root = r;
    r.setAttribute('role', 'dialog');
    r.setAttribute('aria-modal', 'true');
    r.setAttribute('aria-labelledby', 'cc-rotate-title');
    r.hidden = true;
    const card = el('div', 'cc-rotate__card glass', '', r);
    el('div', 'cc-rotate__icon', PHONE_ICON, card);
    const t = el('div', 'cc-rotate__title', 'Turn your phone sideways', card);
    t.id = 'cc-rotate-title';
    el('div', 'cc-rotate__sub', 'The battlefield is much bigger in landscape. The game is paused.', card);
    this.ok = button('cc-rotate__btn', 'Play in portrait', 'Play in portrait', card);
    this.ok.addEventListener('click', () => {
      dismissedThisSession = true;
      this.hide();
    });
    r.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        dismissedThisSession = true;
        this.hide();
      }
    });
    this.shownSlot = new ClassSlot(r, 'is-on');
    this.mq = typeof matchMedia === 'function' ? matchMedia(PORTRAIT_PHONE) : null;
    this.portrait = this.mq?.matches ?? false;
    this.mq?.addEventListener('change', e => {
      this.portrait = e.matches;
    });
  }

  get isShown(): boolean {
    return this.shown;
  }

  /** Per frame (cheap: booleans only). `active` = a live, visible, unfinished human match. */
  update(state: GameState, game: GameApi, active: boolean): void {
    this.game = game;
    const want = active && this.portrait && !dismissedThisSession;
    if (want && !this.shown) {
      // Never stack on top of another pause (the pause menu owns that one).
      if (state.paused) return;
      this.show(game);
    } else if (!want && this.shown) {
      this.hide();
    }
  }

  /** Forget a pause we own without resuming (new game / leaving the match: the app shell resets pause). */
  reset(): void {
    this.pausedByUs = false;
    this.shown = false;
    this.shownSlot.set(false);
    this.root.hidden = true;
  }

  private show(game: GameApi): void {
    this.shown = true;
    this.root.hidden = false;
    this.shownSlot.set(true);
    game.setPaused(true);
    this.pausedByUs = true;
    requestAnimationFrame(() => {
      if (this.shown) this.ok.focus({ preventScroll: true });
    });
  }

  private hide(): void {
    if (!this.shown) return;
    this.shown = false;
    this.shownSlot.set(false);
    this.root.hidden = true;
    if (this.ok === document.activeElement) this.ok.blur();
    if (this.pausedByUs && this.game?.state.paused) this.game.setPaused(false);
    this.pausedByUs = false;
  }
}
