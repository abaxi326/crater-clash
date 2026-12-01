/**
 * In-game HUD: player cards, wind gauge, control dock, weapon picker, banners, toasts, pause and FPS.
 * DOM lives in #hud (pointer-events: none on the container; interactive parts opt back in).
 * update() runs every frame and only writes to the DOM when a displayed value changes.
 */
import './base.css';
import './hud.css';
import type { GameApi, HudApi, UiActions } from '../contracts.ts';
import { BIOMES } from '../core/biomes.ts';
import { LAYOUT_INFO } from '../core/layouts.ts';
import type { GameEvent } from '../core/events.ts';
import type { GameState, PlayerIndex } from '../core/types.ts';
import { WEAPONS, arsenalFor, type WeaponId } from '../core/weapons.ts';
import { Dock } from './hud/dock.ts';
import { ClassSlot, TextSlot, button, el } from './hud/dom.ts';
import { Banner, Toasts } from './hud/overlays.ts';
import { WeaponPicker } from './hud/picker.ts';
import { PlayerCard } from './hud/playerCard.ts';
import { RotateHint } from './hud/rotateHint.ts';
import { expandKinds } from './hud/skill.ts';
import { WindGauge } from './hud/wind.ts';
import { UI_ICONS, weaponIcon } from './icons.ts';

export class Hud implements HudApi {
  private actions: UiActions;
  private root: HTMLElement | null = null;
  private cards: PlayerCard[] = [];
  private wind!: WindGauge;
  private dock!: Dock;
  private picker!: WeaponPicker;
  private banner!: Banner;
  private toasts!: Toasts;
  private rotate!: RotateHint;
  private fps!: TextSlot;
  private fpsEl!: HTMLElement;
  private visible = true;
  private visibleSlot!: ClassSlot;
  private dockShown!: ClassSlot;
  private phaseSlot = '';
  private state: GameState | null = null;
  private game: GameApi | null = null;
  // FPS: frames counted over a ~0.5 s window from update dt.
  private fpsFrames = 0;
  private fpsTime = 0;
  private fpsOn: boolean | null = null;
  private fuelWarned: [boolean, boolean] = [false, false];
  /** Between 'lastShot' and the final shell's first impact: the compact FINAL SHOT pill is up. */
  private finalInFlight = false;
  /** Bumped at every 'fire': skillShot events of one shot share one bonus chip. */
  private shotId = 0;
  /** Touch-first device: hints name the FIRE button instead of the Space key. */
  private coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

  constructor(actions: UiActions) {
    this.actions = actions;
  }

  mount(root: HTMLElement): void {
    const r = el('div', 'cc-hud', '', root);
    this.root = r;
    const top = el('div', 'cc-hud__top', '', r);
    this.cards = [new PlayerCard(0, top), new PlayerCard(1, top)];
    this.wind = new WindGauge(top);
    // Keep DOM order left → centre → right for screen readers and focus order.
    top.insertBefore(this.wind.root, this.cards[1].root);
    const corner = el('div', 'cc-hud__corner', '', r);
    const pause = button('cc-ibtn cc-pausebtn glass', UI_ICONS.pause, 'Pause (Esc)', corner);
    pause.addEventListener('mousedown', e => e.preventDefault());
    pause.addEventListener('click', () => {
      this.actions.uiSound('click');
      this.actions.pause();
    });
    this.fpsEl = el('div', 'cc-fps tabular', '', corner);
    this.fps = new TextSlot(this.fpsEl);
    this.toasts = new Toasts(r);
    this.banner = new Banner(r);
    this.dock = new Dock(r, this.actions, { togglePicker: () => this.toggleWeaponPicker() });
    this.picker = new WeaponPicker(r, this.actions, id => this.pick(id), () => this.toggleWeaponPicker(false));
    this.rotate = new RotateHint(r);
    this.visibleSlot = new ClassSlot(r, 'is-visible');
    this.dockShown = new ClassSlot(r, 'dock-on');
    this.visibleSlot.set(this.visible);
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.visibleSlot?.set(visible);
    if (!visible) {
      this.toggleWeaponPicker(false);
      this.rotate?.reset();
    }
  }

  reset(state: GameState): void {
    this.state = state;
    for (const c of this.cards) c.reset(state);
    this.wind.reset(state);
    this.dock.reset();
    this.banner.clear();
    this.toasts.clear();
    this.toggleWeaponPicker(false);
    this.rotate.reset();
    this.fuelWarned = [false, false];
    this.finalInFlight = false;
  }

