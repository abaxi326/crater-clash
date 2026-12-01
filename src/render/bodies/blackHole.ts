/**
 * Black hole: event horizon, photon ring, lensed halo and a tilted, rotating accretion disk with
 * a hot white-yellow-orange-violet gradient and Doppler beaming (the approaching side is
 * brighter). Static layers are baked once; the swirling streaks are composited per frame into
 * small scratch canvases masked by the Doppler/half-plane masks.
 */
import { TAU } from '../../core/math.ts';
import { Rng, hashInt } from '../../core/rng.ts';
import { ctx2d, makeCanvas } from '../terrainLayer.ts';

const DISK_IN = 1.55;
const DISK_OUT = 6.4;

export class BlackHoleSprites {
  /** World half-size covered by the disk sprites. */
  readonly extent: number;
  readonly squash: number;
  readonly tilt: number;
  readonly spinDir: number;
  private readonly ss: number;
  private readonly r: number;
  // Sprites, filled by build().
  private base!: [HTMLCanvasElement, HTMLCanvasElement];
  private mask!: [HTMLCanvasElement, HTMLCanvasElement];
  private streaks!: HTMLCanvasElement;
  private scratch!: [HTMLCanvasElement, HTMLCanvasElement];
  core!: HTMLCanvasElement;
  readonly coreExtent: number;
  /** Soft warm glow behind the disk (reads as bloom even without post-processing). */
  glow!: HTMLCanvasElement;
  readonly glowExtent: number;
  private readonly rng: Rng;

  /** Cheap: geometry only; run build() to completion before drawing. */
  constructor(seed: number, radius: number, tilt: number, ss: number) {
    const rng = new Rng(hashInt(seed ^ 0xb1ac));
    this.rng = rng;
    this.r = radius;
    this.ss = ss;
    this.tilt = tilt * 0.6;
    this.squash = rng.range(0.2, 0.27);
    this.spinDir = rng.chance(0.5) ? 1 : -1;
    this.extent = radius * DISK_OUT + 2;
    this.coreExtent = radius * 3.2;
    this.glowExtent = radius * 7;
  }

  /** Bakes the sprites one layer per step, so a game start can spread the work over frames. */
  *build(): Generator<void, void, void> {
    const S = Math.ceil(this.extent * 2 * this.ss), rng = this.rng;
    const flatBase = this.flatDisk(false, rng);
    yield;
    this.streaks = this.flatDisk(true, rng);
    yield;
    this.mask = [this.dopplerMask(S, false), this.dopplerMask(S, true)];
    yield;
    this.base = [this.project(flatBase, S, false), this.project(flatBase, S, true)];
    this.scratch = [makeCanvas(S, S), makeCanvas(S, S)];
    yield;
    this.core = this.buildCore();
    yield;
    this.glow = this.buildGlow();
  }

  /** Every baked canvas (for warming them before first use). */
  sprites(): HTMLCanvasElement[] {
    return [...this.base, ...this.mask, this.streaks, this.core, this.glow];
  }

