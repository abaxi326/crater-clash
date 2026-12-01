/**
 * Celestial bodies (Gravity Well mode): lit rotating planets with atmospheres, banded gas giants
 * with storms and rings, cratered moons and a black hole with an accretion disk. Static parts are
 * baked per body when a game starts (sync); per frame only a cheap rotation update and sprite
 * blits run. Also draws the gravity-field hint shown while a human aims, and a 2D stand-in for
 * gravitational lensing when post-processing is off.
 */
import { hexToRgb, rgba } from '../core/color.ts';
import { MAX_BODY_ACCEL, SLINGSHOT_RANGE } from '../core/constants.ts';
import type { GameEvent } from '../core/events.ts';
import { surfacePull } from '../core/gravity.ts';
import { TAU, clamp, clamp01 } from '../core/math.ts';
import type { Quality } from '../core/settings.ts';
import type { GravityBody } from '../core/types.ts';
import type { ViewInfo } from '../contracts.ts';
import { BlackHoleSprites } from './bodies/blackHole.ts';
import { assignLooks, bodyLook, type BodyLook } from './bodies/looks.ts';
import { ringHalfHeight, ringsJob, type RingSprites } from './bodies/rings.ts';
import { SphereSprite } from './bodies/sphere.ts';
import { surfaceJob } from './bodies/surfaces.ts';

/** Sprite px per world unit by quality. */
const SPRITE_SCALE: Record<Quality, number> = { high: 1.8, medium: 1.4, low: 1 };
const HALO: Record<string, number> = { gas: 1.22, moon: 1.12 };
const FLASH_LIFE = 0.7;
/** Per-frame time budget for baking body sprites after a game starts (ms). */
const BAKE_BUDGET_MS = 5;
/**
 * During the intro (the camera is still dropping the tanks in) bakes get a larger budget and may
 * run several canvas-heavy steps per frame, so every body is ready before the first aim.
 */
export const INTRO_BAKE_BUDGET_MS = 24;
const INTRO_HEAVY_STEPS = 3;
/** Fade-in of the cheap placeholder shown while a body's sprites are still baking (s). */
const PLACEHOLDER_FADE_S = 0.3;

interface Entry {
  body: GravityBody;
  look: BodyLook;
  sphere: SphereSprite | null;
  rings: RingSprites | null;
  hole: BlackHoleSprites | null;
  /** Surface pull (px/s²) and field-hint geometry. */
  pull: number;
  reach: number;
  rings3: number;
  hintRgb: string;
  /** World units the visible body reaches above its centre (halo, rings, accretion disk). */
  above: number;
  /** bodyImpact flash 0..1 and slingshot pulse 0..1. */
  flash: number;
  pulse: number;
  /** Sprites baked (incrementally over frames after a game starts) and fade-in 0..1. */
  ready: boolean;
  /** Baked canvases already drawn once off-view, so their first on-screen use costs nothing extra. */
  warmed: boolean;
  appear: number;
  /** Fade-in 0..1 of the placeholder disc drawn until the sprites are ready (cross-fades into them). */
  ph: number;
  /** Pending incremental bake (yields true to end the frame after a canvas-heavy step). */
  job: Generator<boolean | void, void, void> | null;
}

export class BodyRenderer {
  private entries: Entry[] = [];
  private source: readonly GravityBody[] | null = null;
  private key = '';
  private quality: Quality = 'high';
  /** Build time of the last sync in ms (diagnostics). */
  buildMs = 0;

  get count(): number {
    return this.entries.length;
  }

  /** Rebuilds sprites when the body set changes (game start). Cheap when unchanged. */
  sync(bodies: readonly GravityBody[], quality: Quality): void {
    // Same array, same size and same first body: nothing changed (bodies are fixed for a game).
    if (bodies === this.source && bodies.length === this.entries.length
      && (bodies.length === 0 || this.entries[0].body === bodies[0])) return;
    const key = bodies.map(b => `${b.id}:${b.kind}:${b.seed}:${b.x}:${b.y}:${b.radius}:${b.ring ? 1 : 0}`).join('|') + `@${quality}`;
    this.source = bodies;
    if (key === this.key) {
      for (let i = 0; i < bodies.length; i++) this.entries[i].body = bodies[i];
      return;
    }
    this.key = key;
    this.quality = quality;
    assignLooks(bodies);
    this.entries = bodies.map(b => this.entry(b));
    this.buildMs = 0;
  }

