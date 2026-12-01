/**
 * Painters for the newer projectile styles (tile, flask, block, bomb, rock, meteor rocks) in the same
 * local frame as bodies.ts: +x = direction of travel, −y toward the sky. Tumbling bodies (tile, flask,
 * block, basalt rock) spin their outline but keep their lighting in world space, so they read as solid
 * objects turning over rather than stickers rotating. Gradients are cached per weapon (and size key).
 */
import { bodyGrad, radial, spec, type Kit } from './bodies.ts';
import { blit, coreSprite, glowSprite, starSprite } from './sprites.ts';

const TAU = Math.PI * 2;
const OUTLINE = 'rgba(12,8,16,0.6)';
const fract = (v: number): number => v - Math.floor(v);
const h1 = (n: number): number => fract(Math.sin(n * 78.233 + 12.9898) * 43758.5453);

// Rotation scratch (no allocation): set by setRot, used by mx / my.
let RC = 1, RS = 0;
function setRot(a: number): void { RC = Math.cos(a); RS = Math.sin(a); }
const mx = (x: number, y: number): number => x * RC - y * RS;
const my = (x: number, y: number): number => x * RS + y * RC;

// ---------------------------------------------------------------------------------------------
// tile — Domino: ivory tile with gold pips, spinning end over end, a fizzing fuse at one end
// ---------------------------------------------------------------------------------------------

const PIPS_TOP = [[-0.5, -0.5], [0, 0], [0.5, 0.5]] as const;
const PIPS_BOT = [[-0.5, -0.5], [0.5, -0.5], [0, 0], [-0.5, 0.5], [0.5, 0.5]] as const;

/** Adds pip circles (radius pr, offset off) for one half of the tile to the current path. */
function pips(ctx: CanvasRenderingContext2D, set: readonly (readonly [number, number])[], cy: number, hw: number, hh: number, pr: number, off: number): void {
  for (let i = 0; i < set.length; i++) {
    const x = set[i][0] * hw * 1.1 + off, y = cy + set[i][1] * hh * 0.62 + off;
    ctx.moveTo(x + pr, y);
    ctx.arc(x, y, pr, 0, TAU);
  }
}

export function paintTile(ctx: CanvasRenderingContext2D, k: Kit, s: number, spin: number, t: number, still: boolean): void {
  const hw = s * 1.0, hh = s * 1.95, rr = s * 0.38;
  ctx.save();
  ctx.rotate(spin);
  // Fuse cord out of the top end, curling, with a sputtering spark at its tip.
  const fx = s * 0.55 * Math.sin(t * 3), fy = -hh - s * 1.1;
  ctx.strokeStyle = '#3a2a1c';
  ctx.lineWidth = s * 0.22;
  ctx.beginPath();
  ctx.moveTo(0, -hh + s * 0.1);
  ctx.quadraticCurveTo(s * 0.6, -hh - s * 0.4, fx, fy);
  ctx.stroke();
  ctx.beginPath();
  ctx.roundRect(-hw, -hh, hw * 2, hh * 2, rr);
  ctx.fillStyle = bodyGrad(ctx, k, 'tile' + s, hh, '#ffffff', '#f3ecdc', '#b9ae98');
  ctx.fill();
  ctx.lineWidth = s * 0.16;
  ctx.strokeStyle = OUTLINE;
  ctx.stroke();
  // Centre bar and pips.
  ctx.fillStyle = '#2e2620';
  ctx.fillRect(-hw * 0.82, -s * 0.07, hw * 1.64, s * 0.14);
  ctx.fillStyle = '#d99a1e';
  const pr = s * 0.2;
  ctx.beginPath();
  pips(ctx, PIPS_TOP, -hh * 0.5, hw, hh, pr, 0);
  pips(ctx, PIPS_BOT, hh * 0.5, hw, hh, pr, 0);
  ctx.fill();
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = 0.55;
  ctx.fillStyle = '#ffe9a0';
  ctx.beginPath();
  pips(ctx, PIPS_TOP, -hh * 0.5, hw, hh, pr * 0.4, -pr * 0.3);
  pips(ctx, PIPS_BOT, hh * 0.5, hw, hh, pr * 0.4, -pr * 0.3);
  ctx.fill();
  // Fuse spark.
  const fl = still ? 1 : 0.7 + 0.3 * h1(Math.floor(t * 40));
  ctx.globalAlpha = 1;
  blit(ctx, glowSprite('#ffb43a'), fx, fy, s * 3.6 * fl);
  blit(ctx, coreSprite('#ffe9a0'), fx, fy, s * 1.6 * fl);
  ctx.restore();
  // Star flare on the spark in world orientation (drawn after restore so it does not spin with the tile).
  setRot(spin);
  const wx = mx(fx, fy), wy = my(fx, fy);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.translate(wx, wy);
  ctx.rotate(still ? 0.3 : t * 7);
  ctx.globalAlpha = 0.85 * fl;
  blit(ctx, starSprite('#fff2c0'), 0, 0, s * 3.2 * fl);
  ctx.restore();
}

