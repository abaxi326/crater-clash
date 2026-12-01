/**
 * Continuous sounds driven from GameState each frame: falling-shell whistles (2 voices), tank engine,
 * drill grind, wind bed (silent when wind is off; a howl joins at gale strength), collapsing-dirt rumble, lava sizzle, the
 * comet's tail hiss, the Seeker's targeting-laser hum, the Acid Flask's bubbling and the Caldera's volcanic rumble; in Gravity Well games a deep-space
 * ambience bed and a gravity "pull" hum that swells while a shell is in a body's grip. Each loop builds its graph lazily when
 * it becomes audible and tears it down after a short silence, so idle loops cost nothing.
 * Parameter updates are thresholded (no AudioParam spam, no per-frame allocation).
 */
import { MAX_WIND } from '../core/constants.ts';
import { bodyAccel } from '../core/gravity.ts';
import { clamp, smoothstep, type Vec2 } from '../core/math.ts';
import type { GameState, GravityBody } from '../core/types.ts';
import { panForX, type NoiseKind, type Synth } from './synth.ts';

/** Gravity Well whistle: audible from this speed (px/s), full level at WHISTLE_SPACE_FULL. */
const WHISTLE_SPACE_MIN = 240;
const WHISTLE_SPACE_FULL = 720;
/** Body pull (px/s²) below PULL_FLOOR is silent; PULL_FLOOR + PULL_SPAN is a full-strength hum. */
const PULL_FLOOR = 140;
const PULL_SPAN = 2300;
/** Comet tail hiss: audible from COMET_MIN px/s, full and brightest at COMET_FULL (slingshot speeds). */
const COMET_MIN = 120;
const COMET_FULL = 1300;

/** A smoothed AudioParam target that only touches the param when the target moves noticeably. */
class Smooth {
  private last = Number.NaN;
  param: AudioParam | null = null;
  private readonly eps: number;
  private readonly tc: number;
  constructor(eps: number, tc: number) {
    this.eps = eps;
    this.tc = tc;
  }
  set(value: number, now: number, tc = this.tc): void {
    if (!this.param) return;
    if (Math.abs(value - this.last) <= this.eps * Math.max(1, Math.abs(this.last))) return;
    this.last = value;
    this.param.cancelScheduledValues(now);
    this.param.setTargetAtTime(value, now, tc);
  }
  bind(p: AudioParam | null, initial: number): void {
    this.param = p;
    this.last = initial;
    if (p) p.value = initial;
  }
}

type Builder = (l: Loop) => void;

class Loop {
  readonly synth: Synth;
  private readonly dest: AudioNode;
  private readonly builder: Builder;
  private nodes: AudioNode[] = [];
  private sources: AudioScheduledSourceNode[] = [];
  out: GainNode | null = null;
  readonly gain = new Smooth(0.02, 0.08);
  readonly pan = new Smooth(0.02, 0.1);
  /** Named modulation targets (frequencies etc.) bound by the builder. */
  readonly a = new Smooth(0.004, 0.06);
  readonly b = new Smooth(0.004, 0.06);
  readonly c = new Smooth(0.01, 0.06);
  readonly d = new Smooth(0.01, 0.08);
  private silentFor = 0;

  constructor(synth: Synth, dest: AudioNode, builder: Builder) {
    this.synth = synth;
    this.dest = dest;
    this.builder = builder;
  }

  get live(): boolean {
    return this.out !== null;
  }

  // ---- builder helpers ----
  node<T extends AudioNode>(n: T, to: AudioNode | AudioParam | null): T {
    this.nodes.push(n);
    if (to instanceof AudioNode) n.connect(to);
    else if (to) n.connect(to);
    return n;
  }
  g(value: number, to: AudioNode | AudioParam | null): GainNode {
    const n = this.node(this.synth.ctx.createGain(), to);
    n.gain.value = value;
    return n;
  }
  f(type: BiquadFilterType, freq: number, q: number, to: AudioNode): BiquadFilterNode {
    const n = this.node(this.synth.ctx.createBiquadFilter(), to);
    n.type = type;
    n.frequency.value = freq;
    n.Q.value = q;
    return n;
  }
  osc(type: OscillatorType, freq: number, to: AudioNode | AudioParam): OscillatorNode {
    const o = this.node(this.synth.ctx.createOscillator(), to);
    o.type = type;
    o.frequency.value = freq;
    o.start();
    this.sources.push(o);
    return o;
  }
  noise(kind: NoiseKind, to: AudioNode, rate = 1): AudioBufferSourceNode {
    const s = this.node(this.synth.ctx.createBufferSource(), to);
    s.buffer = this.synth.buffer(kind);
    s.loop = true;
    s.playbackRate.value = rate;
    s.start(0, Math.random() * 1.5);
    this.sources.push(s);
    return s;
  }

