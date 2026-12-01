/**
 * Renderer composition. Owns the canvases, camera, terrain layer, decorations and overlay, and
 * drives the other render modules (background, tanks, entities, FX, post-processing), which are
 * injected through factories so the core can be exercised with stubs. `src/render/renderer.ts`
 * binds the real modules.
 */
import { BIOMES, type BiomeId } from '../../core/biomes.ts';
import { hexToRgb, rgba } from '../../core/color.ts';
import { SOLID_ALPHA } from '../../core/constants.ts';
import { DEFAULT_SETTINGS, type Quality, type Settings } from '../../core/settings.ts';
import { DEG, easeOutCubic, type Vec2 } from '../../core/math.ts';
import { TEAMS } from '../../core/teams.ts';
import { WEAPONS, type SoundProfile } from '../../core/weapons.ts';
import type { TimeControl } from '../../core/time.ts';
import type { GameEvent } from '../../core/events.ts';
import type { GameState, GravityBody, TerrainLayout } from '../../core/types.ts';
import type {
  BackgroundApi, EntityRendererApi, FxApi, FxHooks, GameApi, Lens, LightSource, PostFxApi, PostFxFrame,
  RenderFrame, RendererApi, RenderStats, Shockwave, TankDrawInfo, TankRendererApi, ViewInfo,
} from '../../contracts.ts';
import { BodyRenderer } from '../bodies.ts';
import { Camera } from '../camera.ts';
import { Decor, type Mat } from '../decor.ts';
import { FlowLines } from '../flowLines.ts';
import { Overlay } from '../overlay.ts';
import { TerrainLayer } from '../terrainLayer.ts';
import { LayoutThumbs } from './layoutThumb.ts';
import { AutoQuality } from './autoQuality.ts';
import { SafeArea } from './safeArea.ts';

/**
 * Optional extras the FX and entity modules may implement (duck-typed, so FxApi /
 * EntityRendererApi stay unchanged). See the integration notes in the class comment below.
 */
export interface RenderExtras {
  /**
   * Additive glow pass (world space, 'lighter' composite already set): drawn after the projectiles
   * and fx.drawFront, before weather and the overlay. For laser cores, tracer streaks, beam blooms:
   * anything that must stay luminous on top of smoke and debris.
   */
  drawGlow?(ctx: CanvasRenderingContext2D, view: ViewInfo, state: GameState): void;
  /** Extra dynamic lights (world space) that light the terrain, e.g. glowing projectiles or lasers. */
  lights?(): readonly LightSource[];
  /** Device px of the HUD's top band (0 in attract mode); floating labels stay below it. */
  setSafeTop?(devicePx: number): void;
  /**
   * World-space boxes of floating texts on screen (score popups, callouts): the overlay keeps the
   * active player's name tag off them. Writes up to out.length boxes, returns the count.
   */
  textBoxes?(out: TextBox[]): number;
}

/** A floating-text box in world units (centre and half extents). */
export interface TextBox {
  x: number;
  y: number;
  hw: number;
  hh: number;
}

/**
 * Heat haze for the post pass: a rising shimmer over a hot area. Same units as Lens (UV centre,
 * radius as a fraction of the canvas height). Delivered as PostFxFrameEx.heat.
 */
export interface HeatHaze {
  x: number;
  y: number;
  radius: number;
  /** 0..1 */
  strength: number;
}

/** PostFxFrame plus the optional heat-haze list (the post pass may ignore it). */
export type PostFxFrameEx = PostFxFrame & { heat?: readonly HeatHaze[] };

/** FxHooks plus renderer-core extras (the object passed to the FX module implements these too). */
export interface FxHooksEx extends FxHooks {
  /**
   * Heat haze at a world point: `radius` world units, `strength` 0..1, lasting `seconds` (eases in
   * over 0.15 s, fades over the last 40%). Rendered by the post pass; no-op without it or with
   * reduced motion.
   */
  heatHaze(x: number, y: number, radius: number, strength: number, seconds: number): void;
}

/** Constructors for the composed render modules. */
export interface RenderModules {
  background(): BackgroundApi;
  tanks(): TankRendererApi;
  entities(): EntityRendererApi;
  fx(hooks: FxHooks): FxApi;
  /** null when WebGL2 is unavailable. */
  postfx(): PostFxApi | null;
}

export interface RendererOptions {
  /** Override any module constructor (sandboxes inject stubs here). */
  factories?: Partial<RenderModules>;
}

const DPR_CAP: Record<Quality, number> = { high: 2, medium: 1.5, low: 1 };
const BLOOM_SCALE: Record<Quality, number> = { high: 1, medium: 0.85, low: 0.6 };
const GRAIN: Record<Quality, number> = { high: 0.055, medium: 0.045, low: 0.03 };
const TIERS: readonly Quality[] = ['low', 'medium', 'high'];
const SHOCK_LIFE = 0.7;
const MAX_SHOCKS = 8;
const MAX_LENSES = 4;
const MAX_HEAT = 6;
/** World units of air kept above the highest summit (rim light, grass, small decorations). */
const SUMMIT_AIR = 22;
/** Text boxes the overlay checks the name tag against. */
const MAX_TEXT_BOXES = 16;
const NO_BODIES: readonly GravityBody[] = [];
/** Firing recoil kick multiplier by the weapon's sound profile (a proxy for its heft). */
const KICK_WEIGHT: Partial<Record<SoundProfile, number>> = { heavy: 1.3, boom: 1.1, rumble: 1.2, pop: 0.8, chime: 0.7, zap: 0.85, hiss: 0.8 };
/**
 * Lens strength and influence radius (× body radius). Only black holes lens: the shader's falloff
 * peaks inside the body, so a planet-mass lens either stays sub-pixel or warps the planet's own
 * disc; gas giants therefore take no lens slot.
 */