  /**
   * Advances pending bakes for up to `budgetMs` (every stage is sliced, so a game start never
   * hitches); returns false once every body is ready.
   */
  bakeNext(budgetMs = BAKE_BUDGET_MS, heavySteps = 1): boolean {
    const t0 = performance.now(), deadline = t0 + budgetMs;
    let heavy = 0;
    try {
      for (;;) {
        const en = this.nextPending();
        if (!en) return false;
        try {
          en.job ??= this.bake(en);
          const r = en.job.next();
          if (r.done) { en.job = null; en.ready = true; }
          // A canvas-heavy step ends the frame: its GPU raster lands on this frame's flush.
          else if (r.value === true && ++heavy >= heavySteps) break;
        } catch (e) {
          en.job = null;
          en.ready = en.warmed = true; // never retry a failing body every frame
          throw e;
        }
        if (performance.now() >= deadline) break;
      }
    } finally {
      this.buildMs += performance.now() - t0;
    }
    return this.entries.some(e => !e.ready);
  }

  /**
   * The body to bake next: the one already in progress, else the largest pending one (a gas giant
   * dominates the view and the flow lines converging on it; small moons can wait a moment).
   */
  private nextPending(): Entry | null {
    let best: Entry | null = null;
    for (const en of this.entries) {
      if (en.ready) continue;
      if (en.job) return en;
      if (!best || en.body.radius > best.body.radius) best = en;
    }
    return best;
  }

  /** Bakes every pending body immediately (screenshots, tests). */
  bakeAll(): void {
    while (this.bakeNext(1e9)) { /* empty */ }
    for (const en of this.entries) en.warmed = true;
  }

  /** Forces a rebuild on the next sync (e.g. quality tier change). */
  invalidate(): void {
    this.source = null;
    this.key = '';
  }

  /** One body's bake as a sliced job: surface map → sphere tables → rings, or the black hole layers. */
  private *bake(en: Entry): Generator<boolean | void, void, void> {
    const b = en.body, look = en.look;
    const ss = SPRITE_SCALE[this.quality];
    if (b.kind === 'blackHole') {
      const hole = new BlackHoleSprites(b.seed, b.radius, b.tilt, ss);
      for (const _ of hole.build()) yield true;
      en.hole = hole;
      return;
    }
    const map = yield* surfaceJob(look, b.seed, b.radius, ss);
    const sphere = new SphereSprite(look, map, b.radius, ss, HALO[look.style] ?? 1.3);
    yield* sphere.build();
    en.sphere = sphere;
    yield true;
    if (b.ring && look.ringRamp.length) {
      const job = ringsJob(look.ringRamp, b.seed, b.radius, b.tilt, ss);
      for (;;) {
        const r = job.next();
        if (r.done) { en.rings = r.value; break; }
        yield true;
      }
    }
  }

  /**
   * Draws every freshly baked sprite once at 1×1 px (call in device space before the sky covers
   * it). The sprite's pending raster then lands on this frame's flush instead of the frame the body
   * fades in, alongside the first composite of every other new canvas.
   */
  warm(ctx: CanvasRenderingContext2D): void {
    for (const en of this.entries) {
      if (!en.ready || en.warmed) continue;
      en.warmed = true;
      const list: HTMLCanvasElement[] = en.hole ? en.hole.sprites() : [];
      if (en.sphere) list.push(en.sphere.canvas);
      if (en.rings) list.push(en.rings.back, en.rings.front);
      for (const c of list) ctx.drawImage(c, 0, 0, 1, 1);
    }
  }

  private entry(b: GravityBody): Entry {
    const look = bodyLook(b);
    const pull = surfacePull(b);
    // Field-hint reach: where the pull falls to about half the asteroid's surface gravity.
    const reach = clamp(Math.sqrt(b.mu / 110), b.radius * 2.4, b.radius + 340);
    const rings3 = Math.round(clamp(4 + pull / 1500, 5, 10));
    const [r, g, bl] = hexToRgb(look.hint);
    let above: number;
    if (b.kind === 'blackHole') {
      // Photon ring / lensed halo, or the bright inner disk when it is tilted up.
      above = Math.max(b.radius * 1.7, b.radius * 3.5 * Math.hypot(Math.sin(b.tilt * 0.6), 0.24 * Math.cos(b.tilt * 0.6)));
    } else {
      above = b.radius * (HALO[look.style] ?? 1.3);
      if (b.ring && look.ringRamp.length) above = Math.max(above, ringHalfHeight(b.seed, b.radius, b.tilt));
    }
    return {
      body: b, look, sphere: null, rings: null, hole: null, pull, reach, rings3, hintRgb: `${r},${g},${bl}`, above,
      flash: 0, pulse: 0, ready: false, warmed: false, appear: 0, ph: 0, job: null,
    };
  }

