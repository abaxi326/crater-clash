/**
 * Top-corner player card (score mode): identity, the SCORE as hero number (counts up with a glow when
 * points land, floating "+N" chip), shots-left pips, shield and fuel, plus a crown on the leader.
 */
import { FUEL_PER_GAME } from '../../core/constants.ts';
import { shotsLeft } from '../../core/rules.ts';
import { TEAMS } from '../../core/teams.ts';
import type { GameState, PlayerIndex, SkillKind } from '../../core/types.ts';
import { UI_ICONS } from '../icons.ts';
import { skillKindCounts, skillKindsLabel, skillKindsShort } from './skill.ts';

/** Most kind names the bonus chip lists before summarising the rest as "+N more". */
const BONUS_KIND_NAMES = 3;
import { ClassSlot, StyleSlot, TextSlot, el, f3, retrigger } from './dom.ts';

/** Hits landing within this window merge into one "+N" chip. */
const CHIP_MERGE = 0.7;
const CHIP_LIFE = 1.5;
/** Score count-up: a fixed-length ease-out (longer for bigger swings) so the number always lands on time. */
const COUNT_MIN = 0.32;
const COUNT_MAX = 0.62;
/** At a new turn a running count-up finishes within this time: the cards must be truthful as play resumes. */
const COUNT_HURRY = 0.12;
/** The gold "+N BONUS" chip stays this long after the shot's last skillShot event. */
const BONUS_LIFE = 3.6;
/** Its number counts up over this time per update. */
const BONUS_COUNT = 0.5;

interface PlusChip {
  node: HTMLElement;
  value: number;
  age: number;
}

export class PlayerCard {
  readonly root: HTMLElement;
  private index: PlayerIndex;
  private name: TextSlot;
  private badge: HTMLElement;
  private avatar: HTMLElement;
  private scoreEl: HTMLElement;
  private scoreNum: TextSlot;
  private plusLayer: HTMLElement;
  private chips: PlusChip[] = [];
  private lead: HTMLElement;
  private leadTxt: TextSlot;
  private pipsEl: HTMLElement;
  private pipEls: HTMLElement[] = [];
  private shotsTxt: TextSlot;
  private shieldNum: TextSlot;
  private fuelBar: StyleSlot;
  private activeSlot: ClassSlot;
  private leadSlot: ClassSlot;
  private tiedSlot: ClassSlot;
  private countSlot: ClassSlot;
  private shieldSlot: ClassSlot;
  private fuelLowSlot: ClassSlot;
  private outSlot: ClassSlot;
  private lastShotSlot: ClassSlot;
  private bonusEl: HTMLElement;
  private bonusNum: TextSlot;
  private bonusKinds: TextSlot;
  private bonusSlot: ClassSlot;
  /** Shot the chip belongs to (the HUD bumps shotId at every 'fire'); -1 = no chip. */
  private bonusShot = -1;
  private bonusTotal = 0;
  private bonusShown = 0;
  private bonusFrom = 0;
  private bonusT = 0;
  private bonusAge = 0;
  private bonusKindList: SkillKind[] = [];

  /** Displayed score (eased toward t.score) and the running count-up tween. */
  private shown = 0;
  private countFrom = 0;
  private countTo = 0;
  private countT = 0;
  private countDur = 0;
  private leadKey = '';
  private settledKey = '';
  private lastLeft = -1;
  private lastTotal = -1;