// ---------------------------------------------------------------------------------------------
// flask — Acid Flask: round-bottomed glass flask with corrosive liquid that stays level as it spins
// ---------------------------------------------------------------------------------------------

/** Flask silhouette (round bulb of radius br centred at by, neck half-width nw up to ny). */
function glassPath(ctx: CanvasRenderingContext2D, br: number, by: number, nw: number, ny: number): void {
  ctx.beginPath();
  const a0 = Math.asin(nw / br);
  ctx.moveTo(-nw, ny);
  ctx.lineTo(-nw, by - br * Math.cos(a0));
  ctx.arc(0, by, br, -Math.PI / 2 - a0, -Math.PI / 2 + a0, true);
  ctx.lineTo(nw, ny);
  ctx.closePath();
}

export function paintFlask(ctx: CanvasRenderingContext2D, k: Kit, s: number, spin: number, t: number, still: boolean): void {
  const br = s * 1.25, by = s * 0.45, nw = s * 0.36, ny = -s * 1.95;
  ctx.save();
  ctx.rotate(spin);
  glassPath(ctx, br, by, nw, ny);
  ctx.fillStyle = 'rgba(190,255,215,0.16)';
  ctx.fill();
  ctx.save();
  ctx.clip();
  // Liquid: level in world space (rotate back by −spin), sloshing a little.
  ctx.translate(0, by);
  const slosh = still ? 0 : 0.28 * Math.sin(t * 8.5) + 0.12 * Math.sin(t * 13.1);
  ctx.rotate(-spin + slosh);
  const level = -br * 0.15;
  ctx.fillStyle = radial(ctx, k, 'acid' + s, 0, br * 0.3, br * 1.6, [[0, '#f2ffb0'], [0.35, k.base], [1, '#3f8f00']]);
  ctx.beginPath();
  ctx.moveTo(-br * 2.2, level);
  for (let i = 0; i <= 8; i++) {
    const x = -br * 2.2 + (i / 8) * br * 4.4;
    ctx.lineTo(x, level + Math.sin(x / br * 3 + t * (still ? 0 : 10)) * s * 0.12);
  }
  ctx.lineTo(br * 2.2, br * 3);
  ctx.lineTo(-br * 2.2, br * 3);
  ctx.closePath();
  ctx.fill();
  // Bubbles rising through the acid.
  ctx.fillStyle = 'rgba(240,255,200,0.85)';
  for (let q = 0; q < 4; q++) {
    const ph = fract((still ? 0.3 : t * 0.9) + q * 0.27);
    const x = (h1(q * 3.3) - 0.5) * br * 1.2;
    const y = br * 0.9 - ph * br * 1.0;
    if (y < level) continue;
    ctx.beginPath();
    ctx.arc(x, y, s * (0.08 + 0.08 * h1(q)), 0, TAU);
    ctx.fill();
  }
  ctx.restore();
  // Glass rim and cork.
  glassPath(ctx, br, by, nw, ny);
  ctx.lineWidth = s * 0.16;
  ctx.strokeStyle = 'rgba(16,30,22,0.65)';
  ctx.stroke();
  ctx.lineWidth = s * 0.07;
  ctx.strokeStyle = 'rgba(230,255,240,0.8)';
  ctx.stroke();
  ctx.fillStyle = bodyGrad(ctx, k, 'cork' + s, s * 0.5, '#d9a974', '#9a6a3a', '#4e321a');
  ctx.beginPath();
  ctx.roundRect(-nw * 1.25, ny - s * 0.55, nw * 2.5, s * 0.65, s * 0.12);
  ctx.fill();
  ctx.restore();
  // Inner glow and a world-space glass highlight.
  setRot(spin);
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = still ? 0.35 : 0.28 + 0.12 * Math.sin(t * 6);
  blit(ctx, coreSprite(k.base), mx(0, by), my(0, by), br * 1.8);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = 'rgba(255,255,255,0.7)';
  ctx.beginPath();
  ctx.ellipse(mx(0, by) - br * 0.4, my(0, by) - br * 0.45, br * 0.28, br * 0.13, -0.6, 0, TAU);
  ctx.fill();
}