  private build(): void {
    const ctx = this.synth.ctx;
    const pan = ctx.createStereoPanner();
    pan.connect(this.dest);
    this.nodes.push(pan);
    this.out = this.g(0, pan);
    this.gain.bind(this.out.gain, 0);
    this.pan.bind(pan.pan, 0);
    this.builder(this);
  }

  private teardown(): void {
    for (const s of this.sources) {
      try { s.stop(); } catch { /* ignore */ }
    }
    for (const n of this.nodes) n.disconnect();
    this.nodes.length = 0;
    this.sources.length = 0;
    this.out = null;
    this.gain.bind(null, 0);
    this.pan.bind(null, 0);
    this.a.bind(null, 0);
    this.b.bind(null, 0);
    this.c.bind(null, 0);
    this.d.bind(null, 0);
  }

  /** Sets the loudness target; returns true when the graph is live and modulation should be updated. */
  level(target: number, dt: number, now: number, tc?: number): boolean {
    if (target > 0.001) {
      this.silentFor = 0;
      if (!this.out) this.build();
    } else if (this.out) {
      this.silentFor += dt;
      if (this.silentFor > 1.5) {
        this.teardown();
        return false;
      }
    }
    if (!this.out) return false;
    this.gain.set(target, now, tc);
    return true;
  }

  setX(x: number, now: number): void {
    this.pan.set(panForX(x), now);
  }

  kill(): void {
    if (this.out) this.teardown();
  }
}

// -------------------------------------------------------------------------------------------
// The loop set
// -------------------------------------------------------------------------------------------

export class Loops {
  private readonly synth: Synth;
  private readonly whistles: [Loop, Loop];
  private readonly whistleId = [-1, -1];
  private readonly engine: Loop;
  private readonly drill: Loop;
  private readonly wind: Loop;
  private readonly dirt: Loop;
  private readonly sizzle: Loop;
  private readonly space: Loop;
  private readonly pull: Loop;
  private readonly comet: Loop;
  private readonly laser: Loop;
  private readonly acid: Loop;
  private readonly erupt: Loop;
  private readonly acc: Vec2 = { x: 0, y: 0 };
  private readonly all: readonly Loop[];
  /** Dirt rumble energy (fed by dirtFall events, decays). */
  private dirtEnergy = 0;
  private dirtX = 960;
  /** Drill flag from events (covers the gap before the sim switches projectile mode). */
  drillFlag = false;
  drillX = 960;
  /** Seconds left in which Meteor Rain meteors are voiced by their own spawn whistles, not the flight whistles. */
  meteorQuiet = 0;
  private time = 0;

