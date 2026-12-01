/**
 * Weapon picker popover (score mode): this game's dealt weapons (state.arsenal: 10, 15 or the whole mode arsenal,
 * in the mode's display order; Gravity Well cards also show the weapon's gravity weight). A weapon the tank holds
 * outside the deal (a crate bonus) is listed too. Used weapons stay visible but greyed with a USED mark; crate
 * bonuses show ×2…; the grid picks a column count that fills its rows evenly (10 → 5×2, 15 → 5×3, 24 → 6×4);
 * keyboard navigation and a detail footer.
 */
import type { UiActions } from '../../contracts.ts';
import type { GameMode, TankState } from '../../core/types.ts';
import { shotsLeft } from '../../core/rules.ts';
import { ALL_WEAPON_IDS, WEAPONS, arsenalFor, type WeaponId } from '../../core/weapons.ts';
import { UI_ICONS, gravityWeight, weaponIcon } from '../icons.ts';
import { button, el } from './dom.ts';

const CATEGORY_LABEL: Record<string, string> = {
  shell: 'Shell', cluster: 'Cluster', trick: 'Trick shot', elemental: 'Elemental', terrain: 'Terrain', utility: 'Utility',
};

/** Columns for n cards: even rows wherever possible, at most 6 per row. */
export function pickerColumns(n: number): number {
  if (n <= 5) return Math.max(1, n);
  if (n <= 10) return 5;
  if (n <= 12) return 6;
  if (n <= 15) return 5;
  return 6;
}

/**
 * The cards to show: the dealt arsenal (absent or empty = the whole mode arsenal) plus any other weapon the tank
 * holds shots of (a crate bonus outside the deal), in the mode's display order.
 */
export function pickerWeapons(tank: Pick<TankState, 'ammo'>, mode: GameMode, arsenal?: readonly WeaponId[]): WeaponId[] {
  const dealt = new Set<WeaponId>(arsenal && arsenal.length ? arsenal : arsenalFor(mode));
  const order = [...arsenalFor(mode), ...ALL_WEAPON_IDS.filter(id => !arsenalFor(mode).includes(id))];
  return order.filter(id => dealt.has(id) || (tank.ammo[id] ?? 0) > 0);
}

interface Cell {
  id: WeaponId;
  btn: HTMLButtonElement;
  ammo: HTMLElement;
  lastAmmo: number;
}

export class WeaponPicker {
  readonly root: HTMLElement;
  private panel: HTMLElement;
  private grid: HTMLElement;
  private cells: Cell[] = [];
  private infoIcon: HTMLElement;
  private infoName: HTMLElement;
  private infoCat: HTMLElement;
  private infoDesc: HTMLElement;
  private infoStats: HTMLElement;
  private count: HTMLElement;
  private lastCount = '';
  private ammoOf: (id: WeaponId) => number = () => 1;
  private infoId: WeaponId | null = null;
  private current: WeaponId | null = null;
  private opened = false;
  private mode: GameMode = 'classic';
  /** Mode + weapon list of the built cards (rebuilt only when it changes). */
  private builtKey = '';
  private actions: UiActions;
  private onPick: (id: WeaponId) => void;
  private onClose: () => void;
  private returnFocus: HTMLElement | null = null;
  /** Touch: the first tap on a card previews it (details + Select button), a second tap picks it. */
  private touchPick = false;
  private previewId: WeaponId | null = null;
  private selectBtn: HTMLButtonElement;

  constructor(parent: HTMLElement, actions: UiActions, onPick: (id: WeaponId) => void, onClose: () => void) {
    this.actions = actions;
    this.onPick = onPick;
    this.onClose = onClose;
    const r = el('div', 'cc-picker', '', parent);
    this.root = r;
    r.setAttribute('aria-hidden', 'true');
    const scrim = el('div', 'cc-picker__scrim', '', r);
    scrim.addEventListener('pointerdown', e => {
      e.preventDefault();
      this.onClose();
    });
    const panel = el('div', 'cc-picker__panel glass', '', r);
    this.panel = panel;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Choose weapon');
    const head = el('div', 'cc-picker__head', '', panel);
    const ttl = el('div', 'cc-picker__title', 'Arsenal', head);
    this.count = el('span', 'cc-picker__count tabular', '', ttl);
    el('div', 'cc-picker__hint', '<kbd>←↑↓→</kbd> move · <kbd>Enter</kbd> select · <kbd>Esc</kbd> close', head);
    const close = button('cc-ibtn cc-picker__close', UI_ICONS.close, 'Close', head);
    close.addEventListener('click', () => this.onClose());

    this.grid = el('div', 'cc-picker__grid', '', panel);
    this.grid.setAttribute('role', 'listbox');
    this.build('classic', arsenalFor('classic'));

    const info = el('div', 'cc-picker__info', '', panel);
    this.infoIcon = el('div', 'cc-picker__info-icon', '', info);
    const it = el('div', 'cc-picker__info-txt', '', info);
    const line = el('div', 'cc-picker__info-line', '', it);
    this.infoName = el('span', 'cc-picker__info-name', '', line);
    this.infoCat = el('span', 'cc-picker__info-cat', '', line);
    this.infoDesc = el('div', 'cc-picker__info-desc', '', it);
    this.infoStats = el('div', 'cc-picker__info-stats tabular', '', info);
    this.selectBtn = button('cc-picker__select', 'Select', 'Select weapon', info);
    this.selectBtn.addEventListener('click', () => {
      if (this.previewId) this.pick(this.previewId);
    });

    panel.addEventListener('keydown', this.onKey);
  }

