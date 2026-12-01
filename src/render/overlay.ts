/**
 * In-world overlay (world-space, drawn after weather): aim guide with a ghost of the previous
 * shot, the active-tank chevron and name tag, the CPU "thinking" dots and edge arrows for
 * projectiles above the view. Sizes are expressed in CSS pixels so they stay readable at any zoom.
 */
import { mixHex, rgba } from '../core/color.ts';
import { turretPivot } from '../core/geometry.ts';
import { GRAVITY_AIM_GUIDE_MAX, GRAVITY_AIM_GUIDE_SHORT, TANK_SCALE } from '../core/constants.ts';
import { TAU, clamp, easeOutBack, smoothstep } from '../core/math.ts';
import { TEAMS, type TeamColors } from '../core/teams.ts';
import type { GameState } from '../core/types.ts';
import { WEAPONS } from '../core/weapons.ts';
import type { GameApi, RenderFrame, ViewInfo } from '../contracts.ts';
import { ctx2d, makeCanvas } from './terrainLayer.ts';

const AIM_LEN = { off: 0, short: 260, full: 2600 } as const;
const DOT_SPACING = 17;
const GHOST_DASH: number[] = [7, 9];
const NO_DASH: number[] = [];
const SPR = 3; // sprite supersampling

interface TagSprite {
  canvas: HTMLCanvasElement;
  w: number;
  h: number;
}

/**
 * Gravity weight classes of the aim dots (Gravity Well): 0 heavy (bodyPull < 0.95, bends less),
 * 1 normal, 2 light (> 1.05, bends more). Heavy dots run cooler, a little bigger and denser;
 * light dots warmer, smaller and airier. Subtle: the team colour still dominates.
 */
const WEIGHT_TINT = ['#8fc4ff', '', '#ffd27a'] as const;
const WEIGHT_SIZE = [1.12, 1, 0.88] as const;
const WEIGHT_SPACING = [0.9, 1, 1.12] as const;

function weightClass(pull: number): 0 | 1 | 2 {
  return pull < 0.95 ? 0 : pull > 1.05 ? 2 : 1;
}

function dotSprite(team: TeamColors, tint = ''): HTMLCanvasElement {
  const c = makeCanvas(32, 32);
  const g = ctx2d(c);
  const gr = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  const mix = (hex: string, k: number): string => (tint ? mixHex(hex, tint, k) : hex);
  // White-hot core, so the dots stay distinct from any flow-line hue around them.
  gr.addColorStop(0, '#ffffff');
  gr.addColorStop(0.14, mix('#ffffff', 0.12));
  gr.addColorStop(0.3, mix(team.light, 0.4));
  gr.addColorStop(0.45, rgba(mix(team.primary, 0.3), 0.75));
  gr.addColorStop(1, rgba(mix(team.glow, 0.3), 0));
  g.fillStyle = gr;
  g.fillRect(0, 0, 32, 32);
  return c;
}

/**
 * Soft dark under-halo drawn beneath every aim dot (DOT_HALO x its radius): separates the guide
 * from bright backgrounds such as same-hue flow-line rays or a nebula core.
 */
const DOT_HALO = 1.6;
function haloSprite(): HTMLCanvasElement {
  const c = makeCanvas(32, 32);
  const g = ctx2d(c);
  const gr = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  gr.addColorStop(0, 'rgba(0,0,0,0.45)');
  gr.addColorStop(0.45, 'rgba(0,0,0,0.32)');
  gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 32, 32);
  return c;
}

function chevronSprite(team: TeamColors): HTMLCanvasElement {
  const w = 26, h = 20;
  const c = makeCanvas(w * SPR, h * SPR);
  const g = ctx2d(c);
  g.scale(SPR, SPR);
  g.lineJoin = 'round';
  const path = (): void => {
    g.beginPath();
    g.moveTo(3, 4);
    g.lineTo(13, 13);
    g.lineTo(23, 4);
    g.lineTo(23, 8.5);
    g.lineTo(13, 17.5);
    g.lineTo(3, 8.5);
    g.closePath();
  };
  g.fillStyle = 'rgba(0,0,0,0.35)';
  g.translate(0, 1.4);
  path();
  g.fill();
  g.translate(0, -1.4);
  const gr = g.createLinearGradient(0, 3, 0, 18);
  gr.addColorStop(0, team.light);
  gr.addColorStop(0.5, team.primary);
  gr.addColorStop(1, team.dark);
  g.fillStyle = gr;
  path();
  g.fill();
  g.strokeStyle = 'rgba(255,255,255,0.75)';
  g.lineWidth = 1;
  g.stroke();
  return c;
}