  constructor(synth: Synth) {
    this.synth = synth;
    const sfx = synth.sfxIn;
    const amb = synth.ambIn;

    const whistle = (l: Loop): void => {
      const out = l.out as GainNode;
      const o = l.osc('sine', 1800, out);
      const o2 = l.osc('sine', 3600, l.g(0.12, out));
      l.a.bind(o.frequency, 1800);
      l.b.bind(o2.frequency, 3600);
      // Gentle vibrato and an airy breath band tracking the tone.
      const vib = l.g(14, null);
      vib.connect(o.detune);
      vib.connect(o2.detune);
      l.osc('sine', 5.5 + Math.random(), vib);
      const bp = l.f('bandpass', 1800, 5, l.g(0.9, out));
      l.noise('white', bp);
      l.c.bind(bp.frequency, 1800);
    };
    this.whistles = [new Loop(synth, sfx, whistle), new Loop(synth, sfx, whistle)];

    this.engine = new Loop(synth, sfx, l => {
      const out = l.out as GainNode;
      const lp = l.f('lowpass', 320, 2, out);
      const o1 = l.osc('sawtooth', 42, lp);
      const o2 = l.osc('square', 63, l.g(0.4, lp));
      l.a.bind(o1.frequency, 42);
      l.b.bind(o2.frequency, 63);
      // Tread clatter: rubble grains gated by a square LFO at tread rate.
      const clatter = l.g(0.5, out);
      l.noise('rubble', l.f('bandpass', 900, 1.2, l.g(0.9, clatter)), 1.4);
      const lfo = l.osc('square', 11, l.g(0.45, clatter.gain));
      l.c.bind(lfo.frequency, 11);
      l.osc('sine', 7, l.g(4, o1.frequency));
    });

    this.drill = new Loop(synth, sfx, l => {
      const out = l.out as GainNode;
      const saw = l.osc('sawtooth', 92, l.f('bandpass', 900, 2, l.g(0.5, out)));
      l.a.bind(saw.frequency, 92);
      const grind = l.g(0.5, out);
      l.noise('white', l.f('bandpass', 2300, 3, grind));
      l.osc('square', 23, l.g(0.45, grind.gain));
      l.noise('rubble', l.f('lowpass', 700, 0.8, l.g(1.2, out)), 1.6);
      l.osc('sine', 3.2, l.g(9, saw.frequency));
    });

    this.wind = new Loop(synth, amb, l => {
      const out = l.out as GainNode;
      const bp = l.f('bandpass', 400, 0.7, out);
      l.noise('pink', bp);
      l.a.bind(bp.frequency, 400);
      const hiss = l.g(0, out);
      const bp2 = l.f('bandpass', 900, 9, hiss);
      l.noise('white', bp2);
      l.b.bind(bp2.frequency, 900);
      l.c.bind(hiss.gain, 0);
      // Strong wind: a hollow whistling howl riding the gusts (silent below gale strength).
      const howl = l.g(0, out);
      l.d.bind(howl.gain, 0);
      const hb = l.f('bandpass', 620, 14, howl);
      l.noise('pink', hb);
      l.osc('sine', 0.37, l.g(160, hb.frequency));
    });

    this.dirt = new Loop(synth, sfx, l => {
      const out = l.out as GainNode;
      l.noise('brown', l.f('lowpass', 240, 0.8, out));
      l.noise('rubble', l.f('bandpass', 650, 0.9, l.g(0.9, out)), 0.9);
    });

    this.sizzle = new Loop(synth, sfx, l => {
      const out = l.out as GainNode;
      l.noise('white', l.f('highpass', 4200, 0.6, l.g(0.35, out)));
      l.noise('crackle', l.f('highpass', 2400, 0.7, out), 0.8);
    });
    // Deep space: a dark sub rumble, a faint high "starfield" hiss and two slowly beating low sines.
    this.space = new Loop(synth, amb, l => {
      const out = l.out as GainNode;
      l.noise('brown', l.f('lowpass', 130, 0.7, out));
      const hiss = l.f('bandpass', 6200, 1.6, l.g(0.05, out));
      l.noise('white', hiss);
      l.osc('sine', 0.05, l.g(1800, hiss.frequency));
      const drone = l.g(0.3, out);
      l.osc('sine', 41.2, drone);
      l.osc('sine', 41.2 * 1.5 + 0.13, l.g(0.35, drone));
      l.osc('sine', 0.09, l.g(0.12, drone.gain));
    });

    // Gravity pull: a dark resonant hum that "wubs" faster and rises as a shell falls deeper into a well.
    this.pull = new Loop(synth, sfx, l => {
      const out = l.out as GainNode;
      const trem = l.g(0.6, out);
      const lp = l.f('lowpass', 420, 4, trem);
      const o1 = l.osc('triangle', 62, lp);
      const o2 = l.osc('sine', 124.5, l.g(0.45, lp));
      l.a.bind(o1.frequency, 62);
      l.b.bind(o2.frequency, 124.5);
      const lfo = l.osc('sine', 3, l.g(0.4, trem.gain));
      l.c.bind(lfo.frequency, 3);
      l.noise('pink', l.f('bandpass', 260, 3, l.g(0.35, trem)));
    });
    // Comet tail: a whooshing ion-tail hiss (band rising with speed), a high airy fizz and a faint
    // glassy shimmer, all brightening as the comet accelerates. It replaces the shell whistle for comets.
    this.comet = new Loop(synth, sfx, l => {
      const out = l.out as GainNode;
      const bp = l.f('bandpass', 1200, 0.9, out);
      l.noise('pink', bp, 1.1);
      l.a.bind(bp.frequency, 1200);
      const air = l.g(0.35, out);
      l.noise('white', l.f('highpass', 5200, 0.6, air));
      // Gusting: a slow random-ish flutter on the hiss so the tail sounds alive, not static.
      l.osc('sine', 3.7, l.g(0.18, air.gain));
      const sh = l.g(0, out);
      l.b.bind(sh.gain, 0);
      const trem = l.g(0.6, sh);
      l.osc('sine', 13, l.g(0.4, trem.gain));
      const o1 = l.osc('sine', 2900, trem);
      const o2 = l.osc('sine', 2900 * 1.498, l.g(0.5, trem));
      l.c.bind(o1.frequency, 2900); // the fifth above stays put: the beating between them glitters
      l.osc('sine', 0.31, l.g(9, o2.detune));
    });
    // Seeker targeting laser: a thin, glassy hum with an electric buzz; its pitch climbs as the missile
    // closes on the rival (a = tone, b = band, c = buzz rate).
    this.laser = new Loop(synth, sfx, l => {
      const out = l.out as GainNode;
      const buzz = l.g(0.65, out);
      const lfo = l.osc('square', 60, l.g(0.35, buzz.gain));
      l.c.bind(lfo.frequency, 60);
      const bp = l.f('bandpass', 2400, 5, buzz);
      l.b.bind(bp.frequency, 2400);
      const o = l.osc('square', 1200, bp);
      const o2 = l.osc('sine', 2400, l.g(0.35, out));
      l.a.bind(o.frequency, 1200);
      l.osc('sine', 6, l.g(10, o.detune));
      o2.detune.value = 9;
      l.d.bind(o2.frequency, 2400);
    });
    // Acid: a caustic bed of slow crackle "bubbles" through a low band and a thin sizzle on top.
    this.acid = new Loop(synth, sfx, l => {
      const out = l.out as GainNode;
      l.noise('crackle', l.f('bandpass', 650, 1.6, l.g(1.4, out)), 0.32);
      const fizz = l.g(0.3, out);
      l.noise('white', l.f('highpass', 5600, 0.6, fizz));
      l.c.bind(fizz.gain, 0.3);
      l.noise('crackle', l.f('highpass', 3600, 0.7, l.g(0.35, out)), 1.1);
    });
    // Caldera: a volcanic rumble (dark brown roar, a groaning sub that wanders) and a lava gurgle.
    this.erupt = new Loop(synth, sfx, l => {
      const out = l.out as GainNode;
      const lp = l.f('lowpass', 170, 1.2, out);
      l.noise('brown', lp);
      l.a.bind(lp.frequency, 170);
      const groan = l.f('lowpass', 140, 2, l.g(0.35, out));
      const o = l.osc('sawtooth', 34, groan);
      l.osc('sine', 0.7, l.g(4, o.frequency));
      l.noise('crackle', l.f('bandpass', 480, 1.4, l.g(0.9, out)), 0.25);
    });
    this.all = [this.whistles[0], this.whistles[1], this.engine, this.drill, this.wind, this.dirt, this.sizzle, this.space, this.pull, this.comet, this.laser, this.acid, this.erupt];
  }

