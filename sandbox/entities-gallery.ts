// Sandbox gallery: one cell per weapon / projectile variant, each flying a short arc with its trail,
// labelled, on alternating dark and light skies. Loops every CYCLE seconds.
// URL params: ?freeze=T (simulate T seconds then hold), ?quality=low|medium|high, ?cols=N, ?only=a,b,
// ?rm=1 (reduced motion), ?zoom=k (cell scale).
import { EntityRenderer } from '../src/render/entities.ts';
import type { ViewInfo } from '../src/contracts.ts';
import type { GameState, ProjectileState } from '../src/core/types.ts';
import { WEAPONS, type WeaponId } from '../src/core/weapons.ts';
import { packRGBA } from '../src/core/color.ts';

const qs = new URLSearchParams(location.search);
const freeze = qs.has('freeze') ? Number(qs.get('freeze')) : -1;
const quality = (qs.get('quality') ?? 'high') as ViewInfo['quality'];
const reduced = qs.get('rm') === '1';
const CW = 360, CH = 210, G = 520, CYCLE = 1.5;

interface Cell { label: string; weapon: WeaponId; mode: string; fragment: boolean; data: Record<string, number>; bounce?: boolean; homing?: boolean }
const v = (label: string, weapon: WeaponId, extra: Partial<Cell> = {}): Cell =>
  ({ label, weapon, mode: WEAPONS[weapon].projectile.style === 'beacon' ? 'beacon' : 'ballistic', fragment: false, data: {}, ...extra });

let CELLS: Cell[] = [
  v('Ember', 'ember'), v('Thunderhead', 'thunderhead'), v('Trident', 'trident'), v('Trident spike', 'trident', { fragment: true }),
  v('Starfall', 'starfall'), v('Starlet', 'starfall', { fragment: true }), v('Fireworks', 'fireworks'),
  v('Firework star', 'fireworks', { fragment: true, mode: 'star', data: { hue: 200 } }),
  v('Skipstone', 'skipper', { bounce: true }), v('Ricochet', 'ricochet', { bounce: true }), v('Burrower', 'burrower'),
  v('Seeker (homing)', 'seeker', { homing: true }), v('Magma Bloom', 'magma'), v('Tesla Orb', 'tesla'), v('Singularity', 'singularity'),
  v('Sunbeam', 'sunbeam'), v('Earthmaker', 'earthmaker'), v('Faultline', 'faultline'), v('Blink', 'blink'), v('Comet', 'comet'),
  v('Meteor beacon', 'meteor'), v('Meteor', 'meteor', { mode: 'meteor' }), v('Domino', 'domino'), v('Hydra', 'hydra'),
  v('Hydra bomblet', 'hydra', { fragment: true }), v('Hydra mini', 'hydra', { fragment: true, data: { gen: 2 } }),
  v('Acid Flask', 'acid'), v('Rampart', 'rampart'), v('Caldera', 'caldera'), v('Lava bomb', 'caldera', { fragment: true }),
  v('Sinkhole', 'sinkhole'),
];
const only = qs.get('only')?.split(',');
if (only) CELLS = CELLS.filter(c => only.some(o => c.label.toLowerCase().startsWith(o.toLowerCase())));
const COLS = Number(qs.get('cols') ?? Math.min(6, CELLS.length));
const ROWS = Math.ceil(CELLS.length / COLS);
const W = COLS * CW, H = ROWS * CH;
const cellXY = (i: number): [number, number] => [(i % COLS) * CW, Math.floor(i / COLS) * CH];
const floorY = (i: number): number => cellXY(i)[1] + CH - 26;

const canvas = document.getElementById('c') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;
const tanks = [{ x: -999, y: 0, tilt: 0 }, { x: -999, y: 0, tilt: 0 }];
const state = {
  phase: 'flight', wind: 2, gravity: G, projectiles: [] as ProjectileState[], crates: [], hazards: [], tanks, bodies: [], biome: 'verdant',
  terrain: {
    colorAt: () => packRGBA(126, 92, 60),
    isSolid: (x: number, y: number) => { const i = cellAt(x, y); return i >= 0 && y >= floorY(i); },
  },
} as unknown as GameState;
function cellAt(x: number, y: number): number {
  const c = Math.floor(x / CW), r = Math.floor(y / CH);
  if (c < 0 || c >= COLS || r < 0) return -1;
  const i = r * COLS + c;
  return i < CELLS.length ? i : -1;
}

const ents = new EntityRenderer();
let nextId = 1, simTime = 0, cycleStart = -1;