export class Overlay {
  private readonly dots: [HTMLCanvasElement, HTMLCanvasElement];
  /** Gravity Well dot sprites per player × weight class (heavy / normal / light). */
  private readonly weightDots: HTMLCanvasElement[][];
  private readonly chevrons: [HTMLCanvasElement, HTMLCanvasElement];
  private readonly halo = haloSprite();
  private readonly tags = new Map<string, TagSprite>();
  private fontsReady = false;
  /** Device px at the top of the canvas covered by the HUD (score cards, turn pill); set per frame. */
  safeTop = 0;
  /**
   * Floating-text boxes on screen (world units), supplied per frame when the FX module reports them;
   * the name tag fades out of their way. Without them, recent text-spawning events stand in.
   */
  textBoxes: readonly { x: number; y: number; hw: number; hh: number }[] = [];
  textBoxCount = -1;
  /** Fallback hot spots: world x and real time of the latest score popups / callouts. */
  private readonly textSpots: { x: number; y: number; t: number }[] = [];
  /** 0..1 eased fade of the name tag while a floating text covers its spot. */
  private tagBlock = 0;
  private lastTime = -1;

  constructor() {
    this.dots = [dotSprite(TEAMS[0]), dotSprite(TEAMS[1])];
    this.weightDots = [0, 1].map(p => WEIGHT_TINT.map((t, k) => (k === 1 ? this.dots[p] : dotSprite(TEAMS[p], t))));
    this.chevrons = [chevronSprite(TEAMS[0]), chevronSprite(TEAMS[1])];
  }

  private tag(name: string, team: TeamColors): TagSprite {
    if (!this.fontsReady && typeof document !== 'undefined' && document.fonts?.check?.('600 13px Outfit')) {
      this.fontsReady = true;
      this.tags.clear();
    }
    const key = `${team.index}:${name}`;
    let t = this.tags.get(key);
    if (t) return t;
    const font = '600 13px Outfit, "DM Sans", system-ui, sans-serif';
    const probe = ctx2d(makeCanvas(1, 1));
    probe.font = font;
    const tw = Math.ceil(probe.measureText(name).width);
    const w = tw + 26, h = 24;
    const c = makeCanvas(w * SPR, h * SPR);
    const g = ctx2d(c);
    g.scale(SPR, SPR);
    // Dark glass pill with a team-colour dot.
    const pill = (): void => {
      g.beginPath();
      g.roundRect(1, 1, w - 2, h - 2, (h - 2) / 2);
    };
    g.fillStyle = 'rgba(8,12,22,0.72)';
    pill();
    g.fill();
    g.strokeStyle = rgba(team.primary, 0.7);
    g.lineWidth = 1.2;
    pill();
    g.stroke();
    g.fillStyle = team.primary;
    g.beginPath();
    g.arc(11, h / 2, 3.2, 0, TAU);
    g.fill();
    g.font = font;
    g.textBaseline = 'middle';
    g.fillStyle = '#f4f7ff';
    g.fillText(name, 18, h / 2 + 0.5);
    t = { canvas: c, w, h };
    if (this.tags.size > 16) this.tags.clear();
    this.tags.set(key, t);
    return t;
  }

  /**
   * A score popup, skill callout or near-miss label is about to appear around (x, y) (fallback for
   * FX modules that do not report text boxes). `time` = real seconds (RenderFrame.time).
   */
  noteText(x: number, y: number, time: number): void {
    if (this.textSpots.length >= 8) this.textSpots.shift();
    this.textSpots.push({ x, y, t: time });
  }