  constructor(index: PlayerIndex, parent: HTMLElement) {
    this.index = index;
    const team = TEAMS[index];
    const r = el('div', `cc-card cc-card--p${index}`, '', parent);
    r.style.setProperty('--tc', `var(${team.cssVar})`);
    r.style.setProperty('--tc-light', `var(${team.cssVar}-light)`);
    r.style.setProperty('--tc-dark', `var(${team.cssVar}-dark)`);
    this.root = r;
    el('div', 'cc-card__glow', '', r);
    this.lead = el('div', 'cc-lead', '', r);
    el('span', 'cc-lead__ico', UI_ICONS.crown, this.lead);
    this.leadTxt = new TextSlot(el('span', 'cc-lead__txt', 'Leading', this.lead));

    const top = el('div', 'cc-card__top', '', r);
    this.avatar = el('div', 'cc-card__avatar', UI_ICONS.user, top);
    const id = el('div', 'cc-card__id', '', top);
    this.name = new TextSlot(el('div', 'cc-card__name', '', id));
    this.badge = el('div', 'cc-badge', '', id);
    const score = el('div', 'cc-score', '', top);
    el('span', 'cc-score__label', 'Score', score);
    this.scoreEl = el('span', 'cc-score__num tabular', '0', score);
    this.scoreNum = new TextSlot(this.scoreEl);
    this.plusLayer = el('div', 'cc-score__plus', '', score);

    // Gold "+N BONUS" chip for skill shots, hanging off the card's bottom edge under the score.
    this.bonusEl = el('div', 'cc-bonus', '', r);
    this.bonusEl.setAttribute('role', 'status');
    el('span', 'cc-bonus__ico', UI_ICONS.bonus, this.bonusEl);
    this.bonusNum = new TextSlot(el('span', 'cc-bonus__num tabular', '', this.bonusEl));
    el('span', 'cc-bonus__lbl', 'Bonus', this.bonusEl);
    this.bonusKinds = new TextSlot(el('span', 'cc-bonus__kinds', '', this.bonusEl));

    const meta = el('div', 'cc-card__meta', '', r);
    const shots = el('div', 'cc-shots', '', meta);
    this.pipsEl = el('div', 'cc-shots__pips', '', shots);
    this.shotsTxt = new TextSlot(el('span', 'cc-shots__txt tabular', '', shots));
    const sh = el('span', 'cc-card__shield tabular', UI_ICONS.shield, meta);
    this.shieldNum = new TextSlot(el('span', '', '', sh));
    sh.title = 'Shield';
    const fuel = el('div', 'cc-card__fuel', '', meta);
    fuel.title = 'Fuel';
    el('span', 'cc-fuel__ico', UI_ICONS.fuel, fuel);
    const fuelTrack = el('div', 'cc-fuel', '', fuel);
    const fuelFill = el('div', 'cc-fuel__fill', '', fuelTrack);

    this.fuelBar = new StyleSlot(fuelFill, 'transform');
    this.activeSlot = new ClassSlot(r, 'is-active');
    this.leadSlot = new ClassSlot(r, 'is-leading');
    this.tiedSlot = new ClassSlot(r, 'is-tied');
    this.countSlot = new ClassSlot(r, 'is-counting');
    this.shieldSlot = new ClassSlot(r, 'has-shield');
    this.fuelLowSlot = new ClassSlot(fuel, 'is-low');
    this.outSlot = new ClassSlot(r, 'is-out');
    this.lastShotSlot = new ClassSlot(r, 'is-last');
    this.bonusSlot = new ClassSlot(this.bonusEl, 'is-on');
  }

  /** Snap all animated values (game start). */
  reset(state: GameState): void {
    const p = state.config.players[this.index];
    const t = state.tanks[this.index];
    this.name.set(p.name);
    const cpu = p.kind === 'cpu';
    this.avatar.innerHTML = cpu ? UI_ICONS.cpu : UI_ICONS.user;
    this.badge.textContent = cpu ? `CPU · ${p.difficulty}` : TEAMS[this.index].name;
    this.badge.classList.toggle('is-cpu', cpu);
    this.shown = this.countFrom = this.countTo = t.score;
    this.countT = this.countDur = 0;
    this.leadKey = this.settledKey = '';
    this.lastLeft = -1;
    this.lastTotal = -1;
    for (const c of this.chips) c.node.remove();
    this.chips.length = 0;
    this.bonusShot = -1;
    this.bonusTotal = this.bonusShown = this.bonusFrom = 0;
    this.bonusAge = BONUS_LIFE;
    this.bonusKindList = [];
    this.bonusSlot.set(false);
    this.update(state, 0);
    this.setLead(null, 0, false, true);
  }