  /** Topmost world y any body's visuals reach (+Infinity for none); the camera keeps it below the HUD. */
  visualTop(): number {
    let top = Infinity;
    for (const en of this.entries) top = Math.min(top, en.body.y - en.above);
    return top;
  }

  /** Lowest world y of the bodies' solid look (globe or rings, not the faint halo); -Infinity for none. */
  visualBottom(): number {
    let bottom = -Infinity;
    for (const en of this.entries) {
      const b = en.body;
      const reach = b.ring ? Math.max(b.radius * 1.12, ringHalfHeight(b.seed, b.radius, b.tilt)) : b.radius * (b.kind === 'blackHole' ? 1.7 : 1.12);
      bottom = Math.max(bottom, b.y + reach);
    }
    return bottom;
  }

  handleEvent(e: GameEvent): void {
    if (e.type !== 'bodyImpact' && e.type !== 'slingshot') return;
    for (const en of this.entries) {
      if (en.body.id !== e.bodyId) continue;
      if (e.type === 'bodyImpact') en.flash = 1;
      else en.pulse = 1;
    }
  }

  /** Per-frame update; `intro` = the round intro is playing (bakes get the larger budget). */
  update(dt: number, intro = false): void {
    if (this.entries.some(e => !e.ready)) {
      if (intro) this.bakeNext(INTRO_BAKE_BUDGET_MS, INTRO_HEAVY_STEPS);
      else this.bakeNext();
    }
    for (const en of this.entries) {
      en.ph = Math.min(1, en.ph + dt / PLACEHOLDER_FADE_S);
      if (en.ready && en.warmed) en.appear = Math.min(1, en.appear + dt / 0.45);
      en.flash = Math.max(0, en.flash - dt / FLASH_LIFE);
      en.pulse = Math.max(0, en.pulse - dt / 0.9);
    }
  }