  /** New turn: the FX module fades every floating text out, so the old spots no longer count. */
  clearText(): void {
    this.textSpots.length = 0;
  }

  /** True when the name tag box (world units) would sit on a floating text. */
  private tagCovered(cx: number, cy: number, hw: number, hh: number, time: number, ui: number): boolean {
    const pad = 4 * ui;
    if (this.textBoxCount >= 0) {
      const n = Math.min(this.textBoxCount, this.textBoxes.length);
      for (let i = 0; i < n; i++) {
        const b = this.textBoxes[i];
        if (Math.abs(b.x - cx) < b.hw + hw + pad && Math.abs(b.y - cy) < b.hh + hh + pad) return true;
      }
      return false;
    }
    // Popups live ~1.9 s (delay + life) and rise up to ~240 units above the hit point.
    for (const s of this.textSpots) {
      if (time - s.t > 1.9 || time < s.t) continue;
      if (Math.abs(s.x - cx) < 90 + hw && cy > s.y - 260 && cy < s.y + 40) return true;
    }
    return false;
  }

  /** World-space overlay. */
  draw(ctx: CanvasRenderingContext2D, view: ViewInfo, state: GameState, game: GameApi, frame: RenderFrame): void {
    // World units per CSS pixel, clamped so markers neither vanish nor balloon.
    const k = view.dpr / view.scale;
    const ui = clamp(k, 0.8, 2.6);
    const time = view.time;
    const tank = state.tanks[state.activePlayer];
    const team = TEAMS[state.activePlayer];
    const aiming = state.phase === 'aiming' && !state.paused;
    ctx.globalCompositeOperation = 'source-over';

    if (frame.showAimGuide && aiming && tank.alive && !frame.attract) {
      this.drawGhost(ctx, game.lastShotPath(state.activePlayer), ui);
      const mode = frame.settings.aimGuide;
      // Gravity Well: the short guide is longer so the first bend around a body is visible.
      const gravity = state.config.mode === 'gravity' || (state.bodies?.length ?? 0) > 0;
      // The sim caps the Gravity Well guide whatever the setting; fade over the capped length (and
      // never mark the cap point as a landing).
      const len = gravity ? Math.min(mode === 'short' ? GRAVITY_AIM_GUIDE_SHORT : AIM_LEN[mode], GRAVITY_AIM_GUIDE_MAX) : AIM_LEN[mode];
      const weight = gravity ? weightClass(WEAPONS[tank.weapon]?.bodyPull ?? 1) : 1;
      if (len > 0) this.drawAim(ctx, game.aimGuide(len), len, state.activePlayer, ui, time, team, weight);
    }
    if (!frame.attract && tank.alive && (aiming || state.phase === 'turnEnd')) {
      this.drawMarker(ctx, state, ui, time);
    }
    this.drawOffscreen(ctx, view, state, ui, time);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  private drawGhost(ctx: CanvasRenderingContext2D, path: readonly { x: number; y: number }[], ui: number): void {
    if (path.length < 2) return;
    ctx.globalAlpha = 0.2;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.6 * ui;
    ctx.lineCap = 'round';
    GHOST_DASH[0] = 7 * ui;
    GHOST_DASH[1] = 9 * ui;
    ctx.setLineDash(GHOST_DASH);
    ctx.beginPath();
    ctx.moveTo(path[0].x, path[0].y);
    for (let i = 1; i < path.length; i++) ctx.lineTo(path[i].x, path[i].y);
    ctx.stroke();
    ctx.setLineDash(NO_DASH);
    ctx.globalAlpha = 1;
  }

  private drawAim(ctx: CanvasRenderingContext2D, pts: readonly { x: number; y: number }[], maxLen: number, player: 0 | 1, ui: number, time: number, team: TeamColors, weight: 0 | 1 | 2 = 1): void {
    if (pts.length < 2) return;
    // Total length (to fade relative to the visible arc).
    let total = 0;
    for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    if (total < 1) return;
    const fadeLen = Math.min(total, maxLen);
    const sprite = this.weightDots[player][weight];
    const spacing = DOT_SPACING * Math.max(1, ui * 0.8) * WEIGHT_SPACING[weight];
    const size = WEIGHT_SIZE[weight];
    // Dots march outward along the arc: all dark under-halos first (so a halo never dims a
    // neighbouring dot), then the dots.
    for (let pass = 0; pass < 2; pass++) {
      const img = pass === 0 ? this.halo : sprite, scale = pass === 0 ? DOT_HALO : 1;
      let next = (time * 34) % spacing;
      let walked = 0;
      for (let i = 1; i < pts.length; i++) {
        const ax = pts[i - 1].x, ay = pts[i - 1].y, bx = pts[i].x, by = pts[i].y;
        const seg = Math.hypot(bx - ax, by - ay);
        while (next <= walked + seg) {
          const f = seg > 0 ? (next - walked) / seg : 0;
          const x = ax + (bx - ax) * f, y = ay + (by - ay) * f;
          const u = next / fadeLen;
          const a = smoothstep(0, 0.06, u) * Math.pow(Math.max(0, 1 - u), 1.15);
          if (a > 0.01) {
            const r = (3.4 + 2.2 * (1 - u)) * ui * size * scale;
            ctx.globalAlpha = Math.min(1, a * 1.05);
            ctx.drawImage(img, x - r, y - r, r * 2, r * 2);
          }
          next += spacing;
        }
        walked += seg;
      }
    }
    // Landing reticle when the predicted path ends on something before the guide length.
    if (total < maxLen - 12) {
      const end = pts[pts.length - 1];
      const a = 0.35 + 0.65 * Math.pow(Math.max(0, 1 - total / fadeLen), 0.5);
      const pulse = 0.5 + 0.5 * Math.sin(time * 6);
      ctx.globalAlpha = a * 0.9;
      ctx.strokeStyle = team.light;
      ctx.lineWidth = 1.6 * ui;
      ctx.beginPath();
      ctx.arc(end.x, end.y, (7 + pulse * 3) * ui, 0, TAU);
      ctx.stroke();
      ctx.globalAlpha = a * 0.5;
      ctx.beginPath();
      ctx.arc(end.x, end.y, (13 + pulse * 5) * ui, 0, TAU);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  private drawMarker(ctx: CanvasRenderingContext2D, state: GameState, ui: number, time: number): void {
    const tank = state.tanks[state.activePlayer];
    const team = TEAMS[state.activePlayer];
    const pivot = turretPivot(tank);
    const appear = state.phase === 'aiming' ? clamp(state.phaseTime / 0.35, 0, 1) : 1;
    const pop = easeOutBack(appear);
    const bob = Math.sin(time * 3.4) * 3.2 * ui;
    // Clear of the dome and antenna (base art × TANK_SCALE).
    const baseY = pivot.y - 40 * TANK_SCALE - 16 * ui + bob;
    // Chevron.
    const cw = 26 * ui * pop, ch = 20 * ui * pop;
    ctx.globalAlpha = appear;
    ctx.drawImage(this.chevrons[state.activePlayer], tank.x - cw / 2, baseY - ch / 2, cw, ch);

    // Name tag early in the turn; CPU thinking dots while the CPU plans.
    const thinking = state.cpuThinking && state.phase === 'aiming';
    const dotsA = thinking ? smoothstep(0.15, 0.5, state.phaseTime) : 0;
    const tagA = state.phase === 'aiming' ? (1 - smoothstep(2.2, 2.8, state.phaseTime)) * (1 - dotsA) * appear : 0;
    const pillY = baseY - ch / 2 - 15 * ui;
    const dt = this.lastTime < 0 ? 0 : clamp(time - this.lastTime, 0, 0.1);
    this.lastTime = time;
    if (tagA > 0.01 || this.tagBlock > 0) {
      const name = state.config.players[state.activePlayer].name;
      const tag = this.tag(name, team);
      const w = tag.w * ui * 0.9, h = tag.h * ui * 0.9;
      // Fade out of the way of a score popup / callout over this tank (quick out, gentle back in).
      const covered = tagA > 0.01 && this.tagCovered(tank.x, pillY, w / 2, h / 2, time, ui);
      // Never flash in for a frame under a popup that is already there when the tag appears.
      this.tagBlock = covered ? (appear < 1 ? 1 : Math.min(1, this.tagBlock + dt * 9)) : Math.max(0, this.tagBlock - dt * 3);
    }
    const tagShown = tagA * (1 - this.tagBlock);
    if (tagShown > 0.01) {
      const name = state.config.players[state.activePlayer].name;
      const tag = this.tag(name, team);
      const w = tag.w * ui * 0.9, h = tag.h * ui * 0.9;
      ctx.globalAlpha = tagShown;
      ctx.drawImage(tag.canvas, tank.x - w / 2, pillY - h / 2 + (1 - tagA) * 6 * ui, w, h);
    }
    if (dotsA > 0.01) {
      const w = 40 * ui, h = 18 * ui;
      ctx.globalAlpha = dotsA * 0.78;
      ctx.fillStyle = 'rgba(8,12,22,0.8)';
      ctx.beginPath();
      ctx.roundRect(tank.x - w / 2, pillY - h / 2, w, h, h / 2);
      ctx.fill();
      ctx.globalAlpha = dotsA;
      ctx.fillStyle = team.light;
      for (let i = 0; i < 3; i++) {
        const ph = time * 7 - i * 0.9;
        const lift = Math.max(0, Math.sin(ph)) * 3.2 * ui;
        const r = (2.1 + Math.max(0, Math.sin(ph)) * 0.6) * ui;
        ctx.beginPath();
        ctx.arc(tank.x + (i - 1) * 9 * ui, pillY - lift + 0.5 * ui, r, 0, TAU);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  private drawOffscreen(ctx: CanvasRenderingContext2D, view: ViewInfo, state: GameState, ui: number, time: number): void {
    const ps = state.projectiles;
    let shown = 0;
    for (let i = 0; i < ps.length && shown < 6; i++) {
      const p = ps[i];
      // Above the visible area (the view top, or the HUD band covering it), or (Gravity Well
      // slingshots) off the left / right side. The marker sits just below the HUD band.
      const edge = view.top + this.safeTop / view.scale;
      const above = p.y <= edge + 6 * ui;
      const side = above ? 0 : p.x < view.left + 6 * ui ? -1 : p.x > view.right - 6 * ui ? 1 : 0;
      if (!above && side === 0) continue;
      shown++;
      const x = above ? clamp(p.x, view.left + 26 * ui, view.right - 26 * ui) : side < 0 ? view.left + 22 * ui : view.right - 22 * ui;
      const y = above ? edge + 20 * ui : clamp(p.y, edge + 40 * ui, view.bottom - 40 * ui);
      const color = WEAPONS[p.weapon].color;
      const pulse = 0.85 + 0.15 * Math.sin(time * 9 + p.id);
      const s = 9 * ui * pulse;
      // Arrow (drawn pointing up, rotated toward the projectile).
      ctx.save();
      ctx.translate(x, y);
      if (side !== 0) ctx.rotate((side * Math.PI) / 2);
      ctx.globalAlpha = 0.9;
      ctx.fillStyle = 'rgba(8,12,22,0.65)';
      ctx.beginPath();
      ctx.arc(0, 4 * ui, 15 * ui, 0, TAU);
      ctx.fill();
      ctx.fillStyle = color;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.2 * ui;
      ctx.beginPath();
      ctx.moveTo(0, -s);
      ctx.lineTo(s * 0.85, s * 0.55);
      ctx.lineTo(0, s * 0.15);
      ctx.lineTo(-s * 0.85, s * 0.55);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      if (side !== 0) continue;
      ctx.globalAlpha = 0.9;
      // Altitude above the view edge.
      const alt = Math.max(0, Math.round((edge - p.y) / 10) * 10);
      ctx.font = `600 ${Math.round(11 * ui)}px Outfit, "DM Sans", system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.fillText(`${alt}`, x + 0.8 * ui, y + 16 * ui + 0.8 * ui);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(`${alt}`, x, y + 16 * ui);
    }
    ctx.textAlign = 'start';
    ctx.textBaseline = 'alphabetic';
    ctx.globalAlpha = 1;
  }
}
