/**
 * Effects system: particles, explosions, weapon/event effects, hazard visuals, score popups,
 * burning tanks (flames while tank.burn > 0), cosmetic battle-wear emitters (smoke, sparks, smouldering
 * embers from tankWear(); never flames) and dynamic lights. Event-driven spawning (fx/events.ts, fx/explosions.ts), per-frame hazard and
 * ambient emission, pooled storage everywhere so steady-state frames allocate nothing.
 */
import type { FxApi, FxHooks, LightSource, ViewInfo } from '../contracts.ts';
import type { GameEvent } from '../core/events.ts';
import type { Quality } from '../core/settings.ts';
import type { GameState, TankState } from '../core/types.ts';
import { TANK_SCALE as S } from '../core/constants.ts';
import { hullPoint } from '../core/geometry.ts';
import { clamp01 } from '../core/math.ts';
import { tankWear } from '../core/rules.ts';
import { LAYER_BACK, LAYER_FRONT, P_DUST, P_FIRE, P_SMOKE, F_SMOKE_TAIL } from './particles.ts';
import { E_BOLT, E_FIREBALL, E_TEXT, drawEffect, jaggedLine, type Effect } from './fx/effects.ts';
import { handleEvent, updateFinalShot, type EventCtx } from './fx/events.ts';
import { ScorePopups } from './fx/popups.ts';
import { drawHazards, hazardLights, updateHazards } from './fx/hazards.ts';
import { Kit, rr } from './fx/kit.ts';
import { CometTracker } from './fx/comet.ts';
import { SkillCallouts } from './fx/skill.ts';
import { TextLayout } from './fx/layout.ts';
import { E_HAZE, TEXT_SLAM, textRise } from './fx/effects.ts';
import { shapeEnv } from './fx/shapes.ts';
import { hazardHazes } from './fx/hazards2.ts';
import { resetWeaponFx } from './fx/weaponEvents.ts';
import { heatHaze, MAX_HAZES } from './postfx.ts';

const CAPACITY: Record<Quality, number> = { high: 3500, medium: 1800, low: 700 };
const SPAWN_SCALE: Record<Quality, number> = { high: 1, medium: 0.62, low: 0.32 };
const MAX_LIGHTS = 16;
const MAX_CANDIDATES = 96;
/** Sim seconds before a delayed floating text shows during which it already reserves its layout spot. */
const PENDING_TEXT = 0.5;

/**
 * Upper bound of a floating text's draw scale from now on (relative to e.r), see drawText():
 * a slam's spring 1 + amp·e^(−7k)·cos(15k) never exceeds 1 + amp·e^(−7k); a pop's ease-out-back
 * overshoots to 1.15 during its first 0.32 s. Monotone, so labels above settle smoothly.
 */
function textPeakScale(e: Effect): number {
  if (e.spr === TEXT_SLAM) return 1 + Math.max(0, e.amp) * Math.exp(-7 * clamp01((e.t - e.mark) / 0.5));
  return e.t < 0.32 ? 1.16 : 1;
}

export class Fx implements FxApi {
  private readonly k: Kit;
  private readonly ev: EventCtx;
  private quality: Quality = 'high';
  private state: GameState | null = null;
  private biome = '';
  private time = 0;

  // Ambient emission accumulators per tank: [smoke, smoulder, ember, spark, exhaust, tread, burn flame, burn smoke].
  private readonly acc = new Float32Array(16);

  // Light candidate storage (struct of arrays) and the pooled output list.
  private readonly cx = new Float32Array(MAX_CANDIDATES);
  private readonly cy = new Float32Array(MAX_CANDIDATES);
  private readonly cr = new Float32Array(MAX_CANDIDATES);
  private readonly ci = new Float32Array(MAX_CANDIDATES);
  private readonly cc: string[] = new Array<string>(MAX_CANDIDATES).fill('#ffffff');
  private readonly used = new Uint8Array(MAX_CANDIDATES);
  private nc = 0;
  private readonly lightPool: LightSource[] = [];
  private readonly lightOut: LightSource[] = [];
  private readonly pushLight = (x: number, y: number, r: number, c: string, i: number): void => {
    if (this.nc >= MAX_CANDIDATES || i <= 0.01) return;
    const n = this.nc++;
    this.cx[n] = x; this.cy[n] = y; this.cr[n] = r; this.ci[n] = i; this.cc[n] = c;
  };
  private readonly tickEffect = (e: Effect, dt: number): void => this.onEffectTick(e, dt);
  private readonly layout = new TextLayout();
  /** Real time of the last front draw (floating-text layout easing, callout animation). */
  private lastDraw = -1;
  /** Device px covered by the top HUD band (floating labels are kept below it). */
  private safeTop = 0;