  /** (Re)builds the cards for a weapon list; gravity games also show each weapon's gravity weight. */
  private build(mode: GameMode, list: readonly WeaponId[]): void {
    const key = mode + ':' + list.join(',');
    if (key === this.builtKey) return;
    this.builtKey = key;
    this.mode = mode;
    const gravity = mode === 'gravity';
    this.root.classList.toggle('is-gravity', gravity);
    this.grid.textContent = '';
    const cols = pickerColumns(list.length);
    this.grid.style.setProperty('--cols', String(cols));
    // Fewer columns → a narrower panel, so the cards keep their proportions.
    this.panel.style.setProperty('--pw', `${Math.max(36, cols * 10 + 2)}rem`);
    this.grid.dataset.count = String(list.length);
    this.cells = [];
    this.current = null;
    this.infoId = null;
    list.forEach((id, i) => {
      const def = WEAPONS[id];
      const b = button('cc-wcard', '', def.name, this.grid);
      b.setAttribute('role', 'option');
      b.style.setProperty('--wc', def.color);
      b.style.setProperty('--i', String(i));
      b.dataset.id = id;
      el('span', 'cc-wcard__icon', weaponIcon(id, 30), b);
      const txt = el('span', 'cc-wcard__txt', '', b);
      el('span', 'cc-wcard__name', def.name, txt);
      el('span', 'cc-wcard__tag', def.tagline, txt);
      if (gravity) {
        const w = gravityWeight(id);
        const wt = el('span', `cc-wcard__weight cc-gw-weight is-${w.tier}`, '', txt);
        wt.title = `Gravity weight: ${w.label} (pull ×${w.pull})`;
        el('span', 'cc-gw-weight__ico', w.icon, wt);
        el('span', 'cc-gw-weight__txt', w.label, wt);
      }
      const ammo = el('span', 'cc-wcard__ammo tabular', '', b);
      b.addEventListener('pointerdown', e => {
        this.touchPick = e.pointerType === 'touch' || e.pointerType === 'pen';
      });
      b.addEventListener('click', e => {
        // Keyboard activation (detail 0) and mouse pick at once; touch has no hover, so preview first.
        if (e.detail !== 0 && this.touchPick && id !== this.previewId) this.preview(id);
        else this.pick(id);
      });
      b.addEventListener('pointerenter', () => this.showInfo(id));
      b.addEventListener('focus', () => this.showInfo(id));
      this.cells.push({ id, btn: b, ammo, lastAmmo: NaN });
    });
  }

  isOpen(): boolean {
    return this.opened;
  }

  /** `arsenal` = this game's dealt weapons (state.arsenal); absent = the whole mode arsenal. */
  open(tank: TankState, mode: GameMode = 'classic', arsenal?: readonly WeaponId[]): void {
    if (this.opened) return;
    this.opened = true;
    this.build(mode, pickerWeapons(tank, mode, arsenal));
    this.sync(tank);
    this.root.classList.add('is-open');
    this.root.setAttribute('aria-hidden', 'false');
    this.returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const cur = this.cells.find(c => c.id === tank.weapon);
    this.infoId = null;
    this.showInfo(tank.weapon);
    // The current weapon's details are already showing, so tapping it again just confirms it. Touch-first
    // devices get the Select footer from the start so the panel does not grow under the player's finger.
    this.setPreview(tank.weapon, typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches);
    // Focus without scrolling; deferred one frame so the open transition is not interrupted.
    requestAnimationFrame(() => cur?.btn.focus({ preventScroll: true }));
  }

  close(): void {
    if (!this.opened) return;
    this.opened = false;
    this.root.classList.remove('is-open');
    this.root.setAttribute('aria-hidden', 'true');
    if (this.panel.contains(document.activeElement)) {
      (document.activeElement as HTMLElement).blur();
      this.returnFocus?.focus({ preventScroll: true });
    }
    this.returnFocus = null;
  }

