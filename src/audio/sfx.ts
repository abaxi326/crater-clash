/**
 * One-shot sound recipes. Every recipe builds a small Voice graph from oscillators, noise buffers,
 * filters and envelopes, with per-instance random variation in pitch and timing so repeats never
 * sound identical. Data tables drive the weapon/explosion families.
 */
import { clamp } from '../core/math.ts';
import type { ExplosionKind, SoundProfile, WeaponId } from '../core/weapons.ts';
import type { UiSound } from '../contracts.ts';
import type { GravityBodyKind, SkillKind } from '../core/types.ts';
import { ahr, midiHz, perc, semi, sweep, vary, type NoiseKind, type Synth, type Voice } from './synth.ts';

/** Game-end result from the listener's point of view (duel = two humans or no single point of view). */
export type EndResult = 'win' | 'lose' | 'draw' | 'duel';

// -------------------------------------------------------------------------------------------
// Building blocks
// -------------------------------------------------------------------------------------------

/** Simple enveloped oscillator, optionally through a lowpass. */
function tone(v: Voice, type: OscillatorType, f: number, t: number, gain: number, attack: number, decay: number, lp = 0): OscillatorNode {
  const g = v.gain(0);
  const dest = lp > 0 ? v.filter('lowpass', lp, 0.7, g) : g;
  perc(g.gain, t, gain, attack, decay);
  return v.osc(type, f * v.p, t, attack + decay + 0.02, dest);
}

/** FM bell: sine carrier modulated by an inharmonic sine whose index decays (glassy, warm). */
function bell(v: Voice, f: number, t: number, gain: number, decay: number, ratio = 1.4, index = 1.6): void {
  f *= v.p;
  const g = v.gain(0);
  perc(g.gain, t, gain, 0.004, decay);
  const car = v.osc('sine', f, t, decay + 0.03, g);
  const mg = v.gain(0, null);
  mg.connect(car.frequency);
  mg.gain.setValueAtTime(f * index, t);
  mg.gain.exponentialRampToValueAtTime(f * 0.02, t + decay * 0.7);
  v.osc('sine', f * ratio, t, decay + 0.03, mg);
}

/** Enveloped noise through a filter with an exponential cutoff sweep. */
function noiseBurst(
  v: Voice, kind: NoiseKind, t: number, gain: number, attack: number, decay: number,
  type: BiquadFilterType, fFrom: number, fTo: number, q = 0.8, rate = 1,
): BiquadFilterNode {
  const g = v.gain(0);
  perc(g.gain, t, gain, attack, decay);
  const f = v.filter(type, fFrom, q, g);
  sweep(f.frequency, t, fFrom * v.p, fTo * v.p, attack + decay);
  v.noise(kind, t, attack + decay + 0.02, f, rate * v.p);
  return f;
}

/** Sine with an exponential pitch drop: kicks, thuds and sub-bass. */
function drop(v: Voice, t: number, gain: number, from: number, to: number, dur: number, attack = 0.003, type: OscillatorType = 'sine'): void {
  const g = v.gain(0);
  perc(g.gain, t, gain, attack, dur);
  const o = v.osc(type, from * v.p, t, attack + dur + 0.02, g);
  sweep(o.frequency, t, from * v.p, to * v.p, attack + dur * 0.8);
}

/** Pentatonic semitone ladder used by the score chime (points and combos climb it). */
const SCORE_LADDER = [0, 2, 4, 7, 9, 12, 14, 16, 19] as const;

/** Major-arpeggio ladder for the skill-shot fanfare: a three-note base then one rung per bonus kind. */
const SKILL_LADDER = [0, 4, 7, 12, 16, 19, 24, 28, 31] as const;

/** Inharmonic metallic partials (ting, clank). */
const METAL = [1, 2.76, 5.4, 8.93] as const;
function metal(v: Voice, f: number, t: number, gain: number, decay: number): void {
  for (let i = 0; i < METAL.length; i++) {
    tone(v, 'sine', f * METAL[i] * vary(1, 0.01), t, gain / (1 + i * 0.8), 0.001, decay / (1 + i * 0.6));
  }
}

// -------------------------------------------------------------------------------------------
// Explosion table
// -------------------------------------------------------------------------------------------

interface BoomSpec {
  /** Transient click level. */
  click: number;
  /** Main noise burst: level, duration (s at size 1), noise colour, lowpass sweep. */
  body: number; bodyDur: number; noise: NoiseKind; lpFrom: number; lpTo: number;
  /** Sub-bass sine drop. */
  sub: number; subFrom: number; subTo: number; subDur: number;
  /** Crackle tail (sparse impulses through a highpass). */
  crackle: number; crackleDur: number;
  /** Low brown-noise rumble tail. */
  rumble: number; rumbleDur: number;
  send: number;
}

const BOOMS: Record<Exclude<ExplosionKind, 'none'>, BoomSpec> = {
  standard: { click: 0.5, body: 0.9, bodyDur: 0.55, noise: 'pink', lpFrom: 5200, lpTo: 260, sub: 0.9, subFrom: 120, subTo: 38, subDur: 0.5, crackle: 0.25, crackleDur: 0.7, rumble: 0.35, rumbleDur: 0.9, send: 0.28 },
  heavy:    { click: 0.6, body: 1.0, bodyDur: 0.9, noise: 'brown', lpFrom: 4200, lpTo: 140, sub: 1.1, subFrom: 95, subTo: 26, subDur: 1.1, crackle: 0.3, crackleDur: 1.3, rumble: 0.7, rumbleDur: 2.2, send: 0.36 },
  small:    { click: 0.35, body: 0.55, bodyDur: 0.28, noise: 'pink', lpFrom: 6500, lpTo: 500, sub: 0.45, subFrom: 170, subTo: 60, subDur: 0.25, crackle: 0.12, crackleDur: 0.35, rumble: 0, rumbleDur: 0, send: 0.2 },
  electric: { click: 0.7, body: 0.5, bodyDur: 0.35, noise: 'white', lpFrom: 9000, lpTo: 900, sub: 0.6, subFrom: 140, subTo: 50, subDur: 0.35, crackle: 0.35, crackleDur: 0.6, rumble: 0, rumbleDur: 0, send: 0.35 },
  fire:     { click: 0.4, body: 0.85, bodyDur: 0.7, noise: 'pink', lpFrom: 3800, lpTo: 300, sub: 0.75, subFrom: 110, subTo: 40, subDur: 0.5, crackle: 0.45, crackleDur: 1.4, rumble: 0.3, rumbleDur: 0.9, send: 0.3 },
  void:     { click: 0.2, body: 0.6, bodyDur: 0.8, noise: 'brown', lpFrom: 2400, lpTo: 90, sub: 1.2, subFrom: 70, subTo: 22, subDur: 1.2, crackle: 0, crackleDur: 0, rumble: 0.6, rumbleDur: 1.6, send: 0.5 },
  beam:     { click: 0.3, body: 0.7, bodyDur: 0.6, noise: 'white', lpFrom: 7000, lpTo: 600, sub: 0.7, subFrom: 90, subTo: 35, subDur: 0.6, crackle: 0.3, crackleDur: 0.8, rumble: 0.4, rumbleDur: 1.2, send: 0.4 },
  dirt:     { click: 0.25, body: 0.6, bodyDur: 0.5, noise: 'brown', lpFrom: 1600, lpTo: 180, sub: 0.8, subFrom: 90, subTo: 35, subDur: 0.4, crackle: 0, crackleDur: 0, rumble: 0.5, rumbleDur: 1.0, send: 0.18 },
  firework: { click: 0.55, body: 0.5, bodyDur: 0.4, noise: 'pink', lpFrom: 8000, lpTo: 700, sub: 0.4, subFrom: 150, subTo: 60, subDur: 0.3, crackle: 0.5, crackleDur: 1.6, rumble: 0, rumbleDur: 0, send: 0.45 },
  // Acid Flask: a wet, soft splat (little sub, no rumble) whose tail is a long caustic fizz.
  acid:     { click: 0.3, body: 0.5, bodyDur: 0.3, noise: 'pink', lpFrom: 3400, lpTo: 520, sub: 0.4, subFrom: 160, subTo: 70, subDur: 0.22, crackle: 0.42, crackleDur: 1.3, rumble: 0, rumbleDur: 0, send: 0.26 },
  // Meteor Rain: a rock hitting at terminal speed. Hard crunch, dense brown body, a deep short thud.
  meteor:   { click: 0.75, body: 0.95, bodyDur: 0.5, noise: 'brown', lpFrom: 3800, lpTo: 170, sub: 1.1, subFrom: 108, subTo: 30, subDur: 0.6, crackle: 0.3, crackleDur: 0.8, rumble: 0.45, rumbleDur: 1.1, send: 0.3 },
};

// -------------------------------------------------------------------------------------------
// Fire table: per sound profile, a base recipe; weapons add optional character layers.
// -------------------------------------------------------------------------------------------

type FireLayer = (v: Voice, t: number, k: number) => void;

const FIRE: Record<SoundProfile, FireLayer> = {
  thump: (v, t, k) => {
    drop(v, t, 0.9 * k, 150, 48, 0.28);
    noiseBurst(v, 'brown', t, 0.7 * k, 0.004, 0.25, 'lowpass', 1400, 200);
    noiseBurst(v, 'rubble', t + 0.02, 0.4 * k, 0.01, 0.35, 'bandpass', 900, 300, 1.2);
  },
  boom: (v, t, k) => {
    noiseBurst(v, 'white', t, 0.45 * k, 0.001, 0.035, 'highpass', 2500, 1500);
    noiseBurst(v, 'pink', t, 0.85 * k, 0.003, 0.42, 'lowpass', 4200, 240, 0.9);
    drop(v, t, 0.8 * k, 165, 46, 0.3);
    noiseBurst(v, 'brown', t + 0.05, 0.35 * k, 0.04, 0.6, 'lowpass', 700, 120);
  },
  heavy: (v, t, k) => {
    noiseBurst(v, 'white', t, 0.5 * k, 0.001, 0.05, 'highpass', 2000, 1200);
    noiseBurst(v, 'brown', t, 1.0 * k, 0.004, 0.75, 'lowpass', 3000, 120, 1.1);
    drop(v, t, 1.0 * k, 120, 30, 0.6);
    metal(v, vary(96, 0.05), t + 0.01, 0.12 * k, 0.9);
    noiseBurst(v, 'pink', t + 0.08, 0.3 * k, 0.1, 1.0, 'lowpass', 900, 100);
  },
  pop: (v, t, k) => {
    drop(v, t, 0.7 * k, vary(620, 0.08), 140, 0.14);
    noiseBurst(v, 'pink', t, 0.5 * k, 0.002, 0.18, 'bandpass', 2600, 700, 1.1);
    noiseBurst(v, 'brown', t + 0.02, 0.25 * k, 0.01, 0.3, 'lowpass', 800, 150);
  },
  zap: (v, t, k) => {
    const g = v.gain(0);
    perc(g.gain, t, 0.35 * k, 0.003, 0.32);
    const bp = v.filter('bandpass', 1800, 3, g);
    const o = v.osc('sawtooth', 1600 * v.p, t, 0.36, bp);
    sweep(o.frequency, t, 1900 * v.p, 140 * v.p, 0.3);
    sweep(bp.frequency, t, 4200 * v.p, 600 * v.p, 0.3);
    v.lfo(vary(55, 0.2), 300, o.frequency, t, 0.36, 'square');
    drop(v, t, 0.5 * k, 220, 60, 0.2);
    noiseBurst(v, 'crackle', t, 0.5 * k, 0.002, 0.3, 'highpass', 3000, 2000);
  },
  whoosh: (v, t, k) => {
    noiseBurst(v, 'pink', t, 0.7 * k, 0.06, 0.55, 'bandpass', 600, 3600, 2.2);
    drop(v, t, 0.6 * k, 90, 40, 0.5, 0.02);
    tone(v, 'sine', 220, t, 0.18 * k, 0.05, 0.5);
  },
  chime: (v, t, k) => {
    drop(v, t, 0.45 * k, 420, 120, 0.12);
    noiseBurst(v, 'pink', t, 0.3 * k, 0.002, 0.15, 'bandpass', 2400, 900, 1);
    bell(v, vary(1318, 0.02), t + 0.03, 0.18 * k, 0.9, 2.0, 1.2);
    bell(v, vary(1976, 0.02), t + 0.09, 0.11 * k, 0.8, 2.0, 1.0);
  },
  drill: (v, t, k) => {
    FIRE.boom(v, t, k * 0.75);
    const g = v.gain(0);
    ahr(g.gain, t + 0.05, 0.2 * k, 0.15, 0.2, 0.3);
    const o = v.osc('sawtooth', 70 * v.p, t + 0.05, 0.7, v.filter('lowpass', 1400, 2, g));
    sweep(o.frequency, t + 0.05, 70 * v.p, 260 * v.p, 0.5);
  },
  // A light lob: a soft compressed-air "thup" and a breathy hiss trailing the throw.
  hiss: (v, t, k) => {
    drop(v, t, 0.55 * k, vary(320, 0.06), 110, 0.16);
    noiseBurst(v, 'pink', t, 0.35 * k, 0.002, 0.08, 'bandpass', 1800, 900, 1.4);
    noiseBurst(v, 'white', t + 0.02, 0.32 * k, 0.03, 0.5, 'bandpass', 2800, 6400, 1.6);
  },
  // A deep mortar: a low chesty thump with a slow, dark rumble rolling off it.
  rumble: (v, t, k) => {
    noiseBurst(v, 'white', t, 0.3 * k, 0.001, 0.03, 'highpass', 1800, 1100);
    drop(v, t, 0.95 * k, 98, 32, 0.48);
    noiseBurst(v, 'brown', t, 0.85 * k, 0.005, 0.55, 'lowpass', 1300, 110, 1.2);
    noiseBurst(v, 'brown', t + 0.08, 0.4 * k, 0.12, 0.9, 'lowpass', 380, 60, 0.8);
  },
};

