/**
 * Shaped, timed effects that are not particles: flashes, fireball cores, shockwave rings, lightning,
 * reticles, shield ripples, floating text and score popups. Objects are pooled and recycled;
 * new ones are only allocated when the pool grows (event time, never per frame).
 */
import { TAU, clamp01, easeOutBack, easeOutCubic, easeOutExpo, easeOutQuad } from '../../core/math.ts';
import { fireRamp, FIRE_STEPS, sprite, type SpriteCanvas } from '../sprites.ts';
import { drawCracks, drawDecal, drawGroundWave, drawHexGrid, drawLaser } from './shapes.ts';

export const E_FLASH = 1;      // additive glow disc that blooms then fades
export const E_FIREBALL = 2;   // additive fire-ramp core expanding with ease-out
export const E_RING = 3;       // additive expanding ring sprite
export const E_BOLT = 4;       // lightning polyline (flickers, re-jitters)
export const E_RETICLE = 5;    // seeker lock-on reticle
export const E_HEX = 6;        // shield hex ripple
export const E_TEXT = 7;       // pre-rendered floating text
export const E_LIGHT = 9;      // light only (no drawing)
export const E_IMPLODE = 10;   // contracting ring (void)
export const E_COLUMN = 11;    // vertical light column (teleport / re-form)
export const E_STROKE_RING = 12; // thin crisp ring stroke (lock-on, ripple accents)
export const E_SWIRL = 13;     // spiral cloud ripple on a gas giant (clipped to the body)
export const E_STRETCH = 14;   // shell stretched toward (tx, ty) and swallowed / sunk (black hole, gas giant)
export const E_ARC = 15;       // luminous flare along an orbit arc around (x, y) (slingshot)
export const E_RAYS = 16;      // starburst: tapered rays (n = count, r2 = length, w = base width) spinning out (skill shots)
export const E_DECAL = 17;     // ground decal splotches (pts = x, y, size triplets; spr = decal style), see fx/shapes.ts
export const E_GROUNDWAVE = 18; // flattened shockwave ring hugging the ground (r → r2, w = vertical squash, color)
export const E_LASER = 19;     // straight beam (x, y) → (tx, ty): glow, colour, white core; r = width
export const E_CRACKS = 20;    // jagged cracks growing outward over the first 40% of life (pts = polylines split by NaN)
export const E_HEXGRID = 21;   // laser hex lattice scanning up over a dome (r = radius, r2 = cell size)
export const E_HAZE = 22;      // heat-haze source (never drawn): published to post FX while alive (r = radius, a = strength)

/** E_TEXT style (stored in Effect.spr): score popup that slams in with a springy wobble (rot = initial tilt). */
export const TEXT_SLAM = 1;

export class Effect {
  type = 0;
  x = 0; y = 0; vx = 0; vy = 0;
  t = 0; life = 1; delay = 0;
  r = 0; r2 = 0; a = 1;
  rot = 0; vrot = 0;
  color = '#ffffff';
  spr = 0;
  seed = 0;
  /** Point buffer (bolts) and its used length in points. */
  pts: Float32Array | null = null;
  n = 0;
  canvas: SpriteCanvas | null = null;
  /** Canvas size in world units (text). */
  w = 0; h = 0;
  /** Light contribution while alive (0 = none). */
  lightR = 0; lightI = 0; lightColor = '#ffffff';
  /** Countdown for flicker / re-jitter / trail emission. */
  timer = 0;
  /** Normal blend instead of additive. */
  normal = false;
  /** Draw behind tanks. */
  back = false;
  /** Target / clip circle: centre (tx, ty) and radius tr (0 = no clip). Used by body-impact effects. */
  tx = 0; ty = 0; tr = 0;
  /** Identity while pooled-and-live (0 once recycled), so long-lived references can detect reuse. */
  uid = 0;
  /** Text: time (t) of the last slam pulse and its spring amplitude (score popups re-pulse on merge). */
  mark = 0; amp = 0.9;
  /** Text: seconds over which the rise (r2) completes; 0 = the whole life. */
  riseT = 0;
  /** Text: fade-out length in seconds at the end of life; 0 = 30% of the life. */
  fade = 0;
  /** Text: extra upward offset set by the floating-text layout so stacked labels never overlap. */
  lift = 0;
}