  constructor(hooks: FxHooks) {
    this.k = new Kit(hooks, CAPACITY.high);
    this.ev = {
      k: this.k, now: 0, pops: new ScorePopups(), finalShot: -1, finalMiss: null,
      comet: new CometTracker(), skill: new SkillCallouts(), cinematicAt: -1e9,
    };
    for (let i = 0; i < MAX_LIGHTS; i++) this.lightPool.push({ x: 0, y: 0, radius: 0, color: '#ffffff', intensity: 0 });
  }

  /**
   * Height in device px of the top HUD band (camera.safeTop; 0 in attract or when unknown). Lifted
   * floating labels and skill callouts stay below it. Optional on FxApi; the renderer core calls it.
   */
  setSafeTop(devicePx: number): void {
    this.safeTop = Number.isFinite(devicePx) ? Math.max(0, devicePx) : 0;
  }

  setQuality(quality: Quality, reducedMotion: boolean): void {
    this.quality = quality;
    this.k.reducedMotion = reducedMotion;
    this.k.scale = SPAWN_SCALE[quality] * (reducedMotion ? 0.55 : 1);
    if (this.k.p.capacity !== CAPACITY[quality]) this.k.p.resize(CAPACITY[quality]);
  }

  clear(): void {
    this.k.clear();
    this.acc.fill(0);
    this.ev.pops.clear();
    this.ev.finalShot = -1;
    this.ev.finalMiss = null;
    this.ev.comet.clear();
    this.ev.skill.clear();
    this.ev.cinematicAt = -1e9;
    resetWeaponFx();
  }

  particleCount(): number {
    return this.k.p.count;
  }

  handleEvent(e: GameEvent, state: GameState): void {
    this.sync(state);
    this.ev.now = this.k.now;
    handleEvent(this.ev, e, state);
  }

  private sync(state: GameState): void {
    this.state = state;
    this.k.terrain = state.terrain;
    shapeEnv.terrain = state.terrain;
    if (state.biome !== this.biome) {
      this.biome = state.biome;
      this.k.setBiome(state.biome);
    }
  }

  update(dt: number, state: GameState): void {
    this.sync(state);
    if (dt <= 0) return;
    this.time += dt;
    const k = this.k;
    k.tick(dt);
    k.fx.update(dt, this.tickEffect);
    updateFinalShot(this.ev, state);
    this.ev.comet.update(state);
    updateHazards(k, state, dt);
    this.ambient(dt, state);
    k.p.update(dt, state.gravity, state.wind, state.terrain);
  }

  /** Per-effect behaviour while alive: bolt crackle. */
  private onEffectTick(e: Effect, dt: number): void {
    if (e.type !== E_BOLT) return;
    e.timer += dt;
    // Re-jitter a couple of times for a crackling, living bolt.
    if (e.pts && e.timer > 0.07 && e.t < e.life * 0.7 && ((e.timer / 0.07) | 0) !== ((e.timer - dt) / 0.07 | 0)) {
      e.n = jaggedLine(e.pts, e.x, e.y, e.w, e.h, e.r2, 1);
    }
  }

  // --- Ambient tank effects ----------------------------------------------------------------

  private ambient(dt: number, state: GameState): void {
    for (let i = 0; i < 2; i++) this.tankAmbient(dt, state.tanks[i], i * 8);
  }

  /** Particles owed to accumulator `slot` at `rate`/s, scaled by quality (but never below `minScale`). */
  private emit(slot: number, rate: number, dt: number, minScale = 0): number {
    const a = this.acc[slot] + rate * dt * Math.max(this.k.scale, minScale);
    const n = Math.floor(a);
    this.acc[slot] = a - n;
    return n;
  }

