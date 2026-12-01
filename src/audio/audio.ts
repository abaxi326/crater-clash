/**
 * AudioEngine: fully procedural WebAudio for Crater Clash.
 *
 * Routing: voices → sfx bus (volume → duck → slow-mo lowpass) ─┐
 *          ambience loops ─────────────────────────────────────┤→ master → glue comp → limiter → out
 *          music scores → music bus (volume → duck) ───────────┤
 *          per-bus reverb sends → generated-impulse convolver ─┘
 * No AudioContext exists until unlock(); every call before that is a cheap no-op (music mode is remembered).
 */
import type { AudioApi, MusicMode, UiSound } from '../contracts.ts';
import type { BiomeId } from '../core/biomes.ts';
import type { GameEvent } from '../core/events.ts';
import { clamp } from '../core/math.ts';
import type { GameState, PlayerIndex, SkillKind } from '../core/types.ts';
import { WEAPONS } from '../core/weapons.ts';
import { Loops } from './loops.ts';
import { Music, type ScoreMode } from './music.ts';
import { Sfx, type EndResult } from './sfx.ts';
import { glide, Synth, type Voice } from './synth.ts';

/** Game-end score for each result. */
const END_MUSIC: Record<EndResult, ScoreMode> = { win: 'victory', lose: 'defeat', draw: 'draw', duel: 'duel' };
/** setMusic('victory' | 'defeat') this soon after matchOver is remapped to the result's own score. */
const END_MUSIC_WINDOW_MS = 20000;
/** Damage within this window is summed into one score chime per scorer (tesla/acid tick streams). */
const CHING_GATHER_MS = 85;
/** A burning tank's ticks (one every BURN_TICK) chime in bunches this long, not five times a second. */
const BURN_CHING_GATHER_MS = 600;
/** Chimes this close together climb the combo ladder. */
const CHING_COMBO_S = 1.2;
/** The game-end score starts this long after the matchOver stinger, so the two never collide. */
const STINGER_LEN = 2.1;
/**
 * skillShot events (one per scoring damage instance) gather this long per player into one fanfare. It is
 * a little longer than CHING_GATHER_MS so the plain score chime always sounds first.
 */
const SKILL_GATHER_MS = 110;
/** The fanfare starts this long after it is flushed (lets the score chime ring out). */
const SKILL_DELAY = 0.12;
/** Comet damage scale range (weapons.ts params.minScale / maxScale), for the impact's weight. */
const COMET_MIN_SCALE = WEAPONS.comet.params.minScale ?? 0.6;
const COMET_MAX_SCALE = WEAPONS.comet.params.maxScale ?? 2.4;

/** New-weapon timings (weapons.ts params) the one-shot recipes are shaped to. */
const METEOR_CHARGE = WEAPONS.meteor.params.chargeTime ?? 0.8;
const METEOR_SPAN = WEAPONS.meteor.params.spanTime ?? 1.4;
const METEOR_SPEED = WEAPONS.meteor.params.fallSpeed ?? 900;
const DOMINO_INTERVAL = WEAPONS.domino.params.interval ?? 0.22;
const HYDRA_SUB_HEADS = WEAPONS.hydra.params.subHeads ?? 2;
const SINKHOLE_OPEN = WEAPONS.sinkhole.params.openTime ?? 0.9;
const WALL_RISE = WEAPONS.rampart.params.riseTime ?? 0.45;

/** Per-shot skill-fanfare state for one player (reset at each 'fire'). */
interface SkillShotAudio {
  /** Next arpeggio rung (0 = the shot's fanfare has not played yet). */
  rung: number;
  /** How many of each kind have been announced already this shot (kinds may repeat: slingshot x2). */
  announced: Map<SkillKind, number>;
  /** Gathered, not yet voiced. */
  points: number;
  kinds: Map<SkillKind, number>;
  order: SkillKind[];
  x: number;
  timer: ReturnType<typeof setTimeout> | null;
}

/** A comet blast waiting (one microtask) for its damage events, so the boom can be scaled by damage. */
interface PendingComet {
  x: number;
  radius: number;
  /** Impact speed / launch speed when the flight was tracked, else NaN. */
  ratio: number;
  damage: number;
}

interface PendingChing {
  points: number;
  gift: boolean;
  x: number;
  timer: ReturnType<typeof setTimeout>;
}

