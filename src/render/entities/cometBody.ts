/**
 * Comet projectile: a tumbling icy nucleus inside a glowing coma, a faint bow arc ahead of it and a
 * cross glint; everything brightens with speed (the ion tail itself is drawn by cometTrail.ts).
 */
import type { ProjectileState } from '../../core/types.ts';
import { blit, coreSprite, glowSprite, starSprite } from './sprites.ts';

const TAU = Math.PI * 2;
const COMA = '#5fd7ff';
const ICE = '#cff8ff';
const OUTLINE = 'rgba(8,16,30,0.7)';

/** Nucleus outline: 9 lumpy vertices (unit radius), fixed so the rock tumbles as one shape. */
const VERTS = 9;
const NUC = new Float32Array(VERTS * 2);
for (let i = 0; i < VERTS; i++) {
  const a = (i / VERTS) * TAU;
  const r = 0.78 + 0.22 * Math.abs(Math.sin(i * 2.71 + 0.6)) + (i % 3 === 0 ? -0.1 : 0);
  NUC[i * 2] = Math.cos(a) * r;
  NUC[i * 2 + 1] = Math.sin(a) * r * 0.86;
}

let nucGrad: CanvasGradient | null = null;
let nucCtx: CanvasRenderingContext2D | null = null;

function gradient(ctx: CanvasRenderingContext2D): CanvasGradient {
  if (!nucGrad || nucCtx !== ctx) {
    // Unit-radius radial gradient (scaled by the transform): bright frost top-left, blue-grey ice, dark.
    const g = ctx.createRadialGradient(-0.35, -0.4, 0.05, 0, 0, 1.05);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.3, '#d6f4ff');
    g.addColorStop(0.7, '#7fb3d4');
    g.addColorStop(1, '#2f5272');
    nucGrad = g;
    nucCtx = ctx;
  }
  return nucGrad;
}

export function drawCometBody(ctx: CanvasRenderingContext2D, p: ProjectileState, s: number, t: number, low: boolean): void {
  const speed = Math.hypot(p.vx, p.vy);
  const sp = Math.min(1.5, Math.max(0, (speed - 220) / 800));
  const ux = speed > 1e-3 ? p.vx / speed : 1, uy = speed > 1e-3 ? p.vy / speed : 0;
  const flick = 0.92 + 0.08 * Math.sin(t * 23) * Math.sin(t * 7.1);
  // Coma: a big soft cyan glow dragged slightly behind the nucleus, a whiter inner coma.
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = (0.42 + 0.25 * sp) * flick;
  blit(ctx, glowSprite(COMA), p.x - ux * s * 0.9, p.y - uy * s * 0.9, s * (7.5 + 3.5 * sp));
  ctx.globalAlpha = 0.75 * flick;
  blit(ctx, glowSprite(ICE), p.x - ux * s * 0.3, p.y - uy * s * 0.3, s * (3.6 + 1.2 * sp));
  // Bow arc ahead of the nucleus (only once it is moving fast).
  if (sp > 0.15 && !low) {
    const a = Math.atan2(uy, ux);
    ctx.globalAlpha = Math.min(0.8, sp * 0.6);
    ctx.strokeStyle = ICE;
    ctx.lineWidth = s * 0.22;
    ctx.beginPath();
    ctx.arc(p.x - ux * s * 0.6, p.y - uy * s * 0.6, s * 1.8, a - 0.95, a + 0.95);
    ctx.stroke();
  }
  // Nucleus: lumpy ice rock tumbling slowly.
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  const r = s * 0.78;
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(p.age * 2.2 + p.id);
  ctx.scale(r, r);
  ctx.beginPath();
  for (let i = 0; i < VERTS; i++) {
    const x = NUC[i * 2], y = NUC[i * 2 + 1];
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.lineWidth = 2.2 / r;
  ctx.strokeStyle = OUTLINE;
  ctx.stroke();
  ctx.fillStyle = gradient(ctx);
  ctx.fill();
  // A couple of dark pits.
  ctx.fillStyle = 'rgba(40,70,100,0.55)';
  ctx.beginPath();
  ctx.arc(0.3, 0.2, 0.2, 0, TAU);
  ctx.arc(-0.25, 0.38, 0.12, 0, TAU);
  ctx.fill();
  ctx.restore();
  // Hot core shine and a slow cross glint.
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = 0.9;
  blit(ctx, coreSprite(ICE), p.x - s * 0.12, p.y - s * 0.15, s * 1.5);
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(t * 0.8);
  ctx.globalAlpha = (0.55 + 0.35 * sp) * flick;
  blit(ctx, starSprite('#e8fbff'), 0, 0, s * (4.2 + 2.2 * sp));
  ctx.restore();
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
}