  update(state: GameState, game: GameApi, dt: number): void {
    if (!this.root) return;
    this.state = state;
    this.game = game;
    this.updateFps(dt);
    if (!this.visible) return;
    const phase = state.phase;
    this.rotate.update(state, game, !state.config.attract && phase !== 'matchOver');
    for (const c of this.cards) c.update(state, dt);
    // The crown follows the numbers on screen, never the not-yet-counted true scores.
    const [a, b] = this.cards;
    const sa = a.shownScore, sb = b.shownScore;
    const lead = sa === sb ? null : sa > sb ? 0 : 1;
    const settled = !a.counting && !b.counting;
    const tied = lead === null && sa > 0;
    a.setLead(lead, Math.abs(sa - sb), tied, settled);
    b.setLead(lead, Math.abs(sa - sb), tied, settled);
    this.wind.update(state, dt);
    const dockOn = phase !== 'intro' && phase !== 'matchOver';
    this.dockShown.set(dockOn);
    if (phase !== this.phaseSlot) {
      this.phaseSlot = phase;
      this.root.dataset.phase = phase;
    }
    this.dock.update(state, game, dt);
    if (this.picker.isOpen()) {
      if (!game.canControl()) this.toggleWeaponPicker(false);
      else this.picker.sync(state.tanks[state.activePlayer]);
    }
    this.banner.update(dt);
    this.toasts.update(dt);
  }

  toggleWeaponPicker(open?: boolean): void {
    if (!this.picker) return;
    const want = open ?? !this.picker.isOpen();
    if (want === this.picker.isOpen()) return;
    if (want) {
      if (!this.state || !this.game || !this.game.canControl() || !this.visible) {
        if (open === undefined) this.actions.uiSound('error');
        return;
      }
      this.picker.open(this.state.tanks[this.state.activePlayer], this.state.config.mode, this.state.arsenal);
      this.actions.uiSound('open');
    } else {
      this.picker.close();
      this.actions.uiSound('close');
    }
  }

  isWeaponPickerOpen(): boolean {
    return this.picker?.isOpen() ?? false;
  }

  private pick(id: WeaponId): void {
    const g = this.game;
    if (g && g.canControl()) {
      g.selectWeapon(id);
      this.actions.uiSound('select');
    }
    this.toggleWeaponPicker(false);
  }

  private updateFps(dt: number): void {
    const on = this.actions.getSettings().showFps;
    if (on !== this.fpsOn) {
      this.fpsOn = on;
      this.fpsEl.classList.toggle('is-on', on);
      this.fpsFrames = 0;
      this.fpsTime = 0;
    }
    if (!on || dt <= 0) return;
    this.fpsFrames++;
    this.fpsTime += dt;
    if (this.fpsTime >= 0.5) {
      const fps = Math.round(this.fpsFrames / this.fpsTime);
      this.fps.set(`${fps} FPS`);
      this.fpsEl.classList.toggle('is-bad', fps < 50);
      this.fpsFrames = 0;
      this.fpsTime = 0;
    }
  }