/** Light, fast rounds that get a tracer whizz at high power. */
const TRACER: ReadonlySet<WeaponId> = new Set<WeaponId>(['ember', 'trident', 'skipper', 'ricochet', 'seeker', 'domino', 'hydra', 'fireworks', 'acid']);

/** Extra character per weapon, layered over the profile recipe. */
const FIRE_EXTRA: Partial<Record<WeaponId, FireLayer>> = {
  seeker: (v, t, k) => noiseBurst(v, 'white', t + 0.02, 0.32 * k, 0.05, 0.75, 'bandpass', 1500, 4500, 1.5),
  magma: (v, t, k) => {
    const o = tone(v, 'sine', 260, t + 0.04, 0.22 * k, 0.01, 0.3);
    v.lfo(32, 90, o.frequency, t + 0.04, 0.32);
    sweep(o.frequency, t + 0.04, 260 * v.p, 120 * v.p, 0.3);
  },
  trident: (v, t, k) => { for (let i = 0; i < 3; i++) bell(v, midiHz(86 + i * 4), t + 0.03 + i * 0.03, 0.05 * k, 0.4, 3.5, 0.8); },
  starfall: (v, t, k) => { for (let i = 0; i < 4; i++) bell(v, midiHz(88 + i * 3) * vary(1, 0.01), t + 0.04 + i * 0.045, 0.045 * k, 0.5, 2.0, 0.6); },
  fireworks: (v, t, k) => noiseBurst(v, 'crackle', t + 0.05, 0.4 * k, 0.1, 0.6, 'highpass', 3000, 5000, 0.7),
  tesla: (v, t, k) => noiseBurst(v, 'crackle', t, 0.45 * k, 0.01, 0.5, 'bandpass', 4000, 2500, 1.4),
  singularity: (v, t, k) => drop(v, t, 0.7 * k, 60, 28, 0.9, 0.05),
  blink: (v, t, k) => { for (let i = 0; i < 5; i++) tone(v, 'sine', midiHz(84 + i * 2), t + i * 0.035, 0.05 * k, 0.005, 0.25); },
  skipper: (v, t, k) => tone(v, 'triangle', vary(880, 0.04), t, 0.12 * k, 0.002, 0.1),
  ricochet: (v, t, k) => metal(v, vary(1400, 0.04), t + 0.01, 0.06 * k, 0.4),
  earthmaker: (v, t, k) => noiseBurst(v, 'brown', t + 0.05, 0.35 * k, 0.05, 0.4, 'lowpass', 500, 160),
  thunderhead: (v, t, k) => {
    noiseBurst(v, 'brown', t + 0.15, 0.4 * k, 0.2, 1.4, 'lowpass', 400, 60);
    // The barrel's recoil: a deep second kick and a heavy breech clank.
    drop(v, t + 0.05, 0.55 * k, 62, 24, 0.8, 0.01);
    metal(v, vary(70, 0.05), t + 0.03, 0.1 * k, 1.2);
  },
  // A spent casing ringing off the hull: the plain shell's signature.
  ember: (v, t, k) => metal(v, vary(2300, 0.05), t + 0.16 + Math.random() * 0.04, 0.035 * k, 0.28),
  // A seismic charge: the launch drags a low grinding growl behind it.
  faultline: (v, t, k) => {
    const g = v.gain(0);
    ahr(g.gain, t + 0.04, 0.16 * k, 0.08, 0.2, 0.5);
    const o = v.osc('sawtooth', 48 * v.p, t + 0.04, 0.85, v.filter('lowpass', 320, 3, g));
    v.lfo(13, 9, o.frequency, t + 0.04, 0.85, 'square');
  },
  // Meteor Rain: the beacon's launch chirp (two rising pings over a faint ember crackle).
  meteor: (v, t, k) => {
    for (let i = 0; i < 2; i++) {
      const o = tone(v, 'sine', 1180, t + 0.05 + i * 0.09, 0.09 * k, 0.003, 0.08);
      sweep(o.frequency, t + 0.05 + i * 0.09, 1180 * v.p, 1900 * v.p, 0.07);
    }
    noiseBurst(v, 'crackle', t + 0.04, 0.22 * k, 0.03, 0.4, 'highpass', 3200, 2400, 0.7);
  },
  // Domino: a hollow tile clack-clack and the fuse catching.
  domino: (v, t, k) => {
    for (let i = 0; i < 2; i++) noiseBurst(v, 'pink', t + 0.03 + i * 0.055, 0.32 * k, 0.001, 0.045, 'bandpass', 1900 + i * 450, 1700, 5);
    noiseBurst(v, 'crackle', t + 0.1, 0.3 * k, 0.02, 0.35, 'bandpass', 4200, 6500, 1.2);
  },
  // Hydra: a serpent's hiss (fast-fluttering band) over a low gulp.
  hydra: (v, t, k) => {
    const g = v.gain(0);
    ahr(g.gain, t + 0.02, 0.32 * k, 0.04, 0.12, 0.3);
    const flutter = v.gain(0.6, g);
    v.lfo(vary(24, 0.1), 0.4, flutter.gain, t + 0.02, 0.5);
    const bp = v.filter('bandpass', 2600, 3.2, flutter);
    sweep(bp.frequency, t + 0.02, 2200 * v.p, 4800 * v.p, 0.45);
    v.noise('white', t + 0.02, 0.5, bp);
    drop(v, t + 0.01, 0.3 * k, 210, 85, 0.16);
  },
  // Acid Flask: liquid sloshing in glass and a bright glassy clink.
  acid: (v, t, k) => {
    const o = tone(v, 'sine', vary(520, 0.06), t + 0.03, 0.12 * k, 0.02, 0.35);
    v.lfo(vary(9, 0.15), 140, o.frequency, t + 0.03, 0.4);
    bell(v, vary(2350, 0.03), t + 0.02, 0.07 * k, 0.4, 2.76, 0.7);
    noiseBurst(v, 'pink', t + 0.04, 0.18 * k, 0.04, 0.3, 'bandpass', 900, 1800, 3);
  },
  // Rampart: a stone block heaved out with a scrape.
  rampart: (v, t, k) => {
    noiseBurst(v, 'rubble', t + 0.02, 0.5 * k, 0.03, 0.3, 'bandpass', 1300, 700, 1.4, 0.8);
    drop(v, t, 0.5 * k, 140, 70, 0.14);
  },
  // Caldera: a fiery whoosh and the crackle of a burning rock.
  caldera: (v, t, k) => {
    noiseBurst(v, 'pink', t + 0.03, 0.4 * k, 0.06, 0.55, 'bandpass', 500, 2400, 1.8);
    noiseBurst(v, 'crackle', t + 0.05, 0.38 * k, 0.05, 0.8, 'highpass', 2600, 1800, 0.7, 0.85);
  },
  // Sinkhole: a dull, dense thunk with a subsonic push and an earthy rattle.
  sinkhole: (v, t, k) => {
    drop(v, t + 0.01, 0.6 * k, 58, 24, 0.7, 0.02);
    noiseBurst(v, 'rubble', t + 0.05, 0.35 * k, 0.04, 0.5, 'lowpass', 900, 250, 0.8, 0.6);
  },
  // Icy shimmer: a frosty hiss swept upward, a detuned glassy dyad with a fast glitter tremolo and
  // a scatter of tiny ice-crystal pings, as if the nucleus sheds frost as it leaves the barrel.
  comet: (v, t, k) => {
    noiseBurst(v, 'white', t + 0.01, 0.3 * k, 0.04, 0.6, 'highpass', 2600, 7800, 1.1);
    const g = v.gain(0);
    ahr(g.gain, t + 0.02, 0.07 * k, 0.05, 0.12, 0.75);
    const trem = v.gain(0.7, g);
    v.lfo(vary(17, 0.15), 0.3, trem.gain, t + 0.02, 1.0);
    for (const [n, det] of [[93, -7], [93, 7], [100, 0]] as const) {
      const o = v.osc('sine', midiHz(n) * v.p, t + 0.02, 1.0, trem);
      o.detune.value = det;
      sweep(o.frequency, t + 0.02, midiHz(n - 5) * v.p, midiHz(n) * v.p, 0.18);
    }
    for (let i = 0; i < 6; i++) {
      bell(v, midiHz(96 + ((Math.random() * 10) | 0)), t + 0.05 + i * 0.05 + Math.random() * 0.03, 0.03 * k, 0.22, 3.1, 0.5);
    }
  },
};

// -------------------------------------------------------------------------------------------
// Sfx: the public recipe set used by AudioEngine
// -------------------------------------------------------------------------------------------

export class Sfx {
  private readonly s: Synth;
  /** Recent explosion start times, for stacking compensation. */
  private boomTimes = new Float64Array(16).fill(-10);
  private boomHead = 0;

  constructor(synth: Synth) {
    this.s = synth;
  }

  /** Gain compensation when several blasts land within ~180 ms (starlets, fragments, eruptions). */
  private stackGain(): number {
    const now = this.s.now;
    let n = 0;
    for (let i = 0; i < this.boomTimes.length; i++) if (now - this.boomTimes[i] < 0.18) n++;
    this.boomTimes[this.boomHead] = now;
    this.boomHead = (this.boomHead + 1) % this.boomTimes.length;
    return 1 / Math.sqrt(1 + n * 0.7);
  }

  // ---- weapons ------------------------------------------------------------------------

  fire(profile: SoundProfile, weapon: WeaponId, x: number, power: number): void {
    const k = 0.55 + 0.45 * clamp(power / 100, 0, 1);
    const v = this.s.voice({ group: 'boom', x, gain: vary(0.8, 0.06), send: 0.22 });
    const t = v.t + Math.random() * 0.006;
    FIRE[profile](v, t, k);
    FIRE_EXTRA[weapon]?.(v, t, k);
    // Fast light rounds leave the barrel with a tracer whizz that sharpens with power.
    const whizz = TRACER.has(weapon) ? clamp((power - 55) / 40, 0, 1) : 0;
    if (whizz > 0) this.tracer(v, t + 0.025, whizz);
  }

  /** Tracer whizz: a thin doppler whistle and an air-tear band racing away; at full power a supersonic snap. */
  private tracer(v: Voice, t: number, w: number): void {
    const d = (0.32 - 0.1 * w) * v.s;
    const o = tone(v, 'sine', 3400, t, 0.05 * w, 0.004, d);
    sweep(o.frequency, t, vary(3600, 0.05) * v.p, 900 * v.p, d);
    noiseBurst(v, 'white', t, 0.26 * w, 0.006, d, 'bandpass', 7200, 1500, 2.4);
    if (w > 0.7) noiseBurst(v, 'white', t, 0.3 * (w - 0.7) / 0.3, 0.0005, 0.018, 'highpass', 5200, 3800);
  }