  addDirt(x0: number, x1: number, amount: number): void {
    this.dirtEnergy = Math.min(1.2, this.dirtEnergy + clamp(amount / 900, 0.05, 0.6));
    this.dirtX = (x0 + x1) / 2;
  }

  private findProjectile(state: GameState | null, id: number): GameState['projectiles'][number] | null {
    if (!state || id < 0) return null;
    const ps = state.projectiles;
    for (let i = 0; i < ps.length; i++) if (ps[i].id === id) return ps[i];
    return null;
  }

  update(dt: number, state: GameState | null, pitch: number): void {
    const now = this.synth.now;
    this.time += dt;
    this.meteorQuiet = Math.max(0, this.meteorQuiet - dt);
    const ps = state ? state.projectiles : null;

    // --- Whistles: the two fastest-descending projectiles (sticky assignment by id). ---
    // With celestial bodies shells climb, curve and orbit, so they whistle by speed, not descent.
    const bodies: readonly GravityBody[] = state && state.bodies ? state.bodies : [];
    const space = bodies.length > 0;
    const lo = space ? WHISTLE_SPACE_MIN : 160;
    let idA = -1, idB = -1, vA = 0, vB = 0;
    if (ps) {
      for (let i = 0; i < ps.length; i++) {
        const p = ps[i];
        const v = space ? Math.hypot(p.vx, p.vy) : p.vy;
        if (v < lo || p.mode === 'drill' || p.weapon === 'comet') continue;
        if (p.weapon === 'meteor' && (p.mode === 'meteor' || p.fragment || this.meteorQuiet > 0)) continue; // voiced by meteorSpawn
        if (v > vA) { idB = idA; vB = vA; idA = p.id; vA = v; } else if (v > vB) { idB = p.id; vB = v; }
      }
    }
    // Keep a channel on the projectile it already follows to avoid pitch jumps.
    if (this.whistleId[0] === idB || this.whistleId[1] === idA) {
      this.whistleId[0] = idB; this.whistleId[1] = idA;
    } else {
      this.whistleId[0] = idA; this.whistleId[1] = idB;
    }
    for (let k = 0; k < 2; k++) {
      const p = this.findProjectile(state, this.whistleId[k]);
      const loop = this.whistles[k];
      const sp = p && space ? Math.hypot(p.vx, p.vy) : 0;
      const lvl = !p ? 0 : space
        ? smoothstep(WHISTLE_SPACE_MIN, WHISTLE_SPACE_FULL, sp) * smoothstep(0.15, 0.6, p.age) * (p.fragment ? 0.04 : 0.075)
        : smoothstep(160, 460, p.vy) * (p.fragment ? 0.05 : 0.09);
      if (loop.level(lvl, dt, now, lvl > 0 ? 0.06 : 0.04) && p) {
        // Classic falling-shell glide: high near the apex, lower as it speeds up. In space the tone
        // tracks speed instead (slingshots audibly accelerate) and bends up while a body pulls hard.
        const f = space
          ? clamp(560 + sp * 1.3, 560, 2700) * (1 + 0.16 * this.pullAt(bodies, p.x, p.y)) * pitch
          : clamp(2500 - p.vy * 1.45, 780, 2500) * pitch;
        loop.a.set(f, now);
        loop.b.set(f * 2.01, now);
        loop.c.set(f, now);
        loop.setX(p.x, now);
      }
    }

    // --- Gravity pull hum: the shell most in a body's grip, panned to that body. ---
    let pullN = 0, pullX = 0;
    if (space && ps) {
      for (let i = 0; i < ps.length; i++) {
        const p = ps[i];
        if (p.mode === 'drill') continue;
        const k = this.pullAt(bodies, p.x, p.y) * (p.fragment ? 0.6 : 1);
        if (k > pullN) { pullN = k; pullX = p.x; }
      }
    }
    if (this.pull.level(pullN > 0.02 ? Math.pow(pullN, 1.3) * 0.2 : 0, dt, now, pullN > 0.02 ? 0.08 : 0.25) && pullN > 0) {
      this.pull.a.set((52 + 70 * pullN) * pitch, now);
      this.pull.b.set((104 + 140 * pullN) * 1.004 * pitch, now);
      this.pull.c.set((2 + 11 * pullN) * pitch, now);
      this.pull.setX(pullX, now);
    }

    // --- Comet tail: the fastest comet in flight. ---
    let cometSp = 0, cometP: GameState['projectiles'][number] | null = null;
    if (ps) {
      for (let i = 0; i < ps.length; i++) {
        const p = ps[i];
        if (p.weapon !== 'comet' || p.mode === 'drill') continue;
        const v = Math.hypot(p.vx, p.vy);
        if (v > cometSp || !cometP) { cometSp = v; cometP = p; }
      }
    }
    const ck = cometP ? smoothstep(COMET_MIN, COMET_FULL, cometSp) : 0;
    const cLvl = cometP ? (0.025 + 0.12 * Math.pow(ck, 0.8)) * smoothstep(0, 0.25, cometP.age) * (cometP.fragment ? 0.5 : 1) : 0;
    if (this.comet.level(cLvl, dt, now, cLvl > 0 ? 0.05 : 0.12) && cometP) {
      this.comet.a.set((700 + 5200 * ck) * pitch, now);
      this.comet.b.set(0.04 + 0.1 * ck, now);
      this.comet.c.set((2600 + 1400 * ck) * pitch, now);
      this.comet.setX(cometP.x, now);
    }

    // --- Seeker targeting laser: a homing Seeker, pitch rising as it closes on the rival. ---
    let seeker: GameState['projectiles'][number] | null = null;
    if (ps) for (let i = 0; i < ps.length; i++) if (ps[i].weapon === 'seeker' && ps[i].mode === 'homing') { seeker = ps[i]; break; }
    let close = 0, laserX = 960;
    if (seeker && state) {
      const tgt = state.tanks[seeker.owner === 0 ? 1 : 0];
      const dist = Math.hypot(tgt.x - seeker.x, tgt.y - seeker.y);
      close = 1 - smoothstep(60, 900, dist);
      laserX = (seeker.x + tgt.x) / 2;
    }
    if (this.laser.level(seeker ? 0.045 + 0.04 * close : 0, dt, now, seeker ? 0.04 : 0.06) && seeker) {
      const f = (1150 + 900 * close * close) * pitch;
      this.laser.a.set(f, now);
      this.laser.b.set(f * 2, now);
      this.laser.c.set(55 + 70 * close, now);
      this.laser.d.set(f * 2.003, now);
      this.laser.setX(laserX, now);
    }

    // --- Acid: bubbling and fizzing while any acid is eating, fading as it is spent. ---
    let acidK = 0, acidX = 0, acidN = 0;
    let eruptK = 0, eruptX = 0;
    if (state) {
      for (const h of state.hazards) {
        if (h.kind === 'acid') {
          const left = h.life > 0 ? clamp(1 - h.age / h.life, 0, 1) : 1;
          acidK = Math.max(acidK, 0.35 + 0.65 * left);
          acidX += h.x;
          acidN++;
        } else if (h.kind === 'eruption') {
          const left = h.life > 0 ? clamp(1 - h.age / h.life, 0, 1) : 1;
          const k = smoothstep(0, 0.3, h.age) * (0.45 + 0.55 * Math.sqrt(left));
          if (k > eruptK) { eruptK = k; eruptX = h.x; }
        }
      }
    }
    const bub = 0.8 + 0.2 * Math.sin(this.time * 5.3) * Math.sin(this.time * 2.1 + 0.7);
    if (this.acid.level(acidN > 0 ? 0.2 * acidK * bub : 0, dt, now, acidN > 0 ? 0.1 : 0.35) && acidN > 0) {
      this.acid.c.set(0.15 + 0.25 * acidK, now);
      this.acid.setX(acidX / acidN, now);
    }
    if (this.erupt.level(eruptK > 0 ? 0.32 * eruptK : 0, dt, now, eruptK > 0 ? 0.15 : 0.5) && eruptK > 0) {
      this.erupt.a.set((130 + 180 * eruptK + 40 * Math.sin(this.time * 3.1)) * pitch, now);
      this.erupt.setX(eruptX, now);
    }

    // --- Deep-space ambience bed (Gravity Well battlefields; there is no wind in space). ---
    this.space.level(space ? 0.11 : 0, dt, now, 1.2);

    // --- Engine: any tank driving. ---
    let driveX = -1;
    if (state) for (const t of state.tanks) if (t.alive && t.moveDir !== 0) driveX = t.x;
    if (this.engine.level(driveX >= 0 ? 0.32 : 0, dt, now, driveX >= 0 ? 0.06 : 0.12) && driveX >= 0) {
      this.engine.a.set(46 * pitch, now);
      this.engine.b.set(69 * pitch, now);
      this.engine.c.set(11 * pitch, now);
      this.engine.setX(driveX, now);
    }

    // --- Drill: a projectile in drill mode (or the event flag while a projectile exists). ---
    let drillX = -1;
    if (ps) for (const p of ps) if (p.mode === 'drill') drillX = p.x;
    if (drillX < 0 && this.drillFlag && ps && ps.length > 0) drillX = this.drillX;
    if (drillX < 0) this.drillFlag = false;
    if (this.drill.level(drillX >= 0 ? 0.5 : 0, dt, now, drillX >= 0 ? 0.03 : 0.08)) {
      this.drill.a.set((88 + Math.sin(this.time * 9) * 6) * pitch, now);
      if (drillX >= 0) this.drill.setX(drillX, now);
    }

    // --- Wind bed: level and brightness proportional to |wind|, with slow gusts. ---
    // Silent when wind is off (Settings) and in space; otherwise it follows the strength of the wind.
    const windOn = state !== null && state.config.mode !== 'gravity' && (state.config.wind ?? 'off') !== 'off';
    const w = windOn && state ? clamp(Math.abs(state.wind) / MAX_WIND, 0, 1) : 0;
    const gust = 0.78 + 0.22 * Math.sin(this.time * 0.63) * Math.sin(this.time * 0.21 + 1.3);
    if (this.wind.level(w > 0.005 ? Math.pow(w, 1.15) * 0.2 * gust : 0, dt, now, 0.5)) {
      this.wind.a.set((260 + w * 700 * gust) * pitch, now);
      this.wind.b.set((700 + w * 900 * gust) * pitch, now);
      this.wind.c.set(w * w * 0.35 * gust, now);
      this.wind.d.set(smoothstep(0.5, 1, w) * 0.5 * gust * gust, now);
      this.wind.pan.set(state ? Math.sign(state.wind) * 0.25 : 0, now);
    }

    // --- Collapsing dirt rumble. ---
    this.dirtEnergy = Math.max(0, this.dirtEnergy - dt * 1.6);
    if (this.dirt.level(this.dirtEnergy > 0.01 ? Math.min(1, this.dirtEnergy) * 0.45 : 0, dt, now, 0.07)) {
      this.dirt.setX(this.dirtX, now);
    }

    // --- Lava sizzle bed. ---
    let lava = 0, lx = 0;
    if (state) for (const h of state.hazards) if (h.kind === 'lava') { lava++; lx += h.x; }
    const flicker = 0.75 + Math.random() * 0.25;
    if (this.sizzle.level(lava > 0 ? Math.min(1, lava / 10) * 0.18 * flicker : 0, dt, now, 0.1) && lava > 0) {
      this.sizzle.setX(lx / lava, now);
    }
  }

  /** How hard the bodies pull at (x, y), 0..1 (perceptual: weak far field ≈ 0, near a surface ≈ 1). */
  private pullAt(bodies: readonly GravityBody[], x: number, y: number): number {
    if (bodies.length === 0) return 0;
    const a = bodyAccel(bodies, x, y, this.acc);
    return Math.sqrt(clamp((Math.hypot(a.x, a.y) - PULL_FLOOR) / PULL_SPAN, 0, 1));
  }

  /** Silence everything immediately (round start / teardown). */
  reset(): void {
    for (const l of this.all) l.kill();
    this.dirtEnergy = 0;
    this.drillFlag = false;
  }

  /** Names of the live loops (debug). */
  liveNames(): string[] {
    const names = ['whistleA', 'whistleB', 'engine', 'drill', 'wind', 'dirt', 'sizzle', 'space', 'pull', 'comet', 'laser', 'acid', 'erupt'];
    const out: string[] = [];
    for (let i = 0; i < this.all.length; i++) if (this.all[i].live) out.push(names[i] ?? String(i));
    return out;
  }

  /** Number of live loops (debug). */
  liveCount(): number {
    let n = 0;
    for (const l of this.all) if (l.live) n++;
    return n;
  }
}