  /** Flat (face-on) disk: radial temperature gradient, or swirling streaks. */
  private flatDisk(streaks: boolean, rng: Rng): HTMLCanvasElement {
    const ss = this.ss, r = this.r;
    const R = r * DISK_OUT, S = Math.ceil(R * 2 * ss);
    const c = makeCanvas(S, S);
    const g = ctx2d(c);
    g.translate(S / 2, S / 2);
    g.scale(ss, ss);
    const ri = r * DISK_IN;
    if (!streaks) {
      const gr = g.createRadialGradient(0, 0, ri * 0.9, 0, 0, R);
      gr.addColorStop(0, 'rgba(255,255,255,0)');
      gr.addColorStop(0.03, 'rgba(255,253,240,1)');
      gr.addColorStop(0.12, 'rgba(255,236,170,0.95)');
      gr.addColorStop(0.3, 'rgba(255,170,70,0.75)');
      gr.addColorStop(0.55, 'rgba(230,90,60,0.42)');
      gr.addColorStop(0.78, 'rgba(150,60,170,0.18)');
      gr.addColorStop(1, 'rgba(70,30,140,0)');
      g.fillStyle = gr;
      g.beginPath();
      g.arc(0, 0, R, 0, TAU);
      g.arc(0, 0, ri * 0.9, 0, TAU, true);
      g.fill();
      return c;
    }
    // Spiral streaks: arcs whose angle advances inward (trailing spiral).
    g.lineCap = 'round';
    for (let i = 0; i < 150; i++) {
      const f = Math.pow(rng.next(), 1.5);
      const rad = ri + (R - ri) * f;
      const a0 = rng.range(0, TAU);
      const len = rng.range(0.4, 1.6) * (1 - f * 0.4);
      const warm = f < 0.25 ? '255,248,225' : f < 0.55 ? '255,196,120' : '210,120,220';
      g.strokeStyle = `rgba(${warm},${(0.55 * (1 - f) + 0.1) * rng.range(0.4, 1)})`;
      g.lineWidth = rng.range(0.5, 1.6) * (1 - f * 0.5);
      g.beginPath();
      const steps = 10;
      for (let k = 0; k <= steps; k++) {
        const t = k / steps;
        const a = a0 + len * t;
        const rr = rad * (1 - 0.05 * t);
        if (k === 0) g.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
        else g.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
      }
      g.stroke();
    }
    return c;
  }

  /** Projects a flat disk into a half (back = far side, drawn behind the hole). */
  private project(flat: HTMLCanvasElement, S: number, front: boolean): HTMLCanvasElement {
    const c = makeCanvas(S, S);
    const g = ctx2d(c);
    this.halfTransform(g, S, front);
    g.drawImage(flat, -flat.width / 2, -flat.height / 2);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'destination-in';
    g.drawImage(this.mask[front ? 1 : 0], 0, 0);
    g.globalCompositeOperation = 'source-over';
    return c;
  }

  private halfTransform(g: CanvasRenderingContext2D, S: number, front: boolean): void {
    g.setTransform(1, 0, 0, 1, S / 2, S / 2);
    g.rotate(this.tilt);
    g.beginPath();
    if (front) g.rect(-S, 0, S * 2, S);
    else g.rect(-S, -S, S * 2, S);
    g.clip();
    g.scale(1, this.squash);
  }

  /** Doppler beaming mask for one half: approaching side (spin direction) bright, receding dim. */
  private dopplerMask(S: number, front: boolean): HTMLCanvasElement {
    const c = makeCanvas(S, S);
    const g = ctx2d(c);
    this.halfTransform(g, S, front);
    const R = S / 2;
    const lg = g.createLinearGradient(-R * this.spinDir, 0, R * this.spinDir, 0);
    lg.addColorStop(0, 'rgba(0,0,0,1)');
    lg.addColorStop(0.5, 'rgba(0,0,0,0.62)');
    lg.addColorStop(1, 'rgba(0,0,0,0.2)');
    g.fillStyle = lg;
    g.fillRect(-R, -R / this.squash, R * 2, (R * 2) / this.squash);
    return c;
  }