  /** The score as currently displayed (whole points); the HUD derives the crown from these. */
  get shownScore(): number {
    return Math.floor(this.shown + 1e-6);
  }

  /** True while the displayed score is still counting toward the real one. */
  get counting(): boolean {
    return this.shown !== this.countTo;
  }

  /** A new turn began: let any running count-up land almost immediately. */
  hurry(): void {
    if (this.countT < this.countDur) this.countDur = Math.min(this.countDur, this.countT + COUNT_HURRY);
  }

  /** Points scored by this player: floating "+N" chip and a pulse on the number. */
  scored(points: number): void {
    if (points <= 0) return;
    const recent = this.chips.length ? this.chips[this.chips.length - 1] : null;
    if (recent && recent.age < CHIP_MERGE) {
      recent.value += points;
      recent.age = 0;
      recent.node.textContent = `+${recent.value}`;
      retrigger(recent.node, 'is-bump');
    } else {
      const n = el('span', 'cc-plus tabular', `+${points}`, this.plusLayer);
      this.chips.push({ node: n, value: points, age: 0 });
    }
    retrigger(this.scoreEl, points >= 25 ? 'is-pop-big' : 'is-pop');
  }

  /**
   * Skill-shot bonus scored by this player. All skillShot events of one shot (same shotId) accumulate into
   * one gold chip whose number counts up; a new shot starts a fresh chip.
   */
  bonus(shotId: number, points: number, kinds: readonly SkillKind[]): void {
    if (points <= 0 && !kinds.length) return;
    const fresh = shotId !== this.bonusShot || this.bonusAge >= BONUS_LIFE;
    if (fresh) {
      this.bonusShot = shotId;
      this.bonusTotal = this.bonusShown = 0;
      this.bonusKindList = [];
    }
    this.bonusFrom = this.bonusShown;
    this.bonusTotal += Math.max(0, Math.round(points));
    this.bonusT = 0;
    this.bonusAge = 0;
    // The event lists the shot's kinds so far; keep the richest list seen (counts included).
    if (kinds.length >= this.bonusKindList.length) this.bonusKindList = [...kinds];
    this.fitBonusKinds();
    this.bonusEl.setAttribute('aria-label', `Skill bonus plus ${this.bonusTotal}: ${skillKindsLabel(this.bonusKindList)}`);
    this.bonusSlot.set(true);
    retrigger(this.bonusEl, fresh ? 'is-new' : 'is-bump');
  }

  /**
   * Kinds text that fits the chip whole: up to BONUS_KIND_NAMES names, dropping names into "+N more" until
   * nothing is cut (the ellipsis stays only as a last resort for a single long name). Measured with the
   * final number in place, since the count-up only widens it. Runs on bonus events only (one layout read).
   */
  private fitBonusKinds(): void {
    const kinds = this.bonusKindList;
    const node = this.bonusKinds.node;
    this.bonusNum.set(`+${this.bonusTotal}`);
    for (let n = Math.min(BONUS_KIND_NAMES, skillKindCounts(kinds).length); ; n--) {
      this.bonusKinds.set(skillKindsShort(kinds, n));
      if (n <= 1 || node.scrollWidth <= node.clientWidth + 0.5) break;
    }
  }

  /** This tank was hit: a small shake (the points go to the rival's card). */
  hit(heavy: boolean): void {
    retrigger(this.root, heavy ? 'is-hit-heavy' : 'is-hit');
  }