  explosion(kind: ExplosionKind, x: number, radius: number, primary: boolean): void {
    if (kind === 'none') return;
    const spec = BOOMS[kind];
    const size = clamp(radius / 42, 0.4, 2.4);
    const small = !primary || kind === 'small';
    const lvl = (primary ? 1.45 : 0.75) * this.stackGain() * clamp(0.6 + size * 0.4, 0.6, 1.4) * (kind === 'firework' ? 1.4 : 1);
    const v = this.s.voice({ group: small ? 'small' : 'boom', x, gain: lvl * vary(0.85, 0.08), send: spec.send });
    const t = v.t + Math.random() * 0.01;
    const st = Math.sqrt(size) * v.s;              // time scaling
    // Pitch scaling: bigger = deeper (heavy blasts drop a little further per size step).
    const pf = Math.pow(size, kind === 'heavy' ? -0.42 : -0.3) * vary(1, 0.07);
    const lf = Math.pow(size, -0.4) * vary(1, 0.1);

    if (spec.click > 0) noiseBurst(v, 'white', t, spec.click, 0.0008, 0.03, 'highpass', 1800, 900);
    const bf = noiseBurst(v, spec.noise, t, spec.body, 0.004, spec.bodyDur * st, 'lowpass', spec.lpFrom * lf, spec.lpTo * lf, 1.0);
    bf.Q.value = 1.4; // slight resonance gives the sweep its "whump"
    drop(v, t, spec.sub, spec.subFrom * pf, spec.subTo * pf, spec.subDur * st, 0.004);
    if (spec.crackle > 0) noiseBurst(v, 'crackle', t + 0.06 * st, spec.crackle, 0.08 * st, spec.crackleDur * st, 'highpass', 2200, 1200, 0.7, vary(1, 0.2));
    if (spec.rumble > 0) noiseBurst(v, 'brown', t + 0.03, spec.rumble, 0.12 * st, spec.rumbleDur * st, 'lowpass', 420 * lf, 70, 0.7);

    switch (kind) {
      case 'heavy':
        // Second stage: a delayed, deeper body hit + debris.
        drop(v, t + 0.11 * st, 0.8, 70 * pf, 24, 0.9 * st, 0.01);
        noiseBurst(v, 'rubble', t + 0.15 * st, 0.6, 0.05, 1.4 * st, 'lowpass', 1600, 300, 0.8, 0.7);
        break;
      case 'electric':
        for (let i = 0; i < 4; i++) this.zapLayer(v, t + i * vary(0.05, 0.4), 0.22 / (1 + i * 0.4));
        break;
      case 'void':
        // Inward suck rising into a deep implosion.
        noiseBurst(v, 'pink', t, 0.45, 0.22 * v.s, 0.03, 'bandpass', 200, 3500, 2.5);
        drop(v, t + 0.2 * v.s, 1.0, 55 * pf, 18, 1.4 * st, 0.02);
        tone(v, 'sine', 110 * pf, t + 0.2, 0.25, 0.01, 1.4 * st);
        break;
      case 'beam':
        noiseBurst(v, 'white', t, 0.4, 0.01, 0.8 * st, 'bandpass', 3000, 1200, 2);
        break;
      case 'firework':
        for (let i = 0; i < 6; i++) {
          noiseBurst(v, 'white', t + 0.25 + Math.random() * 0.9, 0.18, 0.001, 0.05, 'highpass', 4000, 3000);
        }
        bell(v, midiHz(84 + ((Math.random() * 12) | 0)), t + 0.05, 0.06, 0.6, 2.0, 0.8);
        break;
      case 'dirt':
        noiseBurst(v, 'rubble', t + 0.05, 0.8, 0.05, 1.1, 'lowpass', 1200, 200, 0.8, 0.8);
        break;
      case 'acid':
        this.acidLayer(v, t);
        break;
      case 'meteor':
        // Stone on stone: a hard crack, shattered rock skittering out, and the fire it carried in.
        noiseBurst(v, 'white', t, 0.5, 0.0005, 0.02, 'bandpass', 2600, 1800, 1.4);
        noiseBurst(v, 'rubble', t + 0.02, 0.8, 0.01, 0.9 * st, 'bandpass', 1700 * lf, 500, 0.9, 1.25);
        noiseBurst(v, 'pink', t + 0.03, 0.3, 0.04, 0.5 * st, 'bandpass', 600, 2400, 1.6);
        for (let i = 0; i < 4; i++) noiseBurst(v, 'white', t + 0.18 + Math.random() * 0.6, 0.08, 0.001, 0.03, 'bandpass', vary(2200, 0.3), 1300, 2);
        break;
      default:
        noiseBurst(v, 'rubble', t + 0.08 * st, 0.35 * size, 0.05, 0.6 * st, 'lowpass', 1800, 300, 0.7);
    }
    // Big blasts roll on: a deep long sub, rolling thunder and a late echo off the terrain.
    const big = primary ? clamp((size - 1.2) / 0.9, 0, 1) : 0;
    // (Dirt blasts move earth without a detonation: Earthmaker and the Sinkhole voice their own rumble.)
    if (big > 0 && kind !== 'firework' && kind !== 'electric' && kind !== 'acid' && kind !== 'dirt') this.bigTail(v, t, big, pf);
  }

  /** Rolling tail for big blasts (big 0..1 above size 1.2): length, depth and echo all grow with it. */
  private bigTail(v: Voice, t: number, big: number, pf: number): void {
    const len = (1.4 + 1.6 * big) * v.s;
    drop(v, t + 0.04, 0.55 + 0.35 * big, 52 * pf, 19, len, 0.03);
    const g = v.gain(0);
    ahr(g.gain, t + 0.12, 0.42 + 0.3 * big, 0.25 * v.s, 0.25 * v.s, len);
    const roll = v.gain(0.65, g);
    v.lfo(vary(3.1, 0.2), 0.35, roll.gain, t + 0.12, len + 0.6);
    const lp = v.filter('lowpass', 320, 0.9, roll);
    sweep(lp.frequency, t + 0.12, 360 * pf, 70, len + 0.4);
    v.noise('brown', t + 0.12, len + 0.6, lp);
    // Echo: a softer, darker copy of the hit coming back off the hills.
    const e = t + (0.32 + 0.12 * big) * v.s;
    noiseBurst(v, 'brown', e, 0.32 * big, 0.02, 0.6 * v.s, 'lowpass', 900 * pf, 120, 1.1);
    drop(v, e, 0.3 * big, 75 * pf, 30, 0.5 * v.s, 0.01);
  }

  /** The flask shattering into acid: glass shards, a wet slap and the first caustic bubbles. */
  private acidLayer(v: Voice, t: number): void {
    noiseBurst(v, 'white', t, 0.4, 0.0006, 0.12, 'highpass', 6500, 3500, 0.8);
    for (let i = 0; i < 7; i++) {
      const at = t + Math.pow(Math.random(), 1.5) * 0.25;
      const f = vary(3200 + 2600 * Math.random(), 0.05);
      tone(v, 'sine', f, at, 0.05 / (1 + i * 0.15), 0.0008, vary(0.08, 0.4));
      tone(v, 'sine', f * 2.43, at, 0.02, 0.0008, vary(0.05, 0.4));
    }
    noiseBurst(v, 'pink', t + 0.01, 0.45, 0.005, 0.22, 'bandpass', 1400, 380, 1.6);
    this.bubbles(v, t + 0.12, 6, 0.06, 0.9);
  }

  /** n caustic bubble blips (sine "bloop" rising) scattered over `span` s. */
  private bubbles(v: Voice, t: number, n: number, gain: number, span: number): void {
    for (let i = 0; i < n; i++) {
      const at = t + Math.random() * span * v.s;
      const f = vary(420, 0.35);
      const o = tone(v, 'sine', f, at, gain * vary(1, 0.3), 0.004, vary(0.05, 0.3));
      sweep(o.frequency, at, f * v.p, f * 2.2 * v.p, 0.05);
    }
  }

  /**
   * Comet impact: a crystalline boom whose weight follows `power` (0 = a slow 0.6x hit, 1 = a 2.4x
   * supercharged one). A frozen crack, a pink-noise body over a sub drop that deepens with power, a
   * shatter of glassy ice shards, a ringing ice-bell cluster and a steam hiss. Supercharged hits add a
   * bright upward flash and a second, deeper sub so a well-planned slingshot is felt as well as heard.
   */
  cometImpact(x: number, radius: number, power: number): void {
    const k = clamp(power, 0, 1);
    const size = clamp(radius / 42, 0.5, 2.2) * (0.85 + 0.35 * k);
    const v = this.s.voice({ group: 'boom', x, gain: (1.0 + 0.55 * k) * this.stackGain() * vary(1, 0.05), send: 0.34 + 0.16 * k });
    const t = v.t + Math.random() * 0.006;
    const st = Math.sqrt(size) * v.s;
    const pf = Math.pow(size, -0.3) * vary(1, 0.05);
    // Frozen crack: a hard bright transient and a crackle burst.
    noiseBurst(v, 'white', t, 0.55, 0.0006, 0.025, 'highpass', 3200, 2000);
    noiseBurst(v, 'crackle', t, 0.4 + 0.2 * k, 0.002, 0.22 * st, 'highpass', 5200, 3000, 0.9, 1.3);
    // Body: a lighter boom than the standard shell (ice, not powder), deeper and longer with power.
    const bf = noiseBurst(v, 'pink', t, 0.7, 0.004, 0.42 * st, 'lowpass', 6200 * pf, 320 * pf, 1.0);
    bf.Q.value = 1.3;
    drop(v, t, 0.7 + 0.35 * k, (125 - 30 * k) * pf, (40 - 10 * k) * pf, (0.4 + 0.35 * k) * st, 0.004);
    // Shatter: glassy shards skittering out (inharmonic, high, slightly falling), more with power.
    const shards = 5 + Math.round(9 * k);
    for (let i = 0; i < shards; i++) {
      const at = t + 0.015 + Math.pow(Math.random(), 1.6) * (0.35 + 0.35 * k) * v.s;
      const f = vary(2600 + 2400 * Math.random(), 0.05);
      const g = 0.06 / (1 + i * 0.12);
      tone(v, 'sine', f, at, g, 0.0008, vary(0.09, 0.4));
      tone(v, 'sine', f * 2.76, at, g * 0.45, 0.0008, vary(0.05, 0.4));
    }
    // Ice bells: a cool cluster (suspended, glassy) that rings longer on harder hits.
    const ring = (0.6 + 0.9 * k) * v.s;
    const root = 84 + Math.round(3 * (1 - k));
    for (const [n, gn, d] of [[0, 0.075, 1], [5, 0.055, 0.85], [10, 0.045, 0.7], [17, 0.03, 0.55]] as const) {
      bell(v, midiHz(root + n) * vary(1, 0.004), t + 0.02 + n * 0.002, gn * (0.8 + 0.5 * k), ring * d, 3.01, 0.7);
    }
    // Steam: a hiss of vaporised ice drifting off.
    noiseBurst(v, 'white', t + 0.05, 0.12 + 0.08 * k, 0.08, (0.8 + 0.8 * k) * v.s, 'bandpass', 7000, 3500, 0.7);
    if (k > 0.45) {
      const e = (k - 0.45) / 0.55;
      // Supercharged: a cyan "flash" sweeping up and a deeper second-stage sub.
      noiseBurst(v, 'white', t + 0.01, 0.22 * e, 0.03, 0.4, 'bandpass', 1800, 9000, 2.2);
      drop(v, t + 0.07 * st, 0.6 * e, 62 * pf, 22, 1.0 * st, 0.01);
      noiseBurst(v, 'brown', t + 0.04, 0.35 * e, 0.08, 1.2 * st, 'lowpass', 380, 60, 0.8);
    }
  }

  private zapLayer(v: Voice, t: number, gain: number): void {
    const g = v.gain(0);
    perc(g.gain, t, gain, 0.002, vary(0.09, 0.3));
    const o = v.osc('sawtooth', vary(900, 0.4) * v.p, t, 0.14, v.filter('bandpass', vary(2400, 0.3), 2.5, g));
    sweep(o.frequency, t, vary(1400, 0.3) * v.p, vary(300, 0.3) * v.p, 0.1);
  }

  split(x: number, count: number): void {
    const v = this.s.voice({ group: 'small', x, gain: 0.7, send: 0.35 });
    const t = v.t;
    drop(v, t, 0.5, 700, 180, 0.12);
    noiseBurst(v, 'pink', t, 0.4, 0.002, 0.15, 'bandpass', 3500, 1200, 1.2);
    const n = Math.min(count, 6);
    for (let i = 0; i < n; i++) bell(v, midiHz(81 + i * 3 + ((Math.random() * 2) | 0)), t + 0.02 + i * 0.03, 0.06, 0.45, 2.0, 0.9);
  }

  bounce(weapon: WeaponId, x: number, speed: number): void {
    const k = clamp(speed / 500, 0.3, 1);
    const v = this.s.voice({ group: 'metal', x, gain: 0.75 * k, send: 0.3 });
    const t = v.t;
    if (weapon === 'ricochet') {
      metal(v, vary(1250, 0.12), t, 0.28, 0.6);
      noiseBurst(v, 'white', t, 0.3, 0.001, 0.025, 'highpass', 5000, 4000);
      const o = tone(v, 'sine', 2600, t, 0.08, 0.001, 0.25);
      sweep(o.frequency, t, 2600 * v.p, 3400 * v.p, 0.2); // the "pyew"
    } else {
      drop(v, t, 0.6, vary(260, 0.1), 90, 0.12);
      noiseBurst(v, 'pink', t, 0.35, 0.002, 0.12, 'bandpass', 1400, 500, 1);
      tone(v, 'triangle', vary(990, 0.05), t, 0.08, 0.001, 0.12);
    }
  }

  lockOn(x: number): void {
    const v = this.s.voice({ group: 'chime', x, gain: 1.0, send: 0.12 });
    for (let i = 0; i < 3; i++) {
      const t = v.t + i * 0.085;
      tone(v, 'square', i < 2 ? 1568 : 2093, t, 0.12, 0.002, i < 2 ? 0.05 : 0.14, 4000);
    }
  }

  lightning(x: number, strike: boolean): void {
    const v = this.s.voice({ group: 'zap', x, gain: strike ? 0.85 : 0.45, send: 0.35 });
    const t = v.t;
    noiseBurst(v, 'white', t, 0.8, 0.0005, 0.06, 'highpass', 3000, 1200, 0.6);
    for (let i = 0; i < 3; i++) this.zapLayer(v, t + i * 0.025, 0.3);
    noiseBurst(v, 'crackle', t, 0.5, 0.003, 0.3, 'bandpass', 5000, 2000, 1);
    if (strike) noiseBurst(v, 'brown', t + 0.03, 0.6, 0.02, 0.7, 'lowpass', 600, 80);
  }

  // ---- world ------------------------------------------------------------------------

  /** Landing thud; intro drops get a heavier suspension clank. */
  landed(x: number, fall: number, intro: boolean): void {
    const k = clamp(fall / 220, 0.25, 1) * (intro ? 1 : 0.85);
    const v = this.s.voice({ group: 'sfx', x, gain: 0.85 * k, send: 0.15 });
    const t = v.t;
    drop(v, t, 0.9, vary(110, 0.08), 38, 0.3);
    noiseBurst(v, 'brown', t, 0.7, 0.003, 0.3, 'lowpass', 900, 120);
    noiseBurst(v, 'rubble', t + 0.02, 0.5, 0.01, 0.5, 'lowpass', 1500, 300, 0.8);
    metal(v, vary(180, 0.06), t + 0.01, 0.07, 0.35);
    // Spring rattle: two quick soft clicks.
    for (let i = 1; i <= 2; i++) noiseBurst(v, 'pink', t + 0.07 * i + Math.random() * 0.02, 0.18 / i, 0.001, 0.04, 'bandpass', 2400, 1800, 2);
  }