  /** Lensed halo (far disk bent over the hole), shadow and photon ring, face-on sprite. */
  private buildCore(): HTMLCanvasElement {
    const ss = this.ss, r = this.r, E = this.coreExtent;
    const S = Math.ceil(E * 2 * ss);
    const c = makeCanvas(S, S);
    const g = ctx2d(c);
    g.translate(S / 2, S / 2);
    g.scale(ss, ss);
    // Lensed image of the disk: a thin hot ring hugging the shadow, brighter on the Doppler side.
    g.save();
    g.rotate(this.tilt);
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 3; i++) {
      const rr = r * (1.42 + i * 0.16);
      const w = r * (0.34 - i * 0.07);
      const lg = g.createLinearGradient(-rr * this.spinDir, 0, rr * this.spinDir, 0);
      const a = [0.9, 0.45, 0.22][i];
      lg.addColorStop(0, `rgba(255,236,190,${a})`);
      lg.addColorStop(0.5, `rgba(255,170,90,${a * 0.6})`);
      lg.addColorStop(1, `rgba(200,90,160,${a * 0.3})`);
      g.strokeStyle = lg;
      g.lineWidth = w;
      g.beginPath();
      g.ellipse(0, 0, rr, rr * 0.92, 0, 0, TAU);
      g.stroke();
    }
    g.restore();
    // Event horizon shadow (soft edge into the halo).
    const sg = g.createRadialGradient(0, 0, r * 0.9, 0, 0, r * 1.32);
    sg.addColorStop(0, 'rgba(0,0,0,1)');
    sg.addColorStop(0.6, 'rgba(0,0,0,0.96)');
    sg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = sg;
    g.beginPath();
    g.arc(0, 0, r * 1.32, 0, TAU);
    g.fill();
    // Photon ring.
    g.globalCompositeOperation = 'lighter';
    g.strokeStyle = 'rgba(255,246,220,0.95)';
    g.lineWidth = Math.max(0.6, r * 0.07);
    g.beginPath();
    g.arc(0, 0, r * 1.1, 0, TAU);
    g.stroke();
    g.strokeStyle = 'rgba(255,200,140,0.35)';
    g.lineWidth = r * 0.22;
    g.stroke();
    g.globalCompositeOperation = 'source-over';
    return c;
  }

  private buildGlow(): HTMLCanvasElement {
    const E = this.glowExtent, ss = Math.min(1, this.ss);
    const S = Math.ceil(E * 2 * ss);
    const c = makeCanvas(S, S);
    const g = ctx2d(c);
    g.translate(S / 2, S / 2);
    g.rotate(this.tilt);
    g.scale(1, 0.55);
    const R = S / 2;
    const gr = g.createRadialGradient(0, 0, 0, 0, 0, R);
    gr.addColorStop(0, 'rgba(255,200,130,0.5)');
    gr.addColorStop(0.18, 'rgba(255,150,80,0.22)');
    gr.addColorStop(0.45, 'rgba(190,80,150,0.08)');
    gr.addColorStop(1, 'rgba(90,40,160,0)');
    g.fillStyle = gr;
    g.fillRect(-R, -R / 0.55, R * 2, (R * 2) / 0.55);
    return c;
  }

  drawGlow(ctx: CanvasRenderingContext2D, x: number, y: number, alpha: number): void {
    const E = this.glowExtent;
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = alpha;
    ctx.drawImage(this.glow, x - E, y - E, E * 2, E * 2);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  /** Draws one half of the disk at (x, y) in world space; `angle` = disk rotation (rad). */
  drawHalf(ctx: CanvasRenderingContext2D, x: number, y: number, angle: number, front: boolean, glow: number): void {
    const k = front ? 1 : 0;
    const E = this.extent;
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = glow;
    ctx.drawImage(this.base[k], x - E, y - E, E * 2, E * 2);
    // Rotating streaks, masked by the half/Doppler mask.
    const sc = this.scratch[k];
    const g = ctx2d(sc);
    const S = sc.width;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'source-over';
    g.clearRect(0, 0, S, S);
    g.setTransform(1, 0, 0, 1, S / 2, S / 2);
    g.rotate(this.tilt);
    g.scale(1, this.squash);
    g.rotate(angle * this.spinDir);
    g.drawImage(this.streaks, -this.streaks.width / 2, -this.streaks.height / 2);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'destination-in';
    g.drawImage(this.mask[k], 0, 0);
    ctx.globalAlpha = Math.min(1, glow * 1.1);
    ctx.drawImage(sc, x - E, y - E, E * 2, E * 2);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  drawCore(ctx: CanvasRenderingContext2D, x: number, y: number): void {
    const E = this.coreExtent;
    ctx.drawImage(this.core, x - E, y - E, E * 2, E * 2);
  }
}