function launch(): void {
  state.projectiles = [];
  ents.clear();
  CELLS.forEach((c, i) => {
    const [x0, y0] = cellXY(i);
    const sp = c.bounce ? 380 : 430;
    const p: ProjectileState = {
      id: nextId++, weapon: c.weapon, owner: 0, x: x0 + 24, y: y0 + CH - 70, vx: sp, vy: c.bounce ? -150 : -300,
      age: 0, mode: c.mode, bounces: 0, fragment: c.fragment, rotation: 0, data: { cell: i, v0: sp, ...c.data },
    };
    if (c.weapon === 'meteor' && c.mode === 'meteor') { p.x = x0 + 60; p.y = y0 - 10; p.vx = 300; p.vy = 520; }
    state.projectiles.push(p);
    if (c.homing) { tanks[1].x = x0 + CW - 40; tanks[1].y = floorY(i); }
  });
}

function step(dt: number): void {
  if (cycleStart < 0 || simTime - cycleStart >= CYCLE) { cycleStart = simTime; launch(); }
  simTime += dt;
  for (const p of state.projectiles) {
    const c = CELLS[p.data.cell];
    p.age += dt;
    if (c.homing && p.age > 0.25) {
      p.mode = 'homing';
      const want = Math.atan2(tanks[1].y - 12 - p.y, tanks[1].x - p.x);
      let cur = Math.atan2(p.vy, p.vx), d = want - cur;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      cur += Math.max(-4 * dt, Math.min(4 * dt, d));
      const sp = Math.hypot(p.vx, p.vy);
      p.vx = Math.cos(cur) * sp; p.vy = Math.sin(cur) * sp;
    } else {
      p.vy += G * WEAPONS[p.weapon].gravityScale * dt;
    }
    p.x += p.vx * dt; p.y += p.vy * dt;
    if (WEAPONS[p.weapon].projectile.spin) p.rotation += dt * 16; else p.rotation = Math.atan2(p.vy, p.vx);
    const fy = floorY(p.data.cell);
    if (p.y > fy) {
      p.y = fy - 0.5;
      if (c.bounce) {
        p.vy = -Math.abs(p.vy) * 0.85; p.bounces++;
        ents.handleEvent({ type: 'bounce', weapon: p.weapon, x: p.x, y: fy, speed: Math.hypot(p.vx, p.vy) }, state);
      } else { p.vy = 0; p.vx *= 0.9; }
    }
    const [x0] = cellXY(p.data.cell);
    if (p.x > x0 + CW - 20) { p.x = x0 + CW - 20; p.vx = 0; }
  }
  ents.update(dt, state);
}

const view: ViewInfo = { left: 0, top: 0, right: W, bottom: H, scale: 1, cw: 0, ch: 0, dpr: 1, time: 0, dt: 0, quality, reducedMotion: reduced };

function render(): void {
  const dpr = window.devicePixelRatio || 1;
  const cw = Math.round(canvas.clientWidth * dpr), ch = Math.round(canvas.clientHeight * dpr);
  if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
  const scale = Math.min(cw / W, ch / H);
  Object.assign(view, { left: 0, top: 0, right: cw / scale, bottom: ch / scale, scale, cw, ch, dpr, time: simTime, dt: 1 / 60 });
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, cw, ch);
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  CELLS.forEach((c, i) => {
    const [x0, y0] = cellXY(i);
    const light = (i + Math.floor(i / COLS)) % 2 === 1;
    const g = ctx.createLinearGradient(0, y0, 0, y0 + CH);
    if (light) { g.addColorStop(0, '#5fb4ff'); g.addColorStop(1, '#e8f4ff'); } else { g.addColorStop(0, '#070a18'); g.addColorStop(1, '#2a2040'); }
    ctx.fillStyle = g;
    ctx.fillRect(x0, y0, CW, CH);
    ctx.fillStyle = '#5a4030';
    ctx.fillRect(x0, floorY(i), CW, CH - (floorY(i) - y0));
    ctx.fillStyle = light ? '#102030' : '#cfd6e4';
    ctx.font = '600 15px system-ui';
    ctx.fillText(c.label, x0 + 10, y0 + 20);
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.strokeRect(x0, y0, CW, CH);
  });
  // Seeker target stand-in.
  ctx.fillStyle = '#556';
  ctx.fillRect(tanks[1].x - 20, tanks[1].y - 14, 40, 14);
  ents.drawProjectiles(ctx, state, view);
}

if (freeze >= 0) {
  while (simTime < freeze) step(1 / 60);
  render();
} else {
  let last = performance.now();
  const loop = (now: number): void => {
    step(Math.min(0.05, (now - last) / 1000));
    last = now;
    render();
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