let nextUid = 1;

export class EffectPool {
  readonly active: Effect[] = [];
  private free: Effect[] = [];

  add(type: number, x: number, y: number, life: number): Effect {
    const e = this.free.pop() ?? new Effect();
    e.type = type; e.x = x; e.y = y; e.vx = 0; e.vy = 0;
    e.t = 0; e.life = life; e.delay = 0;
    e.r = 0; e.r2 = 0; e.a = 1; e.rot = 0; e.vrot = 0;
    e.color = '#ffffff'; e.spr = 0; e.seed = Math.random() * 1000;
    e.n = 0; e.canvas = null; e.w = 0; e.h = 0;
    e.lightR = 0; e.lightI = 0; e.lightColor = '#ffffff';
    e.timer = 0; e.normal = false; e.back = false;
    e.tx = 0; e.ty = 0; e.tr = 0;
    e.uid = nextUid++; e.mark = 0; e.amp = 0.9; e.riseT = 0; e.fade = 0; e.lift = 0;
    this.active.push(e);
    return e;
  }

  /** Advances time; `onTick` gets each live effect (for trails / jitter), dead ones are recycled. */
  update(dt: number, onTick: (e: Effect, dt: number) => void): void {
    const list = this.active;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (e.delay > 0) {
        e.delay -= dt;
        continue;
      }
      e.t += dt;
      if (e.t >= e.life) {
        const last = list.pop()!;
        if (last !== e) list[i--] = last;
        e.canvas = null;
        e.uid = 0;
        this.free.push(e);
        continue;
      }
      e.x += e.vx * dt;
      e.y += e.vy * dt;
      e.rot += e.vrot * dt;
      onTick(e, dt);
    }
  }

  clear(): void {
    for (const e of this.active) {
      e.canvas = null;
      e.uid = 0;
      this.free.push(e);
    }
    this.active.length = 0;
  }
}

/** Lightning: midpoint-displaced polyline from (x1,y1) to (x2,y2) written into `out` (x,y pairs). */
export function jaggedLine(out: Float32Array, x1: number, y1: number, x2: number, y2: number, segments: number, rough: number): number {
  const n = Math.min(segments, (out.length >> 1) - 1);
  const dx = x2 - x1, dy = y2 - y1;
  const len = Math.sqrt(dx * dx + dy * dy) || 1;
  const nx = -dy / len, ny = dx / len;
  let off = 0;
  for (let i = 0; i <= n; i++) {
    const f = i / n;
    // Random walk on the normal, pinned at both ends by a sine envelope.
    off += (Math.random() - 0.5) * rough * len * 0.18;
    off *= 0.82;
    const env = Math.sin(f * Math.PI);
    out[i * 2] = x1 + dx * f + nx * off * env;
    out[i * 2 + 1] = y1 + dy * f + ny * off * env;
  }
  return n + 1;
}

const fire = (): Int32Array => fireRamp();

/** Draws one effect (world transform active). Returns nothing; skips effects still delayed. */
export function drawEffect(ctx: CanvasRenderingContext2D, e: Effect, time: number, pass = 1): void {
  if (e.delay > 0) return;
  const t = clamp01(e.t / e.life);
  if (e.type === E_FIREBALL) {
    drawFireball(ctx, e, t, pass);
    return;
  }
  // Effects that live on a celestial body's disc are clipped to it.
  if (e.tr > 0 && (e.type === E_SWIRL || e.type === E_STROKE_RING || e.type === E_FLASH)) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(e.tx, e.ty, e.tr, 0, TAU);
    ctx.clip();
    drawShape(ctx, e, t, time);
    ctx.restore();
    return;
  }
  drawShape(ctx, e, t, time);
}