  handleEvent(e: GameEvent, state: GameState): void {
    if (!this.root) return;
    this.state = state;
    const attract = state.config.attract;
    switch (e.type) {
      case 'roundStart':
        if (state.config.mode === 'gravity' || BIOMES[e.biome]?.space) {
          const n = state.bodies?.length ?? 0;
          const sub = n ? `${n} ${n === 1 ? 'body bends' : 'bodies bend'} every shot` : arsenalLine(state);
          this.banner.showIntro(BIOMES[e.biome]?.name ?? 'Deep Space', `Gravity Well  ·  ${sub}`);
        } else {
          // Classic: the terrain layout, then the deal ('Canyon  ·  15 weapons, one shot each').
          const layout = state.layout ? LAYOUT_INFO[state.layout]?.name : '';
          this.banner.showIntro(BIOMES[e.biome]?.name ?? 'Battlefield', layout ? `${layout}  ·  ${arsenalLine(state)}` : arsenalLine(state));
        }
        this.fuelWarned = [false, false];
        break;
      case 'turnStart': {
        const p = state.config.players[e.player];
        const human = p.kind === 'human';
        const humans = state.config.players[0].kind === 'human' && state.config.players[1].kind === 'human';
        // Solo games read "Your turn" for the human; hot-seat games always name the player.
        const title = human && !humans ? 'Your turn' : `${p.name}'s turn`;
        const left = e.shotsLeft[e.player];
        const final = e.shotsLeft[0] + e.shotsLeft[1] === 1;
        // First-turn coaching for each human (Player 2's first turn in a duel is turn 2).
        const firstTurn = human && state.tanks[e.player].stats.shots === 0;
        const fireHint = this.coarse ? 'Tap FIRE' : 'Space to fire';
        let sub: string;
        if (final) sub = '';
        else if (left === 1) sub = 'Last shot';
        else if (firstTurn && state.config.mode === 'gravity') sub = `Bodies bend every shot · Follow the aim guide · ${fireHint}`;
        else if (firstTurn) sub = `Pick any weapon · Drag to aim · ${fireHint}`;
        else sub = `${left} shots left${human ? '' : `  ·  CPU ${p.difficulty}`}`;
        // The finale is announced while the last shooter aims, so the shell's climb stays clear later.
        if (!attract && final) this.banner.showFinal(`${title}  ·  Last shot of the game`);
        else if (!attract) this.banner.showTurn(e.player, title, sub);
        // Numbers still counting from the previous shot land now, before the new turn plays out.
        for (const c of this.cards) c.hurry();
        this.wind.changed(e.wind, e.previousWind, state);
        break;
      }
      case 'turnSkip': {
        if (attract) break;
        const p = state.config.players[e.player];
        const solo = state.config.players[0].kind !== state.config.players[1].kind;
        const msg = p.kind === 'human' && solo ? 'You’re out of shots' : `<b>${esc(p.name)}</b>: no shots left`;
        this.toasts.show(null, UI_ICONS.shells, `${msg} · turn skipped`, 'info');
        break;
      }
      case 'lastShot':
        if (!attract) {
          this.banner.showFinalPill(WEAPONS[e.weapon]?.name ?? '');
          this.finalInFlight = true;
        }
        break;
      // The final shell's first impact (or exit): the cinematic belongs to the blast, not the pill.
      case 'explosion':
      case 'bodyImpact':
      case 'utility':
      case 'teleport':
      case 'fizzle':
      case 'outOfBounds':
      case 'mound':
      case 'turnEnd':
        if (this.finalInFlight) {
          this.finalInFlight = false;
          this.banner.clearFinalPill();
        }
        if (e.type === 'utility' && e.weapon === 'aegis' && !attract) {
          const gain = Math.round(e.amount);
          const total = Math.round(state.tanks[e.player].shield);
          const html = gain > 0 ? `Shield up <b>+${gain}</b>` : `Shield maxed <b>${total}</b>`;
          this.toast(e.player, UI_ICONS.shield, html, 'shield');
        }
        break;
      case 'weaponSelect':
        this.dock.onWeaponSelect();
        break;
      case 'fire':
        this.shotId++;
        this.dock.onFire(e.player, e.power);
        this.toggleWeaponPicker(false);
        // Turn ribbons (and the final-turn banner) would cover the shell's climb; get them out of the way.
        this.banner.clearTurn();
        break;
      case 'damage':
        // Fire ticks only count the score up: a card shaking five times a second would just jitter.
        if ((e.amount > 0 || e.absorbed > 0) && !e.burn) this.cards[e.target].hit(e.amount >= 25);
        if (e.amount > 0) this.cards[e.scorer].scored(Math.round(e.amount));
        break;
      case 'skillShot':
        this.cards[e.player].bonus(this.shotId, e.points, expandKinds(e.kinds, e.bonus));
        break;
      case 'shieldBreak':
        if (!attract) this.toast(e.target, UI_ICONS.shield, 'Shield broken', 'bad');
        break;
      case 'crate':
        if (attract) break;
        if (e.phase === 'collect' && e.by !== null) {
          const w = WEAPONS[e.weapon];
          this.toast(e.by, weaponIcon(e.weapon, 24), `Bonus shot <b>+${e.amount}</b> ${w.name}`, 'good', w.color);
        } else if (e.phase === 'spawn') {
          this.toasts.show(null, UI_ICONS.crate, 'Supply drop · bonus shot', 'info');
        }
        break;
      case 'drive': {
        const t = state.tanks[e.player];
        if (!e.moving && t.fuel <= 0.5 && !this.fuelWarned[e.player] && state.config.players[e.player].kind === 'human') {
          this.fuelWarned[e.player] = true;
          this.toast(e.player, UI_ICONS.fuel, 'Out of fuel', 'bad');
        }
        break;
      }
      case 'matchOver':
        this.toggleWeaponPicker(false);
        this.banner.clear();
        this.finalInFlight = false;
        break;
    }
  }

  private toast(player: PlayerIndex, icon: string, html: string, tone: 'good' | 'bad' | 'info' | 'shield', accent?: string): void {
    this.toasts.show(player, icon, html, tone, accent);
  }
}

const esc = (v: string): string =>
  v.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);

/** 'Every weapon, one shot each' for the whole arsenal, '15 weapons, one shot each' for a deal. */
export function arsenalLine(state: Pick<GameState, 'arsenal' | 'config'>): string {
  const n = state.arsenal?.length ?? 0;
  const all = arsenalFor(state.config.mode).length;
  return !n || n >= all ? 'Every weapon, one shot each' : `${n} weapons, one shot each`;
}