  /** Ammo / current weapon (diffed; only while open). */
  sync(tank: TankState): void {
    let changed = false;
    for (const c of this.cells) {
      const n = tank.ammo[c.id] ?? 0;
      if (n !== c.lastAmmo) {
        c.lastAmmo = n;
        changed = true;
        c.ammo.textContent = n <= 0 ? 'Used' : n === Infinity ? '∞' : n > 1 ? `×${n}` : '';
        c.btn.classList.toggle('is-empty', n <= 0);
        c.btn.classList.toggle('is-bonus', n > 1);
        c.btn.setAttribute('aria-disabled', n <= 0 ? 'true' : 'false');
        c.btn.setAttribute('aria-label', `${WEAPONS[c.id].name}${n <= 0 ? ', used' : n > 1 ? `, ${n} shots` : ''}`);
      }
    }
    const left = shotsLeft(tank);
    const fired = tank.stats.shots;
    const count = `${left} of ${left + fired} left`;
    if (count !== this.lastCount) {
      this.lastCount = count;
      this.count.textContent = count;
    }
    this.ammoOf = id => tank.ammo[id] ?? 0;
    if (changed && this.infoId) {
      const id = this.infoId;
      this.infoId = null;
      this.showInfo(id);
    }
    if (tank.weapon !== this.current) {
      this.current = tank.weapon;
      for (const c of this.cells) {
        const on = c.id === tank.weapon;
        c.btn.classList.toggle('is-current', on);
        c.btn.setAttribute('aria-selected', on ? 'true' : 'false');
      }
    }
  }

  /** Touch preview: details in the footer, the card highlighted, the footer's Select button armed. */
  private preview(id: WeaponId): void {
    this.showInfo(id);
    this.setPreview(id, true);
    this.actions.uiSound('hover');
  }

  private setPreview(id: WeaponId, touch: boolean): void {
    this.previewId = id;
    for (const c of this.cells) c.btn.classList.toggle('is-preview', touch && c.id === id);
    const usable = this.ammoOf(id) > 0;
    this.root.classList.toggle('is-previewing', touch);
    this.selectBtn.disabled = !usable;
    this.selectBtn.textContent = usable ? `Select ${WEAPONS[id].name}` : 'Used';
    this.selectBtn.setAttribute('aria-label', usable ? `Select ${WEAPONS[id].name}` : `${WEAPONS[id].name} already used`);
  }

  private pick(id: WeaponId): void {
    const c = this.cells.find(x => x.id === id);
    if (!c || c.lastAmmo <= 0) {
      this.actions.uiSound('error');
      if (c) {
        c.btn.classList.remove('is-denied');
        void c.btn.offsetWidth;
        c.btn.classList.add('is-denied');
      }
      return;
    }
    this.onPick(id);
  }

  private showInfo(id: WeaponId): void {
    if (id === this.infoId) return;
    this.infoId = id;
    const d = WEAPONS[id];
    this.infoIcon.innerHTML = weaponIcon(id, 40);
    this.infoIcon.style.setProperty('--wc', d.color);
    this.infoName.textContent = d.name;
    this.infoCat.textContent = CATEGORY_LABEL[d.category] ?? d.category;
    this.infoDesc.textContent = d.description;
    const stats: string[] = [];
    if (d.damage > 0) stats.push(`<span><b>${d.damage}</b>dmg</span>`);
    if (d.radius > 0 && d.category !== 'utility') stats.push(`<span><b>${d.radius}</b>blast</span>`);
    if (d.instant) stats.push('<span><b>Instant</b></span>');
    if (this.mode === 'gravity') {
      const w = gravityWeight(id);
      stats.push(`<span class="cc-gw-weight is-${w.tier}" title="Gravity weight: pull ×${w.pull}"><b>${w.short}</b>${w.tier === 'heavy' ? 'bends less' : w.tier === 'light' ? 'bends more' : 'weight'}</span>`);
    }
    const n = this.ammoOf(id);
    stats.push(n <= 0 ? '<span class="is-used"><b>Used</b></span>' : n > 1 ? `<span class="is-bonus"><b>×${n}</b>shots</span>` : '<span><b>1</b>shot</span>');
    this.infoStats.innerHTML = stats.join('');
  }

  private onKey = (e: KeyboardEvent): void => {
    const key = e.key;
    const idx = this.cells.findIndex(c => c.btn === document.activeElement);
    // Column count follows the responsive grid; read only on navigation keys.
    const cols = Math.max(1, getComputedStyle(this.grid).gridTemplateColumns.split(' ').length);
    let next = -1;
    if (key === 'ArrowRight') next = idx + 1;
    else if (key === 'ArrowLeft') next = idx - 1;
    else if (key === 'ArrowDown') next = idx + cols;
    else if (key === 'ArrowUp') next = idx - cols;
    else if (key === 'Home') next = 0;
    else if (key === 'End') next = this.cells.length - 1;
    else if (key === 'Escape' || key === 'Tab' || key === 'w' || key === 'W') {
      e.preventDefault();
      e.stopPropagation();
      this.onClose();
      return;
    } else if (key === 'Enter' || key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      if (idx >= 0) this.pick(this.cells[idx].id);
      return;
    } else {
      // Keep all other keys (angle, fire…) away from the battlefield while the picker owns focus.
      if (key.length === 1 || key.startsWith('Arrow')) e.stopPropagation();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (idx < 0) next = 0;
    next = Math.max(0, Math.min(this.cells.length - 1, next));
    this.cells[next].btn.focus({ preventScroll: true });
    this.actions.uiSound('hover');
  };
}