function newSkillShot(): SkillShotAudio {
  return { rung: 0, announced: new Map(), points: 0, kinds: new Map(), order: [], x: 960, timer: null };
}

export interface AudioDebugInfo {
  state: AudioContextState | 'none';
  voices: number;
  groups: Record<string, number>;
  loops: number;
  /** Names of the live ambience/flight loops. */
  loopNames: string[];
  music: string;
  /** Peak absolute sample at the output since the last call (0..1+). */
  peak: number;
}

export class AudioEngine implements AudioApi {
  private ctx: AudioContext | null = null;
  private synth: Synth | null = null;
  private sfx: Sfx | null = null;
  private music: Music | null = null;
  private loops: Loops | null = null;
  private analyser: AnalyserNode | null = null;
  private peakBuf: Float32Array<ArrayBuffer> | null = null;

  private vol = { master: 0.8, sfx: 0.9, music: 0.45 };
  private ducked = false;
  private wantMusic: ScoreMode = 'off';
  private wantBiome: BiomeId = 'verdant';

  /** Smoothed slow-mo pitch factor. */
  private pitch = 1;
  private lowpass = 20000;
  private housekeeping: ReturnType<typeof setInterval> | null = null;
  private lastUpdate = 0;

  // Held voices for long effects.
  private beamVoice: Voice | null = null;
  private voidVoice: Voice | null = null;