const LENS = { strength: 0.6, reach: 7.5 } as const;

interface HeatState {
  active: boolean;
  x: number;
  y: number;
  radius: number;
  strength: number;
  age: number;
  life: number;
}

interface ShockState {
  active: boolean;
  x: number;
  y: number;
  age: number;
  strength: number;
}

/**
 * Integration extras (all optional, duck-typed): `RenderExtras` on the FX and entity modules (additive
 * glow pass, extra lights, safe top, text boxes), `FxHooksEx.heatHaze` on the hooks object, and
 * `PostFxFrameEx.heat` for the post pass. `thumbnail(biome, w, h, layout?)` previews a classic layout.
 */
export class RendererCore implements RendererApi {
  readonly hooks: FxHooksEx;

  private readonly stage: HTMLElement;
  private readonly time: TimeControl;
  private readonly scene: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly camera = new Camera();
  private readonly terrainLayer = new TerrainLayer();
  private readonly decor = new Decor();
  private readonly overlay = new Overlay();
  private readonly safeArea: SafeArea;
  private readonly bodies = new BodyRenderer();
  /** Gravity flow lines (Gravity Well games only). */
  private readonly flowLines = new FlowLines();
  /** 0..1, fades in while a human aims in a Gravity Well game (raises the flow-line intensity). */
  private fieldAlpha = 0;
  /** Current flow-line intensity: ~0.35 ambient, eased up to 1 while a human aims. */
  private flowIntensity = 0;
  /** Interspace: lowest solid rock row at round start (-Infinity with a floor); framed above the dock. */
  private rockKeel = -Infinity;
  /** Classic: highest summit (smallest y) and deepest open surface of the battlefield at round start. */
  private summitY = Infinity;
  private floorY = -Infinity;
  private readonly background: BackgroundApi;
  private readonly tankRenderer: TankRendererApi;
  private readonly entities: EntityRendererApi;
  private readonly fx: FxApi;
  private readonly makePostFx: () => PostFxApi | null;
  private postfx: PostFxApi | null = null;
  private postTried = false;
  private postActive = false;

  private settings: Settings = { ...DEFAULT_SETTINGS };
  private effective: Quality = 'high';
  private dpr = 1;
  private cssW = 1;
  private cssH = 1;
  private cw = 1;
  private ch = 1;
  private biomeId: BiomeId = 'verdant';
  private resizeObserver: ResizeObserver | null = null;
  private readonly onWindowResize = (): void => {
    this.resize();
    this.safeArea.invalidate();
  };

  // Feedback state (FxHooks).
  private flashR = 1;
  private flashG = 1;
  private flashB = 1;
  private flashAmount = 0;
  private chromaAmount = 0;
  private readonly shocks: ShockState[] = [];
  private readonly shockOut: Shockwave[] = [];
  private readonly lensOut: Lens[] = [];
  private readonly heat: HeatState[] = [];
  private readonly heatOut: HeatHaze[] = [];
  private readonly heatList: HeatHaze[] = [];
  private readonly textBoxes: TextBox[] = [];
  private readonly layoutThumbs: LayoutThumbs;

  // Per-frame scratch (reused; no allocations in the hot path).
  private readonly view: ViewInfo = {
    left: 0, top: 0, right: 0, bottom: 0, scale: 1, cw: 1, ch: 1, dpr: 1, time: 0, dt: 0, quality: 'high', reducedMotion: false,
  };
  private readonly mat: Mat = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  private readonly lightBuf: LightSource[] = [];
  private readonly tankInfo: TankDrawInfo = { team: TEAMS[0], active: false, aiming: false, time: 0, dt: 0, biome: 'verdant' };
  private readonly postFrame: PostFxFrame;
  private readonly tmpVec = { x: 0, y: 0 };
  private vignette: CanvasGradient | null = null;

  // Stats and adaptive quality.
  private fpsAvg = 60;
  private frameMsAvg = 0;
  private readonly auto = new AutoQuality();
  private readonly failed = new Set<string>();