function drawShape(ctx: CanvasRenderingContext2D, e: Effect, t: number, time: number): void {
  switch (e.type) {
    case E_SWIRL: drawSwirl(ctx, e, t); break;
    case E_STRETCH: drawStretch(ctx, e, t); break;
    case E_ARC: drawArc(ctx, e, t); break;
    case E_RAYS: drawRays(ctx, e, t); break;
    case E_DECAL: drawDecal(ctx, e, t, time); break;
    case E_GROUNDWAVE: drawGroundWave(ctx, e, t); break;
    case E_LASER: drawLaser(ctx, e, t, time); break;
    case E_CRACKS: drawCracks(ctx, e, t); break;
    case E_HEXGRID: drawHexGrid(ctx, e, t, time); break;
    case E_FLASH: {
      // Blooms in fast, fades with a soft tail.
      const s = e.r * (0.55 + 0.45 * easeOutExpo(t)) * 2;
      const a = e.a * (1 - t) * (1 - t);
      ctx.globalAlpha = a > 1 ? 1 : a;
      ctx.drawImage(sprite(e.spr), e.x - s / 2, e.y - s / 2, s, s);
      break;
    }
    case E_RING: {
      const g = easeOutCubic(t);
      const rr = e.r + (e.r2 - e.r) * g;
      const s = rr * 2 / 0.68;
      const a = e.a * (1 - t) * (1 - t * 0.5);
      ctx.globalAlpha = clamp01(a);
      ctx.drawImage(sprite(e.spr), e.x - s / 2, e.y - s / 2, s, s);
      break;
    }
    case E_STROKE_RING: {
      const g = easeOutExpo(t);
      const rr = e.r + (e.r2 - e.r) * g;
      ctx.globalAlpha = clamp01(e.a * (1 - t));
      ctx.strokeStyle = e.color;
      ctx.lineWidth = Math.max(0.5, e.w * (1 - t * 0.7));
      ctx.beginPath();
      ctx.arc(e.x, e.y, rr, 0, TAU);
      ctx.stroke();
      break;
    }
    case E_IMPLODE: {
      // Contracts with ease-in, getting brighter as it closes.
      const g = t * t;
      const rr = e.r * (1 - g) + 2;
      const s = rr * 2 / 0.68;
      ctx.globalAlpha = clamp01(e.a * (0.3 + 0.7 * t));
      ctx.drawImage(sprite(e.spr), e.x - s / 2, e.y - s / 2, s, s);
      break;
    }
    case E_BOLT: drawBolt(ctx, e, t); break;
    case E_RETICLE: drawReticle(ctx, e, t, time); break;
    case E_HEX: drawHex(ctx, e, t); break;
    case E_TEXT: drawText(ctx, e); break;
    case E_COLUMN: {
      const a = e.a * Math.sin(t * Math.PI);
      const w = e.r * (1 - t * 0.6);
      ctx.globalAlpha = clamp01(a);
      ctx.drawImage(sprite(e.spr), e.x - w, e.y - e.r2, w * 2, e.r2 * 1.15);
      break;
    }
  }
}

/**
 * Fireball: a cluster of lobes that billow outward and upward from the blast point. The normal pass
 * paints an opaque-ish orange/red body (readable over bright skies); the additive pass adds the
 * white-hot core and glow.
 */