// ---------------------------------------------------------------------------------------------
// block — Rampart: a dressed stone block tumbling end over end, lit from above
// ---------------------------------------------------------------------------------------------

const BLOCK = [[-1, -0.78], [-0.82, -1], [0.82, -1], [1, -0.78], [1, 0.78], [0.82, 1], [-0.82, 1], [-1, 0.78]] as const;

export function paintBlock(ctx: CanvasRenderingContext2D, k: Kit, s: number, spin: number): void {
  const h = s * 1.35;
  setRot(spin);
  ctx.beginPath();
  for (let i = 0; i < BLOCK.length; i++) {
    const x = BLOCK[i][0] * h, y = BLOCK[i][1] * h * 0.86;
    if (i === 0) ctx.moveTo(mx(x, y), my(x, y)); else ctx.lineTo(mx(x, y), my(x, y));
  }
  ctx.closePath();
  ctx.fillStyle = bodyGrad(ctx, k, 'block' + s, h * 1.3, '#ece5d6', '#a69e90', '#4f4a43');
  ctx.fill();
  ctx.lineWidth = s * 0.16;
  ctx.strokeStyle = OUTLINE;
  ctx.stroke();
  ctx.save();
  ctx.clip();
  // Masonry joints (one course line, offset head joints) and chisel speckles.
  ctx.strokeStyle = 'rgba(40,34,28,0.55)';
  ctx.lineWidth = s * 0.12;
  ctx.beginPath();
  ctx.moveTo(mx(-h, 0), my(-h, 0)); ctx.lineTo(mx(h, 0), my(h, 0));
  ctx.moveTo(mx(-h * 0.2, -h), my(-h * 0.2, -h)); ctx.lineTo(mx(-h * 0.2, 0), my(-h * 0.2, 0));
  ctx.moveTo(mx(h * 0.45, 0), my(h * 0.45, 0)); ctx.lineTo(mx(h * 0.45, h), my(h * 0.45, h));
  ctx.stroke();
  ctx.fillStyle = 'rgba(60,52,44,0.5)';
  for (let q = 0; q < 6; q++) {
    const x = (h1(q * 5.1) - 0.5) * h * 1.7, y = (h1(q * 9.7) - 0.5) * h * 1.5;
    ctx.fillRect(mx(x, y) - s * 0.08, my(x, y) - s * 0.08, s * 0.16, s * 0.16);
  }
  ctx.restore();
  // World-space top light.
  spec(ctx, -h * 0.6, h * 0.5, -h * 0.55, h * 0.3, 0.35);
}

// ---------------------------------------------------------------------------------------------
// bomb — Hydra: a segmented green bomb (3 segments), bomblets (2), mini-bomblets (glowing seed)
// ---------------------------------------------------------------------------------------------