  constructor(stage: HTMLElement, time: TimeControl, modules: RenderModules) {
    this.stage = stage;
    this.time = time;
    this.safeArea = new SafeArea(stage);
    this.scene = document.createElement('canvas');
    this.scene.className = 'cc-scene';
    styleCanvas(this.scene);
    const ctx = this.scene.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D is unavailable');
    this.ctx = ctx;
    for (let i = 0; i < MAX_SHOCKS; i++) {
      this.shocks.push({ active: false, x: 0, y: 0, age: 0, strength: 0 });
      this.shockOut.push({ x: 0, y: 0, radius: 0, width: 0, strength: 0 });
    }
    for (let i = 0; i < MAX_LENSES; i++) this.lensOut.push({ x: 0, y: 0, radius: 0, strength: 0 });
    for (let i = 0; i < MAX_HEAT; i++) {
      this.heat.push({ active: false, x: 0, y: 0, radius: 0, strength: 0, age: 0, life: 1 });
      this.heatOut.push({ x: 0, y: 0, radius: 0, strength: 0 });
    }
    for (let i = 0; i < MAX_TEXT_BOXES; i++) this.textBoxes.push({ x: 0, y: 0, hw: 0, hh: 0 });
    this.postFrame = {
      time: 0,
      grade: BIOMES.verdant.grade,
      bloomScale: 1,
      chroma: 0,
      flash: { r: 1, g: 1, b: 1, amount: 0 },
      shockwaves: [],
      lenses: [],
      grain: GRAIN.high,
      quality: 'high',
    };
    this.hooks = {
      shake: (t: number): void => this.camera.addTrauma(t),
      shockwave: (x: number, y: number, s: number): void => this.addShockwave(x, y, s),
      chroma: (a: number): void => {
        if (!this.settings.reducedMotion) this.chromaAmount = Math.min(1, Math.max(this.chromaAmount, a));
      },
      flash: (color: string, intensity: number): void => this.addFlash(color, intensity),
      hitStop: (s: number): void => {
        if (!this.settings.reducedMotion) this.time.hitStop(s);
      },
      slowMo: (scale: number, s: number): void => {
        if (!this.settings.reducedMotion) this.time.slowMo(scale, s);
      },
      focus: (x: number, y: number, zoom: number, s: number): void => this.camera.focus(x, y, zoom, s),
      heatHaze: (x: number, y: number, radius: number, strength: number, seconds: number): void =>
        this.addHeat(x, y, radius, strength, seconds),
    };
    this.background = modules.background();
    this.tankRenderer = modules.tanks();
    this.entities = modules.entities();
    this.fx = modules.fx(this.hooks);
    this.makePostFx = modules.postfx;
    this.layoutThumbs = new LayoutThumbs(modules.background);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        this.resize();
        this.safeArea.invalidate();
      });
      this.resizeObserver.observe(stage);
    }
    window.addEventListener('resize', this.onWindowResize);
    this.applySettings(this.settings);
  }

  /** Explicit HUD insets in CSS px for hosts without the standard HUD (null = measure the HUD's DOM). */
  setSafeInsets(top: number | null, bottom: number | null): void {
    this.safeArea.set(top, bottom);
  }

  get quality(): Quality {
    return this.effective;
  }

  // --- Settings, canvases, resize ------------------------------------------------------

  applySettings(settings: Settings): void {
    const prevQuality = this.settings.quality;
    this.settings = { ...settings };
    if (settings.quality !== 'auto') this.effective = settings.quality;
    else if (prevQuality !== 'auto') {
      // Switching to auto restarts adaptation from the top tier.
      this.effective = 'high';
      this.auto.reset(3);
    }
    this.camera.setOptions(settings.screenShake, settings.reducedMotion);
    if (settings.reducedMotion) {
      this.chromaAmount = 0;
      for (const s of this.shocks) s.active = false;
    }
    this.qualityChanged();
  }

  private qualityChanged(): void {
    const q = this.effective;
    try {
      this.fx.setQuality(q, this.settings.reducedMotion);
    } catch (e) {
      this.fail('fx.setQuality', e);
    }
    this.terrainLayer.setQuality(q === 'low');
    this.updateCanvasMode();
    this.resize();
  }

  /** Puts either the post-processing output or the scene canvas into the stage. */
  private updateCanvasMode(): void {
    const want = this.settings.postFx && this.effective !== 'low';
    if (want && !this.postfx && !this.postTried) {
      this.postTried = true;
      try {
        this.postfx = this.makePostFx();
      } catch (e) {
        this.fail('postfx.create', e);
        this.postfx = null;
      }
      if (this.postfx) {
        styleCanvas(this.postfx.canvas);
        this.postfx.resize(this.cw, this.ch);
        // Context loss: swap the 2D scene back in (with its 2D shock rings and grade) until the
        // context is restored; PostFx's own listeners run first, so `active` is already current.
        this.postfx.canvas.addEventListener('webglcontextlost', this.onPostContext, false);
        this.postfx.canvas.addEventListener('webglcontextrestored', this.onPostContext, false);
      }
    }
    this.postActive = want && this.postLive();
    const show = this.postActive && this.postfx ? this.postfx.canvas : this.scene;
    const hide = show === this.scene ? this.postfx?.canvas : this.scene;
    if (hide && hide.parentElement === this.stage) this.stage.removeChild(hide);
    if (show.parentElement !== this.stage) this.stage.insertBefore(show, this.stage.firstChild);
  }

  /** The post pipeline exists and can draw (not context-lost; `active` is optional on PostFxApi). */
  private postLive(): boolean {
    const p = this.postfx as (PostFxApi & { readonly active?: boolean }) | null;
    return !!p && p.active !== false;
  }

  private readonly onPostContext = (): void => {
    this.updateCanvasMode();
    // Restored contexts rebuild at the old size; re-sync in case the stage resized meanwhile.
    if (this.postActive) this.postfx?.resize(this.cw, this.ch);
  };

  resize(): void {
    const w = this.stage.clientWidth || window.innerWidth || 1;
    const h = this.stage.clientHeight || window.innerHeight || 1;
    const dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP[this.effective]);
    const cw = Math.max(1, Math.round(w * dpr)), ch = Math.max(1, Math.round(h * dpr));
    this.cssW = w;
    this.cssH = h;
    this.dpr = dpr;
    if (cw === this.cw && ch === this.ch && this.scene.width === cw && this.scene.height === ch) return;
    this.cw = cw;
    this.ch = ch;
    this.scene.width = cw;
    this.scene.height = ch;
    this.postfx?.resize(cw, ch);
    this.camera.setViewport(cw, ch);
    this.vignette = null;
  }

  /** Re-checks devicePixelRatio (zoom / monitor changes) once per frame; cheap. */
  private checkDpr(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP[this.effective]);
    if (dpr !== this.dpr) this.resize();
  }

  // --- Feedback hooks ------------------------------------------------------------------

  private addShockwave(x: number, y: number, strength: number): void {
    let slot = this.shocks[0];
    for (const s of this.shocks) {
      if (!s.active) { slot = s; break; }
      if (s.age > slot.age) slot = s;
    }
    slot.active = true;
    slot.x = x;
    slot.y = y;
    slot.age = 0;
    slot.strength = Math.max(0, Math.min(1, strength)) * (this.settings.reducedMotion ? 0.35 : 1);
  }

  private addFlash(color: string, intensity: number): void {
    const amount = Math.max(0, Math.min(1, intensity)) * (this.settings.reducedMotion ? 0.3 : 1);
    if (amount < this.flashAmount * 0.6) return;
    const [r, g, b] = hexToRgb(color);
    this.flashR = r / 255;
    this.flashG = g / 255;
    this.flashB = b / 255;
    this.flashAmount = Math.max(this.flashAmount, amount);
  }

  private addHeat(x: number, y: number, radius: number, strength: number, seconds: number): void {
    if (this.settings.reducedMotion || !(seconds > 0) || !(radius > 0)) return;
    let slot = this.heat[0];
    for (const h of this.heat) {
      if (!h.active) { slot = h; break; }
      // Replace the one closest to its end.
      if (h.life - h.age < slot.life - slot.age) slot = h;
    }
    slot.active = true;
    slot.x = x;
    slot.y = y;
    slot.radius = radius;
    slot.strength = Math.max(0, Math.min(1, strength));
    slot.age = 0;
    slot.life = seconds;
  }

  // --- Events and rounds ---------------------------------------------------------------

  handleEvent(e: GameEvent, state: GameState): void {
    try {
      this.fx.handleEvent(e, state);
    } catch (err) {
      this.fail('fx.handleEvent', err);
    }
    try {
      this.entities.handleEvent(e, state);
    } catch (err) {
      this.fail('entities.handleEvent', err);
    }
    this.bodies.handleEvent(e);
    switch (e.type) {
      case 'explosion':
        this.terrainLayer.addCraterGlow(e.x, e.y, e.radius, e.kind);
        if (e.kind !== 'none') this.decor.blast(e.x, e.y, e.radius);
        break;
      case 'acid':
        // Corroding ground glows a sickly green where the drips eat.
        if (e.phase !== 'dry') this.terrainLayer.addSpecialGlow(e.x, e.y, e.phase === 'splash' ? 26 : 13, 'acid');
        if (e.phase === 'splash') this.decor.blast(e.x, e.y, 22);
        break;
      case 'eruption':
        // The basalt cone glows from inside while it erupts, then cools.
        if (e.phase !== 'end') this.terrainLayer.addSpecialGlow(e.x, e.y, e.phase === 'rise' ? 34 : 26, 'basalt');
        break;
      case 'damage':
        if (e.amount > 0 || e.absorbed > 0) this.overlay.noteText(e.x, e.y, this.view.time);
        break;
      case 'skillShot':
      case 'nearMiss':
        this.overlay.noteText(e.x, e.y, this.view.time);
        break;
      case 'wall':
        if (e.phase === 'rise') this.decor.blast(e.x, e.y - 8, Math.max(10, e.width * 0.6));
        break;
      case 'fire': {
        // Recoil nudge opposite to the shot direction (angle is world-absolute degrees, y down). The
        // spring peaks at about half of k world units: ~3 at low power, ~7.5 at full, more for heavy
        // rounds. Trauma comes from the FX module's muzzle blast (no second shake here).
        const a = e.angle * DEG, k = (5 + e.power / 10) * (KICK_WEIGHT[WEAPONS[e.weapon]?.sound] ?? 1);
        this.camera.kick(-Math.cos(a) * k, Math.sin(a) * k);
        break;
      }
      case 'turnStart':
        this.camera.settle();
        this.overlay.clearText();
        break;
      case 'roundStart':
        if (state.terrain !== this.terrainLayer.current) this.onRoundStart(state);
        break;
      default:
        break;
    }
  }

  onRoundStart(state: GameState): void {
    const biome = BIOMES[state.biome];
    this.biomeId = state.biome;
    this.terrainLayer.setBiome(biome);
    this.terrainLayer.reset(state.terrain, state.seed);
    this.rockKeel = lowestRock(state.terrain);
    const ext = surfaceExtents(state.terrain);
    this.summitY = ext.top;
    this.floorY = ext.bottom;
    try {
      this.background.setBiome(state.biome, state.seed);
    } catch (e) {
      this.fail('background.setBiome', e);
    }
    this.decor.build(biome, state.seed, state.terrain, [state.tanks[0].x, state.tanks[1].x], this.effective === 'low');
    try {
      this.bodies.sync(state.bodies ?? NO_BODIES, this.effective);
    } catch (e) {
      this.fail('bodies.sync', e);
    }
    // Streamlines are traced once per game (bodies are fixed), next to the body sprite bakes.
    try {
      this.flowLines.setQuality(this.effective, this.settings.reducedMotion);
      this.flowLines.setScene(state.bodies ?? NO_BODIES, state.terrain, state.biome);
    } catch (e) {
      this.fail('flowLines.setScene', e);
    }
    this.fieldAlpha = 0;
    this.flowIntensity = 0;
    // Bake live + wreck tank sprites now so the killing blow doesn't hitch (optional module extra).
    const warm = (this.tankRenderer as { warm?: (i: { team: TankDrawInfo['team']; biome: BiomeId }) => void }).warm;
    if (warm) {
      try {
        for (const team of TEAMS) warm.call(this.tankRenderer, { team, biome: state.biome });
      } catch (e) {
        this.fail('tanks.warm', e);
      }
    }
    try {
      this.fx.clear();
    } catch (e) {
      this.fail('fx.clear', e);
    }
    try {
      this.entities.clear();
    } catch (e) {
      this.fail('entities.clear', e);
    }
    this.camera.reset();
    this.flashAmount = 0;
    this.chromaAmount = 0;
    for (const s of this.shocks) s.active = false;
    for (const h of this.heat) h.active = false;
  }

  /** Logs a module failure once (modules are independent; one bad layer must not kill the frame). */
  private fail(where: string, e: unknown): void {
    if (this.failed.has(where)) return;
    this.failed.add(where);
    console.error(`[renderer] ${where} failed`, e);
  }

  // --- Frame ---------------------------------------------------------------------------

  render(state: GameState, game: GameApi, frame: RenderFrame): void {
    const t0 = performance.now();
    const realDt = Math.max(0, Math.min(frame.realDt, 0.1));
    const dt = Math.max(0, frame.dt);
    this.trackPerformance(frame.realDt);
    if (state.terrain !== this.terrainLayer.current) this.onRoundStart(state);
    this.checkDpr();
    // Belt and braces for a context loss that fired no event: never composite from a dead context.
    if (this.postActive && !this.postLive()) this.updateCanvasMode();

    // --- Advance ---
    let highY = Infinity, minX = Infinity, maxX = -Infinity;
    for (const p of state.projectiles) {
      if (p.y < highY) highY = p.y;
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
    }
    this.camera.setAttract(frame.attract);
    this.camera.setHighPoint(highY);
    // Side zoom-out only in Gravity Well games (shots can slingshot out and swing back).
    if ((state.bodies?.length ?? 0) > 0) this.camera.setSpan(minX, maxX);
    else this.camera.setSpan(Infinity, -Infinity);
    // HUD bands (device px; none in attract mode, where the HUD is hidden): bodies go below the top
    // band, the lowest tank stays above the bottom dock.
    this.safeArea.update(realDt);
    const k = this.cw / Math.max(1, this.cssW);
    if (frame.attract) this.camera.setInsets(0, 0);
    else this.camera.setInsets(this.safeArea.top * k, this.safeArea.bottom * k);
    this.camera.setLowPoint(Math.max(state.tanks[0].y, state.tanks[1].y));
    // Gravity Well: frame the bodies (with their glow, rings and disks) below the HUD's top band.
    const bodies = state.bodies ?? NO_BODIES;
    try { this.bodies.sync(bodies, this.effective); } catch (e) { this.fail('bodies.sync', e); }
    // Classic: tall summits stay below the top band and deep canyon floors above the dock.
    this.camera.setHeadroom(bodies.length ? this.bodies.visualTop() : this.summitY);
    // Interspace: the lowest asteroid keel and body stay in view above the dock too.
    this.camera.setContentBottom(Math.max(this.rockKeel, this.floorY, bodies.length ? this.bodies.visualBottom() : -Infinity));
    this.camera.update(realDt);
    try { this.background.update(realDt, state.wind, frame.time); } catch (e) { this.fail('background.update', e); }
    try { this.entities.update(dt, state); } catch (e) { this.fail('entities.update', e); }
    try { this.fx.update(dt, state); } catch (e) { this.fail('fx.update', e); }
    this.terrainLayer.update(dt);
    this.terrainLayer.sync(realDt);
    this.decor.update(dt, frame.time);
    this.bodies.update(realDt, state.phase === 'intro');
    const humanAiming = bodies.length > 0 && state.phase === 'aiming' && !state.paused && !frame.attract
      && state.config.players[state.activePlayer].kind === 'human';
    this.fieldAlpha = Math.max(0, Math.min(1, this.fieldAlpha + (humanAiming ? realDt * 1.6 : -realDt * 2.5)));
    // No-ops unless the bodies, quality or settings changed (attract mode flips modes between games).
    try {
      this.flowLines.setQuality(this.effective, this.settings.reducedMotion);
      this.flowLines.setScene(bodies, state.terrain, state.biome);
    } catch (e) { this.fail('flowLines.setScene', e); }
    const flowTarget = bodies.length ? 0.35 + 0.65 * this.fieldAlpha : 0;
    this.flowIntensity += (flowTarget - this.flowIntensity) * Math.min(1, realDt * 3);
    this.flashAmount = Math.max(0, this.flashAmount - realDt * 3.2);
    this.chromaAmount = Math.max(0, this.chromaAmount - realDt * 2.4);
    for (const s of this.shocks) {
      if (!s.active) continue;
      s.age += realDt;
      if (s.age >= SHOCK_LIFE) s.active = false;
    }
    for (const h of this.heat) {
      if (!h.active) continue;
      h.age += dt;
      if (h.age >= h.life) h.active = false;
    }
    // Floating labels stay below the HUD's top band (none in attract mode).
    const fxx = this.fx as FxApi & RenderExtras;
    if (fxx.setSafeTop) {
      try { fxx.setSafeTop(frame.attract ? 0 : this.camera.safeTop); } catch (e) { this.fail('fx.setSafeTop', e); }
    }

    const v = this.view, cam = this.camera;
    v.left = cam.left; v.top = cam.top; v.right = cam.right; v.bottom = cam.bottom;
    v.scale = cam.scale; v.cw = this.cw; v.ch = this.ch; v.dpr = this.dpr;
    v.time = frame.time; v.dt = dt; v.quality = this.effective; v.reducedMotion = this.settings.reducedMotion;
    cam.matrix(this.mat);

    // --- Draw ---
    const ctx = this.ctx;
    this.resetDevice(ctx);
    // Freshly baked body sprites: one off-view draw (covered by the sky) before they fade in.
    if (bodies.length) this.bodies.warm(ctx);
    try { this.background.drawBack(ctx, v); } catch (e) { this.fail('background.drawBack', e); this.fallbackSky(ctx); }

    if (bodies.length) {
      // Flow lines sit behind the bodies (their ends sink into the atmospheres and rings) and under
      // the terrain, tanks, projectiles, effects and aim guide. They replace the old field rings.
      this.resetWorld(ctx);
      try { this.flowLines.draw(ctx, v, frame.time, this.flowIntensity); } catch (e) { this.fail('flowLines.draw', e); }
      this.resetWorld(ctx);
      try { this.bodies.draw(ctx, v, !this.postActive); } catch (e) { this.fail('bodies.draw', e); }
    }
    this.resetWorld(ctx);
    let fxLights: readonly LightSource[] = this.decor.lights;
    try { fxLights = this.fx.lights(); } catch (e) { this.fail('fx.lights', e); }
    const lights = this.lightBuf;
    lights.length = 0;
    for (let i = 0; i < fxLights.length; i++) lights.push(fxLights[i]);
    if (fxLights !== this.decor.lights) for (let i = 0; i < this.decor.lights.length; i++) lights.push(this.decor.lights[i]);
    const ent = this.entities as EntityRendererApi & RenderExtras;
    if (ent.lights) {
      try {
        const el = ent.lights();
        for (let i = 0; i < el.length; i++) lights.push(el[i]);
      } catch (e) { this.fail('entities.lights', e); }
    }
    this.terrainLayer.draw(ctx, v, lights);
    this.decor.draw(ctx, this.mat, v, frame.time, state.wind);

    this.resetWorld(ctx);
    try { this.fx.drawBack(ctx, v, state); } catch (e) { this.fail('fx.drawBack', e); }
    this.resetWorld(ctx);
    try { this.entities.drawCrates(ctx, state, v); } catch (e) { this.fail('entities.drawCrates', e); }
    this.drawTanks(ctx, state, frame, dt);
    this.resetWorld(ctx);
    try { this.entities.drawProjectiles(ctx, state, v); } catch (e) { this.fail('entities.drawProjectiles', e); }
    this.resetWorld(ctx);
    try { this.fx.drawFront(ctx, v, state); } catch (e) { this.fail('fx.drawFront', e); }
    this.drawGlowPass(ctx, v, state);
    this.resetWorld(ctx);
    try { this.background.drawFront(ctx, v); } catch (e) { this.fail('background.drawFront', e); }
    this.resetWorld(ctx);
    if (!this.postActive) this.drawShockRings(ctx);
    this.overlay.safeTop = frame.attract ? 0 : cam.safeTop;
    this.overlay.textBoxCount = -1;
    if (fxx.textBoxes) {
      try { this.overlay.textBoxCount = fxx.textBoxes(this.textBoxes); } catch (e) { this.fail('fx.textBoxes', e); }
    }
    this.overlay.textBoxes = this.textBoxes;
    try { this.overlay.draw(ctx, v, state, game, frame); } catch (e) { this.fail('overlay.draw', e); }

    this.resetDevice(ctx);
    if (this.postActive && this.postfx) {
      this.renderPost(frame, bodies);
    } else {
      this.drawFallbackGrade(ctx);
    }
    const ms = performance.now() - t0;
    this.frameMsAvg += (ms - this.frameMsAvg) * 0.05;
    this.auto.addWork(ms);
  }

  /** Optional additive glow pass of the entity and FX modules (lasers, tracers, beam cores). */
  private drawGlowPass(ctx: CanvasRenderingContext2D, v: ViewInfo, state: GameState): void {
    const ent = this.entities as EntityRendererApi & RenderExtras, fxx = this.fx as FxApi & RenderExtras;
    if (ent.drawGlow) {
      this.resetWorld(ctx);
      ctx.globalCompositeOperation = 'lighter';
      try { ent.drawGlow(ctx, v, state); } catch (e) { this.fail('entities.drawGlow', e); }
    }
    if (fxx.drawGlow) {
      this.resetWorld(ctx);
      ctx.globalCompositeOperation = 'lighter';
      try { fxx.drawGlow(ctx, v, state); } catch (e) { this.fail('fx.drawGlow', e); }
    }
  }

  private resetDevice(ctx: CanvasRenderingContext2D): void {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  private resetWorld(ctx: CanvasRenderingContext2D): void {
    const m = this.mat;
    ctx.setTransform(m.a, m.b, m.c, m.d, m.e, m.f);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  private drawTanks(ctx: CanvasRenderingContext2D, state: GameState, frame: RenderFrame, dt: number): void {
    const info = this.tankInfo;
    info.time = frame.time;
    info.dt = dt;
    info.biome = state.biome;
    const turnPhase = state.phase === 'aiming' || state.phase === 'flight' || state.phase === 'settle' || state.phase === 'turnEnd';
    // Optional module extra: interspace anchor glow needs the terrain.
    const setTerrain = (this.tankRenderer as { setTerrain?: (t: GameState['terrain'] | null, rm: boolean) => void }).setTerrain;
    if (setTerrain) {
      try { setTerrain.call(this.tankRenderer, state.terrain, this.settings.reducedMotion); } catch (e) { this.fail('tanks.setTerrain', e); }
    }
    // Draw the inactive tank first so the active one sits on top when they overlap.
    for (let k = 0; k < 2; k++) {
      const i = k === 0 ? 1 - state.activePlayer : state.activePlayer;
      const tank = state.tanks[i];
      info.team = TEAMS[i];
      info.active = i === state.activePlayer && turnPhase && !frame.attract;
      info.aiming = info.active && state.phase === 'aiming';
      this.resetWorld(ctx);
      try { this.tankRenderer.draw(ctx, tank, info); } catch (e) { this.fail('tanks.draw', e); }
    }
  }

  /** Converts world-space shockwaves to UV and hands everything to the WebGL pass. */
  private renderPost(frame: RenderFrame, bodies: readonly GravityBody[]): void {
    const pf = this.postFrame, cam = this.camera, ch = this.ch, cw = this.cw;
    const list = pf.shockwaves as Shockwave[];
    list.length = 0;
    let n = 0;
    for (const s of this.shocks) {
      if (!s.active) continue;
      const t = s.age / SHOCK_LIFE;
      const p = cam.worldToDevice(s.x, s.y, this.tmpVec);
      const rWorld = (50 + 260 * s.strength) * easeOutCubic(t);
      const o = this.shockOut[n++];
      o.x = p.x / cw;
      o.y = p.y / ch;
      o.radius = (rWorld * cam.scale) / ch;
      o.width = ((16 + 30 * s.strength) * cam.scale / ch) * (1 - t * 0.4);
      o.strength = s.strength * Math.pow(1 - t, 1.6);
      list.push(o);
    }
    const lenses = pf.lenses as Lens[];
    lenses.length = 0;
    for (let i = 0; i < bodies.length && lenses.length < MAX_LENSES; i++) {
      const b = bodies[i];
      if (b.kind !== 'blackHole') continue;
      const spec = LENS;
      const p = cam.worldToDevice(b.x, b.y, this.tmpVec);
      const o = this.lensOut[lenses.length];
      o.x = p.x / cw;
      o.y = p.y / ch;
      o.radius = (b.radius * spec.reach * cam.scale) / ch;
      o.strength = spec.strength;
      lenses.push(o);
    }
    const heat = this.heatOut, heatList = this.heatList;
    heatList.length = 0;
    for (const h of this.heat) {
      if (!h.active) continue;
      const u = h.age / h.life;
      const env = Math.min(1, h.age / 0.15) * (u < 0.6 ? 1 : 1 - (u - 0.6) / 0.4);
      if (env <= 0.01) continue;
      const p = cam.worldToDevice(h.x, h.y, this.tmpVec);
      const o = heat[heatList.length];
      o.x = p.x / cw;
      o.y = p.y / ch;
      o.radius = (h.radius * cam.scale) / ch;
      o.strength = h.strength * env;
      heatList.push(o);
    }
    (pf as PostFxFrameEx).heat = heatList;
    pf.time = frame.time;
    pf.grade = BIOMES[this.biomeId].grade;
    pf.bloomScale = BLOOM_SCALE[this.effective];
    pf.chroma = this.chromaAmount;
    pf.flash.r = this.flashR;
    pf.flash.g = this.flashG;
    pf.flash.b = this.flashB;
    pf.flash.amount = this.flashAmount;
    pf.grain = GRAIN[this.effective];
    pf.quality = this.effective;
    try {
      this.postfx?.render(this.scene, pf);
    } catch (e) {
      this.fail('postfx.render', e);
      // A broken post pass must not leave the screen frozen: fall back to the scene canvas.
      this.settings.postFx = false;
      this.updateCanvasMode();
    }
  }

  /** 2D stand-in for the distortion pass: soft expanding rings (world space). */
  private drawShockRings(ctx: CanvasRenderingContext2D): void {
    let any = false;
    for (const s of this.shocks) if (s.active) { any = true; break; }
    if (!any) return;
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = '#ffffff';
    for (const s of this.shocks) {
      if (!s.active) continue;
      const t = s.age / SHOCK_LIFE;
      const r = (50 + 260 * s.strength) * easeOutCubic(t);
      ctx.globalAlpha = 0.1 * s.strength * (1 - t) * (1 - t);
      ctx.lineWidth = (4 + 8 * s.strength) * (1 - t * 0.6);
      ctx.beginPath();
      ctx.arc(s.x, s.y, Math.max(1, r), 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  /** Without post-processing: cached vignette plus the additive flash. */
  private drawFallbackGrade(ctx: CanvasRenderingContext2D): void {
    const grade = BIOMES[this.biomeId].grade;
    if (!this.vignette) {
      const cx = this.cw / 2, cy = this.ch / 2, r = Math.hypot(cx, cy);
      const g = ctx.createRadialGradient(cx, cy, r * 0.45, cx, cy, r);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, 'rgba(0,0,0,1)');
      this.vignette = g;
    }
    ctx.globalAlpha = Math.min(0.7, grade.vignette * 0.9);
    ctx.fillStyle = this.vignette;
    ctx.fillRect(0, 0, this.cw, this.ch);
    ctx.globalAlpha = 1;
    if (this.flashAmount > 0.005) {
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = `rgba(${Math.round(this.flashR * 255)},${Math.round(this.flashG * 255)},${Math.round(this.flashB * 255)},${(this.flashAmount * 0.55).toFixed(3)})`;
      ctx.fillRect(0, 0, this.cw, this.ch);
      ctx.globalCompositeOperation = 'source-over';
    }
  }

  /** Used only if the background module fails: never leave the canvas black. */
  private fallbackSky(ctx: CanvasRenderingContext2D): void {
    const p = BIOMES[this.biomeId].palette;
    this.resetDevice(ctx);
    ctx.fillStyle = p.sky[1];
    ctx.fillRect(0, 0, this.cw, this.ch);
    ctx.fillStyle = rgba(p.sky[2], 0.6);
    ctx.fillRect(0, this.ch * 0.5, this.cw, this.ch * 0.5);
  }

  /** FPS stats and 'auto' quality (see AutoQuality: work and missed vsyncs, with hysteresis both ways). */
  private trackPerformance(rawDt: number): void {
    if (!(rawDt > 0)) return;
    this.fpsAvg += (1 / Math.min(rawDt, 0.1) - this.fpsAvg) * 0.05;
    const i = TIERS.indexOf(this.effective);
    const step = this.auto.frame(rawDt, this.settings.quality === 'auto' && i > 0, this.settings.quality === 'auto' && i < TIERS.length - 1);
    if (step !== 0) {
      this.effective = TIERS[i + step];
      this.qualityChanged();
    }
  }

  stats(): RenderStats {
    let particles = 0;
    try { particles = this.fx.particleCount(); } catch { particles = 0; }
    return { fps: Math.round(this.fpsAvg), frameMs: Math.round(this.frameMsAvg * 100) / 100, particles, postFx: this.postActive };
  }

  /**
   * Static preview for setup cards. Without a layout: the biome card (background module). With a
   * classic layout: that layout's real generated battlefield in the biome (fixed seed per layout;
   * 'random' shows a mystery card). Cached per (biome, layout, size); the first call for a new
   * (biome, layout) generates a terrain (~100 ms), so build previews lazily, one per frame.
   */
  thumbnail(biome: BiomeId, width: number, height: number, layout?: TerrainLayout | 'random'): HTMLCanvasElement {
    if (layout === undefined) return this.background.thumbnail(biome, width, height);
    return this.layoutThumbs.get(biome, layout, width, height, this.background);
  }

  screenToWorld(clientX: number, clientY: number): Vec2 {
    const r = this.stage.getBoundingClientRect();
    const sx = this.cw / (r.width || this.cssW), sy = this.ch / (r.height || this.cssH);
    const out = { x: 0, y: 0 };
    this.camera.deviceToWorld((clientX - r.left) * sx, (clientY - r.top) * sy, out);
    return out;
  }

  worldToScreen(x: number, y: number): Vec2 {
    const r = this.stage.getBoundingClientRect();
    const sx = (r.width || this.cssW) / this.cw, sy = (r.height || this.cssH) / this.ch;
    const p = this.camera.worldToDevice(x, y, { x: 0, y: 0 });
    return { x: r.left + p.x * sx, y: r.top + p.y * sy };
  }

  /** Releases observers and GPU resources (not needed by the app, handy for sandboxes/HMR). */
  dispose(): void {
    this.resizeObserver?.disconnect();
    this.safeArea.dispose();
    window.removeEventListener('resize', this.onWindowResize);
    this.postfx?.dispose();
    this.scene.remove();
  }
}

function styleCanvas(c: HTMLCanvasElement): void {
  const s = c.style;
  s.position = 'absolute';
  s.left = '0';
  s.top = '0';
  s.width = '100%';
  s.height = '100%';
  s.display = 'block';
}

/**
 * Classic battlefield extents for framing: the highest surface point (minus a little air for the
 * rim and decorations) and the deepest open surface above bedrock (canyon floors, basin bottoms).
 * Floating-rock terrain (no floor) reports none.
 */
function surfaceExtents(t: GameState['terrain']): { top: number; bottom: number } {
  if (!t.floor) return { top: Infinity, bottom: -Infinity };
  let top = Infinity, bottom = -Infinity;
  const edge = 24, lim = t.bedrockTop - 2;
  for (let x = edge; x < t.w - edge; x += 3) {
    const y = t.heightAt(x);
    if (y < top) top = y;
    const yb = Math.min(y, lim);
    if (yb > bottom) bottom = yb;
  }
  return { top: Number.isFinite(top) ? top - SUMMIT_AIR : Infinity, bottom };
}

/** Lowest solid row of a floating-rock terrain (-Infinity when it has a floor or no rock). */
function lowestRock(t: GameState['terrain']): number {
  if (t.floor) return -Infinity;
  const px = t.px, h = t.h, lim = (SOLID_ALPHA << 24) >>> 0;
  let low = -Infinity;
  for (let x = 0; x < t.w; x += 2) {
    const base = x * h;
    for (let y = h - 1; y >= 0 && y > low; y--) {
      if (px[base + y] >= lim) { low = y; break; }
    }
  }
  return low;
}