  private tankAmbient(dt: number, t: TankState, base: number): void {
    const k = this.k;
    // Hull-space offsets below are base units × S (TANK_SCALE) so they track the tank art.
    const top = hullPoint(t, 18 * S, 0);
    // On fire (tank.burn): flames engulf the hull for as long as the fire scores, fading over its last
    // half second. Wear below never draws flames, so fire on a tank always means points ticking. It tells
    // the player why the score keeps climbing, so low quality thins it far less than ambient effects.
    if (t.burn > 0) {
      const f = clamp01(t.burn / 0.5);
      for (let n = this.emit(base + 6, 44 * f, dt, 0.75); n > 0; n--) {
        const p = hullPoint(t, rr(2, 20) * S, rr(-26, 26) * S);
        this.flame(p.x, p.y, 1.1 + 0.5 * f);
        if ((n & 3) === 0) k.embers(p.x, p.y, 1, 90, k.emberOrange, 1, 4, 12 * S);
      }
      for (let n = this.emit(base + 7, 8 * f, dt, 0.6); n > 0; n--) {
        k.smoke(top.x + rr(-12, 12) * S, top.y - 14 * S, 1, 4, 18, 1.6, 40, true, 0.42);
      }
    }
    // Cosmetic battle wear (tanks are never destroyed): light smoke from 0.35, heavier smoke and
    // occasional sparks from 0.65, a smouldering glow (embers, dark smoke; no flames) from 0.85.
    const wear = tankWear(t);
    if (wear >= 0.35) {
      const heavy = wear >= 0.65;
      const sev = clamp01((wear - 0.35) / 0.65);
      for (let n = this.emit(base, 2.5 + sev * 7, dt); n > 0; n--) {
        k.smoke(top.x + rr(-8, 8) * S, top.y, 1, 3, 15 + sev * 14, 1.8 + sev * 1.2, 28, heavy, heavy ? 0.5 + sev * 0.12 : 0.38);
      }
    }
    if (wear >= 0.65) {
      for (let n = this.emit(base + 3, 0.5 + (wear - 0.65) * 2, dt); n > 0; n--) {
        const p = hullPoint(t, rr(6, 16) * S, rr(-20, 20) * S);
        k.sparks(p.x, p.y, 4, 80, 260, k.sparkGold, 0.35, 2, -Math.PI / 2, 1.2);
      }
    }
    if (wear >= 0.85) {
      const sev = clamp01((wear - 0.85) / 0.15);
      for (let n = this.emit(base + 1, 2 + sev * 2, dt); n > 0; n--) {
        k.smoke(top.x + rr(-6, 6) * S, top.y + 2 * S, 1, 3, 18 + sev * 8, 2.2, 30, true, 0.5);
      }
      for (let n = this.emit(base + 2, 2 + sev * 2.5, dt); n > 0; n--) k.embers(top.x, top.y, 1, 60, k.emberOrange, 1.2, 4, 8 * S);
    }
    if (t.moveDir !== 0 && !t.airborne) {
      // Exhaust from the rear deck (rear = away from where the barrel points).
      const facing = t.angle > 90 ? -1 : 1;
      for (let n = this.emit(base + 4, 12, dt); n > 0; n--) {
        const p = hullPoint(t, 16 * S, -facing * 24 * S);
        const j = k.p.spawn(P_SMOKE, p.x, p.y, -facing * rr(10, 30), rr(-30, -14), rr(0.6, 1), rr(6, 9), k.smokeDark[n & 3]);
        if (j >= 0) { k.p.s1[j] = k.p.s0[j] * 2.6; k.p.alpha[j] = 0.3; }
      }
      // Tread dust kicked from both ends, behind the tank.
      for (let n = this.emit(base + 5, 18, dt); n > 0; n--) {
        const end = (n & 1 ? 26 : -26) * S;
        const p = hullPoint(t, 1, end);
        const j = k.p.spawn(P_DUST, p.x, p.y, -t.moveDir * rr(20, 50) + Math.sign(end) * 6, rr(-26, -8), rr(0.5, 0.9), rr(8, 14), k.dust[n & 3]);
        if (j >= 0) { k.p.s1[j] = k.p.s0[j] * 2; k.p.alpha[j] = 0.35; k.p.layer[j] = LAYER_BACK; }
      }
    }
  }