  damage(x: number, amount: number, fall: boolean): void {
    const k = clamp(0.4 + amount / 40, 0.4, 1.2);
    const v = this.s.voice({ group: 'metal', x, gain: 0.7 * k, send: 0.2 });
    const t = v.t + 0.01;
    // Armour clank: inharmonic plate ring + body thunk.
    metal(v, vary(fall ? 150 : 210, 0.1), t, 0.22, fall ? 0.3 : 0.55);
    drop(v, t, 0.5, vary(180, 0.1), 70, 0.15);
    noiseBurst(v, 'white', t, 0.35, 0.001, 0.05, 'bandpass', 3200, 1500, 1.5);
    if (amount >= 25) noiseBurst(v, 'rubble', t + 0.04, 0.3, 0.01, 0.4, 'highpass', 1500, 800, 0.8, 1.5);
  }

  shieldHit(x: number, amount: number): void {
    const v = this.s.voice({ group: 'metal', x, gain: clamp(0.4 + amount / 50, 0.4, 0.9), send: 0.4 });
    const t = v.t;
    const o = tone(v, 'sine', vary(520, 0.05), t, 0.3, 0.003, 0.5);
    v.lfo(vary(11, 0.2), 30, o.frequency, t, 0.52); // the bubble wobbles
    bell(v, vary(1560, 0.04), t, 0.12, 0.6, 1.41, 2.2);
    noiseBurst(v, 'pink', t, 0.25, 0.002, 0.2, 'bandpass', 2600, 4800, 3);
  }

  shieldUp(x: number): void {
    const v = this.s.voice({ group: 'chime', x, gain: 0.6, send: 0.45 });
    const t = v.t;
    const g = v.gain(0);
    ahr(g.gain, t, 0.22, 0.25, 0.15, 0.6);
    const o1 = v.osc('sine', 220 * v.p, t, 1.05, g);
    const o2 = v.osc('triangle', 331 * v.p, t, 1.05, v.filter('lowpass', 1800, 1, g));
    sweep(o1.frequency, t, 220 * v.p, 440 * v.p, 0.4);
    sweep(o2.frequency, t, 331 * v.p, 662 * v.p, 0.4);
    for (let i = 0; i < 5; i++) bell(v, midiHz(76 + [0, 4, 7, 11, 14][i]), t + 0.12 + i * 0.05, 0.05, 0.6, 2.0, 0.6);
  }

  shieldBreak(x: number): void {
    const v = this.s.voice({ group: 'metal', x, gain: 0.8, send: 0.45 });
    const t = v.t;
    noiseBurst(v, 'white', t, 0.6, 0.001, 0.25, 'highpass', 6000, 2500, 0.8);
    for (let i = 0; i < 9; i++) {
      tone(v, 'sine', vary(2400, 0.45), t + Math.random() * 0.22, 0.07, 0.001, vary(0.18, 0.4));
    }
    const o = tone(v, 'sawtooth', 700, t, 0.15, 0.003, 0.5, 2200);
    sweep(o.frequency, t, 700 * v.p, 90 * v.p, 0.5);
    drop(v, t, 0.4, 160, 50, 0.3);
  }

  utility(x: number): void {
    const v = this.s.voice({ group: 'sfx', x, gain: 1.1, send: 0.2 });
    const t = v.t;
    const o = tone(v, 'square', 300, t, 0.08, 0.005, 0.22, 1800);
    sweep(o.frequency, t, 300 * v.p, 900 * v.p, 0.2);
    noiseBurst(v, 'pink', t, 0.15, 0.04, 0.25, 'bandpass', 1500, 5000, 2);
  }

  teleport(x: number, arrive: boolean): void {
    const v = this.s.voice({ group: 'chime', x, gain: 0.6, send: 0.5, delay: arrive ? 0.12 : 0 });
    const t = v.t;
    const g = v.gain(0);
    ahr(g.gain, t, 0.15, 0.03, 0.15, 0.3);
    const o = v.osc('sine', 300 * v.p, t, 0.5, g);
    const [a, b] = arrive ? [1800, 500] : [400, 2400];
    sweep(o.frequency, t, a * v.p, b * v.p, 0.35);
    v.lfo(18, 120, o.frequency, t, 0.5);
    noiseBurst(v, 'white', t, 0.18, 0.05, 0.35, 'bandpass', arrive ? 7000 : 2000, arrive ? 2000 : 8000, 4);
    for (let i = 0; i < 6; i++) tone(v, 'sine', midiHz(88 + ((Math.random() * 12) | 0)), t + Math.random() * 0.35, 0.04, 0.002, 0.15);
  }

  // ---- Gravity Well ---------------------------------------------------------------------