  /** Draws every body in world space. `lensFallback` adds the 2D lensing stand-in for black holes. */
  draw(ctx: CanvasRenderingContext2D, view: ViewInfo, lensFallback: boolean): void {
    const time = view.time;
    for (const en of this.entries) {
      const b = en.body;
      const ext = (en.hole?.extent ?? en.rings?.extent ?? en.sphere?.extent ?? b.radius) * 1.6;
      if (b.x + ext < view.left || b.x - ext > view.right || b.y + ext < view.top || b.y - ext > view.bottom) continue;
      // Until its sprites are baked (and while they fade in) a body shows a cheap lit disc, so
      // the sky is never empty where the flow lines converge.
      const pa = en.ph * (1 - en.appear * en.appear);
      if (pa > 0.004) this.drawPlaceholder(ctx, en, pa);
      if (!en.ready || en.appear <= 0) continue;
      const fade = en.appear < 1;
      if (fade) { ctx.save(); ctx.globalAlpha = en.appear * en.appear; }
      if (en.hole) this.drawHole(ctx, en, time, lensFallback, view.reducedMotion);
      else this.drawSphere(ctx, en, time, view.reducedMotion);
      if (fade) ctx.restore();
      if (en.flash > 0) this.drawFlash(ctx, en);
      if (en.pulse > 0) this.drawPulse(ctx, en);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  private drawSphere(ctx: CanvasRenderingContext2D, en: Entry, time: number, reduced: boolean): void {
    const b = en.body, sp = en.sphere;
    if (!sp) return;
    sp.update((reduced ? 0 : time * en.look.spin) + (b.seed % 1000) / 1000);
    if (en.rings) {
      const E = en.rings.extent;
      ctx.drawImage(en.rings.back, b.x - E, b.y - E, E * 2, E * 2);
    }
    const E = sp.extent;
    ctx.drawImage(sp.canvas, b.x - E, b.y - E, E * 2, E * 2);
    if (en.rings) {
      this.drawRingShadow(ctx, en, en.rings);
      const R = en.rings.extent;
      ctx.drawImage(en.rings.front, b.x - R, b.y - R, R * 2, R * 2);
    }
  }

  /**
   * Stand-in while the sprites bake: a radial-gradient globe in the body's palette lit from the
   * upper left with a soft atmosphere, or a black disc with a thin photon ring for a black hole.
   */
  private drawPlaceholder(ctx: CanvasRenderingContext2D, en: Entry, alpha: number): void {
    const b = en.body, r = b.radius, look = en.look;
    ctx.save();
    ctx.globalAlpha = alpha;
    if (b.kind === 'blackHole') {
      const dark = ctx.createRadialGradient(b.x, b.y, r, b.x, b.y, r * 3);
      dark.addColorStop(0, 'rgba(0,0,0,0.55)');
      dark.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = dark;
      ctx.beginPath();
      ctx.arc(b.x, b.y, r * 3, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#000000';
      ctx.beginPath();
      ctx.arc(b.x, b.y, r, 0, TAU);
      ctx.fill();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = 'rgba(255,214,170,0.7)';
      ctx.lineWidth = Math.max(1, r * 0.1);
      ctx.beginPath();
      ctx.arc(b.x, b.y, r * 1.06, 0, TAU);
      ctx.stroke();
    } else {
      const css = (c: readonly number[], a = 1): string => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
      const ramp = look.ramp, n = ramp.length;
      // Emissive worlds (lava, city lights) read by their glow: lean the globe toward it.
      const lean = (c: readonly number[], k: number): number[] => (look.emit ? c.map((v, i) => v + ((look.emit as readonly number[])[i] - v) * k) : [...c]);
      const hi = lean(ramp[Math.min(n - 1, Math.floor(n * 0.75))] ?? look.atmo, 0.35);
      const mid = lean(look.ocean ? look.ocean[1] : ramp[Math.floor(n * 0.5)] ?? look.atmo, 0.3);
      const lo = ramp[0] ?? look.atmo;
      const haloR = r * (HALO[look.style] ?? 1.3);
      const atmo = ctx.createRadialGradient(b.x, b.y, r * 0.95, b.x, b.y, haloR);
      atmo.addColorStop(0, css(look.atmo, 0.5 * Math.min(1, Math.max(0.4, look.atmoStrength))));
      atmo.addColorStop(1, css(look.atmo, 0));
      ctx.fillStyle = atmo;
      ctx.beginPath();
      ctx.arc(b.x, b.y, haloR, 0, TAU);
      ctx.fill();
      const lx = b.x - r * 0.35, ly = b.y - r * 0.4;
      const globe = ctx.createRadialGradient(lx, ly, r * 0.05, b.x, b.y, r);
      globe.addColorStop(0, css(hi));
      globe.addColorStop(0.45, css(mid));
      globe.addColorStop(0.85, css(lo.map(v => v * 0.45)));
      globe.addColorStop(1, css(lo.map(v => v * 0.2)));
      ctx.fillStyle = globe;
      ctx.beginPath();
      ctx.arc(b.x, b.y, r, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  /** Thin shadow band the rings cast on the planet face (light from above-left → band sits below the ring). */
  private drawRingShadow(ctx: CanvasRenderingContext2D, en: Entry, rings: RingSprites): void {
    const b = en.body;
    ctx.save();
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.radius - 0.3, 0, TAU);
    ctx.clip();
    ctx.translate(b.x, b.y + b.radius * 0.1);
    ctx.rotate(rings.tilt);
    ctx.scale(1, rings.squash);
    ctx.strokeStyle = 'rgba(4,4,12,0.32)';
    ctx.lineWidth = (rings.outer - rings.inner) * 0.85;
    ctx.beginPath();
    ctx.arc(0, 0, (rings.inner + rings.outer) / 2, 0.05 * Math.PI, 0.95 * Math.PI);
    ctx.stroke();
    ctx.restore();
  }

  private drawHole(ctx: CanvasRenderingContext2D, en: Entry, time: number, lensFallback: boolean, reduced: boolean): void {
    const b = en.body, h = en.hole;
    if (!h) return;
    const r = b.radius;
    // Gravitational darkening of the sky around the hole (stronger without the lens shader).
    const dark = ctx.createRadialGradient(b.x, b.y, r, b.x, b.y, r * (lensFallback ? 4.2 : 3));
    dark.addColorStop(0, `rgba(0,0,0,${lensFallback ? 0.85 : 0.55})`);
    dark.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = dark;
    ctx.beginPath();
    ctx.arc(b.x, b.y, r * (lensFallback ? 4.2 : 3), 0, TAU);
    ctx.fill();
    if (lensFallback) {
      // Einstein ring: faint lensed starlight hugging the dark halo.
      ctx.globalCompositeOperation = 'lighter';
      const er = ctx.createRadialGradient(b.x, b.y, r * 2.1, b.x, b.y, r * 3.4);
      er.addColorStop(0, 'rgba(210,200,255,0)');
      er.addColorStop(0.35, 'rgba(225,215,255,0.14)');
      er.addColorStop(1, 'rgba(210,200,255,0)');
      ctx.fillStyle = er;
      ctx.beginPath();
      ctx.arc(b.x, b.y, r * 3.4, 0, TAU);
      ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
    }
    const angle = reduced ? 0 : time * 0.9;
    const fa = en.appear * en.appear;
    const glow = (0.92 + 0.08 * Math.sin(time * 2.3) + en.pulse * 0.25) * fa;
    h.drawGlow(ctx, b.x, b.y, (lensFallback ? 0.9 : 0.6) * glow);
    h.drawHalf(ctx, b.x, b.y, angle, false, glow);
    ctx.globalAlpha = fa;
    h.drawCore(ctx, b.x, b.y);
    h.drawHalf(ctx, b.x, b.y, angle, true, glow);
  }

  /** Slingshot: a ripple expands from the slingshot range so players see the swing-by register. */
  private drawPulse(ctx: CanvasRenderingContext2D, en: Entry): void {
    const b = en.body, k = 1 - en.pulse;
    const r = b.radius * SLINGSHOT_RANGE * (1 + k * 0.7);
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = `rgba(${en.hintRgb},${(en.pulse * en.pulse * 0.55).toFixed(3)})`;
    ctx.lineWidth = 1 + 3 * en.pulse;
    ctx.beginPath();
    ctx.arc(b.x, b.y, r, 0, TAU);
    ctx.stroke();
    ctx.globalCompositeOperation = 'source-over';
  }

  private drawFlash(ctx: CanvasRenderingContext2D, en: Entry): void {
    const b = en.body, f = en.flash * en.flash;
    const R = b.radius * (1.25 + (1 - en.flash) * 0.6);
    const g = ctx.createRadialGradient(b.x, b.y, b.radius * 0.6, b.x, b.y, R);
    g.addColorStop(0, `rgba(${en.hintRgb},0)`);
    g.addColorStop(0.55, `rgba(${en.hintRgb},${0.55 * f})`);
    g.addColorStop(1, `rgba(${en.hintRgb},0)`);
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(b.x, b.y, R, 0, TAU);
    ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
  }

  /**
   * Gravity-field hint: faint rings drifting inward (spacing tightens toward the body, more and
   * faster rings for stronger pull) plus a dotted slingshot-range circle. `alpha` 0..1.
   */
  drawField(ctx: CanvasRenderingContext2D, view: ViewInfo, alpha: number): void {
    if (alpha <= 0.01 || !this.entries.length) return;
    const ui = clamp(view.dpr / view.scale, 0.8, 2.6);
    const time = view.reducedMotion ? 0 : view.time;
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (const en of this.entries) {
      const b = en.body;
      const inner = b.kind === 'blackHole' ? b.radius * 1.6 : b.radius * 1.12;
      const span = en.reach - inner;
      const strength = clamp01(en.pull / MAX_BODY_ACCEL);
      const speed = 0.16 + 0.3 * strength;
      const n = en.rings3;
      const boost = 1 + en.pulse * 1.5;
      for (let k = 0; k < n; k++) {
        const u = (k / n + time * speed) % 1;
        const r = inner + span * Math.pow(1 - u, 1.7);
        const a = Math.sin(Math.PI * u) ** 1.5 * (0.1 + 0.18 * u) * alpha * boost;
        if (a < 0.004) continue;
        ctx.strokeStyle = `rgba(${en.hintRgb},${Math.min(1, a).toFixed(3)})`;
        ctx.lineWidth = (0.9 + 1.1 * u) * ui;
        ctx.beginPath();
        ctx.arc(b.x, b.y, r, 0, TAU);
        ctx.stroke();
      }
      // Soft well glow and the slingshot range.
      const g = ctx.createRadialGradient(b.x, b.y, inner, b.x, b.y, en.reach);
      g.addColorStop(0, `rgba(${en.hintRgb},${(0.07 * alpha).toFixed(3)})`);
      g.addColorStop(1, `rgba(${en.hintRgb},0)`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(b.x, b.y, en.reach, 0, TAU);
      ctx.fill();
      const sr = b.radius * SLINGSHOT_RANGE;
      ctx.setLineDash([2 * ui, 7 * ui]);
      ctx.lineDashOffset = -time * 14 * ui;
      ctx.strokeStyle = `rgba(${en.hintRgb},${(0.32 * alpha).toFixed(3)})`;
      ctx.lineWidth = 1.4 * ui;
      ctx.beginPath();
      ctx.arc(b.x, b.y, Math.max(sr, inner + 4), 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.lineDashOffset = 0;
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }
}

/** Convenience for sandboxes / HUD: CSS colour of a body's hint hue. */
export function bodyHintColor(b: GravityBody, alpha = 1): string {
  return rgba(bodyLook(b).hint, alpha);
}