  /** Per-frame: count-up, chips, pips, shield, fuel, active state. The crown is set separately (setLead). */
  update(state: GameState, dt: number): void {
    const t = state.tanks[this.index];

    // Score count-up: a short ease-out tween from the displayed value; retargets when more points land.
    const target = t.score;
    if (target !== this.countTo) {
      const from = target < this.shown ? target : this.shown;
      this.countFrom = from;
      this.countTo = target;
      this.countT = 0;
      this.countDur = Math.min(COUNT_MAX, COUNT_MIN + Math.abs(target - from) * 0.0025);
    }
    if (dt > 0) this.countT += dt;
    const k = this.countDur > 0 ? Math.min(1, this.countT / this.countDur) : 1;
    this.shown = k >= 1 ? target : this.countFrom + (target - this.countFrom) * (1 - (1 - k) ** 3);
    this.scoreNum.set(String(this.shownScore));
    this.countSlot.set(this.shown < target);

    // Floating chips.
    for (let i = this.chips.length - 1; i >= 0; i--) {
      const c = this.chips[i];
      c.age += dt;
      if (c.age > CHIP_LIFE) {
        c.node.remove();
        this.chips.splice(i, 1);
      }
    }

    // Bonus chip: count-up, then linger and fade.
    if (this.bonusSlot.value) {
      this.bonusAge += dt;
      this.bonusT += dt;
      const bk = Math.min(1, this.bonusT / BONUS_COUNT);
      this.bonusShown = this.bonusFrom + (this.bonusTotal - this.bonusFrom) * (1 - (1 - bk) ** 3);
      this.bonusNum.set(`+${Math.round(this.bonusShown)}`);
      if (this.bonusAge >= BONUS_LIFE) this.bonusSlot.set(false);
    }

    // Shots left: one pip per shot of this player's arsenal (crate bonuses add pips).
    const left = shotsLeft(t);
    const total = Math.max(left + t.stats.shots, 1);
    if (total !== this.lastTotal) {
      this.lastTotal = total;
      this.pipsEl.innerHTML = '';
      this.pipEls.length = 0;
      for (let i = 0; i < total; i++) this.pipEls.push(el('i', 'cc-pip', '', this.pipsEl));
      this.pipsEl.classList.toggle('is-dense', total > 20);
      this.lastLeft = -1;
    }
    if (left !== this.lastLeft) {
      const spent = this.lastLeft > left;
      this.lastLeft = left;
      for (let i = 0; i < this.pipEls.length; i++) this.pipEls[i].classList.toggle('is-on', i < left);
      if (spent && this.pipEls[left]) retrigger(this.pipEls[left], 'is-spent');
      this.shotsTxt.set(left === 0 ? 'No shots left' : left === 1 ? '1 shot left' : `${left} shots left`);
    }
    this.outSlot.set(left === 0 && state.phase !== 'intro');
    this.lastShotSlot.set(left === 1);

    this.shieldNum.set(t.shield > 0 ? String(Math.ceil(t.shield)) : '');
    this.shieldSlot.set(t.shield > 0);
    const fuel = Math.max(0, Math.min(1, t.fuel / FUEL_PER_GAME));
    this.fuelBar.set(`scaleX(${f3(fuel)})`);
    this.fuelLowSlot.set(fuel < 0.2);

    const active = (state.phase === 'aiming' || state.phase === 'flight' || state.phase === 'settle') && state.activePlayer === this.index;
    this.activeSlot.set(active);
  }

  /**
   * Crown / tie tag, derived by the HUD from both cards' displayed scores so it never runs ahead of the
   * numbers. The text follows the count-up; the badge pops once the numbers have landed on a new state.
   */
  setLead(leader: PlayerIndex | null, margin: number, tied: boolean, settled: boolean): void {
    const mine = leader === this.index;
    const key = mine ? `l${margin}` : tied ? 't' : '';
    if (key !== this.leadKey) {
      this.leadKey = key;
      this.leadSlot.set(mine);
      this.tiedSlot.set(tied);
      if (mine) this.leadTxt.set(`Leads by ${margin}`);
      else if (tied) this.leadTxt.set('Tied');
    }
    if (!settled || key === this.settledKey) return;
    const was = this.settledKey;
    this.settledKey = key;
    if (key && was) retrigger(this.lead, 'is-pop');
  }
}