  private flame(x: number, y: number, s: number): void {
    const j = this.k.p.spawn(P_FIRE, x, y, rr(-10, 10), rr(-80, -45), rr(0.35, 0.65), rr(13, 20) * s, 0);
    if (j >= 0) {
      this.k.p.s1[j] = this.k.p.s0[j] * 0.5;
      this.k.p.grav[j] = -0.1;
      this.k.p.wind[j] = 1;
      if (Math.random() < 0.3) this.k.p.flags[j] |= F_SMOKE_TAIL;
    }
  }

  // --- Drawing ---------------------------------------------------------------------------

  drawBack(ctx: CanvasRenderingContext2D, view: ViewInfo, _state: GameState): void {
    const m = 80;
    this.k.p.draw(ctx, LAYER_BACK, view.left - m, view.top - m, view.right + m, view.bottom + m);
    this.drawEffects(ctx, view, true);
  }

  drawFront(ctx: CanvasRenderingContext2D, view: ViewInfo, state: GameState): void {
    this.publishHaze(view, state);
    drawHazards(ctx, this.k, state, view);
    const m = 80;
    this.k.p.draw(ctx, LAYER_FRONT, view.left - m, view.top - m, view.right + m, view.bottom + m);
    const dt = this.lastDraw < 0 ? 0 : Math.min(0.1, Math.max(0, view.time - this.lastDraw));
    this.lastDraw = view.time;
    this.layoutTexts(view, dt);
    this.drawEffects(ctx, view, false);
    ctx.save();
    this.ev.skill.draw(ctx, this.k, view.time, dt);
    ctx.restore();
  }

  // --- Heat haze (post FX) --------------------------------------------------------------

  private hzView: ViewInfo | null = null;
  private readonly pushHaze = (x: number, y: number, r: number, s: number): void => {
    const v = this.hzView, hz = heatHaze;
    if (!v || hz.count >= MAX_HAZES || s <= 0.02) return;
    const w = v.right - v.left, h = v.bottom - v.top;
    if (w <= 0 || h <= 0) return;
    const u = (x - v.left) / w, vv = (y - v.top) / h, rr2 = r / h;
    if (u < -rr2 || u > 1 + rr2 || vv < -rr2 * 1.7 || vv > 1 + rr2 * 1.7) return;
    const i = hz.count++ * 4;
    hz.data[i] = u; hz.data[i + 1] = vv; hz.data[i + 2] = rr2; hz.data[i + 3] = Math.min(1, s);
  };

  /** Publishes this frame's heat-haze sources (hot blasts, vents, the firing sunbeam) to post FX. */
  private publishHaze(view: ViewInfo, state: GameState): void {
    const hz = heatHaze;
    hz.time = view.time;
    hz.count = 0;
    if (view.reducedMotion || view.quality === 'low') return;
    this.hzView = view;
    for (const e of this.k.fx.active) {
      if (e.type !== E_HAZE || e.delay > 0) continue;
      const t = e.t / e.life;
      this.pushHaze(e.x, e.y - e.r * 0.25 * t, e.r * (0.8 + 0.3 * t), e.a * (t < 0.08 ? t / 0.08 : 1) * (1 - t));
    }
    hazardHazes(this.k, state, this.pushHaze);
  }