  /**
   * A projectile swallowed by a celestial body (no crater, no damage), voiced by what it hit:
   * planet/moon = a muffled, distant boom with a debris rattle; gas giant = a deep soft whump with a
   * breathy swirl; black hole = a descending, stretched whoosh that lands on a sub-bass thump.
   */
  bodyImpact(kind: GravityBodyKind, x: number): void {
    const stack = this.stackGain();
    if (kind === 'blackHole') {
      const v = this.s.voice({ group: 'boom', x, gain: 1.15 * stack, send: 0.6 });
      const t = v.t;
      const fall = 0.85 * v.s;
      // The whoosh: a resonant band falling from bright to dark, swelling as it is pulled in.
      const g = v.gain(0);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.55, t + fall * 0.8);
      g.gain.exponentialRampToValueAtTime(0.0001, t + fall + 0.12);
      const bp = v.filter('bandpass', 3800, 3.2, g);
      sweep(bp.frequency, t, 4200 * v.p, 160 * v.p, fall);
      v.noise('pink', t, fall + 0.15, bp);
      // A stretched glissando: the shell's own tone red-shifting into the dark, its warble slowing.
      const tg = v.gain(0);
      tg.gain.setValueAtTime(0, t);
      tg.gain.linearRampToValueAtTime(0.11, t + 0.08);
      tg.gain.setValueAtTime(0.11, t + fall * 0.7);
      tg.gain.exponentialRampToValueAtTime(0.0001, t + fall + 0.05);
      const o = v.osc('sine', 1100 * v.p, t, fall + 0.1, tg);
      sweep(o.frequency, t, 1100 * v.p, 55 * v.p, fall);
      const w = v.lfo(11, 40, o.detune, t, fall + 0.1);
      sweep(w.frequency, t, 11, 1.5, fall);
      // Event horizon: a sub-bass thump with a dull click and a short dark ringing tail.
      const th = t + fall;
      noiseBurst(v, 'white', th, 0.18, 0.001, 0.02, 'lowpass', 1400, 600);
      drop(v, th, 1.25, 78, 22, 1.3 * v.s, 0.006);
      drop(v, th + 0.01, 0.5, 46, 28, 2.0 * v.s, 0.05, 'triangle');
      noiseBurst(v, 'brown', th, 0.6, 0.02, 1.2 * v.s, 'lowpass', 260, 60, 0.9);
      return;
    }
    if (kind === 'gasGiant') {
      const v = this.s.voice({ group: 'boom', x, gain: 1.05 * stack, send: 0.5 });
      const t = v.t;
      // The whump: soft attack, deep body, lowpassed air push.
      drop(v, t, 0.95, vary(64, 0.06), 30, 0.9 * v.s, 0.025);
      noiseBurst(v, 'brown', t, 0.75, 0.03, 0.8 * v.s, 'lowpass', 520, 90, 1.3);
      // Breathy swirl: a band of breath circling (LFO on the band) and slowing as the cloud closes.
      const g = v.gain(0);
      ahr(g.gain, t + 0.05, 0.3, 0.25, 0.25 * v.s, 1.2 * v.s);
      const bp = v.filter('bandpass', 900, 3, g);
      sweep(bp.frequency, t + 0.05, 600 * v.p, 1500 * v.p, 0.6);
      const lfo = v.lfo(5, 500, bp.frequency, t + 0.05, 1.8 * v.s);
      sweep(lfo.frequency, t + 0.05, 6, 1.2, 1.6 * v.s);
      v.noise('pink', t + 0.05, 1.8 * v.s, bp);
      noiseBurst(v, 'white', t + 0.12, 0.08, 0.3, 0.9 * v.s, 'highpass', 5200, 2600, 0.6);
      return;
    }
    // Planet or moon: a muffled distant boom (lowpassed, heavy reverb), then a debris rattle.
    const moon = kind === 'moon';
    const pf = (moon ? 1.3 : 1) * vary(1, 0.06);
    const v = this.s.voice({ group: 'boom', x, gain: (moon ? 0.8 : 1.0) * stack, send: 0.62 });
    const t = v.t;
    drop(v, t, 0.9, 82 * pf, 30 * pf, 0.85 * v.s, 0.008);
    const bf = noiseBurst(v, 'brown', t, 0.95, 0.006, 0.75 * v.s, 'lowpass', 900 * pf, 140 * pf, 1.0);
    bf.Q.value = 1.3;
    noiseBurst(v, 'pink', t, 0.18, 0.004, 0.25, 'lowpass', 1600 * pf, 400, 0.8);
    // Debris rattle: rubble grains skittering away, then a few late pebbles.
    noiseBurst(v, 'rubble', t + 0.09, 0.55, 0.03, 0.9 * v.s, 'bandpass', 2000 * pf, 700 * pf, 0.9, vary(1.15, 0.15));
    for (let i = 0; i < 4; i++) {
      const at = t + 0.2 + Math.random() * 0.7;
      noiseBurst(v, 'white', at, 0.07, 0.001, 0.03, 'bandpass', vary(2600, 0.3) * pf, 1500, 2);
    }
  }

  /**
   * Slingshot: a doppler whoosh past the body. Pitch, brightness and pace follow the speed: the tone
   * holds high while approaching and drops through the pass; a faint "zing" rides on top.
   * Uses the single-voice 'sling' group, so a newer whoosh fades out the previous one.
   */
  slingshot(x: number, speed: number): Voice {
    const k = clamp((speed - 220) / 950, 0, 1);
    const v = this.s.voice({ group: 'sling', x, gain: 0.75 + 0.3 * k, send: 0.4 });
    const t = v.t;
    const dur = (1.0 - 0.38 * k) * v.s;
    const pass = t + dur * 0.42;
    // Air: a band of noise swelling into the pass, its centre sweeping up then dropping away.
    const g = v.gain(0);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.5, pass);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const lo = (450 + 500 * k) * v.p, hi = (1500 + 4200 * k) * v.p;
    const bp = v.filter('bandpass', lo, 2.2, g);
    bp.frequency.setValueAtTime(lo, t);
    bp.frequency.exponentialRampToValueAtTime(hi, pass);
    bp.frequency.exponentialRampToValueAtTime(lo * 0.6, t + dur);
    v.noise('pink', t, dur + 0.05, bp);
    // Doppler tone: two detuned saws, high on approach, falling a few semitones through the pass.
    const f0 = (150 + 260 * k) * v.p;
    const shift = semi(2 + 3 * k);
    const tg = v.gain(0);
    tg.gain.setValueAtTime(0, t);
    tg.gain.linearRampToValueAtTime(0.13, pass);
    tg.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const lp = v.filter('lowpass', 600, 1.4, tg);
    lp.frequency.setValueAtTime(500 + 800 * k, t);
    lp.frequency.exponentialRampToValueAtTime(1400 + 4200 * k, pass);
    lp.frequency.exponentialRampToValueAtTime(400, t + dur);
    for (const det of [-9, 9]) {
      const o = v.osc('sawtooth', f0 * shift, t, dur + 0.05, lp);
      o.detune.value = det;
      o.frequency.setValueAtTime(f0 * shift, t);
      o.frequency.setValueAtTime(f0 * shift, pass - dur * 0.08);
      o.frequency.exponentialRampToValueAtTime(f0 / shift, pass + dur * 0.12);
    }
    // Zing: a thin high sine with the same doppler drop, brighter for faster passes.
    const zg = v.gain(0);
    zg.gain.setValueAtTime(0, t);
    zg.gain.linearRampToValueAtTime(0.025 + 0.035 * k, pass);
    zg.gain.exponentialRampToValueAtTime(0.0001, pass + dur * 0.4);
    const zf = (1300 + 1500 * k) * v.p;
    const z = v.osc('sine', zf * shift, t, dur, zg);
    z.frequency.setValueAtTime(zf * shift, pass - dur * 0.06);
    z.frequency.exponentialRampToValueAtTime(zf / shift, pass + dur * 0.1);
    // Weight: a soft sub swell under fast passes.
    if (k > 0.3) drop(v, pass - 0.05, 0.25 * k, 90, 50, 0.4 * v.s, 0.08);
    return v;
  }

  fizzle(x: number): void {
    const v = this.s.voice({ group: 'sfx', x, gain: 1.0, send: 0.2 });
    const t = v.t;
    const o = tone(v, 'triangle', 700, t, 0.15, 0.005, 0.4, 2500);
    sweep(o.frequency, t, 700 * v.p, 160 * v.p, 0.4);
    noiseBurst(v, 'crackle', t, 0.25, 0.01, 0.5, 'bandpass', 3000, 900, 1);
  }

  outOfBounds(x: number): void {
    const v = this.s.voice({ group: 'sfx', x, gain: 0.25, send: 0.3 });
    noiseBurst(v, 'pink', v.t, 0.4, 0.05, 0.45, 'bandpass', 2000, 500, 1.5);
  }

  mound(x: number, radius: number): void {
    if (radius <= 4) return; // cooled lava blobs: handled by the sizzle cool
    const k = clamp(radius / 92, 0.4, 1);
    const v = this.s.voice({ group: 'boom', x, gain: 0.8 * k, send: 0.2 });
    const t = v.t;
    drop(v, t, 0.7, 80, 35, 0.6, 0.06);
    noiseBurst(v, 'brown', t, 0.8, 0.08, 1.0, 'lowpass', 400, 900);
    noiseBurst(v, 'rubble', t + 0.1, 0.7, 0.1, 1.2, 'lowpass', 2200, 500, 0.8, 0.9);
  }

  quake(x: number, step: number): void {
    const v = this.s.voice({ group: 'small', x, gain: clamp(0.85 - step * 0.1, 0.4, 0.85), send: 0.15 });
    const t = v.t;
    noiseBurst(v, 'brown', t, 0.9, 0.03, 0.55, 'lowpass', 300, 60);
    drop(v, t, 0.6, vary(70, 0.1), 30, 0.4, 0.02);
    noiseBurst(v, 'rubble', t + 0.03, 0.5, 0.02, 0.6, 'lowpass', 1400, 300, 0.8, 0.7);
  }

  lavaSpawn(x: number): void {
    const v = this.s.voice({ group: 'grain', x, gain: vary(0.35, 0.2), send: 0.1 });
    noiseBurst(v, 'crackle', v.t, 0.6, 0.01, vary(0.4, 0.3), 'highpass', 2500, 4000, 0.7);
    const o = tone(v, 'sine', vary(300, 0.3), v.t, 0.12, 0.005, 0.12);
    sweep(o.frequency, v.t, 300 * v.p, 700 * v.p, 0.1); // bloop
  }

  /** A tank on fire scored a tick: a short crackle of flames with a soft low whoomph. */
  burnTick(x: number): void {
    const v = this.s.voice({ group: 'grain', x, gain: vary(0.34, 0.15), send: 0.12 });
    noiseBurst(v, 'crackle', v.t, 0.55, 0.004, vary(0.2, 0.3), 'bandpass', vary(2400, 0.2), 1700, 0.9);
    noiseBurst(v, 'brown', v.t, 0.22, 0.01, 0.18, 'lowpass', 420, 180);
  }

  lavaCool(x: number): void {
    const v = this.s.voice({ group: 'grain', x, gain: vary(0.3, 0.2), send: 0.15 });
    noiseBurst(v, 'white', v.t, 0.35, 0.02, 0.6, 'highpass', 6000, 2500, 0.5);
  }

  crateSpawn(x: number): void {
    const v = this.s.voice({ group: 'sfx', x, gain: 1.2, send: 0.3 });
    const t = v.t;
    // Canopy pops open (fwump) then flutters.
    noiseBurst(v, 'pink', t, 0.6, 0.02, 0.25, 'bandpass', 500, 1600, 1.4);
    const flutter = v.gain(0.6);
    const g = v.gain(0, flutter);
    ahr(g.gain, t + 0.15, 0.25, 0.2, 0.6, 0.6);
    const f = v.filter('bandpass', 900, 1.2, g);
    v.noise('pink', t + 0.15, 1.6, f);
    v.lfo(vary(9, 0.15), 0.4, flutter.gain, t + 0.15, 1.6); // canopy flutter
    bell(v, midiHz(79), t + 0.05, 0.05, 0.5, 2.0, 0.6);
  }

  crateLand(x: number): void {
    const v = this.s.voice({ group: 'sfx', x, gain: 0.7, send: 0.15 });
    const t = v.t;
    drop(v, t, 0.6, vary(190, 0.08), 90, 0.12);
    noiseBurst(v, 'pink', t, 0.5, 0.001, 0.09, 'bandpass', 700, 400, 2.2); // woody knock
    noiseBurst(v, 'rubble', t + 0.02, 0.35, 0.01, 0.3, 'lowpass', 1600, 400, 0.8);
  }

  crateCollect(x: number): void {
    const v = this.s.voice({ group: 'chime', x, gain: 0.65, send: 0.4 });
    const notes = [79, 83, 86, 91];
    for (let i = 0; i < notes.length; i++) {
      bell(v, midiHz(notes[i]), v.t + i * 0.06, 0.13, 0.55, 3.0, 0.9);
      tone(v, 'triangle', midiHz(notes[i] - 12), v.t + i * 0.06, 0.06, 0.003, 0.2);
    }
  }

  /** Beacon planted: insistent beeps over a rising charge (lasts ~chargeTime). */
  beamMark(x: number, charge: number): void {
    const v = this.s.voice({ group: 'held', x, gain: 0.55, send: 0.35 });
    const t = v.t;
    const g = v.gain(0);
    ahr(g.gain, t, 0.22, charge * 0.85, 0.05, 0.1);
    const o = v.osc('sawtooth', 120 * v.p, t, charge + 0.2, v.filter('lowpass', 2400, 4, g));
    sweep(o.frequency, t, 110 * v.p, 880 * v.p, charge);
    v.lfo(14, 18, o.frequency, t, charge + 0.2);
    const n = Math.max(3, Math.round(charge / 0.15));
    for (let i = 0; i < n; i++) {
      const tt = t + charge * (1 - Math.pow(1 - i / n, 1.6));
      tone(v, 'sine', midiHz(91 + (i % 2) * 2), tt, 0.1, 0.002, 0.06);
    }
    // The targeting laser from orbit: a thin, glassy hum with a fast electric buzz, brightening as it
    // locks, then a crisp "lock" zap just before the beam fires.
    const lg = v.gain(0);
    ahr(lg.gain, t + 0.04, 0.09, charge * 0.6, charge * 0.35, 0.06);
    const buzz = v.gain(0.7, lg);
    v.lfo(vary(62, 0.05), 0.3, buzz.gain, t + 0.04, charge + 0.15);
    const lbp = v.filter('bandpass', 2000, 6, buzz);
    sweep(lbp.frequency, t + 0.04, 1500 * v.p, 3600 * v.p, charge);
    const l1 = v.osc('square', 1975 * v.p, t + 0.04, charge + 0.12, lbp);
    const l2 = v.osc('sine', 3950 * v.p, t + 0.04, charge + 0.12, v.gain(0.4, lg));
    l2.detune.value = 7;
    v.lfo(5.5, 12, l1.detune, t + 0.04, charge + 0.12);
    const z = t + charge * 0.94;
    noiseBurst(v, 'white', z, 0.22, 0.001, 0.05, 'bandpass', 5200, 2600, 2.5);
    const zo = tone(v, 'sawtooth', 2400, z, 0.06, 0.001, 0.07, 6000);
    sweep(zo.frequency, z, 2400 * v.p, 4800 * v.p, 0.06);
  }

  /**
   * Seeker targeting laser (for the flight loop): the lock-on itself, a bright charge-up chirp with a
   * sizzle, so the moment the laser snaps onto the rival is clearly heard.
   */
  laserLock(x: number): void {
    const v = this.s.voice({ group: 'zap', x, gain: 0.55, send: 0.25 });
    const t = v.t;
    const g = v.gain(0);
    ahr(g.gain, t, 0.12, 0.09, 0.02, 0.12);
    const o = v.osc('sawtooth', 600 * v.p, t, 0.26, v.filter('bandpass', 2400, 3, g));
    sweep(o.frequency, t, 600 * v.p, 2600 * v.p, 0.1);
    noiseBurst(v, 'white', t + 0.09, 0.15, 0.001, 0.06, 'highpass', 6000, 4000);
  }

  /** Sustained beam roar; returned voice is released by the caller on 'end'. */
  beamRoar(x: number): Voice {
    const v = this.s.voice({ group: 'held', x, gain: 0.9, send: 0.4 });
    const t = v.t;
    noiseBurst(v, 'white', t, 0.6, 0.001, 0.12, 'highpass', 2000, 1000);
    drop(v, t, 1.0, 110, 40, 0.6);
    const g = v.gain(0);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.9, t + 0.05);
    const f = v.filter('lowpass', 3000, 1.2, g);
    v.noise('pink', t, 0, f);
    v.lfo(7, 700, f.frequency, t, 0);
    const hum = v.gain(0.16, g);
    v.osc('sawtooth', 55 * v.p, t, 0, v.filter('lowpass', 500, 1, hum));
    v.osc('sawtooth', 82.5 * v.p * 1.003, t, 0, v.filter('lowpass', 700, 1, hum));
    const sizzle = v.gain(0.3, g);
    v.noise('crackle', t, 0, v.filter('highpass', 3000, 0.7, sizzle));
    return v;
  }

  /** Singularity hum: a deep drone whose swirl tightens over `duration`, released at collapse. */
  voidHum(x: number, duration: number): Voice {
    const v = this.s.voice({ group: 'held', x, gain: 0.36, send: 0.55 });
    const t = v.t;
    const g = v.gain(0);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.5, t + 0.25);
    g.gain.linearRampToValueAtTime(0.85, t + duration);
    const o = v.osc('sine', 62 * v.p, t, 0, g);
    sweep(o.frequency, t, 62 * v.p, 34 * v.p, duration);
    const o2 = v.osc('triangle', 93 * v.p, t, 0, v.filter('lowpass', 400, 1, g));
    sweep(o2.frequency, t, 93 * v.p, 46 * v.p, duration);
    const f = v.filter('bandpass', 400, 4, g);
    sweep(f.frequency, t, 300, 2600, duration); // swirling inward: the reversed whoosh
    v.noise('pink', t, 0, f);
    const lfo = v.lfo(3, 300, f.frequency, t, 0);
    sweep(lfo.frequency, t, 2, 14, duration);
    return v;
  }

  // ---- sky strikes & clusters (Meteor Rain, Domino, Hydra) ----------------------------------

  /**
   * Meteor Rain beacon planted: an urgent rising chirp, then a low roar swelling in from above for the
   * whole call (charge + span), peaking as the meteors arrive and dying out after the last one.
   */
  meteorMark(x: number, charge: number, span: number): void {
    const v = this.s.voice({ group: 'held', x, gain: 0.7, send: 0.4 });
    const t = v.t;
    for (let i = 0; i < 3; i++) {
      const at = t + i * 0.11;
      const o = tone(v, 'square', 1250 + i * 160, at, 0.05, 0.002, 0.07, 3800);
      sweep(o.frequency, at, (1250 + i * 160) * v.p, (1750 + i * 200) * v.p, 0.06);
    }
    const dur = (charge + span + 0.9) * v.s;
    const g = v.gain(0);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.32, t + charge * v.s);
    g.gain.linearRampToValueAtTime(0.55, t + (charge + span * 0.5) * v.s);
    g.gain.setValueAtTime(0.55, t + (charge + span) * v.s);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const lp = v.filter('lowpass', 180, 1.1, g);
    sweep(lp.frequency, t, 140 * v.p, 520 * v.p, (charge + span) * v.s);
    v.noise('brown', t, dur + 0.05, lp);
    // Atmosphere tearing high above: a faint airy band drifting down.
    const ag = v.gain(0);
    ahr(ag.gain, t + charge * 0.6 * v.s, 0.1, charge * 0.5 * v.s, span * v.s, 0.6 * v.s);
    const bp = v.filter('bandpass', 2600, 1.8, ag);
    sweep(bp.frequency, t + charge * 0.6 * v.s, 3400 * v.p, 900 * v.p, (charge * 0.5 + span + 0.6) * v.s);
    v.noise('pink', t + charge * 0.6 * v.s, (charge * 0.5 + span + 0.7) * v.s, bp);
  }

  /** One meteor entering: a burning roar-in and a falling whistle lasting the fall (fall = seconds). */
  meteorSpawn(x: number, fall: number): void {
    const v = this.s.voice({ group: 'fall', x, gain: vary(0.62, 0.08), send: 0.3 });
    const t = v.t;
    const d = fall * v.s;
    const g = v.gain(0);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.09, t + d * 0.3);
    g.gain.linearRampToValueAtTime(0.13, t + d * 0.92);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.05);
    const f0 = vary(2300, 0.08);
    const o = v.osc('sine', f0 * v.p, t, d + 0.1, g);
    sweep(o.frequency, t, f0 * v.p, f0 * 0.38 * v.p, d);
    v.lfo(vary(7, 0.2), 18, o.detune, t, d + 0.1);
    // The fire: a crackling, roaring band that grows as it nears.
    const fg = v.gain(0);
    fg.gain.setValueAtTime(0, t);
    fg.gain.linearRampToValueAtTime(0.3, t + d * 0.95);
    fg.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.08);
    const bp = v.filter('bandpass', 700, 1.2, fg);
    sweep(bp.frequency, t, 1800 * v.p, 500 * v.p, d);
    v.noise('pink', t, d + 0.1, bp);
    v.noise('crackle', t, d + 0.1, v.filter('highpass', 2400, 0.7, v.gain(0.45, fg)), 0.8);
  }

  /**
   * Domino link: a dry tile clack and a pop that climbs a step with every link (the impact blast is
   * step 0); unless it is the last link, a fuse crackle then races toward the next one. The last link
   * lands a fuller pop with a bright flourish.
   */
  chainLink(x: number, step: number, last: boolean, interval: number, dir: number): void {
    const v = this.s.voice({ group: 'small', x, gain: 0.55 + Math.min(step, 8) * 0.05, send: 0.25 });
    const t = v.t;
    const up = semi(Math.min(step, 9) * 1.5);
    noiseBurst(v, 'pink', t, 0.5, 0.001, 0.04, 'bandpass', 2100 * up, 1800 * up, 5);
    drop(v, t, 0.55, vary(420, 0.04) * up, 120 * up, 0.12);
    tone(v, 'triangle', midiHz(72 + Math.min(step, 9) * 2), t + 0.005, 0.07, 0.002, 0.12);
    if (last) {
      drop(v, t + 0.02, 0.5, 220 * up, 50, 0.3);
      for (let i = 0; i < 3; i++) bell(v, midiHz(86 + i * 4 + Math.min(step, 6)), t + 0.04 + i * 0.045, 0.05, 0.5, 2.0, 0.8);
      return;
    }
    // The fuse: crackle sweeping up and panning ahead toward the next link.
    const fv = this.s.voice({ group: 'grain', x: x + dir * 24, gain: 0.5, send: 0.15 });
    const ft = fv.t + 0.03;
    const fd = Math.max(0.08, interval - 0.05) * fv.s;
    const fg = fv.gain(0);
    ahr(fg.gain, ft, 0.55, fd * 0.3, fd * 0.5, fd * 0.3);
    const bp = fv.filter('bandpass', 3000, 1.6, fg);
    sweep(bp.frequency, ft, 2400 * fv.p, 6200 * fv.p, fd);
    fv.noise('crackle', ft, fd + 0.03, bp, 1.3);
    fv.noise('white', ft, fd + 0.03, fv.filter('highpass', 7000, 0.7, fv.gain(0.12, fg)));
  }

  /**
   * Hydra splitting: a serpentine hiss (fluttering band rising) and one bright pop per head, each a
   * little higher. Generation 2 (the bomblets splitting) is lighter, quicker and higher.
   */
  hydraSplit(x: number, count: number, gen2: boolean): void {
    const v = this.s.voice({ group: 'small', x, gain: gen2 ? 0.45 : 0.75, send: 0.3 });
    const t = v.t;
    const g = v.gain(0);
    ahr(g.gain, t, 0.3, 0.02, gen2 ? 0.05 : 0.12, gen2 ? 0.15 : 0.3);
    const fl = v.gain(0.6, g);
    v.lfo(vary(gen2 ? 34 : 26, 0.1), 0.4, fl.gain, t, 0.5);
    const bp = v.filter('bandpass', 2400, 3, fl);
    sweep(bp.frequency, t, (gen2 ? 3600 : 2000) * v.p, (gen2 ? 6800 : 5200) * v.p, gen2 ? 0.2 : 0.4);
    v.noise('white', t, 0.5, bp);
    const n = Math.min(count, 4);
    for (let i = 0; i < n; i++) {
      const at = t + 0.03 + i * (gen2 ? 0.03 : 0.05);
      const f = (gen2 ? 900 : 560) * semi(i * 3) * vary(1, 0.04);
      drop(v, at, 0.45, f, f * 0.3, 0.09);
      noiseBurst(v, 'pink', at, 0.25, 0.001, 0.05, 'bandpass', f * 4, f * 2, 2);
    }
  }

  // ---- terrain shapers (Acid Flask, Rampart, Caldera, Sinkhole) -------------------------------

  /** Acid splash: the liquid slapping out and a burst of fizzing as it starts to eat. */
  acidSplash(x: number): void {
    const v = this.s.voice({ group: 'small', x, gain: 0.85, send: 0.25 });
    const t = v.t;
    noiseBurst(v, 'pink', t, 0.6, 0.004, 0.3, 'bandpass', 1100, 420, 1.3);
    noiseBurst(v, 'white', t + 0.04, 0.4, 0.06, 1.1 * v.s, 'highpass', 5200, 3600, 0.7);
    noiseBurst(v, 'crackle', t + 0.05, 0.35, 0.08, 1.0 * v.s, 'bandpass', 4800, 3000, 1, 1.4);
    this.bubbles(v, t + 0.06, 5, 0.05, 0.7);
  }

  /** A drip moving on: a tiny wet tick, a hiss as it bites and a bubble. */
  acidDrip(x: number): void {
    const v = this.s.voice({ group: 'grain', x, gain: vary(0.42, 0.2), send: 0.18 });
    const t = v.t;
    const f = vary(1500, 0.25);
    const o = tone(v, 'sine', f, t, 0.08, 0.001, 0.04);
    sweep(o.frequency, t, f * v.p, f * 1.9 * v.p, 0.03);
    noiseBurst(v, 'white', t + 0.01, 0.3, 0.01, vary(0.32, 0.3) * v.s, 'highpass', 6200, 4200, 0.6);
    this.bubbles(v, t + 0.05, 2, 0.04, 0.25);
  }

  /** The acid spent: a last hiss sighing away and a couple of tired bubbles. */
  acidDry(x: number): void {
    const v = this.s.voice({ group: 'grain', x, gain: 0.4, send: 0.25 });
    const t = v.t;
    noiseBurst(v, 'white', t, 0.3, 0.05, 0.9 * v.s, 'bandpass', 5200, 1600, 0.9);
    this.bubbles(v, t + 0.05, 2, 0.03, 0.5);
  }

  /**
   * Rampart rising: stone grinding against stone, its pitch and grit climbing with the wall over
   * `rise` s, a low strain underneath and gravel spilling off the top. Taller walls are heavier.
   */
  wallRise(x: number, height: number, rise: number): void {
    const k = clamp(height / 170, 0.5, 1.4);
    const v = this.s.voice({ group: 'boom', x, gain: 0.75 * k, send: 0.22 });
    const t = v.t;
    const d = Math.max(0.2, rise) * v.s;
    noiseBurst(v, 'white', t, 0.2, 0.001, 0.03, 'lowpass', 2400, 900);
    drop(v, t, 0.7, 72, 40, 0.3, 0.01);
    // The grind: rubble grains through a resonant band sweeping up, gated by a coarse judder.
    const g = v.gain(0);
    ahr(g.gain, t, 0.85, 0.05, d, 0.18);
    const jud = v.gain(0.65, g);
    v.lfo(vary(17, 0.1), 0.35, jud.gain, t, d + 0.3, 'square');
    const bp = v.filter('bandpass', 500, 2.4, jud);
    sweep(bp.frequency, t, 380 * v.p, 1400 * v.p, d);
    v.noise('rubble', t, d + 0.3, bp, 1.1);
    // Strain: a low saw rising a fifth under the grind.
    const sg = v.gain(0);
    ahr(sg.gain, t, 0.14, 0.06, d, 0.15);
    const o = v.osc('sawtooth', 46 * v.p, t, d + 0.25, v.filter('lowpass', 300, 2, sg));
    sweep(o.frequency, t, 46 * v.p, 69 * v.p, d);
    // Gravel spilling off the rising top.
    for (let i = 0; i < 6; i++) noiseBurst(v, 'white', t + Math.random() * d, 0.07, 0.001, 0.03, 'bandpass', vary(2400, 0.3), 1500, 2);
  }

  /** Rampart complete: the stone settling with a heavy thud and a puff of dust. */
  wallDone(x: number, height: number): void {
    const k = clamp(height / 170, 0.5, 1.4);
    const v = this.s.voice({ group: 'boom', x, gain: 0.85 * k, send: 0.25 });
    const t = v.t;
    drop(v, t, 1.0, vary(85, 0.05), 30, 0.45, 0.004);
    noiseBurst(v, 'brown', t, 0.8, 0.003, 0.35, 'lowpass', 1100, 140, 1.2);
    noiseBurst(v, 'pink', t, 0.25, 0.001, 0.05, 'bandpass', 1500, 900, 2.5); // stone knock
    noiseBurst(v, 'rubble', t + 0.04, 0.45, 0.02, 0.6, 'lowpass', 1800, 400, 0.8, 0.7);
    noiseBurst(v, 'pink', t + 0.06, 0.15, 0.1, 0.7, 'bandpass', 3000, 1200, 0.8); // dust
  }

  /**
   * Caldera forming: a deep subterranean build-up (rumble swelling, a strained low drone and the
   * rock of the cone grinding up), ending in the first throaty cough.
   */
  eruptionRise(x: number): void {
    const v = this.s.voice({ group: 'boom', x, gain: 0.85, send: 0.3 });
    const t = v.t;
    const d = 0.7 * v.s;
    const g = v.gain(0);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.9, t + d);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.6 * v.s);
    const lp = v.filter('lowpass', 120, 1.6, g);
    sweep(lp.frequency, t, 90 * v.p, 420 * v.p, d);
    v.noise('brown', t, d + 0.7 * v.s, lp);
    const o = tone(v, 'sawtooth', 38, t + 0.05, 0.16, d * 0.8, 0.5, 260);
    sweep(o.frequency, t + 0.05, 38 * v.p, 55 * v.p, d);
    noiseBurst(v, 'rubble', t + 0.08, 0.45, d * 0.6, 0.4, 'bandpass', 700, 1500, 1.1, 0.8);
    drop(v, t + d, 0.9, 80, 28, 0.6, 0.01);
    noiseBurst(v, 'pink', t + d, 0.4, 0.01, 0.4, 'lowpass', 1600, 200, 1.2);
  }

  /**
   * One lava bomb leaving the vent (index n of the eruption): a throaty boom, a fiery chuff blasting
   * upward and the rising whistle of the bomb. Bursts vary in weight and pitch so a barrage never repeats.
   */
  eruptionBurst(x: number, n: number): void {
    const v = this.s.voice({ group: 'erupt', x, gain: vary(0.75, 0.12) * this.stackGain(), send: 0.3 });
    const t = v.t;
    const pf = vary(1, 0.12);
    noiseBurst(v, 'white', t, 0.3, 0.001, 0.03, 'lowpass', 2600, 1000);
    drop(v, t, 0.85, 95 * pf, 32 * pf, 0.4, 0.004);
    noiseBurst(v, 'brown', t, 0.8, 0.005, 0.45 * v.s, 'lowpass', 1400 * pf, 160, 1.3);
    noiseBurst(v, 'pink', t + 0.01, 0.45, 0.02, 0.4 * v.s, 'bandpass', 500 * pf, 2600 * pf, 1.6); // the chuff
    noiseBurst(v, 'crackle', t + 0.03, 0.35, 0.04, 0.7 * v.s, 'highpass', 2600, 1800, 0.7, 0.8);
    // The whistle of the bomb climbing away (the flight loops take over as it falls).
    const g = v.gain(0);
    ahr(g.gain, t + 0.05, 0.05, 0.08, 0.15, 0.35);
    const f = (900 + (n % 4) * 110) * pf;
    const o = v.osc('sine', f * v.p, t + 0.05, 0.65, g);
    sweep(o.frequency, t + 0.05, f * v.p, f * 1.9 * v.p, 0.55);
  }

  /** The caldera going quiet: a long exhale of steam and a last low settle. */
  eruptionEnd(x: number): void {
    const v = this.s.voice({ group: 'small', x, gain: 0.55, send: 0.35 });
    const t = v.t;
    noiseBurst(v, 'white', t, 0.3, 0.12, 1.3 * v.s, 'bandpass', 3800, 1200, 0.8);
    drop(v, t, 0.4, 60, 30, 0.7, 0.05);
    noiseBurst(v, 'crackle', t + 0.1, 0.2, 0.1, 0.9 * v.s, 'highpass', 3000, 2000, 0.7, 0.6);
  }

  /**
   * Sinkhole opening over `open` s: sharp cracks spreading out from the centre, then the collapse (a
   * deep sliding rumble with a sub pull) and debris pouring down into the funnel. Wider = deeper.
   */
  sinkholeOpen(x: number, radius: number, open: number): void {
    const k = clamp(radius / 100, 0.5, 1.5);
    const v = this.s.voice({ group: 'boom', x, gain: 0.72 * k, send: 0.3 });
    const t = v.t;
    const d = Math.max(0.3, open) * v.s;
    // Cracks: rock splitting in quick irregular snaps.
    for (let i = 0; i < 5; i++) {
      const at = t + Math.pow(i / 5, 1.4) * d * 0.45 + Math.random() * 0.03;
      noiseBurst(v, 'white', at, 0.35 / (1 + i * 0.2), 0.0005, 0.035, 'bandpass', vary(2200, 0.25), 900, 1.6);
      drop(v, at, 0.25, vary(260, 0.15), 90, 0.06);
    }
    // Collapse: a sliding rumble that drops in pitch as the ground goes, with a sub pull underneath.
    const g = v.gain(0);
    ahr(g.gain, t + d * 0.2, 0.95, d * 0.4, d * 0.4, 1.1 * v.s);
    const lp = v.filter('lowpass', 600, 1.3, g);
    sweep(lp.frequency, t + d * 0.2, (700 / Math.sqrt(k)) * v.p, 110 * v.p, d + 0.9 * v.s);
    v.noise('brown', t + d * 0.2, d + 1.2 * v.s, lp);
    drop(v, t + d * 0.25, 0.9, 64 / Math.sqrt(k), 20, d + 0.9 * v.s, 0.12);
    // Debris pouring in.
    noiseBurst(v, 'rubble', t + d * 0.3, 0.7, d * 0.3, d + 0.6 * v.s, 'bandpass', 1500, 450, 0.8, 0.75);
  }

  /** The funnel complete: a last slump, a few late pebbles rolling down. */
  sinkholeEnd(x: number, radius: number): void {
    const k = clamp(radius / 100, 0.5, 1.5);
    const v = this.s.voice({ group: 'small', x, gain: 0.6 * k, send: 0.3 });
    const t = v.t;
    drop(v, t, 0.7, 70, 28, 0.5, 0.02);
    noiseBurst(v, 'brown', t, 0.55, 0.02, 0.6, 'lowpass', 600, 100, 1.1);
    for (let i = 0; i < 6; i++) {
      const at = t + 0.15 + Math.random() * 1.0 * v.s;
      noiseBurst(v, 'white', at, 0.08, 0.001, 0.03, 'bandpass', vary(1800, 0.35), 1100, 2.2);
    }
  }

  // ---- turn flow & feedback ---------------------------------------------------------

  // ---- score ----------------------------------------------------------------------------

  /**
   * Score 'cha-ching': a register-drawer clack ("cha") then a bright bell dyad ("ching"). Pitch climbs a
   * pentatonic ladder with the points (and with `combo` for rapid follow-ups); bigger scores ring longer
   * and spill a cascade of coin sparkles over a warm low note. gift = the points went to the rival through
   * a self-hit or an unattributed fall: a lower, felted, falling two-note "bonk" with no sparkle.
   */
  scoreChing(x: number, points: number, gift: boolean, combo = 0): void {
    const size = clamp(Math.log2(1 + Math.max(0, points)) / Math.log2(61), 0, 1); // 1 pt ≈ 0.17, 60+ pts = 1
    const rung = Math.min(SCORE_LADDER.length - 1, Math.round(size * 4) + clamp(combo, 0, 4));
    const step = SCORE_LADDER[rung];
    if (gift) {
      const v = this.s.voice({ group: 'score', x, gain: 0.4 + 0.25 * size, send: 0.12 });
      const t = v.t;
      noiseBurst(v, 'pink', t, 0.28, 0.001, 0.05, 'bandpass', 1100, 650, 1.8); // muffled drawer
      drop(v, t, 0.3, 190, 90, 0.12);
      const root = 64 + Math.round(step / 2);
      tone(v, 'triangle', midiHz(root), t + 0.07, 0.16, 0.004, 0.22, 1100);
      tone(v, 'triangle', midiHz(root - 3), t + 0.19, 0.15, 0.004, 0.32 + 0.2 * size, 800);
      tone(v, 'sine', midiHz(root - 15), t + 0.19, 0.12, 0.01, 0.35);
      return;
    }
    const v = this.s.voice({ group: 'score', x, gain: 0.85 + 0.6 * size, send: 0.28 + 0.2 * size });
    const t = v.t;
    // "cha": drawer slide + a double latch click.
    noiseBurst(v, 'white', t, 0.3, 0.004, 0.055, 'bandpass', 4200, 6200, 2.2);
    noiseBurst(v, 'pink', t + 0.04, 0.42, 0.001, 0.03, 'bandpass', 3000, 2300, 3);
    tone(v, 'triangle', vary(1500, 0.02), t + 0.04, 0.07, 0.001, 0.03);
    // "ching": bright FM bell dyad (root + major third) with a fifth shimmer on top.
    const tc = t + 0.075;
    const root = 79 + step;
    const ring = 0.45 + 0.75 * size;
    bell(v, midiHz(root) * vary(1, 0.003), tc, 0.14, ring, 2.0, 0.9);
    bell(v, midiHz(root + 4) * vary(1, 0.003), tc + 0.014, 0.1, ring * 0.9, 2.0, 0.8);
    tone(v, 'sine', midiHz(root + 19), tc + 0.02, 0.025 + 0.02 * size, 0.003, 0.2 + 0.3 * size);
    // Big scores: a spill of coins and a warm low under-note so the moment has weight.
    const coins = Math.round(size * size * 7);
    for (let i = 0; i < coins; i++) {
      const n = root + 7 + SCORE_LADDER[(Math.random() * 6) | 0];
      bell(v, midiHz(Math.min(n, 104)), tc + 0.08 + i * 0.045 + Math.random() * 0.02, 0.035, 0.3 + Math.random() * 0.2, 2.0, 0.6);
    }
    if (points >= 20) {
      tone(v, 'triangle', midiHz(root - 24), tc, 0.1 * size, 0.006, 0.5 + 0.4 * size, 1400);
      noiseBurst(v, 'white', tc, 0.06 * size, 0.01, 0.6 + 0.6 * size, 'highpass', 8000, 6000, 0.5); // air
    }
  }

  // ---- skill shots ----------------------------------------------------------------------

  /**
   * Trick-shot fanfare: a rising major arpeggio of FM bells over soft brass, one rung per note.
   * `from` is the first rung to play and `kinds` the bonus kinds this call announces: the first call of
   * a shot plays the three-note "triumph" base (rungs 0-2) then one extra rung per kind, each coloured by
   * its kind; later calls (a fragment adding a new kind) continue the ladder with just the new rungs.
   * The last rung blooms into a sustained chord with sparkle and a cymbal swell. Returns its duration (s).
   */
  skillChime(x: number, kinds: readonly SkillKind[], from: number, delay = 0): number {
    const v = this.s.voice({ group: 'chime', x, gain: 0.9, send: 0.5, delay });
    const t0 = v.t;
    const base = from === 0 ? 3 : 0;
    const count = Math.min(base + kinds.length, SKILL_LADDER.length - from);
    if (count <= 0) return 0;
    const step = 0.085 * v.s;
    const root = 74; // D5: brighter than the score chime's ladder, below its coin sparkle
    let t = t0;
    for (let i = 0; i < count; i++) {
      const rung = from + i;
      const n = root + SKILL_LADDER[rung];
      t = t0 + i * step * (1 - i * 0.04); // the run gently accelerates into its peak
      const f = midiHz(n) * vary(1, 0.002);
      bell(v, f, t, 0.1, 0.55 + 0.05 * i, 2.0, 0.85);
      tone(v, 'triangle', f / 2, t, 0.035, 0.006, 0.3, 2400);
      const kind = i >= base ? kinds[i - base] : null;
      if (kind) this.skillColour(v, kind, f, t);
    }
    // Bloom: the last rung opens into a major chord (brass + bells), sparkle and a soft cymbal swell.
    const top = root + SKILL_LADDER[from + count - 1];
    const tb = t + 0.02;
    const big = from === 0 ? 1 : 0.6;
    for (const n of [0, 4, 7]) this.brass(v, midiHz(top - 12 + n), tb, 0.35 * big, 0.055 * big);
    bell(v, midiHz(top + 12), tb + 0.03, 0.05 * big, 1.2, 2.0, 0.6);
    for (let i = 0; i < 2 + count; i++) {
      bell(v, midiHz(Math.min(top + 7 + SCORE_LADDER[(Math.random() * 6) | 0], 108)), tb + 0.05 + i * 0.05 + Math.random() * 0.02, 0.025, 0.35, 2.0, 0.5);
    }
    noiseBurst(v, 'white', tb - 0.2, 0.07 * big, 0.25, 0.9, 'highpass', 7000, 9500, 0.5);
    return tb - t0 + 0.12;
  }

  /** Per-kind accent on its arpeggio note. */
  private skillColour(v: Voice, kind: SkillKind, f: number, t: number): void {
    switch (kind) {
      case 'slingshot': {
        // A doppler "zing" flicking upward past the note.
        const g = v.gain(0);
        perc(g.gain, t, 0.035, 0.01, 0.22);
        const o = v.osc('sine', f * 0.5 * v.p, t, 0.26, g);
        sweep(o.frequency, t, f * 0.5 * v.p, f * 2 * v.p, 0.16);
        break;
      }
      case 'orbit': {
        // A circling shimmer: the octave with a wide, slowing vibrato.
        const o = tone(v, 'sine', f * 2, t, 0.03, 0.02, 0.6);
        const w = v.lfo(9, 45, o.detune, t, 0.62);
        sweep(w.frequency, t, 9, 3, 0.6);
        break;
      }
      case 'eventHorizon':
        // A dark sub swell under the bright run: the shot brushed the abyss.
        drop(v, t, 0.3, 90, 38, 0.7 * v.s, 0.06);
        noiseBurst(v, 'pink', t, 0.08, 0.12, 0.3, 'bandpass', 3000, 300, 2.0);
        break;
      case 'longShot':
        // Distance: two quieter echo taps of the note.
        bell(v, f, t + 0.14 * v.s, 0.04, 0.4, 2.0, 0.6);
        bell(v, f, t + 0.28 * v.s, 0.02, 0.35, 2.0, 0.5);
        break;
      case 'bankShot':
        metal(v, f * 1.5, t, 0.03, 0.35);
        break;
    }
  }

  /**
   * Bonus points: a deeper, heavier "cha-CHING" than the score chime. A ratchet-and-slam drawer, then a
   * low gold bell power chord (root + fifth + octave, no third) over a gong-like under-note and a
   * cascade of falling coins that grows with the points.
   */
  bonusChing(x: number, points: number, delay = 0): void {
    const size = clamp(Math.log2(1 + Math.max(0, points)) / Math.log2(61), 0, 1);
    const v = this.s.voice({ group: 'score', x, gain: 0.8 + 0.5 * size, send: 0.34 + 0.16 * size, delay });
    const t = v.t;
    // "cha": a three-click ratchet then the drawer slamming home.
    for (let i = 0; i < 3; i++) noiseBurst(v, 'pink', t + i * 0.022, 0.22, 0.001, 0.02, 'bandpass', 2200, 1800, 3);
    noiseBurst(v, 'pink', t + 0.07, 0.5, 0.001, 0.06, 'bandpass', 1300, 800, 2);
    drop(v, t + 0.07, 0.4, 260, 90, 0.12);
    // "CHING": a low, wide gold chord.
    const tc = t + 0.12;
    const root = 67 + Math.round(size * 5);
    const ring = 0.8 + 0.9 * size;
    bell(v, midiHz(root) * vary(1, 0.003), tc, 0.15, ring, 2.0, 1.1);
    bell(v, midiHz(root + 7) * vary(1, 0.003), tc + 0.012, 0.11, ring * 0.9, 2.0, 0.9);
    bell(v, midiHz(root + 12) * vary(1, 0.003), tc + 0.024, 0.07, ring * 0.8, 2.0, 0.8);
    bell(v, midiHz(root - 12), tc, 0.09, ring * 1.3, 1.41, 1.4); // gong-like under-note
    tone(v, 'sine', midiHz(root - 24), tc, 0.1 + 0.08 * size, 0.01, 0.6 + 0.5 * size);
    // Coins: a falling cascade of small metallic tings, more for bigger bonuses.
    const coins = 3 + Math.round(size * 9);
    for (let i = 0; i < coins; i++) {
      const at = tc + 0.06 + i * vary(0.05, 0.3) * (1 + i * 0.05);
      metal(v, vary(2300 - i * 45, 0.06), at, 0.028 / (1 + i * 0.06), 0.18);
    }
  }

  /**
   * Near miss: a soft crowd-like "ohh". Detuned voices sing an "oh" vowel (two formant bands) that
   * swells and bends up a minor third, over a rising breathy whoosh, then sighs back down.
   */
  nearMiss(x: number): void {
    const v = this.s.voice({ group: 'chime', x, gain: 0.8, send: 0.45 });
    const t = v.t;
    const dur = 1.05 * v.s;
    const g = v.gain(0);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.16, t + 0.28 * v.s);
    g.gain.setValueAtTime(0.16, t + 0.45 * v.s);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    // "oh" formants (F1 ~ 480 Hz, F2 ~ 820 Hz), a touch brighter as the voices rise.
    const f1 = v.filter('bandpass', 480 * v.p, 5, g);
    const f2g = v.gain(0.55, g);
    const f2 = v.filter('bandpass', 820 * v.p, 6, f2g);
    sweep(f2.frequency, t, 760 * v.p, 900 * v.p, 0.5 * v.s);
    const mix = v.filter('lowpass', 2200, 0.7, null);
    mix.connect(f1);
    mix.connect(f2);
    for (const [hz, det] of [[165, -14], [196, 9], [247, -6], [262, 12]] as const) {
      const o = v.osc('sawtooth', hz * v.p, t, dur + 0.05, mix);
      o.detune.value = det;
      o.frequency.setValueAtTime(hz * v.p, t);
      o.frequency.exponentialRampToValueAtTime(hz * semi(3) * v.p, t + 0.5 * v.s);
      o.frequency.exponentialRampToValueAtTime(hz * semi(1.5) * v.p, t + dur);
      v.lfo(vary(5.2, 0.15), 14, o.detune, t, dur);
    }
    // Rising breath underneath, cut off at the peak of the "ohh".
    const wg = v.gain(0);
    wg.gain.setValueAtTime(0, t);
    wg.gain.linearRampToValueAtTime(0.22, t + 0.4 * v.s);
    wg.gain.exponentialRampToValueAtTime(0.0001, t + 0.8 * v.s);
    const bp = v.filter('bandpass', 400, 1.8, wg);
    sweep(bp.frequency, t, 400 * v.p, 2600 * v.p, 0.45 * v.s);
    v.noise('pink', t, 0.85 * v.s, bp);
  }

  /**
   * The game's very last shot is in the air: a ~1.8 s rising tension sting. A noise riser and a
   * tremolo string cluster climbing a fifth over accelerating heartbeat thumps, landing on an
   * unresolved suspended chord (the resolution is the impact itself). Centred.
   */
  lastShot(): void {
    const v = this.s.voice({ group: 'chime', gain: 0.6, send: 0.45 });
    const t = v.t;
    const rise = 1.5;
    noiseBurst(v, 'pink', t, 0.35, rise * 0.9, 0.35, 'bandpass', 300, 5200, 1.6);
    const g = v.gain(0);
    ahr(g.gain, t, 0.13, rise, 0.15, 0.45);
    const trem = v.gain(0.75, g);
    const lp = v.filter('lowpass', 700, 1.4, trem);
    sweep(lp.frequency, t, 700, 3600, rise);
    for (const [n, det] of [[57, -9], [57, 9], [64, -6], [69, 5]] as const) {
      const o = v.osc('sawtooth', midiHz(n) * v.p, t, rise + 0.7, lp);
      o.detune.value = det;
      sweep(o.frequency, t, midiHz(n) * v.p, midiHz(n + 7) * v.p, rise);
    }
    const lfo = v.lfo(5, 0.25, trem.gain, t, rise + 0.7);
    sweep(lfo.frequency, t, 5, 15, rise);
    // Heartbeat: thumps closing in on the downbeat.
    let tb = t;
    for (let i = 0, gap = 0.42; i < 6; i++, gap *= 0.72) {
      drop(v, tb, 0.55 + i * 0.06, 95, 42, 0.18);
      tb += gap;
    }
    // Suspended landing: sus4 bells + a soft cymbal swell, left hanging.
    const tl = t + rise;
    for (const n of [69, 74, 76, 81]) bell(v, midiHz(n + 7), tl, 0.07, 1.1, 2.0, 0.7);
    noiseBurst(v, 'white', tl - 0.5, 0.1, 0.5, 0.6, 'highpass', 6000, 9000, 0.5);
  }

  /** A player with nothing left to fire is skipped: a soft brush and two muted falling notes. */
  turnSkip(x: number): void {
    const v = this.s.voice({ group: 'chime', x, gain: 0.65, send: 0.35 });
    const t = v.t;
    noiseBurst(v, 'pink', t, 0.2, 0.06, 0.28, 'bandpass', 2400, 700, 1.4);
    tone(v, 'sine', midiHz(76), t + 0.05, 0.12, 0.006, 0.22, 2400);
    tone(v, 'sine', midiHz(71), t + 0.17, 0.11, 0.006, 0.4, 2000);
    tone(v, 'triangle', midiHz(59), t + 0.17, 0.05, 0.01, 0.4, 900);
  }

  turnChime(player: 0 | 1, cpu: boolean): void {
    const v = this.s.voice({ group: 'chime', gain: cpu ? 0.55 : 0.7, send: 0.45 });
    // Player 0 (Azure) rises to the fifth; player 1 (Blaze) a fourth lower and falls to the third.
    const notes = player === 0 ? [76, 83] : [71, 67];
    bell(v, midiHz(notes[0]), v.t, 0.14, 0.8, 2.0, 0.8);
    bell(v, midiHz(notes[1]), v.t + 0.09, 0.14, 1.1, 2.0, 0.7);
    tone(v, 'sine', midiHz(notes[1] - 24), v.t + 0.09, 0.06, 0.01, 0.6);
  }

  /** Soft mechanical tick while the CPU swings its barrel. */
  aimTick(angle: number, power: boolean): void {
    const v = this.s.voice({ group: 'tick', gain: 0.18 });
    const f = power ? 1700 : 900 + angle * 6;
    tone(v, 'triangle', vary(f, 0.02), v.t, 0.25, 0.001, 0.025);
    noiseBurst(v, 'white', v.t, 0.08, 0.0005, 0.012, 'highpass', 6000, 6000);
  }

  weaponSelect(): void {
    const v = this.s.voice({ group: 'ui', gain: 0.4, send: 0.08 });
    const t = v.t;
    noiseBurst(v, 'white', t, 0.4, 0.001, 0.02, 'bandpass', 3000, 2500, 3);
    tone(v, 'triangle', vary(420, 0.03), t, 0.12, 0.001, 0.05);
    noiseBurst(v, 'white', t + 0.07, 0.5, 0.001, 0.03, 'bandpass', 2000, 1600, 3); // chamber locks
    tone(v, 'triangle', vary(280, 0.03), t + 0.07, 0.15, 0.001, 0.07);
  }

  /** Engine start rev or stop hiss. */
  drive(x: number, moving: boolean): void {
    const v = this.s.voice({ group: 'sfx', x, gain: 0.35 });
    const t = v.t;
    if (moving) {
      const g = v.gain(0);
      perc(g.gain, t, 0.4, 0.05, 0.3);
      const o = v.osc('sawtooth', 40 * v.p, t, 0.4, v.filter('lowpass', 500, 2, g));
      sweep(o.frequency, t, 40 * v.p, 80 * v.p, 0.2);
    } else {
      noiseBurst(v, 'white', t, 0.15, 0.01, 0.25, 'highpass', 4000, 6000, 0.7); // brake hiss
      drop(v, t, 0.2, 90, 50, 0.15);
    }
  }

  // ---- stingers -----------------------------------------------------------------------

  /** Soft synth-brass note: detuned saws through an enveloped lowpass. */
  private brass(v: Voice, f: number, t: number, dur: number, gain: number): void {
    f *= v.p;
    const g = v.gain(0);
    ahr(g.gain, t, gain, 0.04, dur, 0.5);
    const lp = v.filter('lowpass', 600, 1.5, g);
    lp.frequency.setValueAtTime(500, t);
    lp.frequency.linearRampToValueAtTime(Math.min(f * 6, 5000), t + 0.06);
    lp.frequency.exponentialRampToValueAtTime(Math.min(f * 2.5, 2500), t + 0.06 + dur);
    v.osc('sawtooth', f * semi(-0.07), t, dur + 0.6, lp);
    v.osc('sawtooth', f * semi(0.07), t, dur + 0.6, lp);
    v.osc('triangle', f / 2, t, dur + 0.6, lp);
  }

  /**
   * Game-end stinger by result. win: rising brass run into a major bloom with bell sparkle; lose:
   * falling minor brass over a sinking sub; draw: a two-chord sus cadence that lands on an open fifth
   * (neither major nor minor); duel (two humans / no single point of view): an impartial heraldic
   * fanfare (repeated-note call, fourth/fifth leaps, bright chord, no personal triumph or sorrow).
   */
  stinger(kind: EndResult): void {
    const v = this.s.voice({ group: 'held', gain: 0.55, send: 0.5 });
    const t = v.t + 0.05;
    if (kind === 'win') {
      const run = [60, 64, 67, 72];
      const step = 0.11;
      run.forEach((n, i) => this.brass(v, midiHz(n), t + i * step, 0.08, 0.16));
      const tc = t + run.length * step;
      for (const n of [60, 64, 67, 72, 76]) this.brass(v, midiHz(n), tc, 1.2, 0.12);
      for (let i = 0; i < 8; i++) bell(v, midiHz(84 + [0, 4, 7, 12, 16, 19, 24, 28][i]), tc + 0.04 + i * 0.06, 0.06, 0.9, 2.0, 0.8);
      noiseBurst(v, 'white', tc, 0.12, 0.01, 1.6, 'highpass', 7000, 5000, 0.5); // cymbal air
      drop(v, tc, 0.5, 110, 50, 0.4);
    } else if (kind === 'lose') {
      const run = [67, 63, 60];
      run.forEach((n, i) => this.brass(v, midiHz(n), t + i * 0.22, 0.16, 0.13));
      const tc = t + run.length * 0.22;
      for (const n of [48, 55, 60, 63]) this.brass(v, midiHz(n), tc, 1.3, 0.1);
      const o = tone(v, 'sine', midiHz(43), tc, 0.25, 0.05, 1.6);
      sweep(o.frequency, tc, midiHz(43) * v.p, midiHz(36) * v.p, 1.5);
    } else if (kind === 'draw') {
      for (const n of [57, 62, 67]) this.brass(v, midiHz(n), t, 0.5, 0.1);
      const tc = t + 0.62;
      for (const n of [55, 62, 67, 74]) this.brass(v, midiHz(n), tc, 1.2, 0.1);
      drop(v, tc, 0.3, 98, 49, 0.6, 0.02);
      bell(v, midiHz(79), tc + 0.08, 0.06, 1.4, 2.0, 0.6);
      bell(v, midiHz(86), tc + 0.2, 0.04, 1.2, 2.0, 0.5);
    } else {
      const call: [number, number][] = [[67, 0], [67, 0.1], [67, 0.2], [72, 0.34], [67, 0.6], [72, 0.72]];
      for (const [n, dt] of call) this.brass(v, midiHz(n), t + dt, 0.07, 0.15);
      drop(v, t + 0.34, 0.35, 120, 60, 0.2);
      const tc = t + 0.9;
      for (const n of [60, 67, 72, 76, 79]) this.brass(v, midiHz(n), tc, 1.2, 0.11);
      drop(v, tc, 0.5, 110, 50, 0.4);
      for (let i = 0; i < 5; i++) bell(v, midiHz([84, 91, 96, 91, 100][i]), tc + 0.05 + i * 0.09, 0.05, 0.9, 2.0, 0.7);
      noiseBurst(v, 'white', tc, 0.1, 0.01, 1.4, 'highpass', 7000, 5000, 0.5);
    }
  }

  roundStart(): void {
    const v = this.s.voice({ group: 'sfx', gain: 0.35, send: 0.5 });
    const t = v.t;
    noiseBurst(v, 'pink', t, 0.5, 0.6, 0.5, 'bandpass', 300, 3000, 1.5); // riser
    bell(v, midiHz(74), t + 0.6, 0.1, 1.2, 2.0, 0.8);
    bell(v, midiHz(81), t + 0.6, 0.08, 1.2, 2.0, 0.8);
  }

  // ---- UI -----------------------------------------------------------------------------

  ui(sound: UiSound): void {
    const v = this.s.voice({ group: 'ui', gain: 0.5, send: sound === 'hover' || sound === 'tick' ? 0 : 0.12 });
    const t = v.t;
    switch (sound) {
      case 'hover':
        tone(v, 'sine', vary(2100, 0.02), t, 0.035, 0.004, 0.035);
        break;
      case 'tick':
        tone(v, 'triangle', vary(1900, 0.03), t, 0.07, 0.001, 0.018);
        break;
      case 'click':
        noiseBurst(v, 'white', t, 0.18, 0.0005, 0.012, 'bandpass', 4200, 3500, 2);
        sweep(tone(v, 'sine', 1150, t, 0.16, 0.002, 0.05).frequency, t, 1150 * v.p, 820 * v.p, 0.04);
        break;
      case 'select':
        tone(v, 'sine', midiHz(81), t, 0.12, 0.003, 0.08);
        bell(v, midiHz(88), t + 0.055, 0.08, 0.3, 2.0, 0.5);
        break;
      case 'confirm':
        bell(v, midiHz(79), t, 0.1, 0.4, 2.0, 0.6);
        bell(v, midiHz(86), t + 0.07, 0.1, 0.55, 2.0, 0.6);
        noiseBurst(v, 'white', t, 0.1, 0.0005, 0.01, 'bandpass', 4200, 3500, 2);
        break;
      case 'back':
        tone(v, 'sine', midiHz(84), t, 0.11, 0.003, 0.07);
        tone(v, 'sine', midiHz(77), t + 0.06, 0.1, 0.003, 0.12);
        break;
      case 'toggle':
        noiseBurst(v, 'white', t, 0.16, 0.0005, 0.01, 'bandpass', 3000, 3000, 2);
        tone(v, 'triangle', vary(1320, 0.02), t, 0.1, 0.002, 0.04);
        noiseBurst(v, 'white', t + 0.035, 0.12, 0.0005, 0.01, 'bandpass', 5000, 5000, 2);
        break;
      case 'open': {
        noiseBurst(v, 'pink', t, 0.14, 0.05, 0.12, 'bandpass', 800, 3200, 1.6);
        sweep(tone(v, 'sine', 600, t, 0.08, 0.02, 0.12).frequency, t, 600 * v.p, 1100 * v.p, 0.1);
        break;
      }
      case 'close': {
        noiseBurst(v, 'pink', t, 0.12, 0.03, 0.12, 'bandpass', 2800, 700, 1.6);
        sweep(tone(v, 'sine', 1000, t, 0.07, 0.01, 0.12).frequency, t, 1000 * v.p, 560 * v.p, 0.1);
        break;
      }
      case 'error':
        tone(v, 'square', 196, t, 0.07, 0.004, 0.08, 900);
        tone(v, 'square', 185, t + 0.11, 0.07, 0.004, 0.12, 900);
        break;
      case 'start': {
        noiseBurst(v, 'pink', t, 0.25, 0.25, 0.3, 'bandpass', 400, 4000, 1.4);
        const notes = [69, 74, 78, 81, 86];
        for (let i = 0; i < notes.length; i++) bell(v, midiHz(notes[i]), t + 0.08 + i * 0.045, 0.09, 0.9, 2.0, 0.7);
        drop(v, t + 0.28, 0.35, 120, 50, 0.3);
        break;
      }
    }
  }
}