function drawFireball(ctx: CanvasRenderingContext2D, e: Effect, t: number, pass: number): void {
  const ramp = fire();
  const g = easeOutCubic(t);
  const fadeIn = t < 0.05 ? t / 0.05 : 1;
  const a = e.a * fadeIn * (1 - easeOutQuad(t));
  if (a <= 0.01) return;
  const lobes = 6;
  for (let i = 0; i <= lobes; i++) {
    // Lobe 0 is the centre; others sit on a ring, drifting outward/up as the ball grows.
    const ang = i === 0 ? 0 : (i / lobes) * TAU + e.seed;
    const dist = i === 0 ? 0 : e.r * (0.22 + 0.38 * g) * (0.8 + 0.4 * Math.sin(e.seed * 3 + i * 1.7) ** 2);
    const lx = e.x + Math.cos(ang) * dist;
    const ly = e.y + Math.sin(ang) * dist * 0.85 - e.r * 0.35 * g * g;
    const ls = e.r * (i === 0 ? 1.5 : 1.1) * (0.4 + 0.8 * g) * (0.85 + 0.3 * Math.sin(i * 2.3 + e.seed) ** 2);
    // Outer lobes cool faster than the centre.
    let si = ((t * (i === 0 ? 0.8 : 1.05)) * FIRE_STEPS) | 0;
    if (si >= FIRE_STEPS) si = FIRE_STEPS - 1;
    if (pass === 0) {
      // Body: saturated orange → red → soot, never white.
      const bodyA = a * (t < 0.08 ? 0.4 + 0.6 * t / 0.08 : 1) * 0.9;
      ctx.globalAlpha = clamp01(bodyA);
      const bs = ls * 1.05;
      ctx.drawImage(sprite(ramp[Math.min(FIRE_STEPS - 1, Math.max(5, si + 5))]), lx - bs / 2, ly - bs / 2, bs, bs);
    } else {
      // Additive glow fades faster than the body so the cooling ball turns to soot, not pink haze.
      ctx.globalAlpha = clamp01(a * (1 - t) * (i === 0 ? 0.85 : 0.5));
      const k = Math.min(FIRE_STEPS - 1, si + (i === 0 ? 1 : 3));
      ctx.drawImage(sprite(ramp[k]), lx - ls * 0.4, ly - ls * 0.4, ls * 0.8, ls * 0.8);
    }
  }
  if (pass === 1) {
    // White-hot inner core shrinking as it cools.
    const cs = e.r * 0.8 * (1 - t) * (1 - t) * (0.6 + 0.4 * g);
    if (cs > 1) {
      ctx.globalAlpha = clamp01(a * 1.3);
      ctx.drawImage(sprite(ramp[0]), e.x - cs / 2, e.y - cs / 2 - e.r * 0.2 * g, cs, cs);
    }
  }
}

function drawBolt(ctx: CanvasRenderingContext2D, e: Effect, t: number): void {
  const pts = e.pts;
  if (!pts || e.n < 2) return;
  // Strobe: bright on most frames, with dips for a crackling feel.
  const strobe = (e.timer % 0.06) < 0.045 ? 1 : 0.35;
  const a = e.a * (1 - t * t) * strobe;
  if (a <= 0.01) return;
  ctx.beginPath();
  ctx.moveTo(pts[0], pts[1]);
  for (let i = 1; i < e.n; i++) ctx.lineTo(pts[i * 2], pts[i * 2 + 1]);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = e.color;
  ctx.globalAlpha = clamp01(a * 0.22);
  ctx.lineWidth = e.r * 5;
  ctx.stroke();
  ctx.globalAlpha = clamp01(a * 0.55);
  ctx.lineWidth = e.r * 2;
  ctx.stroke();
  ctx.strokeStyle = '#ffffff';
  ctx.globalAlpha = clamp01(a);
  ctx.lineWidth = e.r * 0.7;
  ctx.stroke();
}

function drawReticle(ctx: CanvasRenderingContext2D, e: Effect, t: number, time: number): void {
  // Snaps in from large, rotates, pulses, then fades.
  const inT = clamp01(t / 0.25);
  const rr = e.r * (1.9 - 0.9 * easeOutBack(inT));
  const a = e.a * (t > 0.7 ? (1 - t) / 0.3 : 1);
  ctx.globalAlpha = clamp01(a);
  ctx.strokeStyle = e.color;
  ctx.lineWidth = 2.4;
  const rot = e.rot + (1 - inT) * 1.4;
  ctx.beginPath();
  for (let k = 0; k < 4; k++) {
    const a0 = rot + k * (TAU / 4) + 0.22;
    ctx.moveTo(e.x + Math.cos(a0) * rr, e.y + Math.sin(a0) * rr);
    ctx.arc(e.x, e.y, rr, a0, a0 + TAU / 4 - 0.44);
  }
  ctx.stroke();
  // Inward ticks.
  ctx.beginPath();
  for (let k = 0; k < 4; k++) {
    const a0 = rot + k * (TAU / 4);
    const c = Math.cos(a0), s = Math.sin(a0);
    ctx.moveTo(e.x + c * (rr + 7), e.y + s * (rr + 7));
    ctx.lineTo(e.x + c * (rr - 7), e.y + s * (rr - 7));
  }
  ctx.lineWidth = 3;
  ctx.stroke();
  // Pulsing centre dot.
  const p = 0.6 + 0.4 * Math.sin(time * 18);
  ctx.globalAlpha = clamp01(a * p);
  ctx.fillStyle = e.color;
  ctx.beginPath();
  ctx.arc(e.x, e.y, 3, 0, TAU);
  ctx.fill();
}