  // Rate limiting (AudioContext seconds).
  private lastAt: Record<string, number> = {};
  // CPU aim tick accumulators.
  private aimAngle = Number.NaN;
  private aimPower = Number.NaN;
  private aimAccA = 0;
  private aimAccP = 0;
  private aimCooldown = 0;
  // Game-end score chosen at matchOver (performance.now() ms), so a later setMusic('victory' | 'defeat')
  // from the shell lands on the right result-specific score (draw / duel included) without a second intro.
  private endMusic: { mode: ScoreMode; at: number } | null = null;
  // Score chimes: per-scorer gathering of rapid damage, and combo ladder state.
  private chings: [PendingChing | null, PendingChing | null] = [null, null];
  private chingAt: [number, number] = [-10, -10];
  private chingCombo: [number, number] = [0, 0];
  // Skill-shot fanfares per player.
  private skill: [SkillShotAudio, SkillShotAudio] = [newSkillShot(), newSkillShot()];
  // Comet flight tracking (launch and latest speed of the shot's comet) and the blast awaiting damage.
  private cometId = -1;
  private cometLaunch = 0;
  private cometLast = 0;
  private cometPending: PendingComet | null = null;
  // Meteor Rain: where the beacon planted (meteor fall time), Domino: the last link, Caldera: bursts so far.
  private meteorMarkY = 760;
  private chainX = 960;
  private eruptN = 0;

  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => undefined);
      return;
    }
    const Ctor: typeof AudioContext | undefined =
      window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    try {
      this.ctx = new Ctor({ latencyHint: 'interactive' });
    } catch {
      return;
    }
    const synth = new Synth(this.ctx);
    this.synth = synth;
    this.sfx = new Sfx(synth);
    this.music = new Music(synth);
    this.loops = new Loops(synth);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    synth.output.connect(this.analyser);
    this.applyVolumes(0.02);
    this.applyDuck(0.02);
    // Gentle fade-in from silence.
    synth.master.gain.setValueAtTime(0, this.ctx.currentTime);
    synth.master.gain.setTargetAtTime(this.masterGain(), this.ctx.currentTime + 0.02, 0.15);
    if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => undefined);
    if (this.wantMusic !== 'off') this.music.set(this.wantMusic, this.wantBiome);
    // Housekeeping independent of the frame loop: voice cleanup, deferred stingers, idle loops.
    this.housekeeping = setInterval(this.tick, 250);
  }

  // ---- volumes / ducking --------------------------------------------------------------

  /** Perceptual (squared) volume curve; master has a little headroom for the limiter. */
  private masterGain(): number {
    return this.vol.master * this.vol.master * 0.9;
  }

  private applyVolumes(tc = 0.08): void {
    const s = this.synth;
    if (!s) return;
    const now = s.now;
    const sfx = this.vol.sfx * this.vol.sfx;
    const mus = this.vol.music * this.vol.music * 1.8;
    glide(s.master.gain, this.masterGain(), now, tc);
    glide(s.sfxVol.gain, sfx, now, tc);
    glide(s.sfxSendGains[0].gain, sfx, now, tc);
    glide(s.musicVol.gain, mus, now, tc);
    glide(s.musicSendGains[0].gain, mus, now, tc);
  }

  private applyDuck(tc = 0.25): void {
    const s = this.synth;
    if (!s) return;
    const now = s.now;
    const sfx = this.ducked ? 0.32 : 1;
    const mus = this.ducked ? 0.5 : 1;
    glide(s.sfxDuck.gain, sfx, now, tc);
    glide(s.sfxSendGains[1].gain, sfx, now, tc);
    glide(s.musicDuck.gain, mus, now, tc);
    glide(s.musicSendGains[1].gain, mus, now, tc);
  }

  setVolumes(master: number, sfx: number, music: number): void {
    this.vol.master = clamp(master, 0, 1);
    this.vol.sfx = clamp(sfx, 0, 1);
    this.vol.music = clamp(music, 0, 1);
    this.applyVolumes();
  }

  setDucked(ducked: boolean): void {
    if (ducked === this.ducked) return;
    this.ducked = ducked;
    this.applyDuck();
  }

  // ---- music ----------------------------------------------------------------------------

  /**
   * 'victory' / 'defeat' right after matchOver are treated as "play the game-end score": the result
   * decided at matchOver (win / lose / draw / duel) picks the score, and since the matchOver stinger
   * already played, the score starts without its own intro gesture. Outside that window they play as-is.
   */
  setMusic(mode: MusicMode, biome?: BiomeId): void {
    if (biome) this.wantBiome = biome;
    const end = this.endMusic;
    const recentEnd = end !== null && performance.now() - end.at < END_MUSIC_WINDOW_MS;
    if ((mode === 'victory' || mode === 'defeat') && end && recentEnd) {
      this.wantMusic = end.mode;
      this.music?.set(end.mode, this.wantBiome, true);
      return;
    }
    if (mode !== 'victory' && mode !== 'defeat') this.endMusic = null;
    this.wantMusic = mode;
    this.music?.set(mode, this.wantBiome);
  }

  // ---- UI -------------------------------------------------------------------------------

  ui(sound: UiSound): void {
    if (!this.sfx || !this.synth) return;
    // Hover/tick can fire in bursts (sliders, sweeping the pointer over a list).
    if ((sound === 'hover' || sound === 'tick') && !this.gate(sound, sound === 'hover' ? 0.035 : 0.028)) return;
    this.sfx.ui(sound);
  }

  /** True if at least `interval` seconds passed since the last accepted call with this key. */
  private gate(key: string, interval: number): boolean {
    const now = this.synth ? this.synth.now : 0;
    const last = this.lastAt[key] ?? -1;
    if (now - last < interval) return false;
    this.lastAt[key] = now;
    return true;
  }

  /**
   * The game's result from the single human's point of view. Two humans (or a non-attract CPU-vs-CPU
   * game) have no single point of view: a decisive result is a neutral 'duel' fanfare. Equal scores
   * are always a 'draw'. Attract-mode demos get no stinger.
   */
  private outcome(winner: PlayerIndex | null, state: GameState): EndResult | null {
    if (state.config.attract) return null;
    if (winner === null) return 'draw';
    const players = state.config.players;
    const humans = (players[0].kind === 'human' ? 1 : 0) + (players[1].kind === 'human' ? 1 : 0);
    if (humans === 1) return players[winner].kind === 'human' ? 'win' : 'lose';
    return 'duel';
  }

  // ---- score chimes -----------------------------------------------------------------------

  /**
   * Gathers a damage instance into its scorer's pending chime. gift = the scorer did not cause it
   * (a self-hit or an unattributed fall feeding the rival). A different kind flushes the pending one.
   */
  private queueChing(scorer: PlayerIndex, points: number, gift: boolean, x: number, gatherMs = CHING_GATHER_MS): void {
    const p = this.chings[scorer];
    if (p && p.gift === gift) {
      p.points += points;
      return;
    }
    if (p) this.flushChing(scorer);
    const timer = setTimeout(() => this.flushChing(scorer), gatherMs);
    this.chings[scorer] = { points, gift, x, timer };
  }

  private flushChing(scorer: PlayerIndex): void {
    const p = this.chings[scorer];
    if (!p) return;
    clearTimeout(p.timer);
    this.chings[scorer] = null;
    if (!this.sfx || !this.synth) return;
    const now = this.synth.now;
    this.chingCombo[scorer] = now - this.chingAt[scorer] < CHING_COMBO_S ? this.chingCombo[scorer] + 1 : 0;
    this.chingAt[scorer] = now;
    this.sfx.scoreChing(p.x, p.points, p.gift, p.gift ? 0 : this.chingCombo[scorer]);
  }

  private clearChings(): void {
    for (const p of this.chings) if (p) clearTimeout(p.timer);
    this.chings = [null, null];
    this.chingAt = [-10, -10];
    this.chingCombo = [0, 0];
  }

  // ---- skill shots ----------------------------------------------------------------------

  /** Gathers one skillShot event (kinds is the shot's running list) into its player's pending fanfare. */
  private queueSkill(player: PlayerIndex, kinds: readonly SkillKind[], points: number, x: number): void {
    const sk = this.skill[player];
    sk.points += Math.max(0, points);
    sk.x = x;
    // Kinds may repeat (one slingshot entry per body): keep the largest count seen per kind.
    const counts = new Map<SkillKind, number>();
    for (const k of kinds) counts.set(k, (counts.get(k) ?? 0) + 1);
    for (const k of kinds) {
      const n = counts.get(k) ?? 0;
      if (n > (sk.kinds.get(k) ?? 0)) {
        sk.kinds.set(k, n);
        if (!sk.order.includes(k)) sk.order.push(k);
      }
    }
    if (sk.timer === null) sk.timer = setTimeout(() => this.flushSkill(player), SKILL_GATHER_MS);
  }

  /**
   * Voices a player's gathered skill events: the fanfare for any kinds not yet announced this shot (the
   * full arpeggio the first time, a short continuation for kinds a later fragment adds), then the deep
   * bonus cha-ching for the gathered points, landing on the fanfare's bloom.
   */
  private flushSkill(player: PlayerIndex): void {
    const sk = this.skill[player];
    if (sk.timer !== null) clearTimeout(sk.timer);
    sk.timer = null;
    const points = sk.points;
    sk.points = 0;
    const fresh: SkillKind[] = [];
    for (const k of sk.order) {
      const have = sk.kinds.get(k) ?? 0;
      for (let n = sk.announced.get(k) ?? 0; n < have; n++) fresh.push(k);
      sk.announced.set(k, have);
    }
    sk.order.length = 0;
    sk.kinds.clear();
    if (!this.sfx || !this.synth) return;
    let at = SKILL_DELAY;
    if (fresh.length > 0) {
      const from = sk.rung;
      const dur = this.sfx.skillChime(sk.x, fresh, from, SKILL_DELAY);
      sk.rung = from + (from === 0 ? 3 : 0) + fresh.length;
      at += Math.max(0, dur - 0.1);
    }
    if (points > 0 && (fresh.length > 0 || this.gate(player === 0 ? 'bonus0' : 'bonus1', 0.2))) this.sfx.bonusChing(sk.x, points, at);
  }

  private resetSkill(player: PlayerIndex): void {
    const sk = this.skill[player];
    if (sk.timer !== null) this.flushSkill(player);
    this.skill[player] = newSkillShot();
  }

  private clearSkills(): void {
    for (const sk of this.skill) if (sk.timer !== null) clearTimeout(sk.timer);
    this.skill = [newSkillShot(), newSkillShot()];
  }

  // ---- comet ---------------------------------------------------------------------------

  /** Tracks the comet in flight so its blast knows how much faster than its launch it struck. */
  private trackComet(state: GameState): void {
    const ps = state.projectiles;
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      if (p.weapon !== 'comet' || p.fragment) continue;
      const sp = Math.hypot(p.vx, p.vy);
      if (p.id !== this.cometId) {
        this.cometId = p.id;
        const given = p.data.launchSpeed;
        this.cometLaunch = typeof given === 'number' && given > 0 ? given : sp;
      }
      this.cometLast = sp;
      return;
    }
  }

  /**
   * A comet blast: its damage events follow synchronously in the same sim step, so the impact is voiced
   * one microtask later with the damage summed (the delay is far below a millisecond).
   */
  private queueComet(x: number, radius: number): void {
    const ratio = this.cometId >= 0 && this.cometLaunch > 1 ? this.cometLast / this.cometLaunch : Number.NaN;
    this.cometId = -1;
    if (this.cometPending) this.flushComet();
    this.cometPending = { x, radius, ratio, damage: 0 };
    queueMicrotask(() => this.flushComet());
  }

  private flushComet(): void {
    const c = this.cometPending;
    this.cometPending = null;
    if (!c || !this.sfx) return;
    const span = COMET_MAX_SCALE - COMET_MIN_SCALE;
    // Power: the speed scale when known; the damage dealt (base 30 x scale) can only raise it.
    const fromSpeed = Number.isNaN(c.ratio) ? 0.22 : (clamp(c.ratio, COMET_MIN_SCALE, COMET_MAX_SCALE) - COMET_MIN_SCALE) / span;
    const base = WEAPONS.comet.damage || 30;
    const fromDamage = c.damage > 0 ? clamp((c.damage / base - COMET_MIN_SCALE) / span, 0, 1) : 0;
    this.sfx.cometImpact(c.x, c.radius, Math.max(fromSpeed, fromDamage));
  }

  /** Seconds a meteor takes to fall `dist` px from its spawn at METEOR_SPEED under gravity `g`. */
  private meteorFall(dist: number, g: number): number {
    const d = Math.max(60, dist);
    const v = METEOR_SPEED;
    const t = g > 1 ? (Math.sqrt(v * v + 2 * g * d) - v) / g : d / v;
    return clamp(t, 0.3, 1.6);
  }

  // ---- game events ----------------------------------------------------------------------

  handleEvent(e: GameEvent, state: GameState): void {
    const sfx = this.sfx;
    const synth = this.synth;
    const loops = this.loops;
    if (!sfx || !synth || !loops) return;
    switch (e.type) {
      case 'matchStart':
        break;
      case 'roundStart':
        this.releaseHeld();
        loops.reset();
        this.clearChings();
        this.clearSkills();
        this.cometId = -1;
        this.cometPending = null;
        this.endMusic = null;
        this.eruptN = 0;
        if (!state.config.attract) sfx.roundStart();
        break;
      case 'tankLanded':
        sfx.landed(e.x, e.fallDistance, e.intro);
        break;
      case 'turnStart':
        this.aimAngle = Number.NaN;
        this.aimPower = Number.NaN;
        sfx.turnChime(e.player, state.config.players[e.player].kind === 'cpu');
        break;
      case 'turnSkip':
        sfx.turnSkip(state.tanks[e.player].x);
        break;
      case 'weaponSelect':
        if (this.gate('weapon', 0.06)) sfx.weaponSelect();
        break;
      case 'drive':
        sfx.drive(state.tanks[e.player].x, e.moving);
        break;
      case 'fire': {
        const def = WEAPONS[e.weapon];
        // A new shot: its skill fanfare starts from the bottom of the ladder again.
        this.resetSkill(e.player);
        if (e.weapon === 'comet') this.cometId = -1;
        // Instant utilities are voiced by their utility/shield events.
        if (!def.instant) sfx.fire(def.sound, e.weapon, e.x, e.power);
        break;
      }
      case 'lastShot':
        sfx.lastShot();
        break;
      case 'utility':
        sfx.utility(e.x);
        break;
      case 'split':
        if (e.weapon === 'hydra') {
          // The bomblets of one generation split almost together: one hiss per generation burst.
          const gen2 = e.count <= HYDRA_SUB_HEADS;
          if (!gen2 || this.gate('hydra2', 0.06)) sfx.hydraSplit(e.x, e.count, gen2);
        } else {
          sfx.split(e.x, e.count);
        }
        break;
      case 'bounce':
        sfx.bounce(e.weapon, e.x, e.speed);
        break;
      case 'drill':
        loops.drillFlag = e.phase === 'start';
        loops.drillX = e.x;
        break;
      case 'lockOn':
        sfx.lockOn(e.x);
        sfx.laserLock((e.x + state.tanks[e.target].x) / 2);
        break;
      case 'explosion':
        if (e.weapon === 'comet' && e.primary && e.kind !== 'none') this.queueComet(e.x, e.radius);
        else sfx.explosion(e.kind, e.x, e.radius, e.primary);
        break;
      case 'bodyImpact':
        // Fragment showers can feed a body several shells at once: keep it to a readable cadence.
        if (this.gate('body', 0.07)) sfx.bodyImpact(e.kind, e.x);
        break;
      case 'slingshot':
        // One whoosh at a time (the 'sling' group holds a single voice); back-to-back passes
        // (fragments, several bodies) within 0.3 s are folded into the one already sounding.
        if (this.gate('sling', 0.3)) sfx.slingshot(e.x, e.speed);
        break;
      case 'mound':
        sfx.mound(e.x, e.radius);
        break;
      case 'damage':
        if (this.cometPending && e.weapon === 'comet') this.cometPending.damage += e.amount + e.absorbed;
        if (e.absorbed > 0 && (!e.burn || this.gate(e.target === 0 ? 'shb0' : 'shb1', 0.3))) sfx.shieldHit(e.x, e.absorbed);
        if (e.amount <= 0) break; // fully absorbed: no points, no chime
        if (e.burn) {
          // A tank on fire crackles with every tick instead of clanking (the chime below sums the ticks).
          if (this.gate(e.target === 0 ? 'burn0' : 'burn1', 0.18)) sfx.burnTick(e.x);
        } else if (this.gate(e.target === 0 ? 'dmg0' : 'dmg1', 0.11)) {
          // Tesla/acid ticks can be rapid: keep the clank readable rather than a machine-gun.
          sfx.damage(e.x, e.amount, e.weapon === 'fall');
        }
        // The points: a cha-ching just behind the impact (rapid ticks are summed into one chime).
        this.queueChing(e.scorer, e.amount, e.by !== e.scorer, e.x, e.burn ? BURN_CHING_GATHER_MS : CHING_GATHER_MS);
        break;
      case 'skillShot':
        this.queueSkill(e.player, e.kinds, e.points, e.x);
        break;
      case 'nearMiss':
        if (this.gate('nearMiss', 0.6)) sfx.nearMiss(e.x);
        break;
      case 'shieldUp':
        sfx.shieldUp(state.tanks[e.target].x);
        break;
      case 'shieldBreak':
        sfx.shieldBreak(e.x);
        break;
      case 'lightning':
        if (e.target !== null || this.gate('arc', 0.06)) sfx.lightning(e.x2, e.target !== null);
        break;
      case 'singularity':
        this.voidVoice?.release(e.phase === 'open' ? 0.1 : 0.12);
        this.voidVoice = e.phase === 'open' ? sfx.voidHum(e.x, WEAPONS.singularity.params.duration ?? 1.6) : null;
        break;
      case 'beam':
        if (e.phase === 'mark') {
          sfx.beamMark(e.x, WEAPONS.sunbeam.params.chargeTime ?? 0.9);
        } else {
          this.beamVoice?.release(e.phase === 'fire' ? 0.1 : 0.6);
          this.beamVoice = e.phase === 'fire' ? sfx.beamRoar(e.x) : null;
        }
        break;
      case 'lava':
        if (e.phase === 'spawn') {
          if (this.gate('lavaS', 0.045)) sfx.lavaSpawn(e.x);
        } else if (this.gate('lavaC', 0.09)) sfx.lavaCool(e.x);
        break;
      case 'quake':
        sfx.quake(e.x, e.step);
        break;
      case 'acid':
        if (e.phase === 'splash') sfx.acidSplash(e.x);
        else if (e.phase === 'drip') { if (this.gate('acidDrip', 0.07)) sfx.acidDrip(e.x); }
        else sfx.acidDry(e.x);
        break;
      case 'meteor':
        if (e.phase === 'mark') {
          this.meteorMarkY = e.y;
          loops.meteorQuiet = METEOR_CHARGE + METEOR_SPAN + 2.5;
          sfx.meteorMark(e.x, METEOR_CHARGE, METEOR_SPAN);
        } else {
          const fall = this.meteorFall(this.meteorMarkY - e.y, state.gravity);
          loops.meteorQuiet = Math.max(loops.meteorQuiet, fall + 1);
          sfx.meteorSpawn(e.x, fall);
        }
        break;
      case 'chain': {
        // The fuse races on toward the rival: from the previous link, or (impact) toward the rival tank.
        const rival = state.tanks[state.activePlayer === 0 ? 1 : 0];
        const dir = e.step > 0 && e.x !== this.chainX ? Math.sign(e.x - this.chainX) : Math.sign(rival.x - e.x) || 1;
        this.chainX = e.x;
        sfx.chainLink(e.x, e.step, e.last, DOMINO_INTERVAL, dir);
        break;
      }
      case 'eruption':
        if (e.phase === 'rise') {
          this.eruptN = 0;
          sfx.eruptionRise(e.x);
        } else if (e.phase === 'burst') {
          if (this.gate('erupt', 0.05)) sfx.eruptionBurst(e.x, this.eruptN++);
        } else {
          sfx.eruptionEnd(e.x);
        }
        break;
      case 'sinkhole':
        if (e.phase === 'open') sfx.sinkholeOpen(e.x, e.radius || WEAPONS.sinkhole.radius, SINKHOLE_OPEN);
        else sfx.sinkholeEnd(e.x, e.radius || WEAPONS.sinkhole.radius);
        break;
      case 'wall':
        if (e.phase === 'rise') sfx.wallRise(e.x, e.height, WALL_RISE);
        else sfx.wallDone(e.x, e.height);
        break;
      case 'teleport':
        sfx.teleport(e.fromX, false);
        sfx.teleport(e.toX, true);
        break;
      case 'fizzle':
        sfx.fizzle(e.x);
        break;
      case 'crate':
        if (e.phase === 'spawn') sfx.crateSpawn(e.x);
        else if (e.phase === 'land') sfx.crateLand(e.x);
        else sfx.crateCollect(e.x);
        break;
      case 'dirtFall':
        loops.addDirt(e.x0, e.x1, e.amount);
        break;
      case 'outOfBounds':
        sfx.outOfBounds(e.x);
        break;
      case 'turnEnd':
        break;
      case 'matchOver': {
        // Any score still gathering lands before the result.
        this.flushChing(0);
        this.flushChing(1);
        if (this.skill[0].timer !== null) this.flushSkill(0);
        if (this.skill[1].timer !== null) this.flushSkill(1);
        this.releaseHeld();
        const o = this.outcome(e.winner, state);
        if (!o) break;
        sfx.stinger(o);
        // The result's own score follows the stinger (it carries the gesture, so no score intro).
        const mode = END_MUSIC[o];
        this.endMusic = { mode, at: performance.now() };
        this.wantMusic = mode;
        this.music?.set(mode, this.wantBiome, true, STINGER_LEN);
        break;
      }
      default: {
        // Compile-time exhaustiveness: a new GameEvent type must be handled (or listed) above.
        const unhandled: never = e;
        void unhandled;
      }
    }
  }

  private releaseHeld(): void {
    this.beamVoice?.release(0.2);
    this.voidVoice?.release(0.2);
    this.beamVoice = null;
    this.voidVoice = null;
  }

  // ---- per frame ------------------------------------------------------------------------

  update(dt: number, state: GameState, timeScale: number): void {
    const synth = this.synth;
    const loops = this.loops;
    if (!synth || !loops) return;
    const now = synth.now;
    this.lastUpdate = now;
    const frameDt = clamp(dt, 0, 0.1);

    // Slow motion (0 < scale < 1): lower the pitch of continuous and new sounds, close a lowpass
    // on the SFX bus. Hit-stop (scale 0) is too brief to bend pitch and is ignored.
    const slow = timeScale > 0 && timeScale < 0.98;
    const targetPitch = slow ? 0.55 + 0.45 * timeScale : 1;
    // dt may be 0 during hit-stop/pause: smooth with a minimum step so recovery still happens.
    const k = 1 - Math.exp(-Math.max(frameDt, 1 / 120) * (slow ? 6 : 3));
    this.pitch += (targetPitch - this.pitch) * k;
    if (Math.abs(this.pitch - 1) < 0.002) this.pitch = 1;
    synth.pitch = this.pitch;
    synth.stretch = 1 / this.pitch;
    const lp = slow ? 700 + 5000 * timeScale * timeScale : 20000;
    if (Math.abs(lp - this.lowpass) > 1) {
      this.lowpass = lp;
      glide(synth.sfxFilter.frequency, lp, now, slow ? 0.12 : 0.35);
    }

    loops.update(Math.max(frameDt, 1 / 120), state, this.pitch);
    this.trackComet(state);
    this.cpuAim(frameDt, state);
    // Held voices whose hazard is gone (e.g. the sim cleared it without an end event): release.
    if (this.beamVoice && !this.hasHazard(state, 'beam')) { this.beamVoice.release(0.5); this.beamVoice = null; }
    if (this.voidVoice && !this.hasHazard(state, 'singularity')) { this.voidVoice.release(0.15); this.voidVoice = null; }
  }

  private hasHazard(state: GameState, kind: string): boolean {
    for (const h of state.hazards) if (h.kind === kind) return true;
    return false;
  }

  /** Subtle ticks while the CPU sweeps its barrel/power (it "thinks" audibly as well as visibly). */
  private cpuAim(dt: number, state: GameState): void {
    this.aimCooldown -= dt;
    if (!state.cpuThinking || state.phase !== 'aiming') {
      this.aimAngle = Number.NaN;
      return;
    }
    const t = state.tanks[state.activePlayer];
    if (Number.isNaN(this.aimAngle)) {
      this.aimAngle = t.angle;
      this.aimPower = t.power;
      this.aimAccA = 0;
      this.aimAccP = 0;
      return;
    }
    this.aimAccA += Math.abs(t.angle - this.aimAngle);
    this.aimAccP += Math.abs(t.power - this.aimPower);
    this.aimAngle = t.angle;
    this.aimPower = t.power;
    if (this.aimCooldown > 0) return;
    if (this.aimAccA >= 3) {
      this.aimAccA = 0;
      this.aimCooldown = 0.05;
      this.sfx?.aimTick(t.angle, false);
    } else if (this.aimAccP >= 4) {
      this.aimAccP = 0;
      this.aimCooldown = 0.05;
      this.sfx?.aimTick(t.angle, true);
    }
  }

  /** Housekeeping every 250 ms, independent of the frame loop. */
  private tick = (): void => {
    const synth = this.synth;
    if (!synth || !this.sfx || !this.loops) return;
    synth.sweep();
    const now = synth.now;
    // The frame loop stopped calling update (menus without a match): let continuous loops fade out.
    if (now - this.lastUpdate > 0.3) {
      this.loops.update(0.25, null, 1);
      if (this.pitch !== 1 || this.lowpass !== 20000) {
        this.pitch = 1;
        synth.pitch = 1;
        synth.stretch = 1;
        this.lowpass = 20000;
        glide(synth.sfxFilter.frequency, 20000, now, 0.3);
      }
    }
  };

  // ---- debug ----------------------------------------------------------------------------

  /** Live diagnostics for the sandbox/QA (voice counts, peak output level). */
  debug(): AudioDebugInfo {
    const groups: Record<string, number> = {};
    for (const g of ['boom', 'small', 'ui', 'tick', 'metal', 'zap', 'chime', 'grain', 'sfx', 'held', 'score', 'sling', 'fall', 'erupt', 'music']) {
      const n = this.synth ? this.synth.count(g) : 0;
      if (n) groups[g] = n;
    }
    let peak = 0;
    if (this.analyser) {
      if (!this.peakBuf) this.peakBuf = new Float32Array(new ArrayBuffer(this.analyser.fftSize * 4));
      this.analyser.getFloatTimeDomainData(this.peakBuf);
      for (let i = 0; i < this.peakBuf.length; i++) peak = Math.max(peak, Math.abs(this.peakBuf[i]));
    }
    return {
      state: this.ctx ? this.ctx.state : 'none',
      voices: this.synth ? this.synth.count() : 0,
      groups,
      loops: this.loops ? this.loops.liveCount() : 0,
      loopNames: this.loops ? this.loops.liveNames() : [],
      music: this.music ? this.music.mode : 'off',
      peak,
    };
  }

  /** Stops everything and closes the context. */
  dispose(): void {
    if (this.housekeeping !== null) clearInterval(this.housekeeping);
    this.housekeeping = null;
    this.clearChings();
    this.clearSkills();
    this.cometPending = null;
    this.music?.stop();
    this.loops?.reset();
    void this.ctx?.close().catch(() => undefined);
    this.ctx = null;
    this.synth = null;
    this.sfx = null;
    this.music = null;
    this.loops = null;
  }
}