export function paintHydra(ctx: CanvasRenderingContext2D, k: Kit, s: number, t: number, gen: number, still: boolean): void {
  const pulse = still ? 0.6 : 0.5 + 0.5 * Math.sin(t * 10);
  if (gen >= 2) {
    // Glowing seed with a gold heart.
    ctx.fillStyle = radial(ctx, k, 'seed' + s, -s * 0.3, -s * 0.3, s * 1.1, [[0, '#ffffff'], [0.3, '#e8ff9a'], [0.7, k.base], [1, '#0a6b45']]);
    ctx.beginPath();
    ctx.ellipse(0, 0, s * 1.15, s * 0.85, 0, 0, TAU);
    ctx.fill();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.6 + 0.4 * pulse;
    blit(ctx, coreSprite('#ffe27a'), 0, 0, s * 2.6);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    return;
  }
  const n = gen === 1 ? 2 : 3;
  const seg = s * 0.95;
  const x0 = -((n - 1) * seg) / 2;
  // Tail fin.
  ctx.fillStyle = k.dark;
  ctx.beginPath();
  ctx.moveTo(x0 - s * 0.4, 0);
  ctx.lineTo(x0 - s * 1.5, -s * 1.0);
  ctx.lineTo(x0 - s * 1.5, s * 1.0);
  ctx.closePath();
  ctx.fill();
  for (let i = 0; i < n; i++) {
    const x = x0 + i * seg;
    const r = s * (i === n - 1 ? 0.92 : i === 0 ? 0.78 : 1.0);
    ctx.fillStyle = radial(ctx, k, 'hseg' + s + i, -r * 0.35, -r * 0.45, r * 1.15, [[0, '#eafff4'], [0.3, k.base], [0.8, k.dark], [1, k.deep]]);
    ctx.save();
    ctx.translate(x, 0);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.fill();
    ctx.lineWidth = s * 0.14;
    ctx.strokeStyle = OUTLINE;
    ctx.stroke();
    ctx.restore();
  }
  // Glowing seams between segments (green-gold, pulsing).
  ctx.globalCompositeOperation = 'lighter';
  ctx.strokeStyle = pulse > 0.5 ? '#ffe27a' : '#8dffc8';
  ctx.globalAlpha = 0.55 + 0.45 * pulse;
  ctx.lineWidth = s * 0.2;
  ctx.beginPath();
  for (let i = 1; i < n; i++) {
    const x = x0 + (i - 0.5) * seg;
    ctx.moveTo(x, -s * 0.8);
    ctx.quadraticCurveTo(x + s * 0.25, 0, x, s * 0.8);
  }
  ctx.stroke();
  // The heads: three eye-lights on the nose segment (two on a bomblet).
  const nx = x0 + (n - 1) * seg;
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  for (let e = 0; e < n; e++) {
    const a = (e - (n - 1) / 2) * 0.62;
    const ex = nx + Math.cos(a) * s * 0.55, ey = Math.sin(a) * s * 0.55;
    ctx.fillStyle = '#06301f';
    ctx.beginPath();
    ctx.arc(ex, ey, s * 0.22, 0, TAU);
    ctx.fill();
    ctx.fillStyle = pulse > 0.5 ? '#fff2a0' : '#d8ff7a';
    ctx.beginPath();
    ctx.arc(ex, ey, s * 0.13, 0, TAU);
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'lighter';
  for (let e = 0; e < n; e++) {
    const a = (e - (n - 1) / 2) * 0.62;
    blit(ctx, coreSprite('#d8ff7a'), nx + Math.cos(a) * s * 0.55, Math.sin(a) * s * 0.55, s * (0.7 + 0.3 * pulse));
  }
  ctx.globalCompositeOperation = 'source-over';
  spec(ctx, x0 - s * 0.2, nx + s * 0.3, -s * 0.5, s * 0.35, 0.55);
}

// ---------------------------------------------------------------------------------------------
// rock — basalt (Caldera shell, tumbling, glowing cracks) and meteors (heading-aligned, white-hot face)
// ---------------------------------------------------------------------------------------------

const ROCK_N = 11;
const ROCK_R = new Float32Array(ROCK_N);

function rockShape(seed: number): void {
  for (let i = 0; i < ROCK_N; i++) ROCK_R[i] = 0.78 + 0.32 * h1(seed * 1.7 + i * 3.9);
}

function rockPath(ctx: CanvasRenderingContext2D, r: number, spin: number): void {
  setRot(spin);
  ctx.beginPath();
  for (let i = 0; i < ROCK_N; i++) {
    const a = (i / ROCK_N) * TAU;
    const x = Math.cos(a) * r * ROCK_R[i], y = Math.sin(a) * r * ROCK_R[i] * 0.88;
    if (i === 0) ctx.moveTo(mx(x, y), my(x, y)); else ctx.lineTo(mx(x, y), my(x, y));
  }
  ctx.closePath();
}

export function paintBasalt(ctx: CanvasRenderingContext2D, k: Kit, s: number, spin: number, t: number, seed: number, still: boolean): void {
  const r = s * 1.4;
  rockShape(seed);
  rockPath(ctx, r, spin);
  ctx.fillStyle = bodyGrad(ctx, k, 'basalt' + s, r, '#5a5250', '#2a2422', '#0d0a09');
  ctx.fill();
  ctx.lineWidth = s * 0.14;
  ctx.strokeStyle = 'rgba(0,0,0,0.7)';
  ctx.stroke();
  // Glowing cracks from the core, breathing.
  const glow = still ? 0.8 : 0.6 + 0.4 * Math.sin(t * 6 + seed);
  ctx.globalCompositeOperation = 'lighter';
  ctx.beginPath();
  for (let c = 0; c < 4; c++) {
    let a = h1(seed + c * 7.1) * TAU, x = 0, y = 0;
    ctx.moveTo(mx(x, y), my(x, y));
    for (let q = 0; q < 3; q++) {
      a += (h1(seed * 3 + c * 5 + q) - 0.5) * 1.4;
      x += Math.cos(a) * r * 0.27; y += Math.sin(a) * r * 0.27;
      ctx.lineTo(mx(x, y), my(x, y));
    }
  }
  ctx.lineJoin = 'miter';
  ctx.strokeStyle = '#ff5a12';
  ctx.globalAlpha = 0.75 * glow;
  ctx.lineWidth = s * 0.18;
  ctx.stroke();
  ctx.strokeStyle = '#ffd27a';
  ctx.globalAlpha = glow;
  ctx.lineWidth = s * 0.07;
  ctx.stroke();
  ctx.lineJoin = 'round';
  ctx.globalAlpha = 0.5 * glow;
  blit(ctx, glowSprite('#ff6a1a'), 0, 0, r * 1.6);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  spec(ctx, -r * 0.5, r * 0.4, -r * 0.55, r * 0.22, 0.2);
}

/** Meteor: a rough rock whose leading face burns white-hot, with a bow-shock glow ahead of it. */
export function paintMeteor(ctx: CanvasRenderingContext2D, k: Kit, s: number, t: number, seed: number, still: boolean): void {
  const r = s * 1.15;
  rockShape(seed);
  // Bow shock (ahead) and heat bloom.
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = 0.85;
  ctx.drawImage(glowSprite('#ff7a2a'), -r * 1.4, -r * 1.7, r * 4.2, r * 3.4);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  rockPath(ctx, r, seed);
  ctx.fillStyle = bodyGrad(ctx, k, 'meteor' + s, r, '#6b5a4c', '#3a2c22', '#160f0b');
  ctx.fill();
  ctx.lineWidth = s * 0.14;
  ctx.strokeStyle = 'rgba(0,0,0,0.6)';
  ctx.stroke();
  ctx.save();
  ctx.clip();
  // Pitted, cooler back half.
  ctx.fillStyle = 'rgba(10,6,4,0.55)';
  for (let q = 0; q < 3; q++) {
    ctx.beginPath();
    ctx.arc(-r * (0.2 + 0.35 * h1(seed + q)), (h1(seed * 2 + q) - 0.5) * r * 1.1, r * (0.12 + 0.1 * h1(q + seed * 3)), 0, TAU);
    ctx.fill();
  }
  // Incandescent leading face: hot gradient across the front half.
  let g = k.grads.get('mface' + s);
  if (!g) {
    g = ctx.createLinearGradient(-r, 0, r, 0);
    g.addColorStop(0, 'rgba(255,90,20,0)');
    g.addColorStop(0.45, 'rgba(255,110,30,0.35)');
    g.addColorStop(0.75, 'rgba(255,190,80,0.9)');
    g.addColorStop(1, 'rgba(255,250,220,1)');
    k.grads.set('mface' + s, g);
  }
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = g;
  ctx.globalAlpha = still ? 1 : 0.85 + 0.15 * Math.sin(t * 31);
  ctx.fillRect(-r * 1.2, -r * 1.2, r * 2.4, r * 2.4);
  ctx.restore();
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = 1;
  blit(ctx, coreSprite('#ffd27a'), r * 0.35, 0, r * 1.9);
  ctx.globalCompositeOperation = 'source-over';
}