function drawHex(ctx: CanvasRenderingContext2D, e: Effect, t: number): void {
  // Ripple of hexagon cells radiating from the centre over a bubble.
  const front = easeOutCubic(t) * e.r * 1.15;
  const cell = e.r2;
  const a = e.a * (1 - t);
  ctx.strokeStyle = e.color;
  ctx.lineWidth = 1.6;
  const rows = Math.ceil(e.r / (cell * 1.5)) + 1;
  const hw = cell * Math.sqrt(3);
  ctx.beginPath();
  for (let row = -rows; row <= rows; row++) {
    const cy = row * cell * 1.5;
    const off = (row & 1) * hw * 0.5;
    for (let col = -rows; col <= rows; col++) {
      const cx = col * hw + off;
      const d = Math.sqrt(cx * cx + cy * cy);
      if (d > e.r) continue;
      const band = 1 - Math.abs(d - front) / (cell * 2.2);
      if (band <= 0) continue;
      const k = cell * 0.92 * (0.75 + 0.25 * band);
      for (let v = 0; v <= 6; v++) {
        const ang = Math.PI / 6 + v * (TAU / 6);
        const px = e.x + cx + Math.cos(ang) * k, py = e.y + cy + Math.sin(ang) * k;
        if (v === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
    }
  }
  ctx.globalAlpha = clamp01(a);
  ctx.stroke();
}

/** Current upward drift of a floating text (world units). */
export function textRise(e: Effect): number {
  return easeOutCubic(clamp01(e.t / (e.riseT > 0 ? e.riseT : e.life))) * e.r2;
}

function drawText(ctx: CanvasRenderingContext2D, e: Effect): void {
  const c = e.canvas;
  if (!c) return;
  const t = e.t;
  let s: number, rot = 0;
  if (e.spr === TEXT_SLAM) {
    // Score popup: slams in oversized and tilted, settles with a springy wobble, then rises and fades.
    // Merged hits re-pulse it (mark = time of the last pulse, amp = its strength).
    const k = clamp01((t - e.mark) / 0.5);
    const spring = Math.exp(-7 * k) * Math.cos(k * 15);
    s = (1 + e.amp * spring) * e.r;
    rot = e.rot * spring;
  } else {
    // Bouncy pop (ease-out-back).
    const pop = t < 0.32 ? easeOutBack(t / 0.32, 2.6) : 1;
    s = (0.25 + 0.75 * pop) * e.r;
  }
  const rise = textRise(e) + e.lift;
  const fadeLen = e.fade > 0 ? e.fade : e.life * 0.3;
  const fade = clamp01((e.life - t) / fadeLen) * (e.spr === TEXT_SLAM ? clamp01(t / 0.06) : 1);
  const w = e.w * s, h = e.h * s;
  ctx.globalAlpha = fade * e.a;
  if (rot !== 0) {
    ctx.save();
    ctx.translate(e.x, e.y - rise);
    ctx.rotate(rot);
    ctx.drawImage(c, -w / 2, -h / 2, w, h);
    ctx.restore();
  } else {
    ctx.drawImage(c, e.x - w / 2, e.y - rise - h / 2, w, h);
  }
}

/**
 * Starburst: n tapered rays (alternating long and short) shooting out from (x, y) while spinning
 * slowly; a wide soft pass under a narrow bright one. color = ray colour, spr = optional core sprite.
 */
function drawRays(ctx: CanvasRenderingContext2D, e: Effect, t: number): void {
  const g = easeOutCubic(clamp01(t / 0.45));
  const a = e.a * (t < 0.06 ? t / 0.06 : 1) * (1 - t) * (1 - t * 0.4);
  if (a <= 0.01) return;
  const n = e.n > 0 ? e.n : 12;
  const L = e.r + (e.r2 - e.r) * g;
  ctx.fillStyle = e.color;
  for (let pass = 0; pass < 2; pass++) {
    const wk = pass === 0 ? 2.4 : 1;
    ctx.globalAlpha = clamp01(a * (pass === 0 ? 0.28 : 0.9));
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const ang = e.rot + (i / n) * TAU;
      const len = L * (i & 1 ? 0.55 : 1) * (pass === 0 ? 1.08 : 1);
      const hw = e.w * wk * (i & 1 ? 0.7 : 1) * (1 - 0.5 * t);
      const c = Math.cos(ang), s = Math.sin(ang);
      const r0 = L * 0.1;
      ctx.moveTo(e.x + c * r0 - s * hw, e.y + s * r0 + c * hw);
      ctx.lineTo(e.x + c * len, e.y + s * len);
      ctx.lineTo(e.x + c * r0 + s * hw, e.y + s * r0 - c * hw);
      ctx.closePath();
    }
    ctx.fill();
  }
  if (e.spr) {
    const s = L * 0.9 * (1 - t * 0.5);
    ctx.globalAlpha = clamp01(a);
    ctx.drawImage(sprite(e.spr), e.x - s / 2, e.y - s / 2, s, s);
  }
}

/**
 * Gas-giant cloud swirl: three spiral arms and an expanding elliptical ripple, flattened like the
 * cloud bands (w = vertical squash), spinning (rot/vrot) and fading. r → r2 = start/end radius.
 */
function drawSwirl(ctx: CanvasRenderingContext2D, e: Effect, t: number): void {
  const g = easeOutCubic(t);
  const R = e.r + (e.r2 - e.r) * g;
  const sq = e.w || 0.5;
  const a = e.a * (t < 0.1 ? t / 0.1 : 1) * (1 - t) * (1 - t);
  if (a <= 0.01) return;
  ctx.lineCap = 'round';
  ctx.strokeStyle = e.color;
  for (let pass = 0; pass < 2; pass++) {
    ctx.beginPath();
    for (let k = 0; k < 3; k++) {
      const base = e.rot + k * (TAU / 3);
      for (let i = 0; i <= 16; i++) {
        const s = i / 16;
        const ang = base + s * 2.6;
        const rad = R * (0.12 + 0.88 * s);
        const x = e.x + Math.cos(ang) * rad, y = e.y + Math.sin(ang) * rad * sq;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
    }
    ctx.globalAlpha = clamp01(a * (pass === 0 ? 0.3 : 0.75));
    ctx.lineWidth = pass === 0 ? Math.max(2, R * 0.16) : Math.max(1, R * 0.045);
    ctx.stroke();
  }
  // Ripple: two thin ellipses running ahead of the arms.
  for (let k = 0; k < 2; k++) {
    const rr = R * (1.1 + 0.35 * k) * (0.6 + 0.4 * g);
    ctx.globalAlpha = clamp01(a * (0.55 - 0.2 * k));
    ctx.lineWidth = Math.max(0.8, R * 0.03);
    ctx.beginPath();
    ctx.ellipse(e.x, e.y, rr, rr * sq, 0, 0, TAU);
    ctx.stroke();
  }
}

/**
 * A shell stretched along the line to (tx, ty): the head accelerates toward the target, the tail
 * lags, the body thins to a thread. spr = 0 swallow (bright to the end, black hole), 1 = sink (fades
 * with depth, gas giant). r = shell width, r2 = fraction of the way to the target the head reaches.
 */
function drawStretch(ctx: CanvasRenderingContext2D, e: Effect, t: number): void {
  const dx = e.tx - e.x, dy = e.ty - e.y;
  const ease = t * t * t;
  const head = ease * e.r2;
  const tail = (t < 0.25 ? 0 : ((t - 0.25) / 0.75) ** 2) * e.r2 * 0.98;
  const hx = e.x + dx * head, hy = e.y + dy * head;
  const qx = e.x + dx * tail, qy = e.y + dy * tail;
  const sink = e.spr === 1;
  const a = e.a * (sink ? (1 - t) : (t > 0.85 ? (1 - t) / 0.15 : 1));
  const w = e.r * (sink ? 1 - t * 0.5 : 1 - t * 0.85);
  if (a <= 0.01 || w <= 0.1) return;
  ctx.lineCap = 'round';
  const grad = ctx.createLinearGradient(qx, qy, hx + 0.01, hy);
  grad.addColorStop(0, sink ? 'rgba(255,255,255,0)' : e.color);
  grad.addColorStop(1, e.color);
  ctx.strokeStyle = grad;
  ctx.globalAlpha = clamp01(a * 0.45);
  ctx.lineWidth = w * 2.6;
  ctx.beginPath(); ctx.moveTo(qx, qy); ctx.lineTo(hx, hy); ctx.stroke();
  ctx.globalAlpha = clamp01(a);
  ctx.lineWidth = w;
  ctx.stroke();
  ctx.strokeStyle = '#ffffff';
  ctx.globalAlpha = clamp01(a * 0.9);
  ctx.lineWidth = w * 0.35;
  ctx.stroke();
}

/**
 * Slingshot flare along the predicted swing path stored in pts (n points, evenly spaced in time over
 * r seconds, starting where the projectile entered the slingshot zone). Ahead of the projectile the
 * curve shimmers faintly (shows where the body is bending the shot); behind it the path flares
 * brightly and cools within ~0.25 s. Fades out over the last (life - r) seconds.
 */
function drawArc(ctx: CanvasRenderingContext2D, e: Effect, _t: number): void {
  const pts = e.pts;
  const n = e.n;
  if (!pts || n < 2) return;
  const T = e.r;
  const head = Math.min(1, e.t / T);
  const fade = (e.t < 0.06 ? e.t / 0.06 : 1) * (e.t > T ? Math.max(0, 1 - (e.t - T) / (e.life - T)) : 1);
  if (fade <= 0.01) return;
  ctx.lineCap = 'butt';
  // Soft halo: glow sprites along the path (round and seamless where a wide stroke would show ends).
  const halo = sprite(e.spr);
  for (let i = 0; i < n; i += 2) {
    const u = i / (n - 1);
    const k = u <= head ? Math.exp(-((head - u) * T) / 0.13) : 0.2 * Math.max(0, 1 - (u - head) / 0.6);
    const al = e.a * 0.32 * k * fade;
    if (al < 0.01) continue;
    const d = e.w * (u <= head ? 6 : 3.5) * (0.6 + 0.4 * k);
    ctx.globalAlpha = clamp01(al);
    ctx.drawImage(halo, pts[i * 2] - d / 2, pts[i * 2 + 1] - d / 2, d, d);
  }
  for (let pass = 1; pass < 3; pass++) {
    ctx.strokeStyle = pass === 2 ? '#ffffff' : e.color;
    const wMul = pass === 1 ? 1.6 : 0.6;
    const aMul = pass === 1 ? 0.75 : 0.95;
    for (let i = 0; i < n - 1; i++) {
      const u = (i + 0.5) / (n - 1);
      let k: number, wk: number;
      if (u <= head) {
        const age = (head - u) * T;
        k = Math.exp(-age / 0.13);
        wk = 0.5 + 0.5 * k;
      } else {
        // Preview of the bend ahead: faint, thin, dimming with distance; no hot core.
        if (pass === 2) continue;
        k = 0.2 * Math.max(0, 1 - (u - head) / 0.6);
        wk = 0.35;
      }
      const al = e.a * aMul * k * fade;
      if (al < 0.01) continue;
      ctx.globalAlpha = clamp01(al);
      ctx.lineWidth = e.w * wMul * wk;
      ctx.beginPath();
      ctx.moveTo(pts[i * 2], pts[i * 2 + 1]);
      ctx.lineTo(pts[i * 2 + 2], pts[i * 2 + 3]);
      ctx.stroke();
    }
  }
}
