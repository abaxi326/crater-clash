/** Bake-time painters for the hull (body, skirt, deck details) in hull space, facing right. */
import { colorAlpha } from './bake.ts';
import type { TankPalette } from './palette.ts';
import { EXHAUST_X, EXHAUST_Y, HEADLIGHT_X, HEADLIGHT_Y, HULL_TOP, SKIRT_BOTTOM, SKIRT_TOP, hullPath, skirtPath } from './shape.ts';

/** Battle-wear tier (see wearTier()): 0 = pristine, 1 = scorch marks, 2 = heavy scorch, dents and chipped paint, 3 = missing panel. */
export type DamageTier = 0 | 1 | 2 | 3;

/** Location of the torn panel (tier 3) whose interior glows (dynamic pulse drawn on top). */
export const TORN_X = 10.2;
export const TORN_Y = -16.6;

/** Maps cosmetic wear (tankWear(), 0..1) to a baked sprite tier. */
export function wearTier(wear: number): DamageTier {
  return wear >= 0.75 ? 3 : wear >= 0.45 ? 2 : wear >= 0.15 ? 1 : 0;
}


function vgrad(ctx: CanvasRenderingContext2D, y0: number, y1: number, stops: [number, string][]): CanvasGradient {
  const g = ctx.createLinearGradient(0, y0, 0, y1);
  for (const [o, c] of stops) g.addColorStop(o, c);
  return g;
}

function rivet(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, pal: TankPalette): void {
  ctx.fillStyle = colorAlpha(pal.paintDeep, 0.85);
  ctx.beginPath();
  ctx.arc(x + 0.15, y + 0.2, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = pal.paintLight;
  ctx.beginPath();
  ctx.arc(x - 0.1, y - 0.1, r * 0.72, 0, Math.PI * 2);
  ctx.fill();
}

/** Engraved panel line: dark groove with a light lip underneath. */
function groove(ctx: CanvasRenderingContext2D, pts: number[], dark: string, light: string): void {
  ctx.lineWidth = 0.45;
  ctx.strokeStyle = light;
  ctx.beginPath();
  ctx.moveTo(pts[0] + 0.25, pts[1] + 0.35);
  for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i] + 0.25, pts[i + 1] + 0.35);
  ctx.stroke();
  ctx.strokeStyle = dark;
  ctx.beginPath();
  ctx.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
  ctx.stroke();
}

/** Blotchy soot mark (confined to already-painted pixels via source-atop). */
function scorch(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, a: number): void {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, `rgba(16,12,10,${a})`);
  g.addColorStop(0.55, `rgba(28,20,16,${a * 0.6})`);
  g.addColorStop(1, 'rgba(30,22,18,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(x, y, r * 1.25, r * 0.85, 0.3, 0, Math.PI * 2);
  ctx.fill();
}