  /** Stacks every visible floating text and skill callout so none overlap (see fx/layout.ts). */
  private layoutTexts(view: ViewInfo, dt: number): void {
    const lay = this.layout;
    lay.begin();
    const list = this.k.fx.active;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      // Texts about to appear (score popups, SO CLOSE) already claim their spot, so labels above make
      // room before they show instead of being overlapped by them.
      if (e.type !== E_TEXT || e.delay > PENDING_TEXT || !e.canvas) continue;
      // Bitmaps carry 10–18 units of padding for outline and glow; lay out the ink, not the pad.
      // Reserve the size the text can still reach: a slam starts oversized, a pop overshoots.
      const hh = e.h * e.r * 0.5 - 10;
      lay.add(e, e.x, e.y - textRise(e), e.w * e.r * 0.5 - 12, hh,
        e.t <= 0.04 && e.lift === 0, e.spr === TEXT_SLAM ? 0 : 1, false, hh * (textPeakScale(e) - 1));
    }
    this.ev.skill.layout(lay, view.time, this.k.reducedMotion);
    lay.solve(dt, view.top + this.safeTop / Math.max(1e-6, view.scale), view.left, view.right);
  }

  /** Shapes (additive), then normal-blend shapes, then floating text on top of everything. */
  private drawEffects(ctx: CanvasRenderingContext2D, view: ViewInfo, back: boolean): void {
    const list = this.k.fx.active;
    if (!list.length) return;
    ctx.save();
    // Normal-blend bodies first (fireball bodies, chunks), then the additive pass on top.
    ctx.globalCompositeOperation = 'source-over';
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (e.back !== back || e.type === E_TEXT) continue;
      if (e.normal || e.type === E_FIREBALL) drawEffect(ctx, e, view.time, 0);
    }
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (e.back !== back || e.normal) continue;
      drawEffect(ctx, e, view.time, 1);
    }
    if (!back) {
      ctx.globalCompositeOperation = 'source-over';
      for (let i = 0; i < list.length; i++) {
        const e = list[i];
        if (e.type === E_TEXT) drawEffect(ctx, e, view.time);
      }
    }
    ctx.restore();
  }

  // --- Lights --------------------------------------------------------------------------

  lights(): readonly LightSource[] {
    this.nc = 0;
    const push = this.pushLight;
    // Effects: lights decay with an ease-out over their life.
    for (const e of this.k.fx.active) {
      if (e.lightI <= 0 || e.delay > 0) continue;
      const t = clamp01(e.t / e.life);
      const f = (1 - t) * (1 - t);
      push(e.x, e.y, e.lightR * (0.7 + 0.3 * f), e.lightColor, e.lightI * f);
    }
    const s = this.state;
    if (s) {
      hazardLights(this.k, s, this.time, push);
      for (const t of s.tanks) {
        const p = hullPoint(t, 16 * S, 0);
        const fl = 0.75 + 0.25 * Math.sin(this.time * 17 + t.index * 3) * Math.sin(this.time * 7.3);
        // A tank on fire throws a big flickering glow; a smouldering wreck (wear ≥ 0.85) only a dull one.
        if (t.burn > 0) push(p.x, p.y, 130, '#ff7a24', 0.8 * clamp01(t.burn / 0.5) * fl);
        else if (tankWear(t) >= 0.85) push(p.x, p.y, 60, '#ff5a1f', 0.2 * (0.9 + 0.1 * fl));
      }
    }
    // Pick the strongest (intensity × radius) up to MAX_LIGHTS, strongest first.
    const n = this.nc;
    const used = this.used;
    used.fill(0, 0, n);
    const out = this.lightOut;
    out.length = 0;
    const max = Math.min(MAX_LIGHTS, n);
    for (let slot = 0; slot < max; slot++) {
      let best = -1, bestScore = -1;
      for (let i = 0; i < n; i++) {
        if (used[i]) continue;
        const sc = this.ci[i] * this.cr[i];
        if (sc > bestScore) { bestScore = sc; best = i; }
      }
      if (best < 0) break;
      used[best] = 1;
      const L = this.lightPool[slot];
      L.x = this.cx[best]; L.y = this.cy[best]; L.radius = this.cr[best]; L.color = this.cc[best]; L.intensity = this.ci[best];
      out.push(L);
    }
    return out;
  }

  /** Diagnostics for sandboxes / perf overlays. */
  debugStats(): { particles: number; capacity: number; effects: number; dropped: number; quality: Quality } {
    return { particles: this.k.p.count, capacity: this.k.p.capacity, effects: this.k.fx.active.length, dropped: this.k.p.dropped, quality: this.quality };
  }
}