/** Small dent: shadowed crescent with a bright lower lip. */
function dent(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, pal: TankPalette): void {
  ctx.fillStyle = colorAlpha(pal.paintDeep, 0.75);
  ctx.beginPath();
  ctx.ellipse(x, y, r, r * 0.7, -0.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = colorAlpha(pal.spec, 0.55);
  ctx.lineWidth = 0.4;
  ctx.beginPath();
  ctx.ellipse(x, y, r, r * 0.7, -0.2, 0.2, Math.PI - 0.3);
  ctx.stroke();
}

function exhaust(ctx: CanvasRenderingContext2D, pal: TankPalette): void {
  // Short upswept pipe behind the rear deck.
  const x = EXHAUST_X, y = EXHAUST_Y;
  ctx.fillStyle = vgrad(ctx, y - 2, y + 2, [[0, pal.metalLight], [0.5, pal.metal], [1, pal.metalDark]]);
  ctx.beginPath();
  ctx.moveTo(x + 6, y - 1.5);
  ctx.lineTo(x - 0.4, y - 2.6);
  ctx.quadraticCurveTo(x - 2.1, y - 2.8, x - 2.3, y - 1.1);
  ctx.lineTo(x - 2.0, y + 1.0);
  ctx.lineTo(x + 6, y + 1.8);
  ctx.closePath();
  ctx.fill();
  // Pipe mouth.
  ctx.fillStyle = '#0b0b0d';
  ctx.beginPath();
  ctx.ellipse(x - 2.15, y - 0.8, 0.65, 1.55, 0.12, 0, Math.PI * 2);
  ctx.fill();
  // Heat ring.
  ctx.strokeStyle = colorAlpha('#000000', 0.35);
  ctx.lineWidth = 0.5;
  ctx.beginPath();
  ctx.moveTo(x + 1.6, y - 2.4);
  ctx.lineTo(x + 1.8, y + 1.3);
  ctx.stroke();
}

function headlight(ctx: CanvasRenderingContext2D, pal: TankPalette): void {
  const x = HEADLIGHT_X, y = HEADLIGHT_Y;
  ctx.fillStyle = pal.metalDark;
  ctx.beginPath();
  ctx.roundRect(x - 2.6, y - 1.9, 4.6, 3.8, 1.2);
  ctx.fill();
  const g = ctx.createRadialGradient(x + 0.9, y - 0.3, 0, x + 0.9, y, 1.9);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(0.45, pal.lamp);
  g.addColorStop(1, '#c79a3c');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(x + 1.1, y, 1.05, 1.5, 0, 0, Math.PI * 2);
  ctx.fill();
  // Visor.
  ctx.fillStyle = pal.metal;
  ctx.beginPath();
  ctx.moveTo(x - 2.8, y - 2.0);
  ctx.lineTo(x + 2.6, y - 2.3);
  ctx.lineTo(x + 2.0, y - 1.3);
  ctx.lineTo(x - 2.6, y - 1.1);
  ctx.closePath();
  ctx.fill();
}

/** Stowage bin with a strap on the rear deck. */
function stowage(ctx: CanvasRenderingContext2D, pal: TankPalette): void {
  const x0 = -22.2, x1 = -15.4, y0 = -23.7, y1 = HULL_TOP + 0.3;
  ctx.fillStyle = vgrad(ctx, y0, y1, [[0, pal.metalLight], [0.35, pal.metal], [1, pal.metalDark]]);
  ctx.beginPath();
  ctx.roundRect(x0, y0, x1 - x0, y1 - y0, 0.8);
  ctx.fill();
  ctx.strokeStyle = pal.outline;
  ctx.lineWidth = 0.55;
  ctx.stroke();
  // Lid line and strap.
  ctx.fillStyle = colorAlpha(pal.metalDark, 0.9);
  ctx.fillRect(x0 + 0.4, y0 + 1.1, x1 - x0 - 0.8, 0.35);
  ctx.fillStyle = pal.paintDark;
  ctx.fillRect(x0 + 2.6, y0 - 0.1, 1.3, y1 - y0 + 0.1);
  ctx.fillStyle = colorAlpha(pal.spec, 0.7);
  ctx.fillRect(x0 + 0.6, y0 + 0.35, x1 - x0 - 1.2, 0.35);
}

/** Team roundel on the hull side. */
function emblem(ctx: CanvasRenderingContext2D, pal: TankPalette, x: number, y: number): void {
  ctx.fillStyle = colorAlpha(pal.paintDeep, 0.55);
  ctx.beginPath();
  ctx.arc(x + 0.2, y + 0.3, 2.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = pal.paintLight;
  ctx.beginPath();
  ctx.arc(x, y, 2.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = pal.paint;
  ctx.beginPath();
  ctx.arc(x, y, 1.75, 0, Math.PI * 2);
  ctx.fill();
  // Forward chevron.
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 0.75;
  ctx.beginPath();
  ctx.moveTo(x - 0.7, y - 1.0);
  ctx.lineTo(x + 0.6, y);
  ctx.lineTo(x - 0.7, y + 1.0);
  ctx.stroke();
}

/** Paints hull body + skirt + deck details. Region: x -31..31, y -24..-8. */
export function paintHull(ctx: CanvasRenderingContext2D, pal: TankPalette, tier: DamageTier): void {
  exhaust(ctx, pal);

  // --- Body ---------------------------------------------------------------------------
  const body = new Path2D();
  hullPath(body);
  ctx.fillStyle = vgrad(ctx, HULL_TOP, -11, [[0, pal.paintLight], [0.16, pal.paint], [0.7, pal.paint], [1, pal.paintDark]]);
  ctx.fill(body);
  ctx.save();
  ctx.clip(body);
  // Sloped faces: rear plate catches the key light, glacis falls into half shade.
  ctx.fillStyle = colorAlpha(pal.spec, 0.22);
  ctx.beginPath();
  ctx.moveTo(-26, -11);
  ctx.lineTo(-24.2, -17.4);
  ctx.quadraticCurveTo(-23.6, -19.6, -21.4, -20.1);
  ctx.lineTo(-19.5, -20.3);
  ctx.lineTo(-21.6, -11);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = colorAlpha(pal.paintDeep, 0.28);
  ctx.beginPath();
  ctx.moveTo(18.4, -19.6);
  ctx.lineTo(28, -13.5);
  ctx.lineTo(28, -11);
  ctx.lineTo(20.4, -11);
  ctx.lineTo(15.6, -19.8);
  ctx.closePath();
  ctx.fill();
  // Specular deck strip.
  ctx.fillStyle = vgrad(ctx, HULL_TOP, HULL_TOP + 2.4, [[0, colorAlpha(pal.spec, 0.8)], [1, colorAlpha(pal.spec, 0)]]);
  ctx.fillRect(-24, HULL_TOP, 44, 2.4);
  ctx.restore();

  // Panel lines.
  const gd = colorAlpha(pal.paintDeep, 0.8);
  const gl = colorAlpha(pal.paintLight, 0.55);
  groove(ctx, [-16.6, -20.2, -17.6, -13.8], gd, gl);
  groove(ctx, [6.2, -20.3, 6.2, -13.8], gd, gl);
  groove(ctx, [15.8, -19.9, 21.4, -13.8], gd, gl);
  // Engine grille on the rear deck.
  ctx.fillStyle = colorAlpha(pal.paintDeep, 0.7);
  for (let i = 0; i < 4; i++) ctx.fillRect(-14.6 + i * 2.2, -19.6, 1.2, 2.6);
  ctx.fillStyle = colorAlpha(pal.paintLight, 0.5);
  for (let i = 0; i < 4; i++) ctx.fillRect(-14.6 + i * 2.2, -17.0, 1.2, 0.35);

  // Rim light along the deck and glacis.
  ctx.strokeStyle = colorAlpha(pal.rim, 0.95);
  ctx.lineWidth = 0.6;
  ctx.beginPath();
  ctx.moveTo(-23.9, -18.2);
  ctx.quadraticCurveTo(-23.4, -19.9, -21.4, -20.2);
  ctx.lineTo(-16.8, HULL_TOP + 0.15);
  ctx.lineTo(14.8, HULL_TOP + 0.15);
  ctx.quadraticCurveTo(17, HULL_TOP + 0.25, 18.4, -19.45);
  ctx.lineTo(25.2, -15.1);
  ctx.stroke();

  stowage(ctx, pal);
  headlight(ctx, pal);

  // --- Skirt --------------------------------------------------------------------------
  const skirt = new Path2D();
  skirtPath(skirt);
  ctx.fillStyle = vgrad(ctx, SKIRT_TOP, SKIRT_BOTTOM, [[0, pal.paintLight], [0.22, pal.paint], [0.75, pal.paintDark], [1, pal.paintDeep]]);
  ctx.fill(skirt);
  // Under-lip shadow on the hull above the skirt.
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.fillRect(-26, SKIRT_TOP - 0.9, 53, 0.8);
  // Skirt top highlight and segment seams.
  ctx.strokeStyle = colorAlpha(pal.rim, 0.85);
  ctx.lineWidth = 0.5;
  ctx.beginPath();
  ctx.moveTo(-27.4, SKIRT_TOP + 0.55);
  ctx.lineTo(27.6, SKIRT_TOP + 0.2);
  ctx.stroke();
  for (const sx of [-13.5, 0.5, 14.5]) groove(ctx, [sx, SKIRT_TOP + 0.7, sx - 0.3, SKIRT_BOTTOM - 0.4], gd, gl);
  for (let x = -24; x <= 24; x += 5.4) rivet(ctx, x, SKIRT_TOP + 1.7, 0.55, pal);
  emblem(ctx, pal, -6.5, -16.6);

  // --- Battle wear (cosmetic, from tankWear()) ---------------------------------------
  if (tier >= 1) {
    ctx.save();
    ctx.globalCompositeOperation = 'source-atop';
    scorch(ctx, -12.5, -16.2, 3.2, 0.5);
    scorch(ctx, 22.5, -11.4, 2.6, 0.5);
    if (tier >= 2) {
      scorch(ctx, -20.5, -12.4, 3.6, 0.65);
      scorch(ctx, 2, -19.6, 3.2, 0.55);
      scorch(ctx, -5, -10.4, 3.4, 0.5);
    }
    if (tier >= 3) {
      scorch(ctx, TORN_X, TORN_Y, 5.6, 0.9);
      scorch(ctx, -12.5, -16.2, 5, 0.55);
      scorch(ctx, 16, -12, 4.2, 0.6);
    }
    ctx.restore();
    dent(ctx, 20.2, -11.2, 0.95, pal);
    chip(ctx, -9.4, -19.9, 2.6, 0.25, pal);
    if (tier >= 2) {
      dent(ctx, -1.6, -15.6, 1.3, pal);
      dent(ctx, -19.4, -14.6, 1.05, pal);
      chip(ctx, 12.4, -13.2, 3.1, -0.35, pal);
      chip(ctx, -23.2, -9.6, 2.2, 0.1, pal);
    }
    if (tier >= 3) {
      dent(ctx, 3.8, -12.4, 1.2, pal);
      chip(ctx, -2.8, -20.1, 3.4, 0.05, pal);
    }
  }
  if (tier >= 3) tornPanel(ctx, pal);
}

/** Chipped paint: a short scrape exposing bright bare metal with a dark lower edge. */
function chip(ctx: CanvasRenderingContext2D, x: number, y: number, len: number, rot: number, pal: TankPalette): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.fillStyle = colorAlpha(pal.paintDeep, 0.7);
  ctx.beginPath();
  ctx.ellipse(0.1, 0.25, len * 0.5, 0.42, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = pal.metalLight;
  ctx.beginPath();
  ctx.ellipse(0, 0, len * 0.5, 0.3, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** Missing plate exposing the hot interior (glow pulse is added live). */
function tornPanel(ctx: CanvasRenderingContext2D, pal: TankPalette): void {
  const x = TORN_X, y = TORN_Y;
  ctx.beginPath();
  ctx.moveTo(x - 3.6, y - 2.0);
  ctx.lineTo(x - 1.2, y - 2.6);
  ctx.lineTo(x - 0.4, y - 1.6);
  ctx.lineTo(x + 2.6, y - 2.4);
  ctx.lineTo(x + 3.4, y + 0.2);
  ctx.lineTo(x + 2.2, y + 1.9);
  ctx.lineTo(x - 0.8, y + 2.2);
  ctx.lineTo(x - 2.4, y + 1.2);
  ctx.lineTo(x - 3.9, y + 1.6);
  ctx.closePath();
  const g = ctx.createRadialGradient(x, y + 0.3, 0, x, y, 3.8);
  g.addColorStop(0, '#ffd27a');
  g.addColorStop(0.35, '#ff6a1c');
  g.addColorStop(0.75, '#5a1408');
  g.addColorStop(1, '#140806');
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = pal.metalLight;
  ctx.lineWidth = 0.4;
  ctx.stroke();
  // Exposed ribs.
  ctx.strokeStyle = 'rgba(20,8,6,0.85)';
  ctx.lineWidth = 0.55;
  ctx.beginPath();
  ctx.moveTo(x - 1.4, y - 2.2);
  ctx.lineTo(x - 1.6, y + 1.8);
  ctx.moveTo(x + 1.2, y - 2.2);
  ctx.lineTo(x + 1.0, y + 1.9);
  ctx.stroke();
}

